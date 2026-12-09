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

/**
 * 在页面主世界里执行的自检脚本，返回可序列化对象（结构见 PageProbe）。
 * 用字符串而不是函数 toString，避免打包工具改写后在页面里跑不起来。
 */
export const PROBE_SELF_CHECK = `(() => {
  const w = window;
  const wpp = w.WPP;
  const fnNames = (o) => {
    if (!o) return [];
    try { return Object.keys(o).filter((k) => typeof o[k] === 'function').sort(); }
    catch (e) { return ['<读取失败: ' + String(e && e.message || e) + '>']; }
  };
  let loggedIn = null, loggedInSource = null, loggedInError = null;
  try {
    if (wpp && wpp.isReady && wpp.conn && typeof wpp.conn.isAuthenticated === 'function') {
      loggedIn = !!wpp.conn.isAuthenticated();
      loggedInSource = 'WPP.conn.isAuthenticated';
    }
  } catch (e) { loggedInError = String(e && e.message || e); }
  const hasChatList = !!document.querySelector('#pane-side');
  if (loggedIn === null) { loggedIn = hasChatList ? true : null; loggedInSource = hasChatList ? 'DOM' : null; }
  let waWebVersion = null;
  try { waWebVersion = (w.Debug && w.Debug.VERSION) || (wpp && wpp.whatsapp && wpp.whatsapp.Debug && wpp.whatsapp.Debug.VERSION) || null; } catch (e) {}
  const text = (!wpp || !wpp.isReady) && !hasChatList && document.body ? document.body.innerText.slice(0, 300) : null;
  return {
    href: location.href,
    title: document.title,
    wppPresent: !!wpp,
    wppIsInjected: !!(wpp && wpp.isInjected),
    wppIsReady: !!(wpp && wpp.isReady),
    wppIsFullReady: !!(wpp && wpp.isFullReady),
    wppVersion: (wpp && wpp.version) || null,
    waWebVersion: waWebVersion ? String(waWebVersion) : null,
    loggedIn, loggedInSource, loggedInError,
    chatFunctions: fnNames(wpp && wpp.chat),
    contactFunctions: fnNames(wpp && wpp.contact),
    pageTextSample: text
  };
})()`
