/**
 * 主进程 <-> 界面通信契约。只放类型和通道名常量（不 import electron），
 * preload、main、renderer 共用，保证三方类型一致。
 */
export const IPC = {
  appInfo: 'app:info',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  whatsappSetBounds: 'whatsapp:setBounds',
  connectionSelfCheck: 'connection:selfCheck'
} as const

/** WhatsApp 区域在窗口里的位置（CSS 像素，整数）；null = 隐藏。 */
export interface ViewBounds {
  x: number
  y: number
  width: number
  height: number
}

/** 「连接自检」结果（可行性验证用）。 */
export interface ConnectionSelfCheck {
  checkedAt: number
  userAgent: string
  electronChrome: string
  wajs: { version: string; sha256: string; hashOk: boolean }
  page: { state: 'not-created' | 'loading' | 'loaded' | 'failed'; url: string; title: string; error: string | null }
  injected: boolean
  injectError: string | null
  wppIsInjected: boolean
  wppIsReady: boolean
  wppIsFullReady: boolean
  readyAfterMs: number | null
  wppVersion: string | null
  waWebVersion: string | null
  loggedIn: boolean | null
  loggedInSource: string | null
  loggedInError: string | null
  chatFunctions: string[]
  contactFunctions: string[]
  /** 未就绪且未登录时页面文字的前 300 字，用来看「浏览器不支持」之类的提示。 */
  pageTextSample: string | null
  probeError: string | null
}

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
  whatsapp: {
    setBounds(bounds: ViewBounds | null): Promise<void>
  }
  connection: {
    selfCheck(): Promise<ConnectionSelfCheck>
  }
}
