/** 合作阶段在流程里的含义：关口、等待达人动作、人工阶段、结束状态。阶段列表本身在 creators。 */
import { STAGES, type Stage } from '../creators'
import type { Purpose } from '../templates'

/** 关口：必须由我点「通过」才能进入下一步，程序不能越过，也不能提前发下一步的话术 */
export const GATE_STAGES: readonly Stage[] = ['待定政策', '待审核视频', '待确认填表']

/** 等待达人动作的阶段 → 进入时 / 停留时用的话术用途 */
export const WAITING_STAGES: Partial<Record<Stage, Purpose>> = {
  资料收集中: 'ask_info',
  待验证视频: 'ask_video',
  待填表: 'form_link'
}

/** 人工阶段：程序不生成任何给达人的自动任务，只在停留太久时提醒我 */
export const MANUAL_STAGES: readonly Stage[] = ['产品讲解', '待下单']

/** 结束状态（暂不感兴趣不算：到了再联系日期还会再联系） */
export const END_STAGES: readonly Stage[] = ['已完成', '明确拒绝', '不符合要求']

/** 流程引擎会生成、阶段 / 意向变化或达人回复时要取消的任务编号前缀 */
export const FLOW_TASK_PREFIXES = ['follow:', 'remind:', 'recontact:', 'enter:', 'confirm:'] as const

/** 人工接管「永久」：存一个足够远的时间 */
export const TAKEOVER_FOREVER = 8_640_000_000_000_000

export const isStage = (s: string): s is Stage => (STAGES as readonly string[]).includes(s)
export const isGate = (s: string): boolean => (GATE_STAGES as readonly string[]).includes(s)
export const isManualStage = (s: string): boolean => (MANUAL_STAGES as readonly string[]).includes(s)
export const isEndStage = (s: string): boolean => (END_STAGES as readonly string[]).includes(s)
export const waitingPurpose = (s: string): Purpose | null => (isStage(s) ? (WAITING_STAGES[s] ?? null) : null)

/** 合作类型为空或不是「私下反馈」时，收货后走 TK 视频分支 */
export const isTkVideo = (coopType: string | null): boolean => coopType !== '私下反馈'

/** 「发产品图」只在产品讲解之前的阶段可用 */
export function beforeExplain(stage: string): boolean {
  const i = (STAGES as readonly string[]).indexOf(stage)
  return i >= 0 && i < STAGES.indexOf('产品讲解')
}

/** 时间戳 → 编号里用的短字符串 */
export const stamp = (ms: number): string => Math.max(0, Math.floor(ms)).toString(36)

/** YYYY-MM-DD → 本地时间当天 0 点 */
export function localDateStart(date: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!m) return null
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime()
}

/** 时间戳 + 天数 → 本地日期 YYYY-MM-DD */
export function addLocalDays(ms: number, days: number): string {
  const d = new Date(ms)
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export class FlowError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FlowError'
  }
}
