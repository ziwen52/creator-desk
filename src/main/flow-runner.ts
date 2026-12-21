/**
 * 装配：流程引擎。新消息（messages 的 onStored）、发件箱发出（onSent）、每 10 分钟定时检查；新通知弹桌面通知。
 * 「需要你处理」的通知带提示音（设置里可关），每分钟检查一次要不要再提醒（30 分钟一次，最多 3 次）。
 */
import { Notification } from 'electron'
import type { Clock } from '../core/clock'
import type { Db } from '../core/db'
import { getCreator } from '../core/creators'
import { createFlowEngine, FLOW_TICK_MS, getFlowSettings, remindAttention, remindSnoozed, type FlowContext, type FlowEngine } from '../core/flow'
import { contract } from '../contract'
import type { Push } from './ipc/handle'

export interface FlowRunner {
  engine: FlowEngine
  /** IPC 里调用流程操作用的上下文 */
  ctx: FlowContext
  dispose(): void
}

export function startFlowRunner(opts: {
  db: Db
  clock: Clock
  push: Push
  show: () => void
  /** 流程有变化（托盘角标刷新用） */
  onChange?: () => void
}): FlowRunner {
  const { push } = opts
  const ctx: FlowContext = {
    db: opts.db,
    clock: opts.clock,
    random: Math.random,
    // 通知里只有称呼和阶段，不放号码和消息内容
    notify: (n) => {
      console.info(`[flow] ${n.title}`)
      if (!Notification.isSupported()) return
      // 「需要你处理」：按设置决定要不要提示音；其他通知照系统默认
      const silent = n.urgent ? !getFlowSettings(opts.db).attentionSound : undefined
      const note = new Notification({ title: n.title, body: n.body, ...(silent === undefined ? {} : { silent }) })
      // 点通知：打开窗口，切到 WhatsApp 页并在左边打开这位达人的对话
      const phone = n.creatorId === null ? null : (getCreator(opts.db, n.creatorId)?.phone ?? null)
      if (phone) {
        note.on('click', () => {
          opts.show()
          push(contract.onOpenConversation, phone)
        })
      }
      note.show()
    },
    onChange: () => {
      push(contract.flow.onChanged, undefined)
      push(contract.creators.onChanged, undefined)
      push(contract.outbox.onChanged, undefined)
      opts.onChange?.()
    }
  }
  const engine = createFlowEngine(ctx)
  const run = (): void => {
    try {
      const r = engine.tick()
      if (r.ai + r.reminded + r.toldMe > 0) console.info(`[flow] 定时检查：交给 AI ${r.ai}，提醒 ${r.reminded}，AI 没接手只通知我 ${r.toldMe}`)
    } catch (error) {
      console.warn('[flow] 定时检查出错：', error instanceof Error ? error.message : String(error))
    }
  }
  const first = setTimeout(run, 15_000)
  const timer = setInterval(run, FLOW_TICK_MS)
  const remind = setInterval(() => {
    try {
      remindAttention(ctx)
      remindSnoozed(ctx)
    } catch (error) {
      console.warn('[flow] 再提醒出错：', error instanceof Error ? error.message : String(error))
    }
  }, 60_000)
  return {
    engine,
    ctx,
    dispose() {
      clearTimeout(first)
      clearInterval(timer)
      clearInterval(remind)
      engine.dispose()
    }
  }
}
