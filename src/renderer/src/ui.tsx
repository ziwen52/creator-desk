import { useCallback, useEffect, useRef, useState } from 'react'

export const errorText = (e: unknown): string => {
  const raw = e instanceof Error ? e.message : String(e)
  // ipcRenderer.invoke 的错误带前缀 "Error invoking remote method 'xxx': Error: "
  return raw.replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
}

export const fmtTime = (ms: number | null): string =>
  ms === null ? '' : new Date(ms).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })

export async function fileBytes(file: File): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer())
}

/** 模态对话框（原生 dialog：Esc 关闭、焦点留在框内）。 */
export function Modal(props: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }): React.JSX.Element {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      className={props.wide ? 'modal modal-wide' : 'modal'}
      aria-label={props.title}
      onCancel={(e) => {
        e.preventDefault()
        props.onClose()
      }}
    >
      <div className="modal-head">
        <h2>{props.title}</h2>
        <button type="button" className="link-button" onClick={props.onClose} aria-label="关闭">
          ✕
        </button>
      </div>
      <div className="modal-body">{props.children}</div>
    </dialog>
  )
}

/** 文字输入：空字符串当作 null */
export function TextField(props: {
  label: string
  value: string | null
  onChange: (v: string | null) => void
  multiline?: boolean
  placeholder?: string
  type?: string
}): React.JSX.Element {
  const common = {
    value: props.value ?? '',
    placeholder: props.placeholder,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => props.onChange(e.target.value === '' ? null : e.target.value)
  }
  return (
    <label className="field">
      <span>{props.label}</span>
      {props.multiline ? <textarea rows={4} {...common} /> : <input type={props.type ?? 'text'} {...common} />}
    </label>
  )
}

/** 多选标签（阶段、品牌） */
export function MultiPick(props: { label: string; options: string[]; value: string[]; onChange: (v: string[]) => void; emptyHint?: string }): React.JSX.Element {
  return (
    <fieldset className="field multi-pick">
      <legend>
        {props.label}
        {props.emptyHint && props.value.length === 0 ? <span className="muted">（{props.emptyHint}）</span> : null}
      </legend>
      {props.options.map((o) => (
        <label key={o} className="chip">
          <input
            type="checkbox"
            checked={props.value.includes(o)}
            onChange={(e) => props.onChange(e.target.checked ? [...props.value, o] : props.value.filter((x) => x !== o))}
          />
          {o}
        </label>
      ))}
    </fieldset>
  )
}

/** 图片缩略图（按文件名向主进程取 data URI） */
export function Thumb(props: { name: string; onRemove?: () => void }): React.JSX.Element {
  const [src, setSrc] = useStateSafe<string | null>(null)
  useEffect(() => {
    void window.api.images.data(props.name).then(setSrc, () => setSrc(null))
  }, [props.name, setSrc])
  return (
    <span className="thumb">
      {src ? <img src={src} alt="图片" /> : <span className="muted">图片</span>}
      {props.onRemove && (
        <button type="button" className="link-button" onClick={props.onRemove} aria-label="移除图片">
          ✕
        </button>
      )}
    </span>
  )
}

/** 组件卸载后不再 setState */
function useStateSafe<T>(initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(initial)
  const alive = useRef(true)
  useEffect(
    () => () => {
      alive.current = false
    },
    []
  )
  const set = useCallback((x: T) => {
    if (alive.current) setV(x)
  }, [])
  return [v, set]
}
