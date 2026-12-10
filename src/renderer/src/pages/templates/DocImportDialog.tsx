import { useState } from 'react'
import type { ImportedTemplateView, PurposeName } from '../../../../preload/api'
import { errorText, fileBytes, Modal } from '../../ui'
import { purposeText } from './TemplateEditor'

const PURPOSE_OPTIONS = ['opener', 'followup:2', 'followup:3', 'followup:4', 'followup:5', 'nudge']

/**
 * 从 .docx / .md / .txt 导入话术。推荐格式：每个二级标题是一条话术，下面以「阶段：」「用途：」「品牌：」开头的行是属性；
 * 也兼容「加粗分类 + 两列表格」。预览里可以改名称、用途、取消勾选。
 */
export function DocImportDialog(props: { stages: string[]; onClose: (msg?: string) => void }): React.JSX.Element {
  const [items, setItems] = useState<(ImportedTemplateView & { pick: boolean })[] | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const read = (file: File): void => {
    setBusy(true)
    setError(null)
    fileBytes(file)
      .then((bytes) => window.api.templates.importDoc(file.name, bytes))
      .then((r) => {
        setItems(r.items.map((it) => ({ ...it, pick: Boolean(it.body.trim()) })))
        setInfo(`识别出 ${r.items.length} 条话术${r.ignored ? `，${r.ignored} 段文字没归到任何话术` : ''}`)
      })
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false))
  }

  const update = (i: number, patch: Partial<ImportedTemplateView & { pick: boolean }>): void =>
    setItems((list) => list && list.map((it, j) => (j === i ? { ...it, ...patch } : it)))

  const apply = (): void => {
    if (!items) return
    setBusy(true)
    const chosen = items.filter((it) => it.pick).map(({ pick: _p, ...it }) => it)
    window.api.templates
      .importApply(chosen)
      .then((r) => {
        if (r.failed.length === 0) return props.onClose(`已导入 ${r.imported} 条话术`)
        setError(`导入 ${r.imported} 条；${r.failed.length} 条没导入：${r.failed.map((f) => `「${f.name}」${f.reason}`).join('；')}`)
        setItems((list) => list && list.filter((it) => r.failed.some((f) => f.name === it.name)))
      })
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false))
  }

  return (
    <Modal title="从文档导入话术" onClose={() => props.onClose()} wide>
      <div className="stack">
        <p className="muted">
          推荐格式：「## 话术名称」下面写「阶段：已建联」「用途：第 2 轮跟进」「品牌：xxx」，其余是正文，正文里的图片归到这条话术。可用阶段：{props.stages.join('、')}。飞书文档请先导出为 .docx。
        </p>
        <input type="file" accept=".docx,.md,.markdown,.txt" disabled={busy} onChange={(e) => e.target.files?.[0] && read(e.target.files[0])} aria-label="选择文档" />
        {info && <p role="status">{info}</p>}
        {items && (
          <div className="table-wrap preview">
            <table className="grid">
              <thead>
                <tr><th>导入</th><th>名称</th><th>用途</th><th>阶段</th><th>品牌</th><th>正文</th><th>图片</th><th>提示</th></tr>
              </thead>
              <tbody>
                {items.map((it, i) => (
                  <tr key={i} className={it.warnings.length ? 'row-yellow' : undefined}>
                    <td><input type="checkbox" checked={it.pick} onChange={(e) => update(i, { pick: e.target.checked })} aria-label={`导入 ${it.name}`} /></td>
                    <td><input value={it.name} onChange={(e) => update(i, { name: e.target.value })} aria-label="名称" /></td>
                    <td>
                      <select
                        value={it.purpose === 'followup' ? `followup:${it.round ?? 2}` : it.purpose}
                        onChange={(e) => {
                          const [p, r] = e.target.value.split(':')
                          update(i, { purpose: p as PurposeName, round: r ? Number(r) : null, enabled: true })
                        }}
                        aria-label="用途"
                      >
                        {PURPOSE_OPTIONS.map((o) => {
                          const [p, r] = o.split(':')
                          return <option key={o} value={o}>{purposeText(p as PurposeName, r ? Number(r) : null)}</option>
                        })}
                      </select>
                    </td>
                    <td>{it.stages.join('、') || '全部'}</td>
                    <td>{it.brands.join('、') || '全部'}</td>
                    <td className="note-cell" title={it.body}>{it.body}</td>
                    <td>{it.images.length || ''}</td>
                    <td className="warn">{[...it.warnings, it.enabled ? '' : '导入后停用'].filter(Boolean).join('；')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {items && (
          <div className="toolbar">
            <button type="button" className="button" disabled={busy || !items.some((it) => it.pick)} onClick={apply}>
              导入选中的 {items.filter((it) => it.pick).length} 条
            </button>
          </div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </div>
    </Modal>
  )
}
