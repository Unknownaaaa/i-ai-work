"""图生图 —— 独立一个工具页，第一档接 FLUX3 Klein 的指令编辑。

链路（官方 image_flux3_klein_distilled_image_edit 的同一套接线，已实测跑通）：
    UNETLoader(flux3-int8) + CLIPLoader(qwen3vl, type=flux3) + VAELoader(flux2-vae)
    CLIPTextEncode(指令)                     -> positive
    CLIPTextEncode("") -> ConditioningZeroOut -> negative   （cfg=1 时其实用不到，占位）
    LoadImage -> ReferenceMultiLatent(resolution, images.image0..)
                 -> positive / negative / empty_latent（输出尺寸跟着参考图走）
    KSampler(euler / simple, cfg=1) -> VAEDecode -> SaveImage

两个 API 层面的坑（踩过）：
1. ReferenceMultiLatent.resolution 是 COMFY_DYNAMICCOMBO_V3：顶层传 option key 字符串
   （"resize" / "keep resolution"），子参数用点号扁平 key（"resolution.megapixels"）。
   直接传 dict {"resolution": {...}} 不会报校验错，但执行时 execute() 收不到参数。
2. images 是 autogrow 型输入，同样必须扁平传 "images.image0": [节点, 0]。
   传 {"images": {"image0": ...}} 会被静默忽略 —— 表现是"参考图完全没生效"，
   指令被当成纯文生图提示词，输出一张全新图。这个坑不看图根本发现不了。
"""
from __future__ import annotations

import asyncio
import hashlib
import io
import json
import random
import re
import time
from pathlib import Path

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from PIL import Image

from comfy import ComfyClient, ComfyError
from store import Store

ALLOWED_SUFFIX = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}
# keep 档遇到超大图先缩到这个长边，8G 卡直接跑 4K 会炸
MAX_KEEP_EDGE = 2048


def safe_filename(name: str, content: bytes | None = None) -> str:
    """上传到 ComfyUI 的文件名。

    给了内容就按内容哈希命名：同一张图反复用只会落一个文件（input 目录不再无脑膨胀），
    而且 ComfyUI 的 LoadImage 是按文件名命中缓存的，同名同图能直接吃缓存。
    """
    base = Path(name).name
    stem = re.sub(r"[^0-9a-zA-Z._-]+", "_", Path(base).stem).strip("_")[:24] or "image"
    if content:
        digest = hashlib.sha1(content).hexdigest()[:10]
        return f"iw_{stem}_{digest}.png"
    return f"{stem}{Path(base).suffix.lower() or '.png'}"


def prepare_source(content: bytes, max_edge: int = MAX_KEEP_EDGE) -> tuple[bytes, tuple[int, int], bool]:
    """把参考图整理成模型能吃的样子。

    透明区域合成到白底（透明 PNG 直喂会被当成黑底，编辑时会把黑边一起学走）；
    长边超过 max_edge 的等比缩下来。返回 (PNG 字节, 尺寸, 是否缩过)。
    """
    with Image.open(io.BytesIO(content)) as im:
        if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
            rgba = im.convert("RGBA")
            canvas = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
            canvas.alpha_composite(rgba)
            out_im = canvas.convert("RGB")
        else:
            out_im = im.convert("RGB")

        resized = False
        w, h = out_im.size
        if max(w, h) > max_edge:
            k = max_edge / float(max(w, h))
            nw = max(64, int(round(w * k / 8.0)) * 8)
            nh = max(64, int(round(h * k / 8.0)) * 8)
            out_im = out_im.resize((nw, nh), Image.LANCZOS)
            resized = True

        buf = io.BytesIO()
        out_im.save(buf, format="PNG")
        return buf.getvalue(), out_im.size, resized


def build_workflow(mc: dict, image_names: list[str], prompt: str, resolution: str,
                   megapixels: float, steps: int, seed: int, sampler: str,
                   scheduler: str, prefix: str) -> dict:
    wf = {
        "1": {"class_type": "UNETLoader",
              "inputs": {"unet_name": mc["id"],
                         "weight_dtype": mc.get("weight_dtype", "default")}},
        "3": {"class_type": "CLIPLoader",
              "inputs": {"clip_name": mc["clip"], "type": mc["clip_type"]}},
        "4": {"class_type": "CLIPTextEncode", "inputs": {"text": prompt, "clip": ["3", 0]}},
        "5": {"class_type": "CLIPTextEncode", "inputs": {"text": "", "clip": ["3", 0]}},
        "6": {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": ["5", 0]}},
        "7": {"class_type": "VAELoader", "inputs": {"vae_name": mc["vae"]}},
    }
    ref_inputs: dict = {
        "positive": ["4", 0],
        "negative": ["6", 0],
        "vae": ["7", 0],
        "resolution": resolution,
    }
    # 只有 resize 这个 option 底下有 megapixels 参数；keep 时多传会被判未知输入
    if resolution == "resize":
        ref_inputs["resolution.megapixels"] = megapixels
    # 每张参考图一个 LoadImage；images 是 autogrow 输入，必须点号扁平 key。
    # 顺序决定编号：image_names[0] 就是提示词里的 image 1，画布尺寸也跟着它走。
    for i, name in enumerate(image_names):
        node = str(20 + i)
        wf[node] = {"class_type": "LoadImage", "inputs": {"image": name}}
        ref_inputs[f"images.image{i}"] = [node, 0]
    wf["9"] = {"class_type": "ReferenceMultiLatent", "inputs": ref_inputs}
    wf["10"] = {"class_type": "KSampler", "inputs": {
        "model": ["1", 0], "seed": seed, "steps": steps, "cfg": 1.0,
        "sampler_name": sampler, "scheduler": scheduler,
        "positive": ["9", 0], "negative": ["9", 1], "latent_image": ["9", 2],
        "denoise": 1.0}}
    wf["11"] = {"class_type": "VAEDecode",
                "inputs": {"samples": ["10", 0], "vae": ["7", 0]}}
    wf["12"] = {"class_type": "SaveImage",
                "inputs": {"images": ["11", 0], "filename_prefix": prefix}}
    return wf


def pick_image(outputs: dict) -> dict | None:
    for node_out in outputs.values():
        if not isinstance(node_out, dict):
            continue
        images = node_out.get("images")
        if isinstance(images, list) and images:
            return images[0]
    return None


def build_suggest_workflow(model: str, clip_type: str, image_names: list[str],
                           instruction: str, max_length: int) -> dict:
    """候选指令生成：复用反推那条链路（CLIPLoader + TextGenerateV2 + PreviewAny）。

    和反推的区别只有两处：images 可以挂多张（image1 起编号），prompt 换成带约束的编辑指令模板。
    """
    inputs: dict = {
        "clip": ["1", 0],
        "prompt": instruction,
        "max_length": max_length,
        "sampling_mode": "off",          # greedy：要稳定可解析的分行输出，不要发散
        "thinking": False,
        "use_default_template": True,
    }
    wf = {"1": {"class_type": "CLIPLoader", "inputs": {"clip_name": model, "type": clip_type}}}
    for i, name in enumerate(image_names):
        node = str(10 + i)
        wf[node] = {"class_type": "LoadImage", "inputs": {"image": name}}
        # TextGenerateV2 的 autogrow 图片输入从 image1 起编号（跟 ReferenceMultiLatent 的 image0 不同）
        inputs[f"images.image{i + 1}"] = [node, 0]
    wf["3"] = {"class_type": "TextGenerateV2", "inputs": inputs}
    wf["4"] = {"class_type": "PreviewAny", "inputs": {"source": ["3", 0]}}
    return wf


def extract_text(outputs: dict) -> str:
    """从 history outputs 里捞出第一段文本（跟反推同一套兜底）。"""
    for node_out in outputs.values():
        if not isinstance(node_out, dict):
            continue
        text = node_out.get("text")
        if isinstance(text, list) and text and isinstance(text[0], str):
            return text[0].strip()
        if isinstance(text, str) and text.strip():
            return text.strip()
    return ""


def parse_candidates(raw: str, known: dict, limit: int) -> list[dict]:
    """把模型的分行输出切成候选。

    约定格式是 `TYPE | instruction`，但小模型经常只给纯句子，
    所以没竖线也收（type 记空），只要这行像英文指令就行。
    """
    out: list[dict] = []
    seen: set[str] = set()
    for line in (raw or "").splitlines():
        s = line.strip()
        if not s:
            continue
        s = re.sub(r"^[-*•\d\.\)\s]+", "", s).strip()          # 去 - * 1. 这类前缀
        kind = ""
        if "|" in s:
            head, _, rest = s.partition("|")
            key = head.strip().strip("`").lower()
            if key in known:
                kind, s = key, rest.strip()
            elif ":" in head and head.split(":", 1)[0].strip().lower() in known:
                kind = head.split(":", 1)[0].strip().lower()
                s = rest.strip()
        s = s.strip().strip('"').strip()
        if len(s) < 15 or len(s) > 500:
            continue
        if not re.search(r"[A-Za-z]{3}", s):
            continue
        if not kind:
            # 模型没标类型时，按关键词猜一个，前端就能挂上中文类型名。
            # 「from image」这种宽词不能当多图信号 —— 单图场景里 image 1 也会出现；
            # 只有明确提到 image 2 / image 3 才算多图。
            low = s.lower()
            for k, words in (
                ("multi_outfit", ("image 2", "image 3")),
                ("bg", ("background",)),
                ("light", ("night", "winter", "lighting", "sunset")),
                ("text", ("text", "sign", "wording")),
                ("color", ("#", "color", "colour", "material")),
                ("pose", ("pose", "looking at", "smile", "expression")),
                ("outfit", ("outfit", "dress", "jacket", "wearing")),
                ("object", ("add ", "remove", "replace")),
            ):
                if any(w in low for w in words):
                    kind = k
                    break
        key = s.lower()
        if key in seen:
            continue
        seen.add(key)
        out.append({"kind": kind, "text": s})
        if len(out) >= limit:
            break
    return out


def build_suggest_prompt(types: list[dict], n_images: int, kind: str, count: int) -> str:
    """写给 Qwen3-VL 的约束说明：只允许这几类编辑，每行一条 type | instruction。"""
    lines = [f"You are given {n_images} reference image(s). image 1 is the base image "
             f"(it sets the canvas and the subject); image 2 and later supply extra material.",
             ""]
    if kind:
        picked = [t for t in types if t["id"] == kind] or types
    else:
        picked = [t for t in types if int(t.get("need_images", 1)) <= n_images]
    lines.append("Allowed edit types for this request:")
    for t in picked:
        lines.append(f"- {t['id']} ({t['label']}, needs {t.get('need_images', 1)} image(s)): {t['rule']}")
    lines += [
        "",
        "Write edit instructions for a FLUX image editor.",
        "Rules for every instruction:",
        "1. Name the target so precisely that only one thing in image 1 matches it.",
        "2. Say what changes and into what.",
        "3. Name the details that must stay unchanged.",
        "4. Use a #rrggbb hex code whenever an exact color matters.",
        "5. Quote exact words in \"double quotes\" for any text edit.",
        "6. One instruction = one edit. When several images are given, state which image supplies what "
        "(the girl from image 1, the dress from image 2).",
        "",
        f"Output exactly {count} lines and nothing else.",
        "Each line must be: TYPE | instruction",
        "TYPE is one of the allowed type ids above. instruction is one English sentence.",
        "No numbering, no markdown, no explanation, no Chinese.",
    ]
    return "\n".join(lines)


def build_img2img_router(cfg: dict, client: ComfyClient, data_dir: Path, store: Store) -> APIRouter:
    router = APIRouter(prefix="/api/img2img")
    lock = asyncio.Lock()

    icfg = cfg["img2img"]
    comfy_cfg = cfg["comfy"]
    out_dir = (data_dir.parent / comfy_cfg.get("launcher", {}).get("output_dir", "data/comfy-output")).resolve()
    comfy_root = comfy_cfg.get("launcher", {}).get("comfy_root", "")
    sampler_ids = [s["id"] for s in icfg.get("samplers", [])]
    scheduler_ids = [s["id"] for s in icfg.get("schedulers", [])]

    # 指令库：首次启动把 config 里那 13 类编辑的官方示例句灌进库；表里有数据就不再动，
    # 免得覆盖用户自己加/改的句子。
    edit_types = icfg.get("edit_types", [])
    seed_items: list[dict] = []
    for t in edit_types:
        for s in t.get("seeds", []):
            seed_items.append({
                "kind": t["id"], "label": t["label"], "text": s,
                "need_images": int(t.get("need_images", 1)), "official": 1,
            })
    seeded = store.seed_img2img_prompts(seed_items)
    if seeded:
        print(f"[iwork] img2img prompt library seeded: {seeded}", flush=True)

    def model_conf(model_id: str) -> dict:
        for m in icfg.get("models", []):
            if m["id"] == model_id:
                return m
        raise HTTPException(400, f"还没有接入这个模型：{model_id or '（空）'}")

    @router.get("/options")
    async def options() -> dict:
        return {
            "default_model": icfg.get("default_model", ""),
            "models": store.apply_model_notes("img2img", icfg.get("models", [])),
            "samplers": icfg.get("samplers", []),
            "schedulers": icfg.get("schedulers", []),
            "param_notes": icfg.get("param_notes", {}),
            "max_upload_mb": icfg.get("max_upload_mb", 30),
            "max_images": int(icfg.get("max_images", 3)),
            "max_edge": MAX_KEEP_EDGE,
            "output_dir": str(out_dir),
            "edit_types": edit_types,
            "suggest": {k: v for k, v in (icfg.get("suggest") or {}).items() if k != "note"},
        }

    # ---------- 指令库（13 类编辑类型下的具体句子） ----------

    @router.get("/prompts")
    async def prompts(include_disabled: int = 1) -> dict:
        data = store.list_img2img_prompts(bool(include_disabled))
        data["types"] = edit_types
        return data

    @router.post("/prompts")
    async def save_prompt(payload: dict) -> dict:
        try:
            item = store.upsert_img2img_prompt(payload)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        except Exception as exc:                      # 同 text 重复插入会撞唯一索引
            raise HTTPException(400, f"存不进去：{exc}") from exc
        if not item:
            raise HTTPException(404, "没有这条指令")
        return {"item": item, "types": edit_types}

    @router.delete("/prompts/{pid}")
    async def remove_prompt(pid: int) -> dict:
        if not store.delete_img2img_prompt(pid):
            raise HTTPException(404, "没有这条指令")
        return {"ok": True, "deleted": pid}

    # ---------- 出候选指令（复用反推链路，本地 Qwen3-VL） ----------

    @router.post("/suggest")
    async def suggest(
        files: list[UploadFile] = File(default=[]),
        kind: str = Form(""),
        count: int = Form(0),
        model: str = Form(""),
    ) -> dict:
        scfg = icfg.get("suggest") or {}
        uploads = [f for f in (files or []) if f is not None]
        if not uploads:
            raise HTTPException(400, "先放参考图再让它出候选")
        max_images = int(icfg.get("max_images", 3))
        if len(uploads) > max_images:
            raise HTTPException(400, f"最多 {max_images} 张参考图（现在是 {len(uploads)} 张）")

        names: list[str] = []
        for up in uploads:
            raw = await up.read()
            if not raw:
                raise HTTPException(400, "有一张图片是空的")
            if len(raw) > icfg.get("max_upload_mb", 30) * 1024 * 1024:
                raise HTTPException(400, f"图片超过 {icfg.get('max_upload_mb', 30)}MB，先压缩再传")
            try:
                content, _, _ = await asyncio.to_thread(prepare_source, raw)
            except Exception as exc:
                raise HTTPException(400, f"这张图读不出来：{type(exc).__name__} {exc}") from exc
            try:
                names.append(await client.upload_image(content, safe_filename(up.filename or "source.png", content)))
            except ComfyError as exc:
                raise HTTPException(502, str(exc)) from exc

        n = count or int(scfg.get("count", 4))
        n = max(1, min(n, 8))
        known = {t["id"]: t for t in edit_types}
        instruction = build_suggest_prompt(edit_types, len(names), (kind or "").strip(), n)

        use_model = (model or scfg.get("model") or
                     cfg.get("interrogate", {}).get("default_model", ""))
        if not use_model:
            raise HTTPException(400, "没有可用的文本模型，检查 config 的 img2img.suggest.model")

        wf = build_suggest_workflow(
            use_model,
            scfg.get("clip_type", comfy_cfg.get("clip_type", "stable_diffusion")),
            names, instruction, int(scfg.get("max_length", 768)),
        )
        # 跟出图一样落一条任务记录：这也是一个 ComfyUI 任务，要能按编号回查
        job = store.create_job(
            tool="img2img_suggest", state="running", model=use_model,
            mode=(kind or "").strip() or "auto",
            image=names[0] if names else "",
            image_path=(str(Path(comfy_root) / "input" / names[0]) if (comfy_root and names) else ""),
            original=",".join((u.filename or "") for u in uploads)[:200],
            params=json.dumps({"image_count": len(names), "count": n,
                               "kind": (kind or "").strip()}, ensure_ascii=False),
        )
        started = time.time()
        try:
            async with lock:                      # 和出图共用一把锁：8G 卡别让两个模型同时驻留
                prompt_id, outputs = await client.run_workflow(wf, timeout_seconds=300)
        except ComfyError as exc:
            store.finish_job(job["id"], "error", error=str(exc),
                            seconds=round(time.time() - started, 2))
            raise HTTPException(502, f"出候选失败：{exc}") from exc
        except Exception as exc:
            store.finish_job(job["id"], "error", error=f"{type(exc).__name__}: {exc}",
                            seconds=round(time.time() - started, 2))
            raise HTTPException(502, f"出候选失败：{type(exc).__name__}: {exc}") from exc

        seconds = round(time.time() - started, 2)
        raw = extract_text(outputs)
        items = parse_candidates(raw, known, n)
        store.finish_job(job["id"], "done", seconds=seconds, prompt_id=prompt_id,
                         result="\n".join(f"{it['kind']} | {it['text']}" for it in items))
        return {
            "job_id": job["id"],
            "code": job["code"],
            "prompt_id": prompt_id,
            "seconds": seconds,
            "model": use_model,
            "image_count": len(names),
            "kind": (kind or "").strip(),
            "items": [
                {**it, "label": known.get(it["kind"], {}).get("label", "通用")}
                for it in items
            ],
            "raw": raw[:2000],
        }

    @router.post("/one")
    async def generate(
        files: list[UploadFile] = File(default=[]),
        file: UploadFile | None = File(default=None),
        prompt: str = Form(""),
        model: str = Form(""),
        size: str = Form(""),
        steps: int = Form(0),
        seed: int = Form(-1),
        sampler: str = Form(""),
        scheduler: str = Form(""),
    ) -> dict:
        text = (prompt or "").strip()
        if not text:
            raise HTTPException(400, "指令是空的：写一句「要改什么」，比如 change the shirt to bright red")
        if len(text) > 2000:
            raise HTTPException(400, "指令太长（超过 2000 字符）—— 图生图的指令要短，一条改一件事")

        # 多图：files 是新字段（可多张，顺序 = image 1/2/3），file 是老的单图字段，兼容保留
        uploads = [f for f in (files or []) if f is not None]
        if not uploads and file is not None:
            uploads = [file]
        if not uploads:
            raise HTTPException(400, "没有参考图")
        max_images = int(icfg.get("max_images", 3))
        if len(uploads) > max_images:
            raise HTTPException(400, f"最多 {max_images} 张参考图（现在是 {len(uploads)} 张）")

        model_id = model or icfg.get("default_model", "")
        mc = model_conf(model_id)

        prepared = []          # [(bytes, (w, h), resized, filename)]
        for up in uploads:
            raw = await up.read()
            if not raw:
                raise HTTPException(400, "有一张图片是空的")
            if len(raw) > icfg.get("max_upload_mb", 30) * 1024 * 1024:
                raise HTTPException(400, f"图片超过 {icfg.get('max_upload_mb', 30)}MB，先压缩再传")
            suffix = Path(up.filename or "").suffix.lower()
            if suffix and suffix not in ALLOWED_SUFFIX:
                raise HTTPException(400, f"不支持的格式 {suffix}；用 png / jpg / webp / bmp")
            try:
                content, src_size, resized = await asyncio.to_thread(prepare_source, raw)
            except Exception as exc:
                raise HTTPException(400, f"这张图读不出来：{type(exc).__name__} {exc}") from exc
            prepared.append((content, src_size, resized, up.filename or "source.png"))

        # 尺寸档：keep 跟随原图，其余按 megapixels 等比压到目标像素量
        sizes = {s["id"]: s for s in mc.get("sizes", [])}
        size_id = (size or "").strip() or mc.get("default_size", "1mp")
        if size_id not in sizes:
            raise HTTPException(400, f"没有这个尺寸档：{size_id}")
        chunk = sizes[size_id]
        resolution = "keep resolution" if chunk.get("megapixels") in (0, None) else "resize"
        megapixels = float(chunk.get("megapixels") or 1.0)

        d = mc.get("defaults", {})
        lim = mc.get("limits", {})
        steps = steps or d.get("steps", 8)
        step_lo, step_hi = (lim.get("steps") or [4, 30])
        if not (step_lo <= steps <= step_hi):
            raise HTTPException(400, f"步数要在 {step_lo}–{step_hi} 之间")
        sampler = sampler or d.get("sampler", "euler")
        scheduler = scheduler or d.get("scheduler", "simple")
        if sampler not in sampler_ids:
            raise HTTPException(400, f"不支持的采样器：{sampler}")
        if scheduler not in scheduler_ids:
            raise HTTPException(400, f"不支持的调度器：{scheduler}")

        seed = seed if seed is not None and seed >= 0 else random.randrange(0, 2**31)

        uploaded_names: list[str] = []
        input_paths: list[str] = []
        source_sizes: list[str] = []
        src_size = prepared[0][1]
        resized_any = False
        for content, size_wh, resized, fname in prepared:
            try:
                up_name = await client.upload_image(content, safe_filename(fname, content))
            except ComfyError as exc:
                raise HTTPException(502, str(exc)) from exc
            uploaded_names.append(up_name)
            input_paths.append(str(Path(comfy_root) / "input" / Path(up_name)) if comfy_root else "")
            source_sizes.append(f"{size_wh[0]}×{size_wh[1]}")
            resized_any = resized_any or resized

        params = {
            "instruction": text,
            "size": chunk.get("label", size_id),
            "size_id": size_id,
            "resolution": resolution,
            "megapixels": megapixels if resolution == "resize" else 0,
            "steps": steps,
            "seed": seed,
            "sampler": sampler,
            "scheduler": scheduler,
            "image_count": len(uploaded_names),
            "source_size": source_sizes[0],       # 第一张（image 1）决定画布
            "source_sizes": source_sizes,
            "source_downscaled": resized_any,
            "input_images": uploaded_names,
            "input_paths": input_paths,
            "input_image": uploaded_names[0],     # 单图时代的字段，保留兼容
            "input_image_path": input_paths[0],
            "original": prepared[0][3],
        }
        job = store.create_job(
            tool="img2img",
            state="running",
            model=model_id,
            mode=size_id,
            image=uploaded_names[0],  # 先记输入图，跑完改成输出图
            image_path="",
            original=prepared[0][3],
            params=json.dumps(params, ensure_ascii=False),
            result=text,
        )
        prefix = f"iwork_{job['code']}"
        wf = build_workflow(mc, uploaded_names, text, resolution, megapixels, steps,
                            seed, sampler, scheduler, prefix)

        started = time.time()
        try:
            async with lock:
                prompt_id, outputs = await client.run_workflow(wf)
        except ComfyError as exc:
            store.finish_job(job["id"], "error", error=str(exc),
                             seconds=round(time.time() - started, 2))
            raise HTTPException(502, str(exc)) from exc
        except Exception as exc:
            store.finish_job(job["id"], "error", error=f"{type(exc).__name__}: {exc}",
                             seconds=round(time.time() - started, 2))
            raise

        img = pick_image(outputs)
        if not img:
            store.finish_job(job["id"], "error", error="ComfyUI 没返回图片",
                             seconds=round(time.time() - started, 2), prompt_id=prompt_id)
            raise HTTPException(502, "ComfyUI 没返回图片，去 ComfyUI 侧看日志")

        out_name = img.get("filename") or ""
        sub = img.get("subfolder") or ""
        image_path = str(out_dir / sub / out_name if sub else out_dir / out_name)
        seconds = round(time.time() - started, 2)
        store.finish_job(job["id"], "done", seconds=seconds, prompt_id=prompt_id,
                         image=out_name, image_path=image_path,
                         params=json.dumps(params, ensure_ascii=False))

        return {
            "job_id": job["id"],
            "code": job["code"],
            "prompt_id": prompt_id,
            "image": out_name,
            "image_path": image_path,
            "url": f"/api/img2img/image/{job['id']}",
            "source_url": f"/api/img2img/source/{job['id']}",
            "source_urls": [f"/api/img2img/source/{job['id']}?i={i}"
                            for i in range(len(uploaded_names))],
            "model": model_id,
            "instruction": text,
            "params": params,
            "seconds": seconds,
        }

    @router.get("/results")
    async def results(limit: int = 30) -> dict:
        out = store.list_jobs(tool="img2img", limit=limit)
        return {"items": out["items"], "total": out["total"]}

    @router.get("/image/{job_id}")
    async def job_image(job_id: int):
        """这条任务的产出图。"""
        job = store.get_job(job_id)
        if not job or not job.get("image_path"):
            raise HTTPException(404, "这条任务没有产出图")
        p = Path(job["image_path"])
        if not p.exists():
            raise HTTPException(404, f"图片文件不在了：{p}")
        return FileResponse(p)

    @router.get("/source/{job_id}")
    async def job_source(job_id: int, i: int = 0):
        """这条任务当初喂进去的第 i 张参考图（结果卡片左右对照要用，i 从 0 开始 = 图 1）。"""
        job = store.get_job(job_id)
        if not job:
            raise HTTPException(404, "没有这条任务")
        try:
            params = json.loads(job.get("params") or "{}")
        except Exception:
            params = {}
        paths = params.get("input_paths") or []
        if not paths and params.get("input_image_path"):
            paths = [params["input_image_path"]]   # 单图时代的老记录
        if i < 0 or i >= len(paths):
            raise HTTPException(404, f"这条任务没有第 {i + 1} 张参考图")
        p = Path(paths[i] or "")
        if not p or not p.exists():
            raise HTTPException(404, "参考图文件不在了")
        return FileResponse(p)

    return router