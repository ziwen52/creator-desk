/** 「发件箱」页。入参已按契约校验。 */
import type { Clock } from '../../core/clock'
import type { Db } from '../../core/db'
import { awaitingConfirm, cancelTask, confirmTask, countByStatus, listTasks, requeueTask, waitingTasks } from '../../core/outbox'
import { contract } from '../../contract'
import type { OutboxRunner } from '../outbox-runner'
import { handle } from './handle'

export function registerOutboxIpc(deps: { db: Db; clock: Clock; runner: OutboxRunner; changed: () => void }): void {
  const { db, clock, runner } = deps
  handle(contract.outbox.list, (statuses) => listTasks(db, { statuses, limit: 2000 }))
  handle(contract.outbox.status, () => ({
    counts: countByStatus(db),
    awaitingConfirm: awaitingConfirm(db, clock.now()),
    waiting: waitingTasks(db, clock.now()),
    lastTick: runner.lastTick()
  }))
  handle(contract.outbox.cancel, (taskId) => {
    const ok = cancelTask(db, clock, taskId, '我取消了')
    deps.changed()
    return ok
  })
  handle(contract.outbox.retry, (id) => {
    const ok = requeueTask(db, clock, id)
    deps.changed()
    return ok
  })
  handle(contract.outbox.confirm, (id) => {
    const ok = confirmTask(db, clock, id)
    if (ok) runner.kick()
    deps.changed()
    return ok
  })
}
