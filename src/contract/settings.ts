/** 设置：设置页（按注册表生成，按页保存）、通用的设置读写、发送状态和急停。 */
import { z } from 'zod'
import { settingKeySchema, settingsPagePatchSchema, type SettingsCatalogView } from '../core/db/model'
import { sendSettingsPatchSchema, type SendSettingsView } from '../core/outbox/model'
import { call, returns } from './define'

/**
 * 设置页里由专门组件编辑的设置（注册表里 input: 'custom' 的 widget 名）。
 * 界面按这个列表准备组件（少一个类型检查就过不了），测试检查注册表里用到的都在列表里。
 */
export const SETTING_WIDGETS = ['tierGlobal', 'rules', 'baseline', 'adapters', 'stages', 'tierOverrides'] as const
export type SettingWidget = (typeof SETTING_WIDGETS)[number]

export const settingsContract = {
  settings: {
    /** 设置页：分页、每一格（注册表生成）、当前值、最近修改 */
    catalog: call(z.tuple([]), returns<SettingsCatalogView>()),
    /** 保存一页：只提交改了的字段；任何一项不合理都整体不保存，报错里列出全部问题 */
    savePage: call(z.tuple([settingsPagePatchSchema]), returns<SettingsCatalogView>()),
    get: call(z.tuple([settingKeySchema]), returns<unknown>()),
    set: call(z.tuple([settingKeySchema, z.json()]), returns<void>())
  },
  safety: {
    /** 「发送与安全」：设置、当前状态、最近修改 */
    get: call(z.tuple([]), returns<SendSettingsView>()),
    /** 保存设置，立即生效；不合理时报错并且不保存 */
    save: call(z.tuple([sendSettingsPatchSchema]), returns<SendSettingsView>()),
    stop: call(z.tuple([]), returns<void>()),
    resume: call(z.tuple([]), returns<void>())
  }
}
