import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createManualClock } from '../../src/core/clock'
import { listSettingChanges, openDatabase, readSettings, readValue, saveSettings, SETTING_PAGES, SettingsInvalidError } from '../../src/core/db'
import { FLOW_SETTINGS } from '../../src/core/flow'
import { INTERNAL_SETTING_KEYS, SETTINGS_CATALOG } from '../../src/main/settings-catalog'

const ROOT = resolve(__dirname, '../..')
const listTs = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const full = join(dir, n)
    return statSync(full).isDirectory() ? listTs(full) : n.endsWith('.ts') ? [full] : []
  })

const keysOf = (d: (typeof SETTINGS_CATALOG)[number]): readonly string[] => (d.kind === 'group' ? d.keys : [d.key])

function setup() {
  const clock = createManualClock(Date.UTC(2026, 11, 9, 2))
  const { db } = openDatabase({ file: ':memory:', clock })
  return { clock, db }
}

describe('设置注册表', () => {
  it('每个键只登记一次，和运行状态的键不重复', () => {
    const keys = [...SETTINGS_CATALOG.flatMap(keysOf), ...INTERNAL_SETTING_KEYS]
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('源代码里用到的 settings 键都登记过（或是运行状态）', () => {
    const known = new Set<string>([...SETTINGS_CATALOG.flatMap(keysOf), ...INTERNAL_SETTING_KEYS])
    const used = new Set<string>()
    for (const f of listTs(join(ROOT, 'src'))) {
      const text = readFileSync(f, 'utf8')
      for (const m of text.matchAll(/(?:_KEY\s*=\s*|\bkey:\s*)'([a-z]+\.[A-Za-z]+)'/g)) used.add(m[1]!)
    }
    expect([...used].filter((k) => !known.has(k))).toEqual([])
  })

  it('每组设置的每个字段都有中文名称，页面是已知的分区', () => {
    for (const d of SETTINGS_CATALOG) {
      expect(Object.keys(SETTING_PAGES)).toContain(d.page)
      if (d.kind === 'scalar') {
        expect(d.label.length).toBeGreaterThan(0)
        continue
      }
      for (const field of Object.keys(d.defaults)) expect(d.fields[field as never], `${d.keys[0]}.${field}`).toBeDefined()
    }
  })

  it('没存过时读出来是默认值', () => {
    const { db } = setup()
    for (const d of SETTINGS_CATALOG) {
      if (d.kind === 'group') expect(readSettings(db, d)).toEqual(d.defaults)
      else expect(readValue(db, d)).toEqual(d.defaultValue)
    }
  })

  it('统一保存：不合理时不保存；合理时写入并记录修改', () => {
    const { db, clock } = setup()
    expect(() => saveSettings(db, clock, FLOW_SETTINGS, { recontactDays: 0 })).toThrow(SettingsInvalidError)
    expect(listSettingChanges(db)).toEqual([])
    const r = saveSettings(db, clock, FLOW_SETTINGS, { recontactDays: 30 })
    expect(r.previous.recontactDays).toBe(60)
    expect(readSettings(db, FLOW_SETTINGS).recontactDays).toBe(30)
    expect(listSettingChanges(db).map((c) => [c.scope, c.label, c.from, c.to])).toEqual([['流程', '默认再联系天数', '60 天', '30 天']])
  })
})
