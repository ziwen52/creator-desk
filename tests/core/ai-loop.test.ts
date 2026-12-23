/**
 * 0.7.2 主线：对方发消息 → AI 及时生成回复 → 按档位发出（包括产品图）→ 不乱改资料。
 * 号码、链接、聊天内容都是虚构的测试数据。
 */
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { barState, getAiSettings, getRun, sendDraft } from '../../src/core/ai'
import { createManualClock } from '../../src/core/clock'
import { builtinMigrations, getSetting, openDatabase, setSetting } from '../../src/core/db'
import { pauseAi, sendProductImages } from '../../src/core/flow'
import { getMessageByWaId } from '../../src/core/messages'
import { awaitingConfirm, confirmTask, getTask, saveOutboxSettings } from '../../src/core/outbox'
import { STAGE } from '../../src/core/stages'
import { saveTemplate } from '../../src/core/templates'
import { out, setupAi } from '../helpers/ai-setup'
import { MIN } from '../helpers/flow-setup'
import { createTestDir } from '../helpers/test-dir'

const SEC = 1000
const IMG = `${'c'.repeat(32)}.png`

/** 应用里的节奏：每秒推进，AI 和发件箱都检查 */
const seconds = (s: ReturnType<typeof setupAi>, n: number) => s.advanceAi(n * SEC, SEC)

describe('端到端：对方发消息到回复发出', () => {
  it('草稿 10 秒内生成 → 发出文字和图片 → 我手动发 → 对方 3 秒后又发仍有草稿 → 编辑后作废重写 → 清单和阶段不变', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    const c = s.creator('15559001', { stage: STAGE.talking })
    // 发送模式是「人工确认」也不影响：草稿是我看过、点了发送的
    saveOutboxSettings(s.db, s.clock, { defaultMode: 'manual' })
    const pic = saveTemplate(s.db, s.clock, null, { name: '测试产品图', purpose: 'product_images', body: '测试产品介绍', images: [IMG] })
    // AI 每次都误报「主页到了、视频到了」：对方没发，就不能改
    const claims = { suggested_stage: ['清单:亚马逊主页', '清单:验证视频'], extracted: { amazon_profile_url: 'https://www.amazon.com/shop/made-up' } }
    s.primary.push(
      { text: out({ reply: 'first (test)', product_image_template_id: pic.id, ...claims }) },
      { text: out({ reply: 'second (test)', ...claims }) },
      { text: out({ reply: 'third (test)', ...claims }) }
    )

    // 1. 对方发消息：马上显示等待合并，10 秒内生成草稿
    s.conn.simulateReply(c.phone, 'can I see the product? (test)')
    expect(s.states.at(-1)!.reason).toContain('等待合并')
    await seconds(s, 10)
    const [first] = s.drafts(c.id)
    expect(first!.draftText).toBe('first (test)')

    // 2. 发送：文字和图片都真的发出
    sendDraft(s.flowCtx, first!.id, first!.draftText!)
    await s.flush()
    expect(s.sentTo(c.phone).map((m) => [m.type, m.text || m.mediaFileName])).toEqual([['chat', 'first (test)'], ['chat', '测试产品介绍'], ['image', IMG]])
    s.runDelayed()

    // 3. 我手动发一条，对方 3 秒后又发；20 秒后才判定人工参与，也不能把新消息的草稿取消
    s.clock.advance(5 * SEC)
    s.conn.simulateManualSend(c.phone, 'my own words (test)')
    s.clock.advance(3 * SEC)
    const m = s.conn.simulateReply(c.phone, 'ok, and the size? (test)')
    await seconds(s, 10)
    expect(s.drafts(c.id).map((d) => d.draftText)).toEqual(['second (test)'])
    await seconds(s, 7)
    s.runDelayed()
    expect(s.get(c.id).takeoverUntil).not.toBeNull()
    const [second] = s.drafts(c.id)
    expect(second!.draftText).toBe('second (test)')

    // 4. 对方编辑：旧草稿马上作废，10 秒内按编辑后的内容重写
    s.conn.simulateEdit(m.id, 'ok, and the color? (test)')
    expect(getRun(s.db, second!.id)!.outcome).toBe('void')
    expect(s.drafts(c.id)).toHaveLength(0)
    expect(s.states.at(-1)!.reason).toContain('等待合并')
    await seconds(s, 10)
    expect(s.drafts(c.id).map((d) => d.draftText)).toEqual(['third (test)'])
    expect(s.primary.calls.at(-1)!.user).toContain('and the color?')

    // 5. 没发链接 / 视频：清单、资料、阶段一直没变
    expect(s.get(c.id)).toMatchObject({ stage: STAGE.talking, profileStatus: '未收到', videoStatus: '未收到', formStatus: '未填', amazonUrl: null })
  })
})

describe('人工参与只取消我手动发送之前的 AI 任务', () => {
  it('对方在 20 秒的判定期内又发消息、还在合并等待：照样生成', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft', mergeWaitSec: 30 } })
    const c = s.creator('15559010', { stage: STAGE.talking })
    s.primary.push({ text: out({ reply: 'for the new one (test)' }) })
    s.conn.simulateManualSend(c.phone, 'mine (test)')
    s.clock.advance(3 * SEC)
    s.conn.simulateReply(c.phone, 'quick reply (test)')
    s.clock.advance(17 * SEC)
    s.runDelayed()
    expect(s.ai.pending(c.id)).not.toBeNull()
    await seconds(s, 20)
    expect(s.drafts(c.id).map((d) => d.draftText)).toEqual(['for the new one (test)'])
  })

  it('针对手动发送之前那条消息的草稿照旧作废', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    const c = s.creator('15559011', { stage: STAGE.talking })
    s.primary.push({ text: out() })
    s.conn.simulateReply(c.phone, 'question (test)')
    await seconds(s, 12)
    expect(s.drafts(c.id)).toHaveLength(1)
    s.conn.simulateManualSend(c.phone, 'answered myself (test)')
    s.runDelayed()
    expect(s.drafts(c.id)).toHaveLength(0)
  })
})

describe('旧内容立刻作废，状态推给助手栏', () => {
  it('影子档：对方发新消息时上一轮的影子内容作废；状态依次是等待合并、正在生成、结果', async () => {
    const s = setupAi({ settings: { tierGlobal: 'shadow' } })
    const c = s.creator('15559020', { stage: STAGE.talking })
    s.primary.push({ text: out() }, { text: out() })
    s.conn.simulateReply(c.phone, 'one (test)')
    await seconds(s, 12)
    const [run] = s.called(c.id)
    expect(run!.outcome).toBe('logged')
    s.states.length = 0
    s.conn.simulateReply(c.phone, 'two (test)')
    expect(getRun(s.db, run!.id)!.outcome).toBe('void')
    await seconds(s, 12)
    const reasons = s.states.map((x) => x.reason ?? '')
    expect(reasons[0]).toContain('等待合并')
    expect(reasons.some((r) => r.includes('正在生成'))).toBe(true)
    expect(reasons.at(-1)).toContain('影子档')
  })

  it('「生成回复」：没有草稿时按普通回复马上触发一次；自动档也只出草稿', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    const c = s.creator('15559021', { stage: STAGE.talking })
    s.primary.push({ text: out({ reply: 'auto one (test)' }) }, { text: out({ reply: 'on demand (test)' }) })
    s.conn.simulateReply(c.phone, 'hello (test)')
    await seconds(s, 12)
    expect(s.sentTo(c.phone)).toHaveLength(1)
    s.clock.advance(MIN)
    s.ai.refresh(c.id)
    await s.ai.tick()
    expect(s.drafts(c.id).map((d) => d.draftText)).toEqual(['on demand (test)'])
    expect(s.sentTo(c.phone)).toHaveLength(1)
  })
})

describe('等审核和人工阶段也写回复', () => {
  it('有清单项等我审核、有「需要你处理」时，对方再发消息照常自动回复，不替我审核', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    const c = s.creator('15559030', { stage: STAGE.prep, videoStatus: '待审核' })
    s.primary.push({ text: out({ needs_human: true, needs_human_reason: '测试：要我决定' }) }, { text: out({ reply: 'still here (test)' }) })
    s.conn.simulateReply(c.phone, 'one (test)')
    await seconds(s, 12)
    expect(s.alerts(c.id).some((a) => a.kind === 'attention')).toBe(true)
    s.conn.simulateReply(c.phone, 'two (test)')
    await seconds(s, 12)
    await s.flush()
    expect(s.sentTo(c.phone).map((m) => m.text)).toEqual(['still here (test)'])
    expect(s.get(c.id).videoStatus).toBe('待审核')
  })

  it('只标了需要人工、没写回复：再要一次，出草稿，标记保留', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    const c = s.creator('15559031', { stage: STAGE.prep })
    s.primary.push({ text: out({ reply: null, needs_human: true, needs_human_reason: '测试：要我决定' }) }, { text: out({ reply: 'let me check (test)' }) })
    s.conn.simulateReply(c.phone, 'can you decide? (test)')
    await seconds(s, 12)
    expect(s.drafts(c.id)[0]).toMatchObject({ draftText: 'let me check (test)', outcome: 'draft' })
    expect(s.sentTo(c.phone)).toHaveLength(0)
  })

  it('产品讲解、待下单、已完成：自动档也只写草稿，建议不应用、阶段不动', async () => {
    for (const [i, stage] of [STAGE.explain, STAGE.toOrder, STAGE.done].entries()) {
      const s = setupAi({ settings: { tierGlobal: 'auto' } })
      const c = s.creator(`1555904${i}`, { stage })
      s.primary.push({ text: out({ reply: 'noted (test)', suggested_stage: STAGE.notNow }) })
      s.conn.simulateReply(c.phone, 'hello again (test)')
      await seconds(s, 12)
      const [d] = s.drafts(c.id)
      expect(d).toMatchObject({ draftText: 'noted (test)', tier: 'draft' })
      expect(s.sentTo(c.phone)).toHaveLength(0)
      sendDraft(s.flowCtx, d!.id, d!.draftText!)
      await s.flush()
      expect(s.sentTo(c.phone)).toHaveLength(1)
      expect(s.get(c.id)).toMatchObject({ stage, intentNote: null })
    }
  })

  it('迁移 017：已经存过的「AI 处理的阶段」补上这三个，其他不变', () => {
    const file = join(createTestDir(), 'app.sqlite')
    const clock = createManualClock(Date.UTC(2026, 0, 5))
    const all = builtinMigrations()
    const old = openDatabase({ file, clock, migrations: all.filter((m) => m.version < 17) })
    setSetting(old.db, clock, 'ai.settings', { enabled: true, allowedStages: [STAGE.talking, STAGE.done] })
    old.db.close()
    const { db } = openDatabase({ file, clock, migrations: all })
    expect((getSetting(db, 'ai.settings') as { allowedStages: string[] }).allowedStages).toEqual([STAGE.talking, STAGE.done, STAGE.explain, STAGE.toOrder])
    expect(getAiSettings(db).enabled).toBe(true)
    db.close()
  })
})

describe('产品图和暂停', () => {
  it('我点「发产品图」、发送模式是人工确认：等我确认，确认后软件把文字和图片都发出', async () => {
    const s = setupAi()
    saveOutboxSettings(s.db, s.clock, { defaultMode: 'manual' })
    const c = s.creator('15559050', { stage: STAGE.explain })
    const pic = saveTemplate(s.db, s.clock, null, { name: '测试产品图', purpose: 'product_images', body: '测试产品介绍', images: [IMG] })
    sendProductImages(s.flowCtx, c.id, pic.id)
    await s.flush()
    expect(s.sentTo(c.phone)).toHaveLength(0)
    const [t] = awaitingConfirm(s.db, s.clock.now())
    expect(t).toMatchObject({ body: '测试产品介绍', images: [IMG] })
    confirmTask(s.db, s.clock, t!.id)
    await s.flush()
    expect(s.sentTo(c.phone).map((m) => m.type)).toEqual(['chat', 'image'])
    expect(getTask(s.db, t!.id)!.status).toBe('sent')
  })

  it('单独暂停这位达人：不识别 TA 发来的图片，也不写回复', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' }, vision: { mediaDir: createTestDir() } })
    const c = s.creator('15559051', { stage: STAGE.talking })
    pauseAi(s.flowCtx, c.id)
    const m = s.conn.simulateReply(c.phone, '', { type: 'image' })
    s.conn.setMedia(m.id, { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]), mimetype: 'image/png' })
    await s.settle()
    await seconds(s, 30)
    expect(s.primary.seen).toHaveLength(0)
    expect(s.primary.calls).toHaveLength(0)
    expect(getMessageByWaId(s.db, m.id)!.vision?.status).toBe('off')
    expect(barState(s.flowCtx, c.id, null).reason).toContain('暂停')
  })
})
