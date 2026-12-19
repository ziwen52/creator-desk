import { useCallback, useEffect, useState } from 'react'
import type { CatchUpView, ConversationView, CreatorsMeta, CreatorView, MessageSourceName, MessageView } from '../../../preload/api'
import { AiDraftPanel } from './conversations/AiDraftPanel'
import { LinkedText } from './conversations/LinkedText'
import { MessageImage } from './conversations/MessageImage'
import { PendingPanel } from './conversations/PendingPanel'
import { TemplateSendButton } from './conversations/TemplateSendButton'
import { AiStatus } from './creators/AiStatus'
import { CreatorDetail, ProductImagesButton } from './creators/CreatorDetail'
import { promptText, useFlowAction } from './creators/flow-ui'
import { onOpenRequest } from '../open-request'
import { STAGE } from '../../../core/stages'

const SOURCE_LABELS: Record<MessageSourceName, string> = {
  incoming: '达人',
  app: '应用发送',
  manual: '手动'
}

const CAPTURED_LABELS: Record<MessageView['capturedBy'], string> = {
  live: '实时',
  catchup: '补抓',
  send: '发送记录'
}

const time = (ms: number): string => new Date(ms).toLocaleString('zh-CN', { hour12: false })

function contactTitle(c: ConversationView): string {
  if (c.name) return `${c.name}（+${c.phone}）`
  if (c.phone) return `+${c.phone}`
  return `${c.chatId}（号码待换算）`
}

/** 对话：顶部是待处理（新回复、等你审核、通知）；左边是有消息的联系人，右边是只读的聊天记录，每条消息标明来源。 */
export function ConversationsPage(): React.JSX.Element {
  const [conversations, setConversations] = useState<ConversationView[]>([])
  /** 需要你处理的号码：对话列表里标红并置顶 */
  const [attention, setAttention] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<string | null>(null)
  useEffect(() => onOpenRequest(setSelected), [])
  const [messages, setMessages] = useState<MessageView[]>([])
  const [catchUp, setCatchUp] = useState<{ running: boolean; result: CatchUpView | null; error: string | null }>({
    running: false,
    result: null,
    error: null
  })

  const [creator, setCreator] = useState<CreatorView | null>(null)
  const [meta, setMeta] = useState<CreatorsMeta | null>(null)
  const [detail, setDetail] = useState(false)

  const reload = useCallback(() => {
    void window.api.messages.conversations().then(setConversations)
    void window.api.flow.pending().then((p) => setAttention(new Set(p.attention.map((a) => a.phone).filter((x): x is string => x !== null))))
    if (selected) void window.api.messages.list(selected).then(setMessages)
    if (selected) void window.api.creators.list({ search: selected }).then((rows) => setCreator(rows.find((r) => r.phone === selected) ?? null))
    else setCreator(null)
  }, [selected])

  useEffect(() => {
    reload()
    void window.api.creators.meta().then(setMeta)
    const offs = [window.api.messages.onChanged(reload), window.api.creators.onChanged(reload), window.api.flow.onChanged(reload)]
    return () => offs.forEach((off) => off())
  }, [reload])
  const urgent = (c: ConversationView): boolean => attention.has(c.key) || (c.phone !== null && attention.has(c.phone))
  const sorted = [...conversations.filter(urgent), ...conversations.filter((c) => !urgent(c))]
  const { run, busy, error } = useFlowAction(() => reload())
  const feedbackAllowed = creator !== null && creator.coopType === '私下反馈' && creator.stage === STAGE.received

  const runCatchUp = (): void => {
    setCatchUp({ running: true, result: null, error: null })
    window.api.messages
      .catchUp()
      .then((result) => setCatchUp({ running: false, result, error: null }))
      .catch((e: unknown) => setCatchUp({ running: false, result: null, error: e instanceof Error ? e.message : String(e) }))
  }

  const current = conversations.find((c) => c.key === selected) ?? null

  return (
    <div className="conversations">
      <PendingPanel onOpen={setSelected} />
      <div className="toolbar">
        <button type="button" className="button" onClick={runCatchUp} disabled={catchUp.running}>
          {catchUp.running ? '补抓中…' : '立即补抓'}
        </button>
        <span className="muted">
          {catchUp.error && <span className="error">补抓失败：{catchUp.error}</span>}
          {catchUp.result?.skipped && '未连接，已跳过补抓'}
          {catchUp.result &&
            !catchUp.result.skipped &&
            `补抓 ${catchUp.result.phones} 个号码，新增 ${catchUp.result.inserted} 条` +
              (catchUp.result.errors.length ? `，${catchUp.result.errors.length} 个号码失败` : '') +
              (catchUp.result.phonesUnresolved ? `，${catchUp.result.phonesUnresolved} 个对话号码待换算` : '')}
          {!catchUp.result && !catchUp.error && !catchUp.running && '启动连上后和每 30 分钟会自动补抓'}
        </span>
      </div>
      <div className="split">
        <ul className="contact-list" aria-label="联系人">
          {conversations.length === 0 && <li className="muted empty">还没有消息</li>}
          {sorted.map((c) => (
            <li key={c.key}>
              <button
                type="button"
                className={['contact', c.key === selected ? 'active' : '', urgent(c) ? 'urgent' : ''].filter(Boolean).join(' ')}
                aria-current={c.key === selected ? 'true' : undefined}
                onClick={() => setSelected(c.key)}
              >
                <span className="contact-name">
                  {urgent(c) && <span className="tag tag-red">需要你处理</span>} {contactTitle(c)}
                </span>
                <span className="contact-last">
                  {c.lastDirection === 'out' ? '我：' : ''}
                  {c.lastBody || '[无文字]'}
                </span>
                <span className="contact-meta">
                  {time(c.lastAt)} · {c.count} 条
                </span>
              </button>
            </li>
          ))}
        </ul>
        <section className="chat" aria-label="聊天记录">
          {!current && <p className="muted">选择左边的联系人查看聊天记录。</p>}
          {current && (
            <>
              <h2 className="chat-title">{contactTitle(current)}</h2>
              {creator?.scammer && <div className="banner banner-severe" role="alert">已标记为骗子：{creator.blacklistReason}</div>}
              {creator && (
                <div className="toolbar wrap">
                  <span className="tag tag-stage">{creator.stage}</span>
                  <AiStatus creator={creator} run={run} busy={busy} />
                  <button type="button" className="button secondary" onClick={() => setDetail(true)}>达人详情</button>
                  <ProductImagesButton creator={creator} run={run} busy={busy} />
                  <TemplateSendButton creator={creator} run={run} busy={busy} />
                  <button
                    type="button"
                    className="button secondary"
                    disabled={busy}
                    onClick={() => {
                      const note = promptText('忽略此号码（例如朋友、同事）：取消待发任务、删除记录、以后不再建档。备注（可不填）', false)
                      if (note !== null) run({ kind: 'ignore', id: creator.id, note: note || null })
                    }}
                  >
                    忽略此号码
                  </button>
                  {error && <span className="error" role="alert">{error}</span>}
                </div>
              )}
              <ol className="chat-log">
                {messages.map((m) => (
                  <li key={m.id} className={m.direction === 'out' ? 'bubble out' : 'bubble in'}>
                    <div className="bubble-meta">
                      <span className={`source source-${m.source}`}>{SOURCE_LABELS[m.source]}</span>
                      <span>{time(m.sentAt)}</span>
                      <span>{CAPTURED_LABELS[m.capturedBy]}</span>
                      {m.type !== 'chat' && <span>[{m.type}]</span>}
                    </div>
                    {m.mediaFileName && <div className="muted">附件：{m.mediaFileName}</div>}
                    <MessageImage m={m} />
                    <div className="bubble-text">{m.body ? <LinkedText text={m.body} /> : <span className="muted">[无文字]</span>}</div>
                    {feedbackAllowed && m.direction === 'in' && (
                      <button type="button" className="link-button" onClick={() => run({ kind: 'markFeedback', id: creator.id, note: m.body })}>标为反馈</button>
                    )}
                  </li>
                ))}
              </ol>
              {creator && <AiDraftPanel creatorId={creator.id} />}
            </>
          )}
        </section>
      </div>
      {detail && creator && meta && <CreatorDetail meta={meta} creator={creator} onClose={() => setDetail(false)} />}
    </div>
  )
}
