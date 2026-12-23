/**
 * 0.7.2 任务编号和「已发送」的判断：编号撞不上；被跳过、没确认的部分不能算已发送。
 * 号码、聊天内容都是虚构的测试数据。
 */
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { barState, deleteRunsFor, deliveryOf, getRun, runTaskKey, sendDraft } from '../../src/core/ai'
import { updateRun } from '../../src/core/ai/store'
import { createManualClock } from '../../src/core/clock'
import { deleteCreators, insertCreator } from '../../src/core/creators'
import { builtinMigrations, nextId, openDatabase } from '../../src/core/db'
import { enqueueOpeners, evaluateCreator, notifyStage, sendProductImages, sendTemplate } from '../../src/core/flow'
import { cancelTask, enqueue, enqueueOrSkip, getTask, listTasks, requeueTask } from '../../src/core/outbox'
import { updateTask } from '../../src/core/outbox/store'
import { STAGE } from '../../src/core/stages'
import { deleteTemplate, saveTemplate } from '../../src/core/templates'
import { out, setupAi } from '../helpers/ai-setup'
import { DAY } from '../helpers/flow-setup'
import { createTestDir } from '../helpers/test-dir'

const SEC = 1000
const IMG = `${'e'.repeat(32)}.png`
type S = ReturnType<typeof setupAi>

const picture = (s: S) => saveTemplate(s.db, s.clock, null, { name: '测试产品图', purpose: 'product_images', body: '', images: [IMG, IMG] })
/** 对方来一条消息，AI 写好一条带产品图的草稿 */
async function drafted(s: S, phone: string, productId: number | null, reply = 'words (test)') {
  const c = s.creator(phone, { stage: STAGE.talking })
  s.primary.push({ text: out({ reply, product_image_template_id: productId }) })
  s.conn.simulateReply(phone, 'hello (test)')
  await s.advanceAi(12 * SEC, SEC)
  return { c, d: s.drafts(c.id)[0]! }
}
const attention = (s: S, id: number) => s.alerts(id).filter((a) => a.kind === 'attention').map((a) => a.body)
const oldTask = (s: S, key: string) => enqueue(s.db, s.clock, { key, creatorId: 999, phone: '15557999', scheduledAt: s.clock.now(), body: 'old (test)', source: '测试' })!

describe('编号不撞历史任务', () => {
  it('历史任务用着旧格式的编号（记录 ID 相同）：文字照样发出', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    for (const key of ['ai:1', 'manual:ai:1', 'aiimg:1:1']) cancelTask(s.db, s.clock, oldTask(s, key).id, '测试')
    const { c, d } = await drafted(s, '15557001', picture(s).id)
    expect(d.id).toBe(1)
    sendDraft(s.flowCtx, d.id, d.draftText!)
    await s.flush()
    expect(s.sentTo(c.phone).map((m) => m.text || m.type)).toEqual(['words (test)', 'image', 'image'])
    expect(deliveryOf(s.db, getRun(s.db, d.id)!)).toMatchObject({ state: 'sent', text: '已发送' })
    expect(attention(s, c.id)).toEqual([])
  })

  it('编号带 AI 记录 ID、生成时刻和部分序号；跟进保留流程的编号开头，这一轮算做过', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    const c = s.creator('15557002', { stage: STAGE.connected })
    s.primary.push({ text: out({ reply: 'follow up (test)' }) })
    await s.advanceAi(3 * DAY, 3_600_000)
    const run = s.called(c.id)[0]!
    const t = s.aiTasks(c.id).at(-1)!
    expect(t.key).toMatch(new RegExp(`^follow:${c.id}:2:[0-9a-z]+:r${run.id}\\.${run.createdAt.toString(36)}:0$`))
    expect(t).toMatchObject({ kind: 'follow', status: 'sent' })
    expect(s.called(c.id).filter((r) => r.triggerRef === run.triggerRef)).toHaveLength(1)
    expect(runTaskKey('ai', { id: 5, createdAt: 100 }, 0)).not.toBe(runTaskKey('ai', { id: 5, createdAt: 101 }, 0))
  })

  it('再次联系：同一个日期只做一次，发出后回到已建联', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    const c = s.creator('15557003', { stage: STAGE.notNow, recontactOn: '2026-12-02' })
    s.primary.push({ text: out({ reply: 'hi again (test)' }) })
    await s.advanceAi(DAY, 3_600_000)
    const mine = () => listTasks(s.db).filter((t) => t.key.startsWith(`recontact:${c.id}:2026-12-02`))
    expect(mine()).toHaveLength(1)
    expect(s.get(c.id).stage).toBe(STAGE.connected)
    evaluateCreator(s.flowCtx, s.get(c.id))
    expect(mine()).toHaveLength(1)
  })

  it('同一毫秒：手动选素材、发产品图、阶段通知都不撞；重复点开场白只有一条', () => {
    const s = setupAi({ settings: { enabled: false } })
    const c = s.creator('15557004', { stage: STAGE.talking })
    const pic = picture(s)
    for (let i = 0; i < 3; i++) {
      expect(sendProductImages(s.flowCtx, c.id, pic.id).queued).toBe(true)
      expect(sendTemplate(s.flowCtx, c.id, pic.id).queued).toBe(true)
      notifyStage(s.flowCtx, c, `测试事件 ${i}`)
    }
    expect(new Set(s.tasksFor(c.id).map((t) => t.key)).size).toBe(6)
    expect(s.alerts(c.id).filter((a) => a.key.startsWith('todo:notice:'))).toHaveLength(3)
    const n = s.creator('15557005')
    expect(enqueueOpeners(s.db, s.clock, [n.id], 'manual')).toMatchObject({ added: 1, existing: 0 })
    expect(enqueueOpeners(s.db, s.clock, [n.id], 'manual')).toMatchObject({ added: 0, existing: 1 })
  })

  it('达人、AI 记录、素材删掉后 ID 不再分给别的记录；旧数据里 ID 已经重用的，开场白也能发', () => {
    const s = setupAi()
    const a = s.creator('15557006')
    const t = picture(s)
    deleteCreators(s.db, [a.id])
    deleteTemplate(s.db, t.id)
    expect(insertCreator(s.db, s.clock, { phone: '15557007' })!.id).toBe(a.id + 1)
    expect(picture(s).id).toBe(t.id + 1)
    const before = nextId(s.db, 'ai_runs')
    deleteRunsFor(s.db, a.id)
    expect(nextId(s.db, 'ai_runs')).toBe(before)
    // 旧版本留下的：open:<ID> 属于已经删掉的那位
    const b = s.creator('15557008')
    enqueue(s.db, createManualClock(b.createdAt - DAY), { key: `open:${b.id}`, creatorId: b.id, phone: '15557999', scheduledAt: 0, body: 'old (test)', source: '开场白' })
    expect(enqueueOpeners(s.db, s.clock, [b.id], 'manual')).toMatchObject({ added: 1, existing: 0 })
  })

  it('迁移 018：最大 ID 从发件箱里留着的旧任务算起', () => {
    const file = join(createTestDir(), 'app.sqlite')
    const clock = createManualClock(Date.UTC(2026, 0, 5))
    const all = builtinMigrations()
    const old = openDatabase({ file, clock, migrations: all.filter((m) => m.version < 18) })
    enqueue(old.db, clock, { key: 'manual:ai:57', creatorId: 12, phone: '15557999', scheduledAt: 0, body: 'old (test)', source: 'AI', templateId: 8, meta: { aiRunId: 57 } })
    old.db.close()
    const { db } = openDatabase({ file, clock, migrations: all })
    expect([nextId(db, 'creators'), nextId(db, 'ai_runs'), nextId(db, 'templates')]).toEqual([13, 58, 9])
    db.close()
  })
})

describe('被跳过、没确认的部分不算已发送', () => {
  it('文字编号真的被占用：图片发出后仍是「部分发送」，发件箱留下「被跳过」，进「需要你处理」；建议不应用', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    const { c, d } = await drafted(s, '15557010', picture(s).id)
    const dup = oldTask(s, runTaskKey('manual:ai', d, 0))
    cancelTask(s.db, s.clock, dup.id, '测试')
    sendDraft(s.flowCtx, d.id, d.draftText!)
    expect(attention(s, c.id)[0]).toContain('被跳过')
    await s.flush()
    await s.ai.tick()
    expect(s.sentTo(c.phone).map((m) => m.type)).toEqual(['image', 'image'])
    const v = deliveryOf(s.db, getRun(s.db, d.id)!)!
    expect(v.state).toBe('partial')
    expect(v.text).toContain('部分发送')
    expect(v.text).toContain(`文字被跳过：与 #${dup.id}`)
    // 图片发出会清掉「需要你处理」，结果出来后要重新提上来
    expect(attention(s, c.id)[0]).toContain('部分发送')
    expect(barState(s.flowCtx, c.id, null).reason).toContain('部分发送')
    const skipped = s.tasksFor(c.id).find((t) => t.meta?.skippedBy === dup.id)!
    expect(skipped).toMatchObject({ status: 'cancelled', body: 'words (test)', reason: expect.stringContaining('被跳过：与') })
    expect(s.get(c.id).intentNote).toBeNull()
    // 在发件箱点「重新发送」：补发出去后才算已发送
    requeueTask(s.db, s.clock, skipped.id)
    await s.flush()
    expect(deliveryOf(s.db, getRun(s.db, d.id)!)!.state).toBe('sent')
    expect(attention(s, c.id)).toEqual([])
  })

  it('自动档：同一条产品图已经发给过 TA，图片跳过，写明「部分发送」', async () => {
    const s = setupAi({ settings: { tierGlobal: 'auto' } })
    const pic = picture(s)
    const c = s.creator('15557011', { stage: STAGE.talking })
    for (const reply of ['one (test)', 'something else (test)']) {
      s.primary.push({ text: out({ reply, product_image_template_id: pic.id }) })
      s.conn.simulateReply(c.phone, 'pictures? (test)')
      await s.advanceAi(12 * SEC, SEC)
      await s.flush()
      await s.ai.tick()
    }
    const [first, second] = s.called(c.id)
    expect(deliveryOf(s.db, first!)!.state).toBe('sent')
    expect(deliveryOf(s.db, second!)).toMatchObject({ state: 'partial', text: expect.stringContaining('已经发给过') })
    expect(attention(s, c.id)[0]).toContain('部分发送')
  })

  it('还没发出、只发出一部分、某张图失败：都不显示已发送，并写明是哪部分', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    const { c, d } = await drafted(s, '15557012', picture(s).id)
    sendDraft(s.flowCtx, d.id, d.draftText!)
    const view = () => deliveryOf(s.db, getRun(s.db, d.id)!)!
    expect(view().state).toBe('waiting')
    await s.outbox.tick()
    expect(view()).toMatchObject({ state: 'partial', text: expect.stringContaining('图片 1还没发出') })
    expect(attention(s, c.id)).toEqual([])
    const img = s.tasksFor(c.id).find((t) => t.images.length > 0)!
    const parts = img.parts.map((p, i) => (i === 0 ? { ...p, status: 'sent' as const, waId: 'x' } : { ...p, status: 'failed' as const, reason: '测试：上传失败' }))
    updateTask(s.db, s.clock, img.id, { status: 'failed', parts, reason: '测试' })
    await s.ai.tick()
    expect(view().text).toBe('部分发送：文字、图片 1已发出；图片 2发送失败（测试：上传失败）')
    expect(attention(s, c.id)[0]).toContain('图片 2发送失败')
    // 只提一次：我处理掉以后不再冒出来
    s.conn.simulateManualSend(c.phone, 'mine (test)')
    s.runDelayed()
    await s.ai.tick()
    expect(attention(s, c.id)).toEqual([])
  })

  it('只有文字、又被跳过：「没有发出」；升级前的错误记录也不再显示已发', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })
    const { d } = await drafted(s, '15557013', null)
    oldTask(s, runTaskKey('manual:ai', d, 0))
    sendDraft(s.flowCtx, d.id, d.draftText!)
    expect(deliveryOf(s.db, getRun(s.db, d.id)!)).toMatchObject({ state: 'none', text: expect.stringContaining('没有发出：文字被跳过') })

    const two = await drafted(s, '15557014', null)
    const old = enqueue(s.db, createManualClock(two.d.createdAt - DAY), { key: `manual:ai:${two.d.id}`, creatorId: 999, phone: '15557999', scheduledAt: 0, body: 'old (test)', source: 'AI' })!
    updateTask(s.db, s.clock, old.id, { status: 'sent' })
    updateRun(s.db, s.clock, two.d.id, { outcome: 'sent', taskKey: old.key })
    expect(deliveryOf(s.db, getRun(s.db, two.d.id)!)).toMatchObject({ state: 'none', text: expect.stringContaining('被跳过') })
  })

  it('同一次 AI 调用重复触发：就是原来那条任务，不多发、也不算被跳过', () => {
    const s = setupAi()
    const input = { key: 'ai:r7.abc:0', creatorId: 1, phone: '15557015', scheduledAt: s.clock.now(), body: 'once (test)', source: 'AI', meta: { aiRunId: 7 } }
    const first = enqueueOrSkip(s.db, s.clock, input)
    const again = enqueueOrSkip(s.db, s.clock, input)
    expect(again).toMatchObject({ skipped: false, task: { id: first.task.id } })
    expect(listTasks(s.db)).toHaveLength(1)
    expect(enqueueOrSkip(s.db, s.clock, { ...input, meta: { aiRunId: 8 } }).skipped).toBe(true)
    expect(getTask(s.db, first.task.id)!.status).toBe('pending')
  })
})
