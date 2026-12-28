/**
 * 0.7.4 「未注册 WhatsApp」：发送失败 / 打开对话提示未注册就改阶段；像缺了 +1 的先请我检查；批量建联跳过；重新检查能改回；升级整理旧数据。
 * 号码都是虚构的（美国 555 号段等），写成带空格的形式再去掉空格。
 */
import { describe, expect, it } from 'vitest'
import { todoView } from '../../src/core/ai'
import { getCreatorByPhone, insertCreator, listCreators, type CreatorPatch } from '../../src/core/creators'
import {
  enqueueOpeners,
  dismissAlert,
  fixPhones,
  handleOpenNotRegistered,
  listAttention,
  listLog,
  migrateNotRegistered,
  phoneIssues,
  recheckRegistration,
  remindAttention,
  requeueNotRegistered,
  setStageManually,
  undoLog
} from '../../src/core/flow'
import { enqueue, listTasks, NOT_REGISTERED_REASON } from '../../src/core/outbox'
import { STAGE, stageIs } from '../../src/core/stages'
import { DAY, MIN, setupFlow } from '../helpers/flow-setup'

const d = (s: string): string => s.replace(/ /g, '')
type S = ReturnType<typeof setupFlow>
const FULL = d('1 415 555 2671')
const SHORT = d('415 555 2671')
/** 10 位、当国际号码也有效（补 +1 也有效） */
const AMBIGUOUS = d('659 654 5678')

/** WhatsApp 上查不到的达人（不加进 FakeConnection 的联系人） */
const unknown = (s: S, phone: string, patch: CreatorPatch = {}) => insertCreator(s.db, s.clock, { phone, name: `达人${phone.slice(-2)}`, source: '导入', ...patch })!
const open = (s: S, ...ids: number[]) => enqueueOpeners(s.db, s.clock, ids, 'auto', () => 0)
const check = (s: S) => (phone: string) => s.conn.checkNumber(phone)
const recheck = (s: S, ids: number[], confirmed = false) => recheckRegistration(s.ctx, check(s), ids, { confirmed })
const attention = (s: S, id: number) => listAttention(s.db).filter((a) => a.creatorId === id)

async function failedOpener(phone: string) {
  const s = setupFlow()
  const c = unknown(s, phone)
  expect(open(s, c.id).added).toBe(1)
  await s.flush()
  expect(s.tasksFor(c.id)[0]).toMatchObject({ status: 'failed', reason: NOT_REGISTERED_REASON })
  s.clock.advance(MIN)
  return { s, c }
}

describe('发现未注册', () => {
  it('是结束状态、不再发消息，不进黑名单、不算拒绝', () => {
    expect(['end', 'neverSend', 'refusal', 'aiChoice'].map((p) => stageIs(STAGE.notRegistered, p as 'end'))).toEqual([true, true, false, false])
  })

  it('开场白发送失败：自动改成未注册，变化记录写明原因和时间，可以撤销', async () => {
    const { s, c } = await failedOpener(FULL)
    expect(s.get(c.id)).toMatchObject({ stage: STAGE.notRegistered, blacklisted: false })
    const [log] = listLog(s.db, c.id)
    expect(log).toMatchObject({ kind: 'stage', from: STAGE.uncontacted, to: STAGE.notRegistered, auto: true, undoable: true })
    expect(log!.reason).toContain('发送失败')
    expect(log!.reason).toContain('未注册')
    expect(log!.at).toBeGreaterThan(0)
    expect(attention(s, c.id)).toEqual([])
    undoLog(s.ctx, log!.id)
    expect(s.get(c.id).stage).toBe(STAGE.uncontacted)
  })

  it('不是开场白的任务失败也一样；其他待发任务一起取消', async () => {
    const s = setupFlow()
    const c = unknown(s, FULL, { stage: STAGE.connected })
    const add = (key: string, at: number) => enqueue(s.db, s.clock, { key, creatorId: c.id, phone: c.phone, scheduledAt: at, body: '测试', source: '手动选素材' })
    add(`manual:${c.id}:1:a`, s.clock.now())
    add(`manual:${c.id}:1:b`, s.clock.now() + DAY)
    await s.flush()
    expect(s.get(c.id).stage).toBe(STAGE.notRegistered)
    expect(s.tasksFor(c.id).map((t) => t.status).sort()).toEqual(['cancelled', 'failed'])
  })

  it('打开对话时提示未注册：同样处理；没建档、已经结束的不动', () => {
    const s = setupFlow()
    const c = unknown(s, FULL)
    const refused = unknown(s, d('1 415 555 2672'), { stage: STAGE.refused })
    expect(handleOpenNotRegistered(s.ctx, FULL)).toBe('marked')
    expect(listLog(s.db, c.id)[0]!.reason).toContain('打开对话')
    expect(handleOpenNotRegistered(s.ctx, refused.phone)).toBe('ignored')
    expect(s.get(refused.id).stage).toBe(STAGE.refused)
    expect(handleOpenNotRegistered(s.ctx, d('1 415 555 2673'))).toBe('ignored')
  })

  it('对方发来了消息：号码能用，转为沟通中', async () => {
    const { s, c } = await failedOpener(FULL)
    s.conn.addContact(FULL)
    s.conn.simulateReply(FULL, 'hello')
    expect(s.get(c.id).stage).toBe(STAGE.talking)
  })
})

describe('可能缺了 +1', () => {
  it('10 位号码不直接标：进「需要你处理」，待办带「检查号码格式」；再发开场白会跳过（点了已处理也一样）', async () => {
    const { s, c } = await failedOpener(SHORT)
    expect(s.get(c.id).stage).toBe(STAGE.uncontacted)
    expect(attention(s, c.id)).toHaveLength(1)
    const item = todoView(s.ctx).people.find((p) => p.creatorId === c.id)!.items[0]!
    expect(item).toMatchObject({ kind: 'attention', phoneCheck: true })
    expect(item.text).toContain('可能缺了 +1')
    dismissAlert(s.ctx, item.alertId!)
    const r = open(s, c.id)
    expect(r).toMatchObject({ added: 0, existing: 0 })
    expect(r.skipped[0]!.reason).toContain('可能缺了 +1')
  })

  it('修正号码后：提示消失，重新检查已注册，可以重新建联', async () => {
    const { s, c } = await failedOpener(SHORT)
    s.conn.addContact(FULL)
    const r = fixPhones(s.ctx, [c.id])
    expect(r).toMatchObject({ fixed: 1, recheck: [c.id] })
    expect(attention(s, c.id)).toEqual([])
    expect(await recheck(s, r.recheck)).toMatchObject({ registered: 1, unregistered: 0 })
    expect(s.get(c.id)).toMatchObject({ phone: FULL, stage: STAGE.uncontacted })
    expect(open(s, c.id).added).toBe(1)
    await s.flush()
    expect(s.get(c.id).stage).toBe(STAGE.connected)
    // 已经发出去了：以前失败的那条不再重新排队，不会发两次
    expect(requeueNotRegistered(s.ctx, [c.id])).toBe(0)
  })

  it('修正号码后仍未注册：自动检查之后标成未注册', async () => {
    const { s, c } = await failedOpener(SHORT)
    await recheck(s, fixPhones(s.ctx, [c.id]).recheck)
    expect(s.get(c.id)).toMatchObject({ phone: FULL, stage: STAGE.notRegistered })
  })

  it('我确认号码没问题：仍未注册才标；已注册就可以重新建联', async () => {
    const { s, c } = await failedOpener(SHORT)
    expect(await recheck(s, [c.id])).toMatchObject({ needCheck: 1 })
    expect(s.get(c.id).stage).toBe(STAGE.uncontacted)
    expect(await recheck(s, [c.id], true)).toMatchObject({ unregistered: 1 })
    expect(s.get(c.id).stage).toBe(STAGE.notRegistered)
    expect(attention(s, c.id)).toEqual([])

    const b = await failedOpener(SHORT)
    b.s.conn.addContact(SHORT)
    expect(await recheck(b.s, [b.c.id], true)).toMatchObject({ registered: 1 })
    expect(attention(b.s, b.c.id)).toEqual([])
    expect(open(b.s, b.c.id).added).toBe(1)
  })

  it('当国际号码也有效的 10 位号码：发送提示未注册后才列进「检查号码格式」，标明有歧义', async () => {
    const s0 = setupFlow()
    unknown(s0, AMBIGUOUS)
    expect(phoneIssues(s0.ctx)).toEqual([])
    const { s, c } = await failedOpener(AMBIGUOUS)
    expect(attention(s, c.id)).toHaveLength(1)
    expect(phoneIssues(s.ctx)).toMatchObject([{ creatorId: c.id, fixed: `1${AMBIGUOUS}`, ambiguous: true }])
    expect(fixPhones(s.ctx, [c.id]).fixed).toBe(1)
    expect(s.get(c.id).phone).toBe(`1${AMBIGUOUS}`)
  })

  it('未注册的那条合并进已有达人：不把「未注册」带过去', async () => {
    const { s, c } = await failedOpener(SHORT)
    setStageManually(s.ctx, c.id, STAGE.notRegistered, '测试')
    const good = s.creator(FULL)
    fixPhones(s.ctx, [c.id])
    expect(getCreatorByPhone(s.db, SHORT)).toBeNull()
    expect(s.get(good.id).stage).toBe(STAGE.uncontacted)
  })
})

describe('批量建联和重新检查', () => {
  it('批量建联跳过未注册的，其余照发；每次都不会再选上', async () => {
    const { s, c } = await failedOpener(FULL)
    const ok = s.creator(d('1 415 555 2699'))
    const r = open(s, c.id, ok.id)
    expect(r).toMatchObject({ added: 1, skipped: [{ creatorId: c.id }] })
    expect(r.skipped[0]!.reason).toContain(STAGE.notRegistered)
    await s.flush()
    expect(s.tasksFor(c.id)).toHaveLength(1)
    // 达人页按阶段筛选
    expect(listCreators(s.db, { stages: [STAGE.notRegistered] }).map((x) => x.id)).toEqual([c.id])
    expect(listCreators(s.db, { stages: [STAGE.uncontacted] })).toEqual([])
  })

  it('重新检查：已注册的改回未联系、可以重新建联；仍未注册的不变', async () => {
    const { s, c } = await failedOpener(FULL)
    const other = unknown(s, d('1 415 555 2675'), { stage: STAGE.notRegistered })
    s.conn.addContact(FULL)
    expect(await recheck(s, [c.id, other.id])).toEqual({ registered: 1, unregistered: 1, needCheck: 0, failed: 0 })
    expect(s.get(c.id).stage).toBe(STAGE.uncontacted)
    expect(s.get(other.id).stage).toBe(STAGE.notRegistered)
    expect(open(s, c.id)).toMatchObject({ added: 1, existing: 0 })
    // 重复点不会再加一条
    expect(open(s, c.id)).toMatchObject({ added: 0, existing: 1 })
    await s.flush()
    expect(s.sentTo(FULL)).toHaveLength(1)
    expect(s.get(c.id).stage).toBe(STAGE.connected)
  })

  it('标记之前已经走到后面阶段的：回到原来的阶段，不会被当成新达人再发开场白', async () => {
    const s = setupFlow()
    const c = unknown(s, FULL, { stage: STAGE.shipped })
    handleOpenNotRegistered(s.ctx, FULL)
    s.conn.addContact(FULL)
    await recheck(s, [c.id])
    expect(s.get(c.id).stage).toBe(STAGE.shipped)
  })

  it('没连接、出错的算没查成，不改阶段；断开后停下', async () => {
    const { s, c } = await failedOpener(FULL)
    let calls = 0
    const r = await recheckRegistration(s.ctx, () => (calls++, Promise.reject(new Error('断开'))), [c.id, c.id, 9999], { stop: () => calls >= 1 })
    expect(r).toEqual({ registered: 0, unregistered: 0, needCheck: 0, failed: 3 })
    expect(calls).toBe(1)
    expect(s.get(c.id).stage).toBe(STAGE.notRegistered)
  })
})

describe('升级时整理旧数据', () => {
  it('有未注册失败记录、还是未联系的改成未注册；缺 +1 的进「需要你处理」；只做一次、不弹通知', () => {
    const s = setupFlow()
    const failed = (phone: string, patch: CreatorPatch = {}, reason = '号码未注册 WhatsApp') => {
      const c = unknown(s, phone, patch)
      const t = enqueue(s.db, s.clock, { key: `open:${c.id}:x`, creatorId: c.id, phone, scheduledAt: s.clock.now(), body: '测试', source: '开场白' })!
      s.db.prepare(`UPDATE outbox SET status = 'failed', reason = ? WHERE id = ?`).run(reason, t.id)
      return c
    }
    const plain = failed(FULL)
    const short = failed(SHORT)
    const talking = failed(d('1 415 555 2681'), { stage: STAGE.talking })
    const network = failed(d('1 415 555 2682'), {}, '网络错误')
    const never = unknown(s, d('1 415 555 2683'))
    // 失败之后已经修正过号码、还没重发的：旧的失败不算
    const fixed = failed(d('415 555 2684'))
    s.clock.advance(MIN)
    fixPhones(s.ctx, [fixed.id])

    const before = s.notices.length
    expect(migrateNotRegistered(s.flowCtx)).toEqual({ marked: 1, needCheck: 1 })
    expect([plain, short, talking, network, never, fixed].map((c) => s.get(c.id).stage)).toEqual([
      STAGE.notRegistered, STAGE.uncontacted, STAGE.talking, STAGE.uncontacted, STAGE.uncontacted, STAGE.uncontacted
    ])
    expect(listAttention(s.db).map((a) => a.creatorId)).toEqual([short.id])
    s.clock.advance(DAY)
    expect(remindAttention(s.flowCtx)).toBe(0)
    expect(s.notices).toHaveLength(before)

    setStageManually(s.ctx, plain.id, STAGE.uncontacted, '测试：我改回来')
    expect(migrateNotRegistered(s.flowCtx)).toBeNull()
    expect(s.get(plain.id).stage).toBe(STAGE.uncontacted)
    expect(listTasks(s.db)).toHaveLength(5)
  })
})
