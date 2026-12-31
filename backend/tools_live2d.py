"""Live2D 预览：目录浏览 + 模型文件读取 + 清单平铺列表（Cubism 3/4 与 2.1）。

和 GLB / PMX 预览同一套安全模型：能读哪些目录只来自 config.json 的 live2dview.roots，
请求路径解析后必须落在某个根目录之内，否则 403。

Live2D 的 model3.json / model.json 里全是**相对路径**（.moc3、textures/*.png、
motions/*.motion3.json、physics3.json、表达式 .exp3.json），由加载器相对 model3.json
所在目录解析。所以这里和 PMX 一样提供**路径式**路由 `/api/live2d/raw/<root>/<相对路径>`：
model3.json 的 URL 本身就带目录，相对引用自然落在同一目录里，不需要额外传 base path
（用 ?path= 查询串的话，库里的 url.resolve 会把相对路径拼到查询串后面，必 404）。

清单（可选）：live2dview.catalog_csv 指向一份模型清单 CSV 时，直接给出平铺可搜索的
清单（不用一层层点目录）。清单只读，不扫盘、不改任何文件。
"""
from __future__ import annotations

import csv
import mimetypes
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

# Cubism 3/4 入口是 *.model3.json，Cubism 2.1 入口是 *.model.json
CUBISM3_SUFFIX = ".model3.json"
CUBISM2_SUFFIX = ".model.json"

# 加载器会按后缀取的文件，mimetypes 不一定认识
EXTRA_TYPES = {
    ".moc3": "application/octet-stream",
    ".moc": "application/octet-stream",
    ".mtn": "text/plain; charset=utf-8",
    ".json": "application/json; charset=utf-8",
}


def _media_type(p: Path) -> str:
    ext = p.suffix.lower()
    if ext in EXTRA_TYPES:
        return EXTRA_TYPES[ext]
    guess = mimetypes.guess_type(p.name)[0]
    return guess or "application/octet-stream"


def _model_kind(name: str) -> str | None:
    lower = name.lower()
    if lower.endswith(CUBISM3_SUFFIX):
        return "cubism3"
    if lower.endswith(CUBISM2_SUFFIX):
        return "cubism2"
    return None


def build_live2d_router(cfg, client, data_dir: Path, store) -> APIRouter:
    router = APIRouter(prefix="/api/live2d")
    workspace = data_dir.parent
    catalog_cache: dict = {"key": None, "rows": None}

    def _roots() -> list[dict]:
        out = []
        for item in (cfg.get("live2dview") or {}).get("roots") or []:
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

    def _catalog() -> list[dict]:
        raw = (cfg.get("live2dview") or {}).get("catalog_csv") or ""
        if not raw:
            return []
        p = Path(raw)
        if not p.is_absolute():
            p = workspace / p
        if not p.is_file():
            return []
        try:
            key = (str(p), p.stat().st_mtime)
        except OSError:
            return []
        if catalog_cache["key"] == key and catalog_cache["rows"] is not None:
            return catalog_cache["rows"]

        rs = _roots()
        # 仓库名 → 根序号（只统计存在的目录，每个仓库只 stat 一次）
        repo_root: dict[str, int | None] = {}
        rows: list[dict] = []
        try:
            with p.open("r", encoding="utf-8-sig", newline="") as fh:
                for r in csv.DictReader(fh):
                    fmt = (r.get("format") or "").strip()
                    entry = (r.get("entry_path") or "").strip().replace("\\", "/")
                    repo = (r.get("repo") or "").strip()
                    kind = _model_kind(entry)
                    if not kind or not repo or not entry:
                        continue
                    if repo not in repo_root:
                        idx = None
                        for i, ri in enumerate(rs):
                            try:
                                if (Path(ri["path"]) / repo).is_dir():
                                    idx = i
                                    break
                            except OSError:
                                continue
                        repo_root[repo] = idx
                    idx = repo_root[repo]
                    if idx is None:
                        continue
                    parts = entry.split("/")
                    rows.append({
                        "name": r.get("model") or Path(entry).stem.replace(".model3", "").replace(".model", ""),
                        "repo": repo,
                        "group": parts[0] if len(parts) > 1 else "",
                        "format": fmt,
                        "kind": kind,
                        "root": idx,
                        "rel": f"{repo}/{entry}",
                    })
        except OSError:
            return []
        catalog_cache["key"] = key
        catalog_cache["rows"] = rows
        return rows

    @router.get("/roots")
    async def list_roots() -> dict:
        return {"roots": _roots()}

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
                elif child.is_file():
                    kind = _model_kind(child.name)
                    if not kind:
                        continue
                    st = child.stat()
                    files.append({
                        "name": child.name,
                        "rel": child.relative_to(base).as_posix(),
                        "kind": kind,
                        "size": st.st_size,
                        "mtime_ts": st.st_mtime,
                        "mtime": datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M"),
                    })
            except OSError:
                continue

        dirs.sort(key=lambda d: d["name"].lower())
        files.sort(key=lambda f: (f["kind"] != "cubism3", -f["mtime_ts"]))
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

    @router.get("/catalog")
    async def catalog() -> dict:
        rows = _catalog()
        return {"total": len(rows), "items": rows}

    @router.get("/raw/{root}/{rel:path}")
    async def raw(root: int, rel: str) -> FileResponse:
        """model3.json / model.json 与它的 moc、贴图、动作、物理都走这里。"""
        base, target = _resolve_in_root(root, rel)
        if not target.is_file():
            raise HTTPException(404, "文件不存在")
        return FileResponse(
            str(target),
            media_type=_media_type(target),
            headers={"Cache-Control": "no-store"},
        )

    return router
