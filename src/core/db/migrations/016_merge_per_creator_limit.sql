-- 0.7.1：「每位达人每天最多 AI 消息」（ai.settings 的 perCreatorDaily）并进
-- 「每个达人每天最多自动消息数」（safety.config 的 perCreatorDailyAuto），取两者较小的（没存过的按默认值 3）。
-- settings 表归 db；这里只改这两个键里的这两个字段，其他字段不动。
UPDATE settings
  SET value = json_set(value, '$.perCreatorDailyAuto', MAX(1, MIN(
    CASE WHEN json_type(value, '$.perCreatorDailyAuto') = 'integer' THEN json_extract(value, '$.perCreatorDailyAuto') ELSE 3 END,
    (SELECT json_extract(a.value, '$.perCreatorDaily') FROM settings a WHERE a.key = 'ai.settings')
  )))
  WHERE key = 'safety.config' AND json_valid(value)
    AND EXISTS (SELECT 1 FROM settings a WHERE a.key = 'ai.settings' AND json_valid(a.value) AND json_type(a.value, '$.perCreatorDaily') = 'integer');

INSERT INTO settings (key, value, updated_at)
  SELECT 'safety.config', json_object('perCreatorDailyAuto', MAX(1, MIN(3, json_extract(value, '$.perCreatorDaily')))), updated_at
  FROM settings
  WHERE key = 'ai.settings' AND json_valid(value) AND json_type(value, '$.perCreatorDaily') = 'integer'
    AND json_extract(value, '$.perCreatorDaily') < 3
    AND NOT EXISTS (SELECT 1 FROM settings s WHERE s.key = 'safety.config');

UPDATE settings SET value = json_remove(value, '$.perCreatorDaily')
  WHERE key = 'ai.settings' AND json_valid(value) AND json_type(value, '$.perCreatorDaily') IS NOT NULL;
