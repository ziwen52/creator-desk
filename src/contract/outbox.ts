/** 「发件箱」页。 */
import { z } from 'zod'
import { TASK_STATUSES, type OutboxStatusView, type OutboxTask } from '../core/outbox/model'
import { positiveId } from './common'
import { call, event, returns } from './define'

export const outboxContract = {
  outbox: {
    list: call(z.tuple([z.array(z.enum(TASK_STATUSES)).max(5)]), returns<OutboxTask[]>()),
    status: call(z.tuple([]), returns<OutboxStatusView>()),
    cancel: call(z.tuple([positiveId]), returns<boolean>()),
    retry: call(z.tuple([positiveId]), returns<boolean>()),
    /** 人工确认：我已经在 WhatsApp 里发出了 */
    manualDone: call(z.tuple([]), returns<boolean>()),
    /** 人工确认：这条不发了 */
    manualAbandon: call(z.tuple([]), returns<boolean>()),
    onChanged: event<void>()
  }
}
