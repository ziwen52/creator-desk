-- 0.7.0：AI 合并等待默认从 60 秒改为 10 秒（设置里 0–120 秒可调）。
-- settings 表归 db；这里只改 AI 设置（ai.settings）里的 mergeWaitSec：还是旧默认值 60 的改成 10，超过 120 的改成 120。
UPDATE settings SET value = json_set(value, '$.mergeWaitSec', 10)
  WHERE key = 'ai.settings' AND json_valid(value) AND json_extract(value, '$.mergeWaitSec') = 60;
UPDATE settings SET value = json_set(value, '$.mergeWaitSec', 120)
  WHERE key = 'ai.settings' AND json_valid(value) AND json_extract(value, '$.mergeWaitSec') > 120;
