/** 应用信息、自动更新、让界面切页 / 打开对话的推送。 */
import { z } from 'zod'
import { call, event, returns } from './define'

export interface AppInfo {
  version: string
  isDev: boolean
  dataDir: string
  dbFile: string
  schemaVersion: number
}

export interface UpdateStateView {
  packaged: boolean
  /** 自动检查（启动后和每 6 小时） */
  enabled: boolean
  phase: 'idle' | 'checking' | 'downloading' | 'ready' | 'waiting_send' | 'error' | 'disabled'
  version: string | null
  checkedAt: number | null
  error: string | null
}

export const appContract = {
  app: {
    info: call(z.tuple([]), returns<AppInfo>()),
    /** 导出最近的运行日志（选保存位置）；返回保存的路径，取消返回 null */
    exportLog: call(z.tuple([]), returns<string | null>())
  },
  update: {
    /** packaged = false 时（开发模式）不检查更新 */
    state: call(z.tuple([]), returns<UpdateStateView>()),
    check: call(z.tuple([]), returns<UpdateStateView>()),
    install: call(z.tuple([]), returns<void>()),
    setEnabled: call(z.tuple([z.boolean()]), returns<UpdateStateView>())
  },
  /** 让界面切到某一页（人工确认发送时切到 WhatsApp 页） */
  onNavigate: event<string>(),
  /** 点桌面通知时：界面切到 WhatsApp 页并在左边打开这个号码的对话 */
  onOpenConversation: event<string>(),
  onUpdateState: event<UpdateStateView>()
}
