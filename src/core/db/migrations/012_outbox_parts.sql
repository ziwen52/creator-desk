-- 0.7.0：发件箱任务的文字和每张图片分别记录状态（JSON：[{type,text,name,status,waId,reason}]）。
-- 旧任务为 NULL，读取时按 body / images / parts_sent 补出来。
ALTER TABLE outbox ADD COLUMN parts TEXT;
