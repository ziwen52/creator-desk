/** AI 服务对外的接口（实现见 service.ts）。 */
import type { AiHooks, FlowContext, IncomingMessage } from '../flow'
import type { StoredMessage } from '../messages'
import type { OutboxTask } from '../outbox'
import type { AdapterRouter } from './adapters'
import type { InstructInput, InstructResult } from './model'
import type { RunEnd } from './runner'
import type { VisionDeps } from './vision'

export interface AiService {
  hooks: AiHooks
  /** messages 入库后、flow 处理完之后调用 */
  onIncoming(msg: IncomingMessage, capturedBy: 'live' | 'catchup' | 'send'): void
  /** 对方编辑了一条消息：当作一次新动作（旧草稿作废、按编辑后的内容重新生成） */
  onEdited(msg: StoredMessage, capturedBy: 'live' | 'catchup' | 'send'): void
  /** 到点的调用；返回本次跑完的结果（测试用） */
  tick(): Promise<RunEnd[]>
  /** 有没有在等的调用（测试 / 界面用） */
  pending(creatorId: number): { dueAt: number; running: boolean } | null
  /**
   * 「生成回复」「重新生成」：按普通回复马上触发一次，最多到草稿。优先处理对方还没回复的消息（处理过的也重新处理）；
   * 对方没有新消息时按聊天记录写。不能调用时抛错说明原因。
   */
  refresh(creatorId: number): void
  /** 删除达人前清掉内存里的待调用 */
  forget(creatorId: number): void
  /** 发件箱发出任务后：应用草稿里勾选的建议 */
  onSent(task: OutboxTask): void
  /** 达人的资料、清单变了：作废草稿里已经过时的建议 */
  onCreatorChanged(creatorId: number): void
  /** 发件箱发送前：AI 的自动任务在总开关关了、暂停 AI、人工参与时不发（返回取消原因） */
  checkBeforeSend(task: OutboxTask): string | null
  /** 一张图片下载完成：识别一次（测试可以 await） */
  onMediaReady(msg: StoredMessage): Promise<void>
  /** 当前设置下有没有能看图的适配器 */
  visionAvailable(): Promise<boolean>
  /** 「让 AI 写」：我的临时指令 */
  instruct(input: InstructInput): Promise<InstructResult>
  /** 重新生成一条草稿 */
  regenerate(runId: number): Promise<InstructResult>
}

export interface AiServiceOptions {
  ctx: FlowContext
  router: AdapterRouter
  random?: () => number
  /** 这位达人的 AI 状态变了（主进程推给助手栏） */
  onState?: (creatorId: number) => void
  /** 看图：适配器、缩图工具、图片目录。不传就不识别图片（全部按「暂时看不到」） */
  vision?: Omit<VisionDeps, 'ctx'>
}
