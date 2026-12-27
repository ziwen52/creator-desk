/**
 * M3 验收修改：不用关键词判断回复、黑名单只放骗子、迁移原黑名单、LID 陌生号码建档与合并、主动联系的达人走完整流程。
 */
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../src/core/clock'
import { editablePatchSchema, getCreator, insertCreator, listCreators, updateCreators } from '../../src/core/creators'
import { builtinMigrations, openDatabase } from '../../src/core/db'
import {
  advance,
  approveItem,
  enterExplain,
  markArrived,
  setPolicy,
  skipItem,
  explain,
  listLog,
  markScammer,
  pendingReplies,
  pendingReviews,
  refuseExplicitly,
  applyAiSuggestion,
  setStageManually,
  undoLog
} from '../../src/core/flow'
import { listConversations, listMessages } from '../../src/core/messages'
import { enqueueOpeners } from '../../src/core/flow'
import { enqueue, listTasks } from '../../src/core/outbox'
import { DAY, HOUR, setupFlow } from '../helpers/flow-setup'
import { createTestDir } from '../helpers/test-dir'
import { STAGE } from '../../src/core/stages'

/** 让异步的号码换算跑完 */
const settle = () => new Promise((r) => setTimeout(r, 0))

async function opened(s: ReturnType<typeof setupFlow>, phone: string) {
  const c = s.creator(phone)
  enqueueOpeners(s.db, s.clock, [c.id], 'auto')
  await s.flush()
  expect(s.get(c.id).stage).toBe(STAGE.connected)
  return c
}

describe('明确拒绝（我点按钮）', () => {
  it('不进黑名单；取消全部待发任务，之后不产生任何自动任务；对方再发消息照常入库并进「达人有新回复」；可撤销', async () => {
    const s = setupFlow()
    const c = await opened(s, '15550401')
    await s.advance(48 * HOUR + 20 * 60_000) // 第 2 轮已发
    enqueue(s.db, s.clock, { key: `follow:${c.id}:x`, creatorId: c.id, phone: c.phone, scheduledAt: s.clock.now() + DAY, body: 'x', images: [], templateId: null, source: '测试', mode: 'auto' })
    refuseExplicitly(s.ctx, c.id, '对方说不需要')
    expect(s.get(c.id)).toMatchObject({ stage: STAGE.refused, blacklisted: false, scammer: false })
    expect(s.tasksFor(c.id).filter((t) => t.status === 'pending')).toHaveLength(0)
    const sentBefore = s.sentTo(c.phone).length
    await s.advance(30 * DAY, 6 * HOUR)
    expect(s.sentTo(c.phone)).toHaveLength(sentBefore)
    expect(s.tasksFor(c.id).filter((t) => t.status === 'pending')).toHaveLength(0)

    s.conn.simulateReply(c.phone, 'actually, what do you have?')
    expect(s.get(c.id).stage).toBe(STAGE.refused)
    expect(listMessages(s.db, c.phone).at(-1)?.body).toBe('actually, what do you have?')
    expect(pendingReplies(s.ctx).map((r) => r.creatorId)).toContain(c.id)
    expect(s.tasksFor(c.id).filter((t) => t.status === 'pending')).toHaveLength(0)

    const log = listLog(s.db, c.id, 10).find((l) => l.to === STAGE.refused)!
    expect(log.undoable).toBe(true)
    undoLog(s.ctx, log.id)
    expect(s.get(c.id).stage).toBe(STAGE.connected)
  })

  it('开场白不会发给明确拒绝、不符合要求的达人；发件箱发送前也按阶段拦住', async () => {
    const s = setupFlow()
    const a = s.creator('15550402')
    const b = s.creator('15550403')
    refuseExplicitly(s.ctx, a.id, '')
    setStageManually(s.ctx, b.id, STAGE.unqualified, '')
    const r = enqueueOpeners(s.db, s.clock, [a.id, b.id], 'auto')
    expect(r.added).toBe(0)
    expect(r.skipped.map((x) => x.reason)).toEqual(['阶段是「明确拒绝」，不发开场白', '阶段是「不符合要求」，不发开场白'])
    // 已经在发件箱里的任务：发送前实时检查阶段
    for (const c of [a, b]) enqueue(s.db, s.clock, { key: `other:${c.id}`, creatorId: c.id, phone: c.phone, scheduledAt: s.clock.now(), body: 'x', images: [], templateId: null, source: '测试', mode: 'auto' })
    await s.flush()
    expect(s.conn.sent).toHaveLength(0)
    expect(listTasks(s.db).map((t) => t.reason).sort()).toEqual(['达人阶段是「不符合要求」，不再发消息', '达人阶段是「明确拒绝」，不再发消息'].sort())
  })
})

describe('黑名单只放骗子', () => {
  it('明确拒绝、AI 建议明确拒绝、暂不感兴趣、手动改阶段都不进黑名单；只有「标记为骗子」会', () => {
    const s = setupFlow()
    const [a, b, c, d, e] = ['15550411', '15550412', '15550413', '15550414', '15550415'].map((p) => s.creator(p, { stage: STAGE.talking }))
    refuseExplicitly(s.ctx, a!.id, '')
    applyAiSuggestion(s.ctx, b!.id, STAGE.refused, '测试')
    setStageManually(s.ctx, c!.id, STAGE.notNow, '')
    setStageManually(s.ctx, d!.id, STAGE.refused, '')
    expect(listCreators(s.db, { blacklisted: true })).toHaveLength(0)
    markScammer(s.ctx, e!.id, '要求先付款')
    expect(listCreators(s.db, { blacklisted: true }).map((x) => x.id)).toEqual([e!.id])
  })

  it('编辑资料 / 批量修改的入参不接受黑名单字段', () => {
    expect(editablePatchSchema.safeParse({ blacklisted: true }).success).toBe(false)
    expect(editablePatchSchema.safeParse({ scammer: true }).success).toBe(false)
    expect(editablePatchSchema.safeParse({ brand: '示例品牌' }).success).toBe(true)
  })
})

describe('迁移 006：原黑名单', () => {
  it('非骗子移出黑名单、阶段设为明确拒绝并记录「迁移：原黑名单」；骗子不变；迁移前备份', () => {
    const dir = createTestDir()
    const file = join(dir, 'app.sqlite')
    const clock = createManualClock(Date.UTC(2026, 11, 1))
    const upTo5 = builtinMigrations().filter((m) => m.version <= 5)
    const first = openDatabase({ file, clock, migrations: upTo5 })
    // 旧结构的库：直接写表（新版的建档函数要用后来的迁移）
    const mk = (phone: string, stage: string) =>
      Number(first.db.prepare('INSERT INTO creators (phone, stage, created_at, updated_at) VALUES (?, ?, ?, ?)').run(phone, stage, clock.now(), clock.now()).lastInsertRowid)
    const quit = mk('15550421', STAGE.talking)
    const refused = mk('15550422', STAGE.refused)
    const scam = mk('15550423', STAGE.unqualified)
    const normal = mk('15550424', STAGE.connected)
    updateCreators(first.db, clock, [quit, refused], { blacklisted: true, blacklistReason: '退订' })
    updateCreators(first.db, clock, [scam], { blacklisted: true, scammer: true, blacklistReason: '骗子：示例' })
    first.db.close()

    const second = openDatabase({ file, clock })
    expect(second.migration.applied).toContain(6)
    expect(second.migration.backupPath).not.toBeNull()
    const db = second.db
    expect(getCreator(db, quit)).toMatchObject({ stage: STAGE.refused, blacklisted: false, blacklistReason: null })
    expect(getCreator(db, refused)).toMatchObject({ stage: STAGE.refused, blacklisted: false })
    expect(getCreator(db, scam)).toMatchObject({ stage: STAGE.unqualified, blacklisted: true, scammer: true, blacklistReason: '骗子：示例' })
    expect(getCreator(db, normal)).toMatchObject({ stage: STAGE.connected, blacklisted: false, phonePending: false })
    expect(listLog(db, quit, 5)[0]).toMatchObject({ kind: 'stage', from: STAGE.talking, to: STAGE.refused, reason: '迁移：原黑名单' })
    expect(listLog(db, scam, 5)).toHaveLength(0)
    db.close()
  })
})

describe('LID 陌生号码', () => {
  it('换算不出手机号 → 先用 LID 建档并标「号码待解析」，不发消息；换算出来后改为手机号，消息和记录都在', async () => {
    const s = setupFlow()
    s.conn.addContact('15550431', { lid: '900431@lid', lidResolvable: false })
    s.conn.simulateReply('15550431', 'hi, I saw your post')
    await settle()
    const [c] = listCreators(s.db, { origin: 'inbound' })
    expect(c).toMatchObject({ phone: '900431@lid', phonePending: true, stage: STAGE.talking, source: '主动联系' })
    expect(s.alertsFor(c!.id).some((a) => a.kind === 'new_inbound')).toBe(true)
    expect(pendingReplies(s.ctx).map((r) => r.creatorId)).toEqual([c!.id])
    expect(explain(s.ctx, c!.id).recent.some((l) => l.reason.includes('号码待解析'))).toBe(true)
    // 号码待解析期间，合作准备中的停留提醒也不发
    advance(s.ctx, c!.id)
    expect(s.get(c!.id).stage).toBe(STAGE.prep)
    expect(explain(s.ctx, c!.id).blockers).toContain('号码待解析：换算出手机号后才能发送')

    s.conn.setLidResolvable('15550431', true)
    await s.sync.resolvePendingPhones()
    const after = s.get(c!.id)
    expect(after).toMatchObject({ phone: '15550431', phonePending: false, stage: STAGE.prep })
    expect(listCreators(s.db)).toHaveLength(1)
    expect(listMessages(s.db, '15550431')).toHaveLength(1)
    expect(listLog(s.db, c!.id, 5)[0]).toMatchObject({ kind: 'merge', from: '900431@lid', to: '15550431' })
    expect(explain(s.ctx, c!.id).blockers).not.toContain('号码待解析：换算出手机号后才能发送')
  })

  it('已有同号记录 → 合并进那条记录（阶段记录、资料一起），不新建；已建联的转为沟通中', async () => {
    const s = setupFlow()
    const known = await opened(s, '15550432')
    s.conn.addContact('15550432', { lid: '900432@lid', lidResolvable: false })
    s.conn.simulateReply('15550432', `my tiktok https://www.tiktok.com/@sample.merge`)
    await settle()
    const pending = listCreators(s.db).find((c) => c.phonePending)!
    expect(pending).toMatchObject({ phone: '900432@lid', stage: STAGE.talking, tkAccount: null }) // 不从消息里识别
    updateCreators(s.db, s.clock, [pending.id], { tkAccount: '@sample.merge' }) // 我在号码待解析的记录上手填

    s.conn.setLidResolvable('15550432', true)
    await s.sync.resolvePendingPhones()
    expect(listCreators(s.db).map((c) => c.id)).toEqual([known.id])
    expect(s.get(known.id)).toMatchObject({ phone: '15550432', stage: STAGE.talking, tkAccount: '@sample.merge', phonePending: false })
    const log = listLog(s.db, known.id, 20)
    expect(log.some((l) => l.kind === 'merge' && l.from === '900432@lid')).toBe(true)
    expect(log.some((l) => l.reason.includes('号码待解析') && l.kind === 'stage')).toBe(true) // LID 记录上的阶段记录移过来了
    expect(listConversations(s.db).map((x) => x.key)).toEqual(['15550432'])
    expect(listMessages(s.db, '15550432').map((m) => m.direction)).toEqual(['out', 'in'])
    // 跟进照常停止
    expect(s.tasksFor(known.id).filter((t) => t.status === 'pending')).toHaveLength(0)
  })

  it('能直接换算出手机号的 LID 消息照常归到已有记录，不建「号码待解析」', async () => {
    const s = setupFlow()
    const known = await opened(s, '15550433')
    s.conn.addContact('15550433', { lid: '900433@lid', lidResolvable: true })
    s.conn.simulateReply('15550433', 'hello')
    await settle()
    expect(listCreators(s.db).map((c) => c.id)).toEqual([known.id])
    expect(s.get(known.id).stage).toBe(STAGE.talking)
  })
})

describe('主动联系的号码和表里的号码一样处理', () => {
  it('建档后阶段是沟通中；之后停留提醒、清单、人工接管和表里的号码完全一致；对方发链接、发视频清单和阶段都不会自己变', async () => {
    const s = setupFlow()
    const table = s.creator('15550440', { stage: STAGE.talking })
    s.conn.addContact('15550441')
    s.conn.simulateReply('15550441', 'Hi! I want to collaborate')
    const inbound = listCreators(s.db, { origin: 'inbound' })[0]!
    expect(inbound).toMatchObject({ stage: STAGE.talking, source: '主动联系' })
    expect(listCreators(s.db, { origin: 'outreach' }).map((c) => c.id)).toEqual([table.id])
    const both = [table, inbound]
    const same = <T>(f: (id: number) => T) => expect(f(inbound.id)).toEqual(f(table.id))
    // 只比较用了哪条话术（{客户名} 不同：表里的有名字，主动联系的用默认称呼）
    const sentTexts = (id: number) => s.sentTo(s.get(id).phone).map((m) => m.text.split(' ')[0])
    const alertKinds = (id: number) => s.alertsFor(id).filter((a) => a.kind !== 'new_inbound').map((a) => a.kind).sort()

    await s.advance(3 * DAY, HOUR)
    for (const c of both) expect(s.sentTo(c.phone)).toHaveLength(0)

    for (const c of both) {
      advance(s.ctx, c.id)
      expect(s.get(c.id).stage).toBe(STAGE.prep)
    }
    same(alertKinds)
    for (const c of both) s.conn.simulateReply(c.phone, 'https://www.amazon.com/shop/sample.x @sample.x')
    for (const c of both) s.conn.simulateReply(c.phone, '', { type: 'video', mediaFileName: 'clip.mp4' })
    for (const c of both) expect(s.get(c.id)).toMatchObject({ stage: STAGE.prep, amazonStatus: '未收到', videoStatus: '未收到', amazonUrl: null })
    await s.advance(2 * DAY + 20 * 60_000)
    // AI 关闭：停留超时只通知我，两边一样，都不发
    same(sentTexts)
    expect(sentTexts(inbound.id)).toEqual([])
    same(alertKinds)
    expect(alertKinds(inbound.id)).toContain('todo')

    for (const c of both) {
      markArrived(s.ctx, c.id, 'video')
      markArrived(s.ctx, c.id, 'amazon')
      skipItem(s.ctx, c.id, 'tk', '这次不用')
    }
    await s.advance(13 * HOUR)
    same(alertKinds)
    expect(pendingReviews(s.ctx).filter((r) => r.creatorId === inbound.id).map((r) => r.item).sort()).toEqual(['amazon', 'video'])
    for (const c of both) {
      approveItem(s.ctx, c.id, 'amazon')
      approveItem(s.ctx, c.id, 'video')
      setPolicy(s.ctx, c.id, '示例政策：寄样 1 件')
      skipItem(s.ctx, c.id, 'form', '这次不用填表')
      expect(s.get(c.id).stage).toBe(STAGE.prep) // 软件不会自动进入产品讲解
      enterExplain(s.ctx, c.id, false)
      expect(s.get(c.id).stage).toBe(STAGE.explain)
    }
    same(alertKinds)

    for (const c of both) s.conn.simulateManualSend(c.phone, 'let me explain the product')
    s.runDelayed()
    for (const c of both) expect(s.get(c.id).takeoverUntil).not.toBeNull()
    same((id) => {
      const w = explain(s.ctx, id)
      return { stage: w.stage, next: w.next?.label ?? null, blockers: w.blockers, note: w.note, checklist: w.checklist.map((x) => x.status) }
    })
  })
})
