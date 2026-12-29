"""读图反推提示词 —— FastAPI 路由。

链路：上传图 → ComfyUI LoadImage → Qwen3-VL（TextGenerateV2）→ PreviewAny 取文本。
批量由前端逐张串行调用，后端用一把锁保证同一时刻只跑一张，避免 8G 显存被并发挤爆。
"""
from __future__ import annotations

import asyncio
import io
import re
import time
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from PIL import Image

from comfy import ComfyClient, ComfyError
from store import Store

ALLOWED_SUFFIX = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}

# 两套指令：tag 走采样（出 danbooru 风格标签串），describe 走 greedy（出自然句）
INSTRUCTIONS = {
    "tag": (
        "Look at this image and output ONE line of comma-separated Danbooru-style tags in English, "
        "usable as a prompt for an anime image generation model. "
        "Write every feature as a noun phrase (hair color + length, eye color, garment + color), never as a bare adjective. "
        "Order: subject count and type, hair, eyes, clothing and accessories, pose, framing, background, "
        "lighting, art style, rendering quality. "
        "Example: 1girl, solo, long brown hair, green eyes, red sleeveless dress, black belt, silver necklace, "
        "standing, full body, plain white background, soft lighting, anime style, high quality. "
        "Lowercase, no sentences, no explanations, no weights, no numbering, tags separated by commas."
    ),
    "describe": (
        "Analyze this image and write ONE prompt paragraph in English suitable for an image generation model. "
        "Cover: subject and count, age impression, hair color and length, face, garment type with its actual colors, "
        "sleeve and skirt/pants structure, accessories, pose, camera angle and framing, lighting, "
        "background (state its actual color when plain), art style and rendering. "
        "Describe only what is clearly visible; never guess. Output only the prompt, no explanation, no numbering."
    ),
}


def flatten_to_white(content: bytes) -> bytes:
    """透明 PNG 直接喂给模型会被当成黑底，先把透明区域合到白底。"""
    try:
        with Image.open(io.BytesIO(content)) as im:
            if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
                rgba = im.convert("RGBA")
                canvas = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
                canvas.alpha_composite(rgba)
                out_im = canvas.convert("RGB")
            else:
                out_im = im.convert("RGB")
            buf = io.BytesIO()
            out_im.save(buf, format="PNG")
            return buf.getvalue()
    except Exception:
        return content


def build_workflow(clip_type: str, model: str, image_name: str, mode: str, max_length: int, seed: int = 0) -> dict:
    inputs: dict = {
        "clip": ["1", 0],
        "prompt": INSTRUCTIONS[mode],
        "max_length": max_length,
        "sampling_mode": "on" if mode == "tag" else "off",
        "images.image1": ["2", 0],
        "thinking": False,
        "use_default_template": True,
    }
    if mode == "tag":
        inputs.update({
            "sampling_mode.temperature": 0.7,
            "sampling_mode.top_k": 64,
            "sampling_mode.top_p": 0.95,
            "sampling_mode.min_p": 0.05,
            "sampling_mode.repetition_penalty": 1.05,
            "sampling_mode.presence_penalty": 0.0,
            "sampling_mode.seed": seed,
        })
    return {
        "1": {"class_type": "CLIPLoader", "inputs": {"clip_name": model, "type": clip_type}},
        "2": {"class_type": "LoadImage", "inputs": {"image": image_name}},
        "3": {"class_type": "TextGenerateV2", "inputs": inputs},
        "4": {"class_type": "PreviewAny", "inputs": {"source": ["3", 0]}},
    }


def extract_text(outputs: dict) -> str:
    """从 history outputs 里捞出第一段文本。"""
    for node_out in outputs.values():
        if not isinstance(node_out, dict):
            continue
        text = node_out.get("text")
        if isinstance(text, list) and text and isinstance(text[0], str):
            return text[0].strip()
        if isinstance(text, str) and text.strip():
            return text.strip()
    return ""


def safe_filename(original: str) -> str:
    stem = Path(original).stem
    suffix = Path(original).suffix.lower()
    if suffix not in ALLOWED_SUFFIX:
        raise HTTPException(400, f"不支持的图片格式：{suffix or '无后缀'}")
    clean = re.sub(r"[^0-9A-Za-z_-]", "_", stem)[:40] or "img"
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    # 内容一律被 flatten_to_white 转成 PNG，文件名后缀跟着统一，避免 ComfyUI 解码时按后缀误判
    return f"iwork_{stamp}_{clean}.png"


def build_router(cfg: dict, client: ComfyClient, data_dir: Path, store: Store) -> APIRouter:
    """data_dir 现在只用于占位（历史记录已并入 jobs 表），保留签名方便以后工具落文件。"""
    router = APIRouter(prefix="/api/interrogate")
    lock = asyncio.Lock()

    icfg = cfg["interrogate"]
    comfy_cfg = cfg["comfy"]

    @router.get("/models")
    async def models() -> dict:
        try:
            files = await client.text_encoder_files()
        except Exception as exc:  # ComfyUI 没起的时候要能给出明确原因
            raise HTTPException(503, f"ComfyUI 不可用：{exc}") from exc
        candidates = [f for f in files if f.lower().startswith("qwen3vl")]
        order = icfg.get("model_order", [])
        candidates.sort(key=lambda f: (order.index(f) if f in order else 999, f))
        labels = icfg.get("model_labels", {})
        items = [{"id": f, "label": labels.get(f, f), "default": f == icfg.get("default_model")}
                 for f in candidates]
        # 推荐档标记（快 / 细节）走模型描述库；库里没记录时 apply 会补空字段
        items = store.apply_model_notes("interrogate", items)
        return {
            "default_model": icfg.get("default_model"),
            "default_mode": icfg.get("default_mode", "tag"),
            "recommended": icfg.get("recommended", {}),
            "modes": [
                {"id": "tag", "label": "标签模式（tag 串，采样）"},
                {"id": "describe", "label": "描述模式（自然句，greedy）"},
            ],
            "items": items,
        }

    @router.post("/one")
    async def interrogate_one(
        file: UploadFile = File(...),
        model: str = Form(""),
        mode: str = Form("tag"),
        max_length: int = Form(0),
    ) -> dict:
        if mode not in INSTRUCTIONS:
            raise HTTPException(400, f"未知模式：{mode}")
        use_model = model or icfg.get("default_model", "")
        if not use_model:
            raise HTTPException(400, "没有指定模型，且配置里没有默认模型")
        length = max_length or icfg.get("max_length", 512)

        content = flatten_to_white(await file.read())
        if not content:
            raise HTTPException(400, "文件是空的")
        if len(content) > 30 * 1024 * 1024:
            raise HTTPException(400, "图片超过 30MB，先压缩再传")

        name = safe_filename(file.filename or "image.png")
        try:
            uploaded = await client.upload_image(content, name)
        except ComfyError as exc:
            raise HTTPException(502, str(exc)) from exc

        # 上传成功的图就落在 ComfyUI 的 input 目录下，把它的绝对路径一并记进任务里
        comfy_root = comfy_cfg.get("launcher", {}).get("comfy_root", "")
        image_path = str(Path(comfy_root) / "input" / Path(uploaded)) if comfy_root else ""

        # 图传上去了就是一个 ComfyUI 任务：先落一条 running 记录，
        # 后面成功失败都不会丢任务号，方便按编号回查。
        job = store.create_job(
            tool="interrogate",
            state="running",
            model=use_model,
            mode=mode,
            image=uploaded,
            image_path=image_path,
            original=file.filename or "",
        )

        workflow = build_workflow(comfy_cfg["clip_type"], use_model, uploaded, mode, length)
        started = time.time()
        try:
            async with lock:
                prompt_id, outputs = await client.run_workflow(workflow)
        except ComfyError as exc:
            store.finish_job(job["id"], "error", error=str(exc), seconds=round(time.time() - started, 2))
            raise HTTPException(502, str(exc)) from exc
        except Exception as exc:  # 兜底：任何意外都要把任务从 running 收尾，别留半条记录
            store.finish_job(job["id"], "error", error=f"{type(exc).__name__}: {exc}",
                             seconds=round(time.time() - started, 2))
            raise
        seconds = round(time.time() - started, 2)

        text = extract_text(outputs)
        if not text:
            store.finish_job(job["id"], "error", error="模型没有返回文本",
                             seconds=seconds, prompt_id=prompt_id)
            raise HTTPException(502, "模型没有返回文本，检查 ComfyUI 日志")

        store.finish_job(job["id"], "done", result=text, seconds=seconds, prompt_id=prompt_id)
        return {
            "job_id": job["id"],
            "code": job["code"],
            "prompt_id": prompt_id,
            "ts": datetime.now().isoformat(timespec="seconds"),
            "image": uploaded,
            "image_path": image_path,
            "original": file.filename,
            "model": use_model,
            "mode": mode,
            "seconds": seconds,
            "text": text,
        }

    @router.get("/results")
    async def recent_results(limit: int = 50) -> dict:
        """反推历史：直接读任务表里的 interrogate 任务。"""
        out = store.list_jobs(tool="interrogate", limit=limit)
        return {"items": out["items"], "total": out["total"]}

    @router.get("/image/{job_id}")
    async def job_image(job_id: int):
        """按任务号把当初喂给模型的那张图取出来，列表刷新后靠它显示缩略图。"""
        job = store.get_job(job_id)
        if not job or not job.get("image_path"):
            raise HTTPException(404, "这条任务没有图片路径")
        p = Path(job["image_path"])
        if not p.exists():
            raise HTTPException(404, f"图片文件不在了：{p}")
        return FileResponse(p)

    # ---------- 入库（按输出模式分流：标签表 / 描述表） ----------

    @router.post("/sync")
    async def sync(payload: dict) -> dict:
        mode = payload.get("mode")
        items = payload.get("items") or []
        if mode not in ("tag", "describe"):
            raise HTTPException(400, f"未知输出模式：{mode}")
        if not items:
            raise HTTPException(400, "没有可同步的结果")

        if mode == "tag":
            return store.sync_tags(items)
        return store.sync_descriptions(items)

    @router.get("/stats")
    async def stats() -> dict:
        out = store.stats()
        out["db"] = str(store.db_path)
        return out

    @router.get("/tags")
    async def tags(limit: int = 100, offset: int = 0, q: str = "") -> dict:
        return store.list_tags(limit, offset, q)

    @router.get("/descriptions")
    async def descriptions(limit: int = 50, offset: int = 0, q: str = "") -> dict:
        return store.list_descriptions(limit, offset, q)

    return router