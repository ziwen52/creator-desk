import { useState } from 'react'
import type { CreatorView, FlowAction } from '../../../../preload/api'
import { promptText } from './flow-ui'

const ADVANCE: Record<string, string> = { 已回复: '有意向', 有意向: '资料收集中', 产品讲解: '待下单' }

/** 按当前阶段显示的操作：关口审核、手动推进、已下单、反馈、完成。关口只能由我点「通过」。 */
export function StageActions(props: { creator: CreatorView; run: (a: FlowAction, confirmText?: string) => void; busy: boolean }): React.JSX.Element | null {
  const c = props.creator
  const { run, busy } = props
  const [policy, setPolicy] = useState(c.policy ?? '')
  const [orderNo, setOrderNo] = useState('')
  const [eta, setEta] = useState('')
  const [videoUrl, setVideoUrl] = useState(c.videoUrl ?? '')
  const unqualified = (): void => {
    const note = promptText('不符合要求的说明（可不填）', false)
    if (note !== null) run({ kind: 'rejectUnqualified', id: c.id, note })
  }
  const next = ADVANCE[c.stage]

  switch (c.stage) {
    case '资料收集中':
      return (
        <div className="toolbar">
          <span className="muted">在对话里核对亚马逊主页和 TK 账号，填进上面的资料清单后点：</span>
          <button type="button" className="button" disabled={busy} onClick={() => run({ kind: 'markInfoReceived', id: c.id })}>资料已收到 → 待定政策</button>
        </div>
      )
    case '待验证视频':
      return (
        <div className="toolbar">
          <span className="muted">在对话里看到对方发来的验证视频后点：</span>
          <button type="button" className="button" disabled={busy} onClick={() => run({ kind: 'markVideoReceived', id: c.id })}>已收到验证视频 → 待审核视频</button>
        </div>
      )
    case '已收货':
      return c.coopType === '私下反馈' ? (
        <div className="toolbar"><span className="muted">收到反馈后，在对话页把那条消息标为「反馈」。</span></div>
      ) : (
        <div className="toolbar wrap">
          <span className="muted">看到视频发布后填链接（可不填）点：</span>
          <input placeholder="TikTok 视频链接" value={videoUrl} onChange={(e) => setVideoUrl(e.target.value)} aria-label="TikTok 视频链接" />
          <button type="button" className="button" disabled={busy} onClick={() => run({ kind: 'markVideoPublished', id: c.id, url: videoUrl })}>视频已发布</button>
        </div>
      )
    case '待定政策':
      return (
        <div className="gate">
          <strong>关口：待定政策</strong>
          <label className="field">
            <span>合作政策（我填的一段文字）</span>
            <textarea rows={3} value={policy} onChange={(e) => setPolicy(e.target.value)} />
          </label>
          <div className="toolbar">
            <button type="button" className="button" disabled={busy || !policy.trim()} onClick={() => run({ kind: 'approvePolicy', id: c.id, policy })}>通过 → 待验证视频</button>
            <button type="button" className="button danger" disabled={busy} onClick={unqualified}>不符合要求</button>
          </div>
        </div>
      )
    case '待审核视频':
      return (
        <div className="gate">
          <strong>关口：待审核视频</strong>
          <span className="muted">程序不分析视频内容，请在对话里查看对方发来的视频。</span>
          <div className="toolbar">
            <button type="button" className="button" disabled={busy} onClick={() => run({ kind: 'reviewVideo', id: c.id, pass: true, note: '' })}>通过 → 待填表</button>
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() => {
                const note = promptText('打回原因（会记录下来）')
                if (note) run({ kind: 'reviewVideo', id: c.id, pass: false, note })
              }}
            >
              打回
            </button>
            <button type="button" className="button danger" disabled={busy} onClick={unqualified}>不符合要求</button>
          </div>
        </div>
      )
    case '待填表':
      return (
        <div className="toolbar">
          <span className="muted">达人填好表后，核对无误点：</span>
          <button type="button" className="button" disabled={busy} onClick={() => run({ kind: 'markFormFilled', id: c.id })}>已填表</button>
        </div>
      )
    case '待确认填表':
      return (
        <div className="gate">
          <strong>关口：待确认填表</strong>
          <div className="toolbar">
            <button type="button" className="button" disabled={busy} onClick={() => run({ kind: 'confirmForm', id: c.id, pass: true, note: '' })}>通过 → 产品讲解</button>
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() => {
                const note = promptText('打回原因（可不填）', false)
                if (note !== null) run({ kind: 'confirmForm', id: c.id, pass: false, note })
              }}
            >
              打回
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
