/**
 * 流程引擎测试的装配：内存数据库 + FakeConnection + 消息同步 + 发件箱 + 流程引擎 + 可快进的时钟。
 * 所有话术都是虚构的测试文字。
 */
import { createManualClock } from '../../src/core/clock'
import { createFakeConnection } from '../../src/core/connection'
import { bindCreatorChanges, getCreator, insertCreator, type CreatorChange, type CreatorPatch } from '../../src/core/creators'
import { openDatabase } from '../../src/core/db'
import { createFlowEngine, listOpenAlerts, type FlowContext, type FlowEngineOptions, type FlowNotice, type IncomingMessage } from '../../src/core/flow'
import { createMessageSync, type MessageSyncOptions, type StoredMessage } from '../../src/core/messages'
import { createOutbox, listTasks, saveOutboxSettings, type OutboxTask } from '../../src/core/outbox'
import { saveSafetyConfig } from '../../src/core/safety'
import { saveTemplate, type Purpose } from '../../src/core/templates'
import { STAGE } from '../../src/core/stages'

export const HOUR = 3_600_000
export const DAY = 24 * HOUR
export const MIN = 60_000

/** 本地时间 2026-12-01 10:00 */
export const START = new Date(2026, 11, 1, 10, 0).getTime()

export function setupFlow(
  options: {
    templates?: boolean
    afterStored?: (m: IncomingMessage, by: 'live' | 'catchup' | 'send') => void
    afterEdited?: (m: StoredMessage, by: 'live' | 'catchup' | 'send') => void
    afterSent?: (t: OutboxTask) => void
    /** 达人资料变化（AI 测试接上 AI 服务） */
    afterCreatorChanged?: (e: CreatorChange) => void
    preSendCheck?: (t: OutboxTask) => string | null
    /** 下载对方发来的图片（看图测试用） */
    media?: MessageSyncOptions['media']
  } = {}
) {
  const clock = createManualClock(START)
  const { db } = openDatabase({ file: ':memory:', clock })
  const conn = createFakeConnection(clock)
  const notices: FlowNotice[] = []
  saveSafetyConfig(db, clock, { minIntervalSec: 30, maxIntervalSec: 30, dailyLimit: 500, perCreatorDailyAuto: 50, windowAllDay: true, warmupEnabled: false })
  saveOutboxSettings(db, clock, { defaultMode: 'auto' })

  /** 延迟执行的检查（人工参与判断）先存起来，测试里手动执行 */
  const delayed: (() => void)[] = []
  /** 引擎自己的上下文（AI 测试在这里接上 AiHooks） */
  const flowCtx: FlowEngineOptions = {
    db,
    clock,
    random: () => 0,
    notify: (n) => notices.push(n),
    schedule: (fn) => {
      delayed.push(fn)
      return () => undefined
    }
  }
  const engine = createFlowEngine(flowCtx)
  const ctx: FlowContext = { db, clock, random: () => 0 }
  bindCreatorChanges(db, (e) => {
    engine.onCreatorChanged(e.before, e.after)
    options.afterCreatorChanged?.(e)
  })
  const sync = createMessageSync({
    db,
    clock,
    connection: conn,
    onStored: (m, by) => {
      engine.onStored(m, by)
      options.afterStored?.(m, by)
    },
    onEdited: (m, by) => {
      engine.onEdited(m, by)
      options.afterEdited?.(m, by)
    },
    onPhoneResolved: (chatId, phone) => engine.onPhoneResolved(chatId, phone),
    media: options.media
  })
  sync.start()
  const outbox = createOutbox({
    db,
    clock,
    connection: conn,
    imagesDir: 'images',
    random: () => 0,
    onSent: (t) => {
      engine.onSent(t)
      options.afterSent?.(t)
    },
    onNotRegistered: (t) => engine.onNotRegistered(t),
    preSendCheck: (t) => options.preSendCheck?.(t) ?? null
  })
  outbox.start()

  if (options.templates !== false) {
    const t = (name: string, purpose: Purpose, stages: string[] = []) => saveTemplate(db, clock, null, { name, purpose, stages, body: `测试话术：${name} {客户名}` })
    t('开场', 'opener')
    t('范例-通用', 'example')
    t('范例-沟通中', 'example', [STAGE.talking])
    t('范例-合作准备中', 'example', [STAGE.prep])
    t('产品图', 'product_images')
  }

  /** 发件箱连续处理，直到没有到时间的任务（每次之间时间前进 31 秒，满足随机间隔） */
  const flush = async (max = 20): Promise<number> => {
    let sent = 0
    for (let i = 0; i < max; i++) {
      const r = await outbox.tick()
      if (r.outcome === 'sent') sent++
      if (r.outcome === 'idle') break
      clock.advance(31_000)
    }
    return sent
  }

  /** 时间快进：每 10 分钟执行一次引擎定时检查，并让发件箱发出到时间的任务 */
  const advance = async (ms: number, step = 10 * MIN): Promise<void> => {
    let left = ms
    while (left > 0) {
      const d = Math.min(step, left)
      clock.advance(d)
      left -= d
      engine.tick()
      await flush()
    }
  }

  const creator = (phone: string, patch: CreatorPatch = {}) => {
    conn.addContact(phone)
    const c = insertCreator(db, clock, { phone, name: `达人${phone.slice(-2)}`, source: '手动', ...patch })
    if (!c) throw new Error('号码已存在')
    return c
  }

  const tasksFor = (id: number) => listTasks(db).filter((t) => t.creatorId === id)
  const sentTo = (phone: string) => conn.sent.filter((m) => m.phone === phone || m.chatId.startsWith(phone))
  const get = (id: number) => getCreator(db, id)!
  const alertsFor = (id: number) => listOpenAlerts(db, id)
  const runDelayed = () => {
    while (delayed.length > 0) delayed.shift()!()
  }

  return { clock, db, conn, ctx, flowCtx, engine, outbox, sync, notices, flush, advance, creator, tasksFor, sentTo, get, alertsFor, runDelayed }
}
