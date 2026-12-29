"""文生图 —— 提示词从已有的标签库 / 描述库里来，纯文生图（不做图生图、控制网、局部重绘）。

链路：CheckpointLoaderSimple → CLIPTextEncode(正/负) → EmptyLatentImage → KSampler → VAEDecode → SaveImage

模型一个一个接入：config.txt2img.models 是一张注册表，每个模型自带合法尺寸集合、
默认参数和上下限，后端按注册表校验，前端按注册表生成控件。
"""
from __future__ import annotations

import asyncio
import json
import random
import time
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel

from comfy import ComfyClient, ComfyError
from store import Store


class GenRequest(BaseModel):
    prompt: str
    preset: str = "plain"           # 出图规格：plain / turnaround / alpha
    upscale: str = "none"           # 出图后放大：none / x2（长边 2048）
    model: str = ""
    width: int = 0
    height: int = 0
    steps: int = 0
    cfg: float = 0.0
    guidance: float = -1.0          # -1 表示用注册表里该模型的默认值（只有 flux 系会用到）
    sampler: str = ""
    scheduler: str = ""
    seed: int = -1
    negative: str = ""
    source: str = ""                 # tags / describe
    source_items: list[str] = []     # 具体用了库里哪几条，留痕用


def upscale_target(w: int, h: int, target: int) -> tuple[int, int]:
    """长边放到 target，宽高按比例走，并对齐 8 的倍数。"""
    long_edge = max(w, h)
    k = target / float(long_edge) if long_edge else 2.0
    tw = max(8, int(round(w * k / 8.0)) * 8)
    th = max(8, int(round(h * k / 8.0)) * 8)
    return tw, th


def build_workflow(mc: dict, prompt: str, negative: str, w: int, h: int, steps: int,
                   cfg: float, sampler: str, scheduler: str, seed: int, guidance: float,
                   prefix: str, rgba: dict | None = None) -> dict:
    """按注册表里的 loader 字段拼图。

    checkpoint：一个文件里同时有 UNet + CLIP + VAE，用 CheckpointLoaderSimple，latent 4 通道。
    diffusion ：UNet / CLIP / VAE 分三个文件，用 UNETLoader + CLIPLoader + VAELoader，latent 16 通道（SD3 系）。
    flux 系额外插一个 FluxGuidance，把 guidance 挂在正向条件上。

    rgba 非空时走「原生透明底」分支（目前只有 FLUX3 Klein）：UNet 后面挂透明 LoRA，
    解码换成 RGBA VAE 解码器（输出真 4 通道），存图用 SaveTransparentImage。
    这条链路模型自己在预测 alpha，比让提示词写 transparent background 干净得多。

    放大不放这里：8G 卡上大模型和超分模型同驻一显存会把 GPU 卡死，
    所以放大走独立的一轮 workflow，中途让 ComfyUI 先卸载模型（见 build_upscale_workflow）。
    """
    wf: dict = {}
    if mc.get("loader") == "diffusion":
        wf["1"] = {"class_type": "UNETLoader",
                   "inputs": {"unet_name": mc["id"],
                              "weight_dtype": mc.get("weight_dtype", "default")}}
        wf["8"] = {"class_type": "CLIPLoader",
                   "inputs": {"clip_name": mc["clip"], "type": mc["clip_type"]}}
        model_ref, clip_ref = ["1", 0], ["8", 0]
        latent_cls = "EmptySD3LatentImage"
        if rgba:
            # 透明 LoRA 挂在量化权重后面；VAE 走 RGBA 专用加载器，普通 VAELoader 就不要了
            wf["12"] = {"class_type": "LoraLoaderModelOnly",
                        "inputs": {"model": ["1", 0],
                                   "lora_name": rgba["lora"],
                                   "strength_model": rgba.get("strength", 1.0)}}
            model_ref = ["12", 0]
            vae_ref = None
        else:
            wf["9"] = {"class_type": "VAELoader", "inputs": {"vae_name": mc["vae"]}}
            vae_ref = ["9", 0]
    else:
        wf["1"] = {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": mc["id"]}}
        model_ref, clip_ref, vae_ref = ["1", 0], ["1", 1], ["1", 2]
        latent_cls = "EmptyLatentImage"

    wf["2"] = {"class_type": "CLIPTextEncode", "inputs": {"text": prompt, "clip": clip_ref}}
    wf["3"] = {"class_type": "CLIPTextEncode", "inputs": {"text": negative, "clip": clip_ref}}
    wf["4"] = {"class_type": latent_cls,
               "inputs": {"width": w, "height": h, "batch_size": 1}}

    pos_ref = ["2", 0]
    if guidance and guidance > 0:
        wf["10"] = {"class_type": "FluxGuidance",
                    "inputs": {"conditioning": ["2", 0], "guidance": guidance}}
        pos_ref = ["10", 0]

    wf["5"] = {"class_type": "KSampler", "inputs": {
        "model": model_ref, "seed": seed, "steps": steps, "cfg": cfg,
        "sampler_name": sampler, "scheduler": scheduler,
        "positive": pos_ref, "negative": ["3", 0], "latent_image": ["4", 0],
        "denoise": 1.0}}
    wf["6"] = {"class_type": "VAEDecode", "inputs": {"samples": ["5", 0], "vae": vae_ref}}
    wf["7"] = {"class_type": "SaveImage",
               "inputs": {"images": ["6", 0], "filename_prefix": prefix}}
    if rgba:
        # 换成 RGBA 解码：返回 (rgba_image, rgb_image, alpha_mask)，只取第一条
        wf["13"] = {"class_type": "Flux23RGBAVAELoader_DRE",
                    "inputs": {"vae_name": rgba["vae"], "dtype": "auto",
                               "auto_download_if_missing": False}}
        wf["6"] = {"class_type": "Flux23RGBAVAEDecode_DRE",
                   "inputs": {"rgba_vae": ["13", 0], "samples": ["5", 0]}}
        wf["7"] = {"class_type": "SaveTransparentImage",
                   "inputs": {"images": ["6", 0], "filename_prefix": prefix}}
    return wf


def build_upscale_workflow(image_name: str, model_name: str, w: int, h: int, prefix: str) -> dict:
    """单独一轮超分：读图 → 4 倍超分 → 缩回目标尺寸 → 存。

    调这个之前必须先 client.free()，否则出图模型还占着显存，8G 卡受不了。
    """
    return {
        "1": {"class_type": "LoadImage", "inputs": {"image": image_name}},
        "2": {"class_type": "UpscaleModelLoader", "inputs": {"model_name": model_name}},
        "3": {"class_type": "ImageUpscaleWithModel",
              "inputs": {"upscale_model": ["2", 0], "image": ["1", 0]}},
        "4": {"class_type": "ImageScale",
              "inputs": {"upscale_method": "lanczos", "width": w, "height": h,
                         "crop": "disabled", "image": ["3", 0]}},
        "5": {"class_type": "SaveImage", "inputs": {"images": ["4", 0], "filename_prefix": prefix}},
    }


def pick_image(outputs: dict) -> dict | None:
    """从 history outputs 里拿 SaveImage 落下的第一张图。"""
    for node_out in outputs.values():
        if not isinstance(node_out, dict):
            continue
        images = node_out.get("images")
        if isinstance(images, list) and images:
            return images[0]
    return None


def build_txt2img_router(cfg: dict, client: ComfyClient, data_dir: Path, store: Store) -> APIRouter:
    router = APIRouter(prefix="/api/txt2img")
    lock = asyncio.Lock()

    tcfg = cfg["txt2img"]
    comfy_cfg = cfg["comfy"]
    # ComfyUI 的 output 目录由本服务拉起时指定，跟 config 里的 launcher.output_dir 一致
    out_dir = (data_dir.parent / comfy_cfg.get("launcher", {}).get("output_dir", "data/comfy-output")).resolve()
    sampler_ids = [s["id"] for s in tcfg.get("samplers", [])]
    scheduler_ids = [s["id"] for s in tcfg.get("schedulers", [])]

    def model_conf(model_id: str) -> dict:
        for m in tcfg.get("models", []):
            if m["id"] == model_id:
                return m
        raise HTTPException(400, f"还没有接入这个模型：{model_id or '（空）'}")

    @router.get("/models")
    async def models() -> dict:
        stats = store.stats()
        return {
            "default_model": tcfg.get("default_model", ""),
            "presets": tcfg.get("presets", []),
            "models": store.apply_model_notes("txt2img", tcfg.get("models", [])),
            "samplers": tcfg.get("samplers", []),
            "schedulers": tcfg.get("schedulers", []),
            "param_notes": tcfg.get("param_notes", {}),
            "common_negative": tcfg.get("common_negative", ""),
            "upscalers": tcfg.get("upscalers", []),
            "max_count": tcfg.get("max_count", 8),
            "libraries": stats,
            "output_dir": str(out_dir),
        }

    @router.post("/one")
    async def generate(req: GenRequest) -> dict:
        raw_prompt = (req.prompt or "").strip()
        if not raw_prompt:
            raise HTTPException(400, "提示词是空的：先从标签库或描述库里选内容")

        preset_id = (req.preset or "plain").strip()
        presets = {p["id"]: p for p in tcfg.get("presets", [])}
        preset = presets.get(preset_id)
        if preset_id != "plain" and not preset:
            raise HTTPException(400, f"没有这个出图规格：{preset_id}")

        model_id = req.model or tcfg.get("default_model", "")
        mc = model_conf(model_id)

        # 规格可以限定可用模型：三视图 / 透明底只有 Qwen-Image 2.1 能稳定做到
        allowed = (preset or {}).get("models") or []
        if allowed and model_id not in allowed:
            raise HTTPException(
                400, f"「{preset['label']}」目前只支持：{'、'.join(allowed)}")

        # 规格可以限定尺寸：三视图固定 12:5 横幅，别的尺寸会挤出画面
        preset_sizes = (preset or {}).get("sizes")
        pool = preset_sizes if preset_sizes else mc.get("sizes", [])
        sizes = {(s["w"], s["h"]) for s in pool}
        w, h = req.width, req.height
        if (w, h) not in sizes:
            raise HTTPException(
                400, f"{model_id} 不支持 {w}×{h}；可用尺寸：" +
                "、".join(f"{a}×{b}" for a, b in sorted(sizes)))

        # 规格把提示词夹在自己的骨架中间：骨架 + 库里挑的内容 + 收尾约束
        prompt = raw_prompt
        if preset:
            pre = (preset.get("prompt_prefix") or "").strip().rstrip(",")
            suf = (preset.get("prompt_suffix") or "").strip().lstrip(",")
            prompt = ", ".join(x for x in (pre, raw_prompt, suf) if x)
        if len(prompt) > 4000:
            raise HTTPException(400, "提示词太长（超过 4000 字符）")

        d = mc.get("defaults", {})
        lim = mc.get("limits", {})
        steps = req.steps or d.get("steps", 28)
        cfg_val = req.cfg or d.get("cfg", 5.0)
        # 只有注册表里声明了 guidance 的模型（FLUX 系）才启用这个参数，
        # 否则一律传 0：避免给非 FLUX 模型插 FluxGuidance 节点导致报错。
        guidance = 0.0
        if (mc.get("guidance") or 0) > 0:
            guidance = req.guidance if req.guidance is not None and req.guidance >= 0 else mc.get("guidance", 0.0)
        sampler = req.sampler or d.get("sampler", "dpmpp_2m")
        scheduler = req.scheduler or d.get("scheduler", "karras")
        negative = (req.negative or "").strip() or tcfg.get("common_negative", "")
        extra_neg = ((preset or {}).get("negative_extra") or "").strip()
        if extra_neg:
            negative = f"{negative}, {extra_neg}" if negative else extra_neg

        # 原生透明底：规格声明 rgba，且模型注册表里配了 rgba 配方（LoRA + RGBA VAE）
        use_rgba = None
        if preset and preset.get("rgba"):
            use_rgba = mc.get("rgba")
            if not use_rgba:
                raise HTTPException(
                    400, f"{model_id} 没有原生透明底配方，换「透明底素材（RGBA）」那一档")

        # 放大档位：超分模型只认 RGB，透明底放大后 alpha 会丢，直接拦住不让组合
        up_id = (req.upscale or "none").strip()
        upscalers = {u["id"]: u for u in tcfg.get("upscalers", [])}
        upscaler = upscalers.get(up_id)
        if up_id not in ("", "none") and not upscaler:
            raise HTTPException(400, f"没有这个放大档位：{up_id}")
        if upscaler and not upscaler.get("model"):
            upscaler = None
        if upscaler and (preset_id == "alpha" or use_rgba):
            raise HTTPException(
                400, "透明底素材不能同时放大：超分会把透明通道丢掉，"
                     "先出普通图再单独放大，或者要透明底就选「不放大」")

        step_lo, step_hi = (lim.get("steps") or [4, 60])
        if not (step_lo <= steps <= step_hi):
            raise HTTPException(400, f"步数要在 {step_lo}–{step_hi} 之间")
        cfg_lo, cfg_hi = (lim.get("cfg") or [1.0, 12.0])
        if not (cfg_lo <= cfg_val <= cfg_hi):
            raise HTTPException(400, f"CFG 要在 {cfg_lo}–{cfg_hi} 之间")
        if sampler not in sampler_ids:
            raise HTTPException(400, f"不支持的采样器：{sampler}")
        if scheduler not in scheduler_ids:
            raise HTTPException(400, f"不支持的调度器：{scheduler}")

        seed = req.seed if req.seed is not None and req.seed >= 0 else random.randrange(0, 2**31)
        if upscaler:
            ow, oh = upscale_target(w, h, int(upscaler.get("target") or 2048))
        else:
            ow, oh = w, h
        params = {
            "preset": preset_id,
            "base_prompt": raw_prompt,
            "upscale": upscaler["id"] if upscaler else "none",
            "size": f"{w}×{h}",
            "out_size": f"{ow}×{oh}",
            "steps": steps,
            "cfg": cfg_val,
            "guidance": guidance,
            "sampler": sampler,
            "scheduler": scheduler,
            "seed": seed,
            "source": req.source,
            "source_items": req.source_items[:80],
        }
        # 参数在提交前就定型，先把任务落成 running，出图或报错都能按编号回查
        job = store.create_job(
            tool="txt2img",
            state="running",
            model=model_id,
            mode=req.source or "",
            params=json.dumps(params, ensure_ascii=False),
            result=prompt,
        )
        prefix = f"iwork_{job['code']}"
        wf = build_workflow(mc, prompt, negative, w, h, steps, cfg_val,
                            sampler, scheduler, seed, guidance, prefix, rgba=use_rgba)

        started = time.time()
        try:
            async with lock:
                prompt_id, outputs = await client.run_workflow(wf)
        except ComfyError as exc:
            store.finish_job(job["id"], "error", error=str(exc),
                             seconds=round(time.time() - started, 2))
            raise HTTPException(502, str(exc)) from exc
        except Exception as exc:  # 兜底：任何意外都要把任务从 running 收尾
            store.finish_job(job["id"], "error", error=f"{type(exc).__name__}: {exc}",
                             seconds=round(time.time() - started, 2))
            raise

        img = pick_image(outputs)
        if not img:
            store.finish_job(job["id"], "error", error="ComfyUI 没返回图片",
                             seconds=round(time.time() - started, 2), prompt_id=prompt_id)
            raise HTTPException(502, "ComfyUI 没返回图片，去 ComfyUI 侧看日志")

        name = img.get("filename") or ""
        sub = img.get("subfolder") or ""
        image_path = str(out_dir / sub / name if sub else out_dir / name)
        # 放大前这张就是最终结果；要走放大时下面会被换掉，所以先把原始图的位置留下来
        base_image = name
        base_image_path = image_path

        # 第二轮：放大。必须先把出图模型从显存里卸掉——8G 卡上大模型和超分模型
        # 同时驻留会把 GPU 卡死（实测 qwen 2.1 + 4x 超分直接让 ComfyUI 无响应）。
        if upscaler:
            try:
                await client.free()
                content = await asyncio.to_thread(Path(image_path).read_bytes)
                up_in = await client.upload_image(content, name)
                tw, th = upscale_target(w, h, int(upscaler.get("target") or 2048))
                wf2 = build_upscale_workflow(up_in, upscaler["model"], tw, th, f"{prefix}_up")
                async with lock:
                    prompt_id2, outputs2 = await client.run_workflow(wf2, timeout_seconds=900)
                img2 = pick_image(outputs2)
                if not img2:
                    raise ComfyError("超分那一轮没返回图片")
                name = img2.get("filename") or name
                sub2 = img2.get("subfolder") or ""
                image_path = str(out_dir / sub2 / name if sub2 else out_dir / name)
            except Exception as exc:  # 放大失败不该丢掉已经出好的原图
                params["upscale"] = "none"
                params["upscale_error"] = f"{type(exc).__name__}: {exc}"[:300]
                params["out_size"] = f"{w}×{h}"

        seconds = round(time.time() - started, 2)
        # 放大那档会多留一张原图在输出目录，把它的位置也记进参数里，
        # 否则库里只有 _up_ 那张，回头清理/复用都找不到原图。
        params["base_image"] = base_image
        params["base_image_path"] = base_image_path
        store.finish_job(job["id"], "done", seconds=seconds, prompt_id=prompt_id,
                         image=name, image_path=image_path,
                         params=json.dumps(params, ensure_ascii=False))

        return {
            "job_id": job["id"],
            "code": job["code"],
            "prompt_id": prompt_id,
            "image": name,
            "base_image": base_image,
            "image_path": image_path,
            "url": f"/api/txt2img/image/{job['id']}",
            "model": model_id,
            "preset": preset_id,
            "preset_label": (preset or {}).get("label", ""),
            "params": params,
            "prompt": prompt,
            "negative": negative,
            "seconds": seconds,
        }

    @router.get("/image/{job_id}")
    async def job_image(job_id: int):
        """按任务号取出这次生成的图。"""
        job = store.get_job(job_id)
        if not job or not job.get("image_path"):
            raise HTTPException(404, "这条任务没有图片")
        p = Path(job["image_path"])
        if not p.exists():
            raise HTTPException(404, f"图片文件不在了：{p}")
        return FileResponse(p)

    return router