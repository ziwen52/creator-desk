import { useState } from 'react'
import type { PurposeName, TemplateInputView, TemplateView } from '../../../../preload/api'
import { errorText, fileBytes, Modal, MultiPick, TextField, Thumb } from '../../ui'

const PURPOSE_LABELS: Record<Exclude<PurposeName, 'followup'>, string> = {
  opener: '开场白',
  nudge: '停留提醒',
  ask_info: '索取资料',
  ask_video: '索取验证视频',
  form_link: '发送填表链接',
  product_images: '产品图片',
  recontact: '再次联系'
}
export const purposeText = (p: PurposeName, round: number | null): string => (p === 'followup' ? `第 ${round ?? 2} 轮跟进` : PURPOSE_LABELS[p])

/** 用途下拉框的选项（跟进带轮次，写成 followup:N） */
export const PURPOSE_OPTIONS: string[] = ['opener', ...[2, 3, 4, 5, 6].map((r) => `followup:${r}`), 'nudge', 'ask_info', 'ask_video', 'form_link', 'product_images', 'recontact']
export const purposeOptionText = (o: string): string => {
  const [p, r] = o.split(':')
  return purposeText(p as PurposeName, r ? Number(r) : null)
}

const MAX_IMAGES = 5

/** 图片选择：保存成文件，返回文件名列表 */
export function ImagePicker(props: { value: string[]; max: number; onChange: (v: string[]) => void; onError: (e: string) => void }): React.JSX.Element {
  const add = (files: FileList | null): void => {
    const list = [...(files ?? [])].slice(0, props.max - props.value.length)
    Promise.all(list.map(async (f) => window.api.images.save(await fileBytes(f))))
      .then((names) => props.onChange([...props.value, ...names.filter((n) => !props.value.includes(n))]))
      .catch((e: unknown) => props.onError(errorText(e)))
  }
  return (
    <div className="field">
      <span>图片（最多 {props.max} 张）</span>
      <div className="thumbs">
        {props.value.map((n) => <Thumb key={n} name={n} onRemove={() => props.onChange(props.value.filter((x) => x !== n))} />)}
      </div>
      {props.value.length < props.max && <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple onChange={(e) => add(e.target.files)} />}
    </div>
  )
}

/** 新增 / 编辑话术：编号、名称、用途、适用阶段、适用品牌、文字、图片、启用。 */
export function TemplateEditor(props: {
  item: TemplateView | null
  stages: string[]
  brands: string[]
  variables: string[]
  onClose: (msg?: string) => void
}): React.JSX.Element {
  const t = props.item
  const [form, setForm] = useState<TemplateInputView>({
    name: t?.name ?? '',
    purpose: t?.purpose ?? 'opener',
    round: t?.round ?? null,
    stages: t?.stages ?? [],
    brands: t?.brands ?? [],
    body: t?.body ?? '',
    images: t?.images ?? [],
    enabled: t?.enabled ?? true
  })
  const [error, setError] = useState<string | null>(null)
  const set = <K extends keyof TemplateInputView>(k: K, v: TemplateInputView[K]): void => setForm((f) => ({ ...f, [k]: v }))
  const purposeValue = form.purpose === 'followup' ? `followup:${form.round ?? 2}` : form.purpose

  const save = (): void => {
    window.api.templates
      .save(t?.id ?? null, form)
      .then((saved) => props.onClose(`已保存话术 ${saved.code}`))
      .catch((e: unknown) => setError(errorText(e)))
  }

  return (
    <Modal title={t ? `编辑话术 ${t.code}` : '新增话术'} onClose={() => props.onClose()} wide>
      <div className="form-grid">
        <TextField label="名称" value={form.name} onChange={(v) => set('name', v ?? '')} />
        <label className="field">
          <span>用途</span>
          <select
            value={purposeValue}
            onChange={(e) => {
              const [p, r] = e.target.value.split(':')
              setForm((f) => ({ ...f, purpose: p as PurposeName, round: r ? Number(r) : null }))
            }}
          >
            {PURPOSE_OPTIONS.map((o) => <option key={o} value={o}>{purposeOptionText(o)}</option>)}
          </select>
        </label>
        <div className="span-2">
          <MultiPick label="适用阶段" options={props.stages} value={form.stages} onChange={(v) => set('stages', v)} emptyHint="不选 = 全部阶段" />
        </div>
        <div className="span-2">
          <MultiPick label="适用品牌" options={props.brands} value={form.brands} onChange={(v) => set('brands', v)} emptyHint="不选 = 全部品牌" />
        </div>
        <div className="span-2">
          <TextField label="文字" multiline value={form.body} onChange={(v) => set('body', v ?? '')} />
          <p className="muted">
            可用变量：{props.variables.map((v) => `{${v}}`).join(' ')}。不能要求评价 / 好评，不能提退款 / 返现。
          </p>
        </div>
        <div className="span-2">
          <ImagePicker value={form.images} max={MAX_IMAGES} onChange={(v) => set('images', v)} onError={setError} />
        </div>
        <label className="check">
          <input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} />
          启用
        </label>
      </div>
      <div className="toolbar">
        <button type="button" className="button" onClick={save}>保存</button>
        {error && <span className="error" role="alert">{error}</span>}
      </div>
    </Modal>
  )
}
