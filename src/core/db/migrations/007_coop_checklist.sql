-- 007: M3.1 合作清单。
-- 资料收集中 / 待定政策 / 待验证视频 / 待审核视频 / 待填表 / 待确认填表 六个阶段合并为「合作准备中」，
-- 改用四项清单：亚马逊主页 + TK 账号、合作政策、验证视频、报名填表（顺序不限，由我审核）。
-- creators（归 creators）新增清单字段；旧的 video_received_at / video_review / video_review_note / form_confirmed 迁移后不再使用。
-- flow_rules（归 flow）重建以允许新的触发条件 review_due（清单项待审核）。
-- outbox（归 outbox）新增 meta（JSON，如停留提醒时「还缺哪几项」，留给 M4 传给 AI）。

-- 清单状态：
--   亚马逊主页 / 验证视频：未收到 / 待审核 / 通过 / 跳过（打回后回到未收到，原因记在备注）
--   报名填表：未填 / 待核对 / 通过 / 跳过（打回后回到未填）
--   合作政策：看 policy 有没有填（未定 / 已定），policy_at 是最后一次填写的时间
ALTER TABLE creators ADD COLUMN profile_status TEXT NOT NULL DEFAULT '未收到' CHECK (profile_status IN ('未收到', '待审核', '通过', '跳过'));
ALTER TABLE creators ADD COLUMN profile_note TEXT;
ALTER TABLE creators ADD COLUMN profile_at INTEGER;
ALTER TABLE creators ADD COLUMN policy_at INTEGER;
ALTER TABLE creators ADD COLUMN video_status TEXT NOT NULL DEFAULT '未收到' CHECK (video_status IN ('未收到', '待审核', '通过', '跳过'));
ALTER TABLE creators ADD COLUMN video_note TEXT;
ALTER TABLE creators ADD COLUMN video_at INTEGER;
ALTER TABLE creators ADD COLUMN form_status TEXT NOT NULL DEFAULT '未填' CHECK (form_status IN ('未填', '待核对', '通过', '跳过'));
ALTER TABLE creators ADD COLUMN form_note TEXT;
ALTER TABLE creators ADD COLUMN form_at INTEGER;

-- 1. 六个旧阶段：按原阶段和已有的审核记录设清单状态
UPDATE creators SET
  profile_status = CASE
    WHEN stage = '资料收集中' THEN CASE WHEN amazon_url IS NOT NULL AND tk_account IS NOT NULL THEN '待审核' ELSE '未收到' END
    ELSE '通过' END,
  profile_at = stage_updated_at,
  video_status = CASE
    WHEN stage = '待审核视频' THEN '待审核'
    WHEN stage IN ('待填表', '待确认填表') THEN '通过'
    ELSE '未收到' END,
  video_note = CASE
    WHEN stage = '待验证视频' AND video_review = '打回' THEN '打回：' || COALESCE(video_review_note, '')
    WHEN stage IN ('待填表', '待确认填表') THEN video_review_note
    ELSE NULL END,
  video_at = CASE
    WHEN stage IN ('待审核视频', '待填表', '待确认填表') THEN COALESCE(video_received_at, stage_updated_at)
    WHEN stage = '待验证视频' AND video_review = '打回' THEN stage_updated_at
    ELSE NULL END,
  form_status = CASE WHEN stage = '待确认填表' THEN '待核对' ELSE '未填' END,
  form_at = CASE WHEN stage = '待确认填表' THEN stage_updated_at ELSE NULL END
WHERE stage IN ('资料收集中', '待定政策', '待验证视频', '待审核视频', '待填表', '待确认填表');

-- 2. 已经过了这几步的达人：按已有记录补上
UPDATE creators SET
  profile_status = CASE WHEN amazon_url IS NOT NULL THEN '通过' ELSE profile_status END,
  video_status = CASE WHEN video_review = '通过' THEN '通过' ELSE video_status END,
  video_at = CASE WHEN video_review = '通过' THEN COALESCE(video_received_at, stage_updated_at) ELSE video_at END,
  form_status = CASE WHEN form_confirmed = 1 THEN '通过' ELSE form_status END
WHERE stage NOT IN ('资料收集中', '待定政策', '待验证视频', '待审核视频', '待填表', '待确认填表');

UPDATE creators SET policy_at = COALESCE(stage_updated_at, created_at) WHERE policy IS NOT NULL AND policy != '';

-- 3. 阶段记录里注明迁移；取消这些达人还没发的流程任务（旧阶段的提醒、进入阶段的话术）
INSERT INTO flow_log (creator_id, at, kind, from_value, to_value, reason, auto)
SELECT id, CAST(strftime('%s', 'now') AS INTEGER) * 1000, 'stage', stage, '合作准备中', '迁移：原「' || stage || '」阶段合并为合作准备中', 1
FROM creators WHERE stage IN ('资料收集中', '待定政策', '待验证视频', '待审核视频', '待填表', '待确认填表');

UPDATE outbox SET status = 'cancelled', reason = '迁移：阶段合并为合作准备中', updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE status = 'pending'
  AND creator_id IN (SELECT id FROM creators WHERE stage IN ('资料收集中', '待定政策', '待验证视频', '待审核视频', '待填表', '待确认填表'))
  AND (task_key LIKE 'remind:%' OR task_key LIKE 'notify:%' OR task_key LIKE 'enter:%' OR task_key LIKE 'confirm:%');

UPDATE creators SET stage = '合作准备中'
WHERE stage IN ('资料收集中', '待定政策', '待验证视频', '待审核视频', '待填表', '待确认填表');

-- 4. 关口审核、草稿、核对填表的旧通知关掉（「等你审核」改为按清单项计算）
UPDATE flow_alerts SET done_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE done_at IS NULL AND kind IN ('review', 'draft', 'check_form');

-- 5. 话术的适用阶段
UPDATE templates SET stages = (
  SELECT json_group_array(DISTINCT CASE WHEN value IN ('资料收集中', '待定政策', '待验证视频', '待审核视频', '待填表', '待确认填表') THEN '合作准备中' ELSE value END)
  FROM json_each(templates.stages)
)
WHERE EXISTS (
  SELECT 1 FROM json_each(templates.stages) WHERE value IN ('资料收集中', '待定政策', '待验证视频', '待审核视频', '待填表', '待确认填表')
);

-- 6. 流程规则：重建表（新增触发条件 review_due），去掉六个旧阶段的规则，已写过默认规则的补上合作准备中的默认规则。
--    purpose 为空的「给达人发话术」= 按缺项选话术（缺亚马逊主页 → 索取资料，缺验证视频 → 索取验证视频，缺填表 → 发送填表链接）。
CREATE TABLE flow_rules_new (
  id           INTEGER PRIMARY KEY,
  coop_type    TEXT,
  stage        TEXT NOT NULL,
  trigger      TEXT NOT NULL CHECK (trigger IN ('no_reply', 'stay', 'recontact_due', 'review_due')),
  wait_minutes INTEGER NOT NULL CHECK (wait_minutes >= 0),
  round        INTEGER NOT NULL CHECK (round >= 1),
  action       TEXT NOT NULL CHECK (action IN ('send', 'remind_me')),
  purpose      TEXT,
  enabled      INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
) STRICT;
INSERT INTO flow_rules_new
SELECT id, coop_type, stage, trigger, wait_minutes, round, action, purpose, enabled, created_at, updated_at FROM flow_rules
WHERE stage NOT IN ('资料收集中', '待定政策', '待验证视频', '待审核视频', '待填表', '待确认填表');
DROP TABLE flow_rules;
ALTER TABLE flow_rules_new RENAME TO flow_rules;

INSERT INTO flow_rules (coop_type, stage, trigger, wait_minutes, round, action, purpose, enabled, created_at, updated_at)
SELECT NULL, '合作准备中', t.trigger, t.wait, t.round, t.action, NULL, 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM (
  SELECT 'stay' AS trigger, 2880 AS wait, 1 AS round, 'send' AS action
  UNION ALL SELECT 'stay', 2880, 2, 'send'
  UNION ALL SELECT 'review_due', 720, 1, 'remind_me'
) AS t
WHERE EXISTS (SELECT 1 FROM settings WHERE key = 'flow.rulesSeeded');

-- 7. 发件箱任务的附加信息
ALTER TABLE outbox ADD COLUMN meta TEXT;
