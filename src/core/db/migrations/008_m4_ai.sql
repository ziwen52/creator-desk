-- 008: M4 AI 回复。
-- templates（归 templates）：话术库改为「素材库」，用途只保留 opener 开场白 / product_images 产品图片 / example 范例；
--   M3 的跟进、停留提醒、索取资料、索取验证视频、发送填表链接、再次联系全部改为范例，原用途记在 tag（用途标签），不删除。
-- creators（归 creators）：合作政策里「可以告诉达人」的部分；AI 提取、待我确认的 TK 账号 / 亚马逊主页。
-- ai_runs / ai_triggers 归 ai。

CREATE TABLE templates_new (
  id         INTEGER PRIMARY KEY,
  code       TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  purpose    TEXT NOT NULL CHECK (purpose IN ('opener', 'product_images', 'example')),
  -- 范例的用途标签：reply / followup / nudge / ask_info / ask_video / form_link / stage_notice / recontact
  tag        TEXT,
  round      INTEGER,
  stages     TEXT NOT NULL DEFAULT '[]',
  brands     TEXT NOT NULL DEFAULT '[]',
  body       TEXT NOT NULL,
  images     TEXT NOT NULL DEFAULT '[]',
  enabled    INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
INSERT INTO templates_new (id, code, name, purpose, tag, round, stages, brands, body, images, enabled, created_at, updated_at)
  SELECT id, code, name,
    CASE WHEN purpose IN ('opener', 'product_images') THEN purpose ELSE 'example' END,
    CASE WHEN purpose IN ('opener', 'product_images') THEN NULL ELSE purpose END,
    round, stages, brands, body, images, enabled, created_at, updated_at
  FROM templates;
DROP TABLE templates;
ALTER TABLE templates_new RENAME TO templates;

ALTER TABLE creators ADD COLUMN policy_share TEXT;
ALTER TABLE creators ADD COLUMN tk_account_ai INTEGER NOT NULL DEFAULT 0 CHECK (tk_account_ai IN (0, 1));
ALTER TABLE creators ADD COLUMN amazon_url_ai INTEGER NOT NULL DEFAULT 0 CHECK (amazon_url_ai IN (0, 1));

-- 每次调用 AI 的记录。
-- trigger：reply 回复 / followup 跟进 / stage_notice 阶段通知 / recontact 再次联系（合并调用时为主触发，refs 里是全部触发编号）
-- status：running 调用中 / done 已完成 / superseded 调用期间又来了新消息，结果作废 / skipped 没有调用
-- outcome：logged 只记录 / queued 已进发件箱 / draft 草稿待处理 / sent 已发 / edited 改后发 / discarded 丢弃 / void 作废 / failed 失败
CREATE TABLE ai_runs (
  id            INTEGER PRIMARY KEY,
  creator_id    INTEGER NOT NULL,
  trigger       TEXT NOT NULL,
  trigger_ref   TEXT NOT NULL,
  refs          TEXT NOT NULL DEFAULT '[]',
  info          TEXT,
  status        TEXT NOT NULL,
  tier          TEXT NOT NULL,
  adapter       TEXT,
  model         TEXT,
  duration_ms   INTEGER,
  tokens_in     INTEGER,
  tokens_out    INTEGER,
  baseline_on   INTEGER NOT NULL DEFAULT 1,
  prompt        TEXT,
  raw_output    TEXT,
  parsed        TEXT,
  error         TEXT,
  blocked       TEXT NOT NULL DEFAULT '[]',
  actions       TEXT NOT NULL DEFAULT '[]',
  outcome       TEXT,
  draft_text    TEXT,
  final_text    TEXT,
  edit_ratio    REAL,
  task_key      TEXT,
  stage         TEXT,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  decided_at    INTEGER
) STRICT;
CREATE INDEX ai_runs_creator ON ai_runs (creator_id, created_at);
CREATE INDEX ai_runs_created ON ai_runs (created_at);
CREATE INDEX ai_runs_outcome ON ai_runs (outcome);

-- 已经调用过的触发（消息 ID 或跟进任务编号）：同一条触发只调用一次。
CREATE TABLE ai_triggers (
  ref        TEXT PRIMARY KEY NOT NULL,
  run_id     INTEGER NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
