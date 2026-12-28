/**
 * 「号码待解析」的记录：主动联系、只显示为 LID 的陌生号码先用 LID 对话标识建档。
 * 换算出手机号后（messages 的 onPhoneResolved）：
 * - 没有同号记录 → 把这条记录的号码改成手机号；
 * - 已有同号记录 → 合并进那条记录（变化记录、通知、发件箱任务一起移过去），删掉 LID 那条，不新建。
 * 消息本身由 messages 按对话补上手机号，两边的消息自然归到同一个号码下。
 */
import { deleteCreators, getCreator, getCreatorByPhone, isCoopUndecided, resolveCreatorPhone, updateCreators, type Creator, type CreatorPatch } from '../creators'
import { moveTasks } from '../outbox'
import { changed, type FlowContext } from './context'
import { settleSuggestions } from './stale'
import { addIgnored, addLog, isIgnored, moveFlowData } from './store'
import { cancelFlowTasks, changeStage } from './transitions'
import { STAGE } from '../stages'

/** 合并时，目标记录为空的这些字段从 LID 记录补上 */
const FILL_FIELDS = ['name', 'tkAccount', 'amazonUrl', 'policy', 'policyAt', 'intentNote', 'intentSource', 'intentUpdatedAt', 'brand', 'note'] as const
/** 合作清单：目标记录这一项还没动过（未收到 / 未填）时，用 LID 记录的状态 */
const CHECK_FIELDS = [
  ['amazonStatus', 'amazonNote', 'amazonAt', '未收到'],
  ['tkStatus', 'tkNote', 'tkAt', '未收到'],
  ['videoStatus', 'videoNote', 'videoAt', '未收到'],
  ['formStatus', 'formNote', 'formAt', '未填']
] as const

function fillPatch(target: Creator, from: Creator): CreatorPatch {
  const patch: Record<string, unknown> = {}
  for (const f of FILL_FIELDS) {
    const t = target[f as keyof Creator]
    const v = from[f as keyof Creator]
    if ((t === null || t === '') && v !== null && v !== '') patch[f] = v
  }
  if (isCoopUndecided(target.coopType) && !isCoopUndecided(from.coopType)) patch.coopType = from.coopType
  // 目标记录还没联系过（或标了未注册）：采用另一条记录走到的阶段（对方是主动来联系的）；「未注册」说的是那边的号码，不带过来
  const untouched = (s: string): boolean => s === STAGE.uncontacted || s === STAGE.notRegistered
  if (untouched(target.stage) && !untouched(from.stage)) {
    patch.stage = from.stage
    patch.source = target.source ?? from.source
  }
  if (from.takeoverUntil !== null && (target.takeoverUntil ?? 0) < from.takeoverUntil) patch.takeoverUntil = from.takeoverUntil
  for (const [st, note, at, empty] of CHECK_FIELDS) {
    if (target[st] === empty && from[st] !== empty) Object.assign(patch, { [st]: from[st], [note]: from[note], [at]: from[at] })
  }
  return patch as CreatorPatch
}

/**
 * 把 from 这条记录合并进 target（号码 phone）：变化记录、通知、发件箱任务（含已发记录）、AI 记录移过去，
 * target 为空的资料字段从 from 补上，删掉 from。调用方负责事务和消息归属。
 */
export function mergeCreatorInto(ctx: FlowContext, from: Creator, target: Creator, phone: string, reason: string): Creator {
  moveFlowData(ctx.db, from.id, target.id)
  moveTasks(ctx.db, from.id, target.id, phone)
  ctx.ai?.onMerge?.(from.id, target.id)
  const patch = fillPatch(target, from)
  deleteCreators(ctx.db, [from.id])
  if (Object.keys(patch).length > 0) updateCreators(ctx.db, ctx.clock, [target.id], patch)
  addLog(ctx.db, ctx.clock, { creatorId: target.id, kind: 'merge', from: from.phone, to: phone, reason, auto: true })
  // 两边的建议并到一起了：过时的、重复的作废
  settleSuggestions(ctx, target.id)
  return getCreator(ctx.db, target.id)!
}

/** 一个 LID 对话换算出了手机号。返回合并后的记录（没有「号码待解析」的记录时返回 null）。 */
export function resolvePendingPhone(ctx: FlowContext, chatId: string, phone: string): Creator | null {
  const pending = getCreatorByPhone(ctx.db, chatId)
  if (isIgnored(ctx.db, chatId)) addIgnored(ctx.db, ctx.clock, phone, `由 ${chatId} 换算`)
  if (!pending || !pending.phonePending) return null
  const existing = getCreatorByPhone(ctx.db, phone)
  let result: Creator
  ctx.db.transaction(() => {
    if (!existing) {
      result = resolveCreatorPhone(ctx.db, ctx.clock, pending.id, phone)
      moveTasks(ctx.db, pending.id, pending.id, phone)
      addLog(ctx.db, ctx.clock, { creatorId: pending.id, kind: 'merge', from: chatId, to: phone, reason: '号码已解析，改为手机号', auto: true })
      return
    }
    result = mergeCreatorInto(ctx, pending, existing, phone, `号码已解析，合并了号码待解析的记录（那边的阶段：${pending.stage}）`)
    // LID 那边收到的是这位达人的回复：照常取消还没发的跟进，已建联的转为沟通中
    cancelFlowTasks(ctx, existing.id, '达人回复了')
    if (result.stage === STAGE.connected && !result.fromHistory && !result.blacklisted) result = changeStage(ctx, result, STAGE.talking, { reason: '达人回复了（号码解析后合并）', auto: true })
  })()
  changed(ctx)
  return result!
}
