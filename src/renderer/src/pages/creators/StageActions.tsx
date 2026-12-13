import { useState } from 'react'
import type { CreatorView, FlowAction } from '../../../../preload/api'
import { unfinished } from './ChecklistPanel'
import { promptText } from './flow-ui'

const ADVANCE: Record<string, string> = { 已回复: '有意向', 有意向: '合作准备中', 产品讲解: '待下单' }

/** 按当前阶段显示的操作：进入产品讲解、不符合要求、手动推进、已下单、已收货、视频已发布、完成。 */
export function StageActions(props: { creator: CreatorView; run: (a: FlowAction, confirmText?: string) => void; busy: boolean }): React.JSX.Element | null {
  const c = props.creator
  const { run, busy } = props
  const [orderNo, setOrderNo] = useState('')
  const [eta, setEta] = useState('')
  const [videoUrl, setVideoUrl] = useState(c.videoUrl ?? '')
  const unqualified = (): void => {
    const note = promptText('不符合要求的说明（可不填）', false)
    if (note !== null) run({ kind: 'rejectUnqualified', id: c.id, note })
  }
  const next = ADVANCE[c.stage]

  switch (c.stage) {
    case '合作准备中':
      return (
        <div className="gate">
          <strong>合作准备中</strong>
          <span className="muted">清单顺序不限；软件不会自动进入产品讲解，四项都处理完只通知你。</span>
          <div className="toolbar">
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => {
                const left = unfinished(c)
                if (left.length > 0 && !window.confirm(`清单还有没处理完的项：\n${left.join('\n')}\n\n确定进入产品讲解？`)) return
                run({ kind: 'enterExplain', id: c.id, confirmed: left.length > 0 })
              }}
            >
              进入产品讲解
            </button>
            <button type="button" className="button danger" disabled={busy} onClick={unqualified}>不符合要求</button>
          </div>
        </div>
      )
    case '待下单':
      return (
        <div className="gate">
          <strong>已下单</strong>
          <div className="toolbar wrap">
            <input placeholder="我方订单号" value={orderNo} onChange={(e) => setOrderNo(e.target.value)} aria-label="我方订单号" />
            <input type="date" value={eta} onChange={(e) => setEta(e.target.value)} aria-label="预计送达日期" />
            <button type="button" className="button" disabled={busy || !orderNo.trim()} onClick={() => run({ kind: 'orderPlaced', id: c.id, orderNo, eta: eta || null })}>已下单 → 已寄样</button>
          </div>
        </div>
      )
    case '已寄样':
      return (
        <div className="toolbar">
          <span className="muted">确认对方收到样品后点（程序不从消息里猜）：</span>
          <button type="button" className="button" disabled={busy} onClick={() => run({ kind: 'markReceived', id: c.id })}>已收货</button>
        </div>
      )
    case '视频已发布':
    case '已收到反馈':
      return (
        <div className="toolbar">
          {c.stage === '视频已发布' && <span className="muted">检查是否 @品牌账号、带品牌标签和广告披露。</span>}
          <button type="button" className="button" disabled={busy} onClick={() => run({ kind: 'complete', id: c.id })}>已完成</button>
        </div>
      )
    default:
      return next ? (
        <div className="toolbar">
          <button type="button" className="button secondary" disabled={busy} onClick={() => run({ kind: 'advance', id: c.id })}>下一步 → {next}</button>
        </div>
      ) : null
  }
}
