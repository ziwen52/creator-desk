-- 010: v0.6.0 AI 修正。
-- creators（归 creators）：
--   takeover_until 从「人工接管到期」改为「人工参与到期」：人工参与期间 AI 照常工作，只写草稿、不自动发、不自动应用建议。
--   现有的人工接管记录原样保留（到期时间不变），自动成为人工参与。
--   engaged_at：我最近一次手动发消息的时刻（跟进从这里重新计时）；ai_paused：暂停 AI（只能我点，直到我点恢复）。
-- ai_runs（归 ai）：suggestions：AI 的建议（意向备注、字段、阶段、清单项），我确认前不写入资料。
-- flow_alerts（归 flow）：「需要你处理」的再提醒次数和上次提醒时间。

ALTER TABLE creators ADD COLUMN engaged_at INTEGER;
ALTER TABLE creators ADD COLUMN ai_paused INTEGER NOT NULL DEFAULT 0 CHECK (ai_paused IN (0, 1));

ALTER TABLE ai_runs ADD COLUMN suggestions TEXT NOT NULL DEFAULT '[]';

ALTER TABLE flow_alerts ADD COLUMN reminders INTEGER NOT NULL DEFAULT 0;
ALTER TABLE flow_alerts ADD COLUMN notified_at INTEGER;
CREATE INDEX flow_alerts_kind ON flow_alerts (kind, done_at);
