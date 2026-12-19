import { useEffect, useState } from 'react'
import type { MessageView as StoredMessage } from '../../../../preload/api'

const MEDIA_TEXT: Record<string, string> = { pending: '图片下载中…', expired: '图片已到期清理' }
const VISION_TEXT: Record<string, string> = {
  pending: '识别中…',
  failed: '识别失败，AI 暂时看不到这张图',
  unsupported: '没有能看图的适配器，AI 暂时看不到这张图',
  off: '识别图片已关闭，AI 暂时看不到这张图',
  limit: '今天看图次数已用完，AI 暂时看不到这张图'
}

/** 对方发来的图片：缩略图（点开看大图）、下载状态和 AI 看到的描述。 */
export function MessageImage({ m }: { m: StoredMessage }): React.JSX.Element | null {
  const [src, setSrc] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const file = m.media?.status === 'ok' ? m.media.file : null
  useEffect(() => {
    setSrc(null)
    if (!file) return
    let alive = true
    void window.api.messages.media(file).then((uri) => alive && setSrc(uri))
    return () => {
      alive = false
    }
  }, [file])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  if (!m.media) return null

  const v = m.vision
  const mediaNote = m.media.status === 'skipped' || m.media.status === 'failed' ? (m.media.error ?? '图片没有下载') : MEDIA_TEXT[m.media.status]
  return (
    <div className="msg-image">
      {src && (
        <button type="button" className="thumb" onClick={() => setOpen(true)} aria-label="查看大图">
          <img src={src} alt="对方发来的图片" />
        </button>
      )}
      {mediaNote && <div className="muted">{mediaNote}</div>}
      {v?.status === 'done' && v.description && (
        <div className="vision-note">
          AI 看到的{v.kind ? `（${v.kind}）` : ''}：{v.description}
          {v.text ? `；图中文字：${v.text}` : ''}
        </div>
      )}
      {v && VISION_TEXT[v.status] && <div className="muted">{VISION_TEXT[v.status]}</div>}
      {open && src && (
        <div className="lightbox" role="dialog" aria-label="大图" onClick={() => setOpen(false)}>
          <img src={src} alt="对方发来的图片（大图）" />
        </div>
      )}
    </div>
  )
}
