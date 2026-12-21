/**
 * 设置页（v0.7.1）：按注册表生成的分页设置、按页保存。
 * 大多数设置组用注册表的通用保存；这里只登记保存后还要做事的组（刷新托盘、重置模型切换、立即检查更新……）。
 */
import { app } from 'electron'
import { AI_SETTINGS, clearCliCheckCache, getAiSettings, saveAiSettings, type AiSettings } from '../../core/ai'
import type { Clock } from '../../core/clock'
import { readValue, saveSettingsPage, settingIdOf, settingsCatalogView, type Db, type SettingsCatalogView, type SettingsSaver } from '../../core/db'
import type { FlowContext } from '../../core/flow'
import { saveSafetyConfig, SAFETY_SETTINGS } from '../../core/safety'
import { contract } from '../../contract'
import type { AiRunner } from '../ai-runner'
import { SETTINGS_CATALOG } from '../settings-catalog'
import { UPDATES_ENABLED_SETTING, type UpdateControl } from '../update-control'
import { handle } from './handle'

export interface SettingsPageDeps {
  db: Db
  clock: Clock
  flow: FlowContext
  ai: AiRunner
  /** 达人 / 发件箱数据变了，通知界面刷新 */
  changed: () => void
  /** AI 总开关变了（托盘菜单跟着刷新） */
  onAiEnabledChange: () => void
  updates: () => UpdateControl | null
}

export function registerSettingsPageIpc(deps: SettingsPageDeps): void {
  const { db, clock } = deps
  const dev = !app.isPackaged
  const view = (): SettingsCatalogView => settingsCatalogView(db, SETTINGS_CATALOG)

  /** 每次保存现做一份：记下保存前的状态，提交后决定要做什么 */
  const savers = (): Record<string, SettingsSaver> => {
    const aiBefore = getAiSettings(db)
    let adaptersChanged = false
    return {
      // 随机间隔改小时，已经定下的「下一条最早时间」要收紧（saveSafetyConfig 里做）
      [settingIdOf(SAFETY_SETTINGS)]: { save: (p) => saveSafetyConfig(db, clock, p, { dev }).changes, after: deps.changed },
      'outbox.settings': { after: deps.changed },
      'flow.settings': { after: () => deps.flow.onChange?.() },
      [settingIdOf(AI_SETTINGS)]: {
        save: (p) => {
          adaptersChanged = 'primary' in p || 'backup' in p
          return saveAiSettings(db, clock, p as Partial<AiSettings>).changes
        },
        after: () => {
          if (adaptersChanged) {
            deps.ai.router.reset()
            clearCliCheckCache()
          }
          if (aiBefore.enabled !== getAiSettings(db).enabled) deps.onAiEnabledChange()
          deps.flow.onChange?.()
        }
      },
      // 打开自动检查更新时立即检查一次
      [settingIdOf(UPDATES_ENABLED_SETTING)]: {
        after: () => {
          const on = readValue(db, UPDATES_ENABLED_SETTING)
          console.info(`[updater] 自动检查更新 → ${on ? '开' : '关'}`)
          if (on) void deps.updates()?.check()
        }
      }
    }
  }

  handle(contract.settings.catalog, view)
  handle(contract.settings.savePage, (patch) => {
    const changes = saveSettingsPage(db, clock, SETTINGS_CATALOG, patch, { dev, savers: savers() })
    for (const c of changes) console.info(`[settings] ${c.scope} · ${c.label}：${c.from} → ${c.to}`)
    return view()
  })
}
