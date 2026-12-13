import { useState } from 'react'
import type { CreatorPatchView, CreatorsMeta, CreatorView } from '../../../../preload/api'
import { errorText, Modal, TextField } from '../../ui'

const toLocalInput = (ms: number | null): string => {
  if (ms === null) return ''
  const d = new Date(ms)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 编辑一个达人的全部资料（号码不能改；不记录收件地址）。 */
export function CreatorEditor(props: { meta: CreatorsMeta; creator: CreatorView; onClose: () => void }): React.JSX.Element {
  const c = props.creator
  const [form, setForm] = useState<CreatorPatchView>({
    name: c.name,
    tkAccount: c.tkAccount,
    followers: c.followers,
    country: c.country,
    brand: c.brand,
    coopType: c.coopType,
    stage: c.stage,
    styleColor: c.styleColor,
    wishlistUrl: c.wishlistUrl,
    orderNo: c.orderNo,
    eta: c.eta,
    videoUrl: c.videoUrl,
    takeoverUntil: c.takeoverUntil,
    note: c.note,
    blacklisted: c.blacklisted,
    fromHistory: c.fromHistory
  })
  const [error, setError] = useState<string | null>(null)
  const set = <K extends keyof CreatorPatchView>(k: K) => (v: CreatorPatchView[K]) => setForm((f) => ({ ...f, [k]: v }))

  const save = (): void => {
    window.api.creators
      .update([c.id], form)
      .then(props.onClose)
      .catch((e: unknown) => setError(errorText(e)))
  }

  return (
    <Modal title={`达人 +${c.phone}`} onClose={props.onClose} wide>
      <div className="form-grid">
        <TextField label="名字" value={form.name ?? null} onChange={set('name')} />
        <TextField label="TK 账号" value={form.tkAccount ?? null} onChange={set('tkAccount')} />
        <TextField
          label="粉丝数"
          type="number"
          value={form.followers === null || form.followers === undefined ? null : String(form.followers)}
          onChange={(v) => set('followers')(v === null ? null : Math.max(0, Math.round(Number(v))))}
        />
        <TextField label="国家" value={form.country ?? null} onChange={set('country')} />
        <label className="field">
          <span>品牌</span>
          <input list="editor-brands" value={form.brand ?? ''} onChange={(e) => set('brand')(e.target.value || null)} />
          <datalist id="editor-brands">{props.meta.brands.map((b) => <option key={b} value={b} />)}</datalist>
        </label>
        <label className="field">
          <span>合作类型</span>
          <input list="editor-coop" value={form.coopType ?? ''} onChange={(e) => set('coopType')(e.target.value || null)} />
          <datalist id="editor-coop">{props.meta.coopTypes.map((b) => <option key={b} value={b} />)}</datalist>
        </label>
        <label className="field">
          <span>合作阶段</span>
          <select value={form.stage} onChange={(e) => set('stage')(e.target.value)}>
            {props.meta.stages.map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
        <TextField label="款式颜色" value={form.styleColor ?? null} onChange={set('styleColor')} />
        <TextField label="心愿单链接" value={form.wishlistUrl ?? null} onChange={set('wishlistUrl')} />
        <TextField label="我方订单号" value={form.orderNo ?? null} onChange={set('orderNo')} />
        <TextField label="预计送达" type="date" value={form.eta ?? null} onChange={set('eta')} />
        <TextField label="视频链接" value={form.videoUrl ?? null} onChange={set('videoUrl')} />
        <label className="field">
          <span>人工接管到期（在此之前不自动发消息）</span>
          <input
            type="datetime-local"
            value={toLocalInput(form.takeoverUntil ?? null)}
            onChange={(e) => set('takeoverUntil')(e.target.value ? new Date(e.target.value).getTime() : null)}
          />
        </label>
        <label className="check">
          <input type="checkbox" checked={form.blacklisted ?? false} onChange={(e) => set('blacklisted')(e.target.checked)} />
          黑名单（不发任何消息）
        </label>
        <label className="check">
          <input type="checkbox" checked={form.fromHistory ?? false} onChange={(e) => set('fromHistory')(e.target.checked)} />
          来自历史数据（不自动发消息；请用「纳入自动流程」）
        </label>
        <div className="span-2">
          <TextField label="备注" multiline value={form.note ?? null} onChange={set('note')} />
        </div>
      </div>
      <p className="muted">样品通过亚马逊寄出，这里不记录收件地址。</p>
      <div className="toolbar">
        <button type="button" className="button" onClick={save}>保存</button>
        {error && <span className="error" role="alert">{error}</span>}
      </div>
    </Modal>
  )
}
