/**
 * 设置页用：预览拼好的完整内容；「用最近一条消息试一下」（只显示结果，不发送、不改任何数据）。
 */
import { getCreator } from '../creators'
import type { Db } from '../db'
import type { AdapterRouter } from './adapters'
import { buildPrompt, type BuiltPrompt } from './context'
import { intercept } from './intercept'
import { parseAiOutput, type AiOutput } from './schema'
import { getAiSettings, type AiSettings } from './settings'
import type { AiTrigger } from './types'

export interface PreviewInput {
  creatorId: number
  trigger: AiTrigger
  /** 试写时临时用的回复规则（不保存） */
  rules?: string | null
}

const withRules = (s: AiSettings, rules: string | null | undefined): AiSettings => (rules == null ? s : { ...s, rules: { default: rules, byCoopType: {} } })

export function previewPrompt(db: Db, p: PreviewInput, nonce = 'preview'): BuiltPrompt & { full: string } {
  const c = getCreator(db, p.creatorId)
  if (!c) throw new Error('达人不存在')
  const s = withRules(getAiSettings(db), p.rules)
  const followup = p.trigger === 'followup' || p.trigger === 'recontact' ? { round: 2, label: p.trigger === 'recontact' ? '再次联系' : '跟进（预览）', sinceLastOutMs: null, missing: null } : null
  const notices = p.trigger === 'stage_notice' ? [{ event: `阶段：${c.stage}（预览）`, detail: '' }] : []
  const built = buildPrompt(db, c, { primary: p.trigger, followup, notices }, s, nonce)
  return { ...built, full: `${built.system}\n\n========== 用户内容 ==========\n\n${built.user}` }
}

export interface TryResult {
  ok: boolean
  error: string | null
  output: AiOutput | null
  raw: string
  blocked: string[]
  adapter: string | null
  model: string | null
  durationMs: number
}

export async function tryRules(db: Db, router: AdapterRouter, p: PreviewInput): Promise<TryResult> {
  const s = withRules(getAiSettings(db), p.rules)
  const built = previewPrompt(db, p, 'try')
  const res = await router.call({ system: built.system, user: built.user, timeoutMs: s.timeoutSec * 1000 })
  const base = { raw: res.text, adapter: res.adapter, model: res.model, durationMs: res.durationMs }
  if (!res.ok) return { ok: false, error: res.error, output: null, blocked: [], ...base }
  const parsed = parseAiOutput(res.text, p.trigger)
  if (!parsed.ok) return { ok: false, error: parsed.error, output: null, blocked: [], ...base }
  const o = parsed.value
  const blocked = o.reply
    ? intercept({ text: o.reply, output: o, settings: s, whitelist: built.whitelist, recentOutgoing: built.recentOutgoing, facts: built.facts, lastIncoming: built.lastIncoming })
    : []
  return { ok: true, error: null, output: o, blocked, ...base }
}
