/** WhatsApp 视图、连接状态、消息中心。 */
import { z } from 'zod'
import type { ConnectionStatusView } from '../core/connection/model'
import { mediaNameSchema, type CatchUpResult, type Conversation, type StoredMessage } from '../core/messages/model'
import { call, event, returns } from './define'

const pixel = z.number().int().min(0).max(20_000)
/** WhatsApp 区域在窗口里的位置（CSS 像素，整数）；null = 隐藏。 */
export const viewBoundsSchema = z.object({ x: pixel, y: pixel, width: pixel, height: pixel }).nullable()
export type ViewBounds = NonNullable<z.infer<typeof viewBoundsSchema>>

const conversationKeySchema = z.string().min(1).max(200)

export interface EventStat {
  name: string
  /** 本次页面加载以来触发次数 */
  count: number
  lastAt: number | null
  /** 只对 chat.new_message：其中自己发出的条数 */
  fromMe?: number
  /** 只对 chat.new_message：其中系统提示（不入库）的条数 */
  system?: number
}

/** 「连接自检」结果。 */
export interface ConnectionSelfCheck {
  checkedAt: number
  status: ConnectionStatusView
  userAgent: string
  electronChrome: string
  wajs: { version: string; sha256: string; hashOk: boolean }
  /** 注入前已写入 WPPConfig 关闭 wa-js 的统计上报和第三方链接预览 */
  analyticsDisabled: boolean
  page: { state: 'not-created' | 'loading' | 'loaded' | 'failed'; url: string; title: string; error: string | null }
  injected: boolean
  injectError: string | null
  readyAfterMs: number | null
  wppReady: boolean
  wppVersion: string | null
  loggedIn: boolean | null
  streamMode: string | null
  streamInfo: string | null
  /** 启动自检缺少的函数 / 事件；null = 还没检查（WPP 未就绪） */
  missing: string[] | null
  required: { functions: string[]; events: string[] }
  events: EventStat[]
  chatFunctions: string[]
  contactFunctions: string[]
  /** 能不能下载对方发来的图片（WPP.chat.downloadMedia 在不在；null = 尚未检查） */
  mediaDownload: boolean | null
  /** 助手栏怎么知道当前打开的对话：事件 / 每秒轮询 / 不可用；null = 还没就绪 */
  activeChatMode: 'event' | 'poll' | 'unavailable' | null
  probeError: string | null
}

/** WhatsApp 里当前打开的对话（助手栏跟着切换）；mode = 怎么监听到的（事件 / 每秒轮询 / 不可用），null = WPP 还没就绪 */
export interface ActiveChatView {
  chatId: string | null
  kind: 'none' | 'personal' | 'group' | 'other'
  phone: string | null
  mode: 'event' | 'poll' | 'unavailable' | null
}

export const connectionContract = {
  whatsapp: {
    setBounds: call(z.tuple([viewBoundsSchema]), returns<void>()),
    activeChat: call(z.tuple([]), returns<ActiveChatView>()),
    /** 在左边的 WhatsApp 里打开这个号码（或 LID 对话标识）的对话；只打开，不发送、不填字 */
    openChat: call(z.tuple([z.string().trim().min(5).max(200)]), returns<void>()),
    onActiveChat: event<ActiveChatView>(),
    /** WhatsApp 当前的深色 / 浅色主题（助手栏跟着换配色）；null = 还不知道 */
    theme: call(z.tuple([]), returns<'dark' | 'light' | null>()),
    onTheme: event<'dark' | 'light'>()
  },
  connection: {
    status: call(z.tuple([]), returns<ConnectionStatusView>()),
    selfCheck: call(z.tuple([]), returns<ConnectionSelfCheck>()),
    /** 订阅状态变化，返回取消订阅函数 */
    onStatus: event<ConnectionStatusView>()
  },
  messages: {
    conversations: call(z.tuple([]), returns<Conversation[]>()),
    list: call(z.tuple([conversationKeySchema]), returns<StoredMessage[]>()),
    catchUp: call(z.tuple([]), returns<CatchUpResult>()),
    /** 对方发来的一张图片（data URI，对话页显示用）；文件不在了返回 null */
    media: call(z.tuple([mediaNameSchema]), returns<string | null>()),
    onChanged: event<void>()
  }
}
