import { useCallback, useEffect, useState } from 'react'
import type { CreatorsMeta, CreatorView, TemplateView } from '../../../../preload/api'
import { Modal } from '../../ui'
import { AiStatus } from './AiStatus'
import { ChecklistPanel } from './ChecklistPanel'
import { CreatorEditor } from './CreatorEditor'
import { askText } from '../../ask-text'
import { phoneText, useFlowAction } from './flow-ui'
import { IntentNote } from './IntentNote'
import { StageActions } from './StageActions'
import { WhyPanel } from './WhyPanel'
import { STAGE, stageIs } from '../../../../core/stages'

/** 从「产品图片」素材里选一条，走发件箱发送（任何阶段都能发） */
export function ProductImagesButton(props: { creator: CreatorView; run: ReturnType<typeof useFlowAction>['run']; busy: boolean }): React.JSX.Element | null {
  const [list, setList] = useState<TemplateView[]>([])
  const [pick, setPick] = useState<number | ''>('')
  useEffect(() => {
    void window.api.templates.list().then((all) => setList(all.filter((t) => t.purpose === 'product_images' && t.enabled)))
  }, [])
  // 0.7.0：手动发产品图不限阶段（AI 自动发仍只在产品讲解之前）
  if (props.creator.blacklisted || props.creator.phonePending) return null
  return (
    <span className="inline">
      <select value={pick} onChange={(e) => setPick(e.target.value ? Number(e.target.value) : '')} aria-label="选择产品图片素材">
        <option value="">{list.length ? '选择产品图片素材' : '素材库里没有「产品图片」素材'}</option>
        {list.map((t) => <option key={t.id} value={t.id}>{t.code} {t.name}</option>)}
      </select>
      <button type="button" className="button secondary" disabled={props.busy || pick === ''} onClick={() => pick !== '' && props.run({ kind: 'productImages', id: props.creator.id, templateId: pick })}>
        发产品图
      </button>
    </span>
  )
}

/** 嵌在页面里显示（「待办」页右边）时用的外框 */
function Inline(props: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }): React.JSX.Element {
  return (
    <section className="detail-inline" aria-label={props.title}>
      <h2 className="detail-title">{props.title}</h2>
      {props.children}
    </section>
  )
}

/**
 * 达人详情：资料清单、关口操作、意向、为什么、AI 状态（人工参与 / 暂停）、骗子、忽略此号码。
 * 达人页里是弹窗；「待办」页里 inline 嵌在右边（extra 放在下面：选素材发送、AI 记录）。
 */
export function CreatorDetail(props: { meta: CreatorsMeta; creator: CreatorView; onClose: () => void; inline?: boolean; extra?: React.ReactNode; actions?: React.ReactNode }): React.JSX.Element {
  const Frame = props.inline ? Inline : Modal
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

  if (!c) return <Frame title="达人" onClose={props.onClose}><p className="muted">这位达人已被删除。</p></Frame>

  return (
    <Frame title={`${c.name ?? '达人'} ${phoneText(c.phone)}`} onClose={props.onClose} wide>
      {c.phonePending && <div className="banner" role="status">号码待解析：对方只显示为 LID，暂时换算不出手机号。换算出来后会自动合并（消息和阶段记录一起），在此之前不会给 TA 发消息。</div>}
      {c.scammer && <div className="banner banner-severe" role="alert">已标记为骗子：{c.blacklistReason}</div>}
      <div className="toolbar wrap">
        <span className="tag tag-stage">{c.stage}</span>
        {c.coopType && <span className="tag">{c.coopType}</span>}
        {c.source && <span className="tag">来源：{c.source}</span>}
        {c.fromHistory && <span className="tag">历史数据（未纳入自动流程）</span>}
        <AiStatus creator={c} run={run} busy={busy} />
        <span className="spacer" />
        {props.actions}
        <button type="button" className="button secondary" onClick={() => setEditing(true)}>编辑资料</button>
      </div>
      <div className="detail-grid">
        <div className="stack">
          <ChecklistPanel key={`check-${c.id}-${c.updatedAt ?? 0}`} creator={c} run={run} busy={busy} runError={error} onSaved={refresh} />
          <StageActions key={`${c.id}-${c.stage}`} creator={c} run={run} busy={busy} />
          <IntentNote key={`intent-${c.id}-${c.intentUpdatedAt ?? 0}`} creator={c} run={run} busy={busy} />
          <div className="toolbar wrap">
            <ProductImagesButton creator={c} run={run} busy={busy} />
            <label className="inline">
              改阶段
              <select
                value={c.stage}
                onChange={async (e) => {
                  const stage = e.target.value
                  const reason = await askText(`把阶段改为「${stage}」的原因（可不填）`, false)
                  if (reason === null) return
                  let recontactOn: string | null = null
                  if (stage === STAGE.notNow) {
                    const d = await askText('再联系日期（YYYY-MM-DD，留空 = 按设置的默认天数）', false)
                    if (d === null) return
                    recontactOn = d.trim() || null
                  }
                  run({ kind: 'setStage', id: c.id, stage, reason, recontactOn })
                }}
              >
                {props.meta.stages.map((s) => <option key={s}>{s}</option>)}
              </select>
            </label>
          </div>
          <div className="toolbar wrap danger-zone">
            {c.stage !== STAGE.refused && !c.scammer && (
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={async () => {
                  const note = await askText('明确拒绝：取消全部待发任务，之后不再给 TA 发任何自动消息（不进黑名单，可撤销）。说明（可不填）', false)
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
                onClick={async () => {
                  const reason = await askText('标记为骗子的原因（阶段改为不符合要求、加入黑名单、取消全部待发任务）')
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
              onClick={async () => {
                const note = await askText('忽略此号码（例如朋友、同事）：取消待发任务、删除记录、以后不再建档。备注（可不填）', false)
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
      {props.extra}
      {editing && <CreatorEditor meta={props.meta} creator={c} onClose={() => { setEditing(false); refresh() }} />}
    </Frame>
  )
}
