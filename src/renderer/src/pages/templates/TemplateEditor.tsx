import { useState } from 'react'
import type { PurposeName, TemplateInputView, TemplateView } from '../../../../preload/api'
import { errorText, fileBytes, Modal, MultiPick, TextField, Thumb } from '../../ui'

export const PURPOSE_LABELS: Record<PurposeName, string> = { opener: '开场白', product_images: '产品图片', example: '范例' }
export const PURPOSE_OPTIONS = Object.keys(PURPOSE_LABELS) as PurposeName[]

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

/** 新增 / 编辑素材：编号、名称、用途、适用阶段、适用品牌、文字、图片、启用。 */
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
    purpose: t?.purpose ?? 'example',
    stages: t?.stages ?? [],
    brands: t?.brands ?? [],
    body: t?.body ?? '',
    images: t?.images ?? [],
    enabled: t?.enabled ?? true
  })
  const [error, setError] = useState<string | null>(null)
  const set = <K extends keyof TemplateInputView>(k: K, v: TemplateInputView[K]): void => setForm((f) => ({ ...f, [k]: v }))

  const save = (): void => {
    window.api.templates
      .save(t?.id ?? null, form)
      .then((saved) => props.onClose(`已保存素材 ${saved.code}`))
      .catch((e: unknown) => setError(errorText(e)))
  }

  return (
    <Modal title={t ? `编辑素材 ${t.code}` : '新增素材'} onClose={() => props.onClose()} wide>
      <div className="form-grid">
        <TextField label="名称" value={form.name} onChange={(v) => set('name', v ?? '')} />
        <label className="field">
          <span>用途</span>
          <select value={form.purpose} onChange={(e) => set('purpose', e.target.value as PurposeName)}>
            {PURPOSE_OPTIONS.map((o) => <option key={o} value={o}>{PURPOSE_LABELS[o]}</option>)}
          </select>
        </label>
        <div className="span-2">
          <MultiPick label="适用阶段" options={props.stages} value={form.stages} onChange={(v) => set('stages', v)} emptyHint={form.purpose === 'example' ? '不选 = 通用范例' : '不选 = 全部阶段'} />
        </div>
        <div className="span-2">
          <MultiPick label="适用品牌" options={props.brands} value={form.brands} onChange={(v) => set('brands', v)} emptyHint="不选 = 全部品牌" />
        </div>
        <div className="span-2">
          <TextField label={form.purpose === 'product_images' ? '文字（有图片时可以不写）' : '文字'} multiline value={form.body} onChange={(v) => set('body', v ?? '')} />
          <p className="muted">
            可用变量：{props.variables.map((v) => `{${v}}`).join(' ')}。
          </p>
          {form.purpose === 'example' && (
            <p className="muted">范例只给 AI 当参考：按适用阶段挑（当前阶段的优先，再补通用的，最多 5 条），软件永远不会自动发范例。对话页「选素材发送」可以手动发。</p>
          )}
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
