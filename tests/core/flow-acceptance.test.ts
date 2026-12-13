/**
 * M3 验收修改：不用关键词判断回复、黑名单只放骗子、迁移原黑名单、LID 陌生号码建档与合并、主动联系的达人走完整流程。
 */
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../src/core/clock'
import { editablePatchSchema, getCreator, insertCreator, listCreators, updateCreators } from '../../src/core/creators'
import { builtinMigrations, openDatabase } from '../../src/core/db'
import {
  approvePolicy,
  confirmDraft,
  confirmForm,
  explain,
  listLog,
  markFormFilled,
  markScammer,
  pendingReplies,
  pendingReviews,
  refuseExplicitly,
  reviewVideo,
  setIntent,
  setStageManually,
  undoLog
} from '../../src/core/flow'
import { listConversations, listMessages } from '../../src/core/messages'
import { enqueue, enqueueOpeners, listTasks } from '../../src/core/outbox'
import { DAY, HOUR, setupFlow } from '../helpers/flow-setup'
import { createTestDir } from '../helpers/test-dir'

/** 让异步的号码换算跑完 */
const settle = () => new Promise((r) => setTimeout(r, 0))

async function opened(s: ReturnType<typeof setupFlow>, phone: string) {
  const c = s.creator(phone)
  enqueueOpeners(s.db, s.clock, [c.id], 'auto')
  await s.flush()
  expect(s.get(c.id).stage).toBe('已建联')
  return c
}

describe('明确拒绝（我点按钮）', () => {
  it('不进黑名单；取消全部待发任务，之后不产生任何自动任务；对方再发消息照常入库并进「达人有新回复」；可撤销', async () => {
    const s = setupFlow()
    const c = await opened(s, '15550401')
    await s.advance(48 * HOUR + 20 * 60_000) // 第 2 轮已发
    enqueue(s.db, s.clock, { key: `follow:${c.id}:x`, creatorId: c.id, phone: c.phone, scheduledAt: s.clock.now() + DAY, body: 'x', images: [], templateId: null, source: '测试', mode: 'auto' })
    refuseExplicitly(s.ctx, c.id, '对方说不需要')
    expect(s.get(c.id)).toMatchObject({ stage: '明确拒绝', blacklisted: false, scammer: false })
    expect(s.tasksFor(c.id).filter((t) => t.status === 'pending')).toHaveLength(0)
    const sentBefore = s.sentTo(c.phone).length
    await s.advance(30 * DAY, 6 * HOUR)
    expect(s.sentTo(c.phone)).toHaveLength(sentBefore)
    expect(s.tasksFor(c.id).filter((t) => t.status === 'pending')).toHaveLength(0)

    s.conn.simulateReply(c.phone, 'actually, what do you have?')
    expect(s.get(c.id).stage).toBe('明确拒绝')
    expect(listMessages(s.db, c.phone).at(-1)?.body).toBe('actually, what do you have?')
    expect(pendingReplies(s.ctx).map((r) => r.creatorId)).toContain(c.id)
    expect(s.tasksFor(c.id).filter((t) => t.status === 'pending')).toHaveLength(0)

    const log = listLog(s.db, c.id, 10).find((l) => l.to === '明确拒绝')!
    expect(log.undoable).toBe(true)
    undoLog(s.ctx, log.id)
    expect(s.get(c.id).stage).toBe('已建联')
  })

  it('开场白不会发给明确拒绝、不符合要求的达人；发件箱发送前也按阶段拦住', async () => {
    const s = setupFlow()
    const a = s.creator('15550402')
    const b = s.creator('15550403')
    refuseExplicitly(s.ctx, a.id, '')
    setStageManually(s.ctx, b.id, '不符合要求', '')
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
  it('明确拒绝、意向明确拒绝、暂不感兴趣、手动改阶段都不进黑名单；只有「标记为骗子」会', () => {
    const s = setupFlow()
    const [a, b, c, d, e] = ['15550411', '15550412', '15550413', '15550414', '15550415'].map((p) => s.creator(p, { stage: '已回复' }))
    refuseExplicitly(s.ctx, a!.id, '')
    setIntent(s.ctx, b!.id, { intent: '明确拒绝', source: '手动' })
    setIntent(s.ctx, c!.id, { intent: '暂不感兴趣', source: '手动' })
    setStageManually(s.ctx, d!.id, '明确拒绝', '')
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
    const mk = (phone: string, stage: string) => insertCreator(first.db, clock, { phone, stage })!.id
    const quit = mk('15550421', '已回复')
    const refused = mk('15550422', '明确拒绝')
    const scam = mk('15550423', '不符合要求')
    const normal = mk('15550424', '已建联')
    updateCreators(first.db, clock, [quit, refused], { blacklisted: true, blacklistReason: '退订' })
    updateCreators(first.db, clock, [scam], { blacklisted: true, scammer: true, blacklistReason: '骗子：示例' })
    first.db.close()

    const second = openDatabase({ file, clock })
    expect(second.migration.applied).toContain(6)
    expect(second.migration.backupPath).not.toBeNull()
    const db = second.db
    expect(getCreator(db, quit)).toMatchObject({ stage: '明确拒绝', blacklisted: false, blacklistReason: null })
    expect(getCreator(db, refused)).toMatchObject({ stage: '明确拒绝', blacklisted: false })
    expect(getCreator(db, scam)).toMatchObject({ stage: '不符合要求', blacklisted: true, scammer: true, blacklistReason: '骗子：示例' })
    expect(getCreator(db, normal)).toMatchObject({ stage: '已建联', blacklisted: false, phonePending: false })
    expect(listLog(db, quit, 5)[0]).toMatchObject({ kind: 'stage', from: '已回复', to: '明确拒绝', reason: '迁移：原黑名单' })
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
    expect(c).toMatchObject({ phone: '900431@lid', phonePending: true, stage: '资料收集中', source: '主动联系' })
    expect(s.alertsFor(c!.id).some((a) => a.kind === 'new_inbound')).toBe(true)
    expect(s.alertsFor(c!.id).some((a) => a.kind === 'draft')).toBe(false) // 号码待解析，先不准备话术
    expect(pendingReplies(s.ctx).map((r) => r.creatorId)).toEqual([c!.id])
    expect(explain(s.ctx, c!.id).recent.some((l) => l.reason.includes('号码待解析'))).toBe(true)
    expect(explain(s.ctx, c!.id).blockers).toContain('号码待解析：换算出手机号后才能发送')

    s.conn.setLidResolvable('15550431', true)
    await s.sync.resolvePendingPhones()
    const after = s.get(c!.id)
    expect(after).toMatchObject({ phone: '15550431', phonePending: false, stage: '资料收集中' })
    expect(listCreators(s.db)).toHaveLength(1)
    expect(listMessages(s.db, '15550431')).toHaveLength(1)
    expect(listLog(s.db, c!.id, 5)[0]).toMatchObject({ kind: 'merge', from: '900431@lid', to: '15550431' })
    expect(s.alertsFor(c!.id).some((a) => a.kind === 'draft')).toBe(true) // 现在补上索取资料的草稿
  })

  it('已有同号记录 → 合并进那条记录（阶段记录、资料一起），不新建；已建联的转为已回复', async () => {
    const s = setupFlow()
    const known = await opened(s, '15550432')
    s.conn.addContact('15550432', { lid: '900432@lid', lidResolvable: false })
    s.conn.simulateReply('15550432', `my tiktok https://www.tiktok.com/@sample.merge`)
    await settle()
    const pending = listCreators(s.db).find((c) => c.phonePending)!
    expect(pending).toMatchObject({ phone: '900432@lid', tkAccount: '@sample.merge' })

    s.conn.setLidResolvable('15550432', true)
    await s.sync.resolvePendingPhones()
    expect(listCreators(s.db).map((c) => c.id)).toEqual([known.id])
    expect(s.get(known.id)).toMatchObject({ phone: '15550432', stage: '已回复', tkAccount: '@sample.merge', phonePending: false })
    const log = listLog(s.db, known.id, 20)
    expect(log.some((l) => l.kind === 'merge' && l.from === '900432@lid')).toBe(true)
    expect(log.some((l) => l.kind === 'checklist' && l.to?.includes('@sample.merge'))).toBe(true) // LID 记录上的记录移过来了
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
    expect(s.get(known.id).stage).toBe('已回复')
  })
})

describe('主动联系的达人走同一套规则', () => {
  it('资料收集中 → 待定政策 → 待验证视频 → 待审核视频 → 待填表 → 待确认填表 → 产品讲解；关口不自动越过，停留只提醒', async () => {
    const s = setupFlow()
    const phone = '15550441'
    s.conn.addContact(phone)
    s.conn.simulateReply(phone, 'Hi! I want to collaborate')
    const c = listCreators(s.db, { origin: 'inbound' })[0]!
    expect(c).toMatchObject({ stage: '资料收集中', source: '主动联系' })
    expect(pendingReplies(s.ctx).map((r) => r.creatorId)).toEqual([c.id])

    const confirm = async (prefix: string) => {
      const d = s.alertsFor(c.id).find((a) => a.kind === 'draft')!
      expect(d.draft!.body).toMatch(new RegExp(`^测试话术：${prefix}`))
      confirmDraft(s.ctx, d.id, d.draft!.body)
      await s.flush()
    }
    await confirm('ask_info')
    expect(s.sentTo(phone).at(-1)!.text).toMatch(/^测试话术：ask_info/)

    s.conn.simulateReply(phone, 'https://www.amazon.com/shop/sample.inbound')
    s.conn.simulateReply(phone, '@sample.inbound')
    expect(s.get(c.id).stage).toBe('待定政策')
    expect(pendingReviews(s.ctx).map((r) => r.creatorId)).toEqual([c.id])
    const sent = s.sentTo(phone).length
    await s.advance(13 * HOUR)
    expect(s.sentTo(phone)).toHaveLength(sent) // 关口：不发下一步话术
    expect(s.alertsFor(c.id).some((a) => a.kind === 'stay')).toBe(true)
    expect(s.get(c.id).stage).toBe('待定政策')

    approvePolicy(s.ctx, c.id, '示例政策：寄样 1 件')
    expect(s.get(c.id).stage).toBe('待验证视频')
    await confirm('ask_video')
    s.conn.simulateReply(phone, '', { type: 'video', mediaFileName: 'clip.mp4' })
    expect(s.get(c.id).stage).toBe('待审核视频')
    reviewVideo(s.ctx, c.id, true, '')
    expect(s.get(c.id).stage).toBe('待填表')
    await confirm('form_link')
    s.conn.simulateReply(phone, 'done, filled it')
    expect(s.get(c.id).stage).toBe('待填表')
    markFormFilled(s.ctx, c.id)
    expect(s.get(c.id).stage).toBe('待确认填表')
    confirmForm(s.ctx, c.id, true, '')
    expect(s.get(c.id).stage).toBe('产品讲解')

    // 人工接管同样适用
    s.conn.simulateManualSend(phone, 'let me explain the product')
    s.runDelayed()
    expect(s.get(c.id).takeoverUntil).not.toBeNull()
    expect(explain(s.ctx, c.id).takeoverUntil).not.toBeNull()
    expect(listLog(s.db, c.id, 50).map((l) => l.to)).toEqual(expect.arrayContaining(['资料收集中', '待定政策', '待验证视频', '待审核视频', '待填表', '待确认填表', '产品讲解']))
  })
})
