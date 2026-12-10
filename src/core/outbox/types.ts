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
  | 'awaiting_manual'
  | 'idle'
  | 'waiting'
  | 'sent'
  | 'presented'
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
  /** 人工确认模式：打开对话、填好内容，等我按发送 */
  presentManual?: (task: OutboxTask) => Promise<void>
  onChange?: () => void
  /** 只给测试用；不传时每次读取设置里的过期时限 */
  expireAfterMs?: number
}
