-- 0.7.3：清单的「亚马逊主页 + TK 账号」拆成两项，各自有状态、备注、时间；合作类型不再默认 TK 视频。

-- 1. 拆项：原来的状态同时复制给两项；TK 账号是空的，TK 账号这一项设为未收到。
ALTER TABLE creators ADD COLUMN amazon_status TEXT NOT NULL DEFAULT '未收到' CHECK (amazon_status IN ('未收到', '待审核', '通过', '跳过'));
ALTER TABLE creators ADD COLUMN amazon_note TEXT;
ALTER TABLE creators ADD COLUMN amazon_at INTEGER;
ALTER TABLE creators ADD COLUMN tk_status TEXT NOT NULL DEFAULT '未收到' CHECK (tk_status IN ('未收到', '待审核', '通过', '跳过'));
ALTER TABLE creators ADD COLUMN tk_note TEXT;
ALTER TABLE creators ADD COLUMN tk_at INTEGER;

UPDATE creators SET amazon_status = profile_status, amazon_note = profile_note, amazon_at = profile_at;
UPDATE creators SET tk_status = profile_status, tk_note = profile_note, tk_at = profile_at
WHERE tk_account IS NOT NULL AND trim(tk_account) != '';

-- 2. 变化记录里的撤销内容也按两项写，否则升级前的记录撤销时会报错
UPDATE flow_log SET undo = json_set(undo,
  '$.tkStatus', json_extract(undo, '$.profileStatus'),
  '$.tkNote', json_extract(undo, '$.profileNote'),
  '$.tkAt', json_extract(undo, '$.profileAt'))
WHERE undo IS NOT NULL AND json_type(undo, '$.profileStatus') IS NOT NULL
  AND creator_id IN (SELECT id FROM creators WHERE tk_account IS NOT NULL AND trim(tk_account) != '');
UPDATE flow_log SET undo = json_remove(json_set(undo,
  '$.amazonStatus', json_extract(undo, '$.profileStatus'),
  '$.amazonNote', json_extract(undo, '$.profileNote'),
  '$.amazonAt', json_extract(undo, '$.profileAt')), '$.profileStatus', '$.profileNote', '$.profileAt')
WHERE undo IS NOT NULL AND json_type(undo, '$.profileStatus') IS NOT NULL;

-- 3. 已经提醒过「待审核太久」的：两项都算提醒过，升级后不重复提醒
INSERT OR IGNORE INTO flow_alerts (key, creator_id, kind, title, body, created_at, done_at)
SELECT replace(key, ':review:profile:', ':review:tk:'), creator_id, kind, title, body, created_at, COALESCE(done_at, created_at)
FROM flow_alerts WHERE key LIKE 'notify:%:review:profile:%';
UPDATE flow_alerts SET key = replace(key, ':review:profile:', ':review:amazon:') WHERE key LIKE 'notify:%:review:profile:%';

ALTER TABLE creators DROP COLUMN profile_status;
ALTER TABLE creators DROP COLUMN profile_note;
ALTER TABLE creators DROP COLUMN profile_at;

-- 4. 合作类型为空的变成「未定」；填过的（TK 视频、TK 直播、其他……）保留原值
UPDATE creators SET coop_type = '未定' WHERE coop_type IS NULL OR trim(coop_type) = '';
