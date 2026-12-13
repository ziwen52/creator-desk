import { useEffect, useState } from 'react'
import type { FlowAction, WhyViewData } from '../../../../preload/api'
import { errorText, fmtTime } from '../../ui'
import { fmtDuration } from './flow-ui'

const KIND_LABELS: Record<WhyViewData['recent'][number]['kind'], string> = {
  stage: '阶段',
  intent: '意向',
  review: '审核',
  checklist: '资料',
  takeover: '接管',
  scammer: '骗子',
  enroll: '纳入',
  undo: '撤销',
  merge: '号码合并'
}

/** 「为什么」：当前阶段和停留时长、还缺什么、意向、下一步、不会自动发送的原因、最近 10 条记录（自动推进可一键撤销）。 */
export function WhyPanel(props: { creatorId: number; version: number; run: (a: FlowAction, confirmText?: string) => void }): React.JSX.Element {
  const [why, setWhy] = useState<WhyViewData | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    window.api.flow
      .why(props.creatorId)
      .then(setWhy)
      .catch((e: unknown) => setError(errorText(e)))
  }, [props.creatorId, props.version])
  if (error) return <p className="error">{error}</p>
  if (!why) return <p className="muted">加载中…</p>
  const i = why.intent
  return (
    <section className="why" aria-label="为什么">
      <h3>为什么</h3>
      <dl className="info">
        <dt>当前阶段</dt>
        <dd>
          {why.stage}（已停留 {fmtDuration(why.stayMs)}）
        </dd>
        <dt>合作清单</dt>
        <dd>
          <ul className="compact">
            {why.checklist.map((s) => (
              <li key={s.item}>
                {s.label}：{s.status}
                {s.at ? `（${fmtTime(s.at)}）` : ''}
                {s.note && s.item !== 'policy' ? ` · ${s.note}` : ''}
              </li>
            ))}
          </ul>
        </dd>
        <dt>意向</dt>
        <dd>
          {i.value ? `${i.value}（${i.source ?? '手动'}${i.updatedAt ? `，${fmtTime(i.updatedAt)}` : ''}）` : '未填'}
          {i.products ? `；感兴趣的产品：${i.products}` : ''}
          {i.recontactOn ? `；再联系日期：${i.recontactOn}` : ''}
          {i.reason ? `；理由：${i.reason}` : ''}
        </dd>
        <dt>下一步</dt>
        <dd>
          {why.next ? (
            <>
              {why.next.label}，{why.next.queued ? '已在发件箱等待发送' : `计划 ${fmtTime(why.next.at)}`}
              <div className="muted">依据规则：{why.next.rule}</div>
            </>
          ) : (
            (why.note ?? '无')
          )}
        </dd>
        {why.blockers.length > 0 && (
          <>
            <dt>不会自动发送</dt>
            <dd className="warn">{why.blockers.join('；')}</dd>
          </>
        )}
        {why.next && why.note && (
          <>
            <dt>说明</dt>
            <dd>{why.note}</dd>
          </>
        )}
      </dl>
      <h4>最近记录</h4>
      {why.recent.length === 0 && <p className="muted">还没有记录</p>}
      <ul className="compact log">
        {why.recent.map((l) => (
          <li key={l.id} className={l.undoneAt ? 'muted' : undefined}>
            {fmtTime(l.at)} [{KIND_LABELS[l.kind]}] {l.from ? `${l.from} → ` : ''}
            {l.to ?? ''} {l.reason && `（${l.reason}）`} {l.auto ? '· 自动' : '· 手动'}
            {l.undoneAt && ' · 已撤销'}
            {l.undoable && (
              <button type="button" className="link-button" onClick={() => props.run({ kind: 'undo', logId: l.id }, '撤销这条自动推进？')}>
                撤销
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
