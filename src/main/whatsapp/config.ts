/**
 * WhatsApp 连接原型的常量与纯函数（不 import electron，便于测试）。
 * vendor/wppconnect-wa.js 的来源、版本、哈希见 vendor/README.md；升级时三处一起改。
 */
import { createHash } from 'node:crypto'

export const WHATSAPP_URL = 'https://web.whatsapp.com/'
export const WHATSAPP_PARTITION = 'persist:whatsapp'

export const WAJS_VERSION = '4.8.6'
export const WAJS_SHA256 = '7083613c1b5da452b13952ab9a3ca2479a737e447f3348d5e801326f890c42db'

/** 与当前 Electron 内核同版本的普通 Windows Chrome UA（Chrome 的精简 UA 只带主版本号）。 */
export function buildChromeUserAgent(chromeVersion: string): string {
  const major = chromeVersion.split('.')[0]
  if (!major || !/^\d+$/.test(major)) throw new Error(`无效的 Chrome 版本：${chromeVersion}`)
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`
}

export function sha256Hex(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex')
}

/** 在页面主世界里执行：wa-js 是否已注入（避免重复注入）。 */
export const PROBE_INJECTED = `typeof window.WPP === 'object' && window.WPP !== null`

/** 在页面主世界里执行：WPP.isReady。 */
export const PROBE_READY = `!!(window.WPP && window.WPP.isReady)`

/** 页面桥与视图 preload 之间 postMessage 的固定标识；preload 只转发带这个标识的消息。 */
export const BRIDGE_TAG = '__CREATOR_DESK_BRIDGE_V1__'

/**
 * 注入 wa-js 前写入 window.WPPConfig（wa-js 加载时读取，默认值已对照 4.8.6 的 defaultConfig 核对）：
 * - disableGoogleAnalytics / googleAnalyticsId：关闭 wa-js 默认开启的 Google Analytics 上报；
 * - linkPreviewApiServers: []：不把消息里的链接发给第三方链接预览服务器；
 * - poweredBy / deviceName：不修改设备名、不附加标识。
 */
export const WPP_CONFIG = {
  disableGoogleAnalytics: true,
  googleAnalyticsId: null,
  linkPreviewApiServers: [],
  poweredBy: null,
  deviceName: false
} as const

/**
 * 应用要用到的 WPP 函数和事件。启动自检缺任何一个，连接状态就是「不可用」。
 * 函数名已对照当前版本的 Object.keys(WPP.chat / WPP.contact / WPP.conn) 核对。
 */
export const BRIDGE_REQUIREMENTS = {
  functions: [
    'WPP.on',
    'WPP.chat.sendTextMessage',
    'WPP.chat.sendFileMessage',
    'WPP.chat.getMessages',
    'WPP.contact.queryExists',
    'WPP.contact.getPnLidEntry',
    'WPP.conn.getStreamData',
    'WPP.conn.isAuthenticated'
  ],
  events: [
    'chat.new_message',
    'conn.stream_mode_changed',
    'conn.stream_info_changed',
    'conn.authenticated',
    'conn.logout',
    'conn.require_auth'
  ]
}
