import { useCallback, useEffect, useState } from 'react'
import type { BrandView, TemplatesMeta, TemplateView } from '../../../preload/api'
import { errorText } from '../ui'
import { BrandEditor } from './templates/BrandEditor'
import { DocImportDialog } from './templates/DocImportDialog'
import { LinksPanel } from './templates/LinksPanel'
import { purposeText, TemplateEditor } from './templates/TemplateEditor'

type Dialog = { kind: 'template'; item: TemplateView | null } | { kind: 'brand'; item: BrandView | null } | { kind: 'import' } | null

/** 素材库：素材（开场白 / 产品图片 / 范例）、品牌事实卡、链接白名单。 */
export function TemplatesPage(): React.JSX.Element {
  const [tab, setTab] = useState<'templates' | 'brands' | 'links'>('templates')
  const [templates, setTemplates] = useState<TemplateView[]>([])
  const [brands, setBrands] = useState<BrandView[]>([])
  const [meta, setMeta] = useState<TemplatesMeta | null>(null)
  const [stages, setStages] = useState<string[]>([])
  const [dialog, setDialog] = useState<Dialog>(null)
  const [message, setMessage] = useState<string | null>(null)

  const reload = useCallback(() => {
    void window.api.templates.list().then(setTemplates)
    void window.api.brands.list().then(setBrands)
    void window.api.templates.meta().then(setMeta)
    void window.api.creators.meta().then((m) => setStages(m.stages))
  }, [])
  useEffect(reload, [reload])

  const close = (msg?: string): void => {
    setDialog(null)
    if (msg) setMessage(msg)
    reload()
  }

  const toggle = (t: TemplateView): void => {
    const { id, code: _c, createdAt: _a, updatedAt: _b, ...input } = t
    window.api.templates.save(id, { ...input, enabled: !t.enabled }).then(reload, (e: unknown) => setMessage(errorText(e)))
  }
  const removeTemplate = (t: TemplateView): void => {
    if (window.confirm(`删除素材 ${t.code}「${t.name}」？编号不会再使用。`)) void window.api.templates.remove(t.id).then(reload)
  }
  const removeBrand = (b: BrandView): void => {
    if (window.confirm(`删除品牌「${b.name}」？达人上的品牌名不会改。`)) void window.api.brands.remove(b.id).then(reload)
  }

  return (
    <div className="page-fill">
      <div className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'templates'} className={tab === 'templates' ? 'tab active' : 'tab'} onClick={() => setTab('templates')}>
          素材（{templates.length}）
        </button>
        <button type="button" role="tab" aria-selected={tab === 'brands'} className={tab === 'brands' ? 'tab active' : 'tab'} onClick={() => setTab('brands')}>
          品牌事实卡（{brands.length}）
        </button>
        <button type="button" role="tab" aria-selected={tab === 'links'} className={tab === 'links' ? 'tab active' : 'tab'} onClick={() => setTab('links')}>
          链接白名单
        </button>
        <span className="spacer" />
        {message && <span className="muted" role="status">{message}</span>}
      </div>

      {tab === 'templates' && (
        <>
          <div className="toolbar wrap">
            <button type="button" className="button" onClick={() => setDialog({ kind: 'template', item: null })}>新增素材</button>
            <button type="button" className="button secondary" onClick={() => setDialog({ kind: 'import' })}>从文档导入（.docx / .md）</button>
            <span className="muted">开场白固定轮换发给新号码；产品图片由 AI 判断要发时选用；范例只给 AI 参考（AI 关闭时按用途标签兜底发送）。</span>
            {meta && (
              <span className="muted">
                {'{客户名}'} 为空时称呼「{meta.defaultName}」（在「设置」页修改）
              </span>
            )}
          </div>
          <div className="table-wrap">
            <table className="grid">
              <thead>
                <tr><th>编号</th><th>名称</th><th>用途</th><th>适用阶段</th><th>适用品牌</th><th>文字</th><th>图片</th><th>启用</th><th /></tr>
              </thead>
              <tbody>
                {templates.length === 0 && <tr><td colSpan={9} className="muted empty">还没有素材。</td></tr>}
                {templates.map((t) => (
                  <tr key={t.id} className={t.enabled ? undefined : 'row-muted'}>
                    <td>{t.code}</td>
                    <td><button type="button" className="link-button" onClick={() => setDialog({ kind: 'template', item: t })}>{t.name}</button></td>
                    <td>{purposeText(t.purpose, t.tag, t.round)}</td>
                    <td>{t.stages.join('、') || '全部'}</td>
                    <td>{t.brands.join('、') || '全部'}</td>
                    <td className="note-cell" title={t.body}>{t.body}</td>
                    <td>{t.images.length || ''}</td>
                    <td><input type="checkbox" checked={t.enabled} onChange={() => toggle(t)} aria-label={`启用 ${t.code}`} /></td>
                    <td><button type="button" className="link-button danger" onClick={() => removeTemplate(t)}>删除</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'brands' && (
        <>
          <div className="toolbar">
            <button type="button" className="button" onClick={() => setDialog({ kind: 'brand', item: null })}>新增品牌</button>
          </div>
          <div className="table-wrap">
            <table className="grid">
              <thead>
                <tr><th>名称</th><th>TK 账号</th><th>标签</th><th>合作标注</th><th>视频要求</th><th>示意图</th><th /></tr>
              </thead>
              <tbody>
                {brands.length === 0 && <tr><td colSpan={7} className="muted empty">还没有品牌。</td></tr>}
                {brands.map((b) => (
                  <tr key={b.id}>
                    <td><button type="button" className="link-button" onClick={() => setDialog({ kind: 'brand', item: b })}>{b.name}</button></td>
                    <td>{b.tkAccount}</td>
                    <td>{b.hashtags}</td>
                    <td>{b.disclosure}</td>
                    <td className="note-cell" title={b.videoRequirements ?? undefined}>
                      {b.videoRequirements}
                      {b.warnings.map((w) => <div key={w} className="warn-text">{w}</div>)}
                    </td>
                    <td>{b.images.length || ''}</td>
                    <td><button type="button" className="link-button danger" onClick={() => removeBrand(b)}>删除</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'links' && <LinksPanel />}

      {dialog?.kind === 'template' && meta && (
        <TemplateEditor item={dialog.item} stages={stages} brands={brands.map((b) => b.name)} variables={meta.variables} onClose={close} />
      )}
      {dialog?.kind === 'brand' && <BrandEditor item={dialog.item} onClose={close} />}
      {dialog?.kind === 'import' && <DocImportDialog stages={stages} onClose={close} />}
    </div>
  )
}
