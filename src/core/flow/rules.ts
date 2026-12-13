/**
 * 流程规则（flow_rules 表，设置页可编辑）。每条：合作类型（或全部）、阶段、触发条件、等待时间、第几次、动作、话术用途、启用。
 * 同一阶段、同一触发条件的规则按「第几次」排成一串：第 1 次从触发时刻算等待时间，之后每次从上一次发出（或提醒）时算。
 * 默认规则第一次打开时写入；「恢复默认」会清空后重写。
 */
import { z } from 'zod'
import type { Clock } from '../clock'
import { STAGES } from '../creators'
import { getSetting, setSetting, type Db } from '../db'
import { PURPOSES, type Purpose } from '../templates'
import { FlowError, isManualStage, PREP_STAGE } from './stages'

export const TRIGGERS = ['no_reply', 'stay', 'recontact_due', 'review_due'] as const
export type Trigger = (typeof TRIGGERS)[number]
export const TRIGGER_LABELS: Record<Trigger, string> = {
  no_reply: '对方没回复',
  stay: '阶段停留',
  recontact_due: '到了再联系日期',
  review_due: '清单项待审核'
}
export const ACTIONS = ['send', 'remind_me'] as const
export type RuleAction = (typeof ACTIONS)[number]
export const ACTION_LABELS: Record<RuleAction, string> = { send: '给达人发话术', remind_me: '只提醒我' }

export interface FlowRule {
  id: number
  /** 为空 = 全部合作类型 */
  coopType: string | null
  /** purpose 为空的「给达人发话术」（只用于合作准备中）= 按缺项选话术 */
  stage: string
  trigger: Trigger
  waitMinutes: number
  round: number
  action: RuleAction
  purpose: Purpose | null
  enabled: boolean
}

export const ruleInputSchema = z
  .object({
    coopType: z.string().trim().max(40).nullable(),
    stage: z.enum(STAGES),
    trigger: z.enum(TRIGGERS),
    waitMinutes: z.number().int().min(0).max(60 * 24 * 365),
    round: z.number().int().min(1).max(20),
    action: z.enum(ACTIONS),
    purpose: z.enum(PURPOSES).nullable(),
    enabled: z.boolean()
  })
  .strict()
export type RuleInput = z.infer<typeof ruleInputSchema>

const H = 60
const D = 24 * H
const send = (stage: string, trigger: Trigger, waitMinutes: number, round: number, purpose: Purpose | null): RuleInput =>
  ({ coopType: null, stage, trigger, waitMinutes, round, action: 'send', purpose, enabled: true }) as RuleInput
const remind = (stage: string, waitMinutes: number): RuleInput =>
  ({ coopType: null, stage, trigger: 'stay', waitMinutes, round: 1, action: 'remind_me', purpose: null, enabled: true }) as RuleInput

export const DEFAULT_RULES: readonly RuleInput[] = [
  send('已建联', 'no_reply', 48 * H, 2, 'followup'),
  send('已建联', 'no_reply', 72 * H, 3, 'followup'),
  // 合作准备中：停留 2 天且还有缺项 → 按缺项选话术发提醒，最多 2 次；清单项待审核超过 12 小时 → 只提醒我
  send('合作准备中', 'stay', 2 * D, 1, null),
  send('合作准备中', 'stay', 2 * D, 2, null),
  { coopType: null, stage: '合作准备中', trigger: 'review_due', waitMinutes: 12 * H, round: 1, action: 'remind_me', purpose: null, enabled: true } as RuleInput,
  remind('产品讲解', 3 * D),
  remind('待下单', 3 * D),
  send('已收货', 'stay', 5 * D, 1, 'nudge'),
  send('已收货', 'stay', 3 * D, 2, 'nudge'),
  send('暂不感兴趣', 'recontact_due', 0, 1, 'recontact')
]

interface RuleRow {
  id: number
  coop_type: string | null
  stage: string
  trigger: Trigger
  wait_minutes: number
  round: number
  action: RuleAction
  purpose: Purpose | null
  enabled: number
}

const toRule = (r: RuleRow): FlowRule => ({
  id: r.id,
  coopType: r.coop_type,
  stage: r.stage,
  trigger: r.trigger,
  waitMinutes: r.wait_minutes,
  round: r.round,
  action: r.action,
  purpose: r.purpose,
  enabled: r.enabled === 1
})

const SEEDED_KEY = 'flow.rulesSeeded'

function insertRule(db: Db, clock: Clock, r: RuleInput): number {
  const now = clock.now()
  const res = db
    .prepare(
      `INSERT INTO flow_rules (coop_type, stage, trigger, wait_minutes, round, action, purpose, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(r.coopType || null, r.stage, r.trigger, r.waitMinutes, r.round, r.action, r.purpose, r.enabled ? 1 : 0, now, now)
  return Number(res.lastInsertRowid)
}

/** 第一次运行时写入默认规则（之后即使我删光了也不再自动写入）。 */
export function ensureDefaultRules(db: Db, clock: Clock): void {
  if (getSetting(db, SEEDED_KEY) === true) return
  db.transaction(() => {
    for (const r of DEFAULT_RULES) insertRule(db, clock, r)
    setSetting(db, clock, SEEDED_KEY, true)
  })()
}

export function resetRules(db: Db, clock: Clock): void {
  db.transaction(() => {
    db.prepare('DELETE FROM flow_rules').run()
    for (const r of DEFAULT_RULES) insertRule(db, clock, r)
    setSetting(db, clock, SEEDED_KEY, true)
  })()
}

export function listRules(db: Db): FlowRule[] {
  return (db.prepare('SELECT * FROM flow_rules ORDER BY id').all() as RuleRow[]).map(toRule)
}

/** 适用于这个阶段和合作类型的启用规则，按触发条件、第几次排序 */
export function rulesFor(db: Db, stage: string, coopType: string | null): FlowRule[] {
  return listRules(db)
    .filter((r) => r.enabled && r.stage === stage && (r.coopType === null || r.coopType === coopType))
    .sort((a, b) => a.trigger.localeCompare(b.trigger) || a.round - b.round || a.id - b.id)
}

export function ruleProblems(r: RuleInput, others: readonly FlowRule[]): string[] {
  const p: string[] = []
  if (r.action === 'send') {
    if (!r.purpose && r.stage !== PREP_STAGE) p.push('「给达人发话术」要选用哪类话术（只有「合作准备中」可以选「按缺项选话术」）')
    if (isManualStage(r.stage)) p.push(`「${r.stage}」全程人工，只能「只提醒我」`)
    if (r.purpose === 'opener') p.push('开场白在「达人」页手动发送，规则里不能用')
  }
  if (r.trigger === 'recontact_due' && r.stage !== '暂不感兴趣') p.push('「到了再联系日期」只用于「暂不感兴趣」阶段')
  if (r.trigger === 'review_due' && (r.stage !== PREP_STAGE || r.action !== 'remind_me')) p.push('「清单项待审核」只用于「合作准备中」，而且只能「只提醒我」')
  if (r.trigger === 'no_reply' && r.stage !== '已建联') p.push('「对方没回复」只用于「已建联」阶段（其他阶段用「阶段停留」）')
  if (others.some((o) => o.stage === r.stage && o.trigger === r.trigger && o.round === r.round && (o.coopType ?? '') === (r.coopType ?? ''))) {
    p.push(`已经有一条「${r.stage} / ${TRIGGER_LABELS[r.trigger]} / 第 ${r.round} 次」的规则`)
  }
  return p
}

/** 新增（id 为空）或修改规则；不合理时抛 FlowError。 */
export function saveRule(db: Db, clock: Clock, id: number | null, input: RuleInput): FlowRule {
  const r = ruleInputSchema.parse(input)
  const problems = ruleProblems(r, listRules(db).filter((o) => o.id !== id))
  if (problems.length > 0) throw new FlowError(problems.join('；'))
  if (id === null) id = insertRule(db, clock, r)
  else {
    const res = db
      .prepare(
        `UPDATE flow_rules SET coop_type = ?, stage = ?, trigger = ?, wait_minutes = ?, round = ?, action = ?, purpose = ?, enabled = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(r.coopType || null, r.stage, r.trigger, r.waitMinutes, r.round, r.action, r.purpose, r.enabled ? 1 : 0, clock.now(), id)
    if (res.changes === 0) throw new FlowError('规则不存在')
  }
  return toRule(db.prepare('SELECT * FROM flow_rules WHERE id = ?').get(id) as RuleRow)
}

export function deleteRule(db: Db, id: number): void {
  db.prepare('DELETE FROM flow_rules WHERE id = ?').run(id)
}
