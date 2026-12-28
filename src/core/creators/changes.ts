/**
 * 「达人的资料变了」的通知：所有修改都走 `updateCreators`，所以不管从哪里改（待办、详情页、助手栏、AI 建议、撤销、合并），
 * 都只在这一个出口发一次。主进程把它接到事件总线（core/events 的 creator.changed），上层据此作废过时的待办。
 */
import type { Db } from '../db'
import type { Creator } from './model'

export interface CreatorChange {
  before: Creator
  after: Creator
}

const listeners = new WeakMap<Db, (e: CreatorChange) => void>()

/** 接上通知（每个数据库一个接收方，再接会替换）；返回断开函数 */
export function bindCreatorChanges(db: Db, listener: (e: CreatorChange) => void): () => void {
  listeners.set(db, listener)
  return () => {
    if (listeners.get(db) === listener) listeners.delete(db)
  }
}

/** 和修改在同一个事务里同步通知；接收方出错只记日志，不影响这次修改 */
export function emitCreatorChange(db: Db, e: CreatorChange): void {
  try {
    listeners.get(db)?.(e)
  } catch (error) {
    console.warn('[creators] 处理资料变化出错：', error instanceof Error ? error.message : String(error))
  }
}
