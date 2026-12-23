-- 0.7.2：删除达人时，引用达人 ID 的数据一起处理（写成触发器：删除、忽略号码、合并，走哪条路都不会漏）。
-- - 流程记录、通知、待办状态、AI 记录（含建议、草稿）和它的触发编号：删除；
-- - 发件箱：保留（每日条数、排查要用），达人 ID 清空，meta.deletedCreatorId 记下原来的 ID；没发的取消。
-- 消息、忽略名单、发送安全记录按号码存，不引用达人 ID。
-- 合并达人时先把数据移到目标达人，再删除来源，所以不受影响。已有的旧数据不动（检查见 db/creator-audit.ts）。
CREATE TRIGGER creators_cleanup AFTER DELETE ON creators BEGIN
  DELETE FROM flow_log WHERE creator_id = OLD.id;
  DELETE FROM flow_alerts WHERE creator_id = OLD.id;
  DELETE FROM flow_todo WHERE creator_id = OLD.id;
  DELETE FROM ai_triggers WHERE run_id IN (SELECT id FROM ai_runs WHERE creator_id = OLD.id);
  DELETE FROM ai_runs WHERE creator_id = OLD.id;
  UPDATE outbox SET
    creator_id = NULL,
    meta = json_set(COALESCE(meta, '{}'), '$.deletedCreatorId', OLD.id),
    reason = CASE WHEN status = 'pending' THEN '达人已删除' ELSE reason END,
    status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE status END
  WHERE creator_id = OLD.id;
END;

-- 018 只按发件箱算「用过的最大 ID」；以前「忽略此号码」会留下 AI 记录，这些 ID 也不能再分出去。
UPDATE id_floor SET value = MAX(value,
  COALESCE((SELECT MAX(creator_id) FROM ai_runs), 0),
  COALESCE((SELECT MAX(creator_id) FROM flow_log), 0),
  COALESCE((SELECT MAX(creator_id) FROM flow_alerts), 0),
  COALESCE((SELECT MAX(creator_id) FROM flow_todo), 0)) WHERE name = 'creators';
UPDATE id_floor SET value = MAX(value, COALESCE((SELECT MAX(run_id) FROM ai_triggers), 0)) WHERE name = 'ai_runs';
