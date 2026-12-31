# _iwork 工具台

简体中文 | [English](README.en.md)

本地优先的 AI 创作工具台：**一个 FastAPI 后端 + 每个工具一个独立静态页 + 一个总启动台**。围绕本机 ComfyUI，把「读图反推 → 文生图 → 改图（图生图 / 涂抹重绘 / 扩图 / 结构控制）→ 角色卡」串成一条创作链路；另有音频工坊、模型预览（GLB / FBX / VRM / PMX）与权重说明库。

> **个人学习 / 非商用项目**：许可见 [`LICENSE`](LICENSE)（仅个人非商用，禁止商用与再分发）；第三方组件声明见 [`NOTICE`](NOTICE)。
>
> 本仓库**不包含任何模型权重、不包含 ComfyUI**，也不包含个人数据、游戏项目与开发中工具的完整实现。

![工具台启动台预览（公开仓过滤后：无游戏分组，开发中工具只显示占位入口）](assets/launcher-preview.png)

## 功能一览

| 分组 | 工具 | 路由 | 说明 | 状态 |
| --- | --- | --- | --- | --- |
| 生成 | 文生图 | `/txt2img` | 提示词从标签库 / 描述库里挑（不手填），经 ComfyUI 出图；出图规格：常规单图 / 角色三视图 / 透明底；可 2× 超分放大；每张图一条任务记录 | 稳定 |
| 生成 | 图生图 | `/img2img` | 1–3 张参考图 + 一句指令（用 `image 1` / `image 2` 点名）；指令库 13 类 + 本地候选指令；结果左右对照，可「拿这张继续改」 | 稳定 |
| 生成 | 涂抹重绘 | `/inpaint` | 画布涂抹蒙版 + 一句「这块要画成什么」，只在蒙版内重画，其余像素不动；结果对照、可继续改 | 稳定 |
| 生成 | 扩图 | `/outpaint` | 往左 / 右 / 上 / 下把画布接出去（每边 0–512 px，可四边同时），写「接出来的是什么」；预览带斜纹占位 | 稳定 |
| 生成 | 结构控制 | `/control` | 传参考图，按轮廓 / 线稿 / 深度布局 / 人物姿态出新图；控制图随结果留档，可拿出图继续当参考图 | 稳定 |
| 理解与设定 | 读图反推提示词 | `/interrogate` | 图片 → 提示词：标签 / 描述两种模式，可批量；结果可同步进标签库 / 描述库 | 稳定 |
| 理解与设定 | 角色卡 | `/character` | 立绘自动反推并入库 → 正 / 侧 / 背三视图 → 读图补设定、自动配色 → 可编辑角色设定图，导出 PDF | 可用 |
| 音频 | 音频工坊 | `/audio` | 音效 / 短 BGM 两个模式，最长 120 秒；结果内嵌播放器与下载 | 稳定 |
| 资产与预览 | 模型预览 | `/glb` | GLB / FBX / VRM 查看器：目录浏览 + 面数 / 材质 / 贴图 / 骨骼 / 表情 / 尺寸；FBX 单位归一、外置贴图与同级 `Textures/` 按材质名自动配对贴图；VRM 走 three-vrm（MToon + 弹簧骨骼） | 稳定 |
| 资产与预览 | PMX 预览 | `/pmx` | MMD 模型原生渲染（toon 材质、球面贴图）；可挂 VMD 动作与物理 | 稳定 |
| 资产与预览 | Live2D 预览 | `/live2d` | Cubism 3/4（`.model3.json`）与 2.1（`.model.json`）查看器：目录浏览 + 平铺清单搜索；待机动作、动作 / 表情切换、物理、缩放拖拽（Cubism Core + PixiJS + pixi-live2d-display） | 稳定 |
| 资产与预览 | Rig 2.5D 预览 | `/rig` | 兼容 Misakago / LangCore Studio 的 `rig.json` 原生 2.5D 立绘查看器（banana-live2d-player 引擎）：扫描工程自动列出角色（读取 `pack.json` 的中文名与 render 配置）；表情、线框、暗 / 浅 / 棋盘背景、光标跟随、滚轮缩放、拖拽平移 | 稳定 |
| 资产与预览 | MDX 预览 | `/mdx` | MDX / MDL 模型查看器（mdx-m3-viewer 引擎）：按目录逐层浏览（不做全量索引），自动解析同目录 / 子目录里的 BLP / TGA / DDS 贴图与队伍色，缺图给占位；动作序列切换、播放 / 速度、队伍色 0–15、暗 / 浅背景、拖拽旋转、滚轮缩放 | 稳定 |
| 资产与预览 | 模型说明 | `/models` | 统一维护权重模型的下拉显示名、白话说明、推荐档；各页下拉与启动台数量都读它 | 稳定 |
| 建模与线稿 | 参数线稿 | `/linespec` | **开发中**：按参数程序化生成三视图线稿与关键断面（当前仅占位说明页） | 开发中 |
| 建模与线稿 | 底模系统 | `/base` | **开发中**：按体型参数程序化生成角色素体底模并三维预览（当前仅占位说明页） | 开发中 |
| 建模与线稿 | 武器工坊 | `/weapon` | **开发中**：按参数直接画剑类参数线稿并用同一几何源放样纯代码底模，单页联动调整（当前仅占位说明页） | 开发中 |

**工具完整链路**：`读图反推`（标签 / 描述入库）→ `文生图`（从库挑词出图）→ `图生图 / 涂抹重绘 / 扩图 / 结构控制`（改图）→ `角色卡`（立绘 → 三视图 → 设定图）。所有任务落 SQLite 的 `jobs` 表，卡片上显示任务编号，历史回读不另开列表。

状态含义：**稳定** = 日常在用；**可用** = 已跑通、仍在补全；**开发中** = 半成品，公开仓只放目标说明占位页。

## 目录结构

```
backend/                 FastAPI 后端（端口 8800）
  app.py                 服务装配：router 挂载、页面路由、健康检查、ComfyUI 自启动
  comfy.py               ComfyUI 客户端（upload / prompt / history + 空闲自动 free 看门狗）
  store.py               SQLite 存储层（标签 / 描述 / 同步日志 / 任务 / 指令库 / 模型说明 / 角色卡…）
  tools_*.py             各工具的后端模块（interrogate / txt2img / img2img / inpaint / outpaint /
                         control / character / audio / glb / pmx / live2d / rig / mdx / models / jobs）
  config.json            端口、ComfyUI 地址、模型清单与推荐、可浏览的模型目录
  config.local.json      本机私有覆盖（不进仓库，可选）
  local_pages.json       启动台本地扩展页面（不进仓库，可选）
  requirements.txt / run.cmd
web/                     纯静态前端（无构建）
  index.html  style.css  总启动台（按用途分块：链路 / 生成 / 理解与设定 / 音频 / 资产与预览 / 建模与线稿）
  interrogate/ txt2img/ img2img/ inpaint/ outpaint/ control/ character/ audio/ glb/ pmx/ live2d/ rig/ mdx/ models/
  base/placeholder.html  linespec/placeholder.html  weapon/placeholder.html   开发中工具的占位说明页
  vendor/                three.js 0.185 + three-vrm + MMD addons + ammo + live2d（PixiJS / pixi-live2d-display / Cubism Core）+ banana（banana-live2d-player；本地副本，不走 CDN）+ mdx-m3-viewer（mdx-m3-viewer 5.12.0 UMD 单文件；本地副本）
scripts/check.py         自检：编译后端 + 试导入 app
tools/open-launcher.ps1  启动器：拉起后端 + 探测 Chrome 以 app 模式打开
启动工具台.cmd           Windows 启动入口（转调 open-launcher.ps1）
LICENSE / NOTICE
```

## 搭建教程（从零到跑通）

目标：在一台没装过本项目的机器上把后端跑起来；想用生成类工具，再按第 2、3 步接上 ComfyUI 与模型。

### 1. Python 环境与依赖

环境要求：Python 3.10+（开发环境为 3.13，Windows）。后端是纯 Python，Windows 之外也能跑；`启动工具台.cmd` 与 `tools/open-launcher.ps1` 只面向 Windows。

```powershell
cd backend
python -m venv .venv
# Windows（PowerShell）
.venv\Scripts\pip install -r requirements.txt
# Linux / macOS（bash/zsh）
.venv/bin/pip install -r requirements.txt
```

### 2. 接 ComfyUI（想用生成类工具才需要）

- 本仓库**不包含 ComfyUI**。请按 ComfyUI 官方方式自行安装（含它自己的 Python 环境与自定义节点）。
- 启动后默认地址是 `http://127.0.0.1:8188`；地址不同就改 `backend/config.json` 的 `comfy.base_url`。
- 想让本台在发现 ComfyUI 没在线时自动拉起：把 `comfy.launcher.comfy_root` 填成你的 ComfyUI 目录（填好后后端会用它自己的 `.venv` 起 `main.py`，输出目录指到 `data/comfy-output`）。不想自启就把 `comfy.autostart` 设为 `false`。
- 不装 ComfyUI 也能用的页：总启动台、模型预览（`/glb`）、PMX 预览（`/pmx`）、Live2D 预览（`/live2d`）、Rig 2.5D 预览（`/rig`）、MDX 预览（`/mdx`）、模型说明（`/models`），以及三个开发中工具的占位页。

### 3. 模型与节点怎么备

按你要用的工具分别准备即可（也可以只备其中一两页）。`backend/config.json` 里各工具的 `models` 数组是作者本机接入过的权重文件名和参数（`loader` / `clip` / `clip_type` / `vae` / 默认步数等），**只作示例**：

| 工具 | config 位置 | 需要准备什么 |
| --- | --- | --- |
| 读图反推 `/interrogate` | `interrogate.model_order` | 视觉语言模型权重（示例为 Qwen3-VL 系 3 个），经 ComfyUI 的 CLIP 加载与文本生成节点运行 |
| 文生图 `/txt2img` | `txt2img.models`、`txt2img.upscalers` | 示例 11 个模型（Anima 系 / Qwen-Image 2.1 / Z-Image 系 / FLUX3 Klein / Krea2 / SDXL / SD1.5），各自带对应的 clip / vae；`4x-UltraSharp.pth` 只用于 2× 放大，可选 |
| 图生图 `/img2img` | `img2img.models`、`img2img.suggest.model` | 示例用 FLUX3 Klein 指令编辑模型；「出候选」复用 Qwen3-VL |
| 涂抹重绘 / 扩图 | `inpaint.models`、`outpaint.models` | SD1.5 或 SDXL checkpoint（示例 MeinaMix、Animagine XL） |
| 结构控制 `/control` | `control.models`、`control.modes` | Anima 系底模 + LLLite 补丁（`patch` 字段）+ 姿态 LoRA 与预处理节点（canny / lineart / depth / pose，见 `preprocess` 字段） |
| 音频工坊 `/audio` | `audio.models`、`audio.text_encoder` | 音频模型 + 文本编码器（示例 Stable Audio 3 Small 双权重 + t5gemma） |
| 角色卡 `/character` | 复用 `interrogate` + `txt2img` | 反推模型 + 三视图规格（`txt2img.presets` 里的 turnaround） |
| 模型预览 / PMX 预览 / Live2D 预览 / Rig 2.5D 预览 / MDX 预览 / 模型说明 | `glbview.roots`、`pmxview.roots`、`live2dview.roots`、`live2dview.catalog_csv`、`rigview.roots`、`mdxview.roots` | 不需要 ComfyUI；浏览目录由这几个白名单决定（相对路径按工作区根解析）；`catalog_csv` 可选，指一份模型清单 CSV 就能在「清单」页签平铺搜索；`rigview.roots` 指含 `rig.json` 的工程目录（会递归找 `rig.json`，跳过 `node_modules`/`.git`/`dist` 等）；`mdxview.roots` 指放 MDX / MDL 模型的目录（按目录一层层翻，不建全量索引） |

两个要点：

- **文件名要对得上**：权重按 ComfyUI 的目录约定放好（checkpoints / diffusion_models / clip / vae / loras / model_patches 等），文件名要么和 `config.json` 里写的一致，要么把 `config.json` 改成你本机的名字（`id` 字段就是权重文件名）。
- **节点缺什么装什么**：workflow 用到的节点都在 `backend/tools_*.py` 的 `build_*_workflow` 里；提交任务时 ComfyUI 会报缺哪个节点，按名字装对应自定义节点即可，本项目不打包任何节点。

### 4. 配置说明

| 字段 | 作用 | 说明 |
| --- | --- | --- |
| `server.port` | 后端端口（默认 8800） | 改了记得同步改 `run.cmd` / 启动器 |
| `db` | SQLite 路径 | 默认 `data/iwork.db`，首次启动自动建表 |
| `comfy.base_url` | ComfyUI 地址 | 默认 `http://127.0.0.1:8188` |
| `comfy.autostart` / `comfy.launcher.comfy_root` | 不在线时是否尝试自启 | `comfy_root` 填你的 ComfyUI 目录；没装就保持 `""` |
| `comfy.idle_free` | 空闲 30 秒自动卸载模型、释放显存 | 不需要就 `enabled: false` |
| `glbview.roots` / `pmxview.roots` / `live2dview.roots` / `rigview.roots` / `mdxview.roots` | 模型预览 / PMX 预览 / Live2D 预览 / Rig 2.5D 预览 / MDX 预览的可浏览目录白名单 | 请求越界会被拒绝；加目录就在这里加一行；`live2dview.catalog_csv` 是可选清单 CSV（列：repo,model,format,entry_path,note） |
| `interrogate` / `txt2img` / `img2img` / `inpaint` / `outpaint` / `control` / `audio` | 各工具的模型清单、默认模型、参数范围、界面白话说明 | 按自己机器改 |

**本机私有覆盖**：把想覆盖的字段写进 `backend/config.local.json`（已在 `.gitignore`，不会提交），后端启动时会递归合并到 `config.json` 上；`config.json` 本身可以跟着仓库更新。例如：

```json
{
  "comfy": { "launcher": { "comfy_root": "D:\\ComfyUI" } },
  "glbview": { "roots": [ { "name": "我的模型", "path": "D:\\models" } ] }
}
```

**本地扩展页面（可选）**：`backend/local_pages.json`（同样被 `.gitignore` 忽略）可以给启动台追加只在本机出现的分组和卡片，不会出现在公开仓库里。格式为 `{"groups": [{"id", "title", "note", "pages": [{"slug", "icon", "title", "badge", "desc"}]}]}`；`slug` 对应 `web/<slug>/index.html`，页面文件不存在或没有这个文件时，启动台不会显示该分组，直接访问该路径返回 404。

### 5. 启动、自检、验收

```powershell
# 自检（可选）：编译 backend/*.py 并试导入 app，不启动服务
python scripts/check.py

# 启动后端
cd backend
run.cmd
#   或：.venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 8800
# Linux / macOS：.venv/bin/python -m uvicorn app:app --host 127.0.0.1 --port 8800
```

打开 `http://127.0.0.1:8800/` 验收：

1. 右上角 pill 显示「ComfyUI 在线」或「ComfyUI 未连接」；底部一行显示 ComfyUI 地址、可用显存、标签库 / 描述库 / 任务累计量。
2. 没有 ComfyUI：打开 `/glb`、`/pmx`、`/live2d`、`/rig` 或 `/mdx` 看模型预览（先在 `glbview.roots` / `pmxview.roots` / `live2dview.roots` / `rigview.roots` / `mdxview.roots` 里放进模型目录），或打开 `/models`。
3. 有 ComfyUI：打开 `/txt2img`，在下拉里选一个「你已装好」的模型出图；成功后卡片会带任务号 `J...`，`/api/jobs` 有记录。
4. 首次接入新模型后，到 `/models` 点一次「同步 config」，把缺的模型说明补进库。

### 6. 可选：Windows 启动器

双击根目录 `启动工具台.cmd`：会先检查后端是否在跑（没跑就用 `backend\.venv` 拉起），再用 Chrome 的 app 模式（独立窗口，profile 在 `.chromeapp/`）打开 `http://127.0.0.1:8800/`；找不到 Chrome 时退回默认浏览器。想开机常驻，可以自己建一个计划任务运行 `backend\run.cmd`（不要用会话内临时拉起的进程）。

## 工具是怎么搭起来的（架构速览 / 新增一个工具）

一个工具页 = 一个静态页 + 一个后端 router + 一条任务记录：

1. **前端页** `web/<tool>/index.html` + `app.js`：纯静态，`fetch('/api/<tool>/...')`；共用 `web/style.css`。
2. **后端 router** `backend/tools_<tool>.py`：写 `build_<tool>_router(cfg, client, data_dir, store)` 返回 `APIRouter(prefix="/api/<tool>")`；内部做参数校验 → 构造 ComfyUI workflow（节点图 JSON）→ `client.upload / prompt / history` 等结果 → 输出落 `data/comfy-output`。
3. **任务记录**：提交时 `store.create_job(tool="<tool>", ...)`、结束时 `store.finish_job(...)`；编号 `J20261228-0003` 由 `store.py` 统一生成，卡片上显示。
4. **装配**：`backend/app.py` 里 `app.include_router(build_<tool>_router(...))`，加一条页面路由（和 `no_cache_static` 里的路径）；`web/index.html` 在对应 `<section class="group">` 里加一张卡片。
5. **自检**：`python scripts/check.py` 通过后再开页面验收。

数据一律落 `data/iwork.db` 的 SQLite 表（可累积数据入库、不生成 json 文件）；新增表在 `store.py` 的建表语句里加。

## 数据与隐私

- 运行数据全部落在本机 `data/iwork.db`（SQLite，首次启动自动建表）：标签库 / 描述库 / 同步日志 / 任务记录 / 指令库 / 模型说明 / 角色卡等。
- 没有遥测、不访问外网：页面只请求 `127.0.0.1` 上的本服务与 ComfyUI。
- ComfyUI 的输出图片默认写到 `data/comfy-output`。
- 启动器的 Chrome 用户目录在 `.chromeapp/`（本地目录，不进仓库）。

## 许可

- 项目代码：[`LICENSE`](LICENSE)（**个人非商用许可**：可查看、克隆用于个人学习研究，禁止任何商业用途、禁止再分发与转售；保留署名与声明）。
- 第三方组件（three.js / three-vrm / MMD addons / ammo.js / mmd-parser / fflate / PixiJS / pixi-live2d-display / Live2D Cubism Core / banana-live2d-player / mdx-m3-viewer 等）：见 [`NOTICE`](NOTICE)，按各自原许可分发。
- 本项目与任何模型厂商、平台无关联。