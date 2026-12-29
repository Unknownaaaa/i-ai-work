"""任务记录 —— 所有工具共用的任务表查询。

每个提交给 ComfyUI 的任务都在 jobs 表里留一条，code 是给人看的编号
（J20261228-0003），id 是接口用的自增主键。工具页通过这里按编号回查。
"""
from __future__ import annotations

from fastapi import APIRouter, HTTPException

from store import Store


def build_jobs_router(store: Store) -> APIRouter:
    router = APIRouter(prefix="/api/jobs")

    @router.get("")
    async def list_jobs(tool: str = "", state: str = "", limit: int = 50, offset: int = 0) -> dict:
        """任务列表，新→旧。tool 空 = 所有工具。"""
        return store.list_jobs(
            tool=tool or None,
            state=state or None,
            limit=limit,
            offset=offset,
        )

    @router.get("/{job_id}")
    async def job_detail(job_id: int) -> dict:
        job = store.get_job(job_id)
        if not job:
            raise HTTPException(404, f"没有编号为 {job_id} 的任务")
        return job

    return router