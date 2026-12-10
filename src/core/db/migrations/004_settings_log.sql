-- 设置修改记录：每次修改设置都记下改了什么、从多少改成多少。settings_log 表归 db 模块所有。
CREATE TABLE settings_log (
  id        INTEGER PRIMARY KEY,
  at        INTEGER NOT NULL,
  scope     TEXT NOT NULL,
  field     TEXT NOT NULL,
  label     TEXT NOT NULL,
  old_value TEXT NOT NULL,
  new_value TEXT NOT NULL
) STRICT;

CREATE INDEX settings_log_time ON settings_log (at);
