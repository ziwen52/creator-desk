/**
 * 页面桥：在 WhatsApp Web 的主世界里运行（紧跟 wa-js 注入），用 window.postMessage 和视图的 preload 通信。
 * 只接受带固定标识 tag 的请求；页面里不暴露任何 Node 能力。
 *
 * installPageBridge 通过 Function.prototype.toString 注入页面，所以函数体必须自包含：
 * 不能引用本文件以外（包括本文件顶层）的任何值，参数之外只用浏览器全局对象。类型注解会在编译时去掉。
 *
 * 用到的 WPP 函数和事件已对照 wa-js 4.8.6 核对（见 vendor/README.md）：
 * - WPP.on('chat.new_message')：MsgStore 新增消息（isNewMsg）时触发，对方发来的和自己发出的（含手机上手动发的）都会触发
 * - WPP.on('conn.stream_mode_changed' / 'conn.stream_info_changed' / 'conn.authenticated' / 'conn.logout' / 'conn.require_auth')
 * - WPP.conn.getStreamData() 返回 { mode, info }
 * - WPP.chat.sendTextMessage / sendFileMessage 默认 linkPreview、markIsRead 为 true，这里显式关掉
 * - WPP.chat.sendFileMessage 返回 { id, ack, sendMsgResult }，但不检查 sendMsgResult：图片上传或发送失败时照样返回 id，
 *   所以这里把 sendMsgResult.messageSendResult、发送后再读的 ack 和 mediaData.mediaStage 一起交回主进程判断（0.7.0）
 * - WPP.on('chat.msg_edited')：对方或自己编辑了消息（MsgStore 的 latestEditMsgKey 变化），参数 { chat, id, msg }，msg 是原消息（正文已是编辑后的）
 * - WPP.chat.downloadMedia(id) 返回 Blob（4.8.6 已核对）；WPP.chat.getMessageById 用来先看大小。不在必需列表里：缺少时只是不下载图片
 */

export interface BridgeRequirements {
  functions: string[]
  events: string[]
}

type Fn = (...args: unknown[]) => unknown
type Ns = Record<string, unknown>

interface WppLike {
  isReady?: boolean
  version?: string
  on?: (event: string, cb: (...args: unknown[]) => void) => unknown
  chat?: Ns
  contact?: Ns
  conn?: Ns
}

interface RawMsg {
  id?: { _serialized?: string; fromMe?: boolean; remote?: unknown }
  t?: number
  type?: string
  body?: string
  caption?: string
  filename?: string
  ack?: number
  latestEditMsgKey?: unknown
  mediaData?: { mediaStage?: unknown }
}

export interface BridgeHost {
  WPP?: WppLike
  __creatorDeskBridge?: boolean
  location: { origin: string }
  postMessage(message: unknown, targetOrigin: string): void
  addEventListener(type: 'message', cb: (event: { source: unknown; data: unknown }) => void): void
  setInterval(cb: () => void, ms: number): unknown
  clearInterval(id: unknown): void
  atob(data: string): string
  btoa(data: string): string
  Blob: new (parts: Uint8Array[], options: { type: string }) => unknown
  document: { title: string }
}

export function installPageBridge(w: BridgeHost, tag: string, req: BridgeRequirements): void {
  if (w.__creatorDeskBridge) return
  w.__creatorDeskBridge = true

  const post = (msg: Record<string, unknown>): void => w.postMessage({ tag, ...msg }, w.location.origin)
  const emit = (event: string, data: unknown): void => post({ dir: 'evt', event, data })
  const wpp = (): WppLike => w.WPP ?? {}
  const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))
  const idString = (x: unknown): string => {
    if (!x) return ''
    if (typeof x === 'string') return x
    const s = (x as { _serialized?: unknown })._serialized
    return typeof s === 'string' ? s : String(x)
  }
  const fnAt = (path: string): Fn | null => {
    let cur: unknown = w
    for (const part of path.split('.')) cur = cur && typeof cur === 'object' ? (cur as Ns)[part] : undefined
    return typeof cur === 'function' ? (cur as Fn) : null
  }
  const call = async <T>(path: string, ...args: unknown[]): Promise<T> => {
    const f = fnAt(path)
    if (!f) throw new Error(`缺少 ${path}`)
    const ns = path.split('.').slice(-2)[0]
    const owner = ns === 'WPP' || ns === undefined ? wpp() : (wpp() as Ns)[ns]
    return (await f.call(owner ?? null, ...args)) as T
  }
  const fnNames = (ns: unknown): string[] =>
    ns && typeof ns === 'object' ? Object.keys(ns).filter((k) => typeof (ns as Ns)[k] === 'function').sort() : []
  const isPersonal = (chatId: string): boolean => /^[^@]+@(c\.us|lid)$/.test(chatId)
  // 与 core/messages 的 isSystemMessageType 相同：系统提示（加密提示、商家提示等）不转发
  const isSystem = (type: string): boolean =>
    /notification/.test(type) || /^(gp2|call_log|protocol|ciphertext|revoked|debug)$/.test(type)

  // ---------- 事件 ----------
  const eventStats: Record<string, { count: number; lastAt: number | null; fromMe?: number; system?: number }> = {}
  const subscribeErrors: string[] = []
  for (const name of req.events) eventStats[name] = { count: 0, lastAt: null }
  const seen = (name: string): void => {
    const s = eventStats[name]
    if (s) {
      s.count++
      s.lastAt = Date.now()
    }
  }

  async function phoneOf(chatId: string): Promise<string | null> {
    const direct = /^(\d+)@c\.us$/.exec(chatId)
    if (direct) return direct[1] ?? null
    try {
      const entry = await call<{ phoneNumber?: unknown }>('WPP.contact.getPnLidEntry', chatId)
      const pn = idString(entry?.phoneNumber)
      return pn ? (pn.split('@')[0] ?? null) : null
    } catch {
      return null
    }
  }

  async function normalize(m: RawMsg, knownPhone: string | null): Promise<Record<string, unknown> | null> {
    const chatId = idString(m.id?.remote)
    const id = idString(m.id)
    const type = String(m.type ?? '')
    if (!id || !isPersonal(chatId) || isSystem(type)) return null
    const text = type === 'chat' ? String(m.body ?? '') : String(m.caption ?? '')
    const t = Number(m.t ?? 0)
    return {
      id,
      chatId,
      phone: knownPhone ?? (await phoneOf(chatId)),
      direction: m.id?.fromMe ? 'out' : 'in',
      at: t > 0 ? (t < 1e12 ? t * 1000 : t) : Date.now(),
      type,
      text: text.slice(0, 20_000),
      mediaFileName: typeof m.filename === 'string' && m.filename ? m.filename : null,
      ack: typeof m.ack === 'number' ? m.ack : null,
      edited: Boolean(m.latestEditMsgKey)
    }
  }

  const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      const t = w.setInterval(() => {
        w.clearInterval(t)
        resolve()
      }, ms)
    })

  /**
   * 发送后的结果：WhatsApp 的发送结果、再读消息的 ack 和图片上传阶段。
   * sendFileMessage 返回时图片可能还在上传（ack 0），所以最多再等 waitMs，直到 ack ≥ 1（已发出）或者明确失败。
   * trace：ack 和上传阶段的变化过程（写日志排查用，不含号码和内容）
   */
  async function sendOutcome(r: { id?: unknown; ack?: unknown; sendMsgResult?: unknown } | null, waitMs: number): Promise<Record<string, unknown>> {
    const id = idString(r?.id)
    const res = r?.sendMsgResult as { messageSendResult?: unknown } | string | null | undefined
    const result = typeof res === 'string' ? res : res?.messageSendResult !== undefined ? String(res.messageSendResult) : null
    let ack = Number(r?.ack ?? 0)
    let mediaStage: string | null = null
    const trace: string[] = [`返回 ack=${String(r?.ack ?? '无')} result=${result ?? '无'}`]
    const failed = (): boolean => ack < 0 || /ERROR|FAIL/i.test(result ?? '') || /ERROR|FAIL/i.test(mediaStage ?? '')
    const startedAt = Date.now()
    while (id) {
      const before = `${ack}/${mediaStage}`
      try {
        const m = await call<RawMsg | null>('WPP.chat.getMessageById', id)
        if (m && typeof m.ack === 'number') ack = m.ack
        if (m?.mediaData?.mediaStage !== undefined) mediaStage = String(m.mediaData.mediaStage)
      } catch {
        // 读不到：按返回值判断
      }
      const waited = Date.now() - startedAt
      if (`${ack}/${mediaStage}` !== before && trace.length < 20) trace.push(`${Math.round(waited / 100) / 10}s ack=${ack} 上传=${mediaStage ?? '无'}`)
      if (ack >= 1 || failed() || waited >= waitMs) break
      await sleep(1000)
    }
    return { id, ack, result, mediaStage, trace }
  }

  function streamData(): { mode: string | null; info: string | null } {
    try {
      const d = fnAt('WPP.conn.getStreamData')?.call(wpp().conn) as { mode?: unknown; info?: unknown } | undefined
      return { mode: d?.mode ? String(d.mode) : null, info: d?.info ? String(d.info) : null }
    } catch {
      return { mode: null, info: null }
    }
  }

  function authenticated(): boolean | null {
    try {
      const f = fnAt('WPP.conn.isAuthenticated')
      return f ? Boolean(f.call(wpp().conn)) : null
    } catch {
      return null
    }
  }

  let subscribed = false
  let editSubscribed = false
  function subscribe(): void {
    if (subscribed || !wpp().isReady || typeof wpp().on !== 'function') return
    subscribed = true
    const on = (name: string, cb: (...args: unknown[]) => void): void => {
      try {
        wpp().on!(name, (...args: unknown[]) => {
          seen(name)
          cb(...args)
        })
      } catch (e) {
        subscribeErrors.push(`${name}: ${errText(e)}`)
      }
    }
    on('chat.new_message', (raw) => {
      const m = raw as RawMsg
      const stat = eventStats['chat.new_message']
      if (stat && isSystem(String(m?.type ?? ''))) stat.system = (stat.system ?? 0) + 1
      else if (stat && m?.id?.fromMe) stat.fromMe = (stat.fromMe ?? 0) + 1
      normalize(m, null)
        .then((msg) => msg && emit('message', msg))
        .catch((e: unknown) => emit('error', { context: 'chat.new_message', message: errText(e) }))
    })
    // 编辑消息（不在必需列表里：订阅失败只是收不到编辑，连接自检显示「编辑消息」）
    eventStats['chat.msg_edited'] = { count: 0, lastAt: null }
    try {
      wpp().on!('chat.msg_edited', (...args: unknown[]) => {
        seen('chat.msg_edited')
        const m = (args[0] as { msg?: RawMsg } | undefined)?.msg
        if (!m) return
        normalize(m, null)
          .then((msg) => msg && emit('edit', msg))
          .catch((e: unknown) => emit('error', { context: 'chat.msg_edited', message: errText(e) }))
      })
      editSubscribed = true
    } catch {
      editSubscribed = false
    }
    const pushStream = (): void => emit('stream', { ...streamData(), authenticated: authenticated() })
    for (const name of ['conn.stream_mode_changed', 'conn.stream_info_changed', 'conn.authenticated', 'conn.logout', 'conn.require_auth']) {
      on(name, () => pushStream())
    }
    pushStream()
  }

  function missing(): string[] {
    const out = req.functions.filter((path) => !fnAt(path))
    if (subscribed) out.push(...subscribeErrors.map((e) => `事件 ${e}`))
    return out
  }

  // ---------- 方法 ----------
  async function target(phone: string): Promise<{ exists: boolean; id: string }> {
    const fallback = `${phone}@c.us`
    const res = await call<{ wid?: unknown } | null>('WPP.contact.queryExists', fallback)
    return res ? { exists: true, id: idString(res.wid) || fallback } : { exists: false, id: fallback }
  }

  const methods: Record<string, (p: Record<string, unknown>) => Promise<unknown>> = {
    async status() {
      subscribe()
      const s = streamData()
      return {
        ready: Boolean(wpp().isReady),
        version: wpp().version ?? null,
        missing: missing(),
        authenticated: authenticated(),
        streamMode: s.mode,
        streamInfo: s.info,
        subscribed,
        events: eventStats,
        chatFunctions: fnNames(wpp().chat),
        contactFunctions: fnNames(wpp().contact),
        mediaDownload: Boolean(fnAt('WPP.chat.downloadMedia')),
        editEvents: editSubscribed,
        title: w.document.title
      }
    },
    async checkNumber(p) {
      return (await target(String(p['phone']))).exists ? 'registered' : 'not_registered'
    },
    async resolvePhone(p) {
      return phoneOf(String(p['chatId']))
    },
    async sendText(p) {
      const t = await target(String(p['phone']))
      if (!t.exists) return { error: 'NOT_REGISTERED' }
      const r = await call<{ id?: unknown; ack?: unknown; sendMsgResult?: unknown }>('WPP.chat.sendTextMessage', t.id, String(p['text']), {
        linkPreview: false,
        markIsRead: false,
        waitForAck: true
      })
      return sendOutcome(r, 15_000)
    },
    async sendImage(p) {
      const t = await target(String(p['phone']))
      if (!t.exists) return { error: 'NOT_REGISTERED' }
      const bin = w.atob(String(p['base64']))
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      const mimetype = String(p['mimetype'])
      const file = new w.Blob([bytes], { type: mimetype })
      const caption = typeof p['caption'] === 'string' && p['caption'] ? p['caption'] : undefined
      const r = await call<{ id?: unknown; ack?: unknown; sendMsgResult?: unknown }>('WPP.chat.sendFileMessage', t.id, file, {
        type: 'image',
        mimetype,
        filename: String(p['filename']),
        caption,
        markIsRead: false,
        waitForAck: true
      })
      return sendOutcome(r, 60_000)
    },
    /** 在 WhatsApp 里打开这个对话（不发送）。WPP.chat.openChatBottom 不在必需列表里，缺少时报错。 */
    async openChat(p) {
      // 号码待解析的达人：phone 就是 LID 对话标识，直接打开
      const raw = String(p['phone'])
      if (/^[^@]+@(c\.us|lid)$/.test(raw)) {
        await call('WPP.chat.openChatBottom', raw)
        return { ok: true }
      }
      const t = await target(raw)
      if (!t.exists) return { error: 'NOT_REGISTERED' }
      await call('WPP.chat.openChatBottom', t.id)
      return { ok: true }
    },
    /** 下载对方发来的图片：先看大小，超过 maxBytes 不下载；返回 base64 */
    async downloadMedia(p) {
      const id = String(p['id'])
      const max = Number(p['maxBytes'])
      if (!fnAt('WPP.chat.downloadMedia')) return { error: 'unavailable', message: '当前 wa-js 没有下载函数' }
      try {
        const m = await call<{ size?: unknown; mediaData?: { size?: unknown } } | null>('WPP.chat.getMessageById', id)
        const size = Number(m?.size ?? m?.mediaData?.size ?? 0)
        if (size > max) return { error: 'too_large', size }
      } catch {
        // 拿不到大小：下载后再看
      }
      const blob = await call<{ size: number; type: string; arrayBuffer(): Promise<ArrayBuffer> } | null>('WPP.chat.downloadMedia', id)
      if (!blob) return { error: 'failed', message: '没有拿到图片' }
      if (blob.size > max) return { error: 'too_large', size: blob.size }
      const buf = new Uint8Array(await blob.arrayBuffer())
      let bin = ''
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, Array.from(buf.subarray(i, i + 0x8000)))
      return { base64: w.btoa(bin), mimetype: blob.type || 'application/octet-stream' }
    },
    async getMessages(p) {
      const phone = String(p['phone'])
      const t = await target(phone)
      if (!t.exists) return []
      let list: RawMsg[] = []
      try {
        list = await call<RawMsg[]>('WPP.chat.getMessages', t.id, { count: Number(p['limit']) })
      } catch {
        return [] // 没有这个对话
      }
      const out: unknown[] = []
      for (const m of list ?? []) {
        const msg = await normalize(m, phone)
        if (msg) out.push(msg)
      }
      return out
    }
  }

  w.addEventListener('message', (event) => {
    if (event.source !== w) return
    const msg = event.data as { tag?: unknown; dir?: unknown; id?: unknown; method?: unknown; params?: unknown } | null
    if (!msg || msg.tag !== tag || msg.dir !== 'req') return
    const fn = methods[String(msg.method)]
    const reply = (ok: boolean, payload: unknown): void => post({ dir: 'res', id: msg.id, ok, [ok ? 'result' : 'error']: payload })
    if (!fn) return reply(false, `未知方法：${String(msg.method)}`)
    fn((msg.params ?? {}) as Record<string, unknown>).then(
      (result) => reply(true, result),
      (e: unknown) => reply(false, errText(e))
    )
  })

  const timer = w.setInterval(() => {
    if (wpp().isReady) {
      subscribe()
      w.clearInterval(timer)
      emit('ready', { version: wpp().version ?? null })
    }
  }, 500)
}
