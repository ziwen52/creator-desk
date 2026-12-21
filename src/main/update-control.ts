/**
 * 自动更新的控制逻辑（不 import electron，方便测试）：
 * 启动后和每 6 小时检查一次（设置里可以关）；有新版本后台下载；下载完提示我「重启安装」，由我点；
 * 我点了但正在发送消息时，等这条发完再重启（不会自动重启）。
 */
import { z } from 'zod'
import { defineSetting } from '../core/db'

export const CHECK_EVERY_MS = 6 * 60 * 60 * 1000
export const WAIT_SENDING_MS = 5_000
/** 设置项：自动检查更新（没有设置过 = 开） */
export const UPDATES_ENABLED_SETTING = defineSetting<boolean>({
  key: 'updates.enabled',
  page: 'about',
  section: 'update',
  label: '自动检查更新',
  description: '从公开的 GitHub Releases 检查（不需要令牌）：启动后和每 6 小时一次，有新版本在后台下载，下载完由我点「重启安装」',
  schema: z.boolean(),
  defaultValue: true
})
export const UPDATES_ENABLED_KEY = UPDATES_ENABLED_SETTING.key

export type UpdatePhase = 'idle' | 'checking' | 'downloading' | 'ready' | 'waiting_send' | 'error' | 'disabled'

export interface UpdateState {
  phase: UpdatePhase
  /** 已下载 / 正在下载的新版本号 */
  version: string | null
  /** 最近一次检查时间 */
  checkedAt: number | null
  error: string | null
}

/** electron-updater 里用到的那部分 */
export interface UpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  checkForUpdates(): Promise<unknown>
  quitAndInstall(): void
  on(event: 'update-available' | 'update-downloaded', cb: (info: { version: string }) => void): unknown
  on(event: 'error', cb: (error: Error) => void): unknown
  on(event: 'update-not-available', cb: () => void): unknown
}

export interface UpdateControlDeps {
  updater: UpdaterLike
  now: () => number
  /** 是否开着自动检查 */
  enabled: () => boolean
  /** 发件箱是否正在发送 */
  isSending: () => boolean
  /** 状态变化（推给界面、刷新托盘） */
  onState: (s: UpdateState) => void
  /** 下载完成：提示我（桌面通知） */
  onReady: (version: string) => void
  /** 真正重启安装前（标记退出中等） */
  beforeInstall?: () => void
  setInterval?: (fn: () => void, ms: number) => unknown
  clearInterval?: (h: unknown) => void
}

export interface UpdateControl {
  state(): UpdateState
  /** 检查一次（自动检查关着时什么也不做，除非 force） */
  check(force?: boolean): Promise<void>
  /** 我点了「重启安装」 */
  install(): void
  dispose(): void
}

export function createUpdateControl(d: UpdateControlDeps): UpdateControl {
  const u = d.updater
  u.autoDownload = true
  // 退出时不偷偷安装：只在我点「重启安装」时安装
  u.autoInstallOnAppQuit = false
  const setI = d.setInterval ?? ((fn, ms) => setInterval(fn, ms))
  const clearI = d.clearInterval ?? ((h) => clearInterval(h as NodeJS.Timeout))

  let s: UpdateState = { phase: d.enabled() ? 'idle' : 'disabled', version: null, checkedAt: null, error: null }
  const set = (patch: Partial<UpdateState>): void => {
    s = { ...s, ...patch }
    d.onState(s)
  }
  const phaseNow = (): UpdatePhase => s.phase
  const ready = (): boolean => s.phase === 'ready' || s.phase === 'waiting_send'

  u.on('update-available', (info) => set({ phase: 'downloading', version: info.version, error: null }))
  u.on('update-not-available', () => {
    if (!ready()) set({ phase: 'idle', error: null })
  })
  u.on('update-downloaded', (info) => {
    const first = !ready()
    set({ phase: 'ready', version: info.version, error: null })
    if (first) d.onReady(info.version)
  })
  u.on('error', (e) => {
    if (!ready()) set({ phase: 'error', error: e.message })
  })

  let waitTimer: unknown = null
  const doInstall = (): void => {
    if (waitTimer !== null) clearI(waitTimer)
    waitTimer = null
    d.beforeInstall?.()
    u.quitAndInstall()
  }

  const check = async (force = false): Promise<void> => {
    if (!force && !d.enabled()) {
      if (!ready()) set({ phase: 'disabled' })
      return
    }
    if (ready() || s.phase === 'downloading' || s.phase === 'checking') return
    set({ phase: 'checking', checkedAt: d.now(), error: null })
    try {
      await u.checkForUpdates()
      if (phaseNow() === 'checking') set({ phase: 'idle' })
    } catch (e) {
      if (!ready()) set({ phase: 'error', error: e instanceof Error ? e.message : String(e) })
    }
  }

  const timer = setI(() => void check(), CHECK_EVERY_MS)
  void check()

  return {
    state: () => s,
    check,
    install() {
      if (!ready()) return
      if (!d.isSending()) return doInstall()
      // 正在发送：等这条发完再重启
      set({ phase: 'waiting_send' })
      if (waitTimer === null) {
        waitTimer = setI(() => {
          if (!d.isSending()) doInstall()
        }, WAIT_SENDING_MS)
      }
    },
    dispose() {
      clearI(timer)
      if (waitTimer !== null) clearI(waitTimer)
    }
  }
}
