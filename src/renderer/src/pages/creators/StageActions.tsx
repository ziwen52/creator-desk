import { useState } from 'react'
import { RecheckButton } from './RecheckButton'
import type { CreatorView, FlowAction } from '../../../../preload/api'
import { unfinished } from './ChecklistPanel'
import { askText } from '../../ask-text'
import { GATE_ADVANCE, STAGE } from '../../../../core/stages'

const ADVANCE: Readonly<Record<string, string>> = GATE_ADVANCE

/** 按当前阶段显示的操作：进入产品讲解、不符合要求、手动推进、已下单、已收货、视频已发布 / 标为反馈（按合作类型）、完成。 */
export function StageActions(props: { creator: CreatorView; run: (a: FlowAction, confirmText?: string) => void; busy: boolean }): React.JSX.Element | null {
  const c = props.creator
  const { run, busy } = props
  const [orderNo, setOrderNo] = useState('')
  const [eta, setEta] = useState('')
  const [videoUrl, setVideoUrl] = useState(c.videoUrl ?? '')
  const unqualified = async (): Promise<void> => {
    const note = await askText('不符合要求的说明（可不填）', false)
    if (note !== null) run({ kind: 'rejectUnqualified', id: c.id, note })
  }
  const next = ADVANCE[c.stage]

  switch (c.stage) {
    case STAGE.prep:
      return (
        <div className="gate">
          <strong>合作准备中</strong>
          <span className="muted">清单顺序不限；软件不会自动进入产品讲解，五项都处理完只通知你。</span>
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
            <button type="button" className="button danger" disabled={busy} onClick={() => void unqualified()}>不符合要求</button>
          </div>
        </div>
      )
    case STAGE.toOrder:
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
    case STAGE.shipped:
      return (
        <div className="toolbar">
          <span className="muted">确认对方收到样品后点（程序不从消息里猜）：</span>
          <button type="button" className="button" disabled={busy} onClick={() => run({ kind: 'markReceived', id: c.id })}>已收货</button>
        </div>
      )
    case STAGE.received: {
      const coop = c.coopType?.trim()
      if (!coop || coop === '未定') return <p className="muted">合作类型还没定：先选「TK 视频」或「私下反馈」（待办的提醒里，或「编辑资料」），再标记视频或反馈。</p>
      if (coop === '私下反馈') {
        const feedback = async (): Promise<void> => {
          const note = await askText('反馈内容（可不填，会记录下来）', false)
          if (note !== null) run({ kind: 'markFeedback', id: c.id, note })
        }
        return (
          <div className="toolbar">
            <span className="muted">对方给了反馈后点（程序不从消息里猜）：</span>
            <button type="button" className="button" disabled={busy} onClick={() => void feedback()}>标为反馈</button>
          </div>
        )
      }
      return (
        <div className="toolbar wrap">
          <input className="grow" placeholder="视频链接（可不填）" value={videoUrl} maxLength={500} onChange={(e) => setVideoUrl(e.target.value)} aria-label="视频链接" />
          <button type="button" className="button" disabled={busy} onClick={() => run({ kind: 'markVideoPublished', id: c.id, url: videoUrl })}>视频已发布</button>
        </div>
      )
    }
    case STAGE.videoPosted:
    case STAGE.feedback:
      return (
        <div className="toolbar">
          {c.stage === STAGE.videoPosted && <span className="muted">检查是否 @品牌账号、带品牌标签和广告披露。</span>}
          <button type="button" className="button" disabled={busy} onClick={() => run({ kind: 'complete', id: c.id })}>已完成</button>
        </div>
      )
    case STAGE.notRegistered:
      return (
        <div className="toolbar wrap">
          <span className="muted">这个号码没有注册 WhatsApp，批量建联会跳过。已注册的话会改回来，可以重新建联。</span>
          <RecheckButton ids={[c.id]} />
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
