/**
 * 0.7.0 号码缺国家区号：导入时补默认区号（默认 1）、libphonenumber 检查、已有数据「检查号码格式」修正 / 合并 / 重新排队。
 * 号码都是虚构的（美国 555 号段等）；写成带空格的形式再去掉空格（仓库里不出现连续 10 位以上的数字）。
 */
import { describe, expect, it } from 'vitest'
import { cleanPhone, getDefaultCountryCode, insertCreator, previewImport, suggestCountryFix } from '../../src/core/creators'
import { fixPhones, phoneIssues, requeueNotRegistered } from '../../src/core/flow'
import { listMessages } from '../../src/core/messages'
import { enqueue, getTask, listTasks, NOT_REGISTERED_REASON } from '../../src/core/outbox'
import { setupFlow } from '../helpers/flow-setup'

const d = (s: string): string => s.replace(/ /g, '')
const US = { defaultCountryCode: '1' }

describe('号码规范化', () => {
  it('10 位美国号码补上 +1，并说明「已补」', () => {
    const r = cleanPhone('415 555 2671', US)
    expect(r).toMatchObject({ phone: d('1 415 555 2671'), valid: true, addedCountryCode: true, warning: '' })
  })

  it('带 +1 的按原样，不再补', () => {
    expect(cleanPhone('+1 415 555 2671', US)).toMatchObject({ phone: d('1 415 555 2671'), addedCountryCode: false, warning: '' })
  })

  it('带 +86 的按原样，是有效的中国号码', () => {
    expect(cleanPhone('+86 138 0013 8000', US)).toMatchObject({ phone: d('86 138 0013 8000'), valid: true, addedCountryCode: false, warning: '' })
  })

  it('空格、横线、括号、点都去掉', () => {
    for (const raw of ['(415) 555-2671', '415-555-2671', '415.555.2671', ' ( 415 )555 2671 ']) {
      expect(cleanPhone(raw, US).phone).toBe(d('1 415 555 2671'))
    }
  })

  it('不是 10 位的本地写法不补区号（11 位以 1 开头的按国际号码）', () => {
    expect(cleanPhone('1 415 555 2671', US)).toMatchObject({ phone: d('1 415 555 2671'), addedCountryCode: false })
    expect(cleanPhone('12345678', US)).toMatchObject({ phone: '12345678', addedCountryCode: false })
  })

  it('无效号码：位数不对直接不合格；位数对但按 +1 解析无效时标黄写原因', () => {
    expect(cleanPhone('1234567', US)).toMatchObject({ valid: false })
    const r = cleanPhone('123 456 7890', US)
    expect(r.valid).toBe(true)
    expect(r.warning).toContain('已补 +1')
    expect(r.warning).toContain('不是有效号码')
    expect(cleanPhone('+999 1234 5678', US).warning).toContain('不是有效的国际号码')
  })

  it('有歧义（补 +1 有效、原样当国际号码也有效）时标黄', () => {
    const r = cleanPhone('659 654 5678', US)
    expect(r.phone).toBe(d('1 659 654 5678'))
    expect(r.warning).toContain('也可能是')
  })

  it('默认国家区号默认是 1', () => {
    const { db } = setupFlow({ templates: false })
    expect(getDefaultCountryCode(db)).toBe('1')
  })

  it('导入预览：写清「已补 +1」，无效的标黄', () => {
    const { db } = setupFlow({ templates: false })
    const p = previewImport(db, [['手机号'], ['(415) 555-2671'], ['123-456-7890'], ['+86 138 0013 8000']], ['phone'], US)
    expect(p.rows[0]).toMatchObject({ phone: d('1 415 555 2671'), phoneNote: '已补 +1', phoneWarning: false, status: 'new' })
    expect(p.rows[1]).toMatchObject({ phoneWarning: true, status: 'new' })
    expect(p.rows[1]!.phoneNote).toContain('不是有效号码')
    expect(p.rows[2]).toMatchObject({ phoneNote: '', phoneWarning: false })
    expect(p.counts.phoneWarnings).toBe(1)
  })
})

describe('检查号码格式（已有数据）', () => {
  it('只列出 + 后面 10 位、按 +1 解析有效的号码', () => {
    expect(suggestCountryFix(d('415 555 2671'), '1')).toBe(d('1 415 555 2671'))
    expect(suggestCountryFix(d('1 415 555 2671'), '1')).toBeNull()
    expect(suggestCountryFix(d('86 138 0013 8000'), '1')).toBeNull()
    expect(suggestCountryFix(d('4930 545678'), '1')).toBeNull()
  })

  it('一键修正；未注册失败的开场白可以批量重新排队', async () => {
    const f = setupFlow()
    // 缺国家区号的号码在 WhatsApp 上不存在（不加进 FakeConnection 的联系人）
    const bad = insertCreator(f.db, f.clock, { phone: d('415 555 2671'), name: '缺区号', source: '导入' })!
    f.conn.addContact(d('1 415 555 2671'))
    enqueue(f.db, f.clock, { key: `open:${bad.id}`, creatorId: bad.id, phone: bad.phone, scheduledAt: f.clock.now(), body: '测试开场', source: '开场白' })
    await f.flush()
    const failed = listTasks(f.db).find((t) => t.creatorId === bad.id)!
    expect(failed.status).toBe('failed')
    expect(failed.reason).toBe(NOT_REGISTERED_REASON)
    expect(failed.reason).toContain('可能缺了 +1')

    const issues = phoneIssues(f.ctx)
    expect(issues).toEqual([expect.objectContaining({ creatorId: bad.id, fixed: d('1 415 555 2671'), mergeWith: null, failedOpeners: 1 })])
    const r = fixPhones(f.ctx, [bad.id])
    expect(r).toMatchObject({ fixed: 1, merged: 0, creatorIds: [bad.id], failedOpeners: 1 })
    expect(f.get(bad.id).phone).toBe(d('1 415 555 2671'))
    expect(getTask(f.db, failed.id)!.phone).toBe(d('1 415 555 2671'))

    expect(requeueNotRegistered(f.ctx, r.creatorIds)).toBe(1)
    await f.flush()
    expect(getTask(f.db, failed.id)!.status).toBe('sent')
    expect(phoneIssues(f.ctx)).toEqual([])
  })

  it('和已有号码重复时合并，不丢消息', async () => {
    const f = setupFlow({ templates: false })
    const bad = f.creator(d('415 555 2672'), { name: null, tkAccount: '@demo_tk' })
    const good = f.creator(d('1 415 555 2672'), { name: '真名' })
    // 旧号码下有一条消息（比如以前手动发过）
    f.conn.simulateReply(bad.phone, '旧号码下的消息')
    expect(listMessages(f.db, bad.phone)).toHaveLength(1)

    const r = fixPhones(f.ctx, [bad.id])
    expect(r).toMatchObject({ fixed: 1, merged: 1, creatorIds: [good.id] })
    expect(f.db.prepare('SELECT COUNT(*) AS n FROM creators WHERE id = ?').get(bad.id)).toEqual({ n: 0 })
    expect(f.get(good.id)).toMatchObject({ name: '真名', tkAccount: '@demo_tk' })
    expect(listMessages(f.db, good.phone).map((m) => m.body)).toContain('旧号码下的消息')
  })
})
