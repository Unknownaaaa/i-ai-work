"""Rig 2.5D 预览：Misakago / LangCore Live2D Studio 的 `rig.json` 原生 2.5D 立绘。

真正画图的是 npm 包 `banana-live2d-player@0.18.0`（AGPL-3.0-only，源码已 vendor 到
`web/vendor/banana/`，三个 ESM 文件：index.js + live2d-*.js + tongue-*.js），
本模块只负责：白名单根目录 + 扫 `rig.json` 出清单 + 原样吐静态文件。

和 GLB / Live2D 预览同一套安全模型：能读哪些目录只来自 `config.json` 的 `rigview.roots`，
请求路径解析后必须落在某个根目录之内，否则 403。

`rig.json` 的 `parts[].src` 是相对 studio **站点根**（`public/`）的路径，比如
`./characters/example/parts/back_hair.png`、`./model/parts/back_hair.png`。所以清单里
给每套 rig 标出 `sitePrefix`（到 `public/` 为止的前缀，普通工程就是 rig 所在目录）与
`siteRel`，前端拼回 `/api/rig/raw/<root>/<sitePrefix><src>` 即可。

旁边的 `pack.json`（`src/characters/<id>/pack.json`）只用来取中文显示名与 `render` 渲染
配置：`assetBase` + `rig` 归一化后正好等于 rig 的 `siteRel` 就配对。
"""
from __future__ import annotations

import json
import mimetypes
import os
import posixpath
import time
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

# 扫描时跳过的目录（依赖 / 构建产物 / 隐藏目录）
PRUNE_DIRS = {
    "node_modules", ".git", "dist", "build", ".venv", "venv", "__pycache__",
    ".next", ".cache", ".idea", ".vscode", ".turbo", "coverage",
}
MAX_RIG_BYTES = 4 * 1024 * 1024
MAX_PACK_BYTES = 512 * 1024
CATALOG_TTL = 30.0

EXTRA_TYPES = {
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
}


def _media_type(p: Path) -> str:
    ext = p.suffix.lower()
    if ext in EXTRA_TYPES:
        return EXTRA_TYPES[ext]
    guess = mimetypes.guess_type(p.name)[0]
    return guess or "application/octet-stream"


def _read_json(p: Path, limit: int):
    try:
        if p.stat().st_size > limit:
            return None
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return None


def _split_site_root(rel: str) -> tuple[str, str]:
    """rig 相对根的路径 → (站点前缀, 站点内相对路径)。

    `public/characters/x/rig.json` → (`public/`, `characters/x/rig.json`)；
    不含 public 段时站点根就是 rig 所在目录。
    """
    segs = rel.split("/")
    if "public" in segs:
        i = segs.index("public")
        return "/".join(segs[: i + 1]) + "/", "/".join(segs[i + 1:])
    d = posixpath.dirname(rel)
    base = posixpath.basename(rel)
    return (d + "/" if d else ""), base


def _pack_rig_key(pack: dict) -> str | None:
    """pack.json 的 assetBase + rig 归一化成站点内路径（如 characters/example/rig.json）。"""
    base = pack.get("assetBase")
    rig = pack.get("rig")
    if not isinstance(base, str) or not isinstance(rig, str):
        return None
    rel = posixpath.normpath(posixpath.join(base.replace("\\", "/"), rig.replace("\\", "/")))
    if rel.startswith("..") or rel.startswith("/"):
        return None
    return rel


def _pack_name(pack: dict, model_name: str) -> tuple[str, str]:
    i18n = pack.get("i18n")
    zh = en = ""
    if isinstance(i18n, dict):
        z = i18n.get("zh-CN")
        if isinstance(z, dict):
            zh = str(z.get("name") or "")
        e = i18n.get("en")
        if isinstance(e, dict):
            en = str(e.get("name") or "")
    return (zh or en or model_name or "未命名"), (en or zh or model_name or "")


def _physics_chains(phy) -> int:
    if isinstance(phy, dict):
        chains = phy.get("chains")
        return len(chains) if isinstance(chains, list) else 0
    if isinstance(phy, list):
        return len(phy)
    return 0


def build_rig_router(cfg, client, data_dir: Path, store) -> APIRouter:
    router = APIRouter(prefix="/api/rig")
    workspace = data_dir.parent
    cache: dict = {"key": None, "ts": 0.0, "rows": None}

    def _roots() -> list[dict]:
        out = []
        for item in (cfg.get("rigview") or {}).get("roots") or []:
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

    def _scan_root(idx: int, base: Path) -> list[dict]:
        rigs: list[str] = []
        packs: dict[str, dict] = {}
        for dp, dns, fns in os.walk(base):
            dns[:] = [d for d in dns if d not in PRUNE_DIRS and not d.startswith(".")]
            rel_dir = Path(dp).relative_to(base).as_posix()
            if rel_dir == ".":
                rel_dir = ""
            for fn in fns:
                low = fn.lower()
                if low == "rig.json":
                    rigs.append(f"{rel_dir}/{fn}" if rel_dir else fn)
                elif low == "pack.json":
                    pp = Path(dp) / fn
                    data = _read_json(pp, MAX_PACK_BYTES)
                    if isinstance(data, dict):
                        key = _pack_rig_key(data)
                        if key:
                            packs[key] = data

        items: list[dict] = []
        for rel in rigs:
            raw = _read_json(base / rel, MAX_RIG_BYTES)
            if not isinstance(raw, dict):
                continue
            site_prefix, site_rel = _split_site_root(rel)
            pack = packs.get(site_rel) or packs.get(rel)
            parts = raw.get("parts")
            canvas_w = raw.get("canvasWidth")
            canvas_h = raw.get("canvasHeight")
            model_name = str(raw.get("modelName") or "")
            pack = pack if isinstance(pack, dict) else {}
            name, name_en = _pack_name(pack, model_name)

            rig_dir_rel = posixpath.dirname(rel)
            avatar_rel = ""
            for cand in ("avatar.png", "avatar.jpg", "avatar.webp"):
                if (base / rig_dir_rel / cand).is_file():
                    avatar_rel = f"{rig_dir_rel}/{cand}" if rig_dir_rel else cand
                    break
            if not avatar_rel:
                av = pack.get("avatar")
                cands = av.get("candidates") if isinstance(av, dict) else None
                if isinstance(cands, list):
                    for cand in cands:
                        if not isinstance(cand, str):
                            continue
                        cr = posixpath.normpath(posixpath.join(site_prefix + posixpath.dirname(site_rel), cand))
                        if (base / cr).is_file():
                            avatar_rel = cr
                            break

            order = pack.get("order")
            items.append({
                "root": idx,
                "rel": rel,
                "dir": rig_dir_rel,
                "sitePrefix": site_prefix,
                "siteRel": site_rel,
                "id": str(pack.get("id") or posixpath.basename(rig_dir_rel) or "rig"),
                "name": name,
                "nameEn": name_en,
                "modelName": model_name,
                "version": raw.get("version"),
                "parts": len(parts) if isinstance(parts, list) else 0,
                "canvas": [canvas_w if isinstance(canvas_w, (int, float)) else 0,
                           canvas_h if isinstance(canvas_h, (int, float)) else 0],
                "physics": _physics_chains(raw.get("physics")),
                "hasExpressions": bool(isinstance(raw.get("expressions"), list) and raw.get("expressions")),
                "order": order if isinstance(order, (int, float)) else None,
                "collection": str(pack.get("collection") or ""),
                "avatarRel": avatar_rel,
                "render": pack.get("render") if isinstance(pack.get("render"), dict) else None,
            })

        def sort_key(it: dict):
            o = it.get("order")
            return (0 if o is not None else 1, o if o is not None else 0, it["name"].lower(), it["rel"])

        items.sort(key=sort_key)
        return items

    def _catalog(refresh: bool = False) -> list[dict]:
        rs = _roots()
        key = tuple((r["path"], r["exists"]) for r in rs)
        now = time.time()
        if (not refresh and cache["key"] == key and cache["rows"] is not None
                and now - cache["ts"] < CATALOG_TTL):
            return cache["rows"]
        rows: list[dict] = []
        for idx, r in enumerate(rs):
            base = Path(r["path"])
            if not base.is_dir():
                continue
            try:
                rows.extend(_scan_root(idx, base))
            except OSError:
                continue
        cache["key"] = key
        cache["ts"] = now
        cache["rows"] = rows
        return rows

    @router.get("/roots")
    async def list_roots() -> dict:
        return {"roots": _roots()}

    @router.get("/catalog")
    async def catalog(refresh: int = 0) -> dict:
        rows = _catalog(bool(refresh))
        return {"total": len(rows), "items": rows}

    @router.get("/raw/{root}/{rel:path}")
    async def raw(root: int, rel: str) -> FileResponse:
        """rig.json、parts/*.png、avatar.png 都走这里。"""
        base, target = _resolve_in_root(root, rel)
        if not target.is_file():
            raise HTTPException(404, "文件不存在")
        return FileResponse(
            str(target),
            media_type=_media_type(target),
            headers={"Cache-Control": "no-store"},
        )

    return router
