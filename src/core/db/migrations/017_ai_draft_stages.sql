-- 0.7.2：「AI 可处理的阶段」可以勾选产品讲解、待下单、已完成（勾了也只写草稿），默认勾上。
-- settings 表归 db；这里只往 AI 设置（ai.settings）已经存过的 allowedStages 里补上这三个阶段，没存过的用默认值。
UPDATE settings SET value = json_insert(value, '$.allowedStages[#]', '产品讲解')
  WHERE key = 'ai.settings' AND json_valid(value) AND json_type(value, '$.allowedStages') = 'array'
    AND NOT EXISTS (SELECT 1 FROM json_each(settings.value, '$.allowedStages') AS s WHERE s.value = '产品讲解');
UPDATE settings SET value = json_insert(value, '$.allowedStages[#]', '待下单')
  WHERE key = 'ai.settings' AND json_valid(value) AND json_type(value, '$.allowedStages') = 'array'
    AND NOT EXISTS (SELECT 1 FROM json_each(settings.value, '$.allowedStages') AS s WHERE s.value = '待下单');
UPDATE settings SET value = json_insert(value, '$.allowedStages[#]', '已完成')
  WHERE key = 'ai.settings' AND json_valid(value) AND json_type(value, '$.allowedStages') = 'array'
    AND NOT EXISTS (SELECT 1 FROM json_each(settings.value, '$.allowedStages') AS s WHERE s.value = '已完成');
