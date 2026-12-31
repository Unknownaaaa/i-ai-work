# _iwork Toolbench

[简体中文](README.md) | English

A local-first AI creation workbench: **one FastAPI backend + one standalone static page per tool + one launcher page**. Around a local ComfyUI instance it strings together a creation pipeline of "image → prompt (interrogate) → text-to-image → editing (image-to-image / inpaint / outpaint / structural control) → character sheet", plus an audio workshop, model viewers (GLB / FBX / PMX) and a model-notes library.

> **Personal learning / non-commercial project.** Code license: see [`LICENSE`](LICENSE) (personal non-commercial only; commercial use and redistribution are not permitted). Third-party components: see [`NOTICE`](NOTICE).
>
> This repository contains **no model weights and no ComfyUI**. It also does not include personal data, game projects, or the full implementation of tools that are still under development.

![Launcher preview (filtered public repo: no games group, WIP tools show placeholder entries)](assets/launcher-preview.png)

## Features

| Group | Tool | Route | Description | Status |
| --- | --- | --- | --- | --- |
| Generate | Text to image | `/txt2img` | Pick prompt terms from the tag / description library (no free-hand prompt), then generate through ComfyUI; presets: single image / character turnaround / transparent background; optional 2× upscale; every image gets a job record | Stable |
| Generate | Image to image | `/img2img` | 1–3 reference images + one instruction (refer to them as `image 1` / `image 2`); instruction library of 13 categories + local candidate suggestions; side-by-side compare, "continue editing this image" | Stable |
| Generate | Inpaint | `/inpaint` | Paint a mask on the canvas + one sentence "what should this area become"; only the masked area is redrawn, other pixels stay untouched | Stable |
| Generate | Outpaint | `/outpaint` | Extend the canvas left / right / up / down (0–512 px per side, all four sides allowed), describe what should continue the scene; striped preview placeholder | Stable |
| Generate | Structural control | `/control` | Give a reference image and generate by outline / lineart / depth layout / pose; the control map is saved with the result and can be reused as a reference | Stable |
| Understand & design | Image → prompt | `/interrogate` | Turn images into prompts: tag mode / description mode, batch capable; results can be synced into the tag / description library | Stable |
| Understand & design | Character sheet | `/character` | Illustration → auto interrogate & sync → front / side / back turnaround → fill in settings + auto color scheme → editable character design sheet, export PDF | Usable |
| Audio | Audio workshop | `/audio` | Sound effect / short BGM modes, up to 120 seconds; inline player and download | Stable |
| Assets & preview | Model viewer | `/glb` | GLB / FBX / VRM viewer: directory browsing + polygon / material / texture / bone / expression / size info; FBX unit normalization, external textures and auto-matching diffuse textures from a sibling `Textures/` folder by material name; VRM via three-vrm (MToon + spring bones) | Stable |
| Assets & preview | PMX viewer | `/pmx` | Native MMD rendering (toon material, sphere map); VMD motion and physics support | Stable |
| Assets & preview | Live2D viewer | `/live2d` | Cubism 3/4 (`.model3.json`) and 2.1 (`.model.json`) viewer: directory browsing + flat catalog search; idle motion, motion / expression switching, physics, zoom & pan (Cubism Core + PixiJS + pixi-live2d-display) | Stable |
| Assets & preview | Rig 2.5D viewer | `/rig` | Native 2.5D rig viewer compatible with Misakago / LangCore Studio `rig.json` projects (banana-live2d-player engine): scans projects into a character list and reads the sibling `pack.json` for the localized name and render config; expressions, mesh wireframe, dark / light / checker background, cursor follow, wheel zoom, drag pan | Stable |
| Assets & preview | MDX viewer | `/mdx` | MDX / MDL model viewer (mdx-m3-viewer engine): browse directory by directory (no full index), auto-resolves BLP / TGA / DDS textures in the same folder or subfolders plus team colors, placeholder for missing ones; animation sequences, play / speed, team color 0–15, dark / light background, drag rotate, wheel zoom | Stable |
| Assets & preview | Model notes | `/models` | Maintain display name, plain-language description and recommendation tier of weight models in one place; dropdowns and launcher counts read from it | Stable |
| Modeling & lineart | Parametric lineart | `/linespec` | **Under development**: parametric front/side/back lineart and key cross-sections (only a placeholder page for now) | WIP |
| Modeling & lineart | Base body system | `/base` | **Under development**: parametric procedural base body generation and 3D preview (only a placeholder page for now) | WIP |
| Modeling & lineart | Weapon workshop | `/weapon` | **Under development**: parametric sword lineart and code-only 3D base mesh sharing one geometry source, single-page linkage (only a placeholder page for now) | WIP |

**The full pipeline**: `Interrogate` (tags / descriptions into DB) → `Text to image` (pick terms from the library) → `Img2img / Inpaint / Outpaint / Control` (editing) → `Character sheet` (illustration → turnaround → design sheet). Every task goes into the SQLite `jobs` table; cards show the job number, history is read back on the same result list (no separate list window).

Status meaning: **Stable** = used daily; **Usable** = works end-to-end, still being completed; **WIP** = unfinished, the public repo ships only a placeholder page describing the goal.

## Repository layout

```
backend/                 FastAPI backend (port 8800)
  app.py                 wiring: routers, page routes, health check, ComfyUI autostart
  comfy.py               ComfyUI client (upload / prompt / history + idle auto-free watchdog)
  store.py               SQLite storage (tags / descriptions / sync log / jobs / instruction library / model notes / character cards…)
  tools_*.py             per-tool backend modules (interrogate / txt2img / img2img / inpaint / outpaint /
                         control / character / audio / glb / pmx / live2d / rig / mdx / models / jobs)
  config.json            port, ComfyUI address, model registry & recommendations, browsable model dirs
  config.local.json      local private override (gitignored, optional)
  local_pages.json       optional launcher extra pages (gitignored)
  requirements.txt / run.cmd
web/                     plain static frontend (no build step)
  index.html  style.css  launcher page (grouped: pipeline / generate / understand & design / audio / assets & preview / modeling & lineart)
  interrogate/ txt2img/ img2img/ inpaint/ outpaint/ control/ character/ audio/ glb/ pmx/ live2d/ rig/ mdx/ models/
  base/placeholder.html  linespec/placeholder.html  weapon/placeholder.html   placeholder pages for WIP tools
  vendor/                three.js 0.185 + three-vrm + MMD addons + ammo + live2d (PixiJS / pixi-live2d-display / Cubism Core) + banana (banana-live2d-player; local copies, no CDN) + mdx-m3-viewer (mdx-m3-viewer 5.12.0 UMD single file; local copy)
scripts/check.py         self-check: compile backend + try importing app
tools/open-launcher.ps1  launcher: starts the backend + opens Chrome in app mode
启动工具台.cmd            Windows launcher entry (calls open-launcher.ps1)
LICENSE / NOTICE
```

## Setup guide (from zero to running)

Goal: get the backend running on a machine that has never seen this project; if you want the generation tools, hook up ComfyUI and models in steps 2–3.

### 1. Python environment and dependencies

Requirements: Python 3.10+ (developed on 3.13, Windows). The backend is pure Python and also runs on other systems; `启动工具台.cmd` and `tools/open-launcher.ps1` are Windows-only.

```powershell
cd backend
python -m venv .venv
# Windows (PowerShell)
.venv\Scripts\pip install -r requirements.txt
# Linux / macOS (bash/zsh)
.venv/bin/pip install -r requirements.txt
```

### 2. Hook up ComfyUI (only needed for generation tools)

- This repository **does not include ComfyUI**. Install it the official way (with its own Python environment and custom nodes).
- Its default address is `http://127.0.0.1:8188`; if yours differs, change `comfy.base_url` in `backend/config.json`.
- If you want this backend to auto-start ComfyUI when it is offline: set `comfy.launcher.comfy_root` to your ComfyUI directory (the backend will start `main.py` with ComfyUI's own `.venv`, writing output to `data/comfy-output`). Set `comfy.autostart` to `false` to disable that.
- Pages that work without ComfyUI: launcher, Model viewer (`/glb`), PMX viewer (`/pmx`), Live2D viewer (`/live2d`), Rig 2.5D viewer (`/rig`), MDX viewer (`/mdx`), Model notes (`/models`), and the three WIP placeholder pages.

### 3. Preparing models and nodes

Prepare only what your tools need (you can also set up just one or two pages). The `models` arrays in `backend/config.json` are the weight file names and parameters the author happened to wire up on their machine (`loader` / `clip` / `clip_type` / `vae` / default steps …) — they are **examples only**:

| Tool | Config location | What you need |
| --- | --- | --- |
| Interrogate `/interrogate` | `interrogate.model_order` | A vision-language model (the example lists 3 Qwen3-VL weights), run through ComfyUI CLIP loader + text generation nodes |
| Text to image `/txt2img` | `txt2img.models`, `txt2img.upscalers` | 11 example models (Anima family / Qwen-Image 2.1 / Z-Image family / FLUX3 Klein / Krea2 / SDXL / SD1.5) each with its clip / vae; `4x-UltraSharp.pth` is only for 2× upscale and is optional |
| Image to image `/img2img` | `img2img.models`, `img2img.suggest.model` | Example uses the FLUX3 Klein instruction-edit model; "suggest instructions" reuses Qwen3-VL |
| Inpaint / Outpaint | `inpaint.models`, `outpaint.models` | An SD1.5 or SDXL checkpoint (examples: MeinaMix, Animagine XL) |
| Control `/control` | `control.models`, `control.modes` | Anima-family base models + LLLite patches (`patch` field) + pose LoRA and preprocessing nodes (canny / lineart / depth / pose, see `preprocess`) |
| Audio `/audio` | `audio.models`, `audio.text_encoder` | Audio model + text encoder (examples: Stable Audio 3 Small dual weights + t5gemma) |
| Character sheet `/character` | reuses `interrogate` + `txt2img` | Interrogate model + turnaround spec (`turnaround` preset in `txt2img.presets`) |
| Model viewer / PMX viewer / Live2D viewer / Rig 2.5D viewer / MDX viewer / Model notes | `glbview.roots`, `pmxview.roots`, `live2dview.roots`, `live2dview.catalog_csv`, `rigview.roots`, `mdxview.roots` | No ComfyUI needed; browsable directories are whitelisted here (relative paths resolve against the workspace root); optional `catalog_csv` points to a model list CSV for the searchable Catalog tab; `rigview.roots` points to project dirs containing `rig.json` (searched recursively, skipping `node_modules`/`.git`/`dist` etc.); `mdxview.roots` points to folders holding MDX / MDL models (browsed one directory at a time, no full index) |

Two important points:

- **File names must match**: place weights per ComfyUI's directory conventions (checkpoints / diffusion_models / clip / vae / loras / model_patches …), and either keep the file names identical to `config.json` or edit `config.json` to your local names (the `id` field is the weight file name).
- **Install whatever node is missing**: all nodes used by a workflow live in `build_*_workflow` inside `backend/tools_*.py`; when you submit a job ComfyUI reports the missing node by name — install the matching custom node. This repo ships no custom nodes.

### 4. Configuration

| Field | Purpose | Notes |
| --- | --- | --- |
| `server.port` | Backend port (default 8800) | Also update `run.cmd` / launcher if changed |
| `db` | SQLite path | Default `data/iwork.db`, tables created on first start |
| `comfy.base_url` | ComfyUI address | Default `http://127.0.0.1:8188` |
| `comfy.autostart` / `comfy.launcher.comfy_root` | Whether to try auto-starting ComfyUI when offline | Set `comfy_root` to your ComfyUI dir; leave `""` if not installed |
| `comfy.idle_free` | Auto-unload models and free VRAM after 30 s idle | Set `enabled: false` to disable |
| `glbview.roots` / `pmxview.roots` / `live2dview.roots` / `rigview.roots` / `mdxview.roots` | Whitelisted directories for the model viewers | Out-of-root requests are rejected; add a line to add a directory; `live2dview.catalog_csv` is an optional catalog CSV (columns: repo,model,format,entry_path,note) |
| `interrogate` / `txt2img` / `img2img` / `inpaint` / `outpaint` / `control` / `audio` | Per-tool model registry, default model, parameter ranges, UI plain-language notes | Edit for your machine |

**Local private override**: put fields you want to override into `backend/config.local.json` (gitignored, never committed); the backend recursively merges it over `config.json` at startup, so `config.json` itself can keep following the repository. For example:

```json
{
  "comfy": { "launcher": { "comfy_root": "D:\\ComfyUI" } },
  "glbview": { "roots": [ { "name": "my models", "path": "D:\\models" } ] }
}
```

**Optional local extra pages**: `backend/local_pages.json` (also gitignored) lets you add extra groups and cards to the launcher that only exist on your machine and never show up in the public repository. Format: `{"groups": [{"id", "title", "note", "pages": [{"slug", "icon", "title", "badge", "desc"}]}]}`; `slug` maps to `web/<slug>/index.html`. When that page file (or the whole file) is missing, the launcher hides the group and visiting the path returns 404.

### 5. Start, self-check, verify

```powershell
# Self-check (optional): compile backend/*.py and try importing app, no server started
python scripts/check.py

# Start the backend
cd backend
run.cmd
#   or: .venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 8800
# Linux / macOS: .venv/bin/python -m uvicorn app:app --host 127.0.0.1 --port 8800
```

Open `http://127.0.0.1:8800/` and verify:

1. Top-right pill shows "ComfyUI 在线" (online) or "ComfyUI 未连接" (offline); the footer shows ComfyUI address, free VRAM, and accumulated counts of tags / descriptions / jobs.
2. Without ComfyUI: open `/glb`, `/pmx`, `/live2d`, `/rig` or `/mdx` to preview models (put a model directory into `glbview.roots` / `pmxview.roots` / `live2dview.roots` / `rigview.roots` / `mdxview.roots` first), or open `/models`.
3. With ComfyUI: open `/txt2img`, pick a model **you actually have installed** and generate; a successful card carries a job number `J...` and appears in `/api/jobs`.
4. After adding new models, click "同步 config" once on `/models` to seed the missing model notes into the database.

### 6. Optional: Windows launcher

Double-click `启动工具台.cmd` in the repo root: it checks whether the backend is up (starts it with `backend\.venv` if not), then opens `http://127.0.0.1:8800/` in Chrome app mode (separate window, profile in `.chromeapp/`); falls back to the default browser when Chrome is missing. For "always on at login", create your own scheduled task that runs `backend\run.cmd` (avoid processes spawned inside a temporary agent session).

## How a tool is put together (architecture / adding a new tool)

A tool page = one static page + one backend router + job records:

1. **Frontend page** `web/<tool>/index.html` + `app.js`: plain static, calls `fetch('/api/<tool>/...')`; shares `web/style.css`.
2. **Backend router** `backend/tools_<tool>.py`: write `build_<tool>_router(cfg, client, data_dir, store)` returning an `APIRouter(prefix="/api/<tool>")`; it validates input → builds the ComfyUI workflow (node-graph JSON) → `client.upload / prompt / history` waits for the result → outputs land in `data/comfy-output`.
3. **Job records**: `store.create_job(tool="<tool>", ...)` on submit and `store.finish_job(...)` on completion; the job id `J20261228-0003` is generated by `store.py` and shown on the card.
4. **Wiring**: in `backend/app.py` call `app.include_router(build_<tool>_router(...))`, add a page route (and a path in `no_cache_static`); add a card inside the proper `<section class="group">` in `web/index.html`.
5. **Check**: run `python scripts/check.py`, then verify in the browser.

All cumulative data goes into SQLite tables in `data/iwork.db` (never JSON files); add new tables in the `CREATE TABLE` block of `store.py`.

## Data & privacy

- All runtime data lives locally in `data/iwork.db` (SQLite, tables created on first start): tag library / description library / sync log / jobs / instruction library / model notes / character cards, etc.
- No telemetry, no outbound network calls: pages only talk to this service and ComfyUI on `127.0.0.1`.
- ComfyUI output images are written to `data/comfy-output` by default.
- The launcher's Chrome profile lives in `.chromeapp/` (local only, not in the repo).

## License

- Project code: [`LICENSE`](LICENSE) (**personal non-commercial license**: you may view and clone it for personal study and research; any commercial use, redistribution or resale is prohibited; keep attribution and notices).
- Third-party components (three.js / three-vrm / MMD addons / ammo.js / mmd-parser / fflate / PixiJS / pixi-live2d-display / Live2D Cubism Core / banana-live2d-player / mdx-m3-viewer, etc.): see [`NOTICE`](NOTICE); distributed under their original licenses.
- This project is not affiliated with any model vendor or platform.