import { useCallback, useEffect, useState } from 'react'
import type { OutboxSettingsView, SafetyConfigView, SendSettingsView } from '../../../../preload/api'
import { errorText, fmtTime } from '../../ui'
import { SendStatus } from './SendStatus'

type Form = SafetyConfigView & OutboxSettingsView

const toDateInput = (ms: number | null): string => {
  if (ms === null) return ''
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const fromDateInput = (v: string): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v)
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : null
}
const formOf = (v: SendSettingsView): Form => ({ ...v.safety, ...v.outbox })

/** 「设置」页：发送节奏与安全。当前状态在上，参数在下；保存后立即生效。 */
export function SendSettingsPanel(): React.JSX.Element {
  const [view, setView] = useState<SendSettingsView | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)

  const reload = useCallback(() => {
    void window.api.safety.get().then((v) => {
      setView(v)
      setForm((f) => (f && dirty ? f : formOf(v)))
    })
  }, [dirty])
  useEffect(() => {
    reload()
    const off = window.api.outbox.onChanged(reload)
    const timer = setInterval(reload, 15_000)
    return () => {
      off()
      clearInterval(timer)
    }
  }, [reload])

  if (!view || !form) return <p className="muted">加载发送设置…</p>

  const set = <K extends keyof Form>(k: K, v: Form[K]): void => {
    setForm({ ...form, [k]: v })
    setDirty(true)
    setSaved(null)
  }
  const num = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => set(k, (e.target.value === '' ? Number.NaN : Number(e.target.value)) as never)

  const save = (): void => {
    const { defaultMode, expireHours, defaultName, ...safety } = form
    window.api.safety
      .save({ safety, outbox: { defaultMode, expireHours, defaultName } })
      .then((v) => {
        const changed = v.recentChanges.length > 0 && view.recentChanges[0]?.id !== v.recentChanges[0]?.id
        setView(v)
        setForm(formOf(v))
        setDirty(false)
        setError(null)
        setSaved(changed ? '已保存，立即生效' : '没有改动')
      })
      .catch((e: unknown) => setError(errorText(e)))
  }
  const reset = (): void => {
    setForm(formOf(view))
    setDirty(false)
    setError(null)
  }
  const devOnly = view.isDev && form.minIntervalSec < view.productionFloor

  return (
    <section className="send-settings" aria-label="发送节奏与安全">
      <h2>发送节奏与安全</h2>
      <SendStatus
        view={view}
        onStop={() => void window.api.safety.stop().then(reload)}
        onResume={() => void window.api.safety.resume().then(reload)}
      />

      <h4>主动消息的间隔（开场白、跟进、再次联系）</h4>
      <div className="form-grid settings-grid">
        <label className="field">
          <span>
            随机间隔：最小（秒）
            {view.isDev ? <em className="dev-only">仅开发模式可低到 {view.intervalFloor} 秒</em> : <em className="muted">不低于 {view.intervalFloor} 秒</em>}
          </span>
          <input type="number" min={view.intervalFloor} value={Number.isNaN(form.minIntervalSec) ? '' : form.minIntervalSec} onChange={num('minIntervalSec')} />
          {devOnly && <small className="warn">低于 {view.productionFloor} 秒，正式版不允许</small>}
        </label>
        <label className="field">
          <span>随机间隔：最大（秒）</span>
          <input type="number" value={Number.isNaN(form.maxIntervalSec) ? '' : form.maxIntervalSec} onChange={num('maxIntervalSec')} />
        </label>
      </div>
      <h4>回复的间隔</h4>
      <p className="muted">对方最近 24 小时内发过消息后，我方发出的草稿、AI 自动回复、临时指令、手动选素材。每日上限、急停、时间段照常生效。</p>
      <div className="form-grid settings-grid">
        <label className="field">
          <span>回复间隔：最小（秒）</span>
          <input type="number" min={1} max={600} value={Number.isNaN(form.replyMinIntervalSec) ? '' : form.replyMinIntervalSec} onChange={num('replyMinIntervalSec')} />
        </label>
        <label className="field">
          <span>回复间隔：最大（秒）</span>
          <input type="number" min={1} max={600} value={Number.isNaN(form.replyMaxIntervalSec) ? '' : form.replyMaxIntervalSec} onChange={num('replyMaxIntervalSec')} />
        </label>
      </div>
      <h4>上限和时间段（两种消息都算）</h4>
      <div className="form-grid settings-grid">
        <label className="field">
          <span>每日上限（条）</span>
          <input type="number" min={1} value={Number.isNaN(form.dailyLimit) ? '' : form.dailyLimit} onChange={num('dailyLimit')} />
        </label>
        <label className="field">
          <span>每个达人每天最多自动消息数</span>
          <input type="number" min={1} value={Number.isNaN(form.perCreatorDailyAuto) ? '' : form.perCreatorDailyAuto} onChange={num('perCreatorDailyAuto')} />
        </label>
        <div className="field span-2">
          <label className="check">
            <input type="checkbox" checked={form.windowAllDay} onChange={(e) => set('windowAllDay', e.target.checked)} />
            全天可发送（打开后不按时间段拦截；关闭后恢复下面的时间段）
          </label>
        </div>
        <label className={form.windowAllDay ? 'field disabled' : 'field'}>
          <span>允许发送：开始</span>
          <input type="time" disabled={form.windowAllDay} value={form.windowStart} onChange={(e) => set('windowStart', e.target.value)} />
        </label>
        <label className={form.windowAllDay ? 'field disabled' : 'field'}>
          <span>允许发送：结束（早于开始表示跨午夜）</span>
          <input type="time" disabled={form.windowAllDay} value={form.windowEnd} onChange={(e) => set('windowEnd', e.target.value)} />
        </label>
        <div className="field">
          <label className="check">
            <input type="checkbox" checked={form.warmupEnabled} onChange={(e) => set('warmupEnabled', e.target.checked)} />
            新号预热（前 14 天每日上限从 10 逐步升到设定值）
          </label>
          {form.warmupEnabled && (
            <label className="inline">
              开始日期
              <input type="date" value={toDateInput(form.warmupStartedAt)} onChange={(e) => set('warmupStartedAt', fromDateInput(e.target.value))} />
              {form.warmupStartedAt === null && <small className="muted">不填为今天</small>}
            </label>
          )}
        </div>
        <fieldset className="field">
          <legend>「发送开场白」默认模式</legend>
          <label className="check">
            <input type="radio" name="defaultMode" checked={form.defaultMode === 'manual'} onChange={() => set('defaultMode', 'manual')} /> 人工确认
          </label>
          <label className="check">
            <input type="radio" name="defaultMode" checked={form.defaultMode === 'auto'} onChange={() => set('defaultMode', 'auto')} /> 全自动
          </label>
        </fieldset>
        <label className="field">
          <span>过期任务不补发的时限（小时）</span>
          <input type="number" min={1} value={Number.isNaN(form.expireHours) ? '' : form.expireHours} onChange={num('expireHours')} />
        </label>
        <label className="field">
          <span>默认称呼（{'{客户名}'} 为空时使用）</span>
          <input value={form.defaultName} maxLength={50} onChange={(e) => set('defaultName', e.target.value)} />
        </label>
        <details className="span-2">
          <summary>异常降速阈值</summary>
          <div className="form-grid">
            <label className="field">
              <span>失败率超过（0–1）每日上限减半</span>
              <input type="number" step="0.05" value={Number.isNaN(form.maxFailureRate) ? '' : form.maxFailureRate} onChange={num('maxFailureRate')} />
            </label>
            <label className="field">
              <span>拒绝率超过（0–1）每日上限减半</span>
              <input type="number" step="0.05" value={Number.isNaN(form.maxRefusalRate) ? '' : form.maxRefusalRate} onChange={num('maxRefusalRate')} />
            </label>
          </div>
        </details>
        <div className="toolbar span-2">
          <button type="button" className="button" disabled={!dirty} onClick={save}>保存</button>
          <button type="button" className="button secondary" disabled={!dirty} onClick={reset}>撤销修改</button>
          {saved && <span className="muted" role="status">{saved}</span>}
        </div>
        {error && (
          <ul className="error span-2" role="alert">
            {error.split('；').map((m) => <li key={m}>{m}</li>)}
          </ul>
        )}
      </div>

      {view.recentChanges.length > 0 && (
        <details className="changes">
          <summary>最近修改</summary>
          <ul>
            {view.recentChanges.map((c) => (
              <li key={c.id}>
                <span className="muted">{fmtTime(c.at)}</span> {c.label}：{c.from} → {c.to}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
