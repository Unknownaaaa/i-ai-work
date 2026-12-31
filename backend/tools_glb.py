"""模型预览（GLB / FBX / VRM）：目录浏览 + 模型文件读取 + 最近打开。

能读工作区之外的哪些目录，只在 config.json 的 glbview.roots 里声明；
请求带进来的路径解析后必须落在某个根目录之内，否则 403。
这和 comfy.launcher.comfy_root 是同一个性质：工作区明确声明的外部依赖。

FBX 的贴图是外置文件，由前端 FBXLoader 按"模型目录 + 文件名"拼出**本地绝对路径**，
浏览器不能直接读，所以这里多一个 /asset 路由把它们转成 HTTP。
FBXLoader 已经把贴图名裁成 basename（`images[id].split('\\\\').pop()`），但磁盘上的
摆放未必和 FBX 里写的一致（Maya 常写成 `xxx.fbm\\a.png` 而实际平铺在同级），
所以 /asset 找不到时会逐级往上找同名文件，最多 4 层。

VRM 是二进制 glTF（.vrm），和 .glb 走同一个前端 GLTFLoader + three-vrm 插件。
"""
from __future__ import annotations

import mimetypes
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Body, HTTPException, Query
from fastapi.responses import FileResponse

MODEL_EXTS = {".glb", ".fbx", ".vrm"}
MODEL_MEDIA = {
    ".glb": "model/gltf-binary",
    ".fbx": "application/octet-stream",
    ".vrm": "model/gltf-binary",
}

# FBX 贴图：外置图片文件
ASSET_EXTS = {".png", ".jpg", ".jpeg", ".tga", ".bmp", ".gif", ".webp", ".dds", ".tif", ".tiff"}
ASSET_MEDIA = {
    ".tga": "image/x-tga",
    ".dds": "image/vnd-ms.dds",
    ".tif": "image/tiff",
    ".tiff": "image/tiff",
}


def _media_type(p: Path) -> str:
    ext = p.suffix.lower()
    if ext in ASSET_MEDIA:
        return ASSET_MEDIA[ext]
    return mimetypes.guess_type(p.name)[0] or "application/octet-stream"


def build_glb_router(cfg, client, data_dir: Path, store) -> APIRouter:
    router = APIRouter(prefix="/api/glb")
    workspace = data_dir.parent

    def roots() -> list[dict]:
        out = []
        for item in (cfg.get("glbview") or {}).get("roots") or []:
            raw = item.get("path") or ""
            if not raw:
                continue
            p = Path(raw)
            if not p.is_absolute():
                p = workspace / p
            p = p.resolve()
            out.append({"name": item.get("name") or p.name, "path": str(p), "exists": p.exists()})
        return out

    def inside(path: Path) -> bool:
        p = path.resolve()
        for r in roots():
            if not r["exists"]:
                continue
            try:
                p.relative_to(r["path"])
            except ValueError:
                continue
            return True
        return False

    @router.get("/roots")
    async def list_roots() -> dict:
        return {"roots": roots()}

    @router.get("/list")
    async def list_dir(root: int = 0, dir: str = "") -> dict:
        rs = roots()
        if not (0 <= root < len(rs)):
            raise HTTPException(404, "没有这个根目录")
        base = Path(rs[root]["path"])
        if not base.is_dir():
            raise HTTPException(404, f"根目录不存在：{base}")
        base_r = base.resolve()
        target = (base / dir).resolve()
        try:
            target.relative_to(base_r)
        except ValueError:
            raise HTTPException(403, "不能跳出根目录")
        if not target.is_dir():
            raise HTTPException(404, "这不是一个目录")

        rel_cur = "" if target == base_r else target.relative_to(base_r).as_posix()
        parent = None
        if rel_cur:
            parent = target.parent.relative_to(base_r).as_posix()
            if parent == ".":
                parent = ""

        dirs, files = [], []
        try:
            children = list(target.iterdir())
        except OSError as exc:
            raise HTTPException(403, f"目录读不了：{exc}")

        for child in children:
            if child.name.startswith("."):
                continue
            try:
                if child.is_dir():
                    dirs.append({"name": child.name, "rel": child.relative_to(base_r).as_posix()})
                elif child.suffix.lower() in MODEL_EXTS:
                    st = child.stat()
                    files.append({
                        "name": child.name,
                        "path": str(child),
                        "size": st.st_size,
                        "mtime_ts": st.st_mtime,
                        "mtime": datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M"),
                    })
            except OSError:
                continue

        dirs.sort(key=lambda d: d["name"].lower())
        files.sort(key=lambda f: f["mtime_ts"], reverse=True)
        for f in files:
            f.pop("mtime_ts", None)

        return {
            "root": rs[root]["name"],
            "base": str(base_r),
            "rel": rel_cur,
            "parent": parent,
            "dirs": dirs,
            "files": files,
        }

    @router.get("/file")
    async def get_file(path: str) -> FileResponse:
        p = Path(path)
        if p.suffix.lower() not in MODEL_EXTS:
            raise HTTPException(400, "只提供 .glb / .fbx / .vrm 文件")
        if not p.is_file():
            raise HTTPException(404, "文件不存在")
        if not inside(p):
            raise HTTPException(403, "这个路径不在可浏览的根目录里")
        return FileResponse(
            str(p),
            media_type=MODEL_MEDIA[p.suffix.lower()],
            headers={"Cache-Control": "no-store"},
        )

    @router.get("/asset")
    async def get_asset(path: str = Query(...)) -> FileResponse:
        """FBX 外置贴图。path 是 FBXLoader 拼出来的本地绝对路径。

        FBX 里写的贴图名和磁盘摆放经常对不上（典型是 Maya 的 `xxx.fbm\\a.png`，
        而贴图平铺在 fbx 同级），所以按"原路径 → 逐级父目录同名”顺序找，最多 4 层。
        """
        p = Path(path)
        if p.suffix.lower() not in ASSET_EXTS:
            raise HTTPException(400, "不是支持的贴图格式")
        if not inside(p):
            raise HTTPException(403, "这个路径不在可浏览的根目录里")

        cands = [p]
        q = p
        for _ in range(4):
            q = q.parent
            cands.append(q / p.name)

        for c in cands:
            try:
                if not c.is_file():
                    continue
                if not inside(c):
                    continue
            except OSError:
                continue
            return FileResponse(
                str(c),
                media_type=_media_type(c),
                headers={"Cache-Control": "no-store"},
            )
        raise HTTPException(404, f"贴图不存在：{p.name}")

    @router.get("/textures")
    async def sibling_textures(path: str) -> dict:
        """模型同目录 / 同级 Textures 子目录里的图片文件，给前端按材质名自动配贴图。

        有些从 UE 导出的 FBX 只有材质名（如 MI_<核心名>），不带贴图引用；
        贴图平铺在同级 Textures/ 下（T_<核心名>_D.png）。前端拿到清单后按名字给没有 map 的材质补漫反射贴图。
        """
        p = Path(path)
        if p.suffix.lower() not in MODEL_EXTS:
            raise HTTPException(400, "只支持模型文件")
        if not p.is_file():
            raise HTTPException(404, "文件不存在")
        if not inside(p):
            raise HTTPException(403, "这个路径不在可浏览的根目录里")
        base = p.parent
        dirs = [base]
        try:
            for c in sorted(base.iterdir()):
                if c.is_dir() and c.name.lower() in {"textures", "texture", "tex", "maps"}:
                    dirs.append(c)
        except OSError as exc:
            raise HTTPException(403, f"目录读不了：{exc}")
        files = []
        for dd in dirs:
            try:
                for f in dd.iterdir():
                    if f.is_file() and f.suffix.lower() in ASSET_EXTS:
                        files.append({
                            "name": f.name,
                            "stem": f.stem,
                            "path": str(f),
                            "size": f.stat().st_size,
                        })
            except OSError:
                continue
        files.sort(key=lambda x: x["name"].lower())
        return {
            "dir": str(base),
            "subdirs": [str(d) for d in dirs[1:]],
            "files": files[:2000],
        }

    @router.get("/recent")
    async def recent(limit: int = 12) -> dict:
        items = []
        for it in store.list_glb_recent(limit):
            p = Path(it["path"])
            items.append({
                "path": it["path"],
                "name": p.name,
                "dir": str(p.parent),
                "size": it.get("size") or 0,
                "opened_at": it.get("opened_at"),
                "exists": p.is_file(),
            })
        return {"items": items}

    @router.post("/recent")
    async def touch(payload: dict = Body(...)) -> dict:
        raw = (payload or {}).get("path") or ""
        if not raw:
            raise HTTPException(400, "缺 path")
        p = Path(raw)
        if not p.is_file():
            raise HTTPException(404, "文件不存在")
        if not inside(p):
            raise HTTPException(403, "这个路径不在可浏览的根目录里")
        store.touch_glb(str(p.resolve()), p.stat().st_size)
        return {"ok": True}

    return router