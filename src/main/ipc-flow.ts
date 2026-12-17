/** 流程引擎的 IPC：为什么、待处理、关口与流程操作、流程设置与规则、忽略名单、历史达人纳入。入参一律用 zod 校验。 */
import { ipcMain } from 'electron'
import { z } from 'zod'
import { COOP_TYPES, getCreator, STAGES, type Creator } from '../core/creators'
import {
  ACTION_LABELS,
  advance,
  approveItem,
  complete,
  deleteRule,
  dismissAlert,
  endTakeover,
  pauseAi,
  enroll,
  enterExplain,
  explain,
  getFlowSettings,
  ignoreCreator,
  listIgnored,
  listOpenAlerts,
  listRules,
  markArrived,
  markFeedback,
  markReceived,
  markVideoPublished,
  markScammer,
  orderPlaced,
  pendingReplies,
  pendingReviews,
  previewEnroll,
  RECEIVED_ITEMS,
  refuseExplicitly,
  rejectItem,
  rejectUnqualified,
  resetRules,
  ruleInputSchema,
  saveFlowSettings,
  saveRule,
  sendProductImages,
  sendTemplate,
  setIntentNote,
  setPolicy,
  setStageManually,
  skipItem,
  TRIGGER_LABELS,
  undoLog,
  unignorePhone,
  unmarkScammer,
  flowActionSchema,
  type FlowAction,
  type FlowAlert,
  type FlowContext,
  type FlowSettingsView,
  type PendingView
} from '../core/flow'
import { IPC } from '../preload/api'

const id = z.number().int().positive()
const actionSchema = flowActionSchema
type Action = FlowAction

const list = z.array(z.string().max(100)).max(100)
const settingsSchema = z
  .object({
    autoCreateInbound: z.boolean(),
    takeoverHours: z.number(),
    takeoverForever: z.boolean(),
    attentionSound: z.boolean(),
    recontactDays: z.number(),
    ownPhones: list
  })
  .partial()
  .strict()
const idsSchema = z.array(id).min(1).max(10_000)

function run(ctx: FlowContext, a: Action): Creator | null {
  switch (a.kind) {
    case 'itemArrived': return markArrived(ctx, a.id, a.item)
    case 'itemApprove': return approveItem(ctx, a.id, a.item)
    case 'itemReject': return rejectItem(ctx, a.id, a.item, a.reason)
    case 'itemSkip': return skipItem(ctx, a.id, a.item, a.reason)
    case 'setPolicy': return setPolicy(ctx, a.id, a.policy)
    case 'enterExplain': return enterExplain(ctx, a.id, a.confirmed)
    case 'rejectUnqualified': return rejectUnqualified(ctx, a.id, a.note)
    case 'advance': return advance(ctx, a.id)
    case 'orderPlaced': return orderPlaced(ctx, a.id, a.orderNo, a.eta)
    case 'markFeedback': return markFeedback(ctx, a.id, a.note)
    case 'complete': return complete(ctx, a.id)
    case 'markReceived': return markReceived(ctx, a.id)
    case 'markVideoPublished': return markVideoPublished(ctx, a.id, a.url)
    case 'refuse': return refuseExplicitly(ctx, a.id, a.note)
    case 'setStage': return setStageManually(ctx, a.id, a.stage, a.reason, a.recontactOn ?? null)
    case 'setIntentNote': return setIntentNote(ctx, a.id, a.note, '手动')
    case 'markScammer': return markScammer(ctx, a.id, a.reason)
    case 'unmarkScammer': return unmarkScammer(ctx, a.id)
    case 'ignore':
      ignoreCreator(ctx, a.id, a.note)
      return null
    case 'endTakeover': return endTakeover(ctx, a.id)
    case 'pauseAi': return pauseAi(ctx, a.id)
    case 'undo': return undoLog(ctx, a.logId)
    case 'productImages':
      sendProductImages(ctx, a.id, a.templateId)
      return getCreator(ctx.db, a.id)
    case 'sendTemplate':
      sendTemplate(ctx, a.id, a.templateId)
      return getCreator(ctx.db, a.id)
    case 'dismissAlert': {
      const alert = listOpenAlerts(ctx.db).find((x) => x.id === a.alertId)
      dismissAlert(ctx, a.alertId)
      return alert?.creatorId ? getCreator(ctx.db, alert.creatorId) : null
    }
  }
}

export function registerFlowIpc(ctx: FlowContext): void {
  const { db, clock } = ctx
  const settingsView = (): FlowSettingsView => ({
    settings: getFlowSettings(db),
    rules: listRules(db),
    ignored: listIgnored(db),
    meta: {
      stages: [...STAGES],
      coopTypes: [...COOP_TYPES],
      triggers: Object.entries(TRIGGER_LABELS).map(([value, label]) => ({ value: value as keyof typeof TRIGGER_LABELS, label })),
      actions: Object.entries(ACTION_LABELS).map(([value, label]) => ({ value: value as keyof typeof ACTION_LABELS, label }))
    }
  })
  const flowChanged = (): void => ctx.onChange?.()

  ipcMain.handle(IPC.flowWhy, (_e, creatorId: unknown) => explain(ctx, id.parse(creatorId)))
  ipcMain.handle(IPC.flowPending, (): PendingView => {
    const withPhone = (a: FlowAlert) => ({ ...a, phone: a.creatorId === null ? null : (getCreator(db, a.creatorId)?.phone ?? null) })
    const open = listOpenAlerts(db)
    return {
      attention: open.filter((a) => a.kind === 'attention').map(withPhone),
      replies: pendingReplies(ctx),
      reviews: pendingReviews(ctx),
      alerts: open.filter((a) => a.kind !== 'attention').map(withPhone)
    }
  })
  ipcMain.handle(IPC.flowAction, (_e, input: unknown) => run(ctx, actionSchema.parse(input)))
  ipcMain.handle(IPC.flowSettingsGet, settingsView)
  ipcMain.handle(IPC.flowSettingsSave, (_e, patch: unknown) => {
    const { changes } = saveFlowSettings(db, clock, settingsSchema.parse(patch))
    for (const c of changes) console.info(`[settings] ${c.label} 已修改`)
    flowChanged()
    return settingsView()
  })
  ipcMain.handle(IPC.flowRuleSave, (_e, ruleId: unknown, input: unknown) => {
    const r = saveRule(db, clock, id.nullable().parse(ruleId), ruleInputSchema.parse(input))
    flowChanged()
    return r
  })
  ipcMain.handle(IPC.flowRuleRemove, (_e, ruleId: unknown) => {
    deleteRule(db, id.parse(ruleId))
    flowChanged()
  })
  ipcMain.handle(IPC.flowRulesReset, () => {
    resetRules(db, clock)
    flowChanged()
  })
  ipcMain.handle(IPC.flowUnignore, (_e, phone: unknown) => unignorePhone(ctx, z.string().regex(/^\d{1,20}$/).parse(phone)))
  ipcMain.handle(IPC.flowEnrollPreview, (_e, ids: unknown) => previewEnroll(ctx, idsSchema.parse(ids)))
  ipcMain.handle(IPC.flowEnroll, (_e, ids: unknown) => enroll(ctx, idsSchema.parse(ids)))
}
