/**
 * 「让 AI 写」（我的临时指令）和「重新生成」。
 * - 指令：上下文和普通回复一样，再加上我的指令（标明这一条以它为准）。结果一律先变草稿，不管档位；我勾了「生成后直接发送」
 *   且没有命中拦截、也没有要我勾选的建议时才进发件箱（approved，人工参与期间照常发，发出后不算我手动发）。
 *   这是我亲自要发的消息：人工参与、暂停 AI、产品讲解 / 待下单、AI 总开关关着时都能用；骗子（黑名单）不能用；明确拒绝要我确认一次。
 *   AI 一起返回的建议照草稿流程等我勾选；指令本身不给 AI 新的权限（通过清单项、改阶段仍只能由我操作）。计入每日调用上限。
 * - 重新生成：作废这条草稿和它的建议，按原来的触发重新调用一次（原来是指令就带同一条指令），最多到草稿，计入每日上限。
 */
import { getCreator, type Creator } from '../creators'
import { stageIs } from '../stages'
import { clearAttention, NO_EVIDENCE, type FlowContext } from '../flow'
import { startOfLocalDay } from '../clock'
import { buildPrompt } from './context'
import { sendDraft, DraftError } from './drafts'
import { intercept } from './intercept'
import { callModel } from './call-model'
import { executeJob, type JobInput, type RunnerDeps } from './runner'
import { getAiSettings } from './settings'
import { callsSince, getRun, insertRun, releaseRefs, updateRun } from './store'
import { markSuggestions, suggestionsFrom } from './suggestions'
import { isMessageRef } from './triggers'
import type { InstructInput, InstructResult } from './model'

export class InstructError extends DraftError {}

/** 明确拒绝（不再发消息、但我可以确认后亲自发） */
const isRefused = (stage: string): boolean => stageIs(stage, 'neverSend') && stageIs(stage, 'refusal')

/** 这位达人现在能不能用「让 AI 写」：不能用时返回原因 */
export function instructBlock(c: Creator): string | null {
  if (c.scammer) return '已标记骗子，不能让 AI 写'
  if (c.blacklisted) return '在黑名单里，不能让 AI 写'
  if (c.phonePending) return '号码待解析（只有 LID），换算出手机号后才能发送'
  if (stageIs(c.stage, 'neverSend') && !isRefused(c.stage)) return `达人阶段是「${c.stage}」，不再发消息`
  return null
}

export async function instruct(deps: RunnerDeps, input: InstructInput): Promise<InstructResult> {
  const { ctx } = deps
  const { db, clock } = ctx
  const c = getCreator(db, input.creatorId)
  if (!c) throw new InstructError('达人不存在')
  const block = instructBlock(c)
  if (block) throw new InstructError(block)
  if (isRefused(c.stage) && !input.confirmedEnd) return { kind: 'needConfirm', message: `这位达人是「${c.stage}」，平时不再发消息。确定要让 AI 按你的指令写一条吗？` }
  const s = getAiSettings(db)
  const now = clock.now()
  if (callsSince(db, startOfLocalDay(now)) >= s.dailyCallLimit) throw new InstructError(`今天的 AI 调用已到上限（${s.dailyCallLimit} 次）`)

  const instruction = input.instruction.trim()
  const info: Record<string, unknown> = { instruction, sendNow: input.sendNow, confirmedEnd: input.confirmedEnd === true }
  const ref = `instr:${now.toString(36)}:${deps.nonce()}`
  const run = insertRun(db, clock, { creatorId: c.id, trigger: 'instruction', triggerRef: ref, refs: [ref], info, status: 'running', tier: 'draft', baselineOn: s.baselineEnabled, stage: c.stage })

  const built = buildPrompt(db, c, { primary: 'reply', instruction }, s, deps.nonce())
  updateRun(db, clock, run.id, { prompt: `${built.system}\n\n========== 用户内容 ==========\n\n${built.user}` })
  const r = await callModel(deps, s, built.system, built.user, 'reply')
  const meta = { adapter: r.res.adapter, model: r.res.model, durationMs: r.res.durationMs, tokensIn: r.res.tokensIn, tokensOut: r.res.tokensOut, rawOutput: r.raw || null }

  const c1 = getCreator(db, c.id)
  if (!c1) {
    updateRun(db, clock, run.id, { ...meta, status: 'done', outcome: 'void', error: '模型返回后取消：达人已删除' })
    throw new InstructError('达人已删除')
  }
  // 调用失败：给一张空草稿，写明原因（不进「需要你处理」：我人就在这里）
  if (!r.output) {
    const why = `AI 没有给出可用结果：${r.error ?? '调用失败'}`
    updateRun(db, clock, run.id, { ...meta, status: 'done', error: r.error, outcome: 'draft', blocked: [why], draftText: '' })
    ctx.onChange?.()
    return { kind: 'draft', runId: run.id, reasons: [why] }
  }
  const o = r.output
  const { suggestions, notes } = suggestionsFrom(c1, o, NO_EVIDENCE)
  const actions = [...notes]
  const productId = o.product_image_template_id !== null && built.productIds.includes(o.product_image_template_id) ? o.product_image_template_id : null
  if (o.product_image_template_id !== null && productId === null) actions.push(`产品图片素材 ${o.product_image_template_id} 不存在或没启用，没有发`)
  info.productImage = productId
  // 固定拦截（AI 自己的标记、白名单外链接、复读）：不直接发，只在草稿上显示原因
  const flags: string[] = []
  if (o.needs_human) flags.push(`AI 认为需要人工处理${o.needs_human_reason ? `：${o.needs_human_reason}` : ''}`)
  if (o.confidence < s.confidenceThreshold) flags.push(`置信度 ${o.confidence} 低于阈值 ${s.confidenceThreshold}`)
  const blocked = o.reply === null ? [...flags, 'AI 没有写要发的话'] : intercept({ text: o.reply, output: o, settings: s, whitelist: built.whitelist, recentOutgoing: built.recentOutgoing })
  const parsed = o as unknown as Record<string, unknown>
  updateRun(db, clock, run.id, { ...meta, info, status: 'done', parsed, actions, blocked, suggestions, outcome: 'draft', draftText: o.reply ?? '' })

  const reasons = [...blocked]
  // 直接发送时没有机会勾选：阶段 / 清单的建议要我先确认（不直接发）；其他建议（意向、TK、亚马逊）不勾选、不写入
  if (input.sendNow && suggestions.some((x) => x.kind === 'stage')) reasons.push('AI 同时建议了阶段 / 清单变化，要你勾选后再发')
  if (input.sendNow && reasons.length === 0 && o.reply) {
    // 直接发送：和我在草稿上点「发送」、什么建议都不勾一样
    sendDraft(ctx, run.id, o.reply, [])
    return { kind: 'queued', runId: run.id }
  }
  if (input.sendNow && reasons.length) updateRun(db, clock, run.id, { actions: [...actions, `没有直接发送：${reasons.join('；')}`] })
  ctx.onChange?.()
  return { kind: 'draft', runId: run.id, reasons }
}

/** 重新生成：作废这条草稿和建议，按原来的触发重新调用一次（最多到草稿） */
export async function regenerate(deps: RunnerDeps, runId: number): Promise<InstructResult> {
  const { ctx } = deps
  const { db, clock } = ctx
  const r = getRun(db, runId)
  if (!r || r.outcome !== 'draft') throw new DraftError('这条草稿已经处理过或作废了')
  const c = getCreator(db, r.creatorId)
  if (!c) throw new DraftError('达人不存在')
  const s = getAiSettings(db)
  if (callsSince(db, startOfLocalDay(clock.now())) >= s.dailyCallLimit) throw new DraftError(`今天的 AI 调用已到上限（${s.dailyCallLimit} 次）`)
  const why = '我点了重新生成，草稿作废'
  updateRun(db, clock, r.id, { outcome: 'void', decidedAt: clock.now(), error: why, suggestions: markSuggestions(r.suggestions, 'void', why) })
  clearAttention(ctx, c.id)

  if (r.trigger === 'instruction') {
    const instruction = typeof r.info?.instruction === 'string' ? r.info.instruction : ''
    return instruct(deps, { creatorId: c.id, instruction, sendNow: false, confirmedEnd: r.info?.confirmedEnd === true })
  }
  if (r.trigger === 'vision') throw new DraftError('看图记录不能重新生成')
  // 放回原来的触发编号，重新调用一次
  releaseRefs(db, r.refs)
  const info = r.info ?? {}
  const job: JobInput = {
    creatorId: c.id,
    replyRefs: r.refs.filter((x) => isMessageRef(x) || x.startsWith('gen:')),
    replyAt: null,
    followup: (info.followup as JobInput['followup']) ?? null,
    notices: Array.isArray(info.notices) ? (info.notices as JobInput['notices']) : [],
    maxDraft: true
  }
  ctx.onChange?.()
  const end = await executeJob(deps, job, () => ({ ok: true }))
  const next = end.kind === 'done' ? end.run : null
  if (!next) throw new DraftError('重新生成没有结果，请稍后再试')
  const fresh = getRun(db, next.id)
  if (fresh?.status === 'skipped') throw new DraftError(`没有重新调用：${fresh.error ?? ''}`)
  return { kind: 'draft', runId: next.id, reasons: fresh?.blocked ?? [] }
}
