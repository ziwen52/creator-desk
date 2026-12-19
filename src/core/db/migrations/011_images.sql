-- v0.6.2 看图：对方发来的图片下载到数据目录 media/，每张图只识别一次，描述存在这条消息上。
-- media_status：pending 等下载 / ok 已下载 / skipped 不下载（超过 7 天、超过 10MB）/ failed 下载失败 / expired 到期已清理
-- vision_status：pending 等识别 / done 已识别 / failed 识别失败 / unsupported 没有能看图的适配器 / off 识别图片已关闭 / limit 达到每日上限 / none 不识别（不是达人等）
ALTER TABLE messages ADD COLUMN media_file TEXT;
ALTER TABLE messages ADD COLUMN media_status TEXT;
ALTER TABLE messages ADD COLUMN media_error TEXT;
ALTER TABLE messages ADD COLUMN media_size INTEGER;
ALTER TABLE messages ADD COLUMN vision_status TEXT;
ALTER TABLE messages ADD COLUMN vision_desc TEXT;
ALTER TABLE messages ADD COLUMN vision_text TEXT;
ALTER TABLE messages ADD COLUMN vision_kind TEXT;
ALTER TABLE messages ADD COLUMN vision_at INTEGER;

CREATE INDEX messages_media_status ON messages (media_status) WHERE media_status IS NOT NULL;
