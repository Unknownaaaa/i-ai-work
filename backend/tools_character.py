"""角色卡固定链路 —— 独立页专用后端支持。

第 1 步（标签/描述反推 + 自动同步）与第 2 步（三视图）直接复用
/api/interrogate 与 /api/txt2img 的现有接口；
这里只补第 3 步：读图补设定（Qwen3-VL 输出角色设定字段 + 调色板）与角色卡落库。
"""
from __future__ import annotations

import asyncio
import colorsys
import io
import json
import re
import time
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, HTTPException
from PIL import Image
from pydantic import BaseModel

from comfy import ComfyClient, ComfyError
from store import Store

CARD_KEYS = [
    "name", "world", "class_name", "element", "quote",
    "gender_age", "hair", "eyes", "face", "outfit", "accessories", "weapon",
    "personality", "background", "abilities", "weakness",
]
CARD_LIST_KEYS = ["outfit_parts", "palette_names"]

CARD_INSTRUCTION = (
    "You are a senior game character designer. Look at this character reference image "
    "and fill a character design sheet. Output ONLY one valid JSON object, no markdown, "
    "no code fence, no explanation. Use Simplified Chinese for all values. "
    "Schema: {"
    "\"name\": string, \"world\": string, \"class_name\": string, \"element\": string, "
    "\"quote\": string, \"gender_age\": string, \"hair\": string, \"eyes\": string, "
    "\"face\": string, \"outfit\": string, \"accessories\": string, \"weapon\": string, "
    "\"personality\": string, \"background\": string, \"abilities\": string, "
    "\"weakness\": string, \"outfit_parts\": [6 short labels], "
    "\"palette_names\": [4 color names]"
    "}. "
    "Rules: hair, eyes, face, outfit, accessories, weapon must describe ONLY what is visible; "
    "if no weapon is visible use empty string. name, world, class_name, element, quote, "
    "personality, background, abilities, weakness should be plausible creative suggestions "
    "matching the visual style and genre (anime fantasy game). outfit_parts should name six "
    "visible costume details such as hair ornament, collar, waist, cuff, skirt/hem, ribbon/accessory. "
    "palette_names should name the main 4 colors in Chinese (e.g. 银白, 冰蓝, 淡紫, 粉色)."
)


def _strip_json(text: str) -> dict | None:
    s = (text or "").strip()
    s = re.sub(r"^```(?:json)?\s*", "", s, flags=re.I)
    s = re.sub(r"\s*```$", "", s)
    a, b = s.find("{"), s.rfind("}")
    if a < 0 or b <= a:
        return None
    chunk = s[a:b + 1]
    for candidate in (chunk, re.sub(r",\s*([}\]])", r"\1", chunk)):
        try:
            obj = json.loads(candidate)
            if isinstance(obj, dict):
                return obj
        except Exception:
            continue
    return None


def normalize_fields(obj: dict | None, raw: str = "") -> dict:
    """把模型返回收拾成固定字段；缺的留空，不编造。"""
    src = obj if isinstance(obj, dict) else {}
    out: dict = {}
    for k in CARD_KEYS:
        v = src.get(k)
        if isinstance(v, (list, dict)):
            v = "；".join(str(x) for x in v) if isinstance(v, list) else json.dumps(v, ensure_ascii=False)
        out[k] = "" if v is None else str(v).strip()
    for k in CARD_LIST_KEYS:
        v = src.get(k)
        if isinstance(v, str):
            v = [x.strip() for x in re.split(r"[,，、;；\n]+", v) if x.strip()]
        if not isinstance(v, list):
            v = []
        out[k] = [str(x).strip() for x in v if str(x).strip()][:8]
    if not any(out.get(k) for k in CARD_KEYS):
        out["raw"] = (raw or "").strip()
    return out


def _color_name(r: int, g: int, b: int) -> str:
    h, s, v = colorsys.rgb_to_hsv(r / 255.0, g / 255.0, b / 255.0)
    hd = h * 360.0
    if v < 0.16:
        return "黑色"
    if s < 0.10:
        if v > 0.86:
            return "银白"
        if v > 0.52:
            return "灰色"
        return "深灰"
    if hd < 15 or hd >= 345:
        return "粉色" if s < 0.42 else "红色"
    if hd < 40:
        return "棕色" if v < 0.52 else "橙色"
    if hd < 70:
        return "米黄" if s < 0.35 else "黄色"
    if hd < 160:
        return "绿色"
    if hd < 200:
        return "青色"
    if hd < 255:
        if v < 0.38:
            return "深蓝"
        if v > 0.72 and s < 0.38:
            return "冰蓝"
        return "冰蓝" if s < 0.55 else "蓝色"
    return "淡紫" if s < 0.42 else "紫色"


def extract_palette(image_path: str | None, limit: int = 5) -> list[dict]:
    """从立绘里抽主色（缩略 + 中位切分量化，跳过角落背景色）。"""
    if not image_path:
        return []
    p = Path(image_path)
    if not p.exists():
        return []
    try:
        with Image.open(p) as im:
            rgb = im.convert("RGB")
            rgb.thumbnail((96, 96))
            w, h = rgb.size
            # 角落平均色当作背景，排除掉大面积底色
            corners = [rgb.getpixel((0, 0)), rgb.getpixel((w - 1, 0)),
                       rgb.getpixel((0, h - 1)), rgb.getpixel((w - 1, h - 1))]
            bg = tuple(sum(c[i] for c in corners) / 4.0 for i in range(3))
            buckets: dict[tuple[int, int, int], list[int]] = {}
            for r, g, b in rgb.getdata():
                key = (r >> 4, g >> 4, b >> 4)
                cur = buckets.get(key)
                if cur is None:
                    buckets[key] = [r, g, b, 1]
                else:
                    cur[0] += r; cur[1] += g; cur[2] += b; cur[3] += 1
            rows = sorted(buckets.values(), key=lambda x: x[3], reverse=True)
            out: list[dict] = []
            for pass_no in (0, 1):
                for r0, g0, b0, cnt in rows:
                    r, g, b = round(r0 / cnt), round(g0 / cnt), round(b0 / cnt)
                    bg_dist = abs(r - bg[0]) + abs(g - bg[1]) + abs(b - bg[2])
                    if pass_no == 0 and bg_dist < 30:
                        continue
                    gap = 130 if pass_no == 0 else 30
                    if any(abs(r - c["rgb"][0]) + abs(g - c["rgb"][1]) + abs(b - c["rgb"][2]) < gap for c in out):
                        continue
                    out.append({
                        "hex": f"#{r:02x}{g:02x}{b:02x}",
                        "rgb": [r, g, b],
                        "name": _color_name(r, g, b),
                        "pixels": cnt,
                    })
                    if len(out) >= limit:
                        break
                if len(out) >= limit:
                    break
            return out
    except Exception:
        return []


def extract_text(outputs: dict) -> str:
    for node_out in outputs.values():
        if not isinstance(node_out, dict):
            continue
        text = node_out.get("text")
        if isinstance(text, list) and text and isinstance(text[0], str):
            return text[0].strip()
        if isinstance(text, str) and text.strip():
            return text.strip()
    return ""


def build_card_workflow(clip_type: str, model: str, image_name: str, max_length: int = 1536) -> dict:
    """和读图反推同一套 Qwen3-VL 图 → 文链路，只换指令为角色卡字段 JSON。"""
    return {
        "1": {"class_type": "CLIPLoader", "inputs": {"clip_name": model, "type": clip_type}},
        "2": {"class_type": "LoadImage", "inputs": {"image": image_name}},
        "3": {"class_type": "TextGenerateV2", "inputs": {
            "clip": ["1", 0],
            "prompt": CARD_INSTRUCTION,
            "max_length": max_length,
            "sampling_mode": "off",
            "images.image1": ["2", 0],
            "thinking": False,
            "use_default_template": True,
        }},
        "4": {"class_type": "PreviewAny", "inputs": {"source": ["3", 0]}},
    }


class AnalyzeReq(BaseModel):
    image: str = ""
    image_path: str = ""
    model: str = ""


class SaveReq(BaseModel):
    fields: dict = {}
    palette: list = []
    source_image: str = ""
    source_path: str = ""
    turnaround_path: str = ""


def build_character_router(cfg: dict, client: ComfyClient, data_dir: Path, store: Store) -> APIRouter:
    router = APIRouter(prefix="/api/character")
    lock = asyncio.Lock()
    icfg = cfg["interrogate"]
    comfy_cfg = cfg["comfy"]
    comfy_input = Path(comfy_cfg.get("launcher", {}).get("comfy_root", "")) / "input"

    @router.get("/options")
    async def options() -> dict:
        rec = icfg.get("recommended") or {}
        return {
            "analyze_model": rec.get("describe") or icfg.get("model_order", [""])[0] or icfg.get("default_model", ""),
            "turnaround_model": "qwen_image_2.1_turbo_int8_convrot.safetensors",
            "turnaround_size": {"w": 1536, "h": 640},
            "card_fields": CARD_KEYS,
            "card_list_fields": CARD_LIST_KEYS,
        }

    @router.post("/analyze")
    async def analyze(req: AnalyzeReq) -> dict:
        image_name = Path((req.image or "").strip()).name
        if not image_name:
            raise HTTPException(400, "缺少图片文件名：先跑第 1 步读图反推")
        rec = icfg.get("recommended") or {}
        use_model = req.model or rec.get("describe") or icfg.get("default_model", "")
        if not use_model:
            raise HTTPException(400, "没有可用的 Qwen3-VL 模型")
        length = int(icfg.get("max_length", 512))
        # 角色卡字段比反推长，放宽到 1536，但不超过 Comfy 侧可控范围
        max_length = max(length, 1536)

        image_path = req.image_path or str(comfy_input / image_name)
        job = store.create_job(
            tool="character",
            state="running",
            model=use_model,
            mode="card",
            image=image_name,
            image_path=image_path,
        )
        wf = build_card_workflow(comfy_cfg["clip_type"], use_model, image_name, max_length)
        started = time.time()
        try:
            async with lock:
                prompt_id, outputs = await client.run_workflow(wf)
        except ComfyError as exc:
            store.finish_job(job["id"], "error", error=str(exc), seconds=round(time.time() - started, 2))
            raise HTTPException(502, str(exc)) from exc
        except Exception as exc:
            store.finish_job(job["id"], "error", error=f"{type(exc).__name__}: {exc}",
                             seconds=round(time.time() - started, 2))
            raise

        seconds = round(time.time() - started, 2)
        text = extract_text(outputs)
        if not text:
            store.finish_job(job["id"], "error", error="模型没有返回角色卡文本",
                             seconds=seconds, prompt_id=prompt_id)
            raise HTTPException(502, "模型没有返回角色卡文本，检查 ComfyUI 日志")

        obj = _strip_json(text)
        fields = normalize_fields(obj, text)
        palette = extract_palette(image_path, limit=4)
        store.finish_job(job["id"], "done", result=text, seconds=seconds, prompt_id=prompt_id)
        return {
            "job_id": job["id"],
            "code": job["code"],
            "prompt_id": prompt_id,
            "ts": datetime.now().isoformat(timespec="seconds"),
            "image": image_name,
            "image_path": image_path,
            "model": use_model,
            "seconds": seconds,
            "parsed": bool(obj),
            "text": text,
            "fields": fields,
            "palette": palette,
        }

    @router.post("/save")
    async def save(req: SaveReq) -> dict:
        fields = normalize_fields(req.fields)
        if not any(fields.get(k) for k in CARD_KEYS):
            raise HTTPException(400, "角色卡字段是空的，先补设定或手填")
        row = store.save_character_card({
            "fields": fields,
            "palette": req.palette or [],
            "source_image": req.source_image,
            "source_path": req.source_path,
            "turnaround_path": req.turnaround_path,
        })
        return {"ok": True, "card": row}

    @router.get("/cards")
    async def cards(limit: int = 20) -> dict:
        return store.list_character_cards(limit)

    return router