/**
 * AI 判断之后、由软件执行的操作（M4）。关口在这里再拦一次，不靠 AI 自觉：
 * - 0.7.2 硬性保护：「清单:亚马逊主页」「清单:TK 账号」要这次触发的对方新消息里确实有链接，「清单:验证视频」要确实有视频消息，否则只记录；
 *   只看消息类型，不判断内容。沟通中 → 合作准备中只在清单项真的被应用时发生，AI 不能直接建议；
 * - 阶段建议只执行白名单里的几种（暂不感兴趣 → 沟通中；推进中的任意阶段（产品讲解、待下单除外）
 *   → 暂不感兴趣 / 明确拒绝；合作准备中的清单项「到了」；已寄样 → 已收货；已收货 → 视频已发布 / 已收到反馈），其余一律只记录；
 * - 暂不感兴趣：带上 AI 给的再联系日期（没给默认 N 天后），取消待发任务；明确拒绝：取消全部待发任务、通知我，不进黑名单；
 * - 清单项的通过 / 打回 / 跳过、进入产品讲解、产品讲解 / 待下单阶段、标记骗子、合作政策都不在这里，AI 永远碰不到；
 * - 提取的 TK 账号、亚马逊主页：字段为空才写入，并标「AI 提取，待确认」；已有值不覆盖，只提示我。
 * 这些变化都写变化记录（来源 AI，可撤销）。
 */
import type { Creator } from '../creators'
import { AI_EXIT_STAGES, AI_TRANSITIONS, STAGE, stageIs, type Stage } from '../stages'
import { alert, changed, mustGetCreator, who, type FlowContext } from './context'
import { firstLink, VIDEO_TYPES } from './media-kind'
import { fieldFilled, ITEM_LABELS, itemState, markArrived, type ReceivedItem } from './checklist'
import { getFlowSettings } from './settings'
import { addLocalDays } from '../clock'
import { coopBranch, PREP_STAGE, stamp } from './stages'
import { conflictKey, conflictText, dropOlderSuggestions, itemHandled } from './stale'
import type { NewAlert } from './store'
import { changeStage, patchWithLog } from './transitions'

/** AI 可以建议的阶段变化（发给 AI 的说明和程序执行共用） */
export const AI_SUGGESTIONS = [
  STAGE.talking,
  STAGE.notNow,
  STAGE.refused,
  STAGE.received,
  STAGE.videoPosted,
  STAGE.feedback,
  '清单:亚马逊主页',
  '清单:TK 账号',
  '清单:验证视频',
  '清单:报名填表'
] as const

/** 推进中的阶段：AI 可以建议转为暂不感兴趣 / 明确拒绝（产品讲解、待下单由我人工处理，除外） */
export const isActiveForAi = (stage: string): boolean => stageIs(stage, 'aiActive')

/** 这位达人当前阶段 AI 可以建议的变化（按合作类型筛过，合作类型未定时没有收货后的两个分支；不含转为暂不感兴趣 / 明确拒绝） */
export function aiTransitionsFor(stage: string, coopType: string | null): readonly { to: Stage; hint: string }[] {
  const list = AI_TRANSITIONS[stage as Stage] ?? []
  return list.filter((t) => t.coop === undefined || t.coop === coopBranch(coopType))
}

const ITEM_OF: Record<string, ReceivedItem> = { '清单:亚马逊主页': 'amazon', '清单:TK 账号': 'tk', '清单:验证视频': 'video', '清单:报名填表': 'form' }

/** 这次触发的对方新消息里有什么（只看类型）：没有触发消息（跟进、阶段通知、我的指令）时两项都是 false */
export interface AiEvidence {
  link: boolean
  video: boolean
}
export const NO_EVIDENCE: AiEvidence = { link: false, video: false }

/** 对方的这几条消息里有没有链接、有没有视频消息 */
export function evidenceFrom(list: readonly { direction: 'in' | 'out'; type: string; text: string }[]): AiEvidence {
  const incoming = list.filter((m) => m.direction === 'in')
  return { link: incoming.some((m) => firstLink(m.text) !== null), video: incoming.some((m) => VIDEO_TYPES.includes(m.type)) }
}

/** 清单建议缺少对应类型的消息时的原因；不需要或已经有时返回 null */
function evidenceProblem(item: ReceivedItem, e: AiEvidence): string | null {
  if ((item === 'amazon' || item === 'tk') && !e.link) return '这次对方的新消息里没有链接'
  if (item === 'video' && !e.video) return '这次对方的新消息里没有视频'
  return null
}

/** 当前阶段 → 允许 AI 推进到的阶段 */
function allowedTarget(c: Creator, to: string): boolean {
  if ((AI_EXIT_STAGES as readonly string[]).includes(to) && isActiveForAi(c.stage)) return true
  return aiTransitionsFor(c.stage, c.coopType).some((t) => t.to === to)
}

/**
 * 这条建议现在能不能执行：能执行返回 null，否则返回原因。生成建议时查一次（明显不行的不给我勾选），
 * 我确认后应用前再查一次（阶段可能已经变了）。
 */
export function aiSuggestionProblem(c: Creator, suggestion: string, evidence: AiEvidence = NO_EVIDENCE): string | null {
  if (!(AI_SUGGESTIONS as readonly string[]).includes(suggestion)) return `「${suggestion.slice(0, 40)}」不在 AI 可以建议的范围`
  const item = ITEM_OF[suggestion]
  if (item) {
    const missing = evidenceProblem(item, evidence)
    if (missing) return missing
    // 规则和我手动操作一致：沟通中也可以（应用后进入合作准备中）
    if (c.stage !== PREP_STAGE && c.stage !== STAGE.talking) return `当前阶段是「${c.stage}」，清单项只在「${STAGE.talking}」和「${PREP_STAGE}」`
    const st = itemState(c, item).status
    // 已经是待审核（例如资料字段刚被填上自动变的）：这条建议等于已经做了
    if (st !== '未收到' && st !== '未填' && st !== '待审核' && st !== '待核对') return `${ITEM_LABELS[item]}现在是「${st}」`
    return null
  }
  if (suggestion === c.stage) return '已经是这个阶段'
  if (!allowedTarget(c, suggestion)) return `「${c.stage} → ${suggestion}」不在 AI 可执行的范围`
  return null
}

/** 沟通中有一项清单真的因为 AI 的建议变成待审核：进入合作准备中（和我手动通过一项一样）。返回补充说明 */
function enterPrep(ctx: FlowContext, id: number, item: ReceivedItem): string {
  const c = mustGetCreator(ctx, id)
  if (c.stage !== STAGE.talking) return ''
  changeStage(ctx, c, PREP_STAGE, { reason: `AI 判断${ITEM_LABELS[item]}到了，进入合作准备中`, auto: true, undoable: true })
  return `；阶段 ${STAGE.talking} → ${PREP_STAGE}`
}

export interface AiStageResult {
  applied: boolean
  note: string
}

/** 执行一条 AI 的阶段建议；不在白名单里的只返回说明（由 ai 记进 ai_runs）。recontactOn：暂不感兴趣时 AI 给的再联系日期 */
export function applyAiSuggestion(ctx: FlowContext, id: number, suggestion: string, reason: string, opts: { recontactOn?: string | null; evidence?: AiEvidence } = {}): AiStageResult {
  const c = mustGetCreator(ctx, id)
  const problem = aiSuggestionProblem(c, suggestion, opts.evidence)
  if (problem) return { applied: false, note: `建议「${suggestion.slice(0, 40)}」没有执行：${problem}` }
  const item = ITEM_OF[suggestion]
  if (item) {
    try {
      const st = itemState(c, item).status
      // 已经是待审核：没有改动，也不推进阶段
      if (st === '待审核' || st === '待核对') return { applied: true, note: `${ITEM_LABELS[item]}已经是「${st}」` }
      markArrived(ctx, c.id, item, 'AI')
      return { applied: true, note: `${ITEM_LABELS[item]} → 待审核（AI 判断到了，可撤销）${enterPrep(ctx, c.id, item)}` }
    } catch (error) {
      return { applied: false, note: `建议「${suggestion}」没有执行：${error instanceof Error ? error.message : String(error)}` }
    }
  }
  const why = `AI 判断：${reason}`.slice(0, 500)
  if (suggestion === STAGE.notNow) {
    const date = opts.recontactOn && /^\d{4}-\d{2}-\d{2}$/.test(opts.recontactOn) ? opts.recontactOn : addLocalDays(ctx.clock.now(), getFlowSettings(ctx.db).recontactDays)
    changeStage(ctx, c, suggestion, { reason: `${why}；${date} 再联系`, auto: true, undoable: true, cancel: 'all', patch: { recontactOn: date } })
    return { applied: true, note: `阶段 ${c.stage} → 暂不感兴趣，${date} 再联系（AI，可撤销）` }
  }
  if (suggestion === STAGE.refused) {
    changeStage(ctx, c, suggestion, { reason: why, auto: true, undoable: true, cancel: 'all' })
    alert(ctx, {
      key: `refused:${c.id}:${stamp(ctx.clock.now())}`,
      creatorId: c.id,
      kind: 'ai',
      title: `${who(c)}：AI 判断明确拒绝`,
      body: `已改为明确拒绝并取消全部待发任务（没有加入黑名单，可撤销）。${reason ? `理由：${reason}` : ''}`.slice(0, 500)
    })
    return { applied: true, note: `阶段 ${c.stage} → 明确拒绝，已取消全部待发任务、通知我（AI，可撤销，不进黑名单）` }
  }
  changeStage(ctx, c, suggestion, { reason: why, auto: true, undoable: true })
  return { applied: true, note: `阶段 ${c.stage} → ${suggestion}（AI，可撤销）` }
}

export interface ExtractedFields {
  tkAccount?: string | null
  amazonUrl?: string | null
}

/**
 * 写入 AI 提取的资料（格式已由 ai 校验）。返回写入了哪些、哪些因为已有值没写。
 * 写了哪个字段，清单里对应的那一项就等我审核。对方新消息里没有链接时：不写亚马逊主页；TK 账号可以写（对方可能只打了账号名），
 * 但阶段不动（沟通中 → 合作准备中仍要有链接）。
 */
export function fillAiFields(ctx: FlowContext, id: number, fields: ExtractedFields, evidence: AiEvidence = NO_EVIDENCE): { written: string[]; kept: string[] } {
  let c = mustGetCreator(ctx, id)
  const written: string[] = []
  const kept: string[] = []
  const filled: ('amazon' | 'tk')[] = []
  const conflicts: { item: 'amazon' | 'tk'; text: string }[] = []
  const one = (item: 'amazon' | 'tk', value: string | null | undefined, current: string | null, patch: () => Parameters<typeof patchWithLog>[2]): void => {
    const label = ITEM_LABELS[item]
    if (!value) return
    if (current?.trim()) {
      if (current.trim().toLowerCase() === value.toLowerCase()) return
      const text = conflictText(item, value, current)
      kept.push(text)
      // 这一项我已经通过 / 跳过了：只写进 AI 记录，不再请我确认
      if (!itemHandled(c, item, ctx.clock.now())) conflicts.push({ item, text })
      return
    }
    c = patchWithLog(ctx, c, patch(), { kind: 'checklist', from: `${label}：空`, to: `${label}：${value}`, reason: 'AI 提取，待确认', auto: true, undoable: true })
    written.push(`${label}：${value}（AI 提取，待确认）`)
    filled.push(item)
  }
  one('tk', fields.tkAccount, c.tkAccount, () => ({ tkAccount: fields.tkAccount!, tkAccountAi: true }))
  if (fields.amazonUrl && !evidence.link) kept.push(`亚马逊主页：${evidenceProblem('amazon', evidence)}，没有写入`)
  else one('amazon', fields.amazonUrl, c.amazonUrl, () => ({ amazonUrl: fields.amazonUrl!, amazonUrlAi: true }))
  for (const item of filled) if (fieldFilled(ctx, c.id, item, 'AI') && evidence.link) enterPrep(ctx, c.id, item)
  // 每个字段一条，处理了哪个字段哪条就消失
  for (const x of conflicts) {
    const a = alert(ctx, { key: conflictKey(x.item, c.id, ctx.clock.now().toString(36)), creatorId: c.id, kind: 'ai', title: `${who(c)}：AI 提取的资料和现有的不同`, body: x.text })
    if (a) dropOlderSuggestions(ctx, a)
  }
  changed(ctx)
  return { written, kept }
}

/** 给我的通知（ai 模块用；通知里不放号码和消息内容） */
export function notifyMe(ctx: FlowContext, a: Omit<NewAlert, 'kind'> & { kind?: NewAlert['kind'] }): void {
  if (alert(ctx, { ...a, kind: a.kind ?? 'ai' })) changed(ctx)
}
