/**
 * 一次 AI 调用：检查能不能调用 → 拼提示词 → 调模型（格式错误重试 1 次）→ 再检查一次（总开关、暂停、人工参与、新消息）
 * → 整理建议（不立即写入；自动档等消息真正发出后才应用）→ 拦截 → 按档位处理 → 需要我处理时留一条待办。
 * 模型只负责写；发送一律经过发件箱（source = AI）。
 */
import { getCreator, type Creator } from '../creators'
import { stageIs } from '../stages'
import { isEndStage, needsAttention, notifyMe, sendProductImages, type FlowContext } from '../flow'
import { lastOutgoingAt } from '../messages'
import { enqueue } from '../outbox'
import { getSafetyConfig } from '../safety'
import { startOfLocalDay } from '../clock'
import type { AdapterRouter } from './adapters'
import { buildPrompt, type PromptTrigger } from './context'
import { intercept } from './intercept'
import { parseAiOutput, type AiOutput } from './schema'
import { getAiSettings, stageAllowed, stricterTier, tierFor, type AiSettings } from './settings'
import { callsSince, claimRefs, insertRun, messagesSince, releaseRefs, updateRun, type AiRun } from './store'
import type { Suggestion } from './model'
import { applySuggestions, markSuggestions, suggestionsFrom } from './suggestions'
import { AI_TRIGGER_LABELS, type AiTrigger, type Tier } from './model'

export interface RunnerDeps {
  ctx: FlowContext
  router: AdapterRouter
  /** 聊天记录分隔标记里的随机编号 */
  nonce: () => string
}

/** 交给一次调用的工作：回复（新消息编号）、跟进 / 再次联系、阶段通知 */
export interface JobInput {
  creatorId: number
  replyRefs: string[]
  /** 最新一条触发回复的消息时间 */
  replyAt: number | null
  followup: { key: string; kind: 'followup' | 'recontact'; round: number; label: string; missing: string[] | null } | null
  notices: { key: string; event: string; detail: string }[]
  /** 只记录：影子档 */
  forceShadow?: boolean
  /** 最多到草稿（我点了「重新生成」） */
  maxDraft?: boolean
}

export type RunEnd = { kind: 'done'; run: AiRun | null } | { kind: 'superseded'; refs: string[] }

/** 模型返回后检查：ok 继续；retry = 对方又来了新消息（作废重来）；否则取消并记录原因 */
export type Current = { ok: true } | { ok: false; retry: boolean; reason: string }

/** 人工参与中（我手动发过消息、还没到期） */
export const isEngaged = (c: Creator, now: number): boolean => c.takeoverUntil !== null && c.takeoverUntil > now

const who = (c: Creator): string => c.name?.trim() || `达人 #${c.id}`

export function primaryOf(j: JobInput): AiTrigger {
  if (j.replyRefs.length) return 'reply'
  if (j.followup) return j.followup.kind
  return 'stage_notice'
}

export function refsOf(j: JobInput): string[] {
  return [...j.replyRefs, ...(j.followup ? [j.followup.key] : []), ...j.notices.map((n) => n.key)]
}

/** 这位达人现在不调用 AI 的原因；可以调用返回 null */
export function skipReason(s: AiSettings, c: Creator, trigger: AiTrigger, now: number): string | null {
  if (c.blacklisted) return c.scammer ? '已标记骗子' : '在黑名单里'
  if (c.scammer) return '已标记骗子'
  if (c.aiPaused) return 'AI 已暂停（我点了「暂停 AI」）'
  if (c.fromHistory) return '历史数据达人（没有纳入自动流程）'
  if (c.phonePending) return '号码待解析'
  if (!stageAllowed(s, c.stage, trigger)) return `「${c.stage}」不在 AI 可以处理的阶段`
  return null
}

/** 档位；人工参与中最多到草稿（只写草稿、不自动发、不自动应用建议） */
function tierOf(s: AiSettings, j: JobInput, c: Creator, now: number): Tier {
  if (j.forceShadow) return 'shadow'
  let t = tierFor(s, primaryOf(j), c.stage)
  if (j.notices.length) t = stricterTier(t, tierFor(s, 'stage_notice', c.stage))
  if (isEngaged(c, now) || j.maxDraft) t = stricterTier(t, 'draft')
  return t
}

function taskKeyOf(j: JobInput, runId: number): string {
  return j.followup?.key ?? j.notices[0]?.key ?? `ai:${runId}`
}

export async function callModel(deps: RunnerDeps, s: AiSettings, system: string, user: string, trigger: AiTrigger) {
  const timeoutMs = s.timeoutSec * 1000
  let res = await deps.router.call({ system, user, timeoutMs })
  if (!res.ok) return { res, output: null as AiOutput | null, raw: res.text, error: res.error ?? '调用失败' }
  let parsed = parseAiOutput(res.text, trigger)
  let raw = res.text
  if (!parsed.ok) {
    // 格式不对：重试 1 次
    const retry = await deps.router.call({ system, user: `${user}\n\n（上一次的输出不符合格式：${parsed.error.slice(0, 200)}。请只输出规定格式的 JSON。）`, timeoutMs })
    raw = `${raw}\n----- 重试 -----\n${retry.text}`
    if (!retry.ok) return { res: retry, output: null, raw, error: retry.error ?? '调用失败' }
    res = retry
    parsed = parseAiOutput(retry.text, trigger)
    if (!parsed.ok) return { res, output: null, raw, error: `输出格式错误（已重试 1 次）：${parsed.error}` }
  }
  return { res, output: parsed.value, raw, error: null }
}

export async function executeJob(deps: RunnerDeps, j: JobInput, current: () => Current): Promise<RunEnd> {
  const { ctx } = deps
  const { db, clock } = ctx
  const s = getAiSettings(db)
  const now = clock.now()
  const c0 = getCreator(db, j.creatorId)
  if (!c0) return { kind: 'done', run: null }
  const trigger = primaryOf(j)
  const tier0 = tierOf(s, j, c0, now)
  const info: Record<string, unknown> = {
    followup: j.followup,
    notices: j.notices,
    messages: j.replyRefs.length
  }
  const base = { creatorId: c0.id, trigger, triggerRef: refsOf(j)[0] ?? '', refs: refsOf(j), info, tier: tier0, baselineOn: s.baselineEnabled, stage: c0.stage }

  // 1. 能不能调用
  let skip = skipReason(s, c0, trigger, now)
  if (!skip && trigger === 'reply' && j.replyAt !== null) {
    const out = lastOutgoingAt(db, c0.phone)
    if (out !== null && out > j.replyAt) skip = '我已经回复过了'
  }
  if (!skip && callsSince(db, startOfLocalDay(now)) >= s.dailyCallLimit) {
    skip = `今天的 AI 调用已到上限（${s.dailyCallLimit} 次）`
    notifyMe(ctx, { key: `ai-limit:${startOfLocalDay(now)}`, creatorId: null, title: 'AI 今天的调用次数已到上限', body: '之后的新消息、跟进和阶段通知今天不再调用 AI。' })
  }
  if (skip) {
    const run = insertRun(db, clock, { ...base, status: 'skipped', error: skip, outcome: null })
    claimRefs(db, clock, base.refs, run.id)
    if (isEndStage(c0.stage) && trigger === 'reply') notifyMe(ctx, { key: `ai-end:${run.id}`, creatorId: c0.id, title: `${who(c0)} 发来新消息`, body: `阶段是「${c0.stage}」，不会自动回复。` })
    return { kind: 'done', run }
  }

  // 2. 认领触发：每个触发只调用一次
  const run = insertRun(db, clock, { ...base, status: 'running' })
  const claimed = claimRefs(db, clock, base.refs, run.id)
  if (claimed.length === 0) {
    updateRun(db, clock, run.id, { status: 'skipped', error: '这些触发已经调用过' })
    return { kind: 'done', run: null }
  }
  const job: JobInput = {
    ...j,
    replyRefs: j.replyRefs.filter((r) => claimed.includes(r)),
    followup: j.followup && claimed.includes(j.followup.key) ? j.followup : null,
    notices: j.notices.filter((n) => claimed.includes(n.key))
  }

  // 3. 拼提示词、调用
  const sinceOut = lastOutgoingAt(db, c0.phone)
  const pt: PromptTrigger = {
    primary: primaryOf(job),
    followup: job.followup ? { round: job.followup.round, label: job.followup.label, sinceLastOutMs: sinceOut === null ? null : now - sinceOut, missing: job.followup.missing } : null,
    notices: job.notices.map((n) => ({ event: n.event, detail: n.detail }))
  }
  const built = buildPrompt(db, c0, pt, s, deps.nonce())
  updateRun(db, clock, run.id, { prompt: `${built.system}\n\n========== 用户内容 ==========\n\n${built.user}` })
  const r = await callModel(deps, s, built.system, built.user, pt.primary)
  const meta = { adapter: r.res.adapter, model: r.res.model, durationMs: r.res.durationMs, tokensIn: r.res.tokensIn, tokensOut: r.res.tokensOut, rawOutput: r.raw || null }

  // 4. 模型返回后再检查一次：新消息 → 作废重来；总开关关了、暂停 AI、我手动回复了 → 取消并记录原因
  const cur = current()
  if (!cur.ok && cur.retry) {
    updateRun(db, clock, run.id, { ...meta, status: 'superseded', error: cur.reason })
    releaseRefs(db, claimed)
    return { kind: 'superseded', refs: claimed }
  }
  const s1 = getAiSettings(db)
  const c = getCreator(db, c0.id)
  const cancel = !cur.ok ? cur.reason : !c ? '达人已删除' : !s1.enabled && !j.forceShadow ? 'AI 总开关已关闭' : c.aiPaused ? 'AI 已暂停' : null
  if (cancel || !c) {
    updateRun(db, clock, run.id, { ...meta, status: 'done', outcome: 'void', error: `模型返回后取消：${cancel ?? '达人已删除'}` })
    return { kind: 'done', run }
  }
  // 调用期间我手动回复了：最多到草稿
  let tier = tier0
  const engagedNow = tier === 'auto' && isEngaged(c, clock.now())
  if (engagedNow) tier = 'draft'
  const taskKey = taskKeyOf(job, run.id)
  const attention = (reason: string): void => {
    if (tier !== 'shadow') needsAttention(ctx, c.id, reason)
  }

  // 5. 失败：草稿 / 自动档交给我（空草稿 + 原因 +「需要你处理」）；影子档只记录
  if (!r.output) {
    const draft = tier !== 'shadow'
    updateRun(db, clock, run.id, { ...meta, tier, status: 'done', error: r.error, outcome: draft ? 'draft' : 'failed', blocked: draft ? [`AI 没有给出可用结果：${r.error}`] : [], draftText: draft ? '' : null, taskKey })
    attention(`${AI_TRIGGER_LABELS[pt.primary]}：AI 调用失败或格式错误，需要你自己回复（${(r.error ?? '').slice(0, 200)}）`)
    if (draft) ctx.onChange?.()
    return { kind: 'done', run }
  }
  const o = r.output

  // 6. 建议：先保存，不立即写入
  const { suggestions: found, notes } = suggestionsFrom(c, o)
  const actions = [...notes]
  if (tier !== 'shadow' && isEngaged(c, clock.now())) actions.push('人工参与中：只写草稿、不自动发、不自动应用建议')
  const productId = o.product_image_template_id !== null && built.productIds.includes(o.product_image_template_id) ? o.product_image_template_id : null
  if (o.product_image_template_id !== null && productId === null) actions.push(`产品图片素材 ${o.product_image_template_id} 不存在或没启用，没有发`)
  info.productImage = productId
  const parsed = o as unknown as Record<string, unknown>

  // 7. 需要我处理的原因
  const flags: string[] = []
  if (o.needs_human) flags.push(`AI 认为需要人工处理${o.needs_human_reason ? `：${o.needs_human_reason}` : ''}`)
  if (o.confidence < s1.confidenceThreshold) flags.push(`置信度 ${o.confidence} 低于阈值 ${s1.confidenceThreshold}`)
  const blocked = o.reply === null ? flags : intercept({ text: o.reply, output: o, settings: s1, whitelist: built.whitelist, recentOutgoing: built.recentOutgoing })
  if (o.reply !== null) {
    if (stageIs(c.stage, 'neverSend')) blocked.push(`达人阶段是「${c.stage}」，不自动发消息`)
    // 和发送前检查用同一个上限（v0.7.1 合并）：发送与安全 →「每个达人每天最多自动消息数」
    const perCreator = getSafetyConfig(db).perCreatorDailyAuto
    if (messagesSince(db, c.id, startOfLocalDay(clock.now())) >= perCreator) blocked.push(`这位达人今天的自动消息已到上限（${perCreator} 条）`)
  }
  // 原因优先用 AI 自己写的 needs_human_reason
  const ownReason = o.needs_human ? o.needs_human_reason?.trim() : ''
  const flagged = (): void => {
    if (blocked.length === 0) return
    attention(ownReason || (o.reply === null ? blocked.join('；') : `AI 回复被拦下：${blocked.join('；')}`))
  }

  // 8. 档位
  if (tier === 'shadow') {
    const shadow = markSuggestions(found, 'shadow', '影子档只记录')
    actions.push(...shadow.map((x) => `（影子）${x.label}`))
    if (productId !== null) actions.push(`（影子）发产品图片素材 ${productId}`)
    updateRun(db, clock, run.id, { ...meta, status: 'done', parsed, actions, blocked, suggestions: shadow, outcome: 'logged', draftText: o.reply })
    return { kind: 'done', run }
  }
  const autoOk = tier === 'auto' && blocked.length === 0
  const applyNow = (list: Suggestion[]): Suggestion[] => {
    const res = applySuggestions(ctx, c.id, list, null, o.intent_note ?? '')
    actions.push(...res.actions)
    return res.suggestions
  }

  if (o.reply === null) {
    // 只有内部结果：没有建议 → 只记录；自动档没问题 → 直接应用；否则一张「只有建议」的卡片
    if (found.length === 0 || autoOk) {
      const list = found.length ? applyNow(found) : found
      if (pt.primary !== 'reply' && found.length === 0) actions.push('AI 认为这次不用对外发消息')
      updateRun(db, clock, run.id, { ...meta, tier, status: 'done', parsed, actions, blocked, suggestions: list, outcome: 'logged', taskKey: null })
      flagged()
      if (list.length) ctx.onChange?.()
      return { kind: 'done', run }
    }
    updateRun(db, clock, run.id, { ...meta, tier, info, status: 'done', parsed, actions, blocked, suggestions: found, outcome: 'draft', draftText: null, taskKey })
    flagged()
    ctx.onChange?.()
    return { kind: 'done', run }
  }

  if (!autoOk) {
    updateRun(db, clock, run.id, { ...meta, tier, info, status: 'done', parsed, actions, blocked, suggestions: found, outcome: 'draft', draftText: o.reply, taskKey })
    flagged()
    ctx.onChange?.()
    return { kind: 'done', run }
  }
  // 自动档：建议要改成明确拒绝 / 不符合要求的不自动发，整条转草稿（由我确认）
  const ending = found.find((x) => x.kind === 'stage' && stageIs(x.value, 'neverSend'))
  if (ending) {
    blocked.push(`AI 建议改为「${ending.value}」，不自动发消息`)
    updateRun(db, clock, run.id, { ...meta, tier, info, status: 'done', parsed, actions, blocked, suggestions: found, outcome: 'draft', draftText: o.reply, taskKey })
    attention(`AI 建议改为「${ending.value}」，请确认`)
    ctx.onChange?.()
    return { kind: 'done', run }
  }
  // 建议等这条消息真正发出后才应用（和草稿档一样）；发出前被取消就一律不应用
  const queued = markSuggestions(found, 'queued', '等这条消息发出后应用')
  enqueue(db, clock, { key: taskKey, creatorId: c.id, phone: c.phone, scheduledAt: clock.now(), body: o.reply, source: 'AI', meta: { aiRunId: run.id } })
  if (productId !== null) {
    try {
      sendProductImages(ctx, c.id, productId, 'AI')
      actions.push(`发产品图片素材 ${productId}`)
    } catch (e) {
      actions.push(`产品图片没有发：${e instanceof Error ? e.message : String(e)}`)
    }
  }
  updateRun(db, clock, run.id, { ...meta, tier, status: 'done', parsed, actions, blocked, suggestions: queued, outcome: 'queued', draftText: o.reply, finalText: o.reply, editRatio: 0, taskKey })
  ctx.onChange?.()
  return { kind: 'done', run }
}
