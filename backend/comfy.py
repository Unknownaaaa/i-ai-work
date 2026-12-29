"""ComfyUI HTTP 客户端。

只做最薄的一层：把 ComfyUI 的 upload / prompt / history 包成 async 方法，
不掺业务逻辑，后续任何工具都能复用。
"""
from __future__ import annotations

import asyncio
import time
import uuid

import httpx


class ComfyError(RuntimeError):
    """ComfyUI 返回错误、连不上或者超时。"""


class ComfyClient:
    def __init__(self, base_url: str, timeout_seconds: int = 900,
                 idle_free: dict | None = None) -> None:
        self.base_url = base_url.rstrip("/")
        self.timeout_seconds = timeout_seconds
        self._client = httpx.AsyncClient(base_url=self.base_url, timeout=60.0)

        # 空闲自动 free：一段时间没有新任务就把模型卸掉，把显存还给系统。
        # 8G 卡上模型常驻会把桌面合成器、浏览器挤到没地方，出图反而不稳。
        cfg = idle_free or {}
        self.idle_cfg = {
            "enabled": bool(cfg.get("enabled", True)),
            "after_seconds": float(cfg.get("after_seconds", 30)),
            "check_seconds": float(cfg.get("check_seconds", 5)),
            "unload_models": bool(cfg.get("unload_models", True)),
            "free_memory": bool(cfg.get("free_memory", True)),
        }
        self._busy = 0                 # 本服务正在跑的任务数，>0 时绝不 free
        self._freed = False            # 当前是否「空闲且已释放」
        self._last_active = time.monotonic()
        self._free_lock = asyncio.Lock()
        self.idle_stats = {"frees": 0, "last_free_at": "", "last_error": ""}

    async def close(self) -> None:
        await self._client.aclose()

    # ---------- 只读探测 ----------

    def _as_comfy_error(self, exc: Exception) -> ComfyError:
        """把 httpx 的异常翻译成 ComfyError。

        各工具只捕获 ComfyError 并回 502，所以连接被拒、超时这类网络错误
        必须在客户端内部就转掉，否则会漏成 500 纯文本。
        """
        if isinstance(exc, httpx.HTTPStatusError):
            return ComfyError(
                f"{exc.request.url.path} 返回 {exc.response.status_code}: "
                f"{exc.response.text[:300]}")
        return ComfyError(f"连不上 ComfyUI（{self.base_url}）：{type(exc).__name__}: {exc}")

    async def _call(self, method: str, path: str, **kwargs) -> httpx.Response:
        """发一次请求，网络层错误与非 2xx 全部转成 ComfyError。"""
        try:
            r = await self._client.request(method, path, **kwargs)
            r.raise_for_status()
            return r
        except httpx.HTTPError as exc:
            raise self._as_comfy_error(exc) from exc

    async def system_stats(self) -> dict:
        r = await self._call("GET", "/system_stats")
        return r.json()

    async def object_info(self) -> dict:
        r = await self._call("GET", "/object_info")
        return r.json()

    async def text_encoder_files(self) -> list[str]:
        """ComfyUI 当前能加载的 text_encoders 文件列表。"""
        info = await self.object_info()
        clip_loader = info.get("CLIPLoader", {})
        names = clip_loader.get("input", {}).get("required", {}).get("clip_name", [[]])
        return list(names[0]) if names else []

    # ---------- 上传 / 执行 ----------

    async def upload_image(self, content: bytes, filename: str) -> str:
        """上传图片到 ComfyUI input 目录，返回实际可用的文件名。"""
        files = {"image": (filename, content, "application/octet-stream")}
        data = {"overwrite": "true", "type": "input"}
        r = await self._call("POST", "/upload/image", files=files, data=data)
        body = r.json()
        sub = body.get("subfolder") or ""
        name = body.get("name") or filename
        return f"{sub}/{name}" if sub else name

    async def free(self, unload_models: bool = True, free_memory: bool = True) -> None:
        """让 ComfyUI 卸载已加载的模型、清掉显存缓存（做超分这种重活前先腾地方）。"""
        await self._call(
            "POST", "/free",
            json={"unload_models": unload_models, "free_memory": free_memory})

    async def queue_state(self) -> dict:
        """ComfyUI 队列里还有没有东西在跑（含别人从 Comfy 原生界面提交的）。"""
        r = await self._call("GET", "/queue")
        body = r.json()
        return {
            "running": len(body.get("queue_running") or []),
            "pending": len(body.get("queue_pending") or []),
        }

    async def vram_free_ratio(self) -> float | None:
        """显存空闲比例，拿不到就返回 None。"""
        try:
            stats = await self.system_stats()
        except Exception:
            return None
        dev = (stats.get("devices") or [{}])[0]
        total = dev.get("vram_total") or 0
        free = dev.get("vram_free") or 0
        return (free / total) if total else None

    # ---------- 空闲自动 free ----------

    def idle_state(self) -> dict:
        """给 /api/health 用的快照。"""
        return {
            "enabled": self.idle_cfg["enabled"],
            "after_seconds": self.idle_cfg["after_seconds"],
            "busy": self._busy,
            "freed": self._freed,
            "idle_seconds": round(time.monotonic() - self._last_active, 1),
            **self.idle_stats,
        }

    async def free_if_idle(self) -> bool:
        """空闲够久就 free 一次；返回这次是否真卸了。"""
        cfg = self.idle_cfg
        if not cfg["enabled"] or self._busy > 0 or self._freed:
            return False
        if time.monotonic() - self._last_active < cfg["after_seconds"]:
            return False

        async with self._free_lock:
            # 拿到锁之后再判一次：等锁期间可能刚提交了新任务
            if self._busy > 0 or self._freed:
                return False
            if time.monotonic() - self._last_active < cfg["after_seconds"]:
                return False

            # ComfyUI 队列非空说明还有活（可能是用户自己在 Comfy 界面跑的），别动
            try:
                q = await self.queue_state()
            except Exception as exc:
                self._last_active = time.monotonic()
                self.idle_stats["last_error"] = f"queue 查不到：{type(exc).__name__}"
                return False
            if q["running"] or q["pending"]:
                self._last_active = time.monotonic()
                return False

            # 显存本来就空着（模型早卸了）就不用再请求一次
            ratio = await self.vram_free_ratio()
            if ratio is not None and ratio > 0.9:
                self._freed = True
                return False

            try:
                await self.free(cfg["unload_models"], cfg["free_memory"])
            except Exception as exc:
                self._last_active = time.monotonic()
                self.idle_stats["last_error"] = f"{type(exc).__name__}: {exc}"[:200]
                return False

            self._freed = True
            self.idle_stats["frees"] += 1
            self.idle_stats["last_free_at"] = time.strftime("%Y-%m-%d %H:%M:%S")
            self.idle_stats["last_error"] = ""
            return True

    async def watch_idle(self) -> None:
        """后台循环：每 check_seconds 看一次，空闲够久就 free。"""
        if not self.idle_cfg["enabled"]:
            return
        while True:
            await asyncio.sleep(self.idle_cfg["check_seconds"])
            try:
                if await self.free_if_idle():
                    # 这一行故意用 ASCII：日志文件里 uvicorn 与 print 的编码不一致，
                    # 中文混进去会让整份日志没法按单一编码读
                    print(f"[iwork] comfy idle {self.idle_cfg['after_seconds']:.0f}s"
                          f" -> freed models #{self.idle_stats['frees']}", flush=True)
            except asyncio.CancelledError:
                raise
            except Exception as exc:      # 后台任务不能因为一次异常就死掉
                self.idle_stats["last_error"] = f"{type(exc).__name__}: {exc}"[:200]

    async def run_workflow(self, workflow: dict, timeout_seconds: int | None = None) -> tuple[str, dict]:
        """提交 workflow 并等待执行完成，返回 (prompt_id, history 里的 outputs)。"""
        timeout = timeout_seconds or self.timeout_seconds
        payload = {"prompt": workflow, "client_id": f"iwork-{uuid.uuid4().hex[:8]}"}
        # 打点：任务期间 _busy>0，空闲 free 不会插进来。
        # 拿一次 free 锁，避免「正在 /free 卸载」和「刚开始加载模型」撞在一起
        async with self._free_lock:
            self._busy += 1
            self._freed = False
            self._last_active = time.monotonic()
        try:
            try:
                r = await self._client.post("/prompt", json=payload)
                if r.status_code != 200:
                    # ComfyUI 的校验错误都在 body 里，原样抛出来方便排错
                    raise ComfyError(f"prompt rejected {r.status_code}: {r.text[:2000]}")
            except httpx.HTTPError as exc:
                raise self._as_comfy_error(exc) from exc
            prompt_id = r.json()["prompt_id"]

            started = time.time()
            misses = 0            # 连续查不到 history 的次数，判定为 ComfyUI 掉了
            while True:
                await asyncio.sleep(0.5)
                try:
                    h = await self._client.get(f"/history/{prompt_id}")
                except httpx.HTTPError:
                    h = None
                if h is not None and h.status_code == 200:
                    misses = 0
                    entry = h.json().get(prompt_id)
                    if entry:
                        status = entry.get("status") or {}
                        if status.get("status_str") == "error":
                            raise ComfyError(f"execution error: {status.get('messages')}")
                        return prompt_id, (entry.get("outputs") or {})
                else:
                    misses += 1
                    if misses >= 5:
                        raise ComfyError(
                            f"连不上 ComfyUI（{self.base_url}），任务状态查不到"
                            f"（prompt_id={prompt_id}）")
                if time.time() - started > timeout:
                    raise ComfyError(f"timeout after {timeout}s (prompt_id={prompt_id})")
        finally:
            self._busy -= 1
            self._last_active = time.monotonic()