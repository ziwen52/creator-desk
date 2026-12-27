/**
 * 主进程 <-> 界面的 IPC 契约：通道名 → 入参 schema、返回类型。新增一个接口只改「契约 + 处理函数（src/main/ipc/）」两处。
 * 只依赖 zod 和 core 的 model.ts（界面、preload 都会引用它），不 import electron。
 */
import { aiContract } from './ai'
import { appContract } from './app'
import { connectionContract } from './connection'
import { creatorsContract } from './creators'
import { defineContract } from './define'
import { flowContract } from './flow'
import { outboxContract } from './outbox'
import { settingsContract } from './settings'
import { templatesContract } from './templates'
import { todoContract } from './todo'

export const contract = defineContract({
  ...appContract,
  ...settingsContract,
  ...connectionContract,
  ...creatorsContract,
  ...templatesContract,
  ...outboxContract,
  ...flowContract,
  ...aiContract,
  ...todoContract
})

export type Contract = typeof contract
export type { ApiOf, ArgsOf, CallDef, DataOf, EventDef, ResultOf } from './define'
export type { AppInfo, UpdateStateView } from './app'
export type { ActiveChatView, ConnectionSelfCheck, EventStat, ViewBounds } from './connection'
export { SETTING_WIDGETS, type SettingWidget } from './settings'
