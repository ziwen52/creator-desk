import { useCallback, useEffect, useState } from 'react'
import type { CreatorsMeta, CreatorView, TemplateView } from '../../../../preload/api'
import { fmtTime, Modal } from '../../ui'
import { ChecklistForm } from './ChecklistForm'
import { CreatorEditor } from './CreatorEditor'
import { phoneText, promptText, useFlowAction } from './flow-ui'
import { IntentForm } from './IntentForm'
import { StageActions } from './StageActions'
import { WhyPanel } from './WhyPanel'

const STAGES_BEFORE_EXPLAIN = ['未联系', '已建联', '已回复', '有意向', '资料收集中', '待定政策', '待验证视频', '待审核视频', '待填表', '待确认填表']

/** 产品讲解之前：从「产品图片」话术里选一条，走发件箱发送 */
export function ProductImagesButton(props: { creator: CreatorView; run: ReturnType<typeof useFlowAction>['run']; busy: boolean }): React.JSX.Element | null {
  const [list, setList] = useState<TemplateView[]>([])
  const [pick, setPick] = useState<number | ''>('')
  useEffect(() => {
    void window.api.templates.list().then((all) => setList(all.filter((t) => t.purpose === 'product_images' && t.enabled)))
  }, [])
  if (!STAGES_BEFORE_EXPLAIN.includes(props.creator.stage) || props.creator.blacklisted) return null
  return (
    <span className="inline">
      <select value={pick} onChange={(e) => setPick(e.target.value ? Number(e.target.value) : '')} aria-label="选择产品图片话术">
        <option value="">{list.length ? '选择产品图片话术' : '话术库里没有「产品图片」话术'}</option>
        {list.map((t) => <option key={t.id} value={t.id}>{t.code} {t.name}</option>)}
      </select>
      <button type="button" className="button secondary" disabled={props.busy || pick === ''} onClick={() => pick !== '' && props.run({ kind: 'productImages', id: props.creator.id, templateId: pick })}>
        发产品图
      </button>
    </span>
  )
}

/** 达人详情：资料清单、关口操作、意向、为什么、人工接管、骗子、忽略此号码。 */
export function CreatorDetail(props: { meta: CreatorsMeta; creator: CreatorView; onClose: () => void }): React.JSX.Element {
  const [c, setC] = useState<CreatorView | null>(props.creator)
  const [version, setVersion] = useState(0)
  const [editing, setEditing] = useState(false)
  const refresh = useCallback(() => {
    void window.api.creators.list({ search: props.creator.phone }).then((rows) => {
      setC(rows.find((r) => r.id === props.creator.id) ?? null)
      setVersion((v) => v + 1)
    })
  }, [props.creator.id, props.creator.phone])
  useEffect(() => window.api.creators.onChanged(refresh), [refresh])
  const { run, busy, error } = useFlowAction((updated) => {
    if (updated === null) props.onClose()
    else refresh()
  })

  if (!c) return <Modal title="达人" onClose={props.onClose}><p className="muted">这位达人已被删除。</p></Modal>
  const now = Date.now()
  const takeover = c.takeoverUntil !== null && c.takeoverUntil > now
  const check = (ok: boolean, label: string, value?: string | null) => (
    <li className={ok ? 'ok' : 'missing'}>{ok ? '✓' : '○'} {label}{value ? `：${value}` : ''}</li>
  )

  return (
    <Modal title={`${c.name ?? '达人'} ${phoneText(c.phone)}`} onClose={props.onClose} wide>
      {c.phonePending && <div className="banner" role="status">号码待解析：对方只显示为 LID，暂时换算不出手机号。换算出来后会自动合并（消息和阶段记录一起），在此之前不会给 TA 发消息。</div>}
      {c.scammer && <div className="banner banner-severe" role="alert">已标记为骗子：{c.blacklistReason}</div>}
      <div className="toolbar wrap">
        <span className="tag tag-stage">{c.stage}</span>
        {c.coopType && <span className="tag">{c.coopType}</span>}
        {c.source && <span className="tag">来源：{c.source}</span>}
        {c.fromHistory && <span className="tag">历史数据（未纳入自动流程）</span>}
        {takeover && (
          <span className="tag tag-amber">
            人工接管到 {c.takeoverUntil! > now + 3650 * 86_400_000 ? '永久' : fmtTime(c.takeoverUntil)}
            <button type="button" className="link-button" onClick={() => run({ kind: 'endTakeover', id: c.id })}>结束接管</button>
          </span>
        )}
        <span className="spacer" />
        <button type="button" className="button secondary" onClick={() => setEditing(true)}>编辑资料</button>
      </div>
      <div className="detail-grid">
        <div className="stack">
          <section>
            <h3>资料清单</h3>
            <ul className="checklist">
              {check(!!c.amazonUrl, '亚马逊主页', c.amazonUrl)}
              {check(!!c.tkAccount, 'TK 账号', c.tkAccount)}
              {check(!!c.policy, '合作政策', c.policy)}
              {check(c.videoReview === '通过', '验证视频', c.videoReceivedAt ? `${fmtTime(c.videoReceivedAt)} 收到，${c.videoReview ?? '待审核'}${c.videoReviewNote ? `（${c.videoReviewNote}）` : ''}` : '未收到')}
              {check(c.formConfirmed, '填表', c.formConfirmed ? '已确认' : '未确认')}
            </ul>
            <ChecklistForm key={`check-${c.id}-${c.amazonUrl ?? ''}-${c.tkAccount ?? ''}`} creator={c} onSaved={refresh} />
          </section>
          <StageActions key={`${c.id}-${c.stage}`} creator={c} run={run} busy={busy} />
          <IntentForm key={`intent-${c.id}-${c.intentUpdatedAt ?? 0}`} creator={c} run={run} busy={busy} />
          <div className="toolbar wrap">
            <ProductImagesButton creator={c} run={run} busy={busy} />
            <label className="inline">
              改阶段
              <select
                value={c.stage}
                onChange={(e) => {
                  const reason = promptText(`把阶段改为「${e.target.value}」的原因（可不填）`, false)
                  if (reason !== null) run({ kind: 'setStage', id: c.id, stage: e.target.value, reason })
                }}
              >
                {props.meta.stages.map((s) => <option key={s}>{s}</option>)}
              </select>
            </label>
          </div>
          <div className="toolbar wrap danger-zone">
            {c.stage !== '明确拒绝' && !c.scammer && (
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() => {
                  const note = promptText('明确拒绝：取消全部待发任务，之后不再给 TA 发任何自动消息（不进黑名单，可撤销）。说明（可不填）', false)
                  if (note !== null) run({ kind: 'refuse', id: c.id, note })
                }}
              >
                明确拒绝
              </button>
            )}
            {c.scammer ? (
              <button type="button" className="button secondary" disabled={busy} onClick={() => run({ kind: 'unmarkScammer', id: c.id }, '撤销骗子标记（同时移出黑名单）？')}>撤销骗子标记</button>
            ) : (
              <button
                type="button"
                className="button danger"
                disabled={busy}
                onClick={() => {
                  const reason = promptText('标记为骗子的原因（阶段改为不符合要求、加入黑名单、取消全部待发任务）')
                  if (reason) run({ kind: 'markScammer', id: c.id, reason })
                }}
              >
                标记为骗子
              </button>
            )}
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() => {
                const note = promptText('忽略此号码（例如朋友、同事）：取消待发任务、删除记录、以后不再建档。备注（可不填）', false)
                if (note !== null) run({ kind: 'ignore', id: c.id, note: note || null })
              }}
            >
              忽略此号码
            </button>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
        </div>
        <WhyPanel creatorId={c.id} version={version} run={run} />
      </div>
      {editing && <CreatorEditor meta={props.meta} creator={c} onClose={() => { setEditing(false); refresh() }} />}
    </Modal>
  )
}
