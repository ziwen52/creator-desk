/**
 * 装配：AI 服务。按设置创建主用 / 备用适配器（密钥从 safeStorage 解密），接到流程引擎的 AiHooks 上，
 * 每 5 秒检查一次到点的调用。CLI 的工作目录在数据目录的 ai-sandbox/ 下，每次调用新建、用完删除。
 */
import { join } from 'node:path'
import { rmSync } from 'node:fs'
import type { Clock } from '../core/clock'
import { barState, createAdapter, createAiService, createRouter, getAiSettings, type AdapterConfig, type AdapterRouter, type AiService, type ModelAdapter } from '../core/ai'
import { notifyMe, type FlowContext } from '../core/flow'
import { contract } from '../contract'
import type { Push } from './ipc/handle'
import type { KeySlot } from '../preload/api'
import { getKey } from './ai-keys'
import { dataDir } from './paths'
import { imageTools } from './image-tools'

export const AI_TICK_MS = 5_000
const MAX_WAKE_MS = 5 * 60_000

export interface AiRunner {
  service: AiService
  router: AdapterRouter
  /** 单独测试一个槽位（不走主备切换） */
  adapterFor(slot: KeySlot, config?: AdapterConfig | null): ModelAdapter | null
  dispose(): void
}

export const sandboxRoot = (): string => join(dataDir(), 'ai-sandbox')

export function startAiRunner(opts: { ctx: FlowContext; clock: Clock; mediaDir: string; push: Push }): AiRunner {
  const { ctx, clock } = opts
  // 上次异常退出留下的临时目录
  rmSync(sandboxRoot(), { recursive: true, force: true })
  const env = (slot: KeySlot) => ({ apiKey: getKey(slot), sandboxRoot: sandboxRoot(), now: () => clock.now() })
  const adapterFor = (slot: KeySlot, config?: AdapterConfig | null): ModelAdapter | null => {
    const c = config === undefined ? getAiSettings(ctx.db)[slot] : config
    return c ? createAdapter(c, env(slot)) : null
  }
  const adapters = () => ({ primary: adapterFor('primary'), backup: adapterFor('backup') })
  const router = createRouter({
    clock,
    adapters,
    onSwitch: (reason) => notifyMe(ctx, { key: `ai-switch:${Math.floor(clock.now() / 60_000)}`, creatorId: null, title: 'AI 已切到备用模型', body: reason })
  })
  const wakes = new Set<NodeJS.Timeout>()
  // 状态变化马上推给助手栏；有等着的调用就在它到点时检查一次，不用等下一个 5 秒
  const onState = (creatorId: number): void => {
    const pending = service.pending(creatorId)
    opts.push(contract.ai.onState, { creatorId, bar: barState(ctx, creatorId, pending) })
    if (!pending || pending.running) return
    const wait = Math.max(0, pending.dueAt - clock.now())
    if (wait > MAX_WAKE_MS) return
    const t = setTimeout(() => {
      wakes.delete(t)
      tick()
    }, wait)
    wakes.add(t)
  }
  const service = createAiService({ ctx, router, onState, vision: { adapters, image: imageTools, mediaDir: opts.mediaDir } })
  ctx.ai = service.hooks

  // 正在调用的达人会被跳过（service 里标了 running），所以每次检查不用等上一次的调用结束
  const tick = (): void => {
    service.tick().catch((error: unknown) => console.warn('[ai] 检查出错：', error instanceof Error ? error.message : String(error)))
  }
  const timer = setInterval(tick, AI_TICK_MS)
  return {
    service,
    router,
    adapterFor,
    dispose() {
      clearInterval(timer)
      for (const t of wakes) clearTimeout(t)
      ctx.ai = undefined
    }
  }
}
