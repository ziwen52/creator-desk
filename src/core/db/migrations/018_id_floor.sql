-- 0.7.2：达人、AI 记录、素材的 ID 删掉后不再分给别的记录。
-- 原因：发件箱任务会一直留着，编号里用到这些 ID；以前删掉达人（连同 AI 记录）后同一个 ID 又分给新的 AI 记录，
-- 新回复的任务编号就和旧任务重复，被当成重复任务忽略：只发了图片、没发文字。
-- value：用过的最大 ID；新建记录时取「现有最大 ID」和它较大的一个加 1（core/db 的 nextId）。
CREATE TABLE id_floor (
  name  TEXT PRIMARY KEY NOT NULL,
  value INTEGER NOT NULL
) STRICT;

INSERT INTO id_floor (name, value) VALUES
  ('creators', MAX(COALESCE((SELECT MAX(id) FROM creators), 0), COALESCE((SELECT MAX(creator_id) FROM outbox), 0))),
  ('ai_runs', MAX(COALESCE((SELECT MAX(id) FROM ai_runs), 0), COALESCE((SELECT MAX(CAST(json_extract(meta, '$.aiRunId') AS INTEGER)) FROM outbox WHERE json_valid(meta)), 0))),
  ('templates', MAX(COALESCE((SELECT MAX(id) FROM templates), 0), COALESCE((SELECT MAX(template_id) FROM outbox), 0)));

CREATE TRIGGER creators_id_floor AFTER DELETE ON creators BEGIN
  UPDATE id_floor SET value = MAX(value, OLD.id) WHERE name = 'creators';
END;
CREATE TRIGGER ai_runs_id_floor AFTER DELETE ON ai_runs BEGIN
  UPDATE id_floor SET value = MAX(value, OLD.id) WHERE name = 'ai_runs';
END;
CREATE TRIGGER templates_id_floor AFTER DELETE ON templates BEGIN
  UPDATE id_floor SET value = MAX(value, OLD.id) WHERE name = 'templates';
END;
