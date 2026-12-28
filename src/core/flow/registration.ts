/**
 * 「未注册 WhatsApp」（0.7.4）：发件箱发送失败、或打开对话时提示号码没有注册，就把达人改成这个结束状态，批量建联不再选上。
 * - 先看号码格式：存的只有 10 位（多半是美国号码缺了 +1）的不直接标，进「需要你处理」，请我检查号码格式；
 *   我确认号码没问题、重新检查仍未注册，才标；
 * - 重新检查：已注册的回到标记之前的阶段（一般是未联系），仍未注册的保持不变；改了号码后自动检查一次；
 * - 对方发来了消息：号码显然能用，转为沟通中（inbound.ts 调用）。
 * 查号码由主进程传进来（只有 outbox 能用 connection）。
 */
import { getCreator, getCreatorByPhone, listCreators, type Creator } from '../creators'
import { getSetting, setSetting, type Db } from '../db'
import { tasksOfCreator, type OutboxTask } from '../outbox'
import { STAGE } from '../stages'
import { clearAttention, needsAttention } from './attention'
import { changed, type FlowContext } from './context'
import type { FlowAlert, RecheckResult } from './model'
import { isEndStage } from './stages'
import { addLog, listLog, markAlertNotified, openAlertsOfKind } from './store'
import { changeStage } from './transitions'

/** 「可能缺了 +1」这条「需要你处理」的开头（待办据此显示「检查号码格式」） */
const PHONE_CHECK_PREFIX = '可能缺了 +1'
const PHONE_CHECK_TEXT = `${PHONE_CHECK_PREFIX}：WhatsApp 提示这个号码没有注册，而存的号码只有 10 位。请检查号码格式；号码没问题就点「号码没问题，重新检查」。`
const RECHECK_LOG = '重新检查：号码已注册 WhatsApp'
export const FIX_LOG = '检查号码格式'

export const isPhoneCheck = (a: FlowAlert): boolean => a.kind === 'attention' && a.body.startsWith(PHONE_CHECK_PREFIX)
/** 像缺了国家区号：存的只有 10 位 */
export const looksMissingCode = (phone: string): boolean => /^\d{10}$/.test(phone)
export const isNotRegisteredFailure = (t: OutboxTask): boolean => t.status === 'failed' && (t.reason ?? '').includes('未注册')

const hasPhoneCheck = (ctx: FlowContext, id: number): boolean => openAlertsOfKind(ctx.db, 'attention', id).some(isPhoneCheck)
/** 号码的问题解决了：关掉「可能缺了 +1」（别的「需要你处理」留着） */
export const clearPhoneCheck = (ctx: FlowContext, id: number): void => void (hasPhoneCheck(ctx, id) && clearAttention(ctx, id))

/** 这次未注册失败之后，号码改过或重新检查过（已注册）：这条失败不再说明问题 */
export function settledAfter(ctx: Pick<FlowContext, 'db'>, c: Creator, t: OutboxTask): boolean {
  return listLog(ctx.db, c.id, 1000).some((l) => l.kind === 'merge' && l.at >= t.updatedAt && (l.reason === RECHECK_LOG || l.reason.startsWith(FIX_LOG)))
}

export type NotRegisteredOutcome = 'marked' | 'need_check' | 'ignored'

/** 知道了这位达人的号码没有注册 WhatsApp。confirmed：我确认过号码格式没问题 */
export function handleNotRegistered(ctx: FlowContext, creatorId: number, source: string, confirmed = false): NotRegisteredOutcome {
  const c = getCreator(ctx.db, creatorId)
  if (!c || c.phonePending || c.blacklisted || isEndStage(c.stage)) return 'ignored'
  if (looksMissingCode(c.phone) && !confirmed) {
    needsAttention(ctx, c.id, PHONE_CHECK_TEXT)
    return 'need_check'
  }
  changeStage(ctx, c, STAGE.notRegistered, { reason: `${source}：号码未注册 WhatsApp`, auto: true, undoable: true, cancel: 'all' })
  clearPhoneCheck(ctx, c.id)
  return 'marked'
}

/** 发件箱因为号码未注册发送失败 */
export function handleSendNotRegistered(ctx: FlowContext, task: OutboxTask): void {
  const c = task.creatorId === null ? null : getCreator(ctx.db, task.creatorId)
  if (c && c.phone === task.phone) handleNotRegistered(ctx, c.id, '发送失败')
}

/** 打开对话时 WhatsApp 提示号码没有注册 */
export function handleOpenNotRegistered(ctx: FlowContext, phone: string): NotRegisteredOutcome {
  const c = getCreatorByPhone(ctx.db, phone)
  return c ? handleNotRegistered(ctx, c.id, '打开对话') : 'ignored'
}

/** 标成未注册之前的阶段；没有记录就是未联系 */
function stageBefore(ctx: FlowContext, c: Creator): string {
  const log = listLog(ctx.db, c.id, 1000).find((l) => l.kind === 'stage' && l.to === STAGE.notRegistered && l.undoneAt === null)
  return log?.from && !isEndStage(log.from) ? log.from : STAGE.uncontacted
}

/** 离开「未注册 WhatsApp」，回到标记之前的阶段；不在这个阶段的不动 */
export function leaveNotRegistered(ctx: FlowContext, c: Creator, reason: string): Creator {
  if (c.stage !== STAGE.notRegistered) return c
  return changeStage(ctx, c, stageBefore(ctx, c), { reason, auto: true, undoable: false })
}

export interface RecheckOptions {
  /** 我确认过号码格式没问题：10 位的也直接按结果处理 */
  confirmed?: boolean
  /** 两次查询之间等一会儿（主进程传入，避免连续查询太快） */
  pause?: () => Promise<void>
  /** 返回 true 就停下（WhatsApp 断开了），剩下的算没查成 */
  stop?: () => boolean
}

/** 重新检查这些达人的号码有没有注册 */
export async function recheckRegistration(ctx: FlowContext, check: (phone: string) => Promise<'registered' | 'not_registered'>, ids: readonly number[], o: RecheckOptions = {}): Promise<RecheckResult> {
  const r: RecheckResult = { registered: 0, unregistered: 0, needCheck: 0, failed: 0 }
  for (const [i, id] of ids.entries()) {
    const phone = getCreator(ctx.db, id)?.phone
    if (phone === undefined || o.stop?.()) {
      r.failed++
      continue
    }
    if (i > 0) await o.pause?.()
    const found = await check(phone).catch(() => null)
    const c = getCreator(ctx.db, id)
    // 查的这一会儿里达人被删了、号码改了：这次结果不算
    if (found === null || !c || c.phone !== phone) r.failed++
    else if (found === 'registered') {
      ctx.db.transaction(() => {
        addLog(ctx.db, ctx.clock, { creatorId: id, kind: 'merge', from: null, to: '已注册 WhatsApp', reason: RECHECK_LOG, auto: false })
        leaveNotRegistered(ctx, c, '重新检查：号码已注册，可以重新建联')
        clearPhoneCheck(ctx, id)
      })()
      r.registered++
    } else if (c.stage === STAGE.notRegistered) r.unregistered++
    else if (handleNotRegistered(ctx, id, '重新检查', o.confirmed) === 'need_check') r.needCheck++
    else r.unregistered++
  }
  changed(ctx)
  return r
}

const MIGRATED_KEY = 'flow.notRegisteredMigrated'
/** 旧数据还没整理过（主进程据此决定要不要先备份） */
export const needsNotRegisteredMigration = (db: Db): boolean => getSetting(db, MIGRATED_KEY) !== true

/**
 * 0.7.4 升级后做一次：发件箱里有「号码未注册」失败记录、阶段还是未联系的达人改成「未注册 WhatsApp」；缺 +1 的进「需要你处理」。
 * 只做一次（之后我手动改回未联系的不会又被改掉）。要用流程规则判断，所以不写成 SQL 迁移。以前做过返回 null。
 */
export function migrateNotRegistered(ctx: FlowContext): { marked: number; needCheck: number } | null {
  if (!needsNotRegisteredMigration(ctx.db)) return null
  // 一次可能有很多位：不逐条弹通知，也不反复提醒
  const quiet: FlowContext = { ...ctx, notify: undefined }
  const r = { marked: 0, needCheck: 0 }
  ctx.db.transaction(() => {
    for (const c of listCreators(ctx.db, { stages: [STAGE.uncontacted] })) {
      const last = tasksOfCreator(ctx.db, c.id).filter((t) => t.status !== 'cancelled').at(-1)
      if (!last || !isNotRegisteredFailure(last) || settledAfter(ctx, c, last)) continue
      const outcome = handleNotRegistered(quiet, c.id, '以前发送失败')
      if (outcome === 'marked') r.marked++
      if (outcome !== 'need_check') continue
      r.needCheck++
      for (const a of openAlertsOfKind(ctx.db, 'attention', c.id)) markAlertNotified(ctx.db, a.id, ctx.clock.now(), Number.MAX_SAFE_INTEGER)
    }
    setSetting(ctx.db, ctx.clock, MIGRATED_KEY, true)
  })()
  return r
}
