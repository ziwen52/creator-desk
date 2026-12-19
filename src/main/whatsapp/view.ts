/**
 * WhatsApp 视图：在主窗口里放一个 WebContentsView 加载 WhatsApp Web（会话 persist:whatsapp），
 * 页面加载后依次注入 WPPConfig、vendor/wppconnect-wa.js、页面桥，等待 WPP.isReady 后通知连接层。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BrowserWindow, WebContentsView, session, shell } from 'electron'
import waJsPath from '../../../vendor/wppconnect-wa.js?asset'
import type { ViewBounds } from '../../preload/api'
import { BridgeClient } from './bridge-client'
import {
  BRIDGE_REQUIREMENTS,
  BRIDGE_TAG,
  PROBE_INJECTED,
  PROBE_READY,
  WAJS_SHA256,
  WHATSAPP_PARTITION,
  WHATSAPP_URL,
  WPP_CONFIG,
  buildChromeUserAgent,
  sha256Hex
} from './config'
import { installPageBridge } from './page-bridge'
import { installActiveChatWatch } from './active-chat'
import { installThemeWatch } from './page-theme'
import { bindActiveChat, resetActiveChat } from './active-chat-state'

export type PageState = 'not-created' | 'loading' | 'loaded' | 'failed'

export interface ViewState {
  view: WebContentsView | null
  client: BridgeClient | null
  userAgent: string
  pageState: PageState
  pageError: string | null
  injected: boolean
  injectError: string | null
  wajsHashOk: boolean
  /** 本次页面加载后多久 WPP.isReady 变为 true（毫秒） */
  readyAfterMs: number | null
}

/** 连接层通过这些回调得知视图变化 */
export interface ViewHooks {
  /** 页面开始加载 / 加载失败 / 进程退出 / 视图关闭 */
  onPageChange(): void
  /** wa-js 和页面桥已就绪 */
  onReady(client: BridgeClient): void
}

const READY_POLL_MS = 1000
const READY_TIMEOUT_MS = 180_000

export const viewState: ViewState = {
  view: null,
  client: null,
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
  viewState.wajsHashOk = sha256Hex(source) === WAJS_SHA256
  if (!viewState.wajsHashOk) {
    viewState.injectError = 'vendor/wppconnect-wa.js 的 SHA-256 与记录不一致，已拒绝注入'
    return null
  }
  waJsSource = source
  return source
}

/** 页面桥脚本：installPageBridge 是自包含函数，直接转成源码注入主世界 */
const bridgeScript = (): string =>
  `(${installPageBridge.toString()})(window, ${JSON.stringify(BRIDGE_TAG)}, ${JSON.stringify(BRIDGE_REQUIREMENTS)});` +
  `(${installActiveChatWatch.toString()})(window, ${JSON.stringify(BRIDGE_TAG)});` +
  `(${installThemeWatch.toString()})(window, ${JSON.stringify(BRIDGE_TAG)});void 0`

/** 创建 WhatsApp 视图并挂到窗口上（默认隐藏，界面切到 WhatsApp 页时才显示）。 */
export function attachWhatsAppView(win: BrowserWindow, hooks: ViewHooks): WebContentsView {
  const ses = session.fromPartition(WHATSAPP_PARTITION)
  ses.setUserAgent(viewState.userAgent)
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))

  const view = new WebContentsView({
    webPreferences: {
      session: ses,
      preload: join(__dirname, '../preload/whatsapp.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  })
  const wc = view.webContents
  wc.setUserAgent(viewState.userAgent)
  const client = new BridgeClient(wc)
  bindActiveChat(client)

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

  const pageChanged = (state: PageState, error: string | null = null): void => {
    viewState.pageState = state
    viewState.pageError = error
    hooks.onPageChange()
  }
  wc.on('did-start-navigation', (details) => {
    if (!details.isMainFrame || details.isSameDocument) return
    loadGeneration++
    viewState.injected = false
    viewState.readyAfterMs = null
    client.failAll('页面重新加载')
    resetActiveChat()
    pageChanged('loading')
  })
  wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return // -3 = 被新的导航中止，不算失败
    pageChanged('failed', `${code} ${desc}（${url}）`)
  })
  wc.on('did-finish-load', () => {
    if (viewState.pageState !== 'failed') pageChanged('loaded')
    void injectAndWait(view, client, hooks)
  })
  wc.on('render-process-gone', (_e, details) => pageChanged('failed', `页面进程退出：${details.reason}`))

  win.contentView.addChildView(view)
  view.setVisible(false)
  viewState.view = view
  viewState.client = client
  pageChanged('loading')
  void wc.loadURL(WHATSAPP_URL)

  win.on('closed', () => {
    if (viewState.view === view) {
      viewState.view = null
      viewState.client = null
    }
    client.failAll('WhatsApp 视图已关闭')
    if (!wc.isDestroyed()) wc.close()
    pageChanged('not-created')
  })
  return view
}

async function injectAndWait(view: WebContentsView, client: BridgeClient, hooks: ViewHooks): Promise<void> {
  const generation = loadGeneration
  const wc = view.webContents
  const source = loadWaJs()
  if (source === null) return
  const startedAt = performance.now()
  try {
    if (!(await wc.executeJavaScript(PROBE_INJECTED))) {
      // 先写配置（关闭统计上报和第三方链接预览），再加载 wa-js
      await wc.executeJavaScript(`window.WPPConfig = Object.assign({}, window.WPPConfig, ${JSON.stringify(WPP_CONFIG)});void 0`)
      await wc.executeJavaScript(`${source}\n;void 0`)
    }
    await wc.executeJavaScript(bridgeScript())
    viewState.injected = true
    viewState.injectError = null
  } catch (error) {
    viewState.injectError = error instanceof Error ? error.message : String(error)
    console.error('[whatsapp] 注入失败：', viewState.injectError)
    hooks.onPageChange()
    return
  }

  while (generation === loadGeneration && !wc.isDestroyed()) {
    try {
      if (await wc.executeJavaScript(PROBE_READY)) {
        viewState.readyAfterMs = Math.round(performance.now() - startedAt)
        console.info(`[whatsapp] WPP 就绪，用时 ${viewState.readyAfterMs}ms`)
        hooks.onReady(client)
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
  const view = viewState.view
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
