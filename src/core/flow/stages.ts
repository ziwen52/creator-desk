/** 流程用到的阶段工具。阶段列表和属性都在阶段配置表（core/stages），这里只是薄封装。 */
import { isStage, PREP_STAGE, stageIs, stagesWhere, type Stage } from '../stages'

export { isStage, PREP_STAGE }

/** 人工阶段：程序不生成任何给达人的自动任务，只在停留太久时提醒我 */
export const MANUAL_STAGES: readonly Stage[] = stagesWhere('manual')

/** 结束状态（暂不感兴趣不算：到了再联系日期还会再联系） */
export const END_STAGES: readonly Stage[] = stagesWhere('end')

/** 流程引擎会生成、阶段 / 意向变化或达人回复时要取消的任务编号前缀 */
export const FLOW_TASK_PREFIXES = ['follow:', 'remind:', 'recontact:', 'enter:', 'confirm:', 'notice:'] as const

/** 人工参与「直到我点恢复自动」：存一个足够远的时间 */
export const TAKEOVER_FOREVER = 8_640_000_000_000_000

export const isManualStage = (s: string): boolean => stageIs(s, 'manual')
export const isEndStage = (s: string): boolean => stageIs(s, 'end')

/** 合作类型为空或不是「私下反馈」时，收货后走 TK 视频分支 */
export const isTkVideo = (coopType: string | null): boolean => coopType !== '私下反馈'

/** 「发产品图」只在产品讲解之前的阶段可用 */
export const beforeExplain = (stage: string): boolean => stageIs(stage, 'canSendImages')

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
