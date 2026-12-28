import type { Clock } from '../clock'
import type { Connection } from '../connection'
import type { Db } from '../db'
import type { OutboxTask } from './store'

export interface Notice {
  level: 'info' | 'warning' | 'error'
  title: string
  body: string
}

export type TickOutcome =
  | 'busy'
  | 'stopped'
  | 'not_connected'
  | 'recovered'
  | 'idle'
  | 'waiting'
  | 'sent'
  | 'cancelled'
  | 'failed'
  | 'retry'
  | 'uncertain'

export interface TickResult {
  outcome: TickOutcome
  taskId?: number
  reason?: string
  retryAt?: number | null
}

export interface SenderOptions {
  db: Db
  clock: Clock
  connection: Connection
  /** 话术图片所在目录 */
  imagesDir: string
  random?: () => number
  notify?: (n: Notice) => void
  /** 「人工确认」的任务到时间了（每条只叫一次）：提醒我去助手栏 / 发件箱点「确认发送」 */
  onNeedConfirm?: (task: OutboxTask) => void
  onChange?: () => void
  /** 任务发出后调用（流程引擎据此推进阶段，如「再次联系」发出后回到已建联） */
  onSent?: (task: OutboxTask) => void
  /** 因为号码没有注册 WhatsApp 发送失败后调用（流程引擎据此改达人的阶段） */
  onNotRegistered?: (task: OutboxTask) => void
  /** 只给测试用；不传时每次读取设置里的过期时限 */
  expireAfterMs?: number
  /**
   * 发送前的额外检查（主进程接到 AI 上：AI 总开关、暂停 AI、人工参与）。返回取消原因，null 表示可以发。
   * 每次发送时读取，可以在创建后再设置。
   */
  preSendCheck?: (task: OutboxTask) => string | null
}
