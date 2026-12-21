-- 0.7.0：待办跟着我的动作变（flow_todo 归 flow）。
-- dismissed_at：我点了「不用回复」的时间（这之前的新回复不再列出；对方再发消息照常出现）；
-- snooze_until：「稍后提醒」到什么时候（到点前这位达人不出现在待办和「下一个」里，到点提醒一次）。
CREATE TABLE flow_todo (
  creator_id   INTEGER PRIMARY KEY NOT NULL,
  dismissed_at INTEGER,
  snooze_until INTEGER
) STRICT;
