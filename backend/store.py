"""SQLite 存储层。

反推结果的标签 / 描述直接进表，不走 json 文件；后续任何工具都可以直接查这个库。
"""
from __future__ import annotations

import hashlib
import re
import sqlite3
from datetime import datetime
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS tags (
  tag        TEXT PRIMARY KEY,     -- 小写去重键（永远是英文，拼提示词只认它）
  display    TEXT NOT NULL,        -- 原始写法（英文展示兜底）
  zh         TEXT,                 -- 预留：中文映射（空 = 展示时回退英文）；先不做填充
  count      INTEGER NOT NULL DEFAULT 1,
  first_seen TEXT NOT NULL,
  last_seen  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS descriptions (
  hash       TEXT PRIMARY KEY,
  text       TEXT NOT NULL,        -- 英文整句（拼提示词只认它）
  zh         TEXT,                 -- 预留：中文映射/标题（空 = 展示时回退英文）；先不做填充
  image      TEXT,
  model      TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_log (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  ts      TEXT NOT NULL,
  mode    TEXT NOT NULL,
  added   INTEGER NOT NULL,
  skipped INTEGER NOT NULL
);

-- 任务记录：每一个提交给 ComfyUI 的任务都留一条，tool 区分是哪个工具发起的。
-- code 是给人看的编号（J20261228-0003），id 是接口用的自增主键。
CREATE TABLE IF NOT EXISTS jobs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  code       TEXT    NOT NULL DEFAULT '',
  tool       TEXT    NOT NULL,
  state      TEXT    NOT NULL,          -- running / done / error
  model      TEXT,
  mode       TEXT,
  image      TEXT,                      -- 上传到 ComfyUI 的文件名 / 生成出来的图文件名
  image_path TEXT,                      -- 该文件在磁盘上的绝对路径（读图是 input 目录，生图是 output 目录）
  original   TEXT,                      -- 用户本地的原始文件名
  params     TEXT,                      -- 生成参数摘要（JSON：尺寸/步数/CFG/seed/采样器…）
  prompt_id  TEXT,                      -- ComfyUI 的 prompt_id，用于去 ComfyUI 侧对账
  seconds    REAL,
  result     TEXT,                      -- 产出文本
  error      TEXT,
  created_at TEXT    NOT NULL,
  started_at TEXT,
  ended_at   TEXT
);
CREATE INDEX IF NOT EXISTS jobs_tool ON jobs(tool, state, id);
CREATE UNIQUE INDEX IF NOT EXISTS jobs_code ON jobs(code) WHERE code <> '';

-- GLB 预览的最近打开：只记路径、大小和时间，文件本身不复制、不移动。
CREATE TABLE IF NOT EXISTS glb_recent (
  path      TEXT PRIMARY KEY,
  size      INTEGER NOT NULL DEFAULT 0,
  opened_at TEXT NOT NULL
);

-- 图生图的指令库：每条 = 一个编辑类型下的一句可改英文指令。
-- 约束范围是固定的（config.img2img.edit_types 那 13 类），这里只存具体句子。
CREATE TABLE IF NOT EXISTS img2img_prompts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT    NOT NULL,              -- 类型 id：bg / object / multi_outfit …
  label       TEXT    NOT NULL,              -- 按钮上的中文名
  text        TEXT    NOT NULL,              -- 英文指令原文
  need_images INTEGER NOT NULL DEFAULT 1,    -- 需要几张参考图才可用
  note        TEXT,                          -- 一句话说明（怎么改这条）
  official    INTEGER NOT NULL DEFAULT 0,    -- 1 = 抄的官方示例句
  sort        INTEGER NOT NULL DEFAULT 0,
  enabled     INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT    NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS img2img_prompts_text ON img2img_prompts(text);

-- 模型描述库：config 里每个权重文件一句白话说明 + 推荐档标记。
-- 表里有记录就以表为准（可在库里改），config 只当种子和链路参数。
CREATE TABLE IF NOT EXISTS model_notes (
  model_id   TEXT NOT NULL,             -- 与 config 里的 id（权重文件名）一致
  tool       TEXT NOT NULL,             -- interrogate / txt2img / img2img
  label      TEXT,                      -- 覆盖 config 的 label；空 = 沿用
  note       TEXT,                      -- 覆盖 config 的 note；空 = 沿用
  tier       TEXT NOT NULL DEFAULT '',   -- '' / speed / quality
  recommend  INTEGER NOT NULL DEFAULT 0,
  sort       INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tool, model_id)           -- 同一个权重可能被多个工具用（flux3 文生图/图生图都有）
);

-- 六仓全类目层（categories_union.csv 铺开；cat_id 稳定，后续对齐调整以它为准）
CREATE TABLE IF NOT EXISTS categories (
  cat_id             TEXT PRIMARY KEY,
  top_id             TEXT NOT NULL,
  top_zh             TEXT NOT NULL,
  mid_zh             TEXT NOT NULL,
  leaf_zh            TEXT NOT NULL,
  facet              TEXT NOT NULL DEFAULT 'subject_category',
  sources            TEXT,
  raw_node_count     INTEGER NOT NULL DEFAULT 0,
  item_count_sum     INTEGER NOT NULL DEFAULT 0,
  source_item_counts TEXT,
  mapping_status     TEXT,
  raw_paths          TEXT,
  notes              TEXT,
  created_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS categories_top_mid ON categories(top_id, mid_zh);

-- 六仓原始分类节点（categories_raw.csv；保留来源路径方便以后对齐/改归并）
CREATE TABLE IF NOT EXISTS category_raw (
  raw_id         TEXT PRIMARY KEY,
  source         TEXT NOT NULL,
  subsource      TEXT,
  facet          TEXT,
  raw_cat        TEXT,
  raw_sub        TEXT,
  raw_path       TEXT,
  leaf_raw       TEXT,
  leaf_zh        TEXT,
  item_count     INTEGER NOT NULL DEFAULT 0,
  top_id         TEXT,
  top_zh         TEXT,
  mid_zh         TEXT,
  mapping_status TEXT,
  note           TEXT,
  cat_id         TEXT,
  created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS category_raw_src ON category_raw(source, subsource);
CREATE INDEX IF NOT EXISTS category_raw_cat ON category_raw(cat_id);

-- 标签 -> 类目归类（六仓预览结果；表里没有的标签 = 未归类）
CREATE TABLE IF NOT EXISTS tag_categories (
  tag        TEXT PRIMARY KEY,      -- 英文小写标签键，对应 tags.tag
  top_id     TEXT NOT NULL,
  top_zh     TEXT NOT NULL,
  mid_zh     TEXT NOT NULL,
  cat_id     TEXT,                  -- 能直接对上叶子类目时填，否则空（保留 top/mid）
  source     TEXT,
  priority   INTEGER,
  confidence REAL,
  votes      TEXT,
  note       TEXT,
  sub_source TEXT,
  alternates TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS tag_categories_top ON tag_categories(top_id, mid_zh);
CREATE INDEX IF NOT EXISTS tag_categories_cat ON tag_categories(cat_id);

-- 角色卡：固定链路的成品卡（fields / palette 存 JSON 文本，不落单独 json 文件）
CREATE TABLE IF NOT EXISTS character_cards (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  title           TEXT    NOT NULL DEFAULT '',
  source_image    TEXT,
  source_path     TEXT,
  turnaround_path TEXT,
  fields          TEXT    NOT NULL,
  palette         TEXT,
  created_at      TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS character_cards_created ON character_cards(id DESC);

-- 参数线稿的规格库：一行一个已保存规格（params / options 存 JSON 文本，不落单独 json 文件）
CREATE TABLE IF NOT EXISTS linespec_specs (
  name       TEXT PRIMARY KEY,
  params     TEXT NOT NULL,
  options    TEXT,
  updated_at TEXT NOT NULL
);
"""


def split_tags(text: str) -> list[str]:
    """把一段 tag 串切成干净的单个标签。"""
    out: list[str] = []
    for raw in re.split(r"[,;\n]+", text):
        tag = re.sub(r"\s+", " ", raw.strip().strip(".")).strip()
        if not tag or len(tag) > 64:
            continue
        if re.fullmatch(r"[\d\s]+", tag):  # 模型偶尔吐出的裸数字碎片（"1"）
            continue
        out.append(tag)
    return out


def normalize_text(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "")).strip()


def text_key(text: str) -> str:
    return hashlib.sha1(normalize_text(text).lower().encode("utf-8")).hexdigest()[:16]


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


class Store:
    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        db_path.parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as conn:
            conn.executescript(SCHEMA)
            self._migrate(conn)

    @staticmethod
    def _migrate(conn: sqlite3.Connection) -> None:
        """给老库补新列（CREATE TABLE IF NOT EXISTS 不会改已存在的表）。"""
        plan = {
            "jobs": (("image_path", "TEXT"), ("params", "TEXT")),
            "tags": (("zh", "TEXT"),),
            "descriptions": (("zh", "TEXT"),),
        }
        for table, columns in plan.items():
            cols = {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}
            if not cols:
                continue
            for name, ddl in columns:
                if name not in cols:
                    conn.execute(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}")
        conn.commit()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    # ---------- 写入 ----------

    def sync_tags(self, items: list[dict]) -> dict:
        """items: [{text, image}]，按单个 tag 增量入库，已存在只累加。"""
        now = _now()
        added = skipped = 0
        conn = self._connect()
        try:
            for it in items:
                for tag in split_tags(it.get("text") or ""):
                    key = tag.lower()
                    row = conn.execute("SELECT 1 FROM tags WHERE tag = ?", (key,)).fetchone()
                    if row:
                        conn.execute(
                            "UPDATE tags SET count = count + 1, last_seen = ? WHERE tag = ?",
                            (now, key),
                        )
                        skipped += 1
                    else:
                        conn.execute(
                            "INSERT INTO tags(tag, display, count, first_seen, last_seen) VALUES(?,?,1,?,?)",
                            (key, tag, now, now),
                        )
                        added += 1
            total = conn.execute("SELECT COUNT(*) FROM tags").fetchone()[0]
            conn.execute(
                "INSERT INTO sync_log(ts, mode, added, skipped) VALUES(?,?,?,?)",
                (now, "tag", added, skipped),
            )
            conn.commit()
        finally:
            conn.close()
        return {"mode": "tag", "added": added, "skipped": skipped, "total": total}

    def sync_descriptions(self, items: list[dict]) -> dict:
        """items: [{text, image, model}]，按整句去重入库。"""
        now = _now()
        added = skipped = 0
        conn = self._connect()
        try:
            for it in items:
                text = normalize_text(it.get("text") or "")
                if not text:
                    continue
                key = text_key(text)
                row = conn.execute("SELECT 1 FROM descriptions WHERE hash = ?", (key,)).fetchone()
                if row:
                    skipped += 1
                    continue
                conn.execute(
                    "INSERT INTO descriptions(hash, text, image, model, created_at) VALUES(?,?,?,?,?)",
                    # 前端传的是 file（原始文件名），接口直调时传 image，两个都认
                    (key, text, it.get("image") or it.get("file") or "", it.get("model") or "", now),
                )
                added += 1
            total = conn.execute("SELECT COUNT(*) FROM descriptions").fetchone()[0]
            conn.execute(
                "INSERT INTO sync_log(ts, mode, added, skipped) VALUES(?,?,?,?)",
                (now, "describe", added, skipped),
            )
            conn.commit()
        finally:
            conn.close()
        return {"mode": "describe", "added": added, "skipped": skipped, "total": total}

    # ---------- 任务记录 ----------

    JOB_LIST_FIELDS = (
        "id, code, tool, state, model, mode, image, image_path, original, params, prompt_id, "
        "seconds, result, error, created_at, started_at, ended_at"
    )

    def create_job(self, tool: str, **fields) -> dict:
        """建一条任务记录。编号 = J + 日期 + 自增 id，既唯一又能一眼看出是哪天的第几个。"""
        now = _now()
        conn = self._connect()
        try:
            cur = conn.execute(
                "INSERT INTO jobs(tool, state, model, mode, image, image_path, original, params, "
                "prompt_id, created_at, started_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (
                    tool,
                    fields.get("state") or "running",
                    fields.get("model") or "",
                    fields.get("mode") or "",
                    fields.get("image") or "",
                    fields.get("image_path") or "",
                    fields.get("original") or "",
                    fields.get("params") or "",
                    fields.get("prompt_id") or "",
                    now,
                    now,
                ),
            )
            jid = cur.lastrowid
            code = f"J{datetime.now().strftime('%Y%m%d')}-{jid:04d}"
            conn.execute("UPDATE jobs SET code = ? WHERE id = ?", (code, jid))
            conn.commit()
        finally:
            conn.close()
        return self.get_job(jid)

    def finish_job(self, job_id: int, state: str, **fields) -> None:
        """收尾：done 带 result/seconds，error 带 error；也允许补 image / image_path / params。

        只更新传了的字段，没传的保持原值。
        """
        allowed = ("prompt_id", "seconds", "result", "error", "image", "image_path", "params")
        sets, args = ["state = ?"], [state]
        for key in allowed:
            if key in fields:
                sets.append(f"{key} = ?")
                args.append(fields[key])
        sets.append("ended_at = ?")
        args.append(_now())
        args.append(job_id)
        conn = self._connect()
        try:
            conn.execute(f"UPDATE jobs SET {', '.join(sets)} WHERE id = ?", args)
            conn.commit()
        finally:
            conn.close()

    def get_job(self, job_id: int) -> dict | None:
        conn = self._connect()
        try:
            row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        finally:
            conn.close()
        return dict(row) if row else None

    def fail_stale_jobs(self, note: str = "后端重启，这条任务没跑完") -> int:
        """服务启动时把上辈子遗留的 running 记录收成 error，别让它们一直挂着。"""
        conn = self._connect()
        try:
            cur = conn.execute(
                "UPDATE jobs SET state='error', error=?, ended_at=? WHERE state='running'",
                (note, _now()),
            )
            conn.commit()
            return cur.rowcount
        finally:
            conn.close()

    def list_jobs(self, tool: str | None = None, state: str | None = None,
                  limit: int = 50, offset: int = 0) -> dict:
        where, args = [], []
        if tool:
            where.append("tool = ?")
            args.append(tool)
        if state:
            where.append("state = ?")
            args.append(state)
        clause = (" WHERE " + " AND ".join(where)) if where else ""
        limit = max(1, min(limit, 500))
        conn = self._connect()
        try:
            total = conn.execute(f"SELECT COUNT(*) FROM jobs{clause}", args).fetchone()[0]
            rows = conn.execute(
                f"SELECT {self.JOB_LIST_FIELDS} FROM jobs{clause} ORDER BY id DESC LIMIT ? OFFSET ?",
                (*args, limit, max(0, offset)),
            ).fetchall()
        finally:
            conn.close()
        return {"total": total, "items": [dict(r) for r in rows]}

    # ---------- GLB 预览 ----------

    def touch_glb(self, path: str, size: int = 0) -> None:
        """记一次最近打开：同一路径只留一行，刷新时间；表里最多留 30 条。"""
        conn = self._connect()
        try:
            conn.execute(
                "INSERT INTO glb_recent(path, size, opened_at) VALUES(?,?,?) "
                "ON CONFLICT(path) DO UPDATE SET size = excluded.size, opened_at = excluded.opened_at",
                (path, int(size), _now()),
            )
            conn.execute(
                "DELETE FROM glb_recent WHERE path NOT IN "
                "(SELECT path FROM glb_recent ORDER BY opened_at DESC LIMIT 30)"
            )
            conn.commit()
        finally:
            conn.close()

    def list_glb_recent(self, limit: int = 12) -> list[dict]:
        limit = max(1, min(limit, 30))
        conn = self._connect()
        try:
            rows = conn.execute(
                "SELECT path, size, opened_at FROM glb_recent ORDER BY opened_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
        finally:
            conn.close()
        return [dict(r) for r in rows]

    # ---------- 图生图指令库 ----------

    PROMPT_FIELDS = "id, kind, label, text, need_images, note, official, sort, enabled, created_at"

    def seed_img2img_prompts(self, items: list[dict]) -> int:
        """首次启动把官方示例句灌进库；表里已经有数据就不动（用户改过的不覆盖）。"""
        conn = self._connect()
        try:
            if conn.execute("SELECT COUNT(*) FROM img2img_prompts").fetchone()[0]:
                return 0
            now = _now()
            added = 0
            for i, it in enumerate(items):
                try:
                    conn.execute(
                        "INSERT INTO img2img_prompts(kind, label, text, need_images, note, official, sort, enabled, created_at) "
                        "VALUES(?,?,?,?,?,?,?,1,?)",
                        (
                            it.get("kind") or "",
                            it.get("label") or "",
                            normalize_text(it.get("text") or ""),
                            int(it.get("need_images") or 1),
                            it.get("note") or "",
                            1 if it.get("official") else 0,
                            int(it.get("sort", i)),
                            now,
                        ),
                    )
                    added += 1
                except sqlite3.IntegrityError:
                    continue
            conn.commit()
            return added
        finally:
            conn.close()

    def list_img2img_prompts(self, include_disabled: bool = True) -> dict:
        where = "" if include_disabled else " WHERE enabled = 1"
        conn = self._connect()
        try:
            rows = conn.execute(
                f"SELECT {self.PROMPT_FIELDS} FROM img2img_prompts{where} "
                "ORDER BY sort ASC, id ASC"
            ).fetchall()
        finally:
            conn.close()
        return {"total": len(rows), "items": [dict(r) for r in rows]}

    def upsert_img2img_prompt(self, payload: dict) -> dict:
        """带 id 就改，不带就新增（同 text 视为同一条，重复插入直接报冲突）。"""
        text = normalize_text(payload.get("text") or "")
        if not text:
            raise ValueError("指令原文是空的")
        pid = payload.get("id")
        conn = self._connect()
        try:
            if pid:
                conn.execute(
                    "UPDATE img2img_prompts SET kind=?, label=?, text=?, need_images=?, note=?, "
                    "sort=?, enabled=? WHERE id=?",
                    (
                        payload.get("kind") or "",
                        payload.get("label") or "",
                        text,
                        int(payload.get("need_images") or 1),
                        payload.get("note") or "",
                        int(payload.get("sort") or 0),
                        1 if payload.get("enabled", 1) else 0,
                        int(pid),
                    ),
                )
                conn.commit()
                row = conn.execute(
                    f"SELECT {self.PROMPT_FIELDS} FROM img2img_prompts WHERE id = ?", (int(pid),)
                ).fetchone()
            else:
                cur = conn.execute(
                    "INSERT INTO img2img_prompts(kind, label, text, need_images, note, official, sort, enabled, created_at) "
                    "VALUES(?,?,?,?,?,0,?,?,?)",
                    (
                        payload.get("kind") or "",
                        payload.get("label") or "",
                        text,
                        int(payload.get("need_images") or 1),
                        payload.get("note") or "",
                        int(payload.get("sort") or 0),
                        1 if payload.get("enabled", 1) else 0,
                        _now(),
                    ),
                )
                conn.commit()
                row = conn.execute(
                    f"SELECT {self.PROMPT_FIELDS} FROM img2img_prompts WHERE id = ?", (cur.lastrowid,)
                ).fetchone()
        finally:
            conn.close()
        return dict(row) if row else {}

    def delete_img2img_prompt(self, pid: int) -> bool:
        conn = self._connect()
        try:
            cur = conn.execute("DELETE FROM img2img_prompts WHERE id = ?", (int(pid),))
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()

    # ---------- 模型描述库 ----------

    TIER_LABELS = {"speed": "推荐 · 快", "quality": "推荐 · 细节"}

    MODEL_FIELDS = "model_id, tool, label, note, tier, recommend, sort, updated_at"

    def seed_model_notes(self, items: list[dict]) -> int:
        """首次启动把 config 里的模型说明灌进库；表里已有同 id 就不覆盖。"""
        conn = self._connect()
        try:
            now = _now()
            added = 0
            for it in items:
                try:
                    conn.execute(
                        "INSERT INTO model_notes(model_id, tool, label, note, tier, recommend, sort, updated_at) "
                        "VALUES(?,?,?,?,?,?,?,?)",
                        (
                            it["model_id"], it.get("tool") or "",
                            it.get("label") or "", it.get("note") or "",
                            it.get("tier") or "", 1 if it.get("recommend") else 0,
                            int(it.get("sort") or 0), now,
                        ),
                    )
                    added += 1
                except sqlite3.IntegrityError:
                    continue
            conn.commit()
            return added
        finally:
            conn.close()

    def list_model_notes(self, tool: str | None = None) -> dict:
        clause, args = (" WHERE tool = ?", [tool]) if tool else ("", [])
        conn = self._connect()
        try:
            rows = conn.execute(
                f"SELECT {self.MODEL_FIELDS} FROM model_notes{clause} ORDER BY sort ASC, model_id ASC",
                args,
            ).fetchall()
        finally:
            conn.close()
        return {"total": len(rows), "items": [dict(r) for r in rows]}

    def upsert_model_note(self, payload: dict) -> dict:
        model_id = (payload.get("model_id") or "").strip()
        tool = (payload.get("tool") or "").strip()
        if not model_id or not tool:
            raise ValueError("tool 和 model_id 都不能空")
        conn = self._connect()
        try:
            row = conn.execute("SELECT 1 FROM model_notes WHERE tool = ? AND model_id = ?",
                               (tool, model_id)).fetchone()
            if row:
                conn.execute(
                    "UPDATE model_notes SET label=?, note=?, tier=?, recommend=?, sort=?, updated_at=? "
                    "WHERE tool=? AND model_id=?",
                    (
                        payload.get("label") or "",
                        payload.get("note") or "",
                        payload.get("tier") or "",
                        1 if payload.get("recommend") else 0,
                        int(payload.get("sort") or 0),
                        _now(), tool, model_id,
                    ),
                )
            else:
                conn.execute(
                    "INSERT INTO model_notes(model_id, tool, label, note, tier, recommend, sort, updated_at) "
                    "VALUES(?,?,?,?,?,?,?,?)",
                    (
                        model_id, tool,
                        payload.get("label") or "", payload.get("note") or "",
                        payload.get("tier") or "", 1 if payload.get("recommend") else 0,
                        int(payload.get("sort") or 0), _now(),
                    ),
                )
            conn.commit()
            out = conn.execute(f"SELECT {self.MODEL_FIELDS} FROM model_notes WHERE tool = ? AND model_id = ?",
                               (tool, model_id)).fetchone()
        finally:
            conn.close()
        return self._decorate_model(dict(out)) if out else {}

    def delete_model_note(self, model_id: str, tool: str = "") -> bool:
        conn = self._connect()
        try:
            if tool:
                cur = conn.execute("DELETE FROM model_notes WHERE tool = ? AND model_id = ?", (tool, model_id))
            else:
                cur = conn.execute("DELETE FROM model_notes WHERE model_id = ?", (model_id,))
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()

    def _decorate_model(self, row: dict) -> dict:
        row = dict(row)
        row["recommend"] = int(row.get("recommend") or 0)
        row["tier_label"] = self.TIER_LABELS.get(row.get("tier") or "", "推荐") if row["recommend"] else ""
        return row

    def apply_model_notes(self, tool: str, models: list[dict]) -> list[dict]:
        """把库里的 label / note / 推荐档盖到 config 的模型列表上（库优先，config 当兜底）。"""
        try:
            notes = {n["model_id"]: n for n in self.list_model_notes(tool)["items"]}
        except Exception:
            return models
        out = []
        for m in models:
            m2 = dict(m)
            n = notes.get(m.get("id") or m2.get("model_id"))
            if n:
                if n.get("label"):
                    m2["label"] = n["label"]
                if n.get("note"):
                    m2["note"] = n["note"]
                dec = self._decorate_model(n)
                m2["recommend"] = dec["recommend"]
                m2["tier"] = n.get("tier") or ""
                m2["tier_label"] = dec["tier_label"]
            else:
                m2.setdefault("recommend", 0)
                m2.setdefault("tier", "")
                m2.setdefault("tier_label", "")
            out.append(m2)
        return out

    # ---------- 读取 ----------

    def stats(self) -> dict:
        conn = self._connect()
        try:
            tags = conn.execute("SELECT COUNT(*) FROM tags").fetchone()[0]
            descs = conn.execute("SELECT COUNT(*) FROM descriptions").fetchone()[0]
        finally:
            conn.close()
        return {"tags": tags, "descriptions": descs}

    def list_tags(self, limit: int = 100, offset: int = 0, q: str = "") -> dict:
        """标签列表：q 非空时走服务端搜索（英文键/原文/预留中文都查）。

        返回 total=全库条数，matched=当前 q 命中条数；前端按 matched 判断能否继续翻页。
        """
        limit = max(1, min(limit, 1000))
        offset = max(0, offset)
        kw = normalize_text(q or "").lower()
        where, args = "", []
        if kw:
            esc = kw.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            pat = f"%{esc}%"
            where = " WHERE (lower(tag) LIKE ? ESCAPE '\\' OR lower(display) LIKE ? ESCAPE '\\' " \
                    "OR lower(IFNULL(zh, '')) LIKE ? ESCAPE '\\')"
            args = [pat, pat, pat]
        conn = self._connect()
        try:
            total = conn.execute("SELECT COUNT(*) FROM tags").fetchone()[0]
            matched = conn.execute(f"SELECT COUNT(*) FROM tags{where}", args).fetchone()[0]
            rows = conn.execute(
                f"SELECT tag, display, zh, count, first_seen, last_seen FROM tags{where} "
                "ORDER BY count DESC, tag ASC LIMIT ? OFFSET ?",
                (*args, limit, offset),
            ).fetchall()
        finally:
            conn.close()
        return {"total": total, "matched": matched, "q": kw, "items": [dict(r) for r in rows]}

    def list_descriptions(self, limit: int = 50, offset: int = 0, q: str = "") -> dict:
        limit = max(1, min(limit, 500))
        offset = max(0, offset)
        kw = normalize_text(q or "").lower()
        where, args = "", []
        if kw:
            esc = kw.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            pat = f"%{esc}%"
            where = " WHERE (lower(text) LIKE ? ESCAPE '\\' OR lower(IFNULL(zh, '')) LIKE ? ESCAPE '\\')"
            args = [pat, pat]
        conn = self._connect()
        try:
            total = conn.execute("SELECT COUNT(*) FROM descriptions").fetchone()[0]
            matched = conn.execute(f"SELECT COUNT(*) FROM descriptions{where}", args).fetchone()[0]
            rows = conn.execute(
                f"SELECT hash, text, zh, image, model, created_at FROM descriptions{where} "
                "ORDER BY created_at DESC, hash ASC LIMIT ? OFFSET ?",
                (*args, limit, offset),
            ).fetchall()
        finally:
            conn.close()
        return {"total": total, "matched": matched, "q": kw, "items": [dict(r) for r in rows]}

    # ---------- 角色卡 ----------

    CARD_FIELDS = "id, title, source_image, source_path, turnaround_path, fields, palette, created_at"

    def save_character_card(self, payload: dict) -> dict:
        """保存一张角色卡：fields / palette 用 JSON 文本入库，返回完整行。"""
        import json as _json
        now = _now()
        fields = payload.get("fields") or {}
        palette = payload.get("palette") or []
        title = normalize_text(str(fields.get("name") or payload.get("title") or ""))[:120]
        conn = self._connect()
        try:
            cur = conn.execute(
                "INSERT INTO character_cards(title, source_image, source_path, turnaround_path, fields, palette, created_at) "
                "VALUES(?,?,?,?,?,?,?)",
                (
                    title,
                    payload.get("source_image") or "",
                    payload.get("source_path") or "",
                    payload.get("turnaround_path") or "",
                    _json.dumps(fields, ensure_ascii=False),
                    _json.dumps(palette, ensure_ascii=False),
                    now,
                ),
            )
            cid = cur.lastrowid
            conn.commit()
        finally:
            conn.close()
        return self.get_character_card(cid)

    def get_character_card(self, card_id: int) -> dict | None:
        import json as _json
        conn = self._connect()
        try:
            row = conn.execute(
                f"SELECT {self.CARD_FIELDS} FROM character_cards WHERE id = ?", (card_id,)
            ).fetchone()
        finally:
            conn.close()
        if not row:
            return None
        out = dict(row)
        for key, fallback in (("fields", {}), ("palette", [])):
            try:
                out[key] = _json.loads(out.get(key) or "")
            except Exception:
                out[key] = fallback
        return out

    def list_character_cards(self, limit: int = 20) -> dict:
        import json as _json
        limit = max(1, min(limit, 100))
        conn = self._connect()
        try:
            total = conn.execute("SELECT COUNT(*) FROM character_cards").fetchone()[0]
            rows = conn.execute(
                f"SELECT {self.CARD_FIELDS} FROM character_cards ORDER BY id DESC LIMIT ?",
                (limit,),
            ).fetchall()
        finally:
            conn.close()
        items = []
        for r in rows:
            d = dict(r)
            try:
                d["fields"] = _json.loads(d.get("fields") or "")
            except Exception:
                d["fields"] = {}
            try:
                d["palette"] = _json.loads(d.get("palette") or "")
            except Exception:
                d["palette"] = []
            items.append(d)
        return {"total": total, "items": items}

    # ---------- 参数线稿规格 ----------

    def save_linespec_spec(self, name: str, params: dict, options: dict | None = None) -> dict:
        """按规格名 upsert 一条参数线稿规格，返回 name / updated。"""
        import json as _json
        now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        conn = self._connect()
        try:
            conn.execute(
                "INSERT INTO linespec_specs(name, params, options, updated_at) VALUES(?,?,?,?) "
                "ON CONFLICT(name) DO UPDATE SET params = excluded.params, "
                "options = excluded.options, updated_at = excluded.updated_at",
                (
                    name,
                    _json.dumps(params or {}, ensure_ascii=False),
                    _json.dumps(options or {}, ensure_ascii=False),
                    now,
                ),
            )
            conn.commit()
        finally:
            conn.close()
        return {"name": name, "updated": now}

    def list_linespec_specs(self) -> list[dict]:
        import json as _json
        conn = self._connect()
        try:
            rows = conn.execute(
                "SELECT name, params, options, updated_at FROM linespec_specs "
                "ORDER BY updated_at DESC, name ASC"
            ).fetchall()
        finally:
            conn.close()
        items = []
        for r in rows:
            d = dict(r)
            try:
                items.append({
                    "name": d["name"],
                    "params": _json.loads(d.get("params") or "{}"),
                    "options": _json.loads(d.get("options") or "{}"),
                    "updated": d.get("updated_at") or "",
                })
            except Exception:
                continue
        return items

    def get_linespec_spec(self, name: str) -> dict | None:
        import json as _json
        conn = self._connect()
        try:
            row = conn.execute(
                "SELECT name, params, options, updated_at FROM linespec_specs WHERE name = ?",
                (name,),
            ).fetchone()
        finally:
            conn.close()
        if not row:
            return None
        d = dict(row)
        try:
            params = _json.loads(d.get("params") or "{}")
        except Exception:
            params = {}
        try:
            options = _json.loads(d.get("options") or "{}")
        except Exception:
            options = {}
        return {
            "tool": "linespec",
            "version": 1,
            "name": d["name"],
            "updated": d.get("updated_at") or "",
            "params": params,
            "options": options,
        }