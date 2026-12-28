/**
 * 「检查号码格式」：以前导入时没有默认国家区号，美国 10 位号码缺了开头的 1，被当成别的国家号码（开场白大量「号码未注册」）。
 * - 列出疑似缺国家区号的号码：存的是 10 位（显示为 + 后面 10 位），这 10 位当国际号码无效、补上默认区号后有效；
 * - 一键修正：改成补好的号码；已有同号记录时合并进那条（变化记录、通知、发件箱任务、消息一起移过去，不丢消息）；
 * - 修正后因「号码未注册」失败的开场白可以批量重新排队；
 * - 发送时提示未注册的 10 位号码，就算当国际号码也有效也列出来（默认不勾选），由我判断（0.7.4）。
 */
import { getCreator, getCreatorByPhone, getDefaultCountryCode, isValidInternational, listCreators, setCreatorPhone, suggestCountryFix, type Creator } from '../creators'
import { movePhone } from '../messages'
import { moveTasks, requeueTask, tasksOfCreator, type OutboxTask } from '../outbox'
import { changed, type FlowContext } from './context'
import type { PhoneFixResult, PhoneIssue } from './model'
import { mergeCreatorInto } from './resolve'
import { STAGE } from '../stages'
import { clearPhoneCheck, FIX_LOG, isNotRegisteredFailure, leaveNotRegistered, looksMissingCode } from './registration'
import { addLog } from './store'

/** 因为号码未注册失败的开场白 */
const notRegisteredOpeners = (tasks: OutboxTask[]): OutboxTask[] => tasks.filter((t) => t.kind === 'open' && isNotRegisteredFailure(t))

/** 提示过未注册：发件箱有这样的失败记录，或者已经标成未注册 */
const knownNotRegistered = (ctx: FlowContext, c: Creator): boolean => c.stage === STAGE.notRegistered || tasksOfCreator(ctx.db, c.id).some(isNotRegisteredFailure)

/** 这位达人的号码补上区号后是什么；不像缺区号的返回 null */
function fixFor(ctx: FlowContext, c: Creator, code: string): { fixed: string; ambiguous: boolean } | null {
  if (c.phonePending) return null
  const fixed = suggestCountryFix(c.phone, code)
  if (fixed) return { fixed, ambiguous: false }
  if (!code || !looksMissingCode(c.phone) || !isValidInternational(code + c.phone) || !knownNotRegistered(ctx, c)) return null
  return { fixed: code + c.phone, ambiguous: true }
}

export function phoneIssues(ctx: FlowContext): PhoneIssue[] {
  const code = getDefaultCountryCode(ctx.db)
  const out: PhoneIssue[] = []
  for (const c of listCreators(ctx.db)) {
    const fix = fixFor(ctx, c, code)
    if (!fix) continue
    const { fixed, ambiguous } = fix
    const other = getCreatorByPhone(ctx.db, fixed)
    out.push({ creatorId: c.id, name: c.name, phone: c.phone, fixed, mergeWith: other?.id ?? null, failedOpeners: notRegisteredOpeners(tasksOfCreator(ctx.db, c.id)).length, ambiguous })
  }
  return out
}

function fixOne(ctx: FlowContext, c: Creator, fixed: string): { creator: Creator; merged: boolean } {
  const other = getCreatorByPhone(ctx.db, fixed)
  clearPhoneCheck(ctx, c.id)
  movePhone(ctx.db, c.phone, fixed)
  if (other) {
    return { creator: mergeCreatorInto(ctx, c, other, fixed, `${FIX_LOG}：+${c.phone} 补上国家区号后和这条记录是同一个号码，已合并`), merged: true }
  }
  const updated = setCreatorPhone(ctx.db, ctx.clock, c.id, fixed)
  moveTasks(ctx.db, c.id, c.id, fixed)
  addLog(ctx.db, ctx.clock, { creatorId: c.id, kind: 'merge', from: c.phone, to: fixed, reason: `${FIX_LOG}：补上国家区号`, auto: false })
  // 未注册说的是旧号码：先改回来，再按新号码检查
  return { creator: leaveNotRegistered(ctx, updated, '号码改过了，按新号码重新检查'), merged: false }
}

/** 修正勾选的号码（只修正仍然疑似缺区号的）；返回修正后的达人编号，用来重新排队开场白 */
export function fixPhones(ctx: FlowContext, ids: number[]): PhoneFixResult {
  const code = getDefaultCountryCode(ctx.db)
  const result: PhoneFixResult = { fixed: 0, merged: 0, creatorIds: [], failedOpeners: 0, recheck: [] }
  ctx.db.transaction(() => {
    for (const id of ids) {
      const c = getCreator(ctx.db, id)
      const fix = c && fixFor(ctx, c, code)
      if (!c || !fix) continue
      const known = knownNotRegistered(ctx, c)
      const r = fixOne(ctx, c, fix.fixed)
      if (known && !result.recheck.includes(r.creator.id)) result.recheck.push(r.creator.id)
      result.fixed++
      if (r.merged) result.merged++
      if (!result.creatorIds.includes(r.creator.id)) result.creatorIds.push(r.creator.id)
    }
  })()
  result.failedOpeners = result.creatorIds.reduce((n, id) => n + notRegisteredOpeners(tasksOfCreator(ctx.db, id)).length, 0)
  changed(ctx)
  return result
}

/**
 * 把这些达人因「号码未注册」失败的开场白重新排队（立即发，仍走发件箱的检查和安全阀）；返回排队的条数。
 * 每位最多一条（最近的那条）；已经联系过、或者另有开场白在排队 / 已发出的不排。
 */
export function requeueNotRegistered(ctx: FlowContext, ids: number[]): number {
  let n = 0
  for (const id of ids) {
    const tasks = tasksOfCreator(ctx.db, id)
    if (getCreator(ctx.db, id)?.stage !== STAGE.uncontacted) continue
    if (tasks.some((t) => t.kind === 'open' && (t.status === 'pending' || t.status === 'sending' || t.status === 'sent'))) continue
    const last = notRegisteredOpeners(tasks).at(-1)
    if (last && requeueTask(ctx.db, ctx.clock, last.id)) n++
  }
  changed(ctx)
  return n
}
