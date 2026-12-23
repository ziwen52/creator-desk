/** 设置页的表单：只提交这一页改了的字段；有没保存的修改时离开要先问。 */
import { describe, expect, it } from 'vitest'
import type { SettingsCatalogView } from '../../src/core/db'
import { confirmLeave, setLeaveGuard } from '../../src/renderer/src/leave-guard'
import { pagePatch } from '../../src/renderer/src/pages/settings/form'
import { currentSection } from '../../src/renderer/src/pages/settings/scroll-spy'

const field = (group: string, f: string, page: string) => ({
  group, field: f, id: `${group}.${f}`, page, section: null, label: f, description: null, unit: null, advanced: false,
  input: 'number' as const, widget: null, choices: null, min: null, max: null, step: null, disabledWhen: null, showWhen: null
})

describe('设置页表单', () => {
  const catalog: SettingsCatalogView = {
    tabs: [],
    fields: [field('flow.settings', 'recontactDays', 'followup'), field('flow.settings', 'ownPhones', 'phones'), field('safety.config', 'dailyLimit', 'send')],
    values: { 'flow.settings': { recontactDays: 60, ownPhones: [] }, 'safety.config': { dailyLimit: 40 } },
    recentChanges: []
  }

  it('只提交这一页改了的字段（同一组在别的页的字段不提交）', () => {
    const draft = { 'flow.settings': { recontactDays: 30, ownPhones: ['15550003'] }, 'safety.config': { dailyLimit: 40 } }
    expect(pagePatch(catalog, draft, 'followup')).toEqual({ 'flow.settings': { recontactDays: 30 } })
    expect(pagePatch(catalog, draft, 'phones')).toEqual({ 'flow.settings': { ownPhones: ['15550003'] } })
    expect(pagePatch(catalog, draft, 'send')).toEqual({})
  })

  it('0.7.2 一次保存所有分区改了的字段', () => {
    const draft = { 'flow.settings': { recontactDays: 30, ownPhones: ['15550003'] }, 'safety.config': { dailyLimit: 50 } }
    expect(pagePatch(catalog, draft, null)).toEqual({ 'flow.settings': { recontactDays: 30, ownPhones: ['15550003'] }, 'safety.config': { dailyLimit: 50 } })
    expect(pagePatch(catalog, catalog.values, null)).toEqual({})
  })

  it('0.7.2 滚动时高亮正在看的分区；滚到底是最后一个', () => {
    const tops = [{ id: 'ai', top: -900 }, { id: 'send', top: 100 }, { id: 'about', top: 700 }]
    expect(currentSection(tops, 120, false)).toBe('send')
    expect(currentSection(tops, 80, false)).toBe('ai')
    expect(currentSection(tops, 120, true)).toBe('about')
    expect(currentSection([{ id: 'ai', top: 200 }], 120, false)).toBe('ai')
    expect(currentSection([], 120, false)).toBeNull()
  })

  it('没保存时离开先问；选「取消」就不离开', () => {
    expect(confirmLeave()).toBe(true)
    let asked = 0
    setLeaveGuard(() => (asked++, false))
    expect(confirmLeave()).toBe(false)
    setLeaveGuard(() => (asked++, true))
    expect(confirmLeave()).toBe(true)
    expect(asked).toBe(2)
    setLeaveGuard(null)
    expect(confirmLeave()).toBe(true)
  })
})
