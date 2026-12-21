/**
 * 按契约注册 IPC：入参先用契约里的 zod schema 校验（不信任渲染进程），处理函数拿到的是校验后的值。
 * 启动时 assertAllHandled() 检查契约里每一条调用都有处理函数。
 */
import { ipcMain, type WebContents } from 'electron'
import { z } from 'zod'
import { contract, type ArgsOf, type CallDef, type DataOf, type EventDef, type ResultOf } from '../../contract'
import { eachDef } from '../../contract/define'
import { toFriendlyError } from '../../contract/errors'

const handled = new Set<string>()

/** 注册一条调用的处理函数 */
export function handle<D extends CallDef<z.ZodTuple, unknown>>(def: D, fn: (...args: ArgsOf<D>) => ResultOf<D> | Promise<ResultOf<D>>): void {
  if (handled.has(def.channel)) throw new Error(`IPC 通道重复注册：${def.channel}`)
  handled.add(def.channel)
  // 逐个参数校验（出错提示和以前每个参数单独 parse 一致）；多传的参数忽略
  const items = def.args.def.items
  // 校验错误（入参和 core 里的 schema）只把 schema 里写的中文那一句交给界面，不交一整段 JSON
  ipcMain.handle(def.channel, async (_e, ...raw: unknown[]) => {
    try {
      return await fn(...(items.map((schema, i) => z.parse(schema, raw[i])) as ArgsOf<D>))
    } catch (error) {
      throw toFriendlyError(error)
    }
  })
}

/** 契约里每一条调用都要有处理函数，漏了直接报错（开发时启动就能发现） */
export function assertAllHandled(): void {
  const missing: string[] = []
  eachDef(contract, (def) => {
    if (def.kind === 'call' && !handled.has(def.channel)) missing.push(def.channel)
  })
  if (missing.length > 0) throw new Error(`这些 IPC 通道没有处理函数：${missing.join('、')}`)
}

/** 主进程 → 界面的推送（带类型） */
export type Push = <D extends EventDef<unknown>>(ev: D, data: DataOf<D>) => void

export function pushTo(getContents: () => WebContents | null): Push {
  return (ev, data) => {
    const wc = getContents()
    if (wc && !wc.isDestroyed()) wc.send(ev.channel, data)
  }
}
