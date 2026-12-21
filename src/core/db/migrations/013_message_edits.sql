-- 0.7.0：对方（或我）编辑过的消息：body 改成编辑后的内容，记下最后一次编辑的时间。
ALTER TABLE messages ADD COLUMN edited_at INTEGER;
