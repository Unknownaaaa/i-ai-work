"""扩图（/outpaint）：把画布往四周接出去，写一句「接出来的是什么」。

链路（SD 系，Checkpoint 直接跑，不需要专用 inpaint 模型）：

    CheckpointLoaderSimple ─┬─ CLIPTextEncode(prompt) ── positive
                            ├─ CLIPTextEncode(negative)
                            └─ LoadImage(原图) ─ ImagePadForOutpaint(left/top/right/bottom, feathering)
                                                    ├─ IMAGE ─ VAEEncode ─ SetLatentNoiseMask ─ KSampler(denoise 1.0)
                                                    └─ MASK ───────────────────────────┘
    VAEDecode ─ SaveImage

三个必守的点（探针 docs/outpaint/进度.md 有对照）：
1. 提示词写「要接出来的那块是什么」（背景 / 环境），别把原图里的人物写进去 ——
   SD1.5 会在扩出来的空白里再画一个一模一样的人。
2. denoise 固定 1.0：扩出来的区域是纯空白，等于整块重画。
3. 画布宽高都要 8 的倍数（VAE 要求）；长边 ≤ max_edge，超了先把原图等比缩小，
   各方向扩出来的像素按同一比例缩，避免 SDXL 在 8G 卡上 OOM。
"""
from __future__ import annotations

import asyncio
import io
import json
import random
import time
from pathlib import Path

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from PIL import Image

from comfy import ComfyClient, ComfyError
from store import Store
from tools_img2img import pick_image, safe_filename

ALLOWED_SUFFIX = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}


def plan_layout(w0: int, h0: int, pads: tuple[int, int, int, int],
                max_edge: int, max_pad: int) -> tuple[int, int, int, int, int, int]:
    """算最终怎么摆：返回 (sw, sh, left, top, right, bottom)，全部 8 对齐。

    pads 是用户按原图给的 (左, 上, 右, 下) 像素；最终画布长边超 max_edge 时，
    原图和各方向扩量按同一个比例缩，保持构图比例不变。
    """
    raw = [min(max(int(v or 0), 0), max_pad) for v in pads]
    raw = [int(round(v / 8.0)) * 8 for v in raw]
    if sum(raw) == 0:
        raise ValueError(f"至少选一个方向往外扩（每边 0–{max_pad} 像素）")

    k = 1.0
    for _ in range(4):
        left, top, right, bottom = [int(round(v * k / 8.0)) * 8 for v in raw]
        sw = max(64, int(w0 * k) // 8 * 8) if k < 1 else max(64, w0 // 8 * 8)
        sh = max(64, int(h0 * k) // 8 * 8) if k < 1 else max(64, h0 // 8 * 8)
        canvas_w, canvas_h = sw + left + right, sh + top + bottom
        if max(canvas_w, canvas_h) <= max_edge:
            return sw, sh, left, top, right, bottom
        k *= (max_edge / float(max(canvas_w, canvas_h))) * 0.999
    raise ValueError("扩不出合适的画布尺寸：把每边像素调小一点")


def encode_source(content: bytes, sw: int, sh: int) -> tuple[bytes, tuple[int, int]]:
    """透明区域合成到白底（同图生图），再缩放到 (sw, sh) 的 PNG。"""
    with Image.open(io.BytesIO(content)) as im:
        size0 = im.size
        if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
            rgba = im.convert("RGBA")
            canvas = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
            canvas.alpha_composite(rgba)
            out_im = canvas.convert("RGB")
        else:
            out_im = im.convert("RGB")
        if out_im.size != (sw, sh):
            out_im = out_im.resize((sw, sh), Image.LANCZOS)
        buf = io.BytesIO()
        out_im.save(buf, format="PNG")
        return buf.getvalue(), size0


def build_workflow(mc: dict, src_name: str, prompt: str, negative: str,
                   pads: tuple[int, int, int, int], feathering: int,
                   steps: int, cfg: float, sampler: str, scheduler: str,
                   seed: int, prefix: str) -> dict:
    left, top, right, bottom = pads
    return {
        "1": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": mc["id"]}},
        "2": {"class_type": "CLIPTextEncode", "inputs": {"text": prompt, "clip": ["1", 1]}},
        "3": {"class_type": "CLIPTextEncode", "inputs": {"text": negative, "clip": ["1", 1]}},
        "4": {"class_type": "LoadImage", "inputs": {"image": src_name}},
        "5": {"class_type": "ImagePadForOutpaint", "inputs": {
            "image": ["4", 0], "left": left, "top": top, "right": right, "bottom": bottom,
            "feathering": feathering}},
        "6": {"class_type": "VAEEncode", "inputs": {"pixels": ["5", 0], "vae": ["1", 2]}},
        "7": {"class_type": "SetLatentNoiseMask", "inputs": {"samples": ["6", 0], "mask": ["5", 1]}},
        "8": {"class_type": "KSampler", "inputs": {
            "model": ["1", 0], "seed": seed, "steps": steps, "cfg": cfg,
            "sampler_name": sampler, "scheduler": scheduler,
            "positive": ["2", 0], "negative": ["3", 0], "latent_image": ["7", 0],
            "denoise": 1.0}},
        "9": {"class_type": "VAEDecode", "inputs": {"samples": ["8", 0], "vae": ["1", 2]}},
        "10": {"class_type": "SaveImage", "inputs": {"images": ["9", 0], "filename_prefix": prefix}},
    }


def build_outpaint_router(cfg: dict, client: ComfyClient, data_dir: Path, store: Store) -> APIRouter:
    router = APIRouter(prefix="/api/outpaint")
    lock = asyncio.Lock()

    ocfg = cfg["outpaint"]
    comfy_cfg = cfg["comfy"]
    out_dir = (data_dir.parent / comfy_cfg.get("launcher", {}).get("output_dir",
                                                              "data/comfy-output")).resolve()
    comfy_root = comfy_cfg.get("launcher", {}).get("comfy_root", "")

    def model_conf(model_id: str) -> dict:
        for m in ocfg.get("models", []):
            if m["id"] == model_id:
                return m
        raise HTTPException(400, f"没有这个模型：{model_id}")

    @router.get("/options")
    async def options() -> dict:
        models = store.apply_model_notes("outpaint", list(ocfg.get("models", [])))
        dm = ocfg.get("default_model") or (models[0]["id"] if models else "")
        return {
            "models": models,
            "default_model": dm,
            "max_edge": ocfg.get("max_edge", 1280),
            "max_pad": ocfg.get("max_pad", 512),
            "param_notes": ocfg.get("param_notes", {}),
        }

    @router.post("")
    async def outpaint(
        image: UploadFile = File(...),
        prompt: str = Form(...),
        negative: str = Form(""),
        model: str = Form(""),
        left: int = Form(0),
        top: int = Form(0),
        right: int = Form(0),
        bottom: int = Form(0),
        steps: int = Form(0),
        cfg_value: float = Form(0.0, alias="cfg"),
        seed: int = Form(-1),
    ) -> dict:
        text = (prompt or "").strip()
        if not text:
            raise HTTPException(400, "写一句「要接出来的地方是什么」（背景 / 环境）再出图")

        raw = await image.read()
        if not raw:
            raise HTTPException(400, "原图是空的")
        if (Path(image.filename or "").suffix.lower() not in ALLOWED_SUFFIX
                and Path(image.filename or "").suffix):
            raise HTTPException(400, "原图请用 png / jpg / webp / bmp")

        model_id = (model or "").strip() or ocfg.get("default_model", "")
        mc = model_conf(model_id)
        max_edge = int(ocfg.get("max_edge", 1280))
        max_pad = int(ocfg.get("max_pad", 512))
        feathering = int(ocfg.get("feathering", 40))

        def prep() -> tuple[bytes, tuple[int, int], tuple[int, int], tuple[int, int, int, int]]:
            with Image.open(io.BytesIO(raw)) as im:
                w0, h0 = im.size
            sw, sh, l, t, r, b = plan_layout(w0, h0, (left, top, right, bottom), max_edge, max_pad)
            png, size0 = encode_source(raw, sw, sh)
            return png, size0, (sw, sh), (l, t, r, b)

        try:
            content, src_size, work_size, pads = await asyncio.to_thread(prep)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        except Exception as exc:
            raise HTTPException(400, f"这张图读不出来：{type(exc).__name__} {exc}") from exc

        d = mc.get("defaults", {})
        lim = mc.get("limits", {})
        st = int(steps or d.get("steps", 20))
        slo, shi = (lim.get("steps") or [8, 40])
        st = min(max(st, slo), shi)
        cf = float(cfg_value or d.get("cfg", 7.0))
        clo, chi = (lim.get("cfg") or [1.0, 12.0])
        cf = min(max(cf, clo), chi)
        sampler = d.get("sampler", "dpmpp_2m")
        scheduler = d.get("scheduler", "karras")
        sd = seed if seed is not None and seed >= 0 else random.randrange(0, 2**31)

        src_name = await client.upload_image(content, safe_filename(image.filename or "source.png", content))

        l, t, r, b = pads
        canvas_size = (work_size[0] + l + r, work_size[1] + t + b)
        params = {
            "prompt": text, "negative": negative,
            "denoise": 1.0, "steps": st, "cfg": cf,
            "sampler": sampler, "scheduler": scheduler, "seed": sd,
            "pad": {"left": l, "top": t, "right": r, "bottom": b},
            "feathering": feathering,
            "source_size": f"{src_size[0]}×{src_size[1]}",
            "work_size": f"{work_size[0]}×{work_size[1]}",
            "canvas_size": f"{canvas_size[0]}×{canvas_size[1]}",
            "source_resized": work_size != src_size,
            "input_image": src_name,
            "input_image_path": str(Path(comfy_root) / "input" / Path(src_name)) if comfy_root else "",
        }
        job = store.create_job(
            tool="outpaint", state="running", model=model_id, mode="outpaint",
            image=src_name,
            image_path=params["input_image_path"],
            original=image.filename or "",
            params=json.dumps(params, ensure_ascii=False),
            result=text,
        )

        prefix = f"iwork_{job['code']}"
        wf = build_workflow(mc, src_name, text, negative, pads, feathering,
                            st, cf, sampler, scheduler, sd, prefix)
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
            raise HTTPException(502, f"{type(exc).__name__}: {exc}") from exc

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
            "url": f"/api/outpaint/image/{job['id']}",
            "source_url": f"/api/outpaint/source/{job['id']}",
            "model": model_id,
            "params": params,
            "seconds": seconds,
        }

    @router.get("/results")
    async def results(limit: int = 30) -> dict:
        out = store.list_jobs(tool="outpaint", limit=limit)
        return {"items": out["items"], "total": out["total"]}

    @router.get("/image/{job_id}")
    async def job_image(job_id: int):
        job = store.get_job(job_id)
        if not job or not job.get("image_path"):
            raise HTTPException(404, "这条任务没有产出图")
        p = Path(job["image_path"])
        if not p.exists():
            raise HTTPException(404, f"图片文件不在了：{p}")
        return FileResponse(p)

    @router.get("/source/{job_id}")
    async def job_source(job_id: int):
        """这条任务的原图（结果卡片左右对照用）。"""
        job = store.get_job(job_id)
        if not job:
            raise HTTPException(404, "没有这条任务")
        try:
            params = json.loads(job.get("params") or "{}")
        except Exception:
            params = {}
        p = Path(params.get("input_image_path") or "")
        if not p or not p.exists():
            raise HTTPException(404, "原图文件不在了")
        return FileResponse(p)

    return router