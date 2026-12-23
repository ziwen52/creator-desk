import { describe, expect, it } from 'vitest'
import { getRun } from '../../src/core/ai'
import { getCreatorByPhone, updateCreators } from '../../src/core/creators'
import { listTasks } from '../../src/core/outbox'
import { out, setupAi } from '../helpers/ai-setup'
import { HOUR, MIN } from '../helpers/flow-setup'
import { STAGE } from '../../src/core/stages'

const SEC = 1000

describe('回复：新消息 → 合并等待 → 调用 → 按档位处理', () => {
  it('影子档：只记录，不发送、不出草稿', async () => {
    const s = setupAi({ settings: { mergeWaitSec: 60 } })
    s.primary.push({ text: out() })
    const c = s.creator('15550001', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'hello, tell me more')
    await s.advanceAi(30 * SEC, 10 * SEC)
    expect(s.primary.calls).toHaveLength(0)
    await s.advanceAi(40 * SEC, 10 * SEC)
    expect(s.primary.calls).toHaveLength(1)
    const [run] = s.called(c.id)
    expect(run).toMatchObject({ trigger: 'reply', tier: 'shadow', outcome: 'logged', draftText: 'Thanks for your message! (test reply)' })
    expect(s.drafts(c.id)).toHaveLength(0)
    expect(s.aiTasks(c.id)).toHaveLength(0)
    expect(s.sentTo(c.phone)).toHaveLength(0)
    // 影子档不执行判断
    expect(s.get(c.id).intentNote).toBeNull()
  })

  it('草稿档：出草稿；发送走发件箱（source = AI），记录改动程度', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    s.primary.push({ text: out() })
    const c = s.creator('15550002', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'hi')
    await s.advanceAi(2 * MIN)
    const [d] = s.drafts(c.id)
    expect(d).toBeDefined()
    expect(s.sentTo(c.phone)).toHaveLength(0)
    const { sendDraft } = await import('../../src/core/ai')
    const r = sendDraft(s.flowCtx, d!.id, 'Thanks for your message! (edited by me)')
    expect(r.outcome).toBe('edited')
    expect(r.editRatio).toBeGreaterThan(0)
    await s.flush()
    expect(s.sentTo(c.phone).map((m) => m.text)).toEqual(['Thanks for your message! (edited by me)'])
    expect(s.aiTasks(c.id)).toHaveLength(1)
    expect(getRun(s.db, d!.id)).toMatchObject({ outcome: 'edited', finalText: 'Thanks for your message! (edited by me)' })
    // 草稿档执行判断：意向备注只记录，阶段不变
    expect(s.get(c.id)).toMatchObject({ intentNote: '测试意向备注', intentSource: 'AI', stage: STAGE.talking })
  })

  it('自动档：没被拦下的进发件箱并发出', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    s.primary.push({ text: out() })
    const c = s.creator('15550003', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'hi')
    await s.advanceAi(2 * MIN)
    expect(s.sentTo(c.phone).map((m) => m.text)).toEqual(['Thanks for your message! (test reply)'])
    expect(s.aiTasks(c.id)).toHaveLength(1)
    expect(s.called(c.id)[0]).toMatchObject({ outcome: 'queued', tier: 'auto' })
  })

  it('连发三条只调用一次，三条都在聊天记录里', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto', mergeWaitSec: 60 } })
    s.primary.push({ text: out() })
    const c = s.creator('15550004', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'first line')
    await s.advanceAi(20 * SEC, 10 * SEC)
    s.conn.simulateReply(c.phone, 'second line')
    await s.advanceAi(50 * SEC, 10 * SEC)
    s.conn.simulateReply(c.phone, 'third line')
    await s.advanceAi(3 * MIN, 10 * SEC)
    expect(s.primary.calls).toHaveLength(1)
    const user = s.primary.calls[0]!.user
    for (const t of ['first line', 'second line', 'third line']) expect(user).toContain(t)
    expect(s.sentTo(c.phone)).toHaveLength(1)
  })

  it('调用期间来了新消息：这次作废，重新调用', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    s.primary.push({ hold: true }, { text: out({ reply: 'answer to both' }) })
    const c = s.creator('15550005', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'question one')
    s.clock.advance(61 * SEC)
    const first = s.ai.tick()
    await Promise.resolve()
    expect(s.primary.pending).toBe(1)
    s.conn.simulateReply(c.phone, 'question two')
    s.primary.release({ text: out({ reply: 'stale answer' }) })
    const ends = await first
    expect(ends[0]?.kind).toBe('superseded')
    await s.advanceAi(2 * MIN, 10 * SEC)
    expect(s.primary.calls).toHaveLength(2)
    expect(s.primary.calls[1]!.user).toContain('question two')
    expect(s.sentTo(c.phone).map((m) => m.text)).toEqual(['answer to both'])
    expect(s.runs(c.id).map((r) => r.status)).toEqual(['superseded', 'done'])
  })

  it('我已经手动回复过：不调用', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    s.primary.push({ text: out() })
    const c = s.creator('15550006', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'hi')
    s.clock.advance(10 * SEC)
    s.conn.simulateManualSend(c.phone, 'my own answer')
    await s.advanceAi(2 * MIN)
    expect(s.primary.calls).toHaveLength(0)
    expect(s.runs(c.id)[0]).toMatchObject({ status: 'skipped' })
  })

  it('暂停 AI、黑名单、骗子、明确拒绝、不符合要求：不调用', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    s.primary.push({ text: out() })
    const a = s.creator('15550011', { stage: STAGE.talking, aiPaused: true })
    const b = s.creator('15550012', { stage: STAGE.talking })
    updateCreators(s.db, s.clock, [b.id], { blacklisted: true })
    const sc = s.creator('15550013', { stage: STAGE.talking })
    updateCreators(s.db, s.clock, [sc.id], { scammer: true, blacklisted: true })
    const p = s.creator('15550014', { stage: STAGE.refused })
    const u = s.creator('15550015', { stage: STAGE.unqualified })
    for (const c of [a, b, sc, p, u]) s.conn.simulateReply(c.phone, 'hello?')
    await s.advanceAi(3 * MIN)
    expect(s.primary.calls).toHaveLength(0)
    expect(listTasks(s.db).filter((t) => t.source === 'AI')).toHaveLength(0)
  })

  it('陌生号码主动发来的第一条消息：自动建档（已回复）并触发回复', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    s.primary.push({ text: out() })
    s.conn.addContact('15550020')
    s.conn.simulateReply('15550020', 'Hi, I saw your product')
    const c = getCreatorByPhone(s.db, '15550020')!
    expect(c.stage).toBe(STAGE.talking)
    await s.advanceAi(2 * MIN)
    expect(s.primary.calls).toHaveLength(1)
    expect(s.drafts(c.id)).toHaveLength(1)
  })

  it('图片 / 语音 / 视频：只告诉 AI 类型', async () => {
    const s = setupAi()
    s.primary.push({ text: out() })
    const c = s.creator('15550007', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, '', { type: 'video', mediaFileName: 'clip.mp4' })
    await s.advanceAi(2 * MIN)
    const user = s.primary.calls[0]!.user
    expect(user).toContain('[对方发了一段视频]')
    expect(user).not.toContain('clip.mp4')
    expect(user).not.toContain(c.phone)
    expect(user).toContain(`#${c.id}`)
  })

  it('同一个触发来 100 次只调用 1 次', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    s.primary.push({ text: out() })
    const c = s.creator('15550008', { stage: STAGE.talking })
    const msg = s.conn.simulateReply(c.phone, 'hi')
    const incoming = { id: msg.id, chatId: msg.chatId, phone: c.phone, direction: 'in' as const, at: s.clock.now(), type: 'chat', text: 'hi' }
    for (let i = 0; i < 100; i++) s.ai.onIncoming(incoming, 'live')
    await s.advanceAi(2 * MIN)
    for (let i = 0; i < 100; i++) {
      s.ai.onIncoming(incoming, 'live')
      await s.ai.tick()
    }
    await s.advanceAi(5 * MIN)
    expect(s.primary.calls).toHaveLength(1)
    expect(s.sentTo(c.phone)).toHaveLength(1)
  })

  it('AI 总开关关闭：完全不调用', async () => {
    const s = setupAi({ settings: { enabled: false } })
    s.primary.push({ text: out() })
    const c = s.creator('15550009', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'hi')
    await s.advanceAi(3 * MIN)
    expect(s.primary.calls).toHaveLength(0)
    expect(s.runs(c.id)).toHaveLength(0)
  })
})
