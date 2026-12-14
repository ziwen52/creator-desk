/**
 * 一次 AI 调用：检查能不能调用 → 拼提示词 → 调模型（格式错误重试 1 次）→ 处理判断 → 拦截 → 按档位处理。
 * 模型只负责写；发送一律经过发件箱（source = AI）。
 */
import { getCreator, type Creator } from '../creators'
import { isEndStage, notifyMe, sendProductImages, type FlowContext } from '../flow'
import { lastOutgoingAt } from '../messages'
import { enqueue } from '../outbox'
import { startOfLocalDay } from '../safety'
import type { AdapterRouter } from './adapters'
import { buildPrompt, type PromptTrigger } from './context'
import { intercept } from './intercept'
import { applyJudgment } from './judge'
import { parseAiOutput, type AiOutput } from './schema'
import { getAiSettings, stageAllowed, stricterTier, tierFor, type AiSettings } from './settings'
import { callsSince, claimRefs, insertRun, messagesSince, releaseRefs, updateRun, type AiRun } from './store'
import { AI_TRIGGER_LABELS, type AiTrigger, type Tier } from './types'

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
}

export type RunEnd = { kind: 'done'; run: AiRun | null } | { kind: 'superseded'; refs: string[] }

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
  if (c.takeoverUntil !== null && c.takeoverUntil > now) return '人工接管中'
  if (c.fromHistory) return '历史数据达人（没有纳入自动流程）'
  if (c.phonePending) return '号码待解析'
  if (!stageAllowed(s, c.stage, trigger)) return `「${c.stage}」不在 AI 可以处理的阶段`
  return null
}

function tierOf(s: AiSettings, j: JobInput, stage: string): Tier {
  if (j.forceShadow) return 'shadow'
  let t = tierFor(s, primaryOf(j), stage)
  if (j.notices.length) t = stricterTier(t, tierFor(s, 'stage_notice', stage))
  return t
}

function taskKeyOf(j: JobInput, runId: number): string {
  return j.followup?.key ?? j.notices[0]?.key ?? `ai:${runId}`
}

async function callModel(deps: RunnerDeps, s: AiSettings, system: string, user: string, trigger: AiTrigger) {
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

export async function executeJob(deps: RunnerDeps, j: JobInput, stillCurrent: () => boolean): Promise<RunEnd> {
  const { ctx } = deps
  const { db, clock } = ctx
  const s = getAiSettings(db)
  const now = clock.now()
  const c0 = getCreator(db, j.creatorId)
  if (!c0) return { kind: 'done', run: null }
  const trigger = primaryOf(j)
  const tier = tierOf(s, j, c0.stage)
  const info: Record<string, unknown> = {
    followup: j.followup,
    notices: j.notices,
    messages: j.replyRefs.length
  }
  const base = { creatorId: c0.id, trigger, triggerRef: refsOf(j)[0] ?? '', refs: refsOf(j), info, tier, baselineOn: s.baselineEnabled, stage: c0.stage }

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

  // 调用期间又来了新消息 / 新通知：这次作废，重新调用
  if (!stillCurrent()) {
    updateRun(db, clock, run.id, { ...meta, status: 'superseded', error: '调用期间有新消息，作废重来' })
    releaseRefs(db, claimed)
    return { kind: 'superseded', refs: claimed }
  }
  const taskKey = taskKeyOf(job, run.id)

  // 4. 失败：草稿 / 自动档交给我（空草稿 + 原因）；影子档只记录
  if (!r.output) {
    const draft = tier !== 'shadow'
    updateRun(db, clock, run.id, { ...meta, status: 'done', error: r.error, outcome: draft ? 'draft' : 'failed', blocked: draft ? [`AI 没有给出可用结果：${r.error}`] : [], draftText: draft ? '' : null, taskKey })
    if (draft) notifyMe(ctx, { key: `ai-fail:${run.id}`, creatorId: c0.id, title: `${who(c0)}：AI 没有给出可用结果`, body: `${AI_TRIGGER_LABELS[pt.primary]}需要你处理：${(r.error ?? '').slice(0, 200)}` })
    return { kind: 'done', run }
  }
  const o = r.output

  // 5. 判断（意向、字段、阶段建议）
  const actions = applyJudgment(ctx, c0, o, tier !== 'shadow')
  const c = getCreator(db, c0.id) ?? c0
  const productId = o.product_image_template_id !== null && built.productIds.includes(o.product_image_template_id) ? o.product_image_template_id : null
  if (o.product_image_template_id !== null && productId === null) actions.push(`产品图片素材 ${o.product_image_template_id} 不存在或没启用，没有发`)
  info.productImage = productId
  const parsed = o as unknown as Record<string, unknown>

  if (o.reply === null) {
    updateRun(db, clock, run.id, { ...meta, status: 'done', parsed, actions, outcome: 'logged', taskKey: null })
    return { kind: 'done', run }
  }

  // 6. 拦截
  const blocked = intercept({ text: o.reply, output: o, settings: s, whitelist: built.whitelist, recentOutgoing: built.recentOutgoing, facts: built.facts, lastIncoming: built.lastIncoming })
  if (c.stage === '明确拒绝' || c.stage === '不符合要求') blocked.push(`达人阶段是「${c.stage}」，不自动发消息`)
  if (messagesSince(db, c.id, startOfLocalDay(now)) >= s.perCreatorDaily) blocked.push(`这位达人今天的 AI 消息已到上限（${s.perCreatorDaily} 条）`)

  // 7. 档位
  if (tier === 'shadow') {
    if (productId !== null) actions.push(`（影子）发产品图片素材 ${productId}`)
    updateRun(db, clock, run.id, { ...meta, status: 'done', parsed, actions, blocked, outcome: 'logged', draftText: o.reply })
    return { kind: 'done', run }
  }
  if (tier === 'draft' || blocked.length > 0) {
    updateRun(db, clock, run.id, { ...meta, info, status: 'done', parsed, actions, blocked, outcome: 'draft', draftText: o.reply, taskKey })
    if (tier === 'auto') notifyMe(ctx, { key: `ai-blocked:${run.id}`, creatorId: c.id, title: `${who(c)}：AI 回复被拦下，等你审核`, body: blocked.join('；').slice(0, 300) })
    ctx.onChange?.()
    return { kind: 'done', run }
  }
  enqueue(db, clock, { key: taskKey, creatorId: c.id, phone: c.phone, scheduledAt: now, body: o.reply, source: 'AI', meta: { aiRunId: run.id } })
  if (productId !== null) {
    try {
      sendProductImages(ctx, c.id, productId, 'AI')
      actions.push(`发产品图片素材 ${productId}`)
    } catch (e) {
      actions.push(`产品图片没有发：${e instanceof Error ? e.message : String(e)}`)
    }
  }
  updateRun(db, clock, run.id, { ...meta, status: 'done', parsed, actions, blocked, outcome: 'queued', draftText: o.reply, finalText: o.reply, editRatio: 0, taskKey })
  ctx.onChange?.()
  return { kind: 'done', run }
}

