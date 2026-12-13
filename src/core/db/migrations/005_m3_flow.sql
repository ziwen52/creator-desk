-- 005: M3 流程引擎。
-- creators（归 creators）：来源、资料清单、意向、骗子标记、纳入流程时间；合作阶段改为新的阶段表。
-- templates（归 templates）：话术用途新增 ask_info / ask_video / form_link / product_images / recontact（重建表以放宽 CHECK）。
-- flow_log / flow_rules / flow_alerts / flow_ignored 归 flow。

-- 来源：导入 / 手动 / 主动联系
ALTER TABLE creators ADD COLUMN source TEXT;
-- 资料清单
ALTER TABLE creators ADD COLUMN amazon_url TEXT;
ALTER TABLE creators ADD COLUMN policy TEXT;
ALTER TABLE creators ADD COLUMN video_received_at INTEGER;
-- 验证视频审核结果：通过 / 打回；为空表示还没审核
ALTER TABLE creators ADD COLUMN video_review TEXT;
ALTER TABLE creators ADD COLUMN video_review_note TEXT;
ALTER TABLE creators ADD COLUMN form_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (form_confirmed IN (0, 1));
-- 意向（M3 由我手动填；M4 由 AI 写入同一组字段）
ALTER TABLE creators ADD COLUMN intent TEXT;
ALTER TABLE creators ADD COLUMN intent_products TEXT;
-- 再联系日期 YYYY-MM-DD
ALTER TABLE creators ADD COLUMN recontact_on TEXT;
-- 意向来源：手动 / AI
ALTER TABLE creators ADD COLUMN intent_source TEXT;
ALTER TABLE creators ADD COLUMN intent_reason TEXT;
ALTER TABLE creators ADD COLUMN intent_updated_at INTEGER;
-- 骗子：只能由我手动标记
ALTER TABLE creators ADD COLUMN scammer INTEGER NOT NULL DEFAULT 0 CHECK (scammer IN (0, 1));
ALTER TABLE creators ADD COLUMN blacklist_reason TEXT;
-- 历史达人「纳入自动流程」的时刻：计时从这里算起
ALTER TABLE creators ADD COLUMN enrolled_at INTEGER;

CREATE INDEX creators_scammer ON creators (scammer);

-- 旧阶段 → 新阶段
UPDATE creators SET stage = '待下单' WHERE stage IN ('已确认', '待寄样');
UPDATE creators SET stage = '明确拒绝' WHERE stage = '不感兴趣' AND blacklisted = 1;
UPDATE creators SET stage = '暂不感兴趣' WHERE stage = '不感兴趣';

-- 话术表重建（只放宽 purpose 的 CHECK，数据原样复制）
CREATE TABLE templates_new (
  id         INTEGER PRIMARY KEY,
  code       TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  purpose    TEXT NOT NULL CHECK (purpose IN ('opener', 'followup', 'nudge', 'ask_info', 'ask_video', 'form_link', 'product_images', 'recontact')),
  round      INTEGER,
  stages     TEXT NOT NULL DEFAULT '[]',
  brands     TEXT NOT NULL DEFAULT '[]',
  body       TEXT NOT NULL,
  images     TEXT NOT NULL DEFAULT '[]',
  enabled    INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
INSERT INTO templates_new SELECT id, code, name, purpose, round, stages, brands, body, images, enabled, created_at, updated_at FROM templates;
DROP TABLE templates;
ALTER TABLE templates_new RENAME TO templates;

-- 流程记录：阶段变化、意向变化、关口审核、资料清单自动写入、人工接管等。
-- kind：stage / intent / review / checklist / takeover / scammer / enroll / undo
-- auto：1 = 程序自动，0 = 我手动。undo：撤销时要恢复的字段（JSON，creators 字段名 → 原值）；为空表示不能撤销。
CREATE TABLE flow_log (
  id          INTEGER PRIMARY KEY,
  creator_id  INTEGER NOT NULL,
  at          INTEGER NOT NULL,
  kind        TEXT NOT NULL,
  from_value  TEXT,
  to_value    TEXT,
  reason      TEXT NOT NULL DEFAULT '',
  auto        INTEGER NOT NULL CHECK (auto IN (0, 1)),
  undo        TEXT,
  undone_at   INTEGER
) STRICT;
CREATE INDEX flow_log_creator ON flow_log (creator_id, at);

-- 流程规则（设置页可编辑）。coop_type 为空 = 全部合作类型。
-- trigger：no_reply 对方没回复 / stay 阶段停留 / recontact_due 到了再联系日期
-- action：send 给达人发话术 / remind_me 只提醒我
CREATE TABLE flow_rules (
  id           INTEGER PRIMARY KEY,
  coop_type    TEXT,
  stage        TEXT NOT NULL,
  trigger      TEXT NOT NULL CHECK (trigger IN ('no_reply', 'stay', 'recontact_due')),
  wait_minutes INTEGER NOT NULL CHECK (wait_minutes >= 0),
  round        INTEGER NOT NULL CHECK (round >= 1),
  action       TEXT NOT NULL CHECK (action IN ('send', 'remind_me')),
  purpose      TEXT,
  enabled      INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
) STRICT;

-- 给我的通知和草稿。key 唯一，重复计算不会重复通知。done_at 不为空 = 已处理。
CREATE TABLE flow_alerts (
  id         INTEGER PRIMARY KEY,
  key        TEXT NOT NULL UNIQUE,
  creator_id INTEGER,
  kind       TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  payload    TEXT,
  created_at INTEGER NOT NULL,
  done_at    INTEGER
) STRICT;
CREATE INDEX flow_alerts_open ON flow_alerts (done_at, created_at);

-- 忽略名单：这些号码主动发来消息时不建档。
CREATE TABLE flow_ignored (
  phone      TEXT PRIMARY KEY NOT NULL,
  note       TEXT,
  created_at INTEGER NOT NULL
) STRICT;
