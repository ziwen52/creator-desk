/** AI 订阅下层事件（在流程引擎之后订阅）：新消息、编辑消息、图片下载完成、发件箱发出、达人资料变化。 */
import type { EventBus } from '../events'
import type { AiService } from './service'

const errText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** AI 订阅下层事件（在流程引擎之后订阅）；出错只记日志，不影响消息入库和发送 */
export function subscribeAi(events: EventBus, service: AiService): () => void {
  const offs = [
    events.on('message.stored', ({ msg, capturedBy }) => {
      try {
        service.onIncoming(msg, capturedBy)
      } catch (error) {
        console.warn('[ai] 处理新消息出错：', errText(error))
      }
    }),
    events.on('message.edited', ({ msg, capturedBy }) => {
      try {
        service.onEdited(msg, capturedBy)
      } catch (error) {
        console.warn('[ai] 处理编辑消息出错：', errText(error))
      }
    }),
    events.on('media.ready', ({ msg }) => {
      service.onMediaReady(msg).catch((error: unknown) => console.warn('[ai] 看图出错：', errText(error)))
    }),
    events.on('outbox.sent', ({ task }) => {
      try {
        service.onSent(task)
      } catch (error) {
        console.warn('[ai] 应用草稿建议出错：', errText(error))
      }
    }),
    events.on('creator.changed', ({ after }) => {
      try {
        service.onCreatorChanged(after.id)
      } catch (error) {
        console.warn('[ai] 核对草稿建议出错：', errText(error))
      }
    })
  ]
  return () => offs.forEach((off) => off())
}
