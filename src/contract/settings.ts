/** 设置：通用的设置读写、「发送节奏与安全」（安全阀 + 发件箱设置）。流程设置、AI 设置在各自的契约里。 */
import { z } from 'zod'
import { settingKeySchema } from '../core/db/model'
import { sendSettingsPatchSchema, type SendSettingsView } from '../core/outbox/model'
import { call, returns } from './define'

export const settingsContract = {
  settings: {
    get: call(z.tuple([settingKeySchema]), returns<unknown>()),
    set: call(z.tuple([settingKeySchema, z.json()]), returns<void>())
  },
  safety: {
    /** 「发送节奏与安全」：设置、当前状态、最近修改 */
    get: call(z.tuple([]), returns<SendSettingsView>()),
    /** 保存设置，立即生效；不合理时报错并且不保存 */
    save: call(z.tuple([sendSettingsPatchSchema]), returns<SendSettingsView>()),
    stop: call(z.tuple([]), returns<void>()),
    resume: call(z.tuple([]), returns<void>())
  }
}
