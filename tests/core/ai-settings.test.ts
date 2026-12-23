import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_AI_SETTINGS, getAiSettings, saveAiSettings, stageAllowed, tierFor } from '../../src/core/ai'
import { createManualClock } from '../../src/core/clock'
import { builtinMigrations, openDatabase, setSetting } from '../../src/core/db'
import { listTemplates } from '../../src/core/templates'
import { createTestDir } from '../helpers/test-dir'
import { STAGE } from '../../src/core/stages'

describe('迁移 008 + 009：话术库 → 素材库，范例去掉标签', () => {
  it('M3 的用途都变成范例（009 丢掉标签和轮次、保留文字），一条不删', () => {
    const dir = createTestDir()
    const file = join(dir, 'app.sqlite')
    const clock = createManualClock(1_000_000)
    const first = openDatabase({ file, clock, migrations: builtinMigrations().filter((m) => m.version < 8) })
    const ins = first.db.prepare(
      'INSERT INTO templates (code, name, purpose, round, stages, brands, body, images, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 0)'
    )
    const old = [['T1', 'opener'], ['T2', 'followup'], ['T3', 'nudge'], ['T4', 'ask_info'], ['T5', 'ask_video'], ['T6', 'form_link'], ['T7', 'product_images'], ['T8', 'recontact']] as const
    for (const [code, purpose] of old) ins.run(code, `测试 ${code}`, purpose, purpose === 'followup' ? 2 : null, code === 'T3' ? JSON.stringify(['有意向', STAGE.received]) : '[]', '[]', `测试正文 ${code}`, '[]')
    first.db.close()

    const second = openDatabase({ file, clock })
    expect(second.migration.applied).toEqual(expect.arrayContaining([8, 9]))
    expect(second.migration.backupPath).not.toBeNull()
    const list = listTemplates(second.db)
    expect(list).toHaveLength(8)
    expect(Object.fromEntries(list.map((t) => [t.code, t.purpose]))).toEqual({
      T1: 'opener', T2: 'example', T3: 'example', T4: 'example', T5: 'example', T6: 'example', T7: 'product_images', T8: 'example'
    })
    expect(list.find((t) => t.code === 'T2')).toMatchObject({ body: '测试正文 T2', stages: [] })
    expect(list.find((t) => t.code === 'T3')!.stages).toEqual([STAGE.talking, STAGE.received])
    const cols = (second.db.prepare('PRAGMA table_info(templates)').all() as { name: string }[]).map((c) => c.name)
    expect(cols).not.toContain('tag')
    expect(cols).not.toContain('round')
    const tables = (second.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((t) => t.name)
    expect(tables).toEqual(expect.arrayContaining(['ai_runs', 'ai_triggers']))
    second.db.close()
  })
})

describe('AI 设置', () => {
  const fresh = () => {
    const clock = createManualClock(0)
    const { db } = openDatabase({ file: ':memory:', clock })
    return { db, clock }
  }

  it('默认：关闭、全局影子、阶段通知草稿；阈值 0.7，合并 60 秒，每天 300 次；底线打开（每人每天上限 v0.7.1 起在安全阀里）', () => {
    const { db } = fresh()
    const s = getAiSettings(db)
    expect(s).toMatchObject({ enabled: false, tierGlobal: 'shadow', confidenceThreshold: 0.7, mergeWaitSec: 10, dailyCallLimit: 300, baselineEnabled: true, retentionDays: 90 })
    expect(tierFor(s, 'stage_notice', STAGE.prep)).toBe('draft')
    expect(tierFor(s, 'reply', STAGE.talking)).toBe('shadow')
  })

  it('旧设置里带着已经删除的字段（可选检查、长度上限、拦截词）：照常读出其他设置，不回退成默认', () => {
    const { db, clock } = fresh()
    setSetting(db, clock, 'ai.settings', {
      ...DEFAULT_AI_SETTINGS,
      enabled: true,
      tierGlobal: 'draft',
      confidenceThreshold: 0.8,
      rules: { default: '测试用回复规则', byCoopType: {} },
      optionalChecks: { money: true, review: true },
      maxLength: 600,
      blockWords: ['示例词'],
      someUnknownField: 1
    })
    const s = getAiSettings(db)
    expect(s).toMatchObject({ enabled: true, tierGlobal: 'draft', confidenceThreshold: 0.8 })
    expect(s.rules.default).toBe('测试用回复规则')
    expect(s).not.toHaveProperty('optionalChecks')
    expect(s).not.toHaveProperty('blockWords')
    expect(s).not.toHaveProperty('maxLength')
    // 单个字段坏了只用那个字段的默认值
    setSetting(db, clock, 'ai.settings', { enabled: true, mergeWaitSec: 'oops' })
    expect(getAiSettings(db)).toMatchObject({ enabled: true, mergeWaitSec: 10 })
    // 之后照常保存
    expect(saveAiSettings(db, clock, { dailyCallLimit: 4 }).settings.dailyCallLimit).toBe(4)
  })

  it('旧设置里的「已回复」「有意向」读出来是「沟通中」（允许阶段、分档）', () => {
    const { db, clock } = fresh()
    setSetting(db, clock, 'ai.settings', {
      ...DEFAULT_AI_SETTINGS,
      allowedStages: [STAGE.connected, '已回复', '有意向', STAGE.received],
      tierOverrides: { 'reply|有意向': 'auto', '*|已回复': 'draft' }
    })
    const s = getAiSettings(db)
    expect(s.allowedStages).toEqual([STAGE.connected, STAGE.talking, STAGE.received])
    expect(s.tierOverrides).toEqual({ 'reply|沟通中': 'auto', '*|沟通中': 'draft' })
  })

  it('0.7.2：产品讲解、待下单、已完成可以交给 AI（默认勾上，只用于回复）；已建联只用于跟进；明确拒绝不调用', () => {
    const { db, clock } = fresh()
    for (const st of [STAGE.refused, STAGE.unqualified]) expect(() => saveAiSettings(db, clock, { allowedStages: [STAGE.talking, st] })).toThrow()
    expect(() => saveAiSettings(db, clock, { allowedStages: ['已回复'] as never })).toThrow()
    const s = getAiSettings(db)
    for (const st of [STAGE.explain, STAGE.toOrder, STAGE.done]) {
      expect(stageAllowed(s, st, 'reply')).toBe(true)
      expect(stageAllowed(s, st, 'stage_notice')).toBe(false)
    }
    expect(stageAllowed(s, STAGE.toOrder, 'followup')).toBe(false)
    expect(stageAllowed(s, STAGE.connected, 'followup')).toBe(true)
    expect(stageAllowed(s, STAGE.connected, 'reply')).toBe(false)
    expect(stageAllowed(s, STAGE.refused, 'reply')).toBe(false)
    saveAiSettings(db, clock, { allowedStages: [STAGE.received] })
    expect(stageAllowed(getAiSettings(db), STAGE.talking, 'reply')).toBe(false)
  })

  it('档位优先级：触发 + 阶段 > 触发 > 阶段 > 全局', () => {
    const s = { ...DEFAULT_AI_SETTINGS, tierGlobal: 'shadow' as const, tierOverrides: { 'reply|*': 'draft' as const, '*|沟通中': 'auto' as const, 'reply|已收货': 'auto' as const } }
    expect(tierFor(s, 'reply', STAGE.talking)).toBe('draft')
    expect(tierFor(s, 'followup', STAGE.talking)).toBe('auto')
    expect(tierFor(s, 'reply', STAGE.talking)).toBe('draft')
    expect(tierFor(s, 'reply', STAGE.received)).toBe('auto')
    expect(tierFor(s, 'recontact', STAGE.notNow)).toBe('shadow')
  })

  it('「测试用」适配器不能保存到设置里', () => {
    const { db, clock } = fresh()
    expect(() => saveAiSettings(db, clock, { primary: { kind: 'fake', model: '', baseUrl: null, command: null } })).toThrow()
  })
})
