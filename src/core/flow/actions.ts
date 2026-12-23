/**
 * 我在界面上的其他操作：写意向备注、标记骗子、忽略号码、发产品图、选素材发送、撤销自动推进、恢复自动 / 暂停 AI。
 * 意向备注只是一句话的记录（AI 写或我手改），不触发任何动作；阶段变化只来自 AI 的阶段建议或我的按钮。
 */
import { deleteCreators, getCreator, updateCreators, type Creator } from '../creators'
import { enqueue, enqueueOrSkip, getOutboxSettings, recordSkipped, templateTaskFor, type OutboxTask } from '../outbox'
import { getTemplate, type Template } from '../templates'
import { changed, mustGetCreator, renderFor, type FlowContext } from './context'
import { beforeExplain, FlowError, uniqueStamp } from './stages'
import { addIgnored, addLog, deleteFlowDataFor, getAlert, getLogWithUndo, markUndone, removeIgnored, resolveAlert, resolveAlertsFor } from './store'
import { cancelFlowTasks, changeStage, patchWithLog } from './transitions'
import { STAGE } from '../stages'

/** 写意向备注（一句话；AI 写或我手改）。只记录，不改阶段、不取消任务。 */
export function setIntentNote(ctx: FlowContext, id: number, note: string | null, source: '手动' | 'AI'): Creator {
  const text = note?.trim().slice(0, 1000) || null
  const c = mustGetCreator(ctx, id)
  if (text === c.intentNote && source === c.intentSource) return c
  const next = patchWithLog(
    ctx,
    c,
    { intentNote: text, intentSource: text ? source : null, intentUpdatedAt: ctx.clock.now() },
    { kind: 'intent', from: c.intentNote, to: text, reason: `意向备注来源：${source}`, auto: source === 'AI' }
  )
  changed(ctx)
  return next
}

/** 标记为骗子（只能由我手动操作）：不符合要求 + 黑名单（注明骗子）+ 取消全部待发任务。全应用只有这里会把号码加入黑名单。 */
export function markScammer(ctx: FlowContext, id: number, reason: string): Creator {
  const text = reason.trim()
  if (!text) throw new FlowError('请填写原因')
  const c = mustGetCreator(ctx, id)
  addLog(ctx.db, ctx.clock, { creatorId: c.id, kind: 'scammer', from: null, to: '骗子', reason: text, auto: false })
  return changeStage(ctx, c, STAGE.unqualified, {
    reason: `标记为骗子：${text}`,
    auto: false,
    cancel: 'all',
    patch: { scammer: true, blacklisted: true, blacklistReason: `骗子：${text}` }
  })
}

/** 撤销骗子标记：去掉骗子和黑名单（阶段保持不符合要求，需要的话手动改） */
export function unmarkScammer(ctx: FlowContext, id: number): Creator {
  const c = mustGetCreator(ctx, id)
  if (!c.scammer) return c
  return patchWithLog(ctx, c, { scammer: false, blacklisted: false, blacklistReason: null }, { kind: 'scammer', from: '骗子', to: null, reason: '撤销骗子标记', auto: false })
}

/** 忽略此号码（朋友、同事等）：取消待发任务、删除记录并加入忽略名单，以后不再建档 */
export function ignoreCreator(ctx: FlowContext, id: number, note: string | null): void {
  const c = mustGetCreator(ctx, id)
  ctx.db.transaction(() => {
    cancelFlowTasks(ctx, c.id, '忽略此号码', 'all')
    addIgnored(ctx.db, ctx.clock, c.phone, note?.trim() || c.name)
    deleteFlowDataFor(ctx.db, c.id)
    deleteCreators(ctx.db, [c.id])
  })()
  changed(ctx)
}

/** 删除达人（「达人」页的删除）：取消待发任务，连同流程记录和通知一起删 */
export function forgetCreators(ctx: FlowContext, ids: number[]): number {
  let n = 0
  ctx.db.transaction(() => {
    for (const id of ids) {
      cancelFlowTasks(ctx, id, '达人已删除', 'all')
      deleteFlowDataFor(ctx.db, id)
      n += deleteCreators(ctx.db, [id])
    }
  })()
  changed(ctx)
  return n
}

export function unignorePhone(ctx: FlowContext, phone: string): boolean {
  const ok = removeIgnored(ctx.db, phone)
  changed(ctx)
  return ok
}

function productTemplate(ctx: FlowContext, id: number, templateId: number): { c: Creator; t: Template } {
  const c = mustGetCreator(ctx, id)
  if (c.blacklisted) throw new FlowError('达人在黑名单里，不能发送')
  if (c.phonePending) throw new FlowError('号码待解析，换算出手机号后才能发送')
  const t = getTemplate(ctx.db, templateId)
  if (!t || t.purpose !== 'product_images' || !t.enabled) throw new FlowError('请选择一条启用的「产品图片」素材')
  return { c, t }
}

/** 我点「发产品图」：选一条「产品图片」素材（文字 + 图片），走发件箱。不限阶段，可以反复发（编号带时刻和序号）。 */
export function sendProductImages(ctx: FlowContext, id: number, templateId: number): { queued: boolean } {
  const { c, t } = productTemplate(ctx, id, templateId)
  const task = enqueue(ctx.db, ctx.clock, {
    key: `product:${c.id}:${t.id}:${uniqueStamp(ctx.clock.now())}`,
    creatorId: c.id,
    phone: c.phone,
    scheduledAt: ctx.clock.now(),
    body: renderFor(ctx, c, t),
    images: t.images,
    templateId: t.id,
    source: '产品图片',
    mode: getOutboxSettings(ctx.db).defaultMode
  })
  changed(ctx)
  return { queued: task !== null }
}

/**
 * AI 回复带的产品图片（编号由 ai 给，带这次 AI 调用的编号）。「人工确认」只管我直接点的发送，这里都不用再确认：
 * - approved（我点了「发送」的草稿）：我看过图片，不限阶段，可以重复发；
 * - 自动档：只在产品讲解之前；同一条素材已经发给过 TA 就跳过，留一条「被跳过」的记录。
 */
export function sendAiImages(ctx: FlowContext, id: number, templateId: number, o: { key: string; approved: boolean; meta: Record<string, unknown> }): { task: OutboxTask; skipped: boolean } {
  const { c, t } = productTemplate(ctx, id, templateId)
  if (!o.approved && !beforeExplain(c.stage)) throw new FlowError(`「${c.stage}」AI 不能发产品图（只在产品讲解之前）`)
  const input = {
    key: o.key,
    creatorId: c.id,
    phone: c.phone,
    scheduledAt: ctx.clock.now(),
    body: renderFor(ctx, c, t),
    images: t.images,
    templateId: t.id,
    source: o.approved ? '产品图片' : 'AI',
    meta: o.meta
  }
  const before = o.approved ? null : templateTaskFor(ctx.db, c, t.id)
  const res = before ? { task: recordSkipped(ctx.db, ctx.clock, input, before, '：这条素材已经发给过 TA'), skipped: true } : enqueueOrSkip(ctx.db, ctx.clock, input)
  changed(ctx)
  return res
}

/** 对话页「选素材发送」：我手动选一条素材（开场白、产品图片或范例），走发件箱。阶段不变。 */
export function sendTemplate(ctx: FlowContext, id: number, templateId: number): { queued: boolean } {
  const c = mustGetCreator(ctx, id)
  if (c.blacklisted) throw new FlowError('达人在黑名单里，不能发送')
  if (c.phonePending) throw new FlowError('号码待解析，换算出手机号后才能发送')
  const t = getTemplate(ctx.db, templateId)
  if (!t || !t.enabled) throw new FlowError('请选择一条启用的素材')
  const task = enqueue(ctx.db, ctx.clock, {
    key: `manual:${c.id}:${t.id}:${uniqueStamp(ctx.clock.now())}`,
    creatorId: c.id,
    phone: c.phone,
    scheduledAt: ctx.clock.now(),
    body: renderFor(ctx, c, t),
    images: t.images,
    templateId: t.id,
    source: '手动选素材',
    mode: getOutboxSettings(ctx.db).defaultMode
  })
  changed(ctx)
  return { queued: task !== null }
}

export function dismissAlert(ctx: FlowContext, alertId: number): boolean {
  const ok = resolveAlert(ctx.db, ctx.clock, alertId)
  changed(ctx)
  return ok
}

/** 一键撤销一条自动推进：恢复原来的字段，取消因此生成的待发任务 */
export function undoLog(ctx: FlowContext, logId: number): Creator {
  const found = getLogWithUndo(ctx.db, logId)
  if (!found || !found.undo || !found.entry.undoable) throw new FlowError('这条记录不能撤销')
  const { entry, undo } = found
  const c = mustGetCreator(ctx, entry.creatorId)
  if (entry.kind === 'stage' && c.stage !== entry.to) throw new FlowError(`阶段已经从「${entry.to}」变过了，不能撤销`)
  ctx.db.transaction(() => {
    updateCreators(ctx.db, ctx.clock, [c.id], undo)
    markUndone(ctx.db, ctx.clock, entry.id)
    addLog(ctx.db, ctx.clock, { creatorId: c.id, kind: 'undo', from: entry.to, to: entry.from, reason: `撤销：${entry.reason}`, auto: false })
    cancelFlowTasks(ctx, c.id, '撤销自动推进')
    resolveAlertsFor(ctx.db, ctx.clock, c.id, ['review', 'draft', 'check_form', 'video_published'])
  })()
  changed(ctx)
  return getCreator(ctx.db, c.id)!
}

/** 恢复自动：结束人工参与、取消暂停 AI，回到全局档位 */
export function endTakeover(ctx: FlowContext, id: number): Creator {
  const c = mustGetCreator(ctx, id)
  const now = ctx.clock.now()
  const engaged = c.takeoverUntil !== null && c.takeoverUntil > now
  if (!engaged && !c.aiPaused) return c
  const from = [c.aiPaused && '暂停 AI', engaged && '人工参与'].filter(Boolean).join('、')
  return patchWithLog(ctx, c, { ...(engaged ? { takeoverUntil: now } : {}), aiPaused: false }, { kind: 'takeover', from, to: '自动', reason: '我点了「恢复自动」', auto: false })
}

/** 暂停 AI（只能我点）：这位达人完全不调用 AI，直到我点恢复；消息照常收、照常进「达人有新回复」 */
export function pauseAi(ctx: FlowContext, id: number): Creator {
  const c = mustGetCreator(ctx, id)
  if (c.aiPaused) return c
  return patchWithLog(ctx, c, { aiPaused: true }, { kind: 'takeover', from: null, to: '暂停 AI', reason: '我暂停了这位达人的 AI', auto: false })
}
