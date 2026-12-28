/**
 * 设置总目录：所有登记过的设置项（各模块用 defineSettings / defineSetting 登记）。
 * v0.6.2 的设置页按它生成；新增一个模块的设置，在这里加一行。
 * 不在这里的 settings 键是运行状态（safety.state、templates.nextCode、flow.rulesSeeded、flow.notRegisteredMigrated），不给人改。
 */
import { AI_SETTINGS, QUICK_INSTRUCTIONS_SETTING } from '../core/ai'
import { DEFAULT_COUNTRY_SETTING } from '../core/creators'
import type { SettingDefinition } from '../core/db'
import { FLOW_SETTINGS } from '../core/flow'
import { OUTBOX_SETTINGS } from '../core/outbox'
import { SAFETY_SETTINGS } from '../core/safety'
import { LINK_WHITELIST_SETTING } from '../core/templates'
import { UPDATES_ENABLED_SETTING } from './update-control'

export const SETTINGS_CATALOG: readonly SettingDefinition[] = [
  SAFETY_SETTINGS,
  OUTBOX_SETTINGS,
  FLOW_SETTINGS,
  AI_SETTINGS,
  QUICK_INSTRUCTIONS_SETTING,
  LINK_WHITELIST_SETTING,
  DEFAULT_COUNTRY_SETTING,
  UPDATES_ENABLED_SETTING
] as readonly SettingDefinition[]

/** 运行状态用的 settings 键：不登记、不在设置页出现 */
export const INTERNAL_SETTING_KEYS = ['safety.state', 'templates.nextCode', 'flow.rulesSeeded', 'flow.notRegisteredMigrated'] as const
