/**
 * AI 服务：把四种触发排成每位达人一份「待调用」，到点调用一次。
 * - 新消息：等对方停下 mergeWaitSec 秒（期间再来消息重新计时）再调用；调用期间来新消息 → 结果作废、重新调用；
 * - 同一时刻同一达人只发一条：回复和阶段通知同时出现时合并成一次调用；
 * - 影子档：跟进 / 阶段通知照 M3 的方式走，AI 只写记录。
 * 流程（flow）通过 AiHooks 调进来；flow 不依赖 ai。
 */
import { getCreator, getCreatorByPhone, type Creator } from '../creators'
import { creatorKey, type AiHooks, type FlowContext, type IncomingMessage, type ScheduledStep, type StageNotice } from '../flow'
import type { AdapterRouter } from './adapters'
import { expireDrafts, reclaimNotices, voidDrafts } from './drafts'
import { executeJob, skipReason, type JobInput, type RunEnd } from './runner'
import { getAiSettings, stageAllowed, tierFor } from './settings'
import { pruneRuns, refUsed, runForRef } from './store'

/** 实时消息之外，补抓到的消息只有这么新才触发回复 */
export const CATCHUP_REPLY_WINDOW_MS = 6 * 3_600_000
const DAY_MS = 86_400_000

interface Job extends JobInput {
  dueAt: number
  version: number
  running: boolean
}

export interface AiService {
  hooks: AiHooks
  /** messages 入库后、flow 处理完之后调用 */
  onIncoming(msg: IncomingMessage, capturedBy: 'live' | 'catchup' | 'send'): void
  /** 到点的调用；返回本次跑完的结果（测试用） */
  tick(): Promise<RunEnd[]>
  /** 有没有在等的调用（测试 / 界面用） */
  pending(creatorId: number): { dueAt: number; running: boolean } | null
  /** 删除达人前清掉内存里的待调用 */
  forget(creatorId: number): void
}

export interface AiServiceOptions {
  ctx: FlowContext
  router: AdapterRouter
  random?: () => number
}

export function createAiService(o: AiServiceOptions): AiService {
  const { ctx } = o
  const { db, clock } = ctx
  const random = o.random ?? ctx.random
  const jobs = new Map<number, Job>()
  let lastPrune = 0
  const nonce = (): string => Array.from({ length: 4 }, () => Math.floor(random() * 0x10000).toString(16).padStart(4, '0')).join('')

  const jobFor = (creatorId: number): Job => {
    let j = jobs.get(creatorId)
    if (!j) {
      j = { creatorId, replyRefs: [], replyAt: null, followup: null, notices: [], dueAt: clock.now(), version: 0, running: false }
      jobs.set(creatorId, j)
    }
    return j
  }

  const enabled = (): boolean => getAiSettings(db).enabled

  /** 影子档：只记录 AI 会怎么写，流程照 M3 走 */
  const shadowRun = (c: Creator, input: Omit<JobInput, 'creatorId' | 'forceShadow'>): void => {
    const job: JobInput = { creatorId: c.id, forceShadow: true, ...input }
    void executeJob({ ctx, router: o.router, nonce }, job, () => true).catch((e: unknown) => console.warn('[ai] 影子调用出错：', e instanceof Error ? e.message : String(e)))
  }

  const hooks: AiHooks = {
    scheduled(c, step: ScheduledStep) {
      const s = getAiSettings(db)
      if (!s.enabled || !stageAllowed(s, c.stage, step.kind)) return false
      if (refUsed(db, step.key)) {
        const r = runForRef(db, step.key)
        // 影子档记录过的这一轮由 M3 处理
        return r?.tier !== 'shadow'
      }
      const followup = { key: step.key, kind: step.kind, round: step.round, label: step.label, missing: step.missing }
      if (tierFor(s, step.kind, c.stage) === 'shadow') {
        shadowRun(c, { replyRefs: [], replyAt: null, followup, notices: [] })
        return false
      }
      const j = jobFor(c.id)
      if (j.followup?.key === step.key) return true
      j.followup = followup
      j.version++
      if (!j.replyRefs.length) j.dueAt = clock.now()
      return true
    },
    stageNotice(c, n: StageNotice) {
      const s = getAiSettings(db)
      if (!s.enabled || !stageAllowed(s, c.stage, 'stage_notice')) return false
      if (skipReason(s, c, 'stage_notice', clock.now())) return false
      if (refUsed(db, n.key)) return true
      const notice = { key: n.key, event: n.event, detail: n.detail }
      if (tierFor(s, 'stage_notice', c.stage) === 'shadow') {
        shadowRun(c, { replyRefs: [], replyAt: null, followup: null, notices: [notice] })
        return false
      }
      const j = jobFor(c.id)
      if (j.notices.some((x) => x.key === n.key)) return true
      j.notices.push(notice)
      j.version++
      // 有正在等合并的新消息：一起发，不提前
      if (!j.replyRefs.length) j.dueAt = clock.now()
      return true
    },
    stepState(key) {
      const r = runForRef(db, key)
      if (!r || r.tier === 'shadow') return null
      if (r.status === 'running' || r.outcome === 'draft') return { state: 'pending' }
      if (r.outcome === 'queued') return null
      return { state: 'closed', at: r.decidedAt ?? r.updatedAt }
    }
  }

  return {
    hooks,
    onIncoming(msg, capturedBy) {
      if (msg.direction !== 'in' || !enabled()) return
      if (capturedBy === 'send') return
      if (capturedBy === 'catchup' && clock.now() - msg.at > CATCHUP_REPLY_WINDOW_MS) return
      const key = creatorKey(msg)
      const c = key === null ? null : getCreatorByPhone(db, key)
      if (!c) return
      const ref = `msg:${msg.id}`
      if (refUsed(db, ref)) return
      const j = jobFor(c.id)
      if (j.replyRefs.includes(ref)) return
      // 新消息：旧草稿作废，阶段通知并入这次
      const voided = voidDrafts(ctx, c.id, '对方发来新消息，草稿作废并重新生成')
      for (const n of reclaimNotices(ctx, voided)) if (!j.notices.some((x) => x.key === n.key)) j.notices.push(n)
      if (voided.length) ctx.onChange?.()
      j.replyRefs.push(ref)
      j.replyAt = Math.max(j.replyAt ?? 0, msg.at)
      // 对方回复了：这一轮跟进不再需要
      j.followup = null
      j.version++
      j.dueAt = clock.now() + getAiSettings(db).mergeWaitSec * 1000
    },
    async tick() {
      const now = clock.now()
      if (now - lastPrune > DAY_MS) {
        lastPrune = now
        pruneRuns(db, now - getAiSettings(db).retentionDays * DAY_MS)
      }
      expireDrafts(ctx)
      if (!enabled()) {
        // 关了 AI：回到 M3（跟进 / 通知由流程下一次检查重新处理）
        jobs.clear()
        return []
      }
      const due = [...jobs.values()].filter((j) => !j.running && j.dueAt <= now)
      return Promise.all(
        due.map(async (j) => {
          if (!j.replyRefs.length && !j.followup && !j.notices.length) {
            jobs.delete(j.creatorId)
            return { kind: 'done', run: null } as RunEnd
          }
          j.running = true
          const version = j.version
          const input: JobInput = { creatorId: j.creatorId, replyRefs: [...j.replyRefs], replyAt: j.replyAt, followup: j.followup, notices: [...j.notices] }
          try {
            const end = await executeJob({ ctx, router: o.router, nonce }, input, () => jobs.get(j.creatorId)?.version === version && getCreator(db, j.creatorId) !== null)
            if (end.kind === 'done' && j.version === version) jobs.delete(j.creatorId)
            else if (end.kind === 'done') {
              // 调用期间加进来的（来不及作废的情况）：去掉已经处理的部分
              j.replyRefs = j.replyRefs.filter((r) => !input.replyRefs.includes(r))
              j.notices = j.notices.filter((n) => !input.notices.some((x) => x.key === n.key))
              if (j.followup && input.followup?.key === j.followup.key) j.followup = null
            }
            return end
          } catch (e) {
            jobs.delete(j.creatorId)
            console.warn('[ai] 调用出错：', e instanceof Error ? e.message : String(e))
            return { kind: 'done', run: null } as RunEnd
          } finally {
            j.running = false
          }
        })
      )
    },
    pending(creatorId) {
      const j = jobs.get(creatorId)
      return j ? { dueAt: j.dueAt, running: j.running } : null
    },
    forget(creatorId) {
      jobs.delete(creatorId)
    }
  }
}
