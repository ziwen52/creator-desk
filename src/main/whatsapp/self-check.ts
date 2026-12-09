import { z } from 'zod'
import type { ConnectionSelfCheck } from '../../preload/api'
import { PROBE_SELF_CHECK, WAJS_SHA256, WAJS_VERSION } from './config'
import { state } from './view'

/** 页面返回的数据也不信任，用 zod 校验后再交给界面。 */
const pageProbeSchema = z.object({
  href: z.string(),
  title: z.string(),
  wppPresent: z.boolean(),
  wppIsInjected: z.boolean(),
  wppIsReady: z.boolean(),
  wppIsFullReady: z.boolean(),
  wppVersion: z.string().nullable(),
  waWebVersion: z.string().nullable(),
  loggedIn: z.boolean().nullable(),
  loggedInSource: z.string().nullable(),
  loggedInError: z.string().nullable(),
  chatFunctions: z.array(z.string()),
  contactFunctions: z.array(z.string()),
  pageTextSample: z.string().nullable()
})

export async function runSelfCheck(now: number): Promise<ConnectionSelfCheck> {
  const result: ConnectionSelfCheck = {
    checkedAt: now,
    userAgent: state.userAgent,
    electronChrome: process.versions.chrome,
    wajs: { version: WAJS_VERSION, sha256: WAJS_SHA256, hashOk: state.wajsHashOk },
    page: { state: state.pageState, url: '', title: '', error: state.pageError },
    injected: state.injected,
    injectError: state.injectError,
    wppIsInjected: false,
    wppIsReady: false,
    wppIsFullReady: false,
    readyAfterMs: state.readyAfterMs,
    wppVersion: null,
    waWebVersion: null,
    loggedIn: null,
    loggedInSource: null,
    loggedInError: null,
    chatFunctions: [],
    contactFunctions: [],
    pageTextSample: null,
    probeError: null
  }

  const wc = state.view?.webContents
  if (!wc || wc.isDestroyed()) {
    result.probeError = 'WhatsApp 视图不存在'
    return result
  }
  // did-start-loading 对页面里的子框架、后台请求也会触发，所以以主框架当前是否在加载为准。
  if (result.page.state !== 'failed') result.page.state = wc.isLoadingMainFrame() ? 'loading' : 'loaded'
  result.page.url = wc.getURL()
  result.page.title = wc.getTitle()

  try {
    const probe = pageProbeSchema.parse(await wc.executeJavaScript(PROBE_SELF_CHECK))
    result.page.url = probe.href
    result.page.title = probe.title
    result.wppIsInjected = probe.wppIsInjected
    result.wppIsReady = probe.wppIsReady
    result.wppIsFullReady = probe.wppIsFullReady
    result.wppVersion = probe.wppVersion
    result.waWebVersion = probe.waWebVersion
    result.loggedIn = probe.loggedIn
    result.loggedInSource = probe.loggedInSource
    result.loggedInError = probe.loggedInError
    result.chatFunctions = probe.chatFunctions
    result.contactFunctions = probe.contactFunctions
    result.pageTextSample = probe.pageTextSample
  } catch (error) {
    result.probeError = error instanceof Error ? error.message : String(error)
  }
  return result
}
