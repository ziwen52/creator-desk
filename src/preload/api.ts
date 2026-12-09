/**
 * 主进程 <-> 界面通信契约。只放类型和通道名常量（不 import electron），
 * preload、main、renderer 共用，保证三方类型一致。
 */
export const IPC = {
  appInfo: 'app:info',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set'
} as const

export interface AppInfo {
  version: string
  isDev: boolean
  dataDir: string
  dbFile: string
  schemaVersion: number
}

export interface CreatorDeskApi {
  app: {
    info(): Promise<AppInfo>
  }
  settings: {
    get(key: string): Promise<unknown>
    set(key: string, value: unknown): Promise<void>
  }
}
