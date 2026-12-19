import { describe, expect, it } from 'vitest'
import { BACKUP_RETRY_MS, createFakeAdapter, createRouter, createSemaphore, parseAiOutput, type AdapterErrorKind } from '../../src/core/ai'
import { createManualClock } from '../../src/core/clock'
import { out, setupAi } from '../helpers/ai-setup'
import { MIN } from '../helpers/flow-setup'
import { STAGE } from '../../src/core/stages'

const req = { system: 's', user: 'u', timeoutMs: 1000 }

function routerWith() {
  const clock = createManualClock(1_000_000)
  const primary = createFakeAdapter('fake', 'primary-model')
  const backup = createFakeAdapter('fake', 'backup-model')
  const switches: string[] = []
  const router = createRouter({ clock, adapters: () => ({ primary, backup }), onSwitch: (r) => switches.push(r) })
  return { clock, primary, backup, switches, router }
}

describe('主用 + 备用', () => {
  it('主用超时 → 切到备用并通知；30 分钟内都用备用，之后再试主用', async () => {
    const t = routerWith()
    t.primary.push({ error: 'timeout' }, { text: 'primary ok' })
    t.backup.push({ text: 'backup ok' })
    const r1 = await t.router.call(req)
    expect(r1).toMatchObject({ ok: true, text: 'backup ok', model: 'backup-model', switched: true })
    expect(t.switches).toHaveLength(1)
    t.clock.advance(10 * MIN)
    expect((await t.router.call(req)).model).toBe('backup-model')
    expect(t.primary.calls).toHaveLength(1)
    t.clock.advance(BACKUP_RETRY_MS)
    expect(await t.router.call(req)).toMatchObject({ text: 'primary ok', switched: false })
  })

  it('限流 / 额度用完 → 立即切换；其他错误连续 2 次才切换', async () => {
    const a = routerWith()
    a.primary.push({ error: 'rate_limit' })
    a.backup.push({ text: 'b' })
    expect((await a.router.call(req)).switched).toBe(true)

    const b = routerWith()
    b.primary.push({ error: 'other' }, { error: 'other' })
    b.backup.push({ text: 'b' })
    expect(await b.router.call(req)).toMatchObject({ ok: false, errorKind: 'other', switched: false })
    expect(await b.router.call(req)).toMatchObject({ ok: true, switched: true })

    const c = routerWith()
    c.primary.push({ error: 'other' }, { text: 'fine' }, { error: 'other' })
    c.backup.push({ text: 'b' })
    await c.router.call(req)
    await c.router.call(req)
    // 中间成功过：不算连续
    expect((await c.router.call(req)).switched).toBe(false)
  })

  it('每种错误类型都能模拟，并在调用里变成「交给我」', async () => {
    const kinds: AdapterErrorKind[] = ['timeout', 'rate_limit', 'auth', 'format', 'other']
    for (const [i, kind] of kinds.entries()) {
      const s = setupAi({ settings: { tierGlobal: 'draft' } })
      s.primary.push({ error: kind, message: `模拟 ${kind}` })
      const c = s.creator(`1555500${i}`, { stage: STAGE.talking })
      s.conn.simulateReply(c.phone, 'hi')
      await s.advanceAi(2 * MIN)
      const [d] = s.drafts(c.id)
      expect(d?.blocked[0]).toContain(`模拟 ${kind}`)
      expect(s.sentTo(c.phone)).toHaveLength(0)
    }
  })

  it('调用记录写明实际用的适配器和模型', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' }, backup: true })
    s.primary.push({ error: 'timeout' })
    s.backup.push({ text: out() })
    const c = s.creator('15555010', { stage: STAGE.talking })
    s.conn.simulateReply(c.phone, 'hi')
    await s.advanceAi(2 * MIN)
    expect(s.called(c.id)[0]).toMatchObject({ adapter: 'fake', model: 'fake-backup', outcome: 'draft' })
    expect(s.switches).toHaveLength(1)
  })
})

describe('并发', () => {
  it('限制同时运行的数量（CLI 1 个，API 3 个）', async () => {
    for (const limit of [1, 3]) {
      const run = createSemaphore(limit)
      let active = 0
      let peak = 0
      await Promise.all(
        Array.from({ length: 8 }, () =>
          run(async () => {
            active++
            peak = Math.max(peak, active)
            await new Promise((r) => setTimeout(r, 5))
            active--
          })
        )
      )
      expect(peak).toBe(limit)
    }
  })
})

describe('输出解析', () => {
  it('允许外面包代码块；任何触发都可以不回复（reply = null）', () => {
    expect(parseAiOutput('```json\n' + out() + '\n```', 'reply').ok).toBe(true)
    expect(parseAiOutput(out({ reply: null }), 'reply').ok).toBe(true)
    expect(parseAiOutput(out({ reply: null }), 'followup').ok).toBe(true)
    expect(parseAiOutput(out({ reply: null }), 'stage_notice').ok).toBe(true)
    expect(parseAiOutput(out({ confidence: 3 }), 'reply').ok).toBe(false)
    expect(parseAiOutput('no json here', 'reply').ok).toBe(false)
  })
})
