/** outbox：发件箱。全应用唯一可以调用 connection 发送函数的模块；其他模块要发消息只能往这里加任务。outbox 表归本模块所有。 */
import { emergencyStop, isStopped } from '../safety'
import { createSender, type Sender, type SenderOptions } from './sender'

export {
  awaitingConfirm,
  waitingTasks,
  confirmedAt,
  confirmTask,
  cancelPendingFor,
  moveTasks,
  cancelTask,
  countByStatus,
  enqueue,
  enqueueOrSkip,
  recordSkipped,
  isStepTask,
  openerTaskFor,
  getTask,
  getTaskByKey,
  isExplicitKey,
  kindOfKey,
  listTasks,
  newTaskSchema,
  requeueTask,
  TASK_STATUS_LABELS,
  TASK_STATUSES,
  tasksByKeyPrefix,
  tasksOfCreator,
  templateTaskFor,
  type NewTask,
  type OutboxTask,
  type SendMode,
  type TaskKind,
  type TaskStatus
} from './store'
export { EXPIRE_AFTER_MS, isReplyTask, REPLY_WINDOW_MS, MAX_ATTEMPTS, UNCONFIRMED_WAIT_MS, NOT_REGISTERED_REASON, NEVER_SEND_STAGES, type Notice, type SenderOptions, type TickOutcome, type TickResult } from './sender'
export { initialParts, isPartial, matchUnsent, partLabel, partsSentCount, type Part, type PartState } from './parts'
export type { OpenerResult } from './model'
export {
  DEFAULT_NAME_KEY,
  DEFAULT_OUTBOX_SETTINGS,
  getOutboxSettings,
  MAX_EXPIRE_HOURS,
  OUTBOX_SETTINGS,
  outboxSettingsProblems,
  saveOutboxSettings,
  type OutboxSettings
} from './settings'
export { estimateNextSend, type NextSend } from './estimate'
export {
  outboxSettingsSchema,
  outboxTaskSchema,
  SEND_MODES,
  type OutboxStatusView,
  type SendSettingsPatch,
  type SendSettingsView
} from './model'

export interface Outbox extends Sender {
  /** 订阅连接事件：被封禁（急停）、连上后核对发送中的任务。 */
  start(): void
  stop(): void
}

export function createOutbox(opts: SenderOptions): Outbox {
  const sender = createSender(opts)
  const unsubscribers: (() => void)[] = []
  return {
    ...sender,
    start() {
      if (unsubscribers.length > 0) return
      unsubscribers.push(
        opts.connection.onStatus((info) => {
          if (info.status === 'banned' && !isStopped(opts.db)) {
            emergencyStop(opts.db, opts.clock, 'WhatsApp 账号被封禁')
            opts.notify?.({ level: 'error', title: '已急停：WhatsApp 账号被封禁', body: '发件箱已停止发送。' })
            opts.onChange?.()
          }
        })
      )
    },
    stop() {
      while (unsubscribers.length > 0) unsubscribers.pop()!()
    }
  }
}

export { ownTaskForMessage } from './store'
export { ATTEMPT_WINDOW_MS, ownsMessage } from './parts'
