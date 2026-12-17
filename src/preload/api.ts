/**
 * 主进程 <-> 界面通信契约。只放类型和通道名常量（不 import electron），
 * preload、main、renderer 共用，保证三方类型一致。
 */
import type {
  BrandInputView,
  BrandView,
  CreatorFilterView,
  CreatorPatchView,
  CreatorsMeta,
  CreatorView,
  ImportedTemplateView,
  ImportFieldName,
  ImportPreviewView,
  ImportSource,
  ImportTable,
  OpenerResultView,
  OutboxStatusView,
  OutboxTaskView,
  SendSettingsPatch,
  SendSettingsView,
  SendModeName,
  TaskStatusName,
  TemplateInputView,
  TemplatesMeta,
  TemplateView
} from './api-m2'
import type { EnrollPreviewView, FlowAction, FlowRuleInputView, FlowRuleView, FlowSettingsData, FlowSettingsView, PendingView, WhyViewData } from './api-m3'
export type * from './api-m2'
import type { AiAdoptionView, AiRunDetailView, AiRunView, AiSettingsData, AiSettingsView, AiTestView, AiTryView, AdapterConfigView, AiTriggerName, KeySlot, LinkEntryView } from './api-m4'
export type * from './api-m3'
export type * from './api-m4'

export const IPC = {
  appInfo: 'app:info',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  whatsappSetBounds: 'whatsapp:setBounds',
  connectionStatus: 'connection:status',
  connectionSelfCheck: 'connection:selfCheck',
  messagesConversations: 'messages:conversations',
  messagesList: 'messages:list',
  messagesCatchUp: 'messages:catchUp',
  creatorsMeta: 'creators:meta',
  creatorsList: 'creators:list',
  creatorsUpdate: 'creators:update',
  creatorsRemove: 'creators:remove',
  creatorsImportParse: 'creators:importParse',
  creatorsImportPreview: 'creators:importPreview',
  creatorsImportApply: 'creators:importApply',
  creatorsExportCsv: 'creators:exportCsv',
  creatorsSendOpeners: 'creators:sendOpeners',
  templatesList: 'templates:list',
  templatesMeta: 'templates:meta',
  templatesSave: 'templates:save',
  templatesRemove: 'templates:remove',
  templatesImportDoc: 'templates:importDoc',
  templatesImportApply: 'templates:importApply',
  brandsList: 'brands:list',
  brandsSave: 'brands:save',
  brandsRemove: 'brands:remove',
  imagesSave: 'images:save',
  imagesData: 'images:data',
  outboxList: 'outbox:list',
  outboxStatus: 'outbox:status',
  outboxCancel: 'outbox:cancel',
  outboxRetry: 'outbox:retry',
  outboxManualDone: 'outbox:manualDone',
  outboxManualAbandon: 'outbox:manualAbandon',
  safetyGet: 'safety:get',
  safetySave: 'safety:save',
  safetyStop: 'safety:stop',
  safetyResume: 'safety:resume',
  flowWhy: 'flow:why',
  flowPending: 'flow:pending',
  flowAction: 'flow:action',
  flowSettingsGet: 'flow:settingsGet',
  flowSettingsSave: 'flow:settingsSave',
  flowRuleSave: 'flow:ruleSave',
  flowRuleRemove: 'flow:ruleRemove',
  flowRulesReset: 'flow:rulesReset',
  flowUnignore: 'flow:unignore',
  flowEnrollPreview: 'flow:enrollPreview',
  flowEnroll: 'flow:enroll',
  aiGet: 'ai:get',
  aiSave: 'ai:save',
  aiSetEnabled: 'ai:setEnabled',
  aiSetKey: 'ai:setKey',
  aiTest: 'ai:test',
  aiPreview: 'ai:preview',
  aiTry: 'ai:try',
  aiDrafts: 'ai:drafts',
  aiRuns: 'ai:runs',
  aiRun: 'ai:run',
  aiDraftSend: 'ai:draftSend',
  aiDraftDiscard: 'ai:draftDiscard',
  aiDraftApply: 'ai:draftApply',
  aiAdoption: 'ai:adoption',
  linksGet: 'links:get',
  linksSave: 'links:save',
  updateState: 'update:state',
  updateCheck: 'update:check',
  updateInstall: 'update:install',
  updateSetEnabled: 'update:setEnabled',
  /** 主进程 → 界面的推送 */
  evtConnectionStatus: 'evt:connection:status',
  evtMessagesChanged: 'evt:messages:changed',
  evtCreatorsChanged: 'evt:creators:changed',
  evtOutboxChanged: 'evt:outbox:changed',
  evtFlowChanged: 'evt:flow:changed',
  /** 让界面切到某一页（人工确认发送时切到 WhatsApp 页） */
  evtNavigate: 'evt:navigate',
  evtOpenConversation: 'evt:open-conversation',
  evtUpdateState: 'evt:update:state'
} as const


export interface AppInfo {
  version: string
  isDev: boolean
  dataDir: string
  dbFile: string
  schemaVersion: number
}

/** WhatsApp 区域在窗口里的位置（CSS 像素，整数）；null = 隐藏。 */
export interface ViewBounds {
  x: number
  y: number
  width: number
  height: number
}

/** 与 core/connection 的 ConnectionStatus 一致 */
export type ConnectionStatusName = 'logged_out' | 'logging_in' | 'connected' | 'disconnected' | 'banned' | 'unavailable'

export interface ConnectionStatusView {
  status: ConnectionStatusName
  label: string
  detail: string | null
}

export interface EventStat {
  name: string
  /** 本次页面加载以来触发次数 */
  count: number
  lastAt: number | null
  /** 只对 chat.new_message：其中自己发出的条数 */
  fromMe?: number
  /** 只对 chat.new_message：其中系统提示（不入库）的条数 */
  system?: number
}

/** 「连接自检」结果。 */
export interface ConnectionSelfCheck {
  checkedAt: number
  status: ConnectionStatusView
  userAgent: string
  electronChrome: string
  wajs: { version: string; sha256: string; hashOk: boolean }
  /** 注入前已写入 WPPConfig 关闭 wa-js 的统计上报和第三方链接预览 */
  analyticsDisabled: boolean
  page: { state: 'not-created' | 'loading' | 'loaded' | 'failed'; url: string; title: string; error: string | null }
  injected: boolean
  injectError: string | null
  readyAfterMs: number | null
  wppReady: boolean
  wppVersion: string | null
  loggedIn: boolean | null
  streamMode: string | null
  streamInfo: string | null
  /** 启动自检缺少的函数 / 事件；null = 还没检查（WPP 未就绪） */
  missing: string[] | null
  required: { functions: string[]; events: string[] }
  events: EventStat[]
  chatFunctions: string[]
  contactFunctions: string[]
  probeError: string | null
}

export type MessageSourceName = 'incoming' | 'app' | 'manual'

export interface ConversationView {
  key: string
  phone: string | null
  chatId: string
  name: string | null
  lastAt: number
  lastBody: string
  lastDirection: 'in' | 'out'
  count: number
}

export interface MessageView {
  id: number
  waId: string
  chatId: string
  phone: string | null
  direction: 'in' | 'out'
  sentAt: number
  type: string
  body: string
  mediaFileName: string | null
  source: MessageSourceName
  templateId: number | null
  outboxTaskId: number | null
  capturedBy: 'live' | 'catchup' | 'send'
}

export interface CatchUpView {
  skipped: boolean
  phones: number
  inserted: number
  errors: { phone: string; message: string }[]
  phonesResolved: number
  phonesUnresolved: number
}

export interface CreatorDeskApi {
  app: {
    info(): Promise<AppInfo>
  }
  settings: {
    get(key: string): Promise<unknown>
    set(key: string, value: unknown): Promise<void>
  }
  whatsapp: {
    setBounds(bounds: ViewBounds | null): Promise<void>
  }
  connection: {
    status(): Promise<ConnectionStatusView>
    selfCheck(): Promise<ConnectionSelfCheck>
    /** 订阅状态变化，返回取消订阅函数 */
    onStatus(cb: (status: ConnectionStatusView) => void): () => void
  }
  messages: {
    conversations(): Promise<ConversationView[]>
    list(key: string): Promise<MessageView[]>
    catchUp(): Promise<CatchUpView>
    onChanged(cb: () => void): () => void
  }
  creators: {
    meta(): Promise<CreatorsMeta>
    list(filter: CreatorFilterView): Promise<CreatorView[]>
    update(ids: number[], patch: CreatorPatchView): Promise<number>
    remove(ids: number[]): Promise<number>
    importParse(source: ImportSource): Promise<ImportTable>
    importPreview(table: string[][], mapping: ImportFieldName[], defaultCountryCode: string): Promise<ImportPreviewView>
    importApply(
      table: string[][],
      mapping: ImportFieldName[],
      stageChoices: Record<number, string>,
      defaultCountryCode: string
    ): Promise<{ inserted: number; skipped: number }>
    /** 弹出保存对话框；取消时返回 null */
    exportCsv(filter: CreatorFilterView): Promise<string | null>
    sendOpeners(ids: number[], mode: SendModeName): Promise<OpenerResultView>
    onChanged(cb: () => void): () => void
  }
  templates: {
    list(): Promise<TemplateView[]>
    meta(): Promise<TemplatesMeta>
    save(id: number | null, input: TemplateInputView): Promise<TemplateView>
    remove(id: number): Promise<void>
    importDoc(name: string, bytes: Uint8Array): Promise<{ items: ImportedTemplateView[]; ignored: number; messages: string[] }>
    importApply(items: ImportedTemplateView[]): Promise<{ imported: number; failed: { name: string; reason: string }[] }>
  }
  brands: {
    list(): Promise<BrandView[]>
    save(id: number | null, input: BrandInputView): Promise<BrandView>
    remove(id: number): Promise<void>
  }
  images: {
    /** 保存图片，返回文件名 */
    save(bytes: Uint8Array): Promise<string>
    /** 图片 → data URI（预览用） */
    data(name: string): Promise<string>
  }
  outbox: {
    list(statuses: TaskStatusName[]): Promise<OutboxTaskView[]>
    status(): Promise<OutboxStatusView>
    cancel(id: number): Promise<boolean>
    retry(id: number): Promise<boolean>
    /** 人工确认：我已经在 WhatsApp 里发出了 */
    manualDone(): Promise<boolean>
    /** 人工确认：这条不发了 */
    manualAbandon(): Promise<boolean>
    onChanged(cb: () => void): () => void
  }
  safety: {
    /** 「发送节奏与安全」：设置、当前状态、最近修改 */
    get(): Promise<SendSettingsView>
    /** 保存设置，立即生效；不合理时报错并且不保存 */
    save(patch: SendSettingsPatch): Promise<SendSettingsView>
    stop(): Promise<void>
    resume(): Promise<void>
  }
  flow: {
    /** 「为什么」面板 */
    why(creatorId: number): Promise<WhyViewData>
    /** 「达人有新回复」「等你审核」和未处理的通知 */
    pending(): Promise<PendingView>
    /** 关口与其他流程操作；返回操作后的达人（忽略号码时为 null） */
    action(action: FlowAction): Promise<CreatorView | null>
    settings(): Promise<FlowSettingsView>
    saveSettings(patch: Partial<FlowSettingsData>): Promise<FlowSettingsView>
    saveRule(id: number | null, input: FlowRuleInputView): Promise<FlowRuleView>
    removeRule(id: number): Promise<void>
    resetRules(): Promise<void>
    unignore(phone: string): Promise<boolean>
    enrollPreview(ids: number[]): Promise<EnrollPreviewView[]>
    enroll(ids: number[]): Promise<number>
    onChanged(cb: () => void): () => void
  }
  ai: {
    get(): Promise<AiSettingsView>
    /** 保存设置；不合理时报错并且不保存 */
    save(patch: Partial<AiSettingsData>): Promise<AiSettingsView>
    setEnabled(on: boolean): Promise<AiSettingsView>
    /** 保存（加密）或删除密钥；密钥不会再回传 */
    setKey(slot: KeySlot, key: string | null): Promise<AiSettingsView>
    /** 测试连接；config 不传 = 用已保存的设置 */
    test(slot: KeySlot, config?: AdapterConfigView | null): Promise<AiTestView>
    preview(input: { creatorId: number; trigger: AiTriggerName; rules?: string | null }): Promise<{ full: string }>
    /** 用最近一条消息试一下：只显示结果，不发送、不改数据 */
    tryRules(input: { creatorId: number; trigger: AiTriggerName; rules?: string | null }): Promise<AiTryView>
    drafts(creatorId: number | null): Promise<AiRunView[]>
    runs(creatorId: number | null): Promise<AiRunView[]>
    run(id: number): Promise<AiRunDetailView | null>
    /** 发送草稿；selected 是勾选的建议（文字发出后才应用），不传 = 全部 */
    sendDraft(id: number, text: string, selected?: string[]): Promise<{ outcome: 'sent' | 'edited'; editRatio: number }>
    /** 只应用勾选的建议，不回复 */
    applyDraft(id: number, selected: string[]): Promise<{ actions: string[] }>
    /** 丢弃：不改任何资料 */
    discardDraft(id: number): Promise<void>
    adoption(trigger: AiTriggerName | null, stage: string | null): Promise<AiAdoptionView>
  }
  links: {
    get(): Promise<LinkEntryView[]>
    save(list: LinkEntryView[]): Promise<LinkEntryView[]>
  }
  update: {
    /** packaged = false 时（开发模式）不检查更新 */
    state(): Promise<UpdateStateView>
    check(): Promise<UpdateStateView>
    install(): Promise<void>
    setEnabled(on: boolean): Promise<UpdateStateView>
  }
  onNavigate(cb: (page: string) => void): () => void
  /** 点桌面通知时让对话页选中这个号码 */
  onOpenConversation(cb: (phone: string) => void): () => void
  onUpdateState(cb: (s: UpdateStateView) => void): () => void
}

export interface UpdateStateView {
  packaged: boolean
  /** 自动检查（启动后和每 6 小时） */
  enabled: boolean
  phase: 'idle' | 'checking' | 'downloading' | 'ready' | 'waiting_send' | 'error' | 'disabled'
  version: string | null
  checkedAt: number | null
  error: string | null
}
