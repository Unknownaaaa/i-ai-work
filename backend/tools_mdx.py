"""MDX 模型预览：MDX / MDL 模型与同目录 BLP/TGA/DDS 贴图。

前端用的是 npm 包 `mdx-m3-viewer@5.12.0`（MIT，作者 flowtsohg / GhostWolf，UMD 单文件
已 vendor 到 `web/vendor/mdx-m3-viewer/viewer.min.js`，全局变量 `ModelViewer`），
本模块只负责：白名单根目录 + 按目录浏览（不做全量索引）+ 吐原始文件 + 贴图名解析。

和 GLB / Live2D / Rig 预览同一套安全模型：能读哪些目录只来自 `config.json` 的
`mdxview.roots`（本机私有覆盖写在 `config.local.json`），请求路径解析后必须落在某个
根目录之内，否则 403。

不做全量索引：模型库可能很大，页面只按目录逐层 `list`（一次只 scandir 一个目录，很快）。

贴图解析：MDX 内部写的是 `Textures\\xxx.blp` 这类路径，但贴图通常平铺在模型同目录；
前端 pathSolver 把每条贴图路径发给 `/resolve`，这里按「模型同目录、按文件名忽略大小写」找，
找不到就 404，由前端兜底（不阻塞模型本体）。
"""
from __future__ import annotations

import mimetypes
import os
import posixpath
import re
import time
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

MODEL_EXTS = {".mdx", ".mdl"}
TEXTURE_EXTS = {".blp", ".tga", ".dds", ".png", ".jpg", ".jpeg", ".bmp", ".gif", ".webp"}
RAW_EXTS = MODEL_EXTS | TEXTURE_EXTS
# 找不到原后缀时依次尝试的替代贴图后缀（有的模型写 .blp 实际放的是 .tga/.dds）
ALT_TEX_EXTS = (".blp", ".tga", ".dds", ".png", ".jpg", ".jpeg", ".bmp")

DIR_CACHE_TTL = 20.0

EXTRA_TYPES = {
    ".mdx": "application/octet-stream",
    ".mdl": "text/plain; charset=utf-8",
    ".blp": "application/octet-stream",
    ".tga": "application/octet-stream",
    ".dds": "application/octet-stream",
}


def _media_type(p: Path) -> str:
    ext = p.suffix.lower()
    if ext in EXTRA_TYPES:
        return EXTRA_TYPES[ext]
    guess = mimetypes.guess_type(p.name)[0]
    return guess or "application/octet-stream"


def _natkey(s: str):
    """自然排序：数字段按数值比（模型名里常有 _2 / _10）。"""
    out = []
    for part in re.split(r"(\d+)", s.casefold()):
        if part.isdigit():
            out.append((1, int(part), ""))
        elif part:
            out.append((0, 0, part))
    return out


def _clean_dir(rel: str) -> str:
    cleaned = (rel or "").replace("\\", "/").strip()
    cleaned = posixpath.normpath(cleaned) if cleaned else ""
    if cleaned in (".", "/"):
        cleaned = ""
    return cleaned.lstrip("/")


def build_mdx_router(cfg, client, data_dir: Path, store) -> APIRouter:
    router = APIRouter(prefix="/api/mdx")
    workspace = data_dir.parent
    dir_cache: dict[str, tuple[float, dict[str, str]]] = {}

    def _roots() -> list[dict]:
        out = []
        for item in (cfg.get("mdxview") or {}).get("roots") or []:
            raw = item.get("path") or ""
            if not raw:
                continue
            p = Path(raw)
            if not p.is_absolute():
                p = workspace / p
            p = p.resolve()
            out.append({"name": item.get("name") or p.name, "path": str(p), "exists": p.exists()})
        return out

    def _resolve_in_root(root: int, rel: str) -> tuple[Path, Path]:
        rs = _roots()
        if not (0 <= root < len(rs)):
            raise HTTPException(404, "没有这个根目录")
        base = Path(rs[root]["path"])
        if not base.is_dir():
            raise HTTPException(404, f"根目录不存在：{base}")
        cleaned = (rel or "").replace("\\", "/").lstrip("/")
        target = (base / cleaned).resolve()
        try:
            target.relative_to(base)
        except ValueError:
            raise HTTPException(403, "不能跳出根目录")
        return base, target

    def _dir_lower_map(d: Path) -> dict[str, str]:
        """目录内条目名（小写 → 实际名，文件/子目录都算），带 20s 缓存。"""
        key = str(d)
        now = time.time()
        hit = dir_cache.get(key)
        if hit and now - hit[0] < DIR_CACHE_TTL:
            return hit[1]
        mapping: dict[str, str] = {}
        try:
            with os.scandir(d) as it:
                for e in it:
                    try:
                        mapping.setdefault(e.name.casefold(), e.name)
                    except OSError:
                        continue
        except OSError:
            mapping = {}
        dir_cache[key] = (now, mapping)
        return mapping

    def _walk_ci(start: Path, parts: list[str]) -> Path | None:
        """从 start 起按路径段忽略大小写逐级找文件，找不到返回 None。"""
        cur = start
        for part in parts:
            if not part or part in (".", ".."):
                continue
            exact = cur / part
            if exact.exists():
                cur = exact
                continue
            act = _dir_lower_map(cur).get(part.casefold())
            if not act:
                return None
            cur = cur / act
        return cur if cur.is_file() else None

    tree_cache: dict[str, tuple[float, dict[str, str]]] = {}

    def _tree_basename_map(d: Path) -> dict[str, str]:
        """模型目录子树里 文件名(小写) → 相对 d 的路径（最多数 4000 个文件，带 30s 缓存）。"""
        key = str(d)
        now = time.time()
        hit = tree_cache.get(key)
        if hit and now - hit[0] < 30.0:
            return hit[1]
        mapping: dict[str, str] = {}
        count = 0
        for dp, dns, fns in os.walk(d):
            for fn in fns:
                rel = os.path.relpath(os.path.join(dp, fn), d).replace(os.sep, "/")
                mapping.setdefault(fn.casefold(), rel)
            count += len(fns)
            if count > 4000:
                break
        tree_cache[key] = (now, mapping)
        return mapping

    @router.get("/roots")
    async def list_roots() -> dict:
        return {"roots": _roots()}

    @router.get("/list")
    async def list_dir(root: int = 0, dir: str = "") -> dict:
        """列一个目录：子目录 + 本层的 .mdx/.mdl 文件（一次只 scandir 一层）。"""
        base, target = _resolve_in_root(root, dir)
        if not target.is_dir():
            raise HTTPException(404, "目录不存在")
        clean = _clean_dir(dir)
        dirs: list[dict] = []
        files: list[dict] = []
        try:
            with os.scandir(target) as it:
                for e in it:
                    try:
                        name = e.name
                        rel = f"{clean}/{name}" if clean else name
                        if e.is_dir():
                            dirs.append({"name": name, "rel": rel})
                        elif e.is_file():
                            ext = os.path.splitext(name)[1].lower()
                            if ext in MODEL_EXTS:
                                st = e.stat()
                                files.append({
                                    "name": name,
                                    "rel": rel,
                                    "size": st.st_size,
                                    "mtime": int(st.st_mtime),
                                })
                    except OSError:
                        continue
        except OSError as exc:
            raise HTTPException(500, f"读取目录失败：{exc}")
        dirs.sort(key=lambda x: _natkey(x["name"]))
        files.sort(key=lambda x: _natkey(x["name"]))
        parent = posixpath.dirname(clean) if clean else None
        return {
            "root": root,
            "dir": clean,
            "parent": parent,
            "dirs": dirs,
            "files": files,
        }

    @router.get("/resolve")
    async def resolve(root: int = 0, dir: str = "", src: str = "") -> dict:
        """MDX 内部贴图路径 → 模型同目录的实际文件（忽略大小写，找不到 404）。"""
        base, d = _resolve_in_root(root, dir)
        if not d.is_dir():
            raise HTTPException(404, "模型目录不存在")
        raw = (src or "").replace("\\", "/").strip().strip('"').strip("'")
        if len(raw) >= 2 and raw[1] == ":":
            raw = raw[2:]
        raw = raw.lstrip("/")
        base_name = posixpath.basename(raw)
        if not base_name:
            raise HTTPException(404, "缺少贴图路径")

        # 候选文件名：原名 + 换贴图后缀（.blp → .tga/.dds/.png…）
        stem, ext = posixpath.splitext(base_name)
        candidates = [base_name]
        if ext.lower() not in ALT_TEX_EXTS:
            candidates += [stem + e for e in ALT_TEX_EXTS]
        else:
            candidates += [stem + e for e in ALT_TEX_EXTS if e != ext.lower()]

        # 1) 原始相对路径（如带子目录）与纯文件名，精确匹配
        for cand in (raw, base_name):
            try:
                p = (d / cand).resolve()
            except OSError:
                continue
            try:
                p.relative_to(d)
            except ValueError:
                continue
            if p.is_file():
                rel = p.relative_to(base).as_posix()
                return {"found": True, "rel": rel, "name": p.name, "exact": True}

        # 2) 按模型里的相对路径逐级忽略大小写找（如 Units\Custom\Example\x.blp → 目录里 Units\Custom\Example\x.blp）
        hit = _walk_ci(d, raw.split("/"))
        if hit is not None:
            rel = hit.relative_to(base).as_posix()
            return {"found": True, "rel": rel, "name": hit.name, "exact": False}

        # 3) 同目录内忽略大小写匹配（文件名 + 换后缀）
        low = _dir_lower_map(d)
        for cand in candidates:
            name = low.get(cand.casefold())
            if name:
                p = d / name
                if p.is_file():
                    rel = p.relative_to(base).as_posix()
                    return {"found": True, "rel": rel, "name": p.name, "exact": False}

        # 4) 模型目录子树里按文件名找（贴图常被收在 Units\Custom\... 之类的子目录里）
        tree = _tree_basename_map(d)
        for cand in candidates:
            sub = tree.get(cand.casefold())
            if sub:
                p = d / sub
                if p.is_file():
                    rel = p.relative_to(base).as_posix()
                    return {"found": True, "rel": rel, "name": p.name, "exact": False}

        raise HTTPException(404, f"贴图不存在：{base_name}")

    @router.get("/raw/{root}/{rel:path}")
    async def raw(root: int, rel: str) -> FileResponse:
        base, target = _resolve_in_root(root, rel)
        if not target.is_file():
            raise HTTPException(404, "文件不存在")
        if target.suffix.lower() not in RAW_EXTS:
            raise HTTPException(403, "不支持的文件类型")
        return FileResponse(
            str(target),
            media_type=_media_type(target),
            headers={"Cache-Control": "no-store"},
        )

    return router
