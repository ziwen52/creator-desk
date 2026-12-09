import type { StatusInfo } from './types'

/**
 * 页面和 wa-js 的原始状态快照。streamMode / streamInfo 的取值已对照 wa-js 4.8.6 核对：
 * StreamMode = QR | MAIN | SYNCING | OFFLINE | CONFLICT | PROXYBLOCK | TOS_BLOCK | SMB_TOS_BLOCK | DEPRECATED_VERSION
 * StreamInfo = OFFLINE | OPENING | PAIRING | SYNCING | RESUMING | CONNECTING | NORMAL
 */
export interface RawConnectionSnapshot {
  page: 'not-created' | 'loading' | 'loaded' | 'failed'
  pageError: string | null
  wppReady: boolean
  /** 启动自检发现缺少的函数 / 事件；null 表示还没检查 */
  missing: string[] | null
  authenticated: boolean | null
  streamMode: string | null
  streamInfo: string | null
}

const BANNED_MODES = new Set(['TOS_BLOCK', 'SMB_TOS_BLOCK'])
const DISCONNECTED_MODES = new Set(['OFFLINE', 'CONFLICT', 'PROXYBLOCK'])

/** 由原始快照推导对外的连接状态（纯函数，便于测试）。 */
export function deriveStatus(s: RawConnectionSnapshot): StatusInfo {
  if (s.page === 'not-created') return { status: 'disconnected', detail: 'WhatsApp 视图未创建' }
  if (s.page === 'failed') return { status: 'disconnected', detail: s.pageError ?? '页面加载失败' }
  if (s.missing && s.missing.length > 0) return { status: 'unavailable', detail: `缺少：${s.missing.join('、')}` }
  if (s.streamMode && BANNED_MODES.has(s.streamMode)) return { status: 'banned', detail: s.streamMode }
  if (s.streamMode === 'DEPRECATED_VERSION') return { status: 'unavailable', detail: 'WhatsApp Web 要求更新版本' }
  if (!s.wppReady || s.missing === null) return { status: 'logging_in', detail: '正在加载 WhatsApp Web' }
  if (s.streamMode === 'QR' || s.authenticated === false) return { status: 'logged_out', detail: '请扫码登录' }
  if (s.streamMode && DISCONNECTED_MODES.has(s.streamMode)) return { status: 'disconnected', detail: s.streamMode }
  if (s.streamMode === 'MAIN') {
    if (s.streamInfo === 'NORMAL') return { status: 'connected', detail: null }
    if (s.streamInfo === 'OFFLINE') return { status: 'disconnected', detail: '网络断开' }
    return { status: 'logging_in', detail: s.streamInfo }
  }
  return { status: 'logging_in', detail: s.streamMode }
}
