/**
 * 事件总线：下层通知上层「发生了什么」用（只通知、不要返回值）。事件名和内容类型都集中在 CoreEvents 里。
 * 需要返回值的回调（如 AI 的 stageNotice、发送前检查 preSendCheck）仍是注入的接口，不走总线。
 *
 * 处理顺序 = 订阅顺序：下层先订阅（flow 在 ai 之前），新消息先交给流程建档、推进，再交给 AI。
 * 某个处理函数抛错时，错误抛给发事件的一方，后面的处理函数不再调用（和以前直接调用一致）；
 * 不想影响别人的订阅者自己 try/catch（见 ai 的 subscribeAi）。
 */
import type { Creator } from '../creators/model'
import type { CapturedBy, InboundMessage, StoredMessage } from '../messages/model'
import type { OutboxTask } from '../outbox/model'

export interface CoreEvents {
  /** 一条新消息入库（实时和补抓都会；重复的不发）。只有 LID 的消息 phone 为 null，换算成功后另发 phone.resolved */
  'message.stored': { msg: InboundMessage; capturedBy: CapturedBy }
  /** 一条已入库的消息被编辑了（msg 是更新后的记录）：当作对方的一次新动作 */
  'message.edited': { msg: StoredMessage; capturedBy: CapturedBy }
  /** 一个 LID 对话换算出了手机号 */
  'phone.resolved': { chatId: string; phone: string }
  /** 对方发来的一张图片下载完成（ai 识别） */
  'media.ready': { msg: StoredMessage }
  /** 发件箱发出了一条任务（含人工确认发出） */
  'outbox.sent': { task: OutboxTask }
  /** 一条任务因为号码没有注册 WhatsApp 发送失败 */
  'outbox.not_registered': { task: OutboxTask }
  /** 达人的资料、清单或阶段被改了（不管从哪里改的）。在修改的同一个事务里同步发 */
  'creator.changed': { before: Creator; after: Creator }
}

export type CoreEventName = keyof CoreEvents

export interface EventBus {
  /** 订阅，返回取消订阅函数 */
  on<K extends CoreEventName>(name: K, handler: (payload: CoreEvents[K]) => void): () => void
  emit<K extends CoreEventName>(name: K, payload: CoreEvents[K]): void
}

export function createEventBus(): EventBus {
  const handlers = new Map<CoreEventName, ((payload: never) => void)[]>()
  return {
    on(name, handler) {
      const list = handlers.get(name) ?? []
      list.push(handler as (payload: never) => void)
      handlers.set(name, list)
      return () => {
        const i = list.indexOf(handler as (payload: never) => void)
        if (i >= 0) list.splice(i, 1)
      }
    },
    emit(name, payload) {
      for (const h of [...(handlers.get(name) ?? [])]) (h as (p: typeof payload) => void)(payload)
    }
  }
}
