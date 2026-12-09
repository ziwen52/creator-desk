/**
 * WhatsApp 连接原型（可行性验证用）：在主窗口里放一个 WebContentsView 加载 WhatsApp Web，
 * 页面加载后把 vendor/wppconnect-wa.js 注入主世界并等待 WPP.isReady。
 * 正式的 M1 会把这些收进 core/connection 的接口后面。
 */
import { readFileSync } from 'node:fs'
import { BrowserWindow, WebContentsView, session, shell } from 'electron'
import waJsPath from '../../../vendor/wppconnect-wa.js?asset'
import type { ViewBounds } from '../../preload/api'
import {
  PROBE_INJECTED,
  PROBE_READY,
  WAJS_SHA256,
  WHATSAPP_PARTITION,
  WHATSAPP_URL,
  buildChromeUserAgent,
  sha256Hex
} from './config'

export type PageState = 'loading' | 'loaded' | 'failed'

export interface ConnectionState {
  view: WebContentsView | null
  userAgent: string
  pageState: PageState | 'not-created'
  pageError: string | null
  injected: boolean
  injectError: string | null
  wajsHashOk: boolean
  /** 本次页面加载后多久 WPP.isReady 变为 true（毫秒）。 */
  readyAfterMs: number | null
}

const READY_POLL_MS = 1000
const READY_TIMEOUT_MS = 180_000

export const state: ConnectionState = {
  view: null,
  userAgent: buildChromeUserAgent(process.versions.chrome),
  pageState: 'not-created',
  pageError: null,
  injected: false,
  injectError: null,
  wajsHashOk: false,
  readyAfterMs: null
}

let waJsSource: string | null = null
let loadGeneration = 0

function loadWaJs(): string | null {
  if (waJsSource !== null) return waJsSource
  const source = readFileSync(waJsPath, 'utf8')
  state.wajsHashOk = sha256Hex(source) === WAJS_SHA256
  if (!state.wajsHashOk) {
    state.injectError = 'vendor/wppconnect-wa.js 的 SHA-256 与记录不一致，已拒绝注入'
    return null
  }
  waJsSource = source
  return source
}

/** 创建 WhatsApp 视图并挂到窗口上（默认隐藏，界面切到 WhatsApp 页时才显示）。 */
export function attachWhatsAppView(win: BrowserWindow): WebContentsView {
  const ses = session.fromPartition(WHATSAPP_PARTITION)
  ses.setUserAgent(state.userAgent)
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))

  const view = new WebContentsView({
    webPreferences: {
      session: ses,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  })
  const wc = view.webContents
  wc.setUserAgent(state.userAgent)

  // 只允许停留在 web.whatsapp.com；其他链接交给系统浏览器。
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  wc.on('will-navigate', (event, url) => {
    if (new URL(url).host !== 'web.whatsapp.com') {
      event.preventDefault()
      if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    }
  })

  wc.on('did-start-loading', () => {
    state.pageState = 'loading'
    state.pageError = null
  })
  wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return // -3 = 被新的导航中止，不算失败
    state.pageState = 'failed'
    state.pageError = `${code} ${desc}（${url}）`
  })
  wc.on('did-finish-load', () => {
    if (state.pageState !== 'failed') state.pageState = 'loaded'
    void injectAndWait(view)
  })
  wc.on('render-process-gone', (_e, details) => {
    state.pageState = 'failed'
    state.pageError = `页面进程退出：${details.reason}`
  })

  win.contentView.addChildView(view)
  view.setVisible(false)
  state.view = view
  state.pageState = 'loading'
  void wc.loadURL(WHATSAPP_URL)

  win.on('closed', () => {
    if (state.view === view) state.view = null
    state.pageState = 'not-created'
    if (!wc.isDestroyed()) wc.close()
  })
  return view
}

async function injectAndWait(view: WebContentsView): Promise<void> {
  const generation = ++loadGeneration
  const wc = view.webContents
  state.injected = false
  state.readyAfterMs = null
  const source = loadWaJs()
  if (source === null) return
  const startedAt = performance.now()
  try {
    if (!(await wc.executeJavaScript(PROBE_INJECTED))) {
      await wc.executeJavaScript(`${source}\n;void 0`)
    }
    state.injected = true
    state.injectError = null
  } catch (error) {
    state.injectError = error instanceof Error ? error.message : String(error)
    console.error('[whatsapp] 注入 wa-js 失败：', state.injectError)
    return
  }

  while (generation === loadGeneration && !wc.isDestroyed()) {
    try {
      if (await wc.executeJavaScript(PROBE_READY)) {
        state.readyAfterMs = Math.round(performance.now() - startedAt)
        console.info(`[whatsapp] WPP 就绪，用时 ${state.readyAfterMs}ms`)
        return
      }
    } catch {
      // 页面正在跳转，下一轮再试
    }
    if (performance.now() - startedAt > READY_TIMEOUT_MS) {
      console.warn('[whatsapp] 等待 WPP.isReady 超时')
      return
    }
    await new Promise((resolve) => setTimeout(resolve, READY_POLL_MS))
  }
}

/** 界面告诉主进程 WhatsApp 区域的位置；null 表示隐藏。 */
export function setWhatsAppViewBounds(bounds: ViewBounds | null): void {
  const view = state.view
  if (!view) return
  if (bounds === null || bounds.width === 0 || bounds.height === 0) {
    view.setVisible(false)
    return
  }
  view.setBounds(bounds)
  view.setVisible(true)
}

/** 退出前把登录状态等存储刷到磁盘。 */
export async function flushWhatsAppStorage(): Promise<void> {
  const ses = session.fromPartition(WHATSAPP_PARTITION)
  ses.flushStorageData()
  await ses.cookies.flushStore()
}
