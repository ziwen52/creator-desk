import { useCallback, useEffect, useState } from 'react'
import type { SafetyConfigView, SafetyView } from '../../../../preload/api'
import { errorText, fmtTime } from '../../ui'

const pct = (x: number): string => `${Math.round(x * 100)}%`

/** 安全阀：急停 / 恢复、今日用量、失败率和拒绝率、设置。 */
export function SafetyPanel(): React.JSX.Element {
  const [view, setView] = useState<SafetyView | null>(null)
  const [form, setForm] = useState<SafetyConfigView | null>(null)
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(() => {
    void window.api.safety.get().then((v) => {
      setView(v)
      setForm((f) => f ?? v.config)
    })
  }, [])
  useEffect(() => {
    reload()
    const off = window.api.outbox.onChanged(reload)
    return off
  }, [reload])

  if (!view || !form) return <p className="muted">加载安全阀…</p>
  const d = view.daily
  const num = (k: keyof SafetyConfigView) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: Number(e.target.value) })

  const save = (): void => {
    const { warmupStartedAt: _w, ...patch } = form
    window.api.safety
      .save(patch)
      .then((v) => {
        setView(v)
        setForm(v.config)
        setEditing(false)
        setError(null)
      })
      .catch((e: unknown) => setError(errorText(e)))
  }

  return (
    <section className={view.stopped ? 'safety safety-stopped' : 'safety'} aria-label="安全阀">
      <div className="toolbar wrap">
        <strong>安全阀</strong>
        {view.stopped ? (
          <>
            <span className="tag tag-red">已急停：{view.stopReason}</span>
            <button type="button" className="button" onClick={() => void window.api.safety.resume().then(reload)}>恢复发送</button>
          </>
        ) : (
          <button type="button" className="button danger" onClick={() => void window.api.safety.stop().then(reload)}>急停</button>
        )}
        <span>
          今天已发 {d.usedToday} / {d.limit}
          {d.warmupDay !== null && `（预热第 ${d.warmupDay} 天，设定 ${d.base}）`}
          {d.throttled && <span className="warn">（失败率或拒绝率异常，上限已减半）</span>}
        </span>
        <span className="muted">
          时间段 {view.config.windowStart}–{view.config.windowEnd} · 间隔 {view.config.minIntervalSec}–{view.config.maxIntervalSec} 秒
          {view.nextAllowedAt && view.nextAllowedAt > Date.now() ? ` · 下一条最早 ${fmtTime(view.nextAllowedAt)}` : ''}
          {' · '}近 {view.health.samples} 条新建联：失败 {pct(view.health.failureRate)}，拒绝 {pct(view.health.refusalRate)}
        </span>
        <button type="button" className="link-button" onClick={() => setEditing(!editing)}>{editing ? '收起设置' : '设置'}</button>
      </div>
      {editing && (
        <div className="form-grid compact-grid">
          <label className="field"><span>最小间隔（秒）</span><input type="number" value={form.minIntervalSec} onChange={num('minIntervalSec')} /></label>
          <label className="field"><span>最大间隔（秒）</span><input type="number" value={form.maxIntervalSec} onChange={num('maxIntervalSec')} /></label>
          <label className="field"><span>每日上限</span><input type="number" value={form.dailyLimit} onChange={num('dailyLimit')} /></label>
          <label className="field"><span>每个达人每天自动消息上限</span><input type="number" value={form.perCreatorDailyAuto} onChange={num('perCreatorDailyAuto')} /></label>
          <label className="field"><span>允许发送：开始</span><input type="time" value={form.windowStart} onChange={(e) => setForm({ ...form, windowStart: e.target.value })} /></label>
          <label className="field"><span>允许发送：结束</span><input type="time" value={form.windowEnd} onChange={(e) => setForm({ ...form, windowEnd: e.target.value })} /></label>
          <label className="field"><span>失败率超过（0~1）上限减半</span><input type="number" step="0.05" value={form.maxFailureRate} onChange={num('maxFailureRate')} /></label>
          <label className="field"><span>拒绝率超过（0~1）上限减半</span><input type="number" step="0.05" value={form.maxRefusalRate} onChange={num('maxRefusalRate')} /></label>
          <label className="check span-2">
            <input type="checkbox" checked={form.warmupEnabled} onChange={(e) => setForm({ ...form, warmupEnabled: e.target.checked })} />
            新号预热：开启后前 14 天每日上限从 10 逐步升到设定值
            {view.config.warmupStartedAt ? `（${fmtTime(view.config.warmupStartedAt)} 开始）` : ''}
          </label>
          <div className="toolbar span-2">
            <button type="button" className="button" onClick={save}>保存</button>
            {error && <span className="error" role="alert">{error}</span>}
          </div>
        </div>
      )}
    </section>
  )
}
