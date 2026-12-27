/**
 * 合作清单五项：亚马逊主页、TK 账号、合作政策、验证视频、报名填表。顺序不限，不要求每项都完成，最后由我决定。
 * 0.7.0：清单项在任何阶段都能操作；「未收到」可以直接通过；在「沟通中」通过一项时自动进入「合作准备中」；
 * 亚马逊主页 / TK 账号的字段被填上（我手填或 AI 建议被应用）而对应那一项还是「未收到」时，那一项自动变成「待审核」。
 * - 「到了」：M3.1 由我点「已收到」→ 待审核 / 待核对（可撤销）；M4 起由 AI 判断后反馈、软件执行同一个函数。
 * - 通过、打回（填原因，回到未收到 / 未填）、跳过（填原因）只能由我点；每次都写变化记录，都能撤销。
 * - 合作政策：我填一段文字，任何时候都能填或改；填了 = 已定。
 * - 进入产品讲解只能由我点；还有没处理完的项时要我确认一次。五项都处理完只通知我「可以进入产品讲解」。
 */
import type { Creator, CreatorPatch } from '../creators'
import { alert, changed, mustGetCreator, who, type FlowContext } from './context'
import { FlowError, PREP_STAGE, stamp } from './stages'
import { resolveAlertsFor } from './store'
import { notifyStage } from './notice'
import { changeStage, patchWithLog } from './transitions'
import { STAGE } from '../stages'
import { CHECK_ITEMS, ITEM_LABELS, RECEIVED_ITEMS, type CheckItem, type ItemState, type ReceivedItem } from './model'

export { CHECK_ITEMS, ITEM_LABELS, RECEIVED_ITEMS, type CheckItem, type ItemState, type ReceivedItem }

const EMPTY: Record<ReceivedItem, string> = { amazon: '未收到', tk: '未收到', video: '未收到', form: '未填' }
const ARRIVED: Record<ReceivedItem, string> = { amazon: '待审核', tk: '待审核', video: '待审核', form: '待核对' }

const fields = (item: ReceivedItem) =>
  (({
    amazon: { status: 'amazonStatus', note: 'amazonNote', at: 'amazonAt' },
    tk: { status: 'tkStatus', note: 'tkNote', at: 'tkAt' },
    video: { status: 'videoStatus', note: 'videoNote', at: 'videoAt' },
    form: { status: 'formStatus', note: 'formNote', at: 'formAt' }
  }) as const)[item]

export function itemState(c: Creator, item: CheckItem): ItemState {
  if (item === 'policy') return { item, label: ITEM_LABELS.policy, status: c.policy?.trim() ? '已定' : '未定', note: c.policy, at: c.policyAt }
  const f = fields(item)
  return { item, label: ITEM_LABELS[item], status: c[f.status], note: c[f.note], at: c[f.at] }
}

export const checklistOf = (c: Creator): ItemState[] => CHECK_ITEMS.map((i) => itemState(c, i))

/** 已处理完：通过 / 跳过（合作政策：已定） */
export const isDone = (s: ItemState): boolean => ['通过', '跳过', '已定'].includes(s.status)
/** 等我审核：待审核 / 待核对 */
export const isAwaitingReview = (s: ItemState): boolean => s.status === '待审核' || s.status === '待核对'

/** 还没处理完的项（进入产品讲解时要我确认），如「验证视频（待审核）」 */
export const unfinishedItems = (c: Creator): string[] => checklistOf(c).filter((s) => !isDone(s)).map((s) => `${s.label}（${s.status}）`)

/** 达人还没提供的项（未收到 / 未填）：停留提醒只在有缺项时给达人发，并记下缺哪几项 */
export const missingFromCreator = (c: Creator): ReceivedItem[] => RECEIVED_ITEMS.filter((i) => itemState(c, i).status === EMPTY[i])

const clean = (s: string | null | undefined): string => (s ?? '').trim()

function setItem(ctx: FlowContext, c: Creator, item: ReceivedItem, status: string, note: string | null, reason: string): Creator {
  const f = fields(item)
  const before = itemState(c, item).status
  const patch = { [f.status]: status, [f.note]: note, [f.at]: ctx.clock.now() } as CreatorPatch
  const updated = patchWithLog(ctx, c, patch, { kind: 'checklist', from: `${ITEM_LABELS[item]}：${before}`, to: `${ITEM_LABELS[item]}：${status}`, reason, auto: false, undoable: true })
  afterChange(ctx, updated)
  return updated
}

/** 清单变化之后：关掉这一项的超时提醒；五项都处理完时通知我（只通知，不推进） */
function afterChange(ctx: FlowContext, c: Creator): void {
  resolveAlertsFor(ctx.db, ctx.clock, c.id, ['review'])
  if (c.stage === PREP_STAGE && checklistOf(c).every(isDone)) {
    alert(ctx, {
      key: `ready:${c.id}:${stamp(c.stageUpdatedAt ?? 0)}`,
      creatorId: c.id,
      kind: 'ready',
      title: `${who(c)}：清单都处理完了，可以进入产品讲解`,
      body: '软件不会自动进入产品讲解，请在详情页点「进入产品讲解」。'
    })
  }
  changed(ctx)
}

/** 「到了」：未收到 / 未填 → 待审核 / 待核对（可撤销）。M4 的 AI 判断到了之后也调这个。 */
export function markArrived(ctx: FlowContext, id: number, item: ReceivedItem, source: '手动' | 'AI' = '手动'): Creator {
  const c = mustGetCreator(ctx, id)
  const s = itemState(c, item)
  if (s.status !== EMPTY[item]) throw new FlowError(`${ITEM_LABELS[item]}现在是「${s.status}」，不能标记为已收到`)
  return setItem(ctx, c, item, ARRIVED[item], s.note, source === 'AI' ? `AI 判断${ITEM_LABELS[item]}到了` : `我标记了「${ITEM_LABELS[item]}已收到」`)
}

/** 通过（只能由我点）：待审核 / 待核对，或者还没标「已收到」的（我在对话里直接看到了）都能通过；在沟通中通过时进入合作准备中 */
export function approveItem(ctx: FlowContext, id: number, item: ReceivedItem): Creator {
  const c = mustGetCreator(ctx, id)
  const s = itemState(c, item)
  if (s.status === '通过') return c
  let updated = setItem(ctx, c, item, '通过', null, s.status === EMPTY[item] ? `我直接通过了${ITEM_LABELS[item]}（没有先标已收到）` : `我通过了${ITEM_LABELS[item]}`)
  if (updated.stage === STAGE.talking) {
    updated = changeStage(ctx, updated, PREP_STAGE, { reason: `在沟通中通过了「${ITEM_LABELS[item]}」，进入合作准备中`, auto: true, undoable: true })
  }
  notifyStage(ctx, updated, `我通过了「${ITEM_LABELS[item]}」`, nextItemsHint(updated))
  return updated
}

/**
 * 亚马逊主页 / TK 账号的字段被填上之后调用（我手填、AI 建议被应用）：对应那一项还是「未收到」就变成「待审核」。
 * 返回更新后的达人；没有变化返回 null。
 */
export function fieldFilled(ctx: FlowContext, id: number, item: 'amazon' | 'tk', source: '手动' | 'AI'): Creator | null {
  const c = mustGetCreator(ctx, id)
  const s = itemState(c, item)
  if (s.status !== EMPTY[item] || !(item === 'amazon' ? c.amazonUrl : c.tkAccount)?.trim()) return null
  return setItem(ctx, c, item, ARRIVED[item], s.note, `${source === 'AI' ? 'AI' : '我'}填了${s.label}，等我审核`)
}

/** 阶段通知的补充说明（内部参考，不是要转告对方的内容）：清单还差哪几项 */
function nextItemsHint(c: Creator): string {
  const left = missingFromCreator(c).map((i) => ITEM_LABELS[i])
  return left.length > 0 ? `内部参考：清单还缺${left.join('、')}` : '内部参考：清单需要达人提供的都已收到'
}

/** 打回（只能由我点，填原因）：回到未收到 / 未填 */
export function rejectItem(ctx: FlowContext, id: number, item: ReceivedItem, reason: string): Creator {
  const c = mustGetCreator(ctx, id)
  const text = clean(reason)
  if (!text) throw new FlowError('打回需要填写原因')
  const s = itemState(c, item)
  if (s.status === EMPTY[item]) throw new FlowError(`${ITEM_LABELS[item]}还是「${s.status}」，没有可打回的内容`)
  const updated = setItem(ctx, c, item, EMPTY[item], `打回：${text}`, `我打回了${ITEM_LABELS[item]}：${text}`)
  notifyStage(ctx, updated, `我打回了「${ITEM_LABELS[item]}」，需要达人重新提供`, `打回原因：${text}`)
  return updated
}

/** 跳过（只能由我点，填原因） */
export function skipItem(ctx: FlowContext, id: number, item: ReceivedItem, reason: string): Creator {
  const c = mustGetCreator(ctx, id)
  const text = clean(reason)
  if (!text) throw new FlowError('跳过需要填写原因')
  if (itemState(c, item).status === '跳过') return c
  return setItem(ctx, c, item, '跳过', `跳过：${text}`, `我跳过了${ITEM_LABELS[item]}：${text}`)
}

/** 合作政策：任何时候都能填或改；清空 = 未定 */
export function setPolicy(ctx: FlowContext, id: number, policy: string): Creator {
  const c = mustGetCreator(ctx, id)
  const text = clean(policy) || null
  if (text === (c.policy?.trim() || null)) return c
  const updated = patchWithLog(ctx, c, { policy: text, policyAt: ctx.clock.now() }, {
    kind: 'checklist',
    from: `合作政策：${c.policy?.trim() ? '已定' : '未定'}`,
    to: `合作政策：${text ? '已定' : '未定'}`,
    reason: text ? `合作政策：${text.slice(0, 200)}` : '清空了合作政策',
    auto: false,
    undoable: true
  })
  afterChange(ctx, updated)
  return updated
}

/**
 * 进入产品讲解（只能由我点）。还有没处理完的项时，confirmed 必须为 true（界面先弹窗列出来让我确认一次）。
 * 软件永远不会自己调用这个函数。
 */
export function enterExplain(ctx: FlowContext, id: number, confirmed: boolean): Creator {
  const c = mustGetCreator(ctx, id)
  if (!([STAGE.talking, PREP_STAGE] as readonly string[]).includes(c.stage)) throw new FlowError(`当前阶段是「${c.stage}」，不能进入产品讲解`)
  const left = unfinishedItems(c)
  if (left.length > 0 && !confirmed) throw new FlowError(`清单还有没处理完的项：${left.join('、')}。确认后再进入产品讲解。`)
  resolveAlertsFor(ctx.db, ctx.clock, c.id, ['review', 'ready'])
  return changeStage(ctx, c, STAGE.explain, {
    reason: left.length > 0 ? `我确认进入产品讲解（未处理完：${left.join('、')}）` : '我点了「进入产品讲解」',
    auto: false,
    undoable: true
  })
}
