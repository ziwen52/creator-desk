/**
 * M2 的通信契约类型：达人、话术与品牌、发件箱、安全阀。
 * 只放类型，不 import electron；类型从 core 的 model.ts 用 import type 引用（model.ts 只依赖 zod）。
 */
import type { Creator, CreatorFilter, CreatorPatch, CreatorsMeta, ImportField, ImportPreview, ImportSource, ImportTable, PreviewRow } from '../core/creators/model'
import type { Brand, BrandFields, ImportedTemplate, Purpose, Template, TemplateFields, TemplatesMeta } from '../core/templates/model'
import type { OpenerResult, OutboxSettings, OutboxStatusView, OutboxTask, SendMode, SendSettingsPatch, SendSettingsView, TaskStatus } from '../core/outbox/model'
import type { SafetyConfig } from '../core/safety/model'
/** 达人相关的类型都在 core/creators/model.ts 定义，这里只是别名（界面沿用旧名字） */
export type CreatorView = Creator
/** 黑名单 / 骗子不在这里改（只能「标记为骗子」） */
export type CreatorPatchView = Omit<CreatorPatch, 'blacklisted' | 'scammer' | 'blacklistReason'>
export type CreatorFilterView = CreatorFilter
export type ImportFieldName = ImportField
export type { CreatorsMeta, ImportSource, ImportTable }
export type ImportPreviewRow = PreviewRow
export type ImportPreviewView = ImportPreview

export type SendModeName = SendMode
export type OpenerResultView = OpenerResult

/** 素材库、品牌的类型都在 core/templates/model.ts 定义，这里只是别名 */
export type PurposeName = Purpose
export type BrandView = Brand
export type BrandInputView = BrandFields
export type TemplateView = Template
export type TemplateInputView = TemplateFields
export type ImportedTemplateView = ImportedTemplate
export type { TemplatesMeta }

/** 发件箱、安全阀的类型在 core/outbox/model.ts、core/safety/model.ts 定义，这里只是别名 */
export type TaskStatusName = TaskStatus
export type OutboxTaskView = OutboxTask
export type SafetyConfigView = SafetyConfig
export type OutboxSettingsView = OutboxSettings
export type { OutboxStatusView, SendSettingsPatch, SendSettingsView }
