import { useCallback, useEffect, useMemo, useState } from 'react'
import type { CreatorFilterView, CreatorsMeta, CreatorView } from '../../../preload/api'
import { errorText, fmtTime } from '../ui'
import { BatchEditDialog } from './creators/BatchEditDialog'
import { CreatorDetail } from './creators/CreatorDetail'
import { EnrollDialog } from './creators/EnrollDialog'
import { phoneText } from './creators/flow-ui'
import { ImportDialog } from './creators/ImportDialog'
import { OpenerDialog } from './creators/OpenerDialog'
import { PhoneCheckDialog } from './creators/PhoneCheckDialog'
import { RecheckButton } from './creators/RecheckButton'
import { STAGE } from '../../../core/stages'
import { openInWhatsApp } from '../navigation'

type Dialog = { kind: 'import' } | { kind: 'phones' } | { kind: 'batch' } | { kind: 'opener' } | { kind: 'enroll' } | { kind: 'edit'; creator: CreatorView } | null
const NO_BRAND = '__none__'

/** 达人：搜索、按阶段和品牌筛选（含历史数据、骗子名单）、勾选后批量修改 / 发送开场白 / 纳入自动流程、导入、导出 CSV。 */
export function CreatorsPage(): React.JSX.Element {
  const [meta, setMeta] = useState<CreatorsMeta | null>(null)
  const [list, setList] = useState<CreatorView[]>([])
  const [search, setSearch] = useState('')
  const [stage, setStage] = useState('')
  const [brand, setBrand] = useState('')
  const [flag, setFlag] = useState<'' | 'scammer'>('')
  const [origin, setOrigin] = useState<'' | 'outreach' | 'inbound' | 'history'>('')
  const [checklist, setChecklist] = useState<'' | NonNullable<CreatorFilterView['checklist']>>('')
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [dialog, setDialog] = useState<Dialog>(null)
  const [message, setMessage] = useState<string | null>(null)

  const filter = useMemo((): CreatorFilterView => {
    const f: CreatorFilterView = {}
    if (search.trim()) f.search = search.trim()
    if (stage) f.stages = [stage]
    if (brand === NO_BRAND) f.noBrand = true
    else if (brand) f.brands = [brand]
    if (origin) f.origin = origin
    if (checklist) f.checklist = checklist
    if (flag === 'scammer') f.scammer = true
    return f
  }, [search, stage, brand, flag, origin, checklist])

  const reload = useCallback(() => {
    void window.api.creators.meta().then(setMeta)
    window.api.creators
      .list(filter)
      .then((rows) => {
        setList(rows)
        const ids = new Set(rows.map((r) => r.id))
        setSelected((s) => new Set([...s].filter((id) => ids.has(id))))
      })
      .catch((e: unknown) => setMessage(errorText(e)))
  }, [filter])

  useEffect(() => {
    reload()
    return window.api.creators.onChanged(reload)
  }, [reload])

  const allChecked = list.length > 0 && list.every((c) => selected.has(c.id))
  const toggleAll = (): void => setSelected(allChecked ? new Set() : new Set(list.map((c) => c.id)))
  const toggle = (id: number): void =>
    setSelected((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  const exportCsv = (): void => {
    window.api.creators
      .exportCsv(filter)
      .then((path) => path && setMessage(`已导出 ${list.length} 个达人到 ${path}`))
      .catch((e: unknown) => setMessage(`导出失败：${errorText(e)}`))
  }

  const removeSelected = (): void => {
    if (!window.confirm(`确定删除选中的 ${selected.size} 个达人？聊天记录不会删除。`)) return
    window.api.creators
      .remove([...selected])
      .then((n) => setMessage(`已删除 ${n} 个达人`))
      .catch((e: unknown) => setMessage(errorText(e)))
  }

  const close = (): void => setDialog(null)
  const ids = [...selected]
  const unregistered = list.filter((c) => selected.has(c.id) && c.stage === STAGE.notRegistered)

  return (
    <div className="page-fill">
      <div className="toolbar wrap">
        <input className="search" type="search" placeholder="搜索号码、名字、TK 账号、备注、订单号" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="搜索" />
        <select value={stage} onChange={(e) => setStage(e.target.value)} aria-label="按阶段筛选">
          <option value="">全部阶段</option>
          {meta?.stages.map((s) => <option key={s}>{s}</option>)}
        </select>
        <select value={brand} onChange={(e) => setBrand(e.target.value)} aria-label="按品牌筛选">
          <option value="">全部品牌</option>
          <option value={NO_BRAND}>未设品牌</option>
          {meta?.brands.map((b) => <option key={b}>{b}</option>)}
        </select>
        <select value={checklist} onChange={(e) => setChecklist(e.target.value as typeof checklist)} aria-label="按清单状态筛选">
          <option value="">全部清单状态</option>
          <option value="any_review">清单有项等我审核</option>
          <option value="amazon_review">亚马逊主页待审核</option>
          <option value="tk_review">TK 账号待审核</option>
          <option value="video_review">视频待审核</option>
          <option value="form_review">填表待核对</option>
          <option value="missing">还有缺项（未收到 / 未填）</option>
          <option value="ready">清单都处理完了</option>
        </select>
        <select value={origin} onChange={(e) => setOrigin(e.target.value as typeof origin)} aria-label="按来源筛选">
          <option value="">全部来源</option>
          <option value="outreach">主动建联</option>
          <option value="inbound">主动联系</option>
          <option value="history">历史数据</option>
        </select>
        <select value={flag} onChange={(e) => setFlag(e.target.value as typeof flag)} aria-label="按标记筛选">
          <option value="">全部标记</option>
          <option value="scammer">骗子（黑名单）</option>
        </select>
        <span className="spacer" />
        <button type="button" className="button secondary" onClick={() => setDialog({ kind: 'import' })}>导入</button>
        <button type="button" className="button secondary" onClick={exportCsv}>导出 CSV</button>
        <button type="button" className="button secondary" onClick={() => setDialog({ kind: 'phones' })}>检查号码格式</button>
      </div>
      <div className="toolbar">
        <span className="muted">共 {list.length} 个，已选 {selected.size} 个</span>
        <button type="button" className="button" disabled={selected.size === 0} onClick={() => setDialog({ kind: 'opener' })}>发送开场白</button>
        <button type="button" className="button secondary" disabled={selected.size === 0} onClick={() => setDialog({ kind: 'batch' })}>批量修改</button>
        {origin === 'history' && (
          <button type="button" className="button secondary" disabled={selected.size === 0} onClick={() => setDialog({ kind: 'enroll' })}>纳入自动流程</button>
        )}
        {unregistered.length > 0 && <RecheckButton ids={unregistered.map((c) => c.id)} label={`重新检查 ${unregistered.length} 个未注册号码`} onMessage={setMessage} />}
        <button type="button" className="button danger" disabled={selected.size === 0} onClick={removeSelected}>删除</button>
        {message && <span className="muted" role="status">{message}</span>}
      </div>
      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr>
              <th><input type="checkbox" checked={allChecked} onChange={toggleAll} aria-label="全选" /></th>
              <th>号码</th><th>名字</th><th>TK 账号</th><th>粉丝</th><th>国家</th><th>品牌</th><th>合作类型</th><th>合作阶段</th><th>阶段更新</th><th>标记</th><th>备注</th>
            </tr>
          </thead>
          <tbody>
            {list.length === 0 && (
              <tr><td colSpan={12} className="muted empty">没有达人。点右上角「导入」粘贴号码，或导入 CSV / Excel（含飞书导出的表格）。</td></tr>
            )}
            {list.map((c) => (
              <tr key={c.id} className={selected.has(c.id) ? 'selected' : undefined}>
                <td><input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} aria-label={`选择 ${c.phone}`} /></td>
                <td><button type="button" className="link-button" onClick={() => setDialog({ kind: 'edit', creator: c })}>{phoneText(c.phone)}</button></td>
                <td>
                  <button type="button" className="link-button" title="在 WhatsApp 中打开对话" onClick={() => void openInWhatsApp(c.phone).catch((e: unknown) => setMessage(errorText(e)))}>
                    {c.name?.trim() || '打开对话'}
                  </button>
                </td>
                <td>{c.tkAccount}</td>
                <td>{c.followers ?? ''}</td>
                <td>{c.country}</td>
                <td>{c.brand}</td>
                <td>{c.coopType}</td>
                <td>{c.stage}</td>
                <td>{fmtTime(c.stageUpdatedAt)}</td>
                <td className="tags">
                  {c.scammer && <span className="tag tag-red">骗子</span>}
                  {c.phonePending && <span className="tag tag-amber">号码待解析</span>}
                  {c.source === '主动联系' && <span className="tag">主动联系</span>}
                  {c.fromHistory && <span className="tag">历史数据</span>}
                  {c.aiPaused && <span className="tag tag-red">AI 已暂停</span>}
                  {!c.aiPaused && c.takeoverUntil && c.takeoverUntil > Date.now() && <span className="tag tag-amber">人工参与</span>}
                </td>
                <td className="note-cell" title={c.note ?? undefined}>{c.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {dialog?.kind === 'import' && meta && <ImportDialog meta={meta} onClose={close} onDone={(m) => { setMessage(m); close() }} />}
      {dialog?.kind === 'phones' && <PhoneCheckDialog onClose={close} onDone={(m) => { setMessage(m); close() }} />}
      {dialog?.kind === 'batch' && meta && <BatchEditDialog meta={meta} ids={ids} onClose={close} onDone={(m) => { setMessage(m); close() }} />}
      {dialog?.kind === 'opener' && <OpenerDialog ids={ids.filter((id) => !unregistered.some((c) => c.id === id))} unregistered={unregistered} onClose={close} />}
      {dialog?.kind === 'enroll' && <EnrollDialog ids={ids} onClose={close} onDone={(m) => { setMessage(m); close() }} />}
      {dialog?.kind === 'edit' && meta && (
        <CreatorDetail
          meta={meta}
          creator={dialog.creator}
          onClose={close}
          actions={<button type="button" className="button" onClick={() => void openInWhatsApp(dialog.creator.phone).then(close, (e: unknown) => setMessage(errorText(e)))}>在 WhatsApp 中打开</button>}
        />
      )}
    </div>
  )
}
