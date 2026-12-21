/**
 * 设置页（v0.7.1）：左侧分页，按「我要做什么」分组；每页按设置注册表生成，不常改的放在每页底部的「高级」里。
 * 每页只有一个「保存」，固定在底部；有没保存的修改时高亮，切换分页或离开设置页时提示。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { SettingFieldView, SettingsCatalogView, SettingsPagePatch } from '../../../preload/api'
import { setLeaveGuard } from '../leave-guard'
import { errorText } from '../ui'
import { AboutPage } from './settings/AboutPage'
import { AiPage } from './settings/AiPage'
import { AdaptersWidget } from './settings/AiAdapters'
import { BaselineWidget, RulesWidget } from './settings/AiRules'
import { StagesWidget, TierGlobalWidget, TierOverridesWidget } from './settings/ai-widgets'
import { WidgetsContext, type Widgets } from './settings/fields'
import { FollowupPage } from './settings/FollowupPage'
import { FormContext, pagePatch, same, type SavePart, type SettingsForm, type Values } from './settings/form'
import { PhonesPage } from './settings/PhonesPage'
import { SendPage } from './settings/SendPage'

/** 注册表里 input: 'custom' 的设置由这些组件编辑（少一个类型检查不过） */
const WIDGETS: Widgets = {
  tierGlobal: TierGlobalWidget,
  rules: RulesWidget,
  baseline: BaselineWidget,
  adapters: AdaptersWidget,
  stages: StagesWidget,
  tierOverrides: TierOverridesWidget
}

const PAGES: Record<string, () => React.JSX.Element> = { ai: AiPage, followup: FollowupPage, send: SendPage, phones: PhonesPage, about: AboutPage }
const LEAVE_TEXT = '这一页有没保存的修改，离开后会丢掉。确定离开？'
const clone = (v: Values): Values => JSON.parse(JSON.stringify(v)) as Values

export function SettingsPage(): React.JSX.Element {
  const [catalog, setCatalog] = useState<SettingsCatalogView | null>(null)
  const [draft, setDraft] = useState<Values>({})
  const [tab, setTab] = useState('ai')
  const [parts, setParts] = useState<Record<string, SavePart>>({})
  const [saving, setSaving] = useState(false)
  const [problems, setProblems] = useState<string[]>([])
  const [saved, setSaved] = useState<string | null>(null)
  const [savedVersion, setSavedVersion] = useState(0)
  const [loadError, setLoadError] = useState<string | null>(null)

  const apply = (c: SettingsCatalogView): void => {
    setCatalog(c)
    setDraft(clone(c.values))
  }
  useEffect(() => {
    window.api.settings
      .catalog()
      .then(apply)
      .catch((e: unknown) => setLoadError(errorText(e)))
  }, [])

  const registerPart = useCallback((id: string, part: SavePart | null) => {
    setParts((p) => {
      if (part === null) {
        if (!(id in p)) return p
        const { [id]: _gone, ...rest } = p
        return rest
      }
      return { ...p, [id]: part }
    })
  }, [])

  const isDirty = useCallback((f: SettingFieldView) => !!catalog && !same(draft[f.group]?.[f.field], catalog.values[f.group]?.[f.field]), [catalog, draft])
  const patch = useMemo(() => (catalog ? pagePatch(catalog, draft, tab) : {}), [catalog, draft, tab])
  const fieldCount = Object.values(patch).reduce((n, g) => n + Object.keys(g).length, 0)
  const dirtyParts = Object.values(parts).filter((p) => p.dirty)
  const changeCount = fieldCount + dirtyParts.reduce((n, p) => n + (p.count ?? 1), 0)
  const dirty = changeCount > 0

  // 离开设置页（点左侧导航、通知跳转）时提示
  useEffect(() => {
    setLeaveGuard(dirty ? () => window.confirm(LEAVE_TEXT) : null)
    return () => setLeaveGuard(null)
  }, [dirty])

  const reset = (): void => {
    if (catalog) setDraft(clone(catalog.values))
    Object.values(parts).forEach((p) => p.reset())
    setProblems([])
  }
  const switchTab = (id: string): void => {
    if (id === tab) return
    if (dirty && !window.confirm(LEAVE_TEXT)) return
    if (dirty) reset()
    setTab(id)
    setProblems([])
    setSaved(null)
  }

  const save = async (): Promise<void> => {
    if (!catalog || !dirty) return
    setSaving(true)
    setProblems([])
    setSaved(null)
    try {
      // 先检查流程规则表等（有问题什么都不保存），再保存这页的设置（一个事务，不合理就整体不保存），最后保存密钥、流程规则等
      for (const p of dirtyParts) p.check?.()
      if (fieldCount > 0) {
        apply(await window.api.settings.savePage(patch as SettingsPagePatch))
        setSavedVersion((v) => v + 1)
      }
      for (const p of dirtyParts) await p.save()
      setSavedVersion((v) => v + 1)
      setSaved('已保存，立即生效')
    } catch (e) {
      setProblems(errorText(e).split('；').filter(Boolean))
    } finally {
      setSaving(false)
    }
  }

  const set = useCallback((group: string, field: string, value: unknown) => {
    setDraft((d) => ({ ...d, [group]: { ...d[group], [field]: value } }))
    setSaved(null)
  }, [])
  const form: SettingsForm | null = catalog ? { catalog, draft, set, isDirty, registerPart, savedVersion } : null

  if (loadError) return <p className="warn">读取设置失败：{loadError}</p>
  if (!form || !catalog) return <p className="muted">加载中…</p>
  const Page = PAGES[tab] ?? AiPage
  const label = catalog.tabs.find((t) => t.id === tab)?.label ?? ''

  return (
    <FormContext.Provider value={form}>
      <WidgetsContext.Provider value={WIDGETS}>
        <div className="settings-layout">
          <nav className="settings-tabs" aria-label="设置分页" role="tablist">
            {catalog.tabs.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={t.id === tab} className={t.id === tab ? 'settings-tab active' : 'settings-tab'} onClick={() => switchTab(t.id)}>
                {t.label}
                {t.id === tab && dirty && <span className="changed-dot" aria-label="有没保存的修改" />}
              </button>
            ))}
          </nav>
          <div className="settings-body" role="tabpanel" aria-label={label}>
            <h2>{label}</h2>
            <Page key={tab} />
            <div className={dirty ? 'settings-savebar dirty' : 'settings-savebar'}>
              <span className="savebar-text" role="status">
                {saving ? '正在保存…' : dirty ? `有 ${changeCount} 处修改还没保存` : (saved ?? '没有未保存的修改')}
              </span>
              <button type="button" className="button secondary" disabled={!dirty || saving} onClick={reset}>撤销修改</button>
              <button type="button" className="button" disabled={!dirty || saving} onClick={() => void save()}>保存</button>
              {problems.length > 0 && (
                <ul className="settings-problems" role="alert">
                  {problems.map((m) => <li key={m}>{m}</li>)}
                </ul>
              )}
            </div>
          </div>
        </div>
      </WidgetsContext.Provider>
    </FormContext.Provider>
  )
}
