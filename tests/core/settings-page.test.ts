/** v0.7.1 设置页：合并重复项的迁移、旧设置照常读取、按页保存（重启后还在）、注册表生成的每一格都能找到。号码一律虚构。 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { getAiSettings } from '../../src/core/ai'
import { createManualClock } from '../../src/core/clock'
import {
  builtinMigrations,
  describeSettings,
  getSetting,
  listSettingChanges,
  openDatabase,
  readAllSettings,
  saveSettingsPage,
  SETTINGS_TABS,
  SettingsInvalidError,
  type SettingsPagePatch
} from '../../src/core/db'
import { getFlowSettings } from '../../src/core/flow'
import { getSafetyConfig } from '../../src/core/safety'
import { SETTING_WIDGETS } from '../../src/contract'
import { SETTINGS_CATALOG } from '../../src/main/settings-catalog'
import { createTestDir } from '../helpers/test-dir'

const ROOT = resolve(__dirname, '../..')
const clockAt = () => createManualClock(Date.UTC(2026, 11, 21, 2))

/** 先建到 015 的旧库，写进旧设置，再打开（执行 016） */
function upgrade(settings: Record<string, unknown>) {
  const dir = createTestDir()
  const file = join(dir, 'app.sqlite')
  const clock = clockAt()
  const first = openDatabase({ file, clock, migrations: builtinMigrations().filter((m) => m.version <= 15) })
  const ins = first.db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, 1)')
  for (const [k, v] of Object.entries(settings)) ins.run(k, JSON.stringify(v))
  first.db.close()
  const second = openDatabase({ file, clock })
  expect(second.migration.applied).toContain(16)
  return second.db
}

describe('迁移 016：每位达人每天的上限合并成一个', () => {
  it('两个都存过：取较小的；AI 设置里的旧字段去掉，其他设置不变', () => {
    const db = upgrade({
      'ai.settings': { enabled: true, tierGlobal: 'draft', perCreatorDaily: 2, mergeWaitSec: 20 },
      'safety.config': { dailyLimit: 25, perCreatorDailyAuto: 5 }
    })
    expect(getSafetyConfig(db)).toMatchObject({ perCreatorDailyAuto: 2, dailyLimit: 25 })
    expect(getSetting(db, 'ai.settings')).not.toHaveProperty('perCreatorDaily')
    expect(getAiSettings(db)).toMatchObject({ enabled: true, tierGlobal: 'draft', mergeWaitSec: 20 })
    db.close()
  })

  it('安全阀的更小：保留安全阀的值', () => {
    const db = upgrade({ 'ai.settings': { perCreatorDaily: 6 }, 'safety.config': { perCreatorDailyAuto: 3 } })
    expect(getSafetyConfig(db).perCreatorDailyAuto).toBe(3)
    db.close()
  })

  it('只改过 AI 的（安全阀没存过，按默认 3 算）：AI 的更小就新建安全阀设置', () => {
    const db = upgrade({ 'ai.settings': { perCreatorDaily: 1 } })
    expect(getSafetyConfig(db).perCreatorDailyAuto).toBe(1)
    db.close()
    const db2 = upgrade({ 'ai.settings': { perCreatorDaily: 10 } })
    expect(getSetting(db2, 'safety.config')).toBeUndefined()
    expect(getSafetyConfig(db2).perCreatorDailyAuto).toBe(3)
    db2.close()
  })

  it('都没存过：什么都不写，读出来是默认值', () => {
    const db = upgrade({})
    expect(getSetting(db, 'safety.config')).toBeUndefined()
    expect(getSafetyConfig(db).perCreatorDailyAuto).toBe(3)
    db.close()
  })

  it('旧版本的设置（带已删除的字段）都能正常读取', () => {
    const db = upgrade({
      'ai.settings': { enabled: true, perCreatorDaily: 4, optionalChecks: { money: true }, blockWords: ['示例词'], maxLength: 500 },
      'flow.settings': { takeoverHours: 12, ownPhones: ['15550901'] },
      'outbox.settings': { defaultMode: 'auto', expireHours: 48 },
      'templates.defaultName': 'friend'
    })
    const all = readAllSettings(db, SETTINGS_CATALOG)
    expect(all['ai.settings']).toMatchObject({ enabled: true })
    expect(all['ai.settings']).not.toHaveProperty('blockWords')
    expect(all['flow.settings']).toMatchObject({ takeoverHours: 12, ownPhones: ['15550901'], attentionRemindMinutes: 30, attentionMaxReminders: 3 })
    expect(all['outbox.settings']).toEqual({ defaultMode: 'auto', expireHours: 48, defaultName: 'friend' })
    expect(all['safety.config']).toMatchObject({ perCreatorDailyAuto: 3 })
    db.close()
  })
})

describe('按页保存', () => {
  it('每页保存后重启（重新打开数据库）值都在', () => {
    const dir = createTestDir()
    const file = join(dir, 'app.sqlite')
    const clock = clockAt()
    const a = openDatabase({ file, clock }).db
    const pages: Record<string, SettingsPagePatch> = {
      ai: { 'ai.settings': { enabled: true, tierGlobal: 'draft', visionDailyLimit: 50, mergeWaitSec: 15 }, 'ai.quickInstructions': { value: ['问问视频进度', ' 问问视频进度 ', '提醒填表'] } },
      followup: { 'flow.settings': { takeoverHours: 2, recontactDays: 30, attentionRemindMinutes: 45, attentionMaxReminders: 1 } },
      send: { 'safety.config': { dailyLimit: 30, perCreatorDailyAuto: 2, windowAllDay: true, replyMinIntervalSec: 2 }, 'outbox.settings': { expireHours: 24, defaultName: 'friend' } },
      phones: { 'flow.settings': { ownPhones: ['+1 555 0902'], autoCreateInbound: false }, 'creators.countryCode': { value: '44' } },
      about: { 'updates.enabled': { value: false } }
    }
    for (const patch of Object.values(pages)) saveSettingsPage(a, clock, SETTINGS_CATALOG, patch, { dev: false })
    a.close()

    const b = openDatabase({ file, clock }).db
    const all = readAllSettings(b, SETTINGS_CATALOG)
    expect(all['ai.settings']).toMatchObject({ enabled: true, tierGlobal: 'draft', visionDailyLimit: 50, mergeWaitSec: 15 })
    expect(all['ai.quickInstructions']!.value).toEqual(['问问视频进度', '提醒填表'])
    expect(all['flow.settings']).toMatchObject({ takeoverHours: 2, recontactDays: 30, attentionRemindMinutes: 45, attentionMaxReminders: 1, ownPhones: ['15550902'], autoCreateInbound: false })
    expect(all['safety.config']).toMatchObject({ dailyLimit: 30, perCreatorDailyAuto: 2, windowAllDay: true, replyMinIntervalSec: 2 })
    expect(all['outbox.settings']).toMatchObject({ expireHours: 24, defaultName: 'friend' })
    expect(all['creators.countryCode']!.value).toBe('44')
    expect(all['updates.enabled']!.value).toBe(false)
    expect(listSettingChanges(b, 100).map((c) => c.label)).toEqual(expect.arrayContaining(['每日上限', '「需要你处理」再提醒间隔', '全局档位']))
    b.close()
  })

  it('任何一项不合理都整体不保存，列出全部问题', () => {
    const clock = clockAt()
    const { db } = openDatabase({ file: ':memory:', clock })
    const bad = { 'safety.config': { dailyLimit: 0 }, 'flow.settings': { recontactDays: 30, attentionMaxReminders: 99 } }
    expect(() => saveSettingsPage(db, clock, SETTINGS_CATALOG, bad, { dev: false })).toThrow(SettingsInvalidError)
    try {
      saveSettingsPage(db, clock, SETTINGS_CATALOG, bad, { dev: false })
    } catch (e) {
      expect((e as SettingsInvalidError).problems.join()).toContain('每日上限')
    }
    expect(getFlowSettings(db).recontactDays).toBe(60)
    expect(listSettingChanges(db)).toEqual([])
    expect(() => saveSettingsPage(db, clock, SETTINGS_CATALOG, { 'ai.settings': { perCreatorDaily: 2 } }, { dev: false })).toThrow('不认识的设置')
    expect(() => saveSettingsPage(db, clock, SETTINGS_CATALOG, { 'creators.countryCode': { value: 'abc' } }, { dev: false })).toThrow('默认国家区号')
  })
})

describe('设置页由注册表生成', () => {
  const fields = describeSettings(SETTINGS_CATALOG)
  const onTabs = fields.filter((f) => (SETTINGS_TABS as readonly string[]).includes(f.page))

  it('除了素材库里编辑的链接白名单，所有登记过的设置都在某个分页上', () => {
    expect(fields.filter((f) => !onTabs.includes(f)).map((f) => f.id)).toEqual(['templates.linkWhitelist.value'])
  })

  it('每一格都有中文名称和一句说明；数值都带单位', () => {
    for (const f of onTabs) {
      expect(f.label, f.id).toMatch(/[\u4e00-\u9fa5]/)
      if (f.input !== 'custom') expect(f.description, f.id).toBeTruthy()
      if (f.input === 'number' || f.input === 'percent') expect(f.unit, f.id).toBeTruthy()
    }
  })

  it('专门组件编辑的设置都有组件；组件列表里没有用不到的', () => {
    const used = new Set(onTabs.filter((f) => f.input === 'custom').map((f) => f.widget))
    expect([...used].sort()).toEqual([...SETTING_WIDGETS].sort())
  })

  it('同一个设置只出现一次；合并后的上限只在「发送与安全」', () => {
    expect(new Set(fields.map((f) => f.id)).size).toBe(fields.length)
    const labels = onTabs.map((f) => f.label)
    expect(labels.filter((l) => l.includes('每天最多') && l.includes('达人'))).toEqual(['每个达人每天最多自动消息数'])
    expect(onTabs.find((f) => f.field === 'perCreatorDailyAuto')!.page).toBe('send')
  })

  it('已删除的设置（意向说明、可选拦截、拦截词、长度上限）界面上不出现', () => {
    const gone = ['intent', 'optionalChecks', 'blockWords', 'maxLength', 'perCreatorDaily']
    expect(fields.filter((f) => gone.includes(f.field))).toEqual([])
    const dir = join(ROOT, 'src/renderer/src/pages/settings')
    const text = [...readdirSync(dir).map((n) => readFileSync(join(dir, n), 'utf8')), readFileSync(join(ROOT, 'src/renderer/src/pages/SettingsPage.tsx'), 'utf8')].join('\n')
    for (const word of ['意向说明', '可选拦截', '可选检查', '拦截词', '每位达人每天最多 AI 消息']) expect(text.includes(word), word).toBe(false)
  })

  it('设置页里红色只用于急停（SendStatus）', () => {
    const dir = join(ROOT, 'src/renderer/src/pages/settings')
    const files = [...readdirSync(dir).map((n) => join(dir, n)), join(ROOT, 'src/renderer/src/pages/SettingsPage.tsx'), join(ROOT, 'src/renderer/src/pages/SelfCheckPanel.tsx')]
    for (const f of files) {
      if (f.endsWith('SendStatus.tsx')) continue
      const text = readFileSync(f, 'utf8')
      expect(/className="[^"]*\b(error|danger|tag-red)\b/.test(text) || /'(error|danger)'/.test(text), f).toBe(false)
    }
  })
})
