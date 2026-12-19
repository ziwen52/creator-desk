/**
 * IPC 契约的工具：一条「调用」= 入参 schema（zod 元组）+ 返回类型；一条「推送」= 主进程 → 界面的数据类型。
 * 主进程按契约统一注册和校验（src/main/ipc/handle.ts），preload 按契约生成带类型的 window.api（src/preload/index.ts）。
 * 不 import electron。
 */
import type { z } from 'zod'

/** 只在类型里用的返回类型标记 */
export interface Returns<R> {
  readonly __returns?: R
}
export const returns = <R>(): Returns<R> => ({})

export interface CallDef<A extends z.ZodTuple = z.ZodTuple, R = unknown> {
  readonly kind: 'call'
  /** 入参：按位置排的 zod 元组 */
  readonly args: A
  /** 参数个数：preload 只转发这么多个（和以前固定参数的写法一致，多传的忽略） */
  readonly arity: number
  readonly returns: Returns<R>
  /** 通道名，由 defineContract 按路径填上（如 creators:list） */
  channel: string
}

export interface EventDef<T = unknown> {
  readonly kind: 'event'
  readonly data: Returns<T>
  /** 通道名，由 defineContract 按路径填上（如 evt:creators:onChanged） */
  channel: string
}

export type AnyDef = CallDef<z.ZodTuple, unknown> | EventDef<unknown>

/** 一条调用：call(z.tuple([入参…]), returns<返回值>()) */
export function call<A extends z.ZodTuple, R>(args: A, ret: Returns<R>): CallDef<A, R> {
  return { kind: 'call', args, arity: args.def.items.length, returns: ret, channel: '' }
}

/** 一条推送：event<数据>() */
export function event<T>(): EventDef<T> {
  return { kind: 'event', data: {}, channel: '' }
}

export interface ContractTree {
  [key: string]: AnyDef | ContractTree
}

export const isDef = (v: AnyDef | ContractTree): v is AnyDef => typeof (v as AnyDef).kind === 'string' && 'channel' in v

/** 按路径给每条填上通道名，返回同一棵树 */
export function defineContract<T extends ContractTree>(tree: T): T {
  const walk = (node: ContractTree, path: string[]): void => {
    for (const [key, value] of Object.entries(node)) {
      if (isDef(value)) value.channel = value.kind === 'call' ? [...path, key].join(':') : ['evt', ...path, key].join(':')
      else walk(value, [...path, key])
    }
  }
  walk(tree, [])
  return tree
}

/** 遍历契约里的每一条 */
export function eachDef(tree: ContractTree, fn: (def: AnyDef, path: string[]) => void, path: string[] = []): void {
  for (const [key, value] of Object.entries(tree)) {
    if (isDef(value)) fn(value, [...path, key])
    else eachDef(value, fn, [...path, key])
  }
}

/** 契约 → 界面拿到的 window.api 类型 */
export type ApiOf<T> = {
  [K in keyof T]: T[K] extends CallDef<infer A, infer R>
    ? (...args: z.input<A>) => Promise<Awaited<R>>
    : T[K] extends EventDef<infer D>
      ? (cb: (data: D) => void) => () => void
      : ApiOf<T[K]>
}

/** 主进程处理函数拿到的入参（已校验） */
export type ArgsOf<D> = D extends CallDef<infer A, unknown> ? z.output<A> & unknown[] : never
/** 处理函数的返回值 */
export type ResultOf<D> = D extends CallDef<z.ZodTuple, infer R> ? R : never
/** 推送的数据 */
export type DataOf<D> = D extends EventDef<infer T> ? T : never
