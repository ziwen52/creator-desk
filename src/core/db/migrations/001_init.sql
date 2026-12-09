-- 001: 初始结构。settings 为键值配置表，value 存 JSON 字符串。
CREATE TABLE settings (
  key        TEXT PRIMARY KEY NOT NULL,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
