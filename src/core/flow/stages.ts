/** 流程用到的阶段工具。阶段列表和属性都在阶段配置表（core/stages），这里只是薄封装。 */
import { isCoopUndecided } from '../creators'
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

/** 收货后走哪个分支：私下反馈 → private；未定 → null（先请我选合作类型）；其他（TK 视频、TK 直播……）→ tk */
export const coopBranch = (coopType: string | null): 'tk' | 'private' | null => (isCoopUndecided(coopType) ? null : coopType === '私下反馈' ? 'private' : 'tk')

/** 「发产品图」只在产品讲解之前的阶段可用 */
export const beforeExplain = (stage: string): boolean => stageIs(stage, 'canSendImages')

/** 时间戳 → 编号里用的短字符串 */
export const stamp = (ms: number): string => Math.max(0, Math.floor(ms)).toString(36)

/** 编号尾巴：时刻 + 序号（同一毫秒两次也不撞编号；重启后时刻不同） */
let seq = 0
export const uniqueStamp = (ms: number): string => `${stamp(ms)}.${(++seq).toString(36)}`

export class FlowError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FlowError'
  }
}
