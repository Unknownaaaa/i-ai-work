#!/usr/bin/env python3
"""公开仓自检：编译 backend/*.py + 试导入 app（不启动服务）。

用法（在仓库根目录）：
    python scripts/check.py
"""
from __future__ import annotations

import py_compile
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / "backend"


def main() -> int:
    # 1) 编译检查
    files = sorted(BACKEND.glob("*.py"))
    if not files:
        print("[check] 找不到 backend/*.py")
        return 1
    for p in files:
        try:
            py_compile.compile(str(p), doraise=True)
        except py_compile.PyCompileError as exc:
            print(f"[check] 编译失败：{p.name}\n{exc}")
            return 1
    print(f"[check] backend 编译通过（{len(files)} 个文件）")

    # 2) 试导入 app：确认 config 读取、router 装配、依赖都正常
    code = "import app; print('[check] app 导入通过，路由数', len(app.app.routes))"
    r = subprocess.run([sys.executable, "-c", code], cwd=str(BACKEND))
    if r.returncode != 0:
        print("[check] app 导入失败：先安装依赖 pip install -r backend/requirements.txt")
        return 1
    print("[check] OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())