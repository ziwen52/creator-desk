import { useCallback, useEffect, useState } from 'react'
import type { FlowSettingsData, FlowSettingsView, IntentName } from '../../../../preload/api'
import { errorText, fmtTime } from '../../ui'
import { RulesEditor } from './RulesEditor'

const lines = (v: string[]): string => v.join('\n')
const parseLines = (s: string): string[] => s.split('\n').map((x) => x.trim()).filter((x) => x !== '')

/** 设置页「流程」：自动建档、进入等待阶段时发话术的方式、人工接管、关键词、意向说明、流程规则、忽略名单。 */
export function FlowSettingsPanel(): React.JSX.Element {
  const [view, setView] = useState<FlowSettingsView | null>(null)
  const [form, setForm] = useState<FlowSettingsData | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    void window.api.flow.settings().then((v) => {
      setView(v)
      setForm(v.settings)
    })
  }, [])
  useEffect(load, [load])
  if (!view || !form) return <p className="muted">加载中…</p>
  const set = <K extends keyof FlowSettingsData>(k: K, v: FlowSettingsData[K]): void => setForm((f) => (f ? { ...f, [k]: v } : f))
  const save = (): void => {
    window.api.flow
      .saveSettings(form)
      .then((v) => {
        setView(v)
        setForm(v.settings)
        setError(null)
        setMessage('已保存，立即生效')
      })
      .catch((e: unknown) => {
        setMessage(null)
        setError(errorText(e))
      })
  }

  return (
    <section className="send-settings" aria-label="流程">
      <h2>流程</h2>
      <div className="form-grid">
        <label className="check">
          <input type="checkbox" checked={form.autoCreateInbound} onChange={(e) => set('autoCreateInbound', e.target.checked)} />
          自动给主动联系的号码建档（群聊、广播、频道、我的号码、忽略名单除外）
        </label>
        <label className="field">
          <span>进入「资料收集中 / 待验证视频 / 待填表」时</span>
          <select value={form.entrySend} onChange={(e) => set('entrySend', e.target.value as FlowSettingsData['entrySend'])}>
            <option value="draft">弹出已填好的草稿，由我确认</option>
            <option value="outbox">直接进发件箱</option>
            <option value="off">不发</option>
          </select>
        </label>
        <label className="field">
          <span>人工接管时长（小时，可填小数，如 0.1 = 6 分钟）</span>
          <input type="number" min={0.05} step={0.05} value={form.takeoverHours} disabled={form.takeoverForever} onChange={(e) => set('takeoverHours', Number(e.target.value))} />
        </label>
        <label className="check">
          <input type="checkbox" checked={form.takeoverForever} onChange={(e) => set('takeoverForever', e.target.checked)} />
          人工接管改为永久（直到我点「结束接管」）
        </label>
        <label className="field">
          <span>暂不感兴趣：默认多少天后再联系</span>
          <input type="number" min={1} value={form.recontactDays} onChange={(e) => set('recontactDays', Math.round(Number(e.target.value)))} />
        </label>
        <label className="field">
          <span>我的号码（每行一个，这些号码发来的消息不建档）</span>
          <textarea rows={2} value={lines(form.ownPhones)} onChange={(e) => set('ownPhones', parseLines(e.target.value))} />
        </label>
        <label className="field">
          <span>「收到了」关键词（已寄样时出现 → 已收货；每行一个）</span>
          <textarea rows={5} value={lines(form.receivedKeywords)} onChange={(e) => set('receivedKeywords', parseLines(e.target.value))} />
        </label>
        <label className="field">
          <span>明确的退订说法（→ 明确拒绝 + 黑名单；单个英文词必须是整条消息）</span>
          <textarea rows={5} value={lines(form.unsubscribePhrases)} onChange={(e) => set('unsubscribePhrases', parseLines(e.target.value))} />
        </label>
        <fieldset className="field span-2">
          <legend>意向说明（每个意向的含义，M4 的 AI 会引用）</legend>
          {view.meta.intents.map((i: IntentName) => (
            <label key={i} className="inline intent-desc">
              <span>{i}</span>
              <input value={form.intentDescriptions[i]} onChange={(e) => set('intentDescriptions', { ...form.intentDescriptions, [i]: e.target.value })} />
            </label>
          ))}
        </fieldset>
      </div>
      <div className="toolbar">
        <button type="button" className="button" onClick={save}>保存流程设置</button>
        {message && <span className="muted" role="status">{message}</span>}
        {error && <span className="error" role="alert">{error}</span>}
      </div>
      <h2>流程规则</h2>
      <RulesEditor view={view} onChanged={load} />
      <h2>忽略名单</h2>
      {view.ignored.length === 0 && <p className="muted">没有。达人详情页或对话页可以「忽略此号码」。</p>}
      <ul className="compact">
        {view.ignored.map((x) => (
          <li key={x.phone}>
            +{x.phone} {x.note && `（${x.note}）`} <span className="muted">{fmtTime(x.createdAt)}</span>{' '}
            <button type="button" className="link-button" onClick={() => void window.api.flow.unignore(x.phone).then(load)}>移除</button>
          </li>
        ))}
      </ul>
    </section>
  )
}
