"""结构控制（/control）：拿一张参考图，按它的轮廓 / 线稿 / 深度 / 姿态出新图。

底模统一是 Anima 系（anima-turbo / anima-base / anima-aesthetic，扩散 UNet + qwen_3_06b_base 文本编码 + qwen_image_vae）。

四种控制方式（全部 1024×1024 方图）：

  outline  参考图 → CannyEdgePreprocessor → AnimaLLLiteApply(anima-lllite-any-test-like-v2)
  lineart  参考图 → LineArtPreprocessor   → AnimaLLLiteApply(anima-lllite-any-test-like-v2)
  depth    参考图 → LoadDA3Model → DA3Inference(mono) → DA3Render(depth) → AnimaLLLiteApply(anima-lllite-depth-1)
  pose     参考图 → AnimaPoseControl(R0_thin, 1024) → VAEEncode → LoraLoaderModelOnly(anima_pose_preview2)
                  → AnimaControlApply(control_embedder_path=anima_pose_preview2) → KSampler

注意两个实读源码才发现的传参坑（docs/control/进度.md 有记）：
1. DA3Render 的 normalization / apply_sky_clip 是动态下拉子参数，API 里键名要写成
   "output.normalization" / "output.apply_sky_clip"，写成裸键会被 /prompt 校验拒掉。
2. 控制图与潜变量必须同尺寸：参考图在后端先等比缩进 1024×1024 白底方画布（不裁切），
   各预处理器 resolution 统一 1024，EmptySD3LatentImage 也固定 1024×1024。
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
from tools_img2img import safe_filename

ALLOWED_SUFFIX = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}


def encode_control_source(raw: bytes, canvas: int) -> tuple[bytes, tuple[int, int], bool]:
    """参考图 → 白底 canvas×canvas 方图（等比缩进、居中、不裁切）。透明区域合成到白底。"""
    with Image.open(io.BytesIO(raw)) as im:
        size0 = im.size
        if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
            rgba = im.convert("RGBA")
            bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
            bg.alpha_composite(rgba)
            src = bg.convert("RGB")
        else:
            src = im.convert("RGB")
        w, h = src.size
        k = min(canvas / float(w), canvas / float(h))
        nw = max(1, int(round(w * k)))
        nh = max(1, int(round(h * k)))
        resized = (nw != w or nh != h)
        if resized:
            src = src.resize((nw, nh), Image.LANCZOS)
        out = Image.new("RGB", (canvas, canvas), (255, 255, 255))
        out.paste(src, ((canvas - nw) // 2, (canvas - nh) // 2))
        buf = io.BytesIO()
        out.save(buf, format="PNG")
        return buf.getvalue(), size0, resized


def _preprocessor(mode: dict, canvas: int) -> dict:
    pre = mode.get("preprocess")
    if pre == "canny":
        return {"ctrl": {"class_type": "CannyEdgePreprocessor", "inputs": {
            "image": ["6", 0], "low_threshold": 100, "high_threshold": 200,
            "resolution": canvas}}}
    if pre == "lineart":
        return {"ctrl": {"class_type": "LineArtPreprocessor", "inputs": {
            "image": ["6", 0], "coarse": "disable", "resolution": canvas}}}
    if pre == "depth":
        return {
            "c1": {"class_type": "LoadDA3Model", "inputs": {
                "model_name": "depth_anything_3_mono_large.safetensors",
                "weight_dtype": "default"}},
            "c2": {"class_type": "DA3Inference", "inputs": {
                "da3_model": ["c1", 0], "image": ["6", 0], "resolution": 504,
                "resize_method": "upper_bound_resize", "mode": "mono"}},
            "ctrl": {"class_type": "DA3Render", "inputs": {
                "da3_geometry": ["c2", 0], "output": "depth",
                "output.normalization": "v2_style", "output.apply_sky_clip": False}},
        }
    raise HTTPException(500, f"控制方式 {mode.get('id')} 的预处理没有实现：{pre}")


def build_workflow(mc: dict, mode: dict, src_name: str, prompt: str, negative: str,
                   strength: float, steps: int, cfg: float, seed: int, prefix: str,
                   canvas: int = 1024, pose_style: str = "R0_thin") -> dict:
    g: dict = {
        "1": {"class_type": "UNETLoader", "inputs": {
            "unet_name": mc["id"], "weight_dtype": mc.get("weight_dtype", "default")}},
        "2": {"class_type": "CLIPLoader", "inputs": {
            "clip_name": mc["clip"], "type": mc.get("clip_type", "wan")}},
        "3": {"class_type": "VAELoader", "inputs": {"vae_name": mc["vae"]}},
        "4": {"class_type": "CLIPTextEncode", "inputs": {"text": prompt, "clip": ["2", 0]}},
        "5": {"class_type": "CLIPTextEncode", "inputs": {"text": negative, "clip": ["2", 0]}},
        "6": {"class_type": "LoadImage", "inputs": {"image": src_name}},
        "10": {"class_type": "EmptySD3LatentImage", "inputs": {
            "width": canvas, "height": canvas, "batch_size": 1}},
        "12": {"class_type": "VAEDecode", "inputs": {"samples": ["11", 0], "vae": ["3", 0]}},
        "13": {"class_type": "SaveImage", "inputs": {
            "images": ["12", 0], "filename_prefix": prefix}},
    }
    ksampler = {
        "seed": seed, "steps": steps, "cfg": cfg,
        "sampler_name": mc.get("defaults", {}).get("sampler", "euler"),
        "scheduler": mc.get("defaults", {}).get("scheduler", "simple"),
        "positive": ["4", 0], "negative": ["5", 0], "latent_image": ["10", 0],
        "denoise": 1.0,
    }
    kind = mode.get("kind")
    if kind == "lllite":
        g.update(_preprocessor(mode, canvas))
        g["7"] = {"class_type": "ModelPatchLoader", "inputs": {"name": mode["patch"]}}
        g["8"] = {"class_type": "AnimaLLLiteApply", "inputs": {
            "model": ["1", 0], "model_patch": ["7", 0], "image": ["ctrl", 0],
            "strength": strength, "start_percent": 0.0, "end_percent": 1.0}}
        ksampler["model"] = ["8", 0]
        g["14"] = {"class_type": "SaveImage", "inputs": {
            "images": ["ctrl", 0], "filename_prefix": prefix + "_map"}}
    elif kind == "pose_adapter":
        g["20"] = {"class_type": "AnimaPoseControl", "inputs": {
            "style": pose_style, "hands": True, "face": True, "feet": True, "redetect": True,
            "resolution": canvas, "pose_json": "", "image": ["6", 0]}}
        g["22"] = {"class_type": "VAEEncode", "inputs": {"pixels": ["20", 0], "vae": ["3", 0]}}
        g["23"] = {"class_type": "LoraLoaderModelOnly", "inputs": {
            "model": ["1", 0], "lora_name": mode["lora"], "strength_model": 1.0}}
        g["24"] = {"class_type": "AnimaControlApply", "inputs": {
            "model": ["23", 0], "control_latent": ["22", 0],
            "control_embedder_path": mode["lora"], "strength": strength}}
        ksampler["model"] = ["24", 0]
        g["14"] = {"class_type": "SaveImage", "inputs": {
            "images": ["20", 0], "filename_prefix": prefix + "_map"}}
    else:
        raise HTTPException(500, f"控制方式 {mode.get('id')} 的链路类型没有实现：{kind}")
    g["11"] = {"class_type": "KSampler", "inputs": ksampler}
    return g


def _node_image(outputs: dict, node_id: str) -> dict | None:
    out = outputs.get(node_id)
    if isinstance(out, dict):
        imgs = out.get("images")
        if isinstance(imgs, list) and imgs:
            return imgs[0]
    return None


def _find_image(outputs: dict, suffix: str, prefer_node: str | None = None) -> dict | None:
    """先看指定节点，再在所有输出里按文件名后缀找（防止节点号变动）。"""
    if prefer_node:
        it = _node_image(outputs, prefer_node)
        if it:
            return it
    for out in outputs.values():
        if not isinstance(out, dict):
            continue
        for it in out.get("images") or []:
            if str(it.get("filename") or "").endswith(suffix):
                return it
    return None


def build_control_router(cfg: dict, client: ComfyClient, data_dir: Path, store: Store) -> APIRouter:
    router = APIRouter(prefix="/api/control")
    lock = asyncio.Lock()

    ccfg = cfg["control"]
    comfy_cfg = cfg["comfy"]
    out_dir = (data_dir.parent / comfy_cfg.get("launcher", {}).get("output_dir",
                                                              "data/comfy-output")).resolve()
    comfy_root = comfy_cfg.get("launcher", {}).get("comfy_root", "")
    canvas = int(ccfg.get("canvas", 1024))

    def model_conf(model_id: str) -> dict:
        for m in ccfg.get("models", []):
            if m["id"] == model_id:
                return m
        raise HTTPException(400, f"没有这个模型：{model_id}")

    def mode_conf(mode_id: str) -> dict:
        for m in ccfg.get("modes", []):
            if m["id"] == mode_id:
                return m
        raise HTTPException(400, f"没有这个控制方式：{mode_id}")

    @router.get("/options")
    async def options() -> dict:
        models = store.apply_model_notes("control", list(ccfg.get("models", [])))
        modes = list(ccfg.get("modes", []))
        dm = ccfg.get("default_model") or (models[0]["id"] if models else "")
        dmode = ccfg.get("default_mode") or (modes[0]["id"] if modes else "")
        return {
            "models": models,
            "default_model": dm,
            "modes": modes,
            "default_mode": dmode,
            "canvas": canvas,
            "param_notes": ccfg.get("param_notes", {}),
        }

    @router.post("")
    async def control(
        image: UploadFile = File(...),
        prompt: str = Form(""),
        negative: str = Form(""),
        model: str = Form(""),
        mode: str = Form(""),
        strength: float = Form(-1.0),
        steps: int = Form(0),
        cfg_value: float = Form(0.0, alias="cfg"),
        seed: int = Form(-1),
        pose_style: str = Form(""),
    ) -> dict:
        text = (prompt or "").strip()
        if not text:
            raise HTTPException(400, "写一句要生成的画面内容（人物 / 服饰 / 场景 / 光影）再出图")

        raw = await image.read()
        if not raw:
            raise HTTPException(400, "参考图是空的")
        if (Path(image.filename or "").suffix.lower() not in ALLOWED_SUFFIX
                and Path(image.filename or "").suffix):
            raise HTTPException(400, "参考图请用 png / jpg / webp / bmp")

        model_id = (model or "").strip() or ccfg.get("default_model", "")
        mc = model_conf(model_id)
        mode_id = (mode or "").strip() or ccfg.get("default_mode", "")
        md = mode_conf(mode_id)

        # 强度：表单传 -1 用该方式默认；夹到该方式的区间
        slo, shi = (md.get("strength") or [0.0, 2.0])
        st_raw = float(md.get("default_strength", 1.0)) if strength is None or strength < 0 else float(strength)
        st = min(max(st_raw, float(slo)), float(shi))

        d = mc.get("defaults", {})
        lim = mc.get("limits", {})
        step_n = int(steps or d.get("steps", 8))
        ls, hs = (lim.get("steps") or [4, 40])
        step_n = min(max(step_n, ls), hs)
        cf = float(cfg_value or d.get("cfg", 1.0))
        lc, hc = (lim.get("cfg") or [1.0, 7.0])
        cf = min(max(cf, lc), hc)
        sd = seed if seed is not None and seed >= 0 else random.randrange(0, 2**31)

        pstyle = (pose_style or "").strip() or md.get("pose_style") or "R0_thin"
        allowed_styles = [s[0] for s in (md.get("pose_styles") or [])]
        if allowed_styles and pstyle not in allowed_styles:
            raise HTTPException(400, f"没有这个姿态骨架风格：{pstyle}")

        def prep() -> tuple[bytes, tuple[int, int], bool]:
            return encode_control_source(raw, canvas)

        try:
            content, src_size, resized = await asyncio.to_thread(prep)
        except Exception as exc:
            raise HTTPException(400, f"这张图读不出来：{type(exc).__name__} {exc}") from exc

        src_name = await client.upload_image(content, safe_filename(image.filename or "source.png", content))

        params = {
            "prompt": text, "negative": negative,
            "mode": mode_id, "mode_label": md.get("label", mode_id),
            "strength": round(st, 2), "steps": step_n, "cfg": cf,
            "sampler": d.get("sampler", "euler"), "scheduler": d.get("scheduler", "simple"),
            "seed": sd,
            "source_size": f"{src_size[0]}×{src_size[1]}",
            "canvas_size": f"{canvas}×{canvas}",
            "source_resized": resized,
            "input_image": src_name,
            "input_image_path": str(Path(comfy_root) / "input" / Path(src_name)) if comfy_root else "",
        }
        if md.get("kind") == "pose_adapter":
            params["pose_style"] = pstyle
        elif md.get("patch"):
            params["patch"] = md["patch"]

        job = store.create_job(
            tool="control", state="running", model=model_id, mode=mode_id,
            image=src_name,
            image_path=params["input_image_path"],
            original=image.filename or "",
            params=json.dumps(params, ensure_ascii=False),
            result=text,
        )

        prefix = f"iwork_{job['code']}"
        wf = build_workflow(mc, md, src_name, text, negative, st, step_n, cf, sd, prefix,
                            canvas=canvas, pose_style=pstyle)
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

        img = _find_image(outputs, f"{prefix}_00001_.png", prefer_node="13") or _find_image(outputs, ".png", "13")
        if not img:
            store.finish_job(job["id"], "error", error="ComfyUI 没返回图片",
                             seconds=round(time.time() - started, 2), prompt_id=prompt_id)
            raise HTTPException(502, "ComfyUI 没返回图片，去 ComfyUI 侧看日志")

        out_name = img.get("filename") or ""
        sub = img.get("subfolder") or ""
        image_path = str(out_dir / sub / out_name if sub else out_dir / out_name)
        map_it = _find_image(outputs, "_map_00001_.png", prefer_node="14")
        if map_it:
            m_sub = map_it.get("subfolder") or ""
            params["map_image"] = map_it.get("filename") or ""
            params["map_image_path"] = str(out_dir / m_sub / params["map_image"] if m_sub else out_dir / params["map_image"])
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
            "url": f"/api/control/image/{job['id']}",
            "source_url": f"/api/control/source/{job['id']}",
            "map_url": f"/api/control/map/{job['id']}" if map_it else "",
            "model": model_id,
            "mode": mode_id,
            "params": params,
            "seconds": seconds,
        }

    @router.get("/results")
    async def results(limit: int = 30) -> dict:
        out = store.list_jobs(tool="control", limit=limit)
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
        job = store.get_job(job_id)
        if not job:
            raise HTTPException(404, "没有这条任务")
        try:
            params = json.loads(job.get("params") or "{}")
        except Exception:
            params = {}
        p = Path(params.get("input_image_path") or "")
        if not p or not p.exists():
            raise HTTPException(404, "参考图文件不在了")
        return FileResponse(p)

    @router.get("/map/{job_id}")
    async def job_map(job_id: int):
        """控制图（预处理后的轮廓 / 线稿 / 深度 / 骨架）。"""
        job = store.get_job(job_id)
        if not job:
            raise HTTPException(404, "没有这条任务")
        try:
            params = json.loads(job.get("params") or "{}")
        except Exception:
            params = {}
        p = Path(params.get("map_image_path") or "")
        if not p or not p.exists():
            raise HTTPException(404, "控制图文件不在了")
        return FileResponse(p)

    return router