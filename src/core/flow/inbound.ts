/**
 * 对方发来的消息：只处理有明确信号的情况（亚马逊主页、TK 账号、TikTok 视频链接、视频消息），自动推进都可撤销。
 * 不用关键词判断回复的意思：收货、拒绝都由我在详情页点按钮。任何回复都会取消还没发的跟进。
 * 陌生号码主动发来消息 → 自动建档（来源：主动联系，阶段：资料收集中）。只显示为 LID、还换算不出手机号的，先用 LID 建档并标「号码待解析」，
 * 换算出手机号后合并（见 resolve.ts）。
 * 我在手机 / WhatsApp 页面上手动发的消息 → 人工接管。
 */
import { getCreatorByPhone, insertCreator, insertPendingCreator, type Creator } from '../creators'
import { getMessageByWaId } from '../messages'
import { alert, changed, who, type FlowContext } from './context'
import { getFlowSettings } from './settings'
import { findAmazonProfile, findTkAccount, findTkVideo, isVideoMessage } from './signals'
import { addLog, isIgnored, listOpenAlerts } from './store'
import { isEndStage, isTkVideo, stamp, TAKEOVER_FOREVER } from './stages'
import { cancelFlowTasks, changeStage, entrySend, patchWithLog } from './transitions'

export interface IncomingMessage {
  id: string
  chatId: string
  /** 只拿到 LID 时为 null */
  phone: string | null
  direction: 'in' | 'out'
  at: number
  type: string
  text: string
}

/** WhatsApp 官方等服务号、太短的号码不建档 */
const SERVICE_NUMBERS = new Set(['0'])

/** 这条消息对应的达人记录的号码：手机号，或「号码待解析」时的 LID 对话标识 */
export const creatorKey = (msg: { phone: string | null; chatId: string }): string | null =>
  msg.phone ?? (/^[^@]+@lid$/.test(msg.chatId) ? msg.chatId : null)

export function shouldAutoCreate(ctx: FlowContext, msg: IncomingMessage): boolean {
  const s = getFlowSettings(ctx.db)
  if (!s.autoCreateInbound) return false
  if (!/^[^@]+@(c\.us|lid)$/.test(msg.chatId)) return false // 群聊、广播、频道、状态
  const key = creatorKey(msg)
  if (key === null) return false
  if (msg.phone !== null && (SERVICE_NUMBERS.has(msg.phone) || msg.phone.length < 7 || s.ownPhones.includes(msg.phone))) return false
  return !isIgnored(ctx.db, key)
}

function autoCreate(ctx: FlowContext, msg: IncomingMessage): Creator | null {
  if (!shouldAutoCreate(ctx, msg)) return null
  const fields = { stage: '资料收集中', source: '主动联系' }
  const c = msg.phone !== null ? insertCreator(ctx.db, ctx.clock, { phone: msg.phone, ...fields }) : insertPendingCreator(ctx.db, ctx.clock, msg.chatId, fields)
  if (!c) return null
  const reason = c.phonePending ? '陌生号码（只有 LID，号码待解析）主动发来消息，自动建档' : '陌生号码主动发来消息，自动建档'
  addLog(ctx.db, ctx.clock, { creatorId: c.id, kind: 'stage', from: null, to: '资料收集中', reason, auto: true })
  alert(ctx, { key: `inbound:${c.id}`, creatorId: c.id, kind: 'new_inbound', title: '新达人主动联系', body: `${who(c)} 主动发来消息，已自动建档（资料收集中）。` })
  entrySend(ctx, c)
  changed(ctx)
  return c
}

/** 资料清单：亚马逊主页、TK 账号 */
function collectChecklist(ctx: FlowContext, c: Creator, text: string): Creator {
  const amazon = findAmazonProfile(text)
  const tk = findTkAccount(text)
  const patch: { amazonUrl?: string; tkAccount?: string } = {}
  if (amazon && amazon !== c.amazonUrl) patch.amazonUrl = amazon
  if (tk && tk.toLowerCase() !== (c.tkAccount ?? '').toLowerCase()) patch.tkAccount = tk
  if (Object.keys(patch).length === 0) return c
  const items = [patch.amazonUrl ? '亚马逊主页' : null, patch.tkAccount ? `TK 账号 ${patch.tkAccount}` : null].filter(Boolean).join('、')
  return patchWithLog(ctx, c, patch, { kind: 'checklist', from: null, to: items, reason: `从对方消息里识别出${items}`, auto: true })
}

/**
 * 对方发来的一条新消息（实时或补抓）。capturedBy = catchup 的旧消息（早于进入当前阶段）不处理，避免重复推进。
 */
export function handleIncoming(ctx: FlowContext, msg: IncomingMessage, capturedBy: 'live' | 'catchup' | 'send'): void {
  if (msg.direction !== 'in') return
  const key = creatorKey(msg)
  if (key === null) return
  let c = getCreatorByPhone(ctx.db, key)
  if (!c) {
    if (capturedBy !== 'live') return
    c = autoCreate(ctx, msg)
    if (!c) return
  } else if (capturedBy !== 'live' && msg.at <= (c.stageUpdatedAt ?? 0)) return

  // 达人回复了：取消还没发的跟进和提醒任务（之后由引擎重新计算）
  if (cancelFlowTasks(ctx, c.id, '达人回复了') > 0) changed(ctx)
  // 骗子（黑名单）、历史数据、结束状态（含明确拒绝）：消息照常入库、进「达人有新回复」，但不再自动推进
  if (c.blacklisted || c.fromHistory || isEndStage(c.stage)) return

  c = collectChecklist(ctx, c, msg.text)
  switch (c.stage) {
    case '已建联':
      changeStage(ctx, c, '已回复', { reason: '达人回复了', auto: true })
      return
    case '资料收集中':
      if (c.amazonUrl && c.tkAccount) {
        const next = changeStage(ctx, c, '待定政策', { reason: '亚马逊主页和 TK 账号都齐了', auto: true })
        reviewAlert(ctx, next, '资料已齐，请填写合作政策')
      }
      return
    case '待验证视频':
      if (isVideoMessage(msg.type)) {
        const next = changeStage(ctx, c, '待审核视频', { reason: '收到对方发来的视频', auto: true, patch: { videoReceivedAt: msg.at, videoReview: null, videoReviewNote: null } })
        reviewAlert(ctx, next, '收到验证视频，请审核')
      }
      return
    case '待填表':
      if (!listOpenAlerts(ctx.db, c.id).some((a) => a.kind === 'check_form')) {
        alert(ctx, { key: `checkform:${c.id}:${stamp(msg.at)}`, creatorId: c.id, kind: 'check_form', title: `${who(c)} 回复了，请核对填表`, body: '核对后在达人详情页点「已填表」。' })
      }
      return
    case '已收货': {
      const url = isTkVideo(c.coopType) ? findTkVideo(msg.text) : null
      if (url) {
        const next = changeStage(ctx, c, '视频已发布', { reason: '对方发来 TikTok 视频链接', auto: true, patch: { videoUrl: url } })
        alert(ctx, {
          key: `video:${c.id}:${stamp(msg.at)}`,
          creatorId: c.id,
          kind: 'video_published',
          title: `${who(next)} 发布了视频，请审核`,
          body: '检查是否 @品牌账号、带品牌标签和广告披露；通过后在详情页点「已完成」。'
        })
      }
      return
    }
  }
}

export function reviewAlert(ctx: FlowContext, c: Creator, title: string): void {
  alert(ctx, { key: `review:${c.id}:${c.stage}:${stamp(c.stageUpdatedAt ?? ctx.clock.now())}`, creatorId: c.id, kind: 'review', title: `${who(c)}：${title}`, body: `「${c.stage}」等你审核。` })
}

/** 手动发的消息超过这么久才拿到（补抓到的旧消息）不算人工接管 */
const TAKEOVER_RECENT_MS = 10 * 60_000

/**
 * 一条自己发出的消息入库一会儿之后调用：如果它仍是「手动」（不是发件箱发的），这位达人进入人工接管。
 * 返回是否开始了接管。
 */
export function checkTakeover(ctx: FlowContext, waId: string): boolean {
  const m = getMessageByWaId(ctx.db, waId)
  if (!m || m.direction !== 'out' || m.source !== 'manual') return false
  const now = ctx.clock.now()
  if (m.sentAt < now - TAKEOVER_RECENT_MS) return false
  const key = creatorKey(m)
  const c = key === null ? null : getCreatorByPhone(ctx.db, key)
  if (!c) return false
  const s = getFlowSettings(ctx.db)
  const until = s.takeoverForever ? TAKEOVER_FOREVER : now + Math.round(s.takeoverHours * 3_600_000)
  const active = c.takeoverUntil !== null && c.takeoverUntil > now
  cancelFlowTasks(ctx, c.id, '人工接管')
  if (active && (c.takeoverUntil ?? 0) >= until) return true
  patchWithLog(ctx, c, { takeoverUntil: until }, {
    kind: 'takeover',
    from: null,
    to: s.takeoverForever ? '永久' : `${s.takeoverHours} 小时`,
    reason: active ? '我又手动发了消息，接管时间顺延' : '我手动发了消息，进入人工接管',
    auto: true,
    undoable: false
  })
  return true
}
