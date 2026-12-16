/**
 * 装配：流程引擎。新消息（messages 的 onStored）、发件箱发出（onSent）、每 10 分钟定时检查；新通知弹桌面通知。
 */
import { Notification } from 'electron'
import type { Clock } from '../core/clock'
import type { Db } from '../core/db'
import { getCreator } from '../core/creators'
import { createFlowEngine, FLOW_TICK_MS, type FlowContext, type FlowEngine } from '../core/flow'
import { IPC } from '../preload/api'

export interface FlowRunner {
  engine: FlowEngine
  /** IPC 里调用流程操作用的上下文 */
  ctx: FlowContext
  dispose(): void
}

export function startFlowRunner(opts: { db: Db; clock: Clock; push: (channel: string, data: unknown) => void; show: () => void }): FlowRunner {
  const { push } = opts
  const ctx: FlowContext = {
    db: opts.db,
    clock: opts.clock,
    random: Math.random,
    // 通知里只有称呼和阶段，不放号码和消息内容
    notify: (n) => {
      console.info(`[flow] ${n.title}`)
      if (!Notification.isSupported()) return
      const note = new Notification({ title: n.title, body: n.body })
      // 点通知：打开窗口，切到对话页并选中这位达人
      const phone = n.creatorId === null ? null : (getCreator(opts.db, n.creatorId)?.phone ?? null)
      if (phone) {
        note.on('click', () => {
          opts.show()
          push(IPC.evtNavigate, 'conversations')
          push(IPC.evtOpenConversation, phone)
        })
      }
      note.show()
    },
    onChange: () => {
      push(IPC.evtFlowChanged, null)
      push(IPC.evtCreatorsChanged, null)
      push(IPC.evtOutboxChanged, null)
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
  return {
    engine,
    ctx,
    dispose() {
      clearTimeout(first)
      clearInterval(timer)
      engine.dispose()
    }
  }
}
