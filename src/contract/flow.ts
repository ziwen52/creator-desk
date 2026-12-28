/** 流程引擎：为什么、待处理、关口与流程操作、流程设置与规则、忽略名单、历史达人纳入。 */
import { z } from 'zod'
import type { Creator } from '../core/creators/model'
import {
  enrollIdsSchema,
  flowActionSchema,
  flowSettingsPatchSchema,
  ruleInputSchema,
  type EnrollPreviewRow,
  type FlowRule,
  type FlowSettingsView,
  type PendingView,
  type PhoneFixResult,
  type PhoneIssue,
  type RecheckResult,
  type WhyView
} from '../core/flow/model'
import { STAGES } from '../core/stages'
import { optionalId, positiveId } from './common'
import { call, event, returns } from './define'

/** 界面里规则的阶段是普通字符串；这里仍按阶段列表校验 */
const ruleSaveSchema = ruleInputSchema.extend({ stage: z.string().pipe(z.enum(STAGES)) })

export const flowContract = {
  flow: {
    /** 「为什么」面板 */
    why: call(z.tuple([positiveId]), returns<WhyView>()),
    /** 「达人有新回复」「等你审核」和未处理的通知 */
    pending: call(z.tuple([]), returns<PendingView>()),
    /** 关口与其他流程操作；返回操作后的达人（忽略号码时为 null） */
    action: call(z.tuple([flowActionSchema]), returns<Creator | null>()),
    settings: call(z.tuple([]), returns<FlowSettingsView>()),
    saveSettings: call(z.tuple([flowSettingsPatchSchema]), returns<FlowSettingsView>()),
    saveRule: call(z.tuple([optionalId, ruleSaveSchema]), returns<FlowRule>()),
    removeRule: call(z.tuple([positiveId]), returns<void>()),
    resetRules: call(z.tuple([]), returns<void>()),
    unignore: call(z.tuple([z.string().regex(/^\d{1,20}$/)]), returns<boolean>()),
    enrollPreview: call(z.tuple([enrollIdsSchema]), returns<EnrollPreviewRow[]>()),
    enroll: call(z.tuple([enrollIdsSchema]), returns<number>()),
    /** 「检查号码格式」：疑似缺国家区号的号码 */
    phoneIssues: call(z.tuple([]), returns<PhoneIssue[]>()),
    /** 修正（补国家区号，和已有号码重复时合并） */
    fixPhones: call(z.tuple([enrollIdsSchema]), returns<PhoneFixResult>()),
    /** 因「号码未注册」失败的开场白重新排队 */
    requeueNotRegistered: call(z.tuple([enrollIdsSchema]), returns<number>()),
    /** 「重新检查」号码有没有注册 WhatsApp；confirmed：我确认过号码格式没问题 */
    recheckRegistration: call(z.tuple([enrollIdsSchema, z.boolean()]), returns<RecheckResult>()),
    onChanged: event<void>()
  }
}
