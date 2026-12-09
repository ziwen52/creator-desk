-- 003: M2 达人资料补全（creators 归 creators）、话术与品牌（templates / brands 归 templates）、
-- 发件箱（outbox 归 outbox）、安全阀发送记录（safety_log 归 safety）。
-- 不保存收件地址：样品通过亚马逊寄出，应用里不记录地址。

ALTER TABLE creators ADD COLUMN tk_account TEXT;
ALTER TABLE creators ADD COLUMN followers INTEGER;
ALTER TABLE creators ADD COLUMN country TEXT;
ALTER TABLE creators ADD COLUMN brand TEXT;
ALTER TABLE creators ADD COLUMN coop_type TEXT;
ALTER TABLE creators ADD COLUMN stage TEXT NOT NULL DEFAULT '未联系';
ALTER TABLE creators ADD COLUMN stage_updated_at INTEGER;
ALTER TABLE creators ADD COLUMN style_color TEXT;
ALTER TABLE creators ADD COLUMN wishlist_url TEXT;
ALTER TABLE creators ADD COLUMN order_no TEXT;
-- 预计送达日期 YYYY-MM-DD
ALTER TABLE creators ADD COLUMN eta TEXT;
ALTER TABLE creators ADD COLUMN video_url TEXT;
-- 人工接管到期时间（Unix 毫秒）；在此之前不自动发消息
ALTER TABLE creators ADD COLUMN takeover_until INTEGER;
ALTER TABLE creators ADD COLUMN note TEXT;
ALTER TABLE creators ADD COLUMN blacklisted INTEGER NOT NULL DEFAULT 0 CHECK (blacklisted IN (0, 1));
-- 从飞书表格导入的历史达人：M3 流程引擎上线前不自动发任何消息
ALTER TABLE creators ADD COLUMN from_history INTEGER NOT NULL DEFAULT 0 CHECK (from_history IN (0, 1));
ALTER TABLE creators ADD COLUMN updated_at INTEGER;

CREATE INDEX creators_stage ON creators (stage);
CREATE INDEX creators_brand ON creators (brand);

-- 品牌。images 是图片文件名的 JSON 数组（文件在数据目录 images/ 下）。
CREATE TABLE brands (
  id                 INTEGER PRIMARY KEY,
  name               TEXT NOT NULL UNIQUE,
  tk_account         TEXT,
  hashtags           TEXT,
  disclosure         TEXT,
  video_requirements TEXT,
  facts              TEXT,
  links              TEXT,
  images             TEXT NOT NULL DEFAULT '[]',
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL
) STRICT;

-- 话术。code 是稳定编号（T1、T2……，删除后不复用）；stages / brands 是 JSON 数组，空数组表示全部。
CREATE TABLE templates (
  id         INTEGER PRIMARY KEY,
  code       TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  purpose    TEXT NOT NULL CHECK (purpose IN ('opener', 'followup', 'nudge')),
  round      INTEGER,
  stages     TEXT NOT NULL DEFAULT '[]',
  brands     TEXT NOT NULL DEFAULT '[]',
  body       TEXT NOT NULL,
  images     TEXT NOT NULL DEFAULT '[]',
  enabled    INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

-- 发件箱。task_key 唯一（如 open:12、follow:12:2），重复加入直接忽略。
-- status：pending 待发 / sending 发送中 / sent 已发 / failed 失败 / cancelled 已取消。
-- parts_sent：已发出的部分数（文字或图片），崩溃后从这里继续。
CREATE TABLE outbox (
  id           INTEGER PRIMARY KEY,
  task_key     TEXT NOT NULL UNIQUE,
  kind         TEXT NOT NULL CHECK (kind IN ('open', 'follow', 'other')),
  creator_id   INTEGER,
  phone        TEXT NOT NULL,
  scheduled_at INTEGER NOT NULL,
  body         TEXT NOT NULL,
  images       TEXT NOT NULL DEFAULT '[]',
  template_id  INTEGER,
  source       TEXT NOT NULL,
  mode         TEXT NOT NULL CHECK (mode IN ('auto', 'manual')),
  status       TEXT NOT NULL CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'cancelled')),
  attempts     INTEGER NOT NULL DEFAULT 0,
  parts_sent   INTEGER NOT NULL DEFAULT 0,
  reason       TEXT,
  next_try_at  INTEGER,
  sending_at   INTEGER,
  sent_at      INTEGER,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
) STRICT;

CREATE INDEX outbox_status_time ON outbox (status, scheduled_at);
CREATE INDEX outbox_phone ON outbox (phone);

-- 安全阀的发送记录：每日上限、每个达人每日上限、近 50 条新建联的失败率都从这里算。
CREATE TABLE safety_log (
  id      INTEGER PRIMARY KEY,
  at      INTEGER NOT NULL,
  phone   TEXT NOT NULL,
  kind    TEXT NOT NULL CHECK (kind IN ('open', 'follow', 'other')),
  auto    INTEGER NOT NULL CHECK (auto IN (0, 1)),
  outcome TEXT NOT NULL CHECK (outcome IN ('sent', 'failed'))
) STRICT;

CREATE INDEX safety_log_time ON safety_log (at);
CREATE INDEX safety_log_phone ON safety_log (phone, at);
