"""涂抹局部重绘（/inpaint）。

链路（SD 系，跟图生图的 FLUX3 完全是两套）：

    CheckpointLoaderSimple(sd15) ─┬─ CLIPTextEncode(prompt) ── positive
                                  ├─ CLIPTextEncode(negative)
                                  └─ VAEEncode(原图)
    LoadImageMask(蒙版, channel=red) ── SetLatentNoiseMask ── KSampler(denoise 0.7) ── VAEDecode

为什么不用 FLUX3 Klein：实测那条链路对蒙版只吐灰块（denoise 1.0 蒙版内糊、0.9 时整图跑飞），
它是 reference-latent 指令编辑模型，没有「填洞」这项能力。详见 docs/img2img/进度.md 末尾的探针一节。

两个必守的点：
1. 蒙版走 RGB 图 + channel="red"（黑底白选区）。用 alpha 通道方向是反的，会变成「选区外全重绘」。
2. 提示词写「这块应该画成什么」（a red bow），不是「把什么改成什么」。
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
from tools_img2img import MAX_KEEP_EDGE, pick_image, prepare_source, safe_filename

ALLOWED_SUFFIX = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}
MASK_THRESHOLD = 128


def prepare_mask(content: bytes, size: tuple[int, int]) -> tuple[bytes, int]:
    """把前端传来的涂抹图整理成「黑底白选区」的 RGB PNG，并裁到原图同尺寸。

    前端导出的是带 alpha 的涂抹层，这里按亮度取阈值；不是这个格式（比如手画的
    RGB 蒙版）也能吃，只要是「亮 = 要改」。
    """
    with Image.open(io.BytesIO(content)) as im:
        rgba = im.convert("RGBA")
        alpha = rgba.getchannel("A")
        gray = rgba.convert("L")
        # alpha 全不透明说明不是涂抹层（普通 RGB 蒙版），退回用亮度判
        if alpha.getextrema()[0] == 255:
            src = gray
        else:
            src = alpha
        if src.size != size:
            src = src.resize(size, Image.LANCZOS)
        bw = src.point(lambda v: 255 if v >= MASK_THRESHOLD else 0)
        painted = sum(1 for v in bw.getdata() if v) if bw.size[0] * bw.size[1] < 1 << 22 else None
        rgb = Image.merge("RGB", (bw, bw, bw))
        buf = io.BytesIO()
        rgb.save(buf, format="PNG")
        if painted is None:
            painted = 1 if bw.histogram()[255] else 0
        return buf.getvalue(), int(painted)


def build_workflow(mc: dict, src_name: str, mask_name: str, prompt: str, negative: str,
                   denoise: float, steps: int, cfg: float, sampler: str, scheduler: str,
                   seed: int, prefix: str) -> dict:
    return {
        "1": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": mc["id"]}},
        "2": {"class_type": "CLIPTextEncode", "inputs": {"text": prompt, "clip": ["1", 1]}},
        "3": {"class_type": "CLIPTextEncode", "inputs": {"text": negative, "clip": ["1", 1]}},
        "4": {"class_type": "LoadImage", "inputs": {"image": src_name}},
        "5": {"class_type": "LoadImageMask", "inputs": {"image": mask_name, "channel": "red"}},
        "6": {"class_type": "VAEEncode", "inputs": {"pixels": ["4", 0], "vae": ["1", 2]}},
        "7": {"class_type": "SetLatentNoiseMask", "inputs": {"samples": ["6", 0], "mask": ["5", 0]}},
        "8": {"class_type": "KSampler", "inputs": {
            "model": ["1", 0], "seed": seed, "steps": steps, "cfg": cfg,
            "sampler_name": sampler, "scheduler": scheduler,
            "positive": ["2", 0], "negative": ["3", 0], "latent_image": ["7", 0],
            "denoise": denoise}},
        "9": {"class_type": "VAEDecode", "inputs": {"samples": ["8", 0], "vae": ["1", 2]}},
        "10": {"class_type": "SaveImage", "inputs": {"images": ["9", 0], "filename_prefix": prefix}},
    }


def build_inpaint_router(cfg: dict, client: ComfyClient, data_dir: Path, store: Store) -> APIRouter:
    router = APIRouter(prefix="/api/inpaint")
    lock = asyncio.Lock()

    icfg = cfg["inpaint"]
    comfy_cfg = cfg["comfy"]
    out_dir = (data_dir.parent / comfy_cfg.get("launcher", {}).get("output_dir",
                                                              "data/comfy-output")).resolve()
    comfy_root = comfy_cfg.get("launcher", {}).get("comfy_root", "")

    def model_conf(model_id: str) -> dict:
        for m in icfg.get("models", []):
            if m["id"] == model_id:
                return m
        raise HTTPException(400, f"没有这个模型：{model_id}")

    @router.get("/options")
    async def options() -> dict:
        models = store.apply_model_notes("inpaint", list(icfg.get("models", [])))
        dm = icfg.get("default_model") or (models[0]["id"] if models else "")
        return {
            "models": models,
            "default_model": dm,
            "max_edge": icfg.get("max_edge", MAX_KEEP_EDGE),
            "param_notes": icfg.get("param_notes", {}),
        }

    @router.post("")
    async def inpaint(
        image: UploadFile = File(...),
        mask: UploadFile = File(...),
        prompt: str = Form(...),
        negative: str = Form(""),
        model: str = Form(""),
        denoise: float = Form(0.0),
        steps: int = Form(0),
        cfg_value: float = Form(0.0, alias="cfg"),
        seed: int = Form(-1),
    ) -> dict:
        text = (prompt or "").strip()
        if not text:
            raise HTTPException(400, "写一句「这块要画成什么」再出图")

        raw = await image.read()
        mask_raw = await mask.read()
        if not raw:
            raise HTTPException(400, "原图是空的")
        if not mask_raw:
            raise HTTPException(400, "蒙版是空的")

        if (Path(image.filename or "").suffix.lower() not in ALLOWED_SUFFIX
                and Path(image.filename or "").suffix):
            raise HTTPException(400, "原图请用 png / jpg / webp / bmp")

        model_id = (model or "").strip() or icfg.get("default_model", "")
        mc = model_conf(model_id)
        max_edge = int(icfg.get("max_edge", MAX_KEEP_EDGE))

        content, src_size, resized = await asyncio.to_thread(prepare_source, raw, max_edge)
        mask_png, painted = await asyncio.to_thread(prepare_mask, mask_raw, src_size)
        if not painted:
            raise HTTPException(400, "蒙版是空的：先在图上涂抹要改的地方")

        d = mc.get("defaults", {})
        lim = mc.get("limits", {})
        dn = denoise or d.get("denoise", 0.7)
        lo, hi = (lim.get("denoise") or [0.3, 1.0])
        dn = min(max(float(dn), lo), hi)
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
        mask_name = await client.upload_image(mask_png, safe_filename("mask.png", mask_png))

        params = {
            "prompt": text, "negative": negative,
            "denoise": dn, "steps": st, "cfg": cf,
            "sampler": sampler, "scheduler": scheduler, "seed": sd,
            "source_size": f"{src_size[0]}×{src_size[1]}",
            "source_downscaled": resized,
            "mask_painted": painted,
            "input_image": src_name,
            "input_image_path": str(Path(comfy_root) / "input" / Path(src_name)) if comfy_root else "",
            "mask_image": mask_name,
            "mask_image_path": str(Path(comfy_root) / "input" / Path(mask_name)) if comfy_root else "",
        }
        job = store.create_job(
            tool="inpaint", state="running", model=model_id, mode="mask",
            image=src_name,
            image_path=params["input_image_path"],
            original=image.filename or "",
            params=json.dumps(params, ensure_ascii=False),
            result=text,
        )

        prefix = f"iwork_{job['code']}"
        wf = build_workflow(mc, src_name, mask_name, text, negative, dn, st, cf,
                            sampler, scheduler, sd, prefix)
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
            "url": f"/api/inpaint/image/{job['id']}",
            "source_url": f"/api/inpaint/source/{job['id']}",
            "mask_url": f"/api/inpaint/mask/{job['id']}",
            "model": model_id,
            "params": params,
            "seconds": seconds,
        }

    @router.get("/results")
    async def results(limit: int = 30) -> dict:
        out = store.list_jobs(tool="inpaint", limit=limit)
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

    def _param_path(job: dict, key: str) -> str:
        try:
            params = json.loads(job.get("params") or "{}")
        except Exception:
            params = {}
        return params.get(key) or ""

    @router.get("/source/{job_id}")
    async def job_source(job_id: int):
        """这条任务的原图（结果卡片左右对照用）。"""
        job = store.get_job(job_id)
        if not job:
            raise HTTPException(404, "没有这条任务")
        p = Path(_param_path(job, "input_image_path") or "")
        if not p or not p.exists():
            raise HTTPException(404, "原图文件不在了")
        return FileResponse(p)

    @router.get("/mask/{job_id}")
    async def job_mask(job_id: int):
        """当时用的蒙版（白色 = 改过的地方），排查「怎么只改了这块」时看。"""
        job = store.get_job(job_id)
        if not job:
            raise HTTPException(404, "没有这条任务")
        p = Path(_param_path(job, "mask_image_path") or "")
        if not p or not p.exists():
            raise HTTPException(404, "蒙版文件不在了")
        return FileResponse(p)

    return router