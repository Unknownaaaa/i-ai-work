"""音频（/audio）：Stable Audio 3 Small 双权重——游戏音效 / 短 BGM。

链路（ComfyUI 原生节点）：
    CheckpointLoaderSimple(small_sfx | small_music)
    CLIPLoader(t5gemma_b_b_ul2, type=stable_audio) -> CLIPTextEncode
    EmptyLatentAudio(seconds) -> KSampler(8 步 / CFG 1 / lcm / simple)
    -> VAEDecodeAudio -> SaveAudioMP3(320k)

两个模型是分开的专用权重：small_sfx 只做音效，small_music 只做音乐；由页面模式切换选择。
每个候选一条 jobs 记录（tool="audio"），音频落在现有 data/comfy-output。
"""
from __future__ import annotations

import asyncio
import json
import random
import time
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from comfy import ComfyClient, ComfyError
from store import Store


def pick_audio(outputs: dict) -> dict | None:
    """从 ComfyUI history outputs 里取第一条音频输出（SaveAudioMP3 的键是 audio）。"""
    for node in (outputs or {}).values():
        if not isinstance(node, dict):
            continue
        for item in node.get("audio") or []:
            if isinstance(item, dict) and item.get("filename"):
                return item
    return None


def build_workflow(acfg: dict, model_id: str, prompt: str, seconds: float,
                   seed: int, prefix: str) -> dict:
    text_encoder = acfg.get("text_encoder") or "t5gemma_b_b_ul2.safetensors"
    clip_type = acfg.get("clip_type") or "stable_audio"
    steps = int(acfg.get("steps", 8))
    cfg = float(acfg.get("cfg", 1.0))
    sampler = acfg.get("sampler") or "lcm"
    scheduler = acfg.get("scheduler") or "simple"
    return {
        "1": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": model_id}},
        "2": {"class_type": "CLIPLoader", "inputs": {
            "clip_name": text_encoder, "type": clip_type, "device": "default"}},
        "3": {"class_type": "CLIPTextEncode", "inputs": {
            "text": prompt, "clip": ["2", 0]}},
        "4": {"class_type": "EmptyLatentAudio", "inputs": {
            "seconds": seconds, "batch_size": 1}},
        "5": {"class_type": "KSampler", "inputs": {
            "model": ["1", 0], "seed": seed, "steps": steps, "cfg": cfg,
            "sampler_name": sampler, "scheduler": scheduler,
            "positive": ["3", 0], "negative": ["3", 0],
            "latent_image": ["4", 0], "denoise": 1.0}},
        "6": {"class_type": "VAEDecodeAudio", "inputs": {
            "samples": ["5", 0], "vae": ["1", 2]}},
        "7": {"class_type": "SaveAudioMP3", "inputs": {
            "audio": ["6", 0], "filename_prefix": prefix, "quality": "320k"}},
    }


def build_audio_router(cfg: dict, client: ComfyClient, data_dir: Path, store: Store) -> APIRouter:
    router = APIRouter(prefix="/api/audio")
    lock = asyncio.Lock()

    acfg = cfg["audio"]
    comfy_cfg = cfg["comfy"]
    out_dir = (data_dir.parent / comfy_cfg.get("launcher", {}).get("output_dir",
                                                              "data/comfy-output")).resolve()

    def model_conf(model_id: str) -> dict:
        for m in acfg.get("models", []):
            if m["id"] == model_id:
                return m
        raise HTTPException(400, f"没有这个音频模型：{model_id}")

    def model_id_for_mode(mode: str) -> str:
        for m in acfg.get("models", []):
            if m.get("mode") == mode:
                return m["id"]
        raise HTTPException(400, f"没有这个音频模式：{mode}")

    def clamp_seconds(value, model_id: str) -> float:
        dmin = float(acfg.get("duration_min", 1.0))
        dmax = float(acfg.get("duration_max", 120.0))
        mc = model_conf(model_id)
        if value is None or float(value) <= 0:
            value = mc.get("default_seconds", 2.0)
        return round(min(max(float(value), dmin), dmax), 1)

    @router.get("/options")
    async def options() -> dict:
        models = store.apply_model_notes("audio", list(acfg.get("models", [])))
        dm = acfg.get("default_model") or model_id_for_mode("sfx")
        return {
            "models": models,
            "default_model": dm,
            "duration_min": float(acfg.get("duration_min", 1.0)),
            "duration_max": float(acfg.get("duration_max", 120.0)),
            "max_count": int(acfg.get("max_count", 4)),
            "steps": int(acfg.get("steps", 8)),
            "cfg": float(acfg.get("cfg", 1.0)),
            "presets": acfg.get("presets") or {},
            "param_notes": acfg.get("param_notes") or {},
        }

    @router.post("/generate")
    async def generate(payload: dict) -> dict:
        text = str(payload.get("prompt") or "").strip()
        if not text:
            raise HTTPException(400, "先写一句声音描述（建议英文）")
        if len(text) > 2000:
            raise HTTPException(400, "提示词太长了（最多 2000 字符）")

        mode = str(payload.get("mode") or "").strip()
        model_id = str(payload.get("model") or "").strip()
        if not model_id and mode:
            model_id = model_id_for_mode(mode)
        if not model_id:
            model_id = acfg.get("default_model") or model_id_for_mode("sfx")
        mc = model_conf(model_id)

        seconds = clamp_seconds(payload.get("seconds"), model_id)
        max_count = int(acfg.get("max_count", 4))
        try:
            count = int(payload.get("count") or 1)
        except Exception:
            count = 1
        count = min(max(count, 1), max_count)
        raw_seed = payload.get("seed")
        try:
            base_seed = int(raw_seed) if raw_seed not in (None, "") else -1
        except Exception:
            base_seed = -1

        results = []
        for i in range(count):
            sd = (base_seed + i) if base_seed >= 0 else random.randrange(0, 2**31)
            params = {
                "prompt": text, "seconds": seconds, "seed": sd,
                "steps": int(acfg.get("steps", 8)), "cfg": float(acfg.get("cfg", 1.0)),
                "sampler": acfg.get("sampler") or "lcm",
                "scheduler": acfg.get("scheduler") or "simple",
                "mode": mc.get("mode") or mode or "",
                "model": model_id, "candidate": i + 1, "count": count,
            }
            job = store.create_job(
                tool="audio", state="running", model=model_id,
                mode=params["mode"], params=json.dumps(params, ensure_ascii=False),
                result=text,
            )
            prefix = f"iwork_{job['code']}"
            wf = build_workflow(acfg, model_id, text, seconds, sd, prefix)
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

            aud = pick_audio(outputs)
            elapsed = round(time.time() - started, 2)
            if not aud:
                store.finish_job(job["id"], "error", error="ComfyUI 没返回音频",
                                 seconds=elapsed, prompt_id=prompt_id)
                raise HTTPException(502, "ComfyUI 没返回音频，去 ComfyUI 侧看日志")

            out_name = aud.get("filename") or ""
            sub = aud.get("subfolder") or ""
            audio_path = str(out_dir / sub / out_name if sub else out_dir / out_name)
            store.finish_job(
                job["id"], "done", seconds=elapsed, prompt_id=prompt_id,
                image=out_name, image_path=audio_path,
                params=json.dumps(params, ensure_ascii=False),
            )
            results.append({
                "job_id": job["id"], "code": job["code"], "prompt_id": prompt_id,
                "audio": out_name, "audio_path": audio_path,
                "url": f"/api/audio/audio/{job['id']}",
                "model": model_id, "params": params, "elapsed": elapsed,
            })

        return {"items": results, "count": len(results)}

    @router.get("/results")
    async def results(limit: int = 30) -> dict:
        limit = min(max(int(limit or 30), 1), 100)
        out = store.list_jobs(tool="audio", limit=limit)
        items = []
        for it in out["items"]:
            try:
                p = json.loads(it.get("params") or "{}")
            except Exception:
                p = {}
            its = dict(it)
            its["params_obj"] = p
            its["url"] = f"/api/audio/audio/{it['id']}" if it.get("image_path") else ""
            items.append(its)
        return {"items": items, "total": out["total"]}

    @router.get("/audio/{job_id}")
    async def job_audio(job_id: int):
        job = store.get_job(job_id)
        if not job or job.get("tool") != "audio" or not job.get("image_path"):
            raise HTTPException(404, "这条任务没有音频")
        p = Path(job["image_path"])
        if not p.exists():
            raise HTTPException(404, f"音频文件不在了：{p}")
        suffix = p.suffix.lower()
        media = "audio/mpeg" if suffix == ".mp3" else ("audio/flac" if suffix == ".flac" else "audio/wav")
        return FileResponse(p, media_type=media)

    return router
