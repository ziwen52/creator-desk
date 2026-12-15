import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_AI_SETTINGS, getAiSettings, saveAiSettings, stageAllowed, tierFor } from '../../src/core/ai'
import { createManualClock } from '../../src/core/clock'
import { builtinMigrations, openDatabase, setSetting } from '../../src/core/db'
import { listTemplates } from '../../src/core/templates'
import { createTestDir } from '../helpers/test-dir'

describe('迁移 008：话术库 → 素材库', () => {
  it('M3 的用途变成范例并保留原用途作为标签，一条不删', () => {
    const dir = createTestDir()
    const file = join(dir, 'app.sqlite')
    const clock = createManualClock(1_000_000)
    const before = builtinMigrations().filter((m) => m.version < 8)
    const first = openDatabase({ file, clock, migrations: before })
    const ins = first.db.prepare(
      'INSERT INTO templates (code, name, purpose, round, stages, brands, body, images, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 0)'
    )
    const old = [['T1', 'opener'], ['T2', 'followup'], ['T3', 'nudge'], ['T4', 'ask_info'], ['T5', 'ask_video'], ['T6', 'form_link'], ['T7', 'product_images'], ['T8', 'recontact']] as const
    for (const [code, purpose] of old) ins.run(code, `测试 ${code}`, purpose, purpose === 'followup' ? 2 : null, '[]', '[]', `测试正文 ${code}`, '[]')
    first.db.close()

    const second = openDatabase({ file, clock })
    expect(second.migration.applied).toContain(8)
    const list = listTemplates(second.db)
    expect(list).toHaveLength(8)
    const by = Object.fromEntries(list.map((t) => [t.code, { purpose: t.purpose, tag: t.tag, round: t.round }]))
    expect(by).toEqual({
      T1: { purpose: 'opener', tag: null, round: null },
      T2: { purpose: 'example', tag: 'followup', round: 2 },
      T3: { purpose: 'example', tag: 'nudge', round: null },
      T4: { purpose: 'example', tag: 'ask_info', round: null },
      T5: { purpose: 'example', tag: 'ask_video', round: null },
      T6: { purpose: 'example', tag: 'form_link', round: null },
      T7: { purpose: 'product_images', tag: null, round: null },
      T8: { purpose: 'example', tag: 'recontact', round: null }
    })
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

  it('默认：关闭、全局影子、阶段通知草稿；阈值 0.7，合并 60 秒，每天 300 次、每人 6 条；底线打开', () => {
    const { db } = fresh()
    const s = getAiSettings(db)
    expect(s).toMatchObject({ enabled: false, tierGlobal: 'shadow', confidenceThreshold: 0.7, mergeWaitSec: 60, dailyCallLimit: 300, perCreatorDaily: 6, baselineEnabled: true, retentionDays: 90 })
    expect(tierFor(s, 'stage_notice', '合作准备中')).toBe('draft')
    expect(tierFor(s, 'reply', '已回复')).toBe('shadow')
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
    expect(getAiSettings(db)).toMatchObject({ enabled: true, mergeWaitSec: 60 })
    // 之后照常保存
    expect(saveAiSettings(db, clock, { perCreatorDaily: 4 }).settings.perCreatorDaily).toBe(4)
  })

  it('产品讲解、待下单不能交给 AI；已建联只用于跟进；明确拒绝不调用', () => {
    const { db, clock } = fresh()
    expect(() => saveAiSettings(db, clock, { allowedStages: ['已回复', '产品讲解'] })).toThrow(/人工处理/)
    expect(() => saveAiSettings(db, clock, { allowedStages: ['待下单'] })).toThrow()
    const s = getAiSettings(db)
    expect(stageAllowed(s, '产品讲解', 'reply')).toBe(false)
    expect(stageAllowed(s, '待下单', 'followup')).toBe(false)
    expect(stageAllowed(s, '已建联', 'followup')).toBe(true)
    expect(stageAllowed(s, '已建联', 'reply')).toBe(false)
    expect(stageAllowed(s, '明确拒绝', 'reply')).toBe(false)
    saveAiSettings(db, clock, { allowedStages: ['已回复'] })
    expect(stageAllowed(getAiSettings(db), '有意向', 'reply')).toBe(false)
  })

  it('档位优先级：触发 + 阶段 > 触发 > 阶段 > 全局', () => {
    const s = { ...DEFAULT_AI_SETTINGS, tierGlobal: 'shadow' as const, tierOverrides: { 'reply|*': 'draft' as const, '*|有意向': 'auto' as const, 'reply|已收货': 'auto' as const } }
    expect(tierFor(s, 'reply', '已回复')).toBe('draft')
    expect(tierFor(s, 'followup', '有意向')).toBe('auto')
    expect(tierFor(s, 'reply', '有意向')).toBe('draft')
    expect(tierFor(s, 'reply', '已收货')).toBe('auto')
    expect(tierFor(s, 'recontact', '暂不感兴趣')).toBe('shadow')
  })

  it('「测试用」适配器不能保存到设置里', () => {
    const { db, clock } = fresh()
    expect(() => saveAiSettings(db, clock, { primary: { kind: 'fake', model: '', baseUrl: null, command: null } })).toThrow()
  })
})
