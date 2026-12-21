import { useEffect, useState } from 'react'
import type { CreatorsMeta, ImportFieldName, ImportPreviewView, ImportSource } from '../../../../preload/api'
import { errorText, fileBytes, Modal } from '../../ui'

const STATUS_LABELS = { new: '新增', invalid: '号码不合格', duplicate: '文件里重复', exists: '已存在' } as const
const PREVIEW_LIMIT = 500

/**
 * 导入达人：粘贴 / CSV / Excel。读到表格后自动识别列（飞书表格的手机号、状态、意向、阶段四列自动识别），
 * 可在预览里改列；历史状态对不上的行标黄，由我选阶段。收件地址列一律不导入。
 */
export function ImportDialog(props: { meta: CreatorsMeta; onClose: () => void; onDone: (msg: string) => void }): React.JSX.Element {
  const [paste, setPaste] = useState('')
  const [code, setCode] = useState(props.meta.defaultCountryCode)
  const [table, setTable] = useState<string[][] | null>(null)
  const [mapping, setMapping] = useState<ImportFieldName[]>([])
  const [preview, setPreview] = useState<ImportPreviewView | null>(null)
  const [choices, setChoices] = useState<Record<number, string>>({})
  const [bulkStage, setBulkStage] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = (source: ImportSource): void => {
    setError(null)
    setBusy(true)
    window.api.creators
      .importParse(source)
      .then((r) => {
        setTable(r.table)
        setMapping(r.mapping)
        setChoices({})
      })
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false))
  }

  useEffect(() => {
    if (!table) return
    if (!mapping.includes('phone')) {
      setPreview(null)
      setError('请在下面给「手机号」所在的列选「手机号」')
      return
    }
    if (!/^\d{0,4}$/.test(code)) return setError('国家区号只能是 1~4 位数字')
    setError(null)
    window.api.creators
      .importPreview(table, mapping, code)
      .then(setPreview)
      .catch((e: unknown) => setError(errorText(e)))
  }, [table, mapping, code])

  const yellow = preview?.rows.filter((r) => r.status === 'new' && r.stage === null) ?? []
  const phoneCol = mapping.indexOf('phone')
  /** 在预览里改号码：直接改表格里的那一格，重新预览 */
  const editPhone = (line: number, value: string): void =>
    setTable((t) => (t ? t.map((row, i) => (i === line - 1 ? row.map((c, j) => (j === phoneCol ? value : c)) : row)) : t))
  const unresolved = yellow.filter((r) => !choices[r.line]).length

  const applyBulk = (): void => {
    if (!bulkStage) return
    setChoices((c) => ({ ...Object.fromEntries(yellow.map((r) => [r.line, bulkStage])), ...c }))
  }

  const apply = (): void => {
    if (!table) return
    setBusy(true)
    window.api.creators
      .importApply(table, mapping, choices, code)
      .then((r) => props.onDone(`导入完成：新增 ${r.inserted} 个，跳过 ${r.skipped} 行`))
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false))
  }

  return (
    <Modal title="导入达人" onClose={props.onClose} wide>
      {!table && (
        <div className="stack">
          <p className="muted">
            第一行是表头。飞书表格请先导出为 .xlsx 再选择文件，会自动识别「手机号、状态、意向、阶段」四列，并标记「来自历史数据」（M3 之前不会自动发任何消息）。收件地址列不会导入。
          </p>
          <label className="field">
            <span>选择文件（.xlsx / .xls / .csv）</span>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void fileBytes(f).then((bytes) => load({ kind: 'file', name: f.name, bytes }))
              }}
            />
          </label>
          <label className="field">
            <span>或者粘贴（从 Excel / 飞书复制，或每行一个号码）</span>
            <textarea rows={8} value={paste} onChange={(e) => setPaste(e.target.value)} />
          </label>
          <div className="toolbar">
            <button type="button" className="button" disabled={busy || !paste.trim()} onClick={() => load({ kind: 'paste', text: paste })}>
              读取粘贴的内容
            </button>
          </div>
        </div>
      )}
      {table && (
        <div className="stack">
          <div className="toolbar wrap">
            <label className="inline">
              默认国家区号（正好 10 位、没写 + 或 00 的号码补上）
              <input className="short" value={code} onChange={(e) => setCode(e.target.value.trim())} placeholder="如 1" />
            </label>
            <button type="button" className="button secondary" onClick={() => { setTable(null); setPreview(null) }}>
              换一个文件
            </button>
          </div>
          {preview && (
            <p role="status">
              {preview.history && <strong>历史数据导入 · </strong>}
              新增 {preview.counts.new} · 已存在 {preview.counts.exists} · 文件里重复 {preview.counts.duplicate} · 号码不合格 {preview.counts.invalid}
              {preview.counts.phoneWarnings > 0 && <span className="warn"> · 号码要核对 {preview.counts.phoneWarnings}（黄色，可以直接改）</span>}
              {preview.counts.needsStage > 0 && <span className="warn"> · 需要选阶段 {preview.counts.needsStage}（还剩 {unresolved}）</span>}
              {preview.addressColumns.length > 0 && <span className="muted"> · 不导入的收件地址列：{preview.addressColumns.join('、')}</span>}
            </p>
          )}
          {yellow.length > 0 && (
            <div className="toolbar">
              <span>把还没选的黄色行都设为</span>
              <select value={bulkStage} onChange={(e) => setBulkStage(e.target.value)} aria-label="批量选择阶段">
                <option value="">选择阶段</option>
                {props.meta.stages.map((s) => <option key={s}>{s}</option>)}
              </select>
              <button type="button" className="button secondary" disabled={!bulkStage} onClick={applyBulk}>应用</button>
            </div>
          )}
          <div className="table-wrap preview">
            <table className="grid">
              <thead>
                <tr>
                  <th>行</th>
                  {table[0]!.map((h, i) => (
                    <th key={i}>
                      <div>{h || `第 ${i + 1} 列`}</div>
                      <select
                        value={mapping[i] ?? 'ignore'}
                        aria-label={`「${h}」列导入为`}
                        onChange={(e) => setMapping((m) => table[0]!.map((_, j) => (j === i ? (e.target.value as ImportFieldName) : (m[j] ?? 'ignore'))))}
                      >
                        {props.meta.importFields.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
                      </select>
                    </th>
                  ))}
                  <th>号码</th><th>结果</th><th>合作阶段</th>
                </tr>
              </thead>
              <tbody>
                {preview?.rows.slice(0, PREVIEW_LIMIT).map((r) => {
                  const cells = table[r.line - 1] ?? []
                  const needs = r.status === 'new' && r.stage === null
                  const fixable = r.phoneWarning || r.status === 'invalid'
                  return (
                    <tr key={r.line} className={needs || r.phoneWarning ? 'row-yellow' : r.status !== 'new' ? 'row-muted' : undefined}>
                      <td>{r.line}</td>
                      {cells.map((c, i) => <td key={i}>{c}</td>)}
                      <td>
                        {fixable && phoneCol >= 0 ? (
                          <PhoneCell value={cells[phoneCol] ?? ''} onSave={(v) => editPhone(r.line, v)} label={`第 ${r.line} 行的号码`} />
                        ) : (
                          `+${r.phone}`
                        )}
                        {r.phoneNote && <div className={r.phoneWarning ? 'warn' : 'muted'}>{r.phoneNote}</div>}
                      </td>
                      <td>{STATUS_LABELS[r.status]}{r.reason && r.status === 'invalid' ? `：${r.reason}` : ''}</td>
                      <td>
                        {needs ? (
                          <select value={choices[r.line] ?? ''} onChange={(e) => setChoices((c) => ({ ...c, [r.line]: e.target.value }))} aria-label={`第 ${r.line} 行的阶段（${r.unknown ?? ''}）`}>
                            <option value="">{r.unknown}：请选择</option>
                            {props.meta.stages.map((s) => <option key={s}>{s}</option>)}
                          </select>
                        ) : (
                          r.stage
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {preview && preview.rows.length > PREVIEW_LIMIT && <p className="muted">只显示前 {PREVIEW_LIMIT} 行，导入时处理全部 {preview.rows.length} 行。</p>}
          </div>
          <div className="toolbar">
            <button type="button" className="button" disabled={busy || !preview || preview.counts.new === 0 || unresolved > 0} onClick={apply}>
              导入 {preview?.counts.new ?? 0} 个达人
            </button>
            {unresolved > 0 && <span className="warn">还有 {unresolved} 行黄色的需要选合作阶段</span>}
          </div>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </Modal>
  )
}

/** 预览里可以改的号码：失焦或回车时才重新预览 */
function PhoneCell(props: { value: string; label: string; onSave: (v: string) => void }): React.JSX.Element {
  const [v, setV] = useState(props.value)
  useEffect(() => setV(props.value), [props.value])
  const save = (): void => {
    if (v.trim() !== props.value.trim()) props.onSave(v.trim())
  }
  return <input className="short" value={v} aria-label={props.label} onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && save()} />
}
