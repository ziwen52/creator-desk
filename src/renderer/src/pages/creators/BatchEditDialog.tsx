import { useState } from 'react'
import type { CreatorPatchView, CreatorsMeta } from '../../../../preload/api'
import { errorText, Modal } from '../../ui'

type Field = 'brand' | 'coopType' | 'stage' | 'country' | 'blacklisted' | 'fromHistory' | 'takeover'
const FIELDS: { value: Field; label: string }[] = [
  { value: 'brand', label: '品牌' },
  { value: 'coopType', label: '合作类型' },
  { value: 'stage', label: '合作阶段' },
  { value: 'country', label: '国家' },
  { value: 'blacklisted', label: '黑名单' },
  { value: 'fromHistory', label: '来自历史数据' },
  { value: 'takeover', label: '人工接管' }
]
const HOURS = [1, 4, 24, 72, 168]

/** 批量修改选中达人的一个字段。 */
export function BatchEditDialog(props: { meta: CreatorsMeta; ids: number[]; onClose: () => void; onDone: (msg: string) => void }): React.JSX.Element {
  const [field, setField] = useState<Field>('brand')
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)

  const patch = (): CreatorPatchView | null => {
    switch (field) {
      case 'brand':
      case 'coopType':
      case 'country':
        return { [field]: value.trim() || null }
      case 'stage':
        return value ? { stage: value } : null
      case 'blacklisted':
      case 'fromHistory':
        return value ? { [field]: value === 'yes' } : null
      case 'takeover':
        return value === '' ? null : { takeoverUntil: value === '0' ? null : Date.now() + Number(value) * 3_600_000 }
    }
  }

  const save = (): void => {
    const p = patch()
    if (!p) return setError('请选择要改成什么')
    window.api.creators
      .update(props.ids, p)
      .then((n) => props.onDone(`已修改 ${n} 个达人的「${FIELDS.find((f) => f.value === field)!.label}」`))
      .catch((e: unknown) => setError(errorText(e)))
  }

  const options = (list: string[]): React.JSX.Element => (
    <select value={value} onChange={(e) => setValue(e.target.value)} aria-label="新的值">
      <option value="">请选择</option>
      {list.map((s) => <option key={s}>{s}</option>)}
    </select>
  )

  return (
    <Modal title={`批量修改 ${props.ids.length} 个达人`} onClose={props.onClose}>
      <div className="stack">
        <label className="field">
          <span>要改的字段</span>
          <select value={field} onChange={(e) => { setField(e.target.value as Field); setValue('') }}>
            {FIELDS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
        </label>
        <div className="field">
          <span>改成</span>
          {field === 'stage' && options(props.meta.stages)}
          {(field === 'brand' || field === 'coopType' || field === 'country') && (
            <>
              <input list={`batch-${field}`} value={value} onChange={(e) => setValue(e.target.value)} placeholder="留空 = 清空" aria-label="新的值" />
              <datalist id={`batch-${field}`}>
                {(field === 'brand' ? props.meta.brands : field === 'coopType' ? props.meta.coopTypes : []).map((s) => <option key={s} value={s} />)}
              </datalist>
            </>
          )}
          {(field === 'blacklisted' || field === 'fromHistory') && (
            <select value={value} onChange={(e) => setValue(e.target.value)} aria-label="新的值">
              <option value="">请选择</option>
              <option value="yes">是</option>
              <option value="no">否</option>
            </select>
          )}
          {field === 'takeover' && (
            <select value={value} onChange={(e) => setValue(e.target.value)} aria-label="接管时长">
              <option value="">请选择</option>
              {HOURS.map((h) => <option key={h} value={h}>{h < 24 ? `${h} 小时` : `${h / 24} 天`}</option>)}
              <option value="0">取消人工接管</option>
            </select>
          )}
        </div>
        {field === 'fromHistory' && <p className="muted">「来自历史数据」的达人不会收到任何自动消息。M3 流程引擎上线后再决定是否纳入自动跟进。</p>}
        <div className="toolbar">
          <button type="button" className="button" onClick={save}>保存</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
      </div>
    </Modal>
  )
}
