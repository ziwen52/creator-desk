/**
 * AI 测试的装配：在流程测试装配上接 AI 服务，模型一律用 FakeAdapter（不调用真实模型）。
 * 输出、聊天内容都是虚构的测试文字。
 */
import { createAiService, createFakeAdapter, createRouter, listRuns, openDrafts, saveAiSettings, type AiOutput, type AiService, type AiSettings } from '../../src/core/ai'
import { listOpenAlerts } from '../../src/core/flow'
import { listTasks } from '../../src/core/outbox'
import { MIN, setupFlow } from './flow-setup'

type OutputInput = Omit<Partial<AiOutput>, 'extracted'> & { extracted?: Partial<AiOutput['extracted']> }

/** 一份合法的 AI 输出（JSON 文字） */
export function out(o: OutputInput = {}): string {
  const base: AiOutput = {
    reply: 'Thanks for your message! (test reply)',
    reply_language: 'en',
    intent_note: '测试意向备注',
    extracted: { tk_account: null, amazon_profile_url: null, recontact_date: null },
    suggested_stage: null,
    product_image_template_id: null,
    involves_money_or_promise: false,
    needs_human: false,
    needs_human_reason: null,
    confidence: 0.9
  }
  return JSON.stringify({ ...base, ...o, extracted: { ...base.extracted, ...(o.extracted ?? {}) } })
}

export function setupAi(options: { settings?: Partial<AiSettings>; templates?: boolean; backup?: boolean } = {}) {
  let service: AiService | null = null
  const s = setupFlow({
    templates: options.templates,
    afterStored: (m, by) => service?.onIncoming(m, by),
    afterSent: (t) => service?.onSent(t),
    preSendCheck: (t) => service?.checkBeforeSend(t) ?? null
  })
  const primary = createFakeAdapter()
  const backup = createFakeAdapter('fake', 'fake-backup')
  const switches: string[] = []
  const router = createRouter({ clock: s.clock, adapters: () => ({ primary, backup: options.backup ? backup : null }), onSwitch: (r) => switches.push(r) })
  service = createAiService({ ctx: s.flowCtx, router, random: () => 0.5 })
  const ai = service
  s.flowCtx.ai = ai.hooks
  saveAiSettings(s.db, s.clock, { enabled: true, ...(options.settings ?? {}) })

  /** 时间快进：每步执行流程检查、AI 到点的调用、发件箱发送 */
  const advanceAi = async (ms: number, step = MIN): Promise<void> => {
    let left = ms
    while (left > 0) {
      const d = Math.min(step, left)
      s.clock.advance(d)
      left -= d
      s.engine.tick()
      await ai.tick()
      await sendDue()
    }
  }
  /** 发出到时间的任务，不快进时钟（流程测试的 flush 会快进，影响合并等待的计时） */
  const sendDue = async (): Promise<number> => {
    let sent = 0
    for (let i = 0; i < 20; i++) {
      const r = await s.outbox.tick()
      if (r.outcome !== 'sent') break
      sent++
    }
    return sent
  }
  const runs = (creatorId?: number) => listRuns(s.db, { creatorId, limit: 1000 }).reverse()
  const called = (creatorId?: number) => runs(creatorId).filter((r) => r.status !== 'skipped')
  const drafts = (creatorId?: number) => openDrafts(s.db, creatorId)
  const aiTasks = (creatorId: number) => listTasks(s.db).filter((t) => t.creatorId === creatorId && t.source === 'AI')
  const alerts = (creatorId: number | null) => listOpenAlerts(s.db, creatorId ?? undefined)
  const save = (patch: Partial<AiSettings>) => saveAiSettings(s.db, s.clock, patch)

  return { ...s, sendDue, ai, primary, backup, router, switches, advanceAi, runs, called, drafts, aiTasks, alerts, save }
}
