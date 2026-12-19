import { useEffect, useState } from 'react'
import type { CreatorView, FlowAction, TemplateView } from '../../../../preload/api'
import { PURPOSE_LABELS } from '../templates/TemplateEditor'
import { stageIs } from '../../../../core/stages'

/** 对话页「选素材发送」：我从素材库手动选一条（开场白、产品图片或范例），走发件箱；阶段不变。 */
export function TemplateSendButton(props: { creator: CreatorView; run: (a: FlowAction, confirmText?: string) => void; busy: boolean }): React.JSX.Element | null {
  const [list, setList] = useState<TemplateView[]>([])
  const [pick, setPick] = useState<number | ''>('')
  useEffect(() => {
    void window.api.templates.list().then((all) => setList(all.filter((t) => t.enabled)))
  }, [])
  const c = props.creator
  if (c.blacklisted || c.phonePending || stageIs(c.stage, 'neverSend')) return null
  const chosen = list.find((t) => t.id === pick)
  return (
    <span className="inline">
      <select value={pick} onChange={(e) => setPick(e.target.value ? Number(e.target.value) : '')} aria-label="选择素材">
        <option value="">{list.length ? '选素材' : '素材库里没有可用素材'}</option>
        {list.map((t) => (
          <option key={t.id} value={t.id}>
            {t.code} {t.name}（{PURPOSE_LABELS[t.purpose]}）
          </option>
        ))}
      </select>
      <button
        type="button"
        className="button secondary"
        disabled={props.busy || !chosen}
        onClick={() => chosen && props.run({ kind: 'sendTemplate', id: c.id, templateId: chosen.id }, `把「${chosen.code} ${chosen.name}」发给这位达人（走发件箱）？`)}
      >
        发送
      </button>
    </span>
  )
}
