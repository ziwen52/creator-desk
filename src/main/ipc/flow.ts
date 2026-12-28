/** 流程引擎：为什么、待处理、关口与流程操作、流程设置与规则、忽略名单、历史达人纳入。入参已按契约校验。 */
import { COOP_TYPES, getCreator, STAGES, type Creator } from '../../core/creators'
import {
  ACTION_LABELS,
  advance,
  approveItem,
  complete,
  deleteRule,
  dismissAlert,
  acknowledgeAllNotices,
  noReplyNeeded,
  pendingView,
  snoozeCreator,
  useHint,
  endTakeover,
  pauseAi,
  enroll,
  enterExplain,
  explain,
  fixPhones,
  phoneIssues,
  requeueNotRegistered,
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
  previewEnroll,
  RECEIVED_ITEMS,
  refuseExplicitly,
  rejectItem,
  rejectUnqualified,
  resetRules,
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
  type FlowAction,
  type FlowContext,
  type FlowSettingsView,
  type PendingView
} from '../../core/flow'
import { contract } from '../../contract'
import type { Rechecker } from '../recheck'
import { handle } from './handle'

type Action = FlowAction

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
    case 'useHint': return useHint(ctx, a.alertId, a.use, a.value)
    case 'noReply':
      noReplyNeeded(ctx, a.id)
      return getCreator(ctx.db, a.id)
    case 'snooze':
      snoozeCreator(ctx, a.id, a.choice)
      return getCreator(ctx.db, a.id)
    case 'ackNotices':
      acknowledgeAllNotices(ctx)
      return null
    case 'dismissAlert': {
      const alert = listOpenAlerts(ctx.db).find((x) => x.id === a.alertId)
      dismissAlert(ctx, a.alertId)
      return alert?.creatorId ? getCreator(ctx.db, alert.creatorId) : null
    }
  }
}

export function registerFlowIpc(ctx: FlowContext, recheck: Rechecker): void {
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

  handle(contract.flow.why, (creatorId) => explain(ctx, creatorId))
  handle(contract.flow.pending, (): PendingView => pendingView(ctx))
  handle(contract.flow.action, (a) => run(ctx, a))
  handle(contract.flow.settings, settingsView)
  handle(contract.flow.saveSettings, (patch) => {
    const { changes } = saveFlowSettings(db, clock, patch)
    for (const c of changes) console.info(`[settings] ${c.label} 已修改`)
    flowChanged()
    return settingsView()
  })
  handle(contract.flow.saveRule, (ruleId, input) => {
    const r = saveRule(db, clock, ruleId, input)
    flowChanged()
    return r
  })
  handle(contract.flow.removeRule, (ruleId) => {
    deleteRule(db, ruleId)
    flowChanged()
  })
  handle(contract.flow.resetRules, () => {
    resetRules(db, clock)
    flowChanged()
  })
  handle(contract.flow.unignore, (phone) => unignorePhone(ctx, phone))
  handle(contract.flow.enrollPreview, (ids) => previewEnroll(ctx, ids))
  handle(contract.flow.enroll, (ids) => enroll(ctx, ids))
  handle(contract.flow.phoneIssues, () => phoneIssues(ctx))
  handle(contract.flow.fixPhones, (ids) => {
    const r = fixPhones(ctx, ids)
    recheck.background(r.recheck)
    return r
  })
  handle(contract.flow.recheckRegistration, (ids, confirmed) => recheck.run(ids, confirmed))
  handle(contract.flow.requeueNotRegistered, (ids) => requeueNotRegistered(ctx, ids))
}
