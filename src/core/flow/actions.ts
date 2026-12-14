/**
 * 我在界面上的其他操作：设置意向、标记骗子、忽略号码、发产品图、确认草稿、撤销自动推进、结束接管。
 * 意向这一版由我手动填；M4 的 AI 调用同一个 setIntent（source = 'AI'）。
 */
import { deleteCreators, getCreator, updateCreators, type Creator } from '../creators'
import { enqueue, getOutboxSettings, templatesSentTo } from '../outbox'
import { getTemplate } from '../templates'
import { alert, changed, mustGetCreator, renderFor, who, type FlowContext } from './context'
import { isIntent, type Intent } from './intents'
import { getFlowSettings } from './settings'
import { addLocalDays, beforeExplain, FlowError, isEndStage, stamp } from './stages'
import { addIgnored, addLog, deleteFlowDataFor, getAlert, getLogWithUndo, markUndone, removeIgnored, resolveAlert, resolveAlertsFor } from './store'
import { cancelFlowTasks, changeStage, patchWithLog } from './transitions'

export interface IntentInput {
  intent: string
  products?: string | null
  /** 再联系日期 YYYY-MM-DD；暂不感兴趣时不填则默认 N 天后 */
  recontactOn?: string | null
  reason?: string | null
  source: '手动' | 'AI'
}

/**
 * 设置意向并执行对应动作：有兴趣 → 已回复的改为有意向；犹豫 / 无法判断 → 只记录；想要其他产品 → 记录产品并通知我；
 * 暂不感兴趣 → 阶段改为暂不感兴趣，填再联系日期，取消待发任务；明确拒绝 → 明确拒绝，取消全部待发任务（不进黑名单）。
 */
export function setIntent(ctx: FlowContext, id: number, input: IntentInput): Creator {
  if (!isIntent(input.intent)) throw new FlowError(`没有这个意向：${input.intent}`)
  const intent: Intent = input.intent
  if (input.recontactOn && !/^\d{4}-\d{2}-\d{2}$/.test(input.recontactOn)) throw new FlowError('再联系日期格式应为 YYYY-MM-DD')
  let c = mustGetCreator(ctx, id)
  const now = ctx.clock.now()
  const recontactOn = intent === '暂不感兴趣' ? input.recontactOn || addLocalDays(now, getFlowSettings(ctx.db).recontactDays) : (input.recontactOn ?? c.recontactOn)
  c = patchWithLog(
    ctx,
    c,
    {
      intent,
      intentProducts: input.products?.trim() || (intent === '想要其他产品' ? c.intentProducts : null),
      recontactOn,
      intentSource: input.source,
      intentReason: input.reason?.trim() || null,
      intentUpdatedAt: now
    },
    { kind: 'intent', from: c.intent, to: intent, reason: input.reason?.trim() || `意向来源：${input.source}`, auto: input.source === 'AI' }
  )
  cancelFlowTasks(ctx, c.id, `意向变为「${intent}」`)
  const auto = input.source === 'AI'
  switch (intent) {
    case '有兴趣':
      if (c.stage === '已回复') c = changeStage(ctx, c, '有意向', { reason: '意向：有兴趣', auto })
      break
    case '想要其他产品':
      alert(ctx, {
        key: `otherproduct:${c.id}:${now.toString(36)}`,
        creatorId: c.id,
        kind: 'other_product',
        title: `${who(c)} 想要其他产品`,
        body: c.intentProducts ? `感兴趣的产品：${c.intentProducts}` : '没有填写具体产品。'
      })
      break
    case '暂不感兴趣':
      if (!isEndStage(c.stage)) c = changeStage(ctx, c, '暂不感兴趣', { reason: `意向：暂不感兴趣，${recontactOn ?? ''} 再联系`, auto, cancel: 'all' })
      break
    case '明确拒绝':
      if (c.stage !== '明确拒绝') c = changeStage(ctx, c, '明确拒绝', { reason: '意向：明确拒绝', auto, cancel: 'all' })
      break
  }
  changed(ctx)
  return c
}

/** 标记为骗子（只能由我手动操作）：不符合要求 + 黑名单（注明骗子）+ 取消全部待发任务。全应用只有这里会把号码加入黑名单。 */
export function markScammer(ctx: FlowContext, id: number, reason: string): Creator {
  const text = reason.trim()
  if (!text) throw new FlowError('请填写原因')
  const c = mustGetCreator(ctx, id)
  addLog(ctx.db, ctx.clock, { creatorId: c.id, kind: 'scammer', from: null, to: '骗子', reason: text, auto: false })
  return changeStage(ctx, c, '不符合要求', {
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

/**
 * 发产品图：从「产品图片」素材里选一条（文字 + 图片），走发件箱。同一条素材不重复发给同一位达人。
 * source = 'AI'：AI 判断要发图（编号不是「我明确点了发送」，人工接管、历史数据照常拦住）。
 */
export function sendProductImages(ctx: FlowContext, id: number, templateId: number, source: '手动' | 'AI' = '手动'): { queued: boolean } {
  const c = mustGetCreator(ctx, id)
  if (c.blacklisted) throw new FlowError('达人在黑名单里，不能发送')
  if (!beforeExplain(c.stage)) throw new FlowError(`「${c.stage}」不能发产品图（只在产品讲解之前）`)
  const t = getTemplate(ctx.db, templateId)
  if (!t || t.purpose !== 'product_images' || !t.enabled) throw new FlowError('请选择一条启用的「产品图片」素材')
  if (templatesSentTo(ctx.db, c.id).has(t.id)) throw new FlowError('这条产品图片素材已经发给过这位达人')
  const task = enqueue(ctx.db, ctx.clock, {
    key: `${source === 'AI' ? 'aiimg' : 'product'}:${c.id}:${t.id}`,
    creatorId: c.id,
    phone: c.phone,
    scheduledAt: ctx.clock.now(),
    body: renderFor(ctx, c, t),
    images: t.images,
    templateId: t.id,
    source: source === 'AI' ? 'AI' : '产品图片',
    mode: getOutboxSettings(ctx.db).defaultMode
  })
  changed(ctx)
  return { queued: task !== null }
}

/** 对话页「选话术发送」：我手动选一条话术（开场白除外），走发件箱。阶段不变。 */
export function sendTemplate(ctx: FlowContext, id: number, templateId: number): { queued: boolean } {
  const c = mustGetCreator(ctx, id)
  if (c.blacklisted) throw new FlowError('达人在黑名单里，不能发送')
  if (c.phonePending) throw new FlowError('号码待解析，换算出手机号后才能发送')
  const t = getTemplate(ctx.db, templateId)
  if (!t || !t.enabled || t.purpose === 'opener') throw new FlowError('请选择一条启用的话术（开场白在「达人」页发送）')
  const task = enqueue(ctx.db, ctx.clock, {
    key: `manual:${c.id}:${t.id}:${stamp(ctx.clock.now())}`,
    creatorId: c.id,
    phone: c.phone,
    scheduledAt: ctx.clock.now(),
    body: renderFor(ctx, c, t),
    images: t.images,
    templateId: t.id,
    source: '手动选话术',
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

/** 结束人工接管 */
export function endTakeover(ctx: FlowContext, id: number): Creator {
  const c = mustGetCreator(ctx, id)
  if (c.takeoverUntil === null || c.takeoverUntil <= ctx.clock.now()) return c
  return patchWithLog(ctx, c, { takeoverUntil: ctx.clock.now() }, { kind: 'takeover', from: '接管中', to: '结束', reason: '我结束了人工接管', auto: false })
}

