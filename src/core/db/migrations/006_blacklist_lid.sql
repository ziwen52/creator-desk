-- 006: 黑名单只放骗子；主动联系的 LID 号码可以先建档。
-- 1. 现有黑名单里不是骗子的号码：移出黑名单，阶段设为明确拒绝，在阶段记录里注明「迁移：原黑名单」。骗子保持不变。
-- 2. creators.phone_pending：1 = 只拿到 LID、手机号还没换算出来（这时 phone 存的是 LID 对话标识，如 123@lid）。

INSERT INTO flow_log (creator_id, at, kind, from_value, to_value, reason, auto)
SELECT id, CAST(strftime('%s', 'now') AS INTEGER) * 1000, 'stage', stage, '明确拒绝', '迁移：原黑名单', 1
FROM creators WHERE blacklisted = 1 AND scammer = 0;

UPDATE creators
SET stage_updated_at = CASE WHEN stage = '明确拒绝' THEN stage_updated_at ELSE CAST(strftime('%s', 'now') AS INTEGER) * 1000 END,
    stage = '明确拒绝',
    blacklisted = 0,
    blacklist_reason = NULL
WHERE blacklisted = 1 AND scammer = 0;

ALTER TABLE creators ADD COLUMN phone_pending INTEGER NOT NULL DEFAULT 0 CHECK (phone_pending IN (0, 1));
