/**
 * 0.7.0 助手栏：视频 / 链接的一键提示、影子档建议一键应用、合并等待默认 10 秒、草稿过时和没有草稿的原因。
 * 号码、链接、聊天内容都是虚构的测试数据。
 */
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { barState, decideShadowSuggestion, DEFAULT_AI_SETTINGS, getRun, NEVER_AI_STAGES } from '../../src/core/ai'
import { createManualClock } from '../../src/core/clock'
import { builtinMigrations, getSetting, openDatabase, setSetting } from '../../src/core/db'
import { dismissAlert, firstLink, listHints, useHint } from '../../src/core/flow'
import { STAGE } from '../../src/core/stages'
import { out, setupAi } from '../helpers/ai-setup'
import { setupFlow } from '../helpers/flow-setup'
import { createTestDir } from '../helpers/test-dir'

const SEC = 1000

describe('视频 / 链接：一键提示（不判断内容）', () => {
  it('收到视频 → 提示「设为验证视频」，点了变待审核，提示消失', () => {
    const s = setupFlow()
    const c = s.creator('15557001', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, '', { type: 'video' })
    const [h] = listHints(s.ctx, c.id)
    expect(h?.title).toContain('收到视频')
    useHint(s.ctx, h!.id, 'video')
    expect(s.get(c.id).videoStatus).toBe('待审核')
    expect(listHints(s.ctx, c.id)).toHaveLength(0)
  })

  it('收到链接 → 预填链接，填为 TK 账号；只有 TK 账号那一项变待审核', () => {
    const s = setupFlow()
    const c = s.creator('15557002', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'my page: https://www.tiktok.com/@demo_creator.')
    const [h] = listHints(s.ctx, c.id)
    expect(h?.body).toBe('https://www.tiktok.com/@demo_creator')
    useHint(s.ctx, h!.id, 'tkAccount', '@demo_creator')
    expect(s.get(c.id)).toMatchObject({ tkAccount: '@demo_creator', tkStatus: '待审核', amazonStatus: '未收到' })
  })

  it('0.7.2：我方发出的链接、补抓到的旧消息不产生按钮；刚补抓到的近期消息照常提示', () => {
    const s = setupFlow()
    const c = s.creator('15557004', { stage: STAGE.talking })
    s.clock.advance(10 * 3_600_000)
    const now = s.clock.now()
    const msg = (id: string, direction: 'in' | 'out', at: number) => ({ id, chatId: `${c.phone}@c.us`, phone: c.phone, direction, at, type: 'video', text: 'https://example.com/demo' })
    s.engine.onStored(msg('O1', 'out', now), 'live')
    s.engine.onStored(msg('I1', 'in', now - 7 * 3_600_000), 'catchup')
    expect(listHints(s.ctx, c.id)).toHaveLength(0)
    s.engine.onStored(msg('I2', 'in', now - 60_000), 'catchup')
    expect(listHints(s.ctx, c.id)).toHaveLength(2)
    expect(s.get(c.id)).toMatchObject({ stage: STAGE.talking, videoStatus: '未收到', amazonStatus: '未收到' })
  })

  it('忽略后同一条不再提示；普通文字不提示', () => {
    const s = setupFlow()
    const c = s.creator('15557003', { stage: STAGE.talking })
    const m = s.conn.simulateReply(c.phone, 'see https://example.com/demo')
    const [h] = listHints(s.ctx, c.id)
    dismissAlert(s.ctx, h!.id)
    // 同一条消息再处理一次（例如编辑后重新入流程）
    s.engine.onStored({ id: m.id, chatId: m.chatId, phone: c.phone, direction: 'in', at: m.at, type: 'chat', text: m.text }, 'live')
    expect(listHints(s.ctx, c.id)).toHaveLength(0)
    s.conn.simulateReply(c.phone, 'hello there')
    expect(listHints(s.ctx, c.id)).toHaveLength(0)
    expect(firstLink('no link here')).toBeNull()
  })
})

describe('影子档：建议是一键按钮，不自动应用', () => {
  it('影子建议点了才写入；忽略的不写；处理过的不能再点', async () => {
    const s = setupAi()
    s.primary.push({ text: out({ intent_note: '愿意合作（测试）', extracted: { tk_account: '@demo_shadow' } }) })
    const c = s.creator('15557010', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'hi, interested')
    await s.advanceAi(30 * SEC, 5 * SEC)
    const [run] = s.called(c.id)
    expect(run!.tier).toBe('shadow')
    expect(s.get(c.id).intentNote).toBeNull()
    const sug = run!.suggestions.filter((x) => x.status === 'shadow')
    const intent = sug.find((x) => x.kind === 'intent')!
    decideShadowSuggestion(s.flowCtx, run!.id, intent.id, true)
    expect(s.get(c.id).intentNote).toBe('愿意合作（测试）')
    const other = sug.find((x) => x.id !== intent.id)
    if (other) {
      decideShadowSuggestion(s.flowCtx, run!.id, other.id, false)
      expect(getRun(s.db, run!.id)!.suggestions.find((x) => x.id === other.id)!.status).toBe('discarded')
    }
    expect(() => decideShadowSuggestion(s.flowCtx, run!.id, intent.id, true)).toThrow()
  })
})

describe('AI 反应：合并等待默认 10 秒、过时标记、没有草稿的原因', () => {
  it('默认 10 秒；旧数据里的 60 秒迁移成 10 秒', () => {
    expect(DEFAULT_AI_SETTINGS.mergeWaitSec).toBe(10)
    const dir = createTestDir()
    const file = join(dir, 'app.sqlite')
    const clock = createManualClock(Date.UTC(2026, 0, 5))
    const base = builtinMigrations()
    const before = base.filter((m) => m.version < 14)
    const first = openDatabase({ file, clock, migrations: before })
    setSetting(first.db, clock, 'ai.settings', { enabled: true, mergeWaitSec: 60 })
    first.db.close()
    const second = openDatabase({ file, clock, migrations: base })
    expect(getSetting(second.db, 'ai.settings')).toMatchObject({ enabled: true, mergeWaitSec: 10 })
    second.db.close()
  })

  it('等待合并 → 影子档原因；对方再发消息后影子内容过时', async () => {
    const s = setupAi({ settings: { tierGlobal: 'shadow' } })
    s.primary.push({ text: out() }, { text: out() })
    const c = s.creator('15557020', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'first')
    const waiting = barState(s.flowCtx, c.id, s.ai.pending(c.id))
    expect(waiting.reason).toContain('等待合并')
    expect(waiting.pending!.dueAt - s.clock.now()).toBe(10 * SEC)
    await s.advanceAi(20 * SEC, 5 * SEC)
    const done = barState(s.flowCtx, c.id, s.ai.pending(c.id))
    expect(done.reason).toContain('影子档')
    const [run] = s.called(c.id)
    s.clock.advance(SEC)
    s.conn.simulateReply(c.phone, 'second')
    const later = barState(s.flowCtx, c.id, s.ai.pending(c.id))
    expect(later.latestInAt!).toBeGreaterThan(run!.createdAt)
  })

  it('阶段不归 AI、最后一条是我发的：各写一行原因', () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    const c = s.creator('15557021', { stage: NEVER_AI_STAGES[0]! })
    s.conn.simulateReply(c.phone, 'hello')
    expect(barState(s.flowCtx, c.id, null).reason).toContain('不在 AI 可以处理的阶段')
    const d = s.creator('15557022', { stage: STAGE.talking })
    s.conn.simulateReply(d.phone, 'hello')
    s.clock.advance(SEC)
    s.conn.simulateManualSend(d.phone, 'got it')
    expect(barState(s.flowCtx, d.id, null).reason).toContain('等对方回复')
  })
})
