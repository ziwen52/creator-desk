/**
 * 阶段变化：每次都写变化记录；取消还没发的跟进和提醒任务。进入阶段时不自动发话术（对话页可以手动选话术发送）。
 */
import { getCreator, updateCreators, type Creator, type CreatorPatch } from '../creators'
import { cancelPendingFor } from '../outbox'
import { changed, type FlowContext } from './context'
import { FLOW_TASK_PREFIXES } from './stages'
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
    resolveAlertsFor(ctx.db, ctx.clock, c.id, ['review', 'ready'])
  })()
  const updated = getCreator(ctx.db, c.id)!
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
