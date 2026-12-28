/**
 * 装配：「重新检查」号码有没有注册 WhatsApp。一次只跑一批（后来的排队），两次查询之间隔 1.5 秒；WhatsApp 断开就停下。
 * 日志里只写数量，不写号码。
 */
import { recheckRegistration, type FlowContext, type RecheckResult } from '../core/flow'
import type { RealConnection } from './whatsapp/real-connection'

const PAUSE_MS = 1_500

export interface Rechecker {
  run(ids: readonly number[], confirmed?: boolean): Promise<RecheckResult>
  /** 改了号码之后自动检查一次：在后台跑，没连接就算了（发开场白前还会再查） */
  background(ids: readonly number[]): void
}

export function createRechecker(ctx: FlowContext, connection: Pick<RealConnection, 'status' | 'checkNumber'>): Rechecker {
  let queue: Promise<unknown> = Promise.resolve()
  const connected = (): boolean => connection.status().status === 'connected'
  const run = (ids: readonly number[], confirmed = false): Promise<RecheckResult> => {
    if (!connected()) return Promise.reject(new Error('WhatsApp 还没连接，连接后再重新检查'))
    const job = queue.then(async () => {
      const r = await recheckRegistration(ctx, (phone) => connection.checkNumber(phone), ids, {
        confirmed,
        pause: () => new Promise((resolve) => setTimeout(resolve, PAUSE_MS)),
        stop: () => !connected()
      })
      console.info(`[flow] 重新检查号码：已注册 ${r.registered}，未注册 ${r.unregistered}，可能缺了 +1 ${r.needCheck}，没查成 ${r.failed}`)
      return r
    })
    queue = job.catch(() => undefined)
    return job
  }
  return {
    run,
    background(ids) {
      if (ids.length === 0) return
      run(ids).catch((error: unknown) => console.warn('[flow] 改号码后没有自动检查：', error instanceof Error ? error.message : String(error)))
    }
  }
}
