import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type ConnectionStatusView, type CreatorDeskApi, type UpdateStateView } from './api'

/** 订阅主进程推送；回调只拿到数据，拿不到 event / ipcRenderer。 */
function listen<T>(channel: string, cb: (data: T) => void): () => void {
  const handler = (_e: IpcRendererEvent, data: T): void => cb(data)
  ipcRenderer.on(channel, handler)
  return () => void ipcRenderer.removeListener(channel, handler)
}

// 只暴露白名单函数，不暴露 ipcRenderer 本身。
const api: CreatorDeskApi = {
  app: {
    info: () => ipcRenderer.invoke(IPC.appInfo)
  },
  settings: {
    get: (key) => ipcRenderer.invoke(IPC.settingsGet, key),
    set: (key, value) => ipcRenderer.invoke(IPC.settingsSet, key, value)
  },
  whatsapp: {
    setBounds: (bounds) => ipcRenderer.invoke(IPC.whatsappSetBounds, bounds)
  },
  connection: {
    status: () => ipcRenderer.invoke(IPC.connectionStatus),
    selfCheck: () => ipcRenderer.invoke(IPC.connectionSelfCheck),
    onStatus: (cb) => listen<ConnectionStatusView>(IPC.evtConnectionStatus, cb)
  },
  messages: {
    conversations: () => ipcRenderer.invoke(IPC.messagesConversations),
    list: (key) => ipcRenderer.invoke(IPC.messagesList, key),
    catchUp: () => ipcRenderer.invoke(IPC.messagesCatchUp),
    onChanged: (cb) => listen<null>(IPC.evtMessagesChanged, () => cb())
  },
  creators: {
    meta: () => ipcRenderer.invoke(IPC.creatorsMeta),
    list: (filter) => ipcRenderer.invoke(IPC.creatorsList, filter),
    update: (ids, patch) => ipcRenderer.invoke(IPC.creatorsUpdate, ids, patch),
    remove: (ids) => ipcRenderer.invoke(IPC.creatorsRemove, ids),
    importParse: (source) => ipcRenderer.invoke(IPC.creatorsImportParse, source),
    importPreview: (table, mapping, code) => ipcRenderer.invoke(IPC.creatorsImportPreview, table, mapping, code),
    importApply: (table, mapping, choices, code) => ipcRenderer.invoke(IPC.creatorsImportApply, table, mapping, choices, code),
    exportCsv: (filter) => ipcRenderer.invoke(IPC.creatorsExportCsv, filter),
    sendOpeners: (ids, mode) => ipcRenderer.invoke(IPC.creatorsSendOpeners, ids, mode),
    onChanged: (cb) => listen<null>(IPC.evtCreatorsChanged, () => cb())
  },
  templates: {
    list: () => ipcRenderer.invoke(IPC.templatesList),
    meta: () => ipcRenderer.invoke(IPC.templatesMeta),
    save: (id, input) => ipcRenderer.invoke(IPC.templatesSave, id, input),
    remove: (id) => ipcRenderer.invoke(IPC.templatesRemove, id),
    importDoc: (name, bytes) => ipcRenderer.invoke(IPC.templatesImportDoc, name, bytes),
    importApply: (items) => ipcRenderer.invoke(IPC.templatesImportApply, items)
  },
  brands: {
    list: () => ipcRenderer.invoke(IPC.brandsList),
    save: (id, input) => ipcRenderer.invoke(IPC.brandsSave, id, input),
    remove: (id) => ipcRenderer.invoke(IPC.brandsRemove, id)
  },
  images: {
    save: (bytes) => ipcRenderer.invoke(IPC.imagesSave, bytes),
    data: (name) => ipcRenderer.invoke(IPC.imagesData, name)
  },
  outbox: {
    list: (statuses) => ipcRenderer.invoke(IPC.outboxList, statuses),
    status: () => ipcRenderer.invoke(IPC.outboxStatus),
    cancel: (id) => ipcRenderer.invoke(IPC.outboxCancel, id),
    retry: (id) => ipcRenderer.invoke(IPC.outboxRetry, id),
    manualDone: () => ipcRenderer.invoke(IPC.outboxManualDone),
    manualAbandon: () => ipcRenderer.invoke(IPC.outboxManualAbandon),
    onChanged: (cb) => listen<null>(IPC.evtOutboxChanged, () => cb())
  },
  safety: {
    get: () => ipcRenderer.invoke(IPC.safetyGet),
    save: (patch) => ipcRenderer.invoke(IPC.safetySave, patch),
    stop: () => ipcRenderer.invoke(IPC.safetyStop),
    resume: () => ipcRenderer.invoke(IPC.safetyResume)
  },
  flow: {
    why: (id) => ipcRenderer.invoke(IPC.flowWhy, id),
    pending: () => ipcRenderer.invoke(IPC.flowPending),
    action: (a) => ipcRenderer.invoke(IPC.flowAction, a),
    settings: () => ipcRenderer.invoke(IPC.flowSettingsGet),
    saveSettings: (patch) => ipcRenderer.invoke(IPC.flowSettingsSave, patch),
    saveRule: (id, input) => ipcRenderer.invoke(IPC.flowRuleSave, id, input),
    removeRule: (id) => ipcRenderer.invoke(IPC.flowRuleRemove, id),
    resetRules: () => ipcRenderer.invoke(IPC.flowRulesReset),
    unignore: (phone) => ipcRenderer.invoke(IPC.flowUnignore, phone),
    enrollPreview: (ids) => ipcRenderer.invoke(IPC.flowEnrollPreview, ids),
    enroll: (ids) => ipcRenderer.invoke(IPC.flowEnroll, ids),
    onChanged: (cb) => listen<null>(IPC.evtFlowChanged, () => cb())
  },
  ai: {
    get: () => ipcRenderer.invoke(IPC.aiGet),
    save: (patch) => ipcRenderer.invoke(IPC.aiSave, patch),
    setEnabled: (on) => ipcRenderer.invoke(IPC.aiSetEnabled, on),
    setKey: (slot, key) => ipcRenderer.invoke(IPC.aiSetKey, slot, key),
    test: (slot, config) => ipcRenderer.invoke(IPC.aiTest, slot, config),
    preview: (input) => ipcRenderer.invoke(IPC.aiPreview, input),
    tryRules: (input) => ipcRenderer.invoke(IPC.aiTry, input),
    drafts: (id) => ipcRenderer.invoke(IPC.aiDrafts, id),
    runs: (id) => ipcRenderer.invoke(IPC.aiRuns, id),
    run: (id) => ipcRenderer.invoke(IPC.aiRun, id),
    sendDraft: (id, text, selected) => ipcRenderer.invoke(IPC.aiDraftSend, id, text, selected),
    applyDraft: (id, selected) => ipcRenderer.invoke(IPC.aiDraftApply, id, selected),
    discardDraft: (id) => ipcRenderer.invoke(IPC.aiDraftDiscard, id),
    adoption: (trigger, stage) => ipcRenderer.invoke(IPC.aiAdoption, trigger, stage)
  },
  links: {
    get: () => ipcRenderer.invoke(IPC.linksGet),
    save: (list) => ipcRenderer.invoke(IPC.linksSave, list)
  },
  update: {
    state: () => ipcRenderer.invoke(IPC.updateState),
    check: () => ipcRenderer.invoke(IPC.updateCheck),
    install: () => ipcRenderer.invoke(IPC.updateInstall),
    setEnabled: (on) => ipcRenderer.invoke(IPC.updateSetEnabled, on)
  },
  onNavigate: (cb) => listen<string>(IPC.evtNavigate, cb),
  onOpenConversation: (cb) => listen<string>(IPC.evtOpenConversation, cb),
  onUpdateState: (cb) => listen<UpdateStateView>(IPC.evtUpdateState, cb)
}

contextBridge.exposeInMainWorld('api', api)
