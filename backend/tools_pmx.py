"""PMX 预览：目录浏览 + 模型/贴图读取 + VMD 动作列表。

和 GLB 预览同一套安全模型：能读哪些目录只来自 config.json 的 pmxview.roots，
请求路径解析后必须落在某个根目录之内，否则 403。

和 GLB 的区别：PMX 的贴图是**相对路径**（tex/x.png、spa/y.bmp），由 MMDLoader 用
`resourcePath + filePath` 拼出来。所以这里提供的是**路径式**路由
`/api/pmx/raw/<root>/<相对路径>`，让 pmx 的 URL 本身就带上目录，
贴图请求自然落在同一目录里，不需要额外传 base path。
"""
from __future__ import annotations

import mimetypes
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse

MODEL_EXT = ".pmx"
VMD_EXT = ".vmd"

# MMD 生态里常见的贴图后缀，mimetypes 不一定认识
EXTRA_TYPES = {
    ".pmx": "application/octet-stream",
    ".vmd": "application/octet-stream",
    ".bmp": "image/bmp",
    ".tga": "image/x-tga",
    ".spa": "image/bmp",
    ".sph": "image/bmp",
    ".dds": "image/vnd-ms.dds",
}


def _media_type(p: Path) -> str:
    ext = p.suffix.lower()
    if ext in EXTRA_TYPES:
        return EXTRA_TYPES[ext]
    guess = mimetypes.guess_type(p.name)[0]
    return guess or "application/octet-stream"


def build_pmx_router(cfg, client, data_dir: Path, store) -> APIRouter:
    router = APIRouter(prefix="/api/pmx")
    workspace = data_dir.parent

    def _roots() -> list[dict]:
        out = []
        for item in (cfg.get("pmxview") or {}).get("roots") or []:
            raw = item.get("path") or ""
            if not raw:
                continue
            p = Path(raw)
            if not p.is_absolute():
                p = workspace / p
            p = p.resolve()
            out.append({"name": item.get("name") or p.name, "path": str(p), "exists": p.exists()})
        return out

    def _vmd_root() -> Path | None:
        raw = (cfg.get("pmxview") or {}).get("vmd_dir") or ""
        if not raw:
            return None
        p = Path(raw)
        if not p.is_absolute():
            p = workspace / p
        return p.resolve()

    def _resolve_in_root(root: int, rel: str) -> tuple[Path, Path]:
        rs = _roots()
        if not (0 <= root < len(rs)):
            raise HTTPException(404, "没有这个根目录")
        base = Path(rs[root]["path"])
        if not base.is_dir():
            raise HTTPException(404, f"根目录不存在：{base}")
        # PMX 里的贴图路径可能带 Windows 反斜杠，统一成正斜杠再拼
        cleaned = (rel or "").replace("\\", "/").lstrip("/")
        target = (base / cleaned).resolve()
        try:
            target.relative_to(base)
        except ValueError:
            raise HTTPException(403, "不能跳出根目录")
        return base, target

    @router.get("/roots")
    async def list_roots() -> dict:
        return {"roots": _roots(), "vmd_dir": str(_vmd_root() or "")}

    @router.get("/list")
    async def list_dir(root: int = 0, dir: str = "") -> dict:
        base, target = _resolve_in_root(root, dir)
        if not target.is_dir():
            raise HTTPException(404, "这不是一个目录")

        rel_cur = "" if target == base else target.relative_to(base).as_posix()
        parent = None
        if rel_cur:
            parent = target.parent.relative_to(base).as_posix()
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
                    dirs.append({"name": child.name, "rel": child.relative_to(base).as_posix()})
                elif child.suffix.lower() == MODEL_EXT:
                    st = child.stat()
                    files.append({
                        "name": child.name,
                        "rel": child.relative_to(base).as_posix(),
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
            "root": _roots()[root]["name"],
            "rootIndex": root,
            "base": str(base),
            "rel": rel_cur,
            "parent": parent,
            "dirs": dirs,
            "files": files,
        }

    @router.get("/raw/{root}/{rel:path}")
    async def raw(root: int, rel: str) -> FileResponse:
        """模型本体和它的贴图都走这里，路径式是为了让贴图的相对路径能自然解析。"""
        base, target = _resolve_in_root(root, rel)
        if not target.is_file():
            raise HTTPException(404, "文件不存在")
        return FileResponse(
            str(target),
            media_type=_media_type(target),
            headers={"Cache-Control": "no-store"},
        )

    @router.get("/vmds")
    async def list_vmds(limit: int = 200) -> dict:
        base = _vmd_root()
        if not base or not base.is_dir():
            return {"dir": str(base or ""), "files": []}

        found = []
        for p in base.rglob(f"*{VMD_EXT}"):
            try:
                st = p.stat()
            except OSError:
                continue
            found.append({
                "name": p.name,
                "path": str(p),
                "dir": str(p.parent),
                "size": st.st_size,
                "mtime": datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d"),
            })
        found.sort(key=lambda f: (f["dir"].lower(), f["name"].lower()))
        return {"dir": str(base), "files": found[:limit], "total": len(found)}

    @router.get("/vmd")
    async def get_vmd(path: str = Query(...)) -> FileResponse:
        base = _vmd_root()
        if not base:
            raise HTTPException(404, "没有配置动作目录")
        p = Path(path)
        if p.suffix.lower() != VMD_EXT:
            raise HTTPException(400, "只提供 .vmd 文件")
        try:
            p.resolve().relative_to(base)
        except ValueError:
            raise HTTPException(403, "这个路径不在动作目录里")
        if not p.is_file():
            raise HTTPException(404, "文件不存在")
        return FileResponse(str(p), media_type=EXTRA_TYPES[".vmd"], headers={"Cache-Control": "no-store"})

    return router