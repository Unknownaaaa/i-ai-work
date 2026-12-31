"""_iwork 本地工具后端（单一服务，多个工具各挂一个 router）。

自包含：ComfyUI 由本服务自己拉起，日志和输出目录都在 _iwork 内部，
只通过 config.json 的 comfy.launcher.comfy_root 引用 ComfyUI 安装位置。

启动：双击 run.cmd，或 backend\\.venv\\Scripts\\python.exe -m uvicorn app:app --port 8800
"""
from __future__ import annotations

import asyncio
import json
import os
import subprocess
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from comfy import ComfyClient
from store import Store
from tools_character import build_character_router
from tools_audio import build_audio_router
from tools_control import build_control_router
from tools_glb import build_glb_router
from tools_img2img import build_img2img_router
from tools_inpaint import build_inpaint_router
from tools_interrogate import build_router
from tools_jobs import build_jobs_router
from tools_live2d import build_live2d_router
from tools_mdx import build_mdx_router
from tools_models import build_models_router, model_note_seeds
from tools_outpaint import build_outpaint_router
from tools_pmx import build_pmx_router
from tools_rig import build_rig_router
from tools_txt2img import build_txt2img_router

# 开发中工具（底模系统 / 参数线稿）：完整实现只留在本机，不进公开仓。
# 公开仓里这两个模块不存在 -> 导入失败就跳过对应接口，/base /linespec 走占位页。
try:
    from tools_base import build_base_router
except ImportError:
    build_base_router = None
try:
    from tools_linespec import build_linespec_router
except ImportError:
    build_linespec_router = None
try:
    from tools_weapon import build_weapon_router
except ImportError:
    build_weapon_router = None

ROOT = Path(__file__).resolve().parent
WORKSPACE = ROOT.parent
WEB = WORKSPACE / "web"
DATA = WORKSPACE / "data"

def _load_config() -> dict:
    """读 config.json；本机私有覆盖（backend/config.local.json，不进仓库）递归合并进来。"""
    cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
    local = ROOT / "config.local.json"
    if local.exists():
        def merge(dst: dict, src: dict) -> None:
            for k, v in src.items():
                if isinstance(v, dict) and isinstance(dst.get(k), dict):
                    merge(dst[k], v)
                else:
                    dst[k] = v
        merge(cfg, json.loads(local.read_text(encoding="utf-8")))
    return cfg


CONFIG = _load_config()

# 单例：router 与 /api/health 共用同一个连接池
COMFY = ComfyClient(CONFIG["comfy"]["base_url"], CONFIG["comfy"]["timeout_seconds"],
                    CONFIG["comfy"].get("idle_free"))
# 库：所有工具共享同一个 sqlite 文件
STORE = Store(WORKSPACE / CONFIG.get("db", "data/iwork.db"))


def _load_local_pages() -> list[dict]:
    """可选的本地页面扩展：backend/local_pages.json（不进仓库）。

    格式：{"groups": [{"id", "title", "note", "pages": [{"slug", "icon", "title", "badge", "desc"}]}]}
    slug 对应 web/<slug>/index.html；这里只返回页面文件真实存在的条目。
    """
    path = ROOT / "local_pages.json"
    if not path.exists():
        return []
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:
        print(f"[iwork] local_pages.json 解析失败，已忽略：{exc}", flush=True)
        return []
    out: list[dict] = []
    for grp in raw.get("groups") or []:
        pages = []
        for pg in grp.get("pages") or []:
            slug = str(pg.get("slug", ""))
            if not slug or any(c not in "abcdefghijklmnopqrstuvwxyz0123456789_-" for c in slug):
                continue
            if not (WEB / slug / "index.html").exists():
                continue
            pages.append({
                "slug": slug,
                "icon": pg.get("icon", "🧩"),
                "title": pg.get("title", slug),
                "badge": pg.get("badge", "本地"),
                "desc": pg.get("desc", ""),
            })
        if pages:
            out.append({
                "id": str(grp.get("id", "")),
                "title": grp.get("title", "本地页面"),
                "note": grp.get("note", ""),
                "pages": pages,
            })
    return out


LOCAL_PAGES = _load_local_pages()
LOCAL_SLUGS = {pg["slug"] for grp in LOCAL_PAGES for pg in grp["pages"]}


def _comfy_python(root: Path) -> Path | None:
    """ComfyUI 虚拟环境里的解释器：Windows 在 Scripts，Linux/macOS 在 bin。"""
    for rel in ((".venv", "Scripts", "python.exe"), (".venv", "bin", "python"),
                ("venv", "Scripts", "python.exe"), ("venv", "bin", "python")):
        p = root.joinpath(*rel)
        if p.exists():
            return p
    return None


def launch_comfy() -> dict:
    """用 _iwork 自己的参数起 ComfyUI（不依赖任何外部启动脚本）。"""
    lc = CONFIG["comfy"].get("launcher") or {}
    raw_root = (lc.get("comfy_root") or "").strip()
    if not raw_root:
        return {"started": False,
                "reason": "config.json 里没配 comfy.launcher.comfy_root，跳过自动拉起"}
    root = Path(raw_root)
    main = root / "main.py"
    if not main.exists():
        return {"started": False, "reason": f"找不到 ComfyUI 的 main.py：{root}"}
    py = _comfy_python(root)
    if py is None:
        return {"started": False, "reason": f"ComfyUI 目录下没有 venv 解释器：{root}"}

    out_dir = (WORKSPACE / lc.get("output_dir", "data/comfy-output")).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    log_path = (WORKSPACE / lc.get("log", "backend/logs/comfy-boot.log")).resolve()
    log_path.parent.mkdir(parents=True, exist_ok=True)

    cmd = [
        str(py), "-u", str(main),
        "--port", str(lc.get("port", 8188)),
        "--listen", lc.get("listen", "127.0.0.1"),
        "--output-directory", str(out_dir),
    ]
    flags = 0
    if os.name == "nt":
        flags = subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP
    try:
        # 日志重定向到文件后 Python 会按系统 locale（中文机是 GBK）编码输出，
        # 有些自定义节点会打印 ✓ 这类字符，GBK 编不进去直接抛 UnicodeEncodeError，
        # 结果节点导入失败。这里强制子进程用 utf-8。
        env = os.environ.copy()
        env["PYTHONIOENCODING"] = "utf-8"
        env["PYTHONUTF8"] = "1"
        with open(log_path, "ab") as logf:
            proc = subprocess.Popen(
                cmd, cwd=str(root), stdout=logf, stderr=subprocess.STDOUT,
                creationflags=flags, close_fds=True, env=env,
            )
    except OSError as exc:
        return {"started": False, "reason": f"启动失败：{exc}"}
    return {"started": True, "pid": proc.pid, "cmd": cmd, "log": str(log_path)}


async def watch_comfy(app: FastAPI) -> None:
    """ComfyUI 没在线就拉起来，并在后台盯着直到上线或超时。"""
    try:
        await COMFY.system_stats()
        app.state.comfy_state = "online"
        return
    except Exception:
        pass

    if not CONFIG["comfy"].get("autostart"):
        app.state.comfy_state = "offline"
        app.state.comfy_launch = {"started": False, "reason": "comfy.autostart 为 false"}
        return

    launch = launch_comfy()
    app.state.comfy_launch = launch
    if not launch.get("started"):
        # 起不来就直接判定离线，别在前端顶着一屏 starting 等三分钟
        app.state.comfy_state = "offline"
        return

    app.state.comfy_state = "starting"
    wait_s = CONFIG["comfy"]["launcher"].get("startup_wait_seconds", 180)
    deadline = time.time() + wait_s
    while time.time() < deadline:
        await asyncio.sleep(3)
        try:
            await COMFY.system_stats()
            app.state.comfy_state = "online"
            return
        except Exception:
            continue
    app.state.comfy_state = "failed"


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.comfy = COMFY
    app.state.comfy_state = "unknown"
    app.state.comfy_launch = None
    # 上次异常退出留下的 running 任务（比如后端被直接关掉）在这里收尾
    stale = STORE.fail_stale_jobs()
    if stale:
        print(f"[iwork] 收尾 {stale} 条上次没跑完的任务")
    # 模型描述库：把 config 里的说明和推荐档灌进库（已有记录不动）
    seeded = STORE.seed_model_notes(model_note_seeds(CONFIG))
    if seeded:
        print(f"[iwork] model notes seeded: {seeded}", flush=True)
    task = asyncio.create_task(watch_comfy(app))
    # 空闲自动 free：30s 没有新任务就把模型卸掉，显存还给系统
    idle_task = asyncio.create_task(COMFY.watch_idle())
    try:
        yield
    finally:
        idle_task.cancel()
        task.cancel()
        await COMFY.close()


app = FastAPI(title="_iwork backend", lifespan=lifespan)

app.include_router(build_router(CONFIG, COMFY, DATA, STORE))
app.include_router(build_txt2img_router(CONFIG, COMFY, DATA, STORE))
app.include_router(build_img2img_router(CONFIG, COMFY, DATA, STORE))
app.include_router(build_inpaint_router(CONFIG, COMFY, DATA, STORE))
app.include_router(build_outpaint_router(CONFIG, COMFY, DATA, STORE))
app.include_router(build_control_router(CONFIG, COMFY, DATA, STORE))
app.include_router(build_character_router(CONFIG, COMFY, DATA, STORE))
app.include_router(build_audio_router(CONFIG, COMFY, DATA, STORE))
if build_base_router:
    app.include_router(build_base_router(CONFIG, COMFY, DATA, STORE))
app.include_router(build_glb_router(CONFIG, COMFY, DATA, STORE))
app.include_router(build_pmx_router(CONFIG, COMFY, DATA, STORE))
app.include_router(build_live2d_router(CONFIG, COMFY, DATA, STORE))
app.include_router(build_rig_router(CONFIG, COMFY, DATA, STORE))
app.include_router(build_mdx_router(CONFIG, COMFY, DATA, STORE))
if build_linespec_router:
    app.include_router(build_linespec_router(CONFIG, COMFY, DATA, STORE))
if build_weapon_router:
    app.include_router(build_weapon_router(CONFIG, COMFY, DATA, STORE))
app.include_router(build_jobs_router(STORE))
app.include_router(build_models_router(STORE, CONFIG))

if WEB.exists():
    app.mount("/static", StaticFiles(directory=WEB), name="static")


@app.middleware("http")
async def no_cache_static(request: Request, call_next):
    """本地工具改前端很频繁，页面和静态文件一律让浏览器回源校验，免得改完看不到效果。"""
    response = await call_next(request)
    if not request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-cache, must-revalidate"
    return response


@app.get("/api/health")
async def health() -> dict:
    client: ComfyClient = app.state.comfy
    out = {"ok": True, "comfy": {"ok": False, "state": app.state.comfy_state}}
    try:
        stats = await client.system_stats()
        dev = (stats.get("devices") or [{}])[0]
        out["comfy"] = {
            "ok": True,
            "state": "online",
            "url": CONFIG["comfy"]["base_url"],
            "version": stats.get("system", {}).get("comfyui_version"),
            # ComfyUI 返回的是字节，这里统一换成 MB
            "vram_total_mb": round(dev.get("vram_total", 0) / 1048576),
            "vram_free_mb": round(dev.get("vram_free", 0) / 1048576),
            "idle": client.idle_state(),
        }
    except Exception as exc:
        out["comfy"]["error"] = str(exc)
        if app.state.comfy_launch and not app.state.comfy_launch.get("started", True):
            out["comfy"]["launch_error"] = app.state.comfy_launch.get("reason")
    return out


@app.get("/api/pages")
async def pages_available() -> dict:
    """启动台判断本机有哪些页面可用：开发中工具有没有完整页，以及 local_pages.json 登记的本地页面。"""
    return {
        "base_dev": (WEB / "base" / "index.html").exists(),
        "linespec_dev": (WEB / "linespec" / "index.html").exists(),
        "weapon_dev": (WEB / "weapon" / "index.html").exists(),
        "extra_groups": LOCAL_PAGES,
    }


def _dev_or_placeholder(*parts: str) -> FileResponse:
    """开发中工具：本机有完整页（index.html）就用完整页；公开仓只有 placeholder.html 占位说明。"""
    page = WEB.joinpath(*parts, "index.html")
    if not page.exists():
        page = WEB.joinpath(*parts, "placeholder.html")
    if not page.exists():
        raise HTTPException(500, f"web/{'/'.join(parts)} 页面不存在")
    return FileResponse(page)


@app.get("/")
async def launcher() -> FileResponse:
    page = WEB / "index.html"
    if not page.exists():
        raise HTTPException(500, "web/index.html 不存在")
    return FileResponse(page)


@app.get("/interrogate")
@app.get("/interrogate/")
async def interrogate_page() -> FileResponse:
    page = WEB / "interrogate" / "index.html"
    if not page.exists():
        raise HTTPException(500, "web/interrogate/index.html 不存在")
    return FileResponse(page)


@app.get("/txt2img")
@app.get("/txt2img/")
async def txt2img_page() -> FileResponse:
    page = WEB / "txt2img" / "index.html"
    if not page.exists():
        raise HTTPException(500, "web/txt2img/index.html 不存在")
    return FileResponse(page)


@app.get("/img2img")
@app.get("/img2img/")
async def img2img_page() -> FileResponse:
    page = WEB / "img2img" / "index.html"
    if not page.exists():
        raise HTTPException(500, "web/img2img/index.html 不存在")
    return FileResponse(page)


@app.get("/glb")
@app.get("/glb/")
async def glb_page() -> FileResponse:
    page = WEB / "glb" / "index.html"
    if not page.exists():
        raise HTTPException(500, "web/glb/index.html 不存在")
    return FileResponse(page)


@app.get("/pmx")
@app.get("/pmx/")
async def pmx_page() -> FileResponse:
    page = WEB / "pmx" / "index.html"
    if not page.exists():
        raise HTTPException(500, "web/pmx/index.html 不存在")
    return FileResponse(page)


@app.get("/live2d")
@app.get("/live2d/")
async def live2d_page() -> FileResponse:
    page = WEB / "live2d" / "index.html"
    if not page.exists():
        raise HTTPException(500, "web/live2d/index.html 不存在")
    return FileResponse(page)


@app.get("/rig")
@app.get("/rig/")
async def rig_page() -> FileResponse:
    page = WEB / "rig" / "index.html"
    if not page.exists():
        raise HTTPException(500, "web/rig/index.html 不存在")
    return FileResponse(page)


@app.get("/mdx")
@app.get("/mdx/")
async def mdx_page() -> FileResponse:
    page = WEB / "mdx" / "index.html"
    if not page.exists():
        raise HTTPException(500, "web/mdx/index.html 不存在")
    return FileResponse(page)


@app.get("/bodygen")
@app.get("/bodygen/")
async def bodygen_page() -> RedirectResponse:
    # 纯代码素体已并入 /base（单入口），旧链接重定向
    return RedirectResponse("/base", status_code=302)


@app.get("/base")
@app.get("/base/")
async def base_page() -> FileResponse:
    """底模系统（开发中）：本机有完整页就返回完整页，公开仓只有 placeholder.html 占位说明。"""
    return _dev_or_placeholder("base")


@app.get("/linespec")
@app.get("/linespec/")
async def linespec_page() -> FileResponse:
    """参数线稿（开发中）：本机有完整页就返回完整页，公开仓只有 placeholder.html 占位说明。"""
    return _dev_or_placeholder("linespec")


@app.get("/weapon")
@app.get("/weapon/")
async def weapon_page() -> FileResponse:
    """武器工坊（开发中）：本机有完整页就返回完整页，公开仓只有 placeholder.html 占位说明。"""
    return _dev_or_placeholder("weapon")


@app.get("/models")
@app.get("/models/")
async def models_page() -> FileResponse:
    page = WEB / "models" / "index.html"
    if not page.exists():
        raise HTTPException(500, "web/models/index.html 不存在")
    return FileResponse(page)


@app.get("/inpaint")
@app.get("/inpaint/")
async def inpaint_page() -> FileResponse:
    page = WEB / "inpaint" / "index.html"
    if not page.exists():
        raise HTTPException(500, "web/inpaint/index.html 不存在")
    return FileResponse(page)


@app.get("/outpaint")
@app.get("/outpaint/")
async def outpaint_page() -> FileResponse:
    page = WEB / "outpaint" / "index.html"
    if not page.exists():
        raise HTTPException(500, "web/outpaint/index.html 不存在")
    return FileResponse(page)


@app.get("/control")
@app.get("/control/")
async def control_page() -> FileResponse:
    page = WEB / "control" / "index.html"
    if not page.exists():
        raise HTTPException(500, "web/control/index.html 不存在")
    return FileResponse(page)


@app.get("/audio")
@app.get("/audio/")
async def audio_page() -> FileResponse:
    page = WEB / "audio" / "index.html"
    if not page.exists():
        raise HTTPException(500, "web/audio/index.html 不存在")
    return FileResponse(page)


@app.get("/character")
@app.get("/character/")
async def character_page() -> FileResponse:
    page = WEB / "character" / "index.html"
    if not page.exists():
        raise HTTPException(500, "web/character/index.html 不存在")
    return FileResponse(page)


@app.get("/{slug}")
@app.get("/{slug}/")
async def local_extra_page(slug: str):
    """local_pages.json 登记的本地页面：有完整页就返回，没有就回启动台；未登记的一律 404。"""
    if slug in LOCAL_SLUGS:
        page = WEB / slug / "index.html"
        if page.exists():
            return FileResponse(page)
        return RedirectResponse("/", status_code=302)
    raise HTTPException(404, "Not Found")