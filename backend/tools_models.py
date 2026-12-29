"""模型描述库 —— 参数说明 + 推荐档标记。

config.json 里的 models 还负责链路参数（loader / clip / vae / sizes / limits），
这里只管「给人看的那部分」：显示名、白话说明、推荐档（快 / 细节）。

规则：数据库里有的记录覆盖 config；没记录就用 config 原值。
种子只在表里没有该 (tool, model_id) 时插入，不覆盖用户改过的内容。
"""
from __future__ import annotations

from fastapi import APIRouter, HTTPException

from store import Store

TOOLS = ("interrogate", "txt2img", "img2img", "inpaint", "outpaint", "control", "audio")


def model_note_seeds(cfg: dict) -> list[dict]:
    """从 config 里归纳出种子：txt2img / img2img 直接读 models，反推按 recommended 映射档位。"""
    seeds: list[dict] = []

    for tool in ("txt2img", "img2img", "inpaint", "outpaint", "control", "audio"):
        for i, m in enumerate(cfg.get(tool, {}).get("models") or []):
            seeds.append({
                "model_id": m["id"], "tool": tool,
                "label": m.get("label") or "", "note": m.get("note") or "",
                "tier": m.get("tier") or "",
                "recommend": int(m.get("recommend") or 0),
                "sort": i,
            })

    icfg = cfg.get("interrogate") or {}
    rec = icfg.get("recommended") or {}
    labels = icfg.get("model_labels") or {}
    order = icfg.get("model_order") or list(labels)
    # 反推是按输出模式推荐（tag 走 4B、describe 走 8B），正好对应「快 / 细节」两档
    tier_of: dict[str, str] = {}
    if rec.get("tag"):
        tier_of.setdefault(rec["tag"], "speed")
    if rec.get("describe"):
        tier_of.setdefault(rec["describe"], "quality")
    for i, mid in enumerate(order):
        seeds.append({
            "model_id": mid, "tool": "interrogate",
            "label": labels.get(mid) or mid, "note": "",
            "tier": tier_of.get(mid, ""),
            "recommend": 1 if mid in tier_of else 0,
            "sort": i,
        })
    return seeds


def build_models_router(store: Store, cfg: dict) -> APIRouter:
    router = APIRouter(prefix="/api/models")

    @router.get("")
    async def list_models(tool: str = "") -> dict:
        if tool and tool not in TOOLS:
            raise HTTPException(400, f"未知工具：{tool}")
        return store.list_model_notes(tool or None)

    @router.post("/sync")
    async def sync_from_config() -> dict:
        """把 config 里有、库里还没有的模型补进来（加新权重后点一下）。"""
        added = store.seed_model_notes(model_note_seeds(cfg))
        return {"added": added, **(store.list_model_notes())}

    @router.post("")
    async def save_model_note(payload: dict) -> dict:
        try:
            item = store.upsert_model_note(payload)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        except Exception as exc:
            raise HTTPException(400, f"存不进去：{exc}") from exc
        if not item:
            raise HTTPException(404, "没存上")
        return {"item": item}

    @router.delete("/{model_id}")
    async def remove_model_note(model_id: str, tool: str = "") -> dict:
        if not store.delete_model_note(model_id, tool):
            raise HTTPException(404, "没有这条记录")
        return {"ok": True, "deleted": model_id, "tool": tool}

    return router