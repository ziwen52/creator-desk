/** 「发件箱」页。入参已按契约校验。 */
import type { Clock } from '../../core/clock'
import type { Db } from '../../core/db'
import { cancelTask, countByStatus, listTasks, requeueTask } from '../../core/outbox'
import { contract } from '../../contract'
import type { OutboxRunner } from '../outbox-runner'
import { handle } from './handle'

export function registerOutboxIpc(deps: { db: Db; clock: Clock; runner: OutboxRunner; changed: () => void }): void {
  const { db, clock, runner } = deps
  handle(contract.outbox.list, (statuses) => listTasks(db, { statuses, limit: 2000 }))
  handle(contract.outbox.status, () => ({
    counts: countByStatus(db),
    awaitingManual: runner.outbox.awaitingManual(),
    lastTick: runner.lastTick()
  }))
  handle(contract.outbox.cancel, (taskId) => {
    if (runner.outbox.awaitingManual() === taskId) return runner.outbox.abandonManual('我取消了')
    const ok = cancelTask(db, clock, taskId, '我取消了')
    deps.changed()
    return ok
  })
  handle(contract.outbox.retry, (id) => {
    const ok = requeueTask(db, clock, id)
    deps.changed()
    return ok
  })
  handle(contract.outbox.manualDone, () => runner.outbox.completeManual(null))
  handle(contract.outbox.manualAbandon, () => runner.outbox.abandonManual())
}
