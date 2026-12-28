/**
 * 按功能注册全部 IPC（契约在 src/contract），最后检查契约里每一条调用都有处理函数。
 * 新增一个接口：改契约 + 在对应功能的文件里 handle(...)。
 */
import type { BrowserWindow } from 'electron'
import type { Clock } from '../../core/clock'
import type { Db } from '../../core/db'
import type { FlowContext } from '../../core/flow'
import type { UpdateStateView } from '../../contract'
import type { AiRunner } from '../ai-runner'
import type { Messaging } from '../messaging'
import { createRechecker } from '../recheck'
import type { OutboxRunner } from '../outbox-runner'
import type { UpdateControl } from '../update-control'
import { registerAiIpc } from './ai'
import { registerAppIpc } from './app'
import { registerConnectionIpc } from './connection'
import { registerCreatorsIpc } from './creators'
import { registerFlowIpc } from './flow'
import { assertAllHandled } from './handle'
import { registerOutboxIpc } from './outbox'
import { registerSettingsIpc } from './settings'
import { registerSettingsPageIpc } from './settings-page'
import { registerTemplatesIpc } from './templates'
import { registerTodoIpc } from './todo'

export interface IpcDeps {
  db: Db
  clock: Clock
  imagesDir: string
  /** 对方发来的图片 */
  mediaDir: string
  getWindow: () => BrowserWindow | null
  /** 达人 / 发件箱数据变了，通知界面刷新 */
  changed: () => void
  messaging: Messaging
  runner: OutboxRunner
  flow: FlowContext
  ai: AiRunner
  /** AI 总开关变了（托盘菜单跟着刷新） */
  onAiEnabledChange: () => void
  updates: () => UpdateControl | null
}

/** 返回「自动更新」状态的视图函数（推送更新状态时用） */
export function registerAllIpc(d: IpcDeps): () => UpdateStateView {
  const { db, clock, changed } = d
  const updateView = registerAppIpc({ db, clock, control: d.updates, getWindow: d.getWindow })
  registerSettingsIpc({ db, clock, runner: d.runner, changed })
  registerSettingsPageIpc({ db, clock, flow: d.flow, ai: d.ai, changed, onAiEnabledChange: d.onAiEnabledChange, updates: d.updates })
  registerConnectionIpc({ db, clock, connection: d.messaging.connection, messageSync: d.messaging.messageSync, mediaDir: d.mediaDir, flow: d.flow })
  registerCreatorsIpc({ db, clock, getWindow: d.getWindow, changed, flow: d.flow, forgetAi: (id) => d.ai.service.forget(id) })
  registerTemplatesIpc({ db, clock, imagesDir: d.imagesDir, changed })
  registerOutboxIpc({ db, clock, runner: d.runner, changed })
  registerFlowIpc(d.flow, createRechecker(d.flow, d.messaging.connection))
  registerTodoIpc(d.flow)
  registerAiIpc({ db, clock, ctx: d.flow, ai: d.ai, onEnabledChange: d.onAiEnabledChange })
  assertAllHandled()
  return updateView
}
