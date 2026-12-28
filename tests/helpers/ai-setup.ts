/**
 * AI 测试的装配：在流程测试装配上接 AI 服务，模型一律用 FakeAdapter（不调用真实模型）。
 * 输出、聊天内容都是虚构的测试文字。
 */
import { barState, createAiService, createFakeAdapter, createRouter, listRuns, openDrafts, saveAiSettings, type AiOutput, type AiService, type AiSettings, type ImageTools } from '../../src/core/ai'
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

/** 看图测试：图片目录（createTestDir）、主用 / 备用能不能看图、缩图工具 */
export interface VisionSetup {
  mediaDir: string
  primaryVision?: boolean
  backupVision?: boolean
  toJpeg?: ImageTools['toJpeg']
}

export function setupAi(options: { settings?: Partial<AiSettings>; templates?: boolean; backup?: boolean; vision?: VisionSetup } = {}) {
  let service: AiService | null = null
  /** 进行中的看图（settle 等它们结束） */
  const seeing: Promise<void>[] = []
  /** 缩图工具被调用的长边上限 */
  const resized: number[] = []
  const v = options.vision
  const s = setupFlow({
    templates: options.templates,
    media: v ? { dir: v.mediaDir, onReady: (m) => void seeing.push(service!.onMediaReady(m)) } : undefined,
    afterStored: (m, by) => service?.onIncoming(m, by),
    afterEdited: (m, by) => service?.onEdited(m, by),
    afterSent: (t) => service?.onSent(t),
    afterCreatorChanged: (e) => service?.onCreatorChanged(e.after.id),
    preSendCheck: (t) => service?.checkBeforeSend(t) ?? null
  })
  const primary = createFakeAdapter('fake', 'fake-model', { vision: v?.primaryVision ?? true })
  const backup = createFakeAdapter('fake', 'fake-backup', { vision: v?.backupVision ?? true })
  const switches: string[] = []
  const router = createRouter({ clock: s.clock, adapters: () => ({ primary, backup: options.backup ? backup : null }), onSwitch: (r) => switches.push(r) })
  const image: ImageTools = {
    toJpeg(bytes, maxSide) {
      resized.push(maxSide)
      return v?.toJpeg ? v.toJpeg(bytes, maxSide) : new Uint8Array([0xff, 0xd8, ...bytes.slice(0, 8)])
    }
  }
  const adapters = () => ({ primary, backup: options.backup ? backup : null })
  /** AI 服务推给界面的状态变化（助手栏那一行原因） */
  const states: { creatorId: number; reason: string | null }[] = []
  const onState = (creatorId: number): void => void states.push({ creatorId, reason: barState(s.flowCtx, creatorId, service!.pending(creatorId)).reason })
  service = createAiService({ ctx: s.flowCtx, onState, router, random: () => 0.5, vision: v ? { adapters, image, mediaDir: v.mediaDir } : undefined })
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

  /** 等图片下载和看图结束（下载在消息入库后异步进行）；waitVision = false 时只等下载（看图被挂起的测试用） */
  const settle = async (waitVision = true): Promise<void> => {
    for (let i = 0; i < 5; i++) {
      for (let k = 0; k < 10; k++) await new Promise((r) => setTimeout(r, 0))
      if (waitVision) await Promise.all(seeing)
    }
  }

  return { ...s, sendDue, ai, primary, backup, router, switches, states, advanceAi, runs, called, drafts, aiTasks, alerts, save, settle, resized }
}
