import { STATUS_LABELS } from '../../core/connection'
import type { ConnectionSelfCheck, ConnectionStatusView } from '../../preload/api'
import { BRIDGE_REQUIREMENTS, WAJS_SHA256, WAJS_VERSION, WPP_CONFIG } from './config'
import type { RealConnection } from './real-connection'
import { viewState } from './view'
import { activeChat } from './active-chat-state'

export function statusView(conn: RealConnection): ConnectionStatusView {
  const s = conn.status()
  return { status: s.status, label: STATUS_LABELS[s.status], detail: s.detail }
}

/** 「连接自检」：重新向页面桥读一次状态，汇总给界面。 */
export async function runSelfCheck(conn: RealConnection, now: number): Promise<ConnectionSelfCheck> {
  const wc = viewState.view?.webContents
  const live = wc && !wc.isDestroyed()
  let probeError: string | null = null
  const bridge = live ? await conn.refresh() : null
  if (!live) probeError = 'WhatsApp 视图不存在'
  else if (!bridge) probeError = viewState.readyAfterMs === null ? 'WPP 尚未就绪' : '读取页面桥状态失败'

  return {
    checkedAt: now,
    status: statusView(conn),
    userAgent: viewState.userAgent,
    electronChrome: process.versions.chrome,
    wajs: { version: WAJS_VERSION, sha256: WAJS_SHA256, hashOk: viewState.wajsHashOk },
    analyticsDisabled: WPP_CONFIG.disableGoogleAnalytics && WPP_CONFIG.linkPreviewApiServers.length === 0,
    page: {
      state: live && viewState.pageState !== 'failed' ? (wc.isLoadingMainFrame() ? 'loading' : 'loaded') : viewState.pageState,
      url: live ? wc.getURL() : '',
      title: live ? wc.getTitle() : '',
      error: viewState.pageError
    },
    injected: viewState.injected,
    injectError: viewState.injectError,
    readyAfterMs: viewState.readyAfterMs,
    wppReady: bridge?.ready ?? false,
    wppVersion: bridge?.version ?? null,
    loggedIn: bridge?.authenticated ?? null,
    streamMode: bridge?.streamMode ?? null,
    streamInfo: bridge?.streamInfo ?? null,
    missing: bridge?.missing ?? null,
    required: BRIDGE_REQUIREMENTS,
    events: bridge ? Object.entries(bridge.events).map(([name, s]) => ({ name, ...s })) : [],
    chatFunctions: bridge?.chatFunctions ?? [],
    contactFunctions: bridge?.contactFunctions ?? [],
    mediaDownload: bridge ? (bridge.mediaDownload ?? false) : null,
    activeChatMode: activeChat().mode,
    probeError
  }
}
