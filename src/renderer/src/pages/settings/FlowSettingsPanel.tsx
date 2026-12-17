import { useCallback, useEffect, useState } from 'react'
import type { FlowSettingsData, FlowSettingsView } from '../../../../preload/api'
import { errorText, fmtTime } from '../../ui'
import { RulesEditor } from './RulesEditor'

const lines = (v: string[]): string => v.join('\n')
const parseLines = (s: string): string[] => s.split('\n').map((x) => x.trim()).filter((x) => x !== '')

/** 设置页「流程」：自动建档、人工参与、提示音、默认再联系天数、我的号码、流程规则、忽略名单。 */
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
          <span>人工参与时长（小时，可填小数，如 0.1 = 6 分钟）：我手动发消息后 AI 只写草稿，到期回到全局档位</span>
          <input type="number" min={0.05} step={0.05} value={form.takeoverHours} disabled={form.takeoverForever} onChange={(e) => set('takeoverHours', Number(e.target.value))} />
        </label>
        <label className="check">
          <input type="checkbox" checked={form.takeoverForever} onChange={(e) => set('takeoverForever', e.target.checked)} />
          人工参与直到我点「恢复自动」
        </label>
        <label className="check">
          <input type="checkbox" checked={form.attentionSound} onChange={(e) => set('attentionSound', e.target.checked)} />
          「需要你处理」的桌面通知带提示音
        </label>
        <label className="field">
          <span>暂不感兴趣：默认多少天后再联系</span>
          <input type="number" min={1} value={form.recontactDays} onChange={(e) => set('recontactDays', Math.round(Number(e.target.value)))} />
        </label>
        <label className="field">
          <span>我的号码（每行一个，这些号码发来的消息不建档）</span>
          <textarea rows={2} value={lines(form.ownPhones)} onChange={(e) => set('ownPhones', parseLines(e.target.value))} />
        </label>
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
            {x.phone.endsWith('@lid') ? '号码待解析' : `+${x.phone}`} {x.note && `（${x.note}）`} <span className="muted">{fmtTime(x.createdAt)}</span>{' '}
            <button type="button" className="link-button" onClick={() => void window.api.flow.unignore(x.phone).then(load)}>移除</button>
          </li>
        ))}
      </ul>
    </section>
  )
}
