/**
 * 装配：发件箱 + 安全阀。每 5 秒 tick 一次（每次最多处理一条），桌面通知，托盘急停 / 恢复。
 */
import { Notification } from 'electron'
import type { Clock } from '../core/clock'
import type { Db } from '../core/db'
import { createOutbox, type Notice, type Outbox, type OutboxTask, type TickResult } from '../core/outbox'
import { emergencyStop, isStopped, resume } from '../core/safety'
import type { OutboxStatusView } from '../core/outbox'
import { contract } from '../contract'
import type { Push } from './ipc/handle'
import type { RealConnection } from './whatsapp/real-connection'

const TICK_MS = 5_000

export interface OutboxRunner {
  outbox: Outbox
  lastTick(): OutboxStatusView['lastTick']
  /** 马上检查一次（我点了确认发送），不等下一个 5 秒 */
  kick(): void
  stop(reason: string): void
  resume(): void
  isStopped(): boolean
  /** 停止定时器和事件订阅（退出时） */
  dispose(): void
}

export function startOutboxRunner(opts: {
  db: Db
  clock: Clock
  connection: RealConnection
  imagesDir: string
  push: Push
  /** 急停状态变化（托盘菜单刷新用） */
  onStopChange: () => void
  /** 任务发出后（交给流程引擎和 AI） */
  onSent?: (task: OutboxTask) => void
  /** 因为号码未注册发送失败后（交给流程引擎） */
  onNotRegistered?: (task: OutboxTask) => void
  /** 发送前的额外检查（AI 总开关、暂停 AI、人工参与） */
  preSendCheck?: (task: OutboxTask) => string | null
}): OutboxRunner {
  const { db, clock, push } = opts
  let last: OutboxStatusView['lastTick'] = null

  const notify = (n: Notice): void => {
    // 通知里不放号码和消息内容
    console.info(`[outbox] ${n.title}`)
    if (Notification.isSupported()) new Notification({ title: n.title, body: n.body }).show()
  }
  const changed = (): void => {
    push(contract.outbox.onChanged, undefined)
    push(contract.creators.onChanged, undefined)
  }

  const outbox = createOutbox({
    db,
    clock,
    connection: opts.connection,
    imagesDir: opts.imagesDir,
    notify: (n) => {
      notify(n)
      if (n.title.startsWith('已急停')) opts.onStopChange()
    },
    onChange: changed,
    onSent: opts.onSent,
    onNotRegistered: opts.onNotRegistered,
    preSendCheck: opts.preSendCheck,
    onNeedConfirm: (task) =>
      notify({
        level: 'info',
        title: '有一条消息等你确认发送',
        body: `${task.images.length ? `文字和 ${task.images.length} 张图片` : '内容'}已经准备好，在 WhatsApp 页的助手栏或「发件箱」点「确认发送」，由软件发出。`
      })
  })
  outbox.start()

  const record = (r: TickResult): void => {
    if (r.outcome === 'busy') return
    const changedOutcome = !last || last.outcome !== r.outcome || last.reason !== (r.reason ?? null)
    last = { outcome: r.outcome, reason: r.reason ?? null, at: clock.now() }
    // 没发出时把原因写进日志（reason 里没有号码和内容）
    if (changedOutcome && r.outcome !== 'idle' && r.outcome !== 'sent') console.info(`[outbox] ${r.outcome}：${r.reason ?? ''}`)
    if (changedOutcome) push(contract.outbox.onChanged, undefined)
  }
  const tick = (): void => {
    outbox
      .tick()
      .then(record)
      .catch((error: unknown) => console.warn('[outbox] tick 出错：', error instanceof Error ? error.message : String(error)))
  }
  const timer = setInterval(tick, TICK_MS)

  return {
    outbox,
    lastTick: () => last,
    kick: tick,
    stop(reason) {
      emergencyStop(db, clock, reason)
      opts.onStopChange()
      changed()
    },
    resume() {
      resume(db, clock)
      opts.onStopChange()
      changed()
    },
    isStopped: () => isStopped(db),
    dispose() {
      clearInterval(timer)
      outbox.stop()
    }
  }
}
