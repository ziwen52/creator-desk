/**
 * 按注册表生成的设置项：每一格 = 名称 + 输入框 + 单位 + 一句说明。
 * 输入方式来自注册表（开关、数字、百分比、文本、时间、日期、选项、一行一个）；custom 交给专门组件（widgets）。
 */
import { createContext, useContext, useEffect, useState } from 'react'
import type { SettingFieldView, SettingWidget } from '../../../../preload/api'
import { fieldsOn, useForm } from './form'

export type Widgets = Record<SettingWidget, () => React.JSX.Element>
export const WidgetsContext = createContext<Partial<Widgets>>({})

const toDateInput = (ms: unknown): string => {
  if (typeof ms !== 'number') return ''
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const fromDateInput = (v: string): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v)
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : null
}
const numText = (v: unknown): string => (typeof v === 'number' && !Number.isNaN(v) ? String(v) : '')
const toNum = (s: string): number => (s.trim() === '' ? Number.NaN : Number(s))
const parseLines = (s: string): string[] => s.split('\n').map((x) => x.trim()).filter((x) => x !== '')

/** 一行一个：自己记着正在输入的文字（不然空行会被吃掉，回车换不了行） */
function LinesInput(props: { id: string; value: string[]; onChange: (v: string[]) => void; disabled: boolean }): React.JSX.Element {
  const [text, setText] = useState(props.value.join('\n'))
  useEffect(() => {
    if (JSON.stringify(parseLines(text)) !== JSON.stringify(props.value)) setText(props.value.join('\n'))
    // 只在外部的值变了时同步（保存、撤销修改之后）
  }, [props.value])
  return (
    <textarea
      id={props.id}
      rows={Math.min(10, Math.max(3, props.value.length + 1))}
      value={text}
      disabled={props.disabled}
      onChange={(e) => {
        setText(e.target.value)
        props.onChange(parseLines(e.target.value))
      }}
    />
  )
}

function Control(props: { f: SettingFieldView; value: unknown; set: (v: unknown) => void; disabled: boolean }): React.JSX.Element {
  const { f, value, set, disabled } = props
  const common = { id: f.id, disabled, 'aria-describedby': f.description ? `${f.id}-desc` : undefined }
  switch (f.input) {
    case 'toggle':
      return <input type="checkbox" {...common} checked={value === true} onChange={(e) => set(e.target.checked)} />
    case 'number':
      return <input className="num" type="number" {...common} min={f.min ?? undefined} max={f.max ?? undefined} step={f.step ?? 1} value={numText(value)} onChange={(e) => set(toNum(e.target.value))} />
    case 'percent':
      return (
        <input
          className="num"
          type="number"
          {...common}
          min={f.min ?? 0}
          max={f.max ?? 100}
          step={f.step ?? 1}
          value={typeof value === 'number' ? numText(Number((value * 100).toFixed(2))) : ''}
          onChange={(e) => set(toNum(e.target.value) / 100)}
        />
      )
    case 'time':
      return <input type="time" {...common} value={typeof value === 'string' ? value : ''} onChange={(e) => set(e.target.value)} />
    case 'date':
      return <input type="date" {...common} value={toDateInput(value)} onChange={(e) => set(fromDateInput(e.target.value))} />
    case 'choice':
      return (f.choices ?? []).length <= 3 ? (
        <span className="segmented" role="radiogroup" aria-labelledby={`${f.id}-label`}>
          {(f.choices ?? []).map((c) => (
            <label key={c.value} className={value === c.value ? 'seg active' : 'seg'}>
              <input type="radio" name={f.id} disabled={disabled} checked={value === c.value} onChange={() => set(c.value)} />
              {c.label}
            </label>
          ))}
        </span>
      ) : (
        <select {...common} value={String(value ?? '')} onChange={(e) => set(e.target.value)}>
          {(f.choices ?? []).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
      )
    case 'lines':
      return <LinesInput id={f.id} value={Array.isArray(value) ? (value as string[]) : []} onChange={set} disabled={disabled} />
    case 'text':
      return <input type="text" {...common} value={typeof value === 'string' ? value : ''} onChange={(e) => set(e.target.value)} />
    case 'custom':
      return <span className="muted">（这一项由专门的组件编辑）</span>
  }
}

/** 一格：名称、说明、输入框、单位；改了没保存的标一下 */
export function FieldRow(props: { f: SettingFieldView }): React.JSX.Element | null {
  const form = useForm()
  const { f } = props
  const group = form.draft[f.group] ?? {}
  if (f.showWhen && group[f.showWhen.field] !== f.showWhen.equals) return null
  const disabled = f.disabledWhen ? group[f.disabledWhen.field] === f.disabledWhen.equals : false
  const dirty = form.isDirty(f)
  const control = <Control f={f} value={group[f.field]} set={(v) => form.set(f.group, f.field, v)} disabled={disabled} />
  return (
    <div className={`setting-row${disabled ? ' disabled' : ''}${dirty ? ' changed' : ''}${f.input === 'lines' ? ' wide' : ''}`}>
      <div className="setting-label">
        <label id={`${f.id}-label`} htmlFor={f.id}>
          {f.label}
          {dirty && <span className="changed-dot" title="改了，还没保存" aria-label="改了，还没保存" />}
        </label>
        {f.description && <p id={`${f.id}-desc`} className="setting-desc">{f.description}</p>}
      </div>
      <div className="setting-control">
        {control}
        {f.unit && <span className="unit">{f.unit}</span>}
      </div>
    </div>
  )
}

/** 一组字段：普通的逐格显示；几个字段共用一个专门组件的只显示一次 */
function FieldsList(props: { fields: SettingFieldView[] }): React.JSX.Element {
  const widgets = useContext(WidgetsContext)
  const shown = new Set<string>()
  return (
    <>
      {props.fields.map((f) => {
        if (f.input !== 'custom') return <FieldRow key={f.id} f={f} />
        const name = f.widget ?? f.id
        if (shown.has(name)) return null
        shown.add(name)
        const W = widgets[name as SettingWidget]
        return W ? <W key={name} /> : <FieldRow key={f.id} f={f} />
      })}
    </>
  )
}

/** 页里的一个小节：这页、这个小节、不在「高级」里的设置 */
export function Section(props: { page: string; id: string; title?: string; children?: React.ReactNode; after?: React.ReactNode }): React.JSX.Element | null {
  const { catalog } = useForm()
  const fields = fieldsOn(catalog, props.page).filter((f) => f.section === props.id && !f.advanced)
  if (fields.length === 0 && !props.children && !props.after) return null
  return (
    <section className="settings-section" aria-label={props.title ?? props.id}>
      {props.title && <h3>{props.title}</h3>}
      {props.children}
      <FieldsList fields={fields} />
      {props.after}
    </section>
  )
}

/** 注册表里新登记、页面上还没安排小节的设置：放在「其他」里，保证都能找到 */
export function OtherSections(props: { page: string; known: string[] }): React.JSX.Element | null {
  const { catalog } = useForm()
  const fields = fieldsOn(catalog, props.page).filter((f) => !f.advanced && (f.section === null || !props.known.includes(f.section)))
  if (fields.length === 0) return null
  return (
    <section className="settings-section" aria-label="其他">
      <h3>其他</h3>
      <FieldsList fields={fields} />
    </section>
  )
}

/** 每页底部可折叠的「高级」 */
export function Advanced(props: { page: string; children?: React.ReactNode }): React.JSX.Element | null {
  const form = useForm()
  const fields = fieldsOn(form.catalog, props.page).filter((f) => f.advanced)
  const [open, setOpen] = useState(false)
  if (fields.length === 0 && !props.children) return null
  const dirty = fields.some(form.isDirty)
  return (
    <details className="settings-advanced" open={open || dirty} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>高级（{fields.length} 项，一般不用改）</summary>
      <FieldsList fields={fields} />
      {props.children}
    </details>
  )
}
