import { useEffect, useState } from 'react'
import type { CreatorsMeta, CreatorView, TemplateView } from '../../../../preload/api'
import { askText } from '../../ask-text'
import type { useFlowAction } from './flow-ui'
import { STAGE } from '../../../../core/stages'

type Run = ReturnType<typeof useFlowAction>['run']

/** 从「产品图片」素材里选一条，走发件箱发送（任何阶段都能发） */
function ProductImagesButton(props: { creator: CreatorView; run: Run; busy: boolean }): React.JSX.Element | null {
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

/** 不常用的操作：发产品图、改阶段、明确拒绝、标记骗子、忽略此号码（达人页弹窗和待办详情共用） */
export function MoreActions(props: { meta: CreatorsMeta; creator: CreatorView; run: Run; busy: boolean }): React.JSX.Element {
  const { creator: c, run, busy } = props
  return (
    <>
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
    </>
  )
}
