import { useEffect, useState } from 'react'
import type { CreatorsMeta, CreatorView } from '../../../preload/api'
import { CreatorDetail } from './creators/CreatorDetail'
import { useFlowAction } from './creators/flow-ui'
import { onShowDetail, openInWhatsApp } from '../navigation'
import { errorText } from '../ui'
import { AiRunLog } from './todo/AiRunLog'
import { TemplateSendButton } from './todo/TemplateSendButton'
import { TodoList } from './todo/TodoList'

/**
 * 待办：左边是完整待办列表和筛选；右边是选中达人的完整信息（合作清单和审核、阶段操作、意向备注、为什么、
 * AI 记录、变化记录、选素材发送）。不再显示聊天内容：点「在 WhatsApp 中打开」回到 WhatsApp 页看。
 */
export function TodoPage(): React.JSX.Element {
  const [selected, setSelected] = useState<string | null>(null)
  const [creator, setCreator] = useState<CreatorView | null>(null)
  const [meta, setMeta] = useState<CreatorsMeta | null>(null)
  const [catchUp, setCatchUp] = useState<{ running: boolean; text: string | null }>({ running: false, text: null })
  const [openError, setOpenError] = useState<string | null>(null)
  useEffect(() => onShowDetail(setSelected), [])
  useEffect(() => void window.api.creators.meta().then(setMeta), [])
  useEffect(() => {
    setOpenError(null)
    if (!selected) return setCreator(null)
    const load = (): void => void window.api.creators.list({ search: selected }).then((rows) => setCreator(rows.find((r) => r.phone === selected) ?? null))
    load()
    return window.api.creators.onChanged(load)
  }, [selected])
  const { run, busy, error } = useFlowAction()

  const runCatchUp = (): void => {
    setCatchUp({ running: true, text: null })
    window.api.messages
      .catchUp()
      .then((r) =>
        setCatchUp({
          running: false,
          text: r.skipped ? '未连接，已跳过补抓' : `补抓 ${r.phones} 个号码，新增 ${r.inserted} 条${r.errors.length ? `，${r.errors.length} 个号码失败` : ''}${r.phonesUnresolved ? `，${r.phonesUnresolved} 个对话号码待换算` : ''}`
        })
      )
      .catch((e: unknown) => setCatchUp({ running: false, text: `补抓失败：${errorText(e)}` }))
  }
  return (
    <div className="todo-page">
      <div className="toolbar">
        <button type="button" className="button secondary" onClick={runCatchUp} disabled={catchUp.running}>{catchUp.running ? '补抓中…' : '立即补抓'}</button>
        <span className="muted">{catchUp.text ?? '启动连上后和每 30 分钟会自动补抓'}</span>
      </div>
      <div className="todo-split">
        <TodoList selected={selected} onDetail={setSelected} />
        <div className="todo-detail">
          {!creator && <p className="muted">点待办里的「详情」看达人的完整信息；点名字在 WhatsApp 里打开对话。</p>}
          {creator && meta && (
            <CreatorDetail
              key={creator.id}
              inline
              meta={meta}
              creator={creator}
              onClose={() => setSelected(null)}
              actions={
                <>
                  {openError && <span className="error">{openError}</span>}
                  <button type="button" className="button" onClick={() => void openInWhatsApp(creator.phone).catch((e: unknown) => setOpenError(errorText(e)))}>在 WhatsApp 中打开</button>
                </>
              }
              extra={
                <>
                  <div className="toolbar wrap detail-section">
                    <span>选素材发送</span>
                    <TemplateSendButton creator={creator} run={run} busy={busy} />
                    {error && <span className="error" role="alert">{error}</span>}
                  </div>
                  <AiRunLog creatorId={creator.id} />
                </>
              }
            />
          )}
        </div>
      </div>
    </div>
  )
}
