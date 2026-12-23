/**
 * WhatsApp 页右边的 AI 助手栏：状态、一键提示（视频 / 链接）、紧凑清单行、AI 草稿、让 AI 写、下一个。
 * 其他内容（完整待办、达人完整信息）在「待办」页，点「详情」过去。
 */
import type { CreatorView } from '../../../../preload/api'
import { STAGE, stageIs } from '../../../../core/stages'
import { nextInQueue } from '../../assistant/queue'
import { showDetail } from '../../navigation'
import { fmtDuration } from '../creators/flow-ui'
import { AskAi } from './AskAi'
import { AssistantConfirm } from '../../confirm-send'
import { AssistantChecklist } from './AssistantChecklist'
import { AssistantDraft } from './AssistantDraft'
import { AssistantHints } from './AssistantHints'
import type { AssistantData } from './useAssistant'

const FOREVER_AFTER_MS = 3650 * 86_400_000

function aiTag(c: CreatorView): string | null {
  if (c.aiPaused) return '已暂停'
  const left = c.takeoverUntil === null ? 0 : c.takeoverUntil - Date.now()
  if (left <= 0) return null
  return left > FOREVER_AFTER_MS ? '人工参与' : `人工参与 ${fmtDuration(left)}`
}

/** 不能用「让 AI 写」的原因 */
function askBlocked(c: CreatorView): string | null {
  if (c.scammer) return '已标记骗子，不能用'
  if (c.blacklisted) return '在黑名单里，不能用'
  if (c.phonePending) return '号码待解析，暂时不能发'
  if (stageIs(c.stage, 'neverSend') && c.stage !== STAGE.refused) return `「${c.stage}」不再发消息`
  return null
}

function Hint(props: { data: AssistantData }): React.JSX.Element {
  const chat = props.data.chat
  const text =
    !chat || chat.kind === 'none'
      ? '在左边打开一个对话'
      : chat.kind === 'group'
        ? '群聊：助手不处理群聊'
        : chat.kind === 'other'
          ? '这个对话助手不处理'
          : '这个号码还没建档'
  return <div className="as-hint">{text}</div>
}

export function AssistantBar(props: { data: AssistantData; onCollapse: () => void }): React.JSX.Element {
  const { creator: c, queue, attention, pending } = props.data
  const hints = c ? (pending?.alerts ?? []).filter((a) => a.kind === 'hint' && a.creatorId === c.id) : []
  const next = nextInQueue(queue, c?.phone ?? null)
  const tag = c ? aiTag(c) : null
  return (
    <aside className="assistant" aria-label="AI 助手">
      <div className="as-body">
        <div className="as-status">
          <div className="as-row">
            <button type="button" className="as-collapse" onClick={props.onCollapse} aria-label="收起助手栏" title="收起">›</button>
            {c ? (
              <>
                <span className="as-name" title={c.name ?? c.phone}>{c.name?.trim() || `+${c.phone}`}</span>
                <span className="as-tag">{c.stage}</span>
                {tag && <span className="as-tag">{tag}</span>}
                <span className="spacer" />
                <button type="button" className="as-link" onClick={() => showDetail(c.phone)}>详情</button>
              </>
            ) : (
              <span className="as-name muted">AI 助手</span>
            )}
          </div>
          {c && attention && <div className="as-attention" role="alert">需要你处理：{attention}</div>}
        </div>
        {c ? (
          <>
            <AssistantHints hints={hints} onDone={props.data.reload} />
            <AssistantChecklist key={c.id} creator={c} onDone={props.data.reload} />
            <AssistantConfirm key={`confirm-${c.id}`} creatorId={c.id} />
            <AssistantDraft key={`draft-${c.id}`} creatorId={c.id} />
            <AskAi creatorId={c.id} disabledReason={askBlocked(c)} onDone={props.data.reload} />
          </>
        ) : (
          <Hint data={props.data} />
        )}
      </div>
      <div className="as-foot">
        <button type="button" className="as-btn as-next" disabled={!next} onClick={() => next && void window.api.whatsapp.openChat(next.phone).catch(() => undefined)}>
          下一个（{queue.length}）
        </button>
      </div>
    </aside>
  )
}
