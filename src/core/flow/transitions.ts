/**
 * 阶段变化：每次都写变化记录；取消还没发的跟进和提醒任务；进入等待达人动作的阶段时按设置发对应话术（默认弹草稿）。
 */
import { getCreator, updateCreators, type Creator, type CreatorPatch } from '../creators'
import { cancelPendingFor, enqueue } from '../outbox'
import { PURPOSE_LABELS } from '../templates'
import { alert, availableTemplate, changed, renderFor, who, type FlowContext } from './context'
import { getFlowSettings } from './settings'
import { FLOW_TASK_PREFIXES, stamp, waitingPurpose } from './stages'
import { addLog, resolveAlertsFor } from './store'

export interface StageChangeOptions {
  reason: string
  auto: boolean
  /** 一起修改的字段（如订单号、黑名单） */
  patch?: CreatorPatch
  /** 能否一键撤销；默认自动推进都能撤销 */
  undoable?: boolean
  /** 取消哪些待发任务：flow = 跟进和提醒（默认），all = 全部 */
  cancel?: 'flow' | 'all'
  /** 进入等待阶段时不发话术（撤销时用） */
  skipEntry?: boolean
}

/** 撤销时要恢复的字段原值 */
export function undoPatchFor(c: Creator, patch: CreatorPatch): CreatorPatch {
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(patch) as (keyof CreatorPatch)[]) out[k] = c[k as keyof Creator] ?? null
  return out as CreatorPatch
}

export function cancelFlowTasks(ctx: FlowContext, creatorId: number, reason: string, scope: 'flow' | 'all' = 'flow'): number {
  return cancelPendingFor(ctx.db, ctx.clock, creatorId, reason, scope === 'all' ? [] : FLOW_TASK_PREFIXES)
}

export function changeStage(ctx: FlowContext, c: Creator, to: string, opts: StageChangeOptions): Creator {
  const patch: CreatorPatch = { ...(opts.patch ?? {}), stage: to }
  const undoable = opts.undoable ?? opts.auto
  ctx.db.transaction(() => {
    updateCreators(ctx.db, ctx.clock, [c.id], patch)
    addLog(ctx.db, ctx.clock, {
      creatorId: c.id,
      kind: 'stage',
      from: c.stage,
      to,
      reason: opts.reason,
      auto: opts.auto,
      undo: undoable ? undoPatchFor(c, patch) : null
    })
    cancelFlowTasks(ctx, c.id, `阶段变为「${to}」`, opts.cancel ?? 'flow')
    resolveAlertsFor(ctx.db, ctx.clock, c.id, ['draft', 'check_form'])
  })()
  const updated = getCreator(ctx.db, c.id)!
  if (!opts.skipEntry && c.stage !== to) entrySend(ctx, updated)
  changed(ctx)
  return updated
}

/** 只改字段（不改阶段）并记一条记录，例如自动写入资料清单 */
export function patchWithLog(
  ctx: FlowContext,
  c: Creator,
  patch: CreatorPatch,
  log: { kind: 'checklist' | 'intent' | 'takeover' | 'scammer' | 'enroll'; from: string | null; to: string | null; reason: string; auto: boolean; undoable?: boolean }
): Creator {
  ctx.db.transaction(() => {
    updateCreators(ctx.db, ctx.clock, [c.id], patch)
    addLog(ctx.db, ctx.clock, { creatorId: c.id, ...log, undo: (log.undoable ?? log.auto) ? undoPatchFor(c, patch) : null })
  })()
  changed(ctx)
  return getCreator(ctx.db, c.id)!
}

/**
 * 进入「资料收集中 / 待验证视频 / 待填表」时发对应用途的话术：
 * 默认弹出已填好的草稿由我确认，设置里可改为直接进发件箱或不发。没有可用话术时通知我。
 */
export function entrySend(ctx: FlowContext, c: Creator): void {
  const purpose = waitingPurpose(c.stage)
  if (!purpose || c.blacklisted || c.fromHistory) return
  const mode = getFlowSettings(ctx.db).entrySend
  if (mode === 'off') return
  // 号码待解析：先不发，换算出手机号、合并后再补（见 resolve.ts）
  if (c.phonePending) return
  const key = `enter:${c.id}:${c.stage}:${stamp(c.stageUpdatedAt ?? ctx.clock.now())}`
  const t = availableTemplate(ctx, c, purpose, undefined, ctx.random)
  if (!t) {
    alert(ctx, {
      key: `notpl:${key}`,
      creatorId: c.id,
      kind: 'no_template',
      title: `没有可用的「${PURPOSE_LABELS[purpose]}」话术`,
      body: `${who(c)} 进入「${c.stage}」，但没有可用的话术（可能都发给过 TA 了），没有发送。`
    })
    return
  }
  const body = renderFor(ctx, c, t)
  const label = PURPOSE_LABELS[purpose]
  if (mode === 'outbox') {
    enqueue(ctx.db, ctx.clock, { key, creatorId: c.id, phone: c.phone, scheduledAt: ctx.clock.now(), body, images: t.images, templateId: t.id, source: label, mode: 'auto' })
    return
  }
  alert(ctx, {
    key,
    creatorId: c.id,
    kind: 'draft',
    title: `待确认：给 ${who(c)} 发「${label}」`,
    body: `${who(c)} 进入「${c.stage}」，已按话术库填好草稿，确认后进发件箱。`,
    draft: { taskKey: key, templateId: t.id, body, images: t.images, label }
  })
}
