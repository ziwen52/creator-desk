/**
 * 助手栏的紧凑「清单」行（0.7.0）：四项各一个小标记，默认只占一行；点一项展开「通过 / 打回 / 跳过」和字段输入，
 * 不用切到待办或达人页。规则和详情页的合作清单一样（任何阶段都能操作，沟通中通过一项自动进入合作准备中）。
 */
import { useState } from 'react'
import type { CreatorView, FlowAction, ReceivedItemName } from '../../../../preload/api'
import { errorText } from '../../ui'

type Key = ReceivedItemName | 'policy'
const LABELS: Record<Key, string> = { profile: '资料', policy: '政策', video: '视频', form: '填表' }
const DONE = ['通过', '跳过', '已定']
const EMPTY = ['未收到', '未填', '未定']

function statusOf(c: CreatorView, k: Key): string {
  if (k === 'policy') return c.policy?.trim() ? '已定' : '未定'
  return k === 'profile' ? c.profileStatus : k === 'video' ? c.videoStatus : c.formStatus
}

const mark = (s: string): string => (DONE.includes(s) ? '✓' : EMPTY.includes(s) ? '○' : '!')

function Fields(props: { c: CreatorView; k: Key; busy: boolean; save: (p: Promise<unknown>) => void }): React.JSX.Element | null {
  const { c, k } = props
  const [a, setA] = useState(k === 'policy' ? (c.policy ?? '') : (c.amazonUrl ?? ''))
  const [b, setB] = useState(c.tkAccount ?? '')
  if (k === 'policy') {
    return (
      <div className="as-ask">
        <input className="as-input" value={a} onChange={(e) => setA(e.target.value)} placeholder="合作政策" aria-label="合作政策" />
        <button type="button" className="as-btn" disabled={props.busy || !a.trim() || a.trim() === (c.policy ?? '').trim()} onClick={() => props.save(window.api.flow.action({ kind: 'setPolicy', id: c.id, policy: a }))}>保存</button>
      </div>
    )
  }
  if (k !== 'profile') return null
  const dirty = a.trim() !== (c.amazonUrl ?? '') || b.trim() !== (c.tkAccount ?? '')
  return (
    <div className="as-ask-more">
      <input className="as-input" value={a} onChange={(e) => setA(e.target.value)} placeholder="亚马逊主页 https://…" aria-label="亚马逊主页" />
      <div className="as-ask">
        <input className="as-input" value={b} onChange={(e) => setB(e.target.value)} placeholder="TK 账号 @用户名" aria-label="TK 账号" />
        <button type="button" className="as-btn" disabled={props.busy || !dirty} onClick={() => props.save(window.api.creators.update([c.id], { amazonUrl: a.trim() || null, tkAccount: b.trim() || null }))}>保存</button>
      </div>
    </div>
  )
}

export function AssistantChecklist(props: { creator: CreatorView; onDone: () => void }): React.JSX.Element {
  const c = props.creator
  const [open, setOpen] = useState<Key | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** 正在填原因的操作（栏内输入：WhatsApp 页左边是原生窗口，弹窗会被盖住） */
  const [asking, setAsking] = useState<{ item: ReceivedItemName; kind: 'itemReject' | 'itemSkip' } | null>(null)
  const [reason, setReason] = useState('')
  const save = (p: Promise<unknown>): void => {
    setBusy(true)
    setError(null)
    p.then(props.onDone)
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false))
  }
  const run = (a: FlowAction): void => save(window.api.flow.action(a))
  const ask = (item: ReceivedItemName, kind: 'itemReject' | 'itemSkip'): void => {
    setReason('')
    setError(null)
    setAsking({ item, kind })
  }
  const submit = (): void => {
    if (!asking) return
    if (!reason.trim()) return setError('需要填写原因')
    run({ kind: asking.kind, id: c.id, item: asking.item, reason: reason.trim() })
    setAsking(null)
  }
  const s = open ? statusOf(c, open) : ''
  return (
    <section className="as-block as-check" aria-label="清单">
      <div className="as-row">
        <span className="muted as-small">清单</span>
        {(['profile', 'policy', 'video', 'form'] as const).map((k) => {
          const st = statusOf(c, k)
          return (
            <button key={k} type="button" className={`as-mark${open === k ? ' on' : ''}${mark(st) === '!' ? ' warn' : ''}`} title={`${LABELS[k]}：${st}`} aria-expanded={open === k} onClick={() => { setOpen(open === k ? null : k); setAsking(null) }}>
              {mark(st)} {LABELS[k]}
            </button>
          )
        })}
      </div>
      {open && (
        <div className="as-ask-more">
          <div className="as-small">{LABELS[open]}：{s}</div>
          <Fields key={`${open}-${c.updatedAt ?? 0}`} c={c} k={open} busy={busy} save={save} />
          {asking && (
            <form className="as-ask" onSubmit={(e) => { e.preventDefault(); submit() }}>
              <input className="as-input" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder={asking.kind === 'itemReject' ? '打回原因（会记录下来）' : '跳过的原因（会记录下来）'} aria-label="原因" />
              <button type="submit" className="as-btn primary" disabled={busy}>确定{asking.kind === 'itemReject' ? '打回' : '跳过'}</button>
              <button type="button" className="as-btn" onClick={() => setAsking(null)}>取消</button>
            </form>
          )}
          {open !== 'policy' && !asking && (
            <div className="as-actions">
              {!DONE.includes(s) && <button type="button" className="as-btn primary" disabled={busy} onClick={() => run({ kind: 'itemApprove', id: c.id, item: open })}>通过</button>}
              {(s === '待审核' || s === '待核对') && <button type="button" className="as-btn" disabled={busy} onClick={() => ask(open, 'itemReject')}>打回</button>}
              {!DONE.includes(s) && <button type="button" className="as-btn" disabled={busy} onClick={() => ask(open, 'itemSkip')}>跳过</button>}
            </div>
          )}
        </div>
      )}
      {error && <div className="error as-small" role="alert">没有成功：{error}</div>}
    </section>
  )
}
