-- 009: 简化（M4 同属 0.5.0）。
-- creators（归 creators）：
--   1. 已回复、有意向 合并为「沟通中」，每位达人在变化记录里写一条「迁移」；
--   2. 意向不再驱动任何动作：intent / intent_products / intent_reason 合并成一句「意向备注」intent_note（来源、更新时间保留）。
-- templates（归 templates）：范例去掉用途标签和轮次（tag / round），只保留适用阶段；适用阶段里的两个旧阶段改为沟通中。
-- flow_rules（归 flow）：去掉「用哪类话术」（purpose）；两个旧阶段的规则改为沟通中。

INSERT INTO flow_log (creator_id, at, kind, from_value, to_value, reason, auto)
SELECT id, CAST(strftime('%s', 'now') AS INTEGER) * 1000, 'stage', stage, '沟通中', '迁移：已回复、有意向合并为沟通中', 1
FROM creators WHERE stage IN ('已回复', '有意向');
UPDATE creators SET stage = '沟通中' WHERE stage IN ('已回复', '有意向');

ALTER TABLE creators ADD COLUMN intent_note TEXT;
UPDATE creators SET intent_note = NULLIF(TRIM(
  COALESCE(intent, '')
  || CASE WHEN intent_products IS NOT NULL AND TRIM(intent_products) != '' THEN '：' || TRIM(intent_products) ELSE '' END
  || CASE WHEN intent_reason IS NOT NULL AND TRIM(intent_reason) != '' THEN '（' || TRIM(intent_reason) || '）' ELSE '' END
), '');
ALTER TABLE creators DROP COLUMN intent;
ALTER TABLE creators DROP COLUMN intent_products;
ALTER TABLE creators DROP COLUMN intent_reason;

CREATE TABLE templates_new (
  id         INTEGER PRIMARY KEY,
  code       TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  purpose    TEXT NOT NULL CHECK (purpose IN ('opener', 'product_images', 'example')),
  stages     TEXT NOT NULL DEFAULT '[]',
  brands     TEXT NOT NULL DEFAULT '[]',
  body       TEXT NOT NULL,
  images     TEXT NOT NULL DEFAULT '[]',
  enabled    INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
INSERT INTO templates_new (id, code, name, purpose, stages, brands, body, images, enabled, created_at, updated_at)
  SELECT id, code, name, purpose,
    REPLACE(REPLACE(stages, '"已回复"', '"沟通中"'), '"有意向"', '"沟通中"'),
    brands, body, images, enabled, created_at, updated_at
  FROM templates;
DROP TABLE templates;
ALTER TABLE templates_new RENAME TO templates;

UPDATE flow_rules SET stage = '沟通中' WHERE stage IN ('已回复', '有意向');
ALTER TABLE flow_rules DROP COLUMN purpose;
