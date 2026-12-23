/** AI 设置、密钥、测试、预览、草稿与调用记录。 */
import { z } from 'zod'
import {
  AI_TRIGGERS,
  aiPreviewInputSchema,
  aiSettingsPatchSchema,
  instructInputSchema,
  quickInstructionsSchema,
  type InstructResult,
  keySlotSchema,
  uiAdapterSchema,
  type AiAdoptionView,
  type AiRunDetailView,
  type AiBarState,
  type AiStateEvent,
  type AiRunView,
  type AiSettingsView,
  type AiTestView,
  type TryResult
} from '../core/ai/model'
import { positiveId } from './common'
import { call, event, returns } from './define'

const selectedSchema = z.array(z.string().max(80)).max(30)

export const aiContract = {
  ai: {
    get: call(z.tuple([]), returns<AiSettingsView>()),
    /** 保存设置；不合理时报错并且不保存 */
    save: call(z.tuple([aiSettingsPatchSchema]), returns<AiSettingsView>()),
    setEnabled: call(z.tuple([z.boolean()]), returns<AiSettingsView>()),
    /** 保存（加密）或删除密钥；密钥不会再回传 */
    setKey: call(z.tuple([keySlotSchema, z.string().trim().max(500).nullable()]), returns<AiSettingsView>()),
    /** 测试连接；config 不传 = 用已保存的设置 */
    test: call(z.tuple([keySlotSchema, uiAdapterSchema.nullable().optional()]), returns<AiTestView>()),
    preview: call(z.tuple([aiPreviewInputSchema]), returns<{ full: string }>()),
    /** 用最近一条消息试一下：只显示结果，不发送、不改数据 */
    tryRules: call(z.tuple([aiPreviewInputSchema]), returns<TryResult>()),
    drafts: call(z.tuple([positiveId.nullish()]), returns<AiRunView[]>()),
    /** 助手栏：对方最新动作的时间、在等的调用、没有草稿的原因 */
    barState: call(z.tuple([positiveId]), returns<AiBarState>()),
    /** 「生成回复」「重新生成」：按普通回复马上触发一次（最多到草稿） */
    refresh: call(z.tuple([positiveId]), returns<boolean>()),
    /** 一位达人的 AI 状态变了（等待合并、正在生成、生成完、草稿作废）：助手栏马上更新 */
    onState: event<AiStateEvent>(),
    runs: call(z.tuple([positiveId.nullish()]), returns<AiRunView[]>()),
    run: call(z.tuple([positiveId]), returns<AiRunDetailView | null>()),
    /** 发送草稿；selected 是勾选的建议（文字发出后才应用），不传 = 全部 */
    sendDraft: call(z.tuple([positiveId, z.string().max(5000), selectedSchema.optional()]), returns<{ outcome: 'sent' | 'edited'; editRatio: number }>()),
    /** 只应用勾选的建议，不回复 */
    applyDraft: call(z.tuple([positiveId, selectedSchema]), returns<{ actions: string[] }>()),
    /** 丢弃：不改任何资料 */
    discardDraft: call(z.tuple([positiveId]), returns<void>()),
    /** 影子档的一条建议：应用（true）或忽略（false） */
    decideShadow: call(z.tuple([positiveId, z.string().min(1).max(100), z.boolean()]), returns<{ actions: string[] }>()),
    /** 让 AI 写：我的临时指令（结果先变草稿；勾了直接发送且没被拦才进发件箱） */
    instruct: call(z.tuple([instructInputSchema]), returns<InstructResult>()),
    /** 重新生成：作废这条草稿，按原来的触发（含原指令）重新调用 */
    regenerate: call(z.tuple([positiveId]), returns<InstructResult>()),
    quickInstructions: call(z.tuple([]), returns<string[]>()),
    saveQuickInstructions: call(z.tuple([quickInstructionsSchema]), returns<string[]>()),
    adoption: call(z.tuple([z.enum(AI_TRIGGERS).nullable(), z.string().max(40).nullable()]), returns<AiAdoptionView>())
  }
}
