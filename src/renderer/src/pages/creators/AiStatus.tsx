import type { CreatorView } from '../../../../preload/api'
import { fmtTime } from '../../ui'
import { fmtDuration, type useFlowAction } from './flow-ui'

/** 人工参与「直到我点恢复自动」存的是很远的时间 */
const FOREVER_AFTER_MS = 3650 * 86_400_000

/**
 * 这位达人的 AI 状态：自动（按全局档位）/ 人工参与（AI 只写草稿，显示剩余时间）/ 暂停 AI（完全不调用）。
 * 「恢复自动」结束人工参与和暂停；「暂停 AI」只能我点。对话页和达人详情共用。
 */
export function AiStatus(props: { creator: CreatorView; run: ReturnType<typeof useFlowAction>['run']; busy: boolean }): React.JSX.Element {
  const c = props.creator
  const now = Date.now()
  const engaged = c.takeoverUntil !== null && c.takeoverUntil > now
  const resume = (
    <button type="button" className="link-button" disabled={props.busy} onClick={() => props.run({ kind: 'endTakeover', id: c.id })}>
      恢复自动
    </button>
  )
  const pause = (
    <button
      type="button"
      className="link-button"
      disabled={props.busy}
      onClick={() => props.run({ kind: 'pauseAi', id: c.id }, '暂停这位达人的 AI？暂停后完全不调用 AI（消息照常收），直到你点「恢复自动」。')}
    >
      暂停 AI
    </button>
  )
  if (c.aiPaused) {
    return (
      <span className="tag tag-red" role="status">
        AI 已暂停（不调用，直到你点恢复）{resume}
      </span>
    )
  }
  if (engaged) {
    const until = c.takeoverUntil!
    const left = until - now > FOREVER_AFTER_MS ? '直到你点「恢复自动」' : `还剩 ${fmtDuration(until - now)}（${fmtTime(until)} 回到全局档位）`
    return (
      <span className="tag tag-amber" role="status">
        人工参与：AI 只写草稿，{left} {resume} {pause}
      </span>
    )
  }
  return (
    <span className="tag" role="status">
      AI：按全局档位 {pause}
    </span>
  )
}
