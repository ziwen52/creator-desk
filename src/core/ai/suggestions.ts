/**
 * AI 的判断（意向备注、提取到的 TK 账号 / 亚马逊主页、阶段建议、清单项）先保存为「建议」，跟这次调用绑在一起，不立即写入：
 * - 影子档只记录；草稿档等我勾选，点「发送」且文字发出后才应用勾选的，或点「只应用建议，不回复」立即应用；丢弃不改任何资料；
 * - 自动档只有没被拦截、不需要人工、置信度够时才应用，而且要等这条消息真正发出后（发出前被取消就不应用）。
 * 应用前重新检查当前阶段是否仍允许这个变化（不允许就跳过并说明）；应用的每一项都写变化记录（来源 AI，可撤销）。
 * 审核通过 / 打回 / 跳过、进产品讲解、标骗子、改政策都不会由这里发生。
 */
import { getCreator, type Creator } from '../creators'
import { STAGE, stageIs } from '../stages'
import { aiSuggestionProblem, applyAiSuggestion, fillAiFields, setIntentNote, type AiEvidence, type FlowContext } from '../flow'
import { suggestionsOf, type AiOutput } from './schema'
import type { Suggestion, SuggestionStatus } from './model'
import { validAmazonUrl, validDate, validTkAccount } from './text'

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const CHECK_LABEL: Record<string, string> = { '清单:亚马逊主页': '亚马逊主页', '清单:TK 账号': 'TK 账号', '清单:验证视频': '验证视频', '清单:报名填表': '报名填表' }

function one(id: string, kind: Suggestion['kind'], label: string, value: string, recontactOn: string | null = null): Suggestion {
  return { id, kind, label, value, recontactOn, status: 'pending', note: null }
}

/**
 * 从 AI 的输出整理出建议；明显不能执行的（格式不对、不在白名单、阶段不允许、对方新消息里没有对应的链接 / 视频）只写进 notes。
 * 只写草稿的阶段（产品讲解、待下单、已完成）不给任何建议，全部只记录。
 */
export function suggestionsFrom(c: Creator, o: AiOutput, evidence: AiEvidence): { suggestions: Suggestion[]; notes: string[] } {
  const r = collect(c, o, evidence)
  if (!stageIs(c.stage, 'aiDraftOnly')) return r
  return { suggestions: [], notes: [...r.notes, ...r.suggestions.map((x) => `「${c.stage}」只写草稿，建议只记录：${x.label}`)] }
}

function collect(c: Creator, o: AiOutput, evidence: AiEvidence): { suggestions: Suggestion[]; notes: string[] } {
  const list: Suggestion[] = []
  const notes: string[] = []
  const note = o.intent_note?.trim() || null
  if (note && note !== c.intentNote?.trim()) list.push(one('intent', 'intent', `意向备注：${note}`, note))

  const field = (kind: 'tk' | 'amazon', label: string, raw: string | null, valid: string | null, current: string | null): void => {
    if (!raw) return
    if (!valid) return void notes.push(`${label}「${raw.slice(0, 60)}」格式不对，没有建议写入`)
    if (current?.trim()) {
      if (current.trim().toLowerCase() !== valid.toLowerCase()) notes.push(`AI 提取到${label}「${valid}」，和现有的「${current}」不同，不覆盖`)
      return
    }
    list.push(one(kind, kind, `${label}：${valid}（AI 提取，待确认）`, valid))
  }
  field('tk', 'TK 账号', o.extracted.tk_account, validTkAccount(o.extracted.tk_account), c.tkAccount)
  if (o.extracted.amazon_profile_url && !evidence.link) notes.push('AI 提取到亚马逊主页，但这次对方的新消息里没有链接，只记录')
  else field('amazon', '亚马逊主页', o.extracted.amazon_profile_url, validAmazonUrl(o.extracted.amazon_profile_url), c.amazonUrl)

  const recontactOn = validDate(o.extracted.recontact_date)
  for (const s of suggestionsOf(o)) {
    const problem = aiSuggestionProblem(c, s, evidence)
    if (problem) {
      notes.push(`阶段建议「${s.slice(0, 40)}」只记录：${problem}`)
      continue
    }
    const check = CHECK_LABEL[s]
    const label = check
      ? `清单：${check} → 待审核`
      : `阶段：${c.stage} → ${s}${s === STAGE.notNow ? `（${recontactOn ?? '默认天数后'}再联系）` : ''}${s === STAGE.refused ? '（取消全部待发任务，不进黑名单）' : ''}`
    if (!list.some((x) => x.id === `stage:${s}`)) list.push(one(`stage:${s}`, 'stage', label, s, s === STAGE.notNow ? recontactOn : null))
  }
  return { suggestions: list, notes }
}

function applyOne(ctx: FlowContext, c: Creator, s: Suggestion, reason: string, evidence: AiEvidence): { status: SuggestionStatus; note: string } {
  try {
    if (s.kind === 'intent') {
      setIntentNote(ctx, c.id, s.value, 'AI')
      return { status: 'applied', note: `意向备注：${s.value}` }
    }
    if (s.kind === 'tk' || s.kind === 'amazon') {
      const r = fillAiFields(ctx, c.id, s.kind === 'tk' ? { tkAccount: s.value } : { amazonUrl: s.value }, evidence)
      return r.written.length ? { status: 'applied', note: r.written.join('；') } : { status: 'skipped', note: r.kept.join('；') || '已经有值，没有覆盖' }
    }
    const r = applyAiSuggestion(ctx, c.id, s.value, reason.slice(0, 300), { recontactOn: s.recontactOn, evidence })
    return { status: r.applied ? 'applied' : 'skipped', note: r.note }
  } catch (e) {
    return { status: 'skipped', note: `没有执行：${errText(e)}` }
  }
}

/**
 * 应用勾选的建议（ids 为 null = 全部）；没勾选的标为 discarded。只处理 pending / queued 的。
 * evidence：这次触发的对方新消息里有没有链接 / 视频（应用时再查一次，旧版本留下的草稿也一样）。
 * 返回更新后的整份建议和动作记录。
 */
export function applySuggestions(ctx: FlowContext, creatorId: number, list: Suggestion[], ids: readonly string[] | null, reason: string, evidence: AiEvidence): { suggestions: Suggestion[]; actions: string[] } {
  const actions: string[] = []
  const out: Suggestion[] = []
  for (const s of list) {
    if (s.status !== 'pending' && s.status !== 'queued') {
      out.push(s)
      continue
    }
    if (ids !== null && !ids.includes(s.id)) {
      out.push({ ...s, status: 'discarded', note: '没有勾选' })
      continue
    }
    // 每一项都重新读一次资料：前一项可能已经改了阶段
    const c = getCreator(ctx.db, creatorId)
    if (!c) {
      out.push({ ...s, status: 'skipped', note: '达人不存在' })
      continue
    }
    const r = applyOne(ctx, c, s, reason, evidence)
    out.push({ ...s, ...r })
    actions.push(r.status === 'applied' ? r.note : `跳过：${s.label}（${r.note}）`)
  }
  return { suggestions: out, actions }
}

/** 把还没应用的建议统一改成某个状态（丢弃 / 作废 / 等发出后应用） */
export function markSuggestions(list: Suggestion[], status: SuggestionStatus, note: string | null, ids: readonly string[] | null = null): Suggestion[] {
  return list.map((s) => {
    if (s.status !== 'pending' && s.status !== 'queued') return s
    if (ids !== null && !ids.includes(s.id)) return status === 'queued' ? { ...s, status: 'discarded', note: '没有勾选' } : s
    return { ...s, status, note }
  })
}

export const openSuggestions = (list: Suggestion[]): Suggestion[] => list.filter((s) => s.status === 'pending' || s.status === 'queued')
