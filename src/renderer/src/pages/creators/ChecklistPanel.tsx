import { useState } from 'react'
import type { CreatorView, FlowAction, ReceivedItemName } from '../../../../preload/api'
import { errorText, fmtTime } from '../../ui'
import { askText } from '../../ask-text'
import { STAGE } from '../../../../core/stages'

/**
 * 合作清单（详情页）：亚马逊主页 + TK 账号、合作政策、验证视频、报名填表。顺序不限。
 * 「已收到」由我点（M4 起由 AI 判断）；通过、打回、跳过只能由我点。0.7.0 起任何阶段都能操作，「未收到」也能直接通过；
 * 填了亚马逊主页 / TK 账号会自动把资料项变成「待审核」。
 */
type Run = (a: FlowAction, confirmText?: string) => void

const EMPTY: Record<ReceivedItemName, string> = { profile: '未收到', video: '未收到', form: '未填' }
const ARRIVED_LABEL: Record<ReceivedItemName, string> = { profile: '资料已收到', video: '视频已收到', form: '已填表' }
const DONE = ['通过', '跳过', '已定']

/** 还没处理完的项（进入产品讲解前确认用） */
export function unfinished(c: CreatorView): string[] {
  const rows: [string, string][] = [
    ['亚马逊主页', c.profileStatus],
    ['合作政策', c.policy?.trim() ? '已定' : '未定'],
    ['验证视频', c.videoStatus],
    ['报名填表', c.formStatus]
  ]
  return rows.filter(([, s]) => !DONE.includes(s)).map(([l, s]) => `${l}（${s}）`)
}

function ItemButtons(props: { c: CreatorView; item: ReceivedItemName; status: string; run: Run; busy: boolean }): React.JSX.Element | null {
  const { c, item, status, run, busy } = props
  const ask = async (title: string, kind: 'itemReject' | 'itemSkip'): Promise<void> => {
    const reason = await askText(title)
    if (reason) run({ kind, id: c.id, item, reason })
  }
  return (
    <span className="toolbar inline-actions">
      {status === EMPTY[item] && <button type="button" className="button small" disabled={busy} onClick={() => run({ kind: 'itemArrived', id: c.id, item })}>{ARRIVED_LABEL[item]}</button>}
      {status !== '通过' && status !== '跳过' && (
        <button type="button" className="button small" disabled={busy} onClick={() => run({ kind: 'itemApprove', id: c.id, item })} title={c.stage === STAGE.talking ? '通过后自动进入合作准备中' : undefined}>通过</button>
      )}
      {(status === '待审核' || status === '待核对') && (
        <>
          <button type="button" className="button small secondary" disabled={busy} onClick={() => void ask('打回原因（会记录下来，状态回到未收到 / 未填）', 'itemReject')}>打回</button>
        </>
      )}
      {status !== '跳过' && status !== '通过' && (
        <button type="button" className="button small secondary" disabled={busy} onClick={() => void ask('跳过的原因（会记录下来）', 'itemSkip')}>跳过</button>
      )}
    </span>
  )
}

function Row(props: { label: string; status: string; at: number | null; note: string | null; children?: React.ReactNode }): React.JSX.Element {
  const done = DONE.includes(props.status)
  return (
    <li className={done ? 'ok' : 'missing'}>
      <div className="toolbar wrap">
        <strong>{done ? '✓' : '○'} {props.label}</strong>
        <span className={`tag${props.status === '待审核' || props.status === '待核对' ? ' tag-amber' : ''}`}>{props.status}</span>
        {props.at && <span className="muted">{fmtTime(props.at)}</span>}
        {props.note && <span className="muted">{props.note}</span>}
      </div>
      {props.children}
    </li>
  )
}

export function ChecklistPanel(props: { creator: CreatorView; run: Run; busy: boolean; runError: string | null; onSaved: () => void }): React.JSX.Element {
  const { creator: c, run, busy } = props
  const [amazonUrl, setAmazonUrl] = useState(c.amazonUrl ?? '')
  const [tkAccount, setTkAccount] = useState(c.tkAccount ?? '')
  const [policy, setPolicy] = useState(c.policy ?? '')
  const [policyShare, setPolicyShare] = useState(c.policyShare ?? '')
  const [error, setError] = useState<string | null>(null)
  const profileDirty = amazonUrl.trim() !== (c.amazonUrl ?? '') || tkAccount.trim() !== (c.tkAccount ?? '')
  const saveProfile = (): void => {
    setError(null)
    window.api.creators
      .update([c.id], { amazonUrl: amazonUrl.trim() || null, tkAccount: tkAccount.trim() || null })
      .then(props.onSaved)
      .catch((e: unknown) => setError(errorText(e)))
  }
  const confirmAi = (): void => {
    window.api.creators
      .update([c.id], { tkAccountAi: false, amazonUrlAi: false })
      .then(props.onSaved)
      .catch((e: unknown) => setError(errorText(e)))
  }
  const saveShare = (): void => {
    window.api.creators
      .update([c.id], { policyShare: policyShare.trim() || null })
      .then(props.onSaved)
      .catch((e: unknown) => setError(errorText(e)))
  }
  return (
    <section>
      <h3>合作清单</h3>
      {c.stage === STAGE.talking && <p className="muted">在「沟通中」通过任意一项会自动进入「合作准备中」。</p>}
      <ul className="checklist">
        <Row label="亚马逊主页 + TK 账号" status={c.profileStatus} at={c.profileAt} note={c.profileNote}>
          <div className="toolbar wrap">
            <input value={amazonUrl} onChange={(e) => setAmazonUrl(e.target.value)} placeholder="亚马逊主页 https://www.amazon.com/shop/…" aria-label="亚马逊主页" />
            <input value={tkAccount} onChange={(e) => setTkAccount(e.target.value)} placeholder="TK 账号 @用户名" aria-label="TK 账号" />
            <button type="button" className="button small secondary" disabled={!profileDirty} onClick={saveProfile}>保存</button>
            <ItemButtons c={c} item="profile" status={c.profileStatus} run={run} busy={busy} />
          </div>
          {(c.tkAccountAi || c.amazonUrlAi) && (
            <div className="toolbar wrap">
              <span className="warn">{[c.amazonUrlAi && '亚马逊主页', c.tkAccountAi && 'TK 账号'].filter(Boolean).join('、')}：AI 提取，待确认</span>
              <button type="button" className="button small secondary" onClick={confirmAi}>确认无误</button>
            </div>
          )}
        </Row>
        <Row label="合作政策" status={c.policy?.trim() ? '已定' : '未定'} at={c.policyAt} note={null}>
          <div className="toolbar wrap">
            <textarea rows={2} value={policy} onChange={(e) => setPolicy(e.target.value)} placeholder="我填的一段文字，任何时候都能改" aria-label="合作政策" />
            <button type="button" className="button small secondary" disabled={busy || policy.trim() === (c.policy ?? '').trim()} onClick={() => run({ kind: 'setPolicy', id: c.id, policy })}>保存政策</button>
          </div>
          <div className="toolbar wrap">
            <textarea rows={2} value={policyShare} onChange={(e) => setPolicyShare(e.target.value)} placeholder="可以告诉达人的部分（AI 写阶段通知时只看得到这里）" aria-label="可以告诉达人" />
            <button type="button" className="button small secondary" disabled={policyShare.trim() === (c.policyShare ?? '').trim()} onClick={saveShare}>保存「可以告诉达人」</button>
          </div>
        </Row>
        <Row label="验证视频" status={c.videoStatus} at={c.videoAt} note={c.videoNote}>
          <span className="muted">程序不分析视频内容，请在对话里查看。</span> <ItemButtons c={c} item="video" status={c.videoStatus} run={run} busy={busy} />
        </Row>
        <Row label="报名填表" status={c.formStatus} at={c.formAt} note={c.formNote}>
          <ItemButtons c={c} item="form" status={c.formStatus} run={run} busy={busy} />
        </Row>
      </ul>
      {(error ?? props.runError) && <p className="error" role="alert">没有成功：{error ?? props.runError}</p>}
    </section>
  )
}
