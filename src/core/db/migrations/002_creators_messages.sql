-- 002: 达人（creators 归 creators 模块）和消息（messages 归 messages 模块）。
CREATE TABLE creators (
  id         INTEGER PRIMARY KEY,
  phone      TEXT NOT NULL UNIQUE,
  name       TEXT,
  created_at INTEGER NOT NULL
) STRICT;

-- 每条 WhatsApp 单聊消息一行，用 WhatsApp 消息 ID 去重。
-- chat_id 是原始对话标识（xxx@c.us 或 xxx@lid）；phone 是手机号，只拿到 LID 且换算失败时为 NULL，以后补算。
-- source：incoming 达人发来 / app 本应用发送 / manual 我在手机或网页上手动发的。
-- captured_by：live 实时事件 / catchup 补抓 / send 发送结果。
CREATE TABLE messages (
  id                    INTEGER PRIMARY KEY,
  wa_id                 TEXT NOT NULL UNIQUE,
  chat_id               TEXT NOT NULL,
  phone                 TEXT,
  direction             TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  sent_at               INTEGER NOT NULL,
  type                  TEXT NOT NULL,
  body                  TEXT NOT NULL,
  media_file_name       TEXT,
  source                TEXT NOT NULL CHECK (source IN ('incoming', 'app', 'manual')),
  template_id           INTEGER,
  outbox_task_id        INTEGER,
  captured_by           TEXT NOT NULL CHECK (captured_by IN ('live', 'catchup', 'send')),
  phone_lookup_attempts INTEGER NOT NULL DEFAULT 0,
  phone_lookup_at       INTEGER,
  created_at            INTEGER NOT NULL
) STRICT;

CREATE INDEX messages_phone_time ON messages (phone, sent_at);
CREATE INDEX messages_chat_time ON messages (chat_id, sent_at);
