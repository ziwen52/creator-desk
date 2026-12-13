import { useState } from 'react'
import type { FlowRuleInputView, FlowRuleView, FlowSettingsView } from '../../../../preload/api'
import { errorText } from '../../ui'

type Meta = FlowSettingsView['meta']

const EMPTY: FlowRuleInputView = { coopType: null, stage: '已收货', trigger: 'stay', waitMinutes: 60, round: 1, action: 'remind_me', purpose: null, enabled: true }

/** 等待时间：分钟 ↔「数值 + 单位」 */
function WaitInput(props: { minutes: number; onChange: (m: number) => void }): React.JSX.Element {
  const unit = props.minutes % 1440 === 0 && props.minutes > 0 ? 1440 : props.minutes % 60 === 0 && props.minutes > 0 ? 60 : 1
  return (
    <span className="inline">
      <input className="short" type="number" min={0} value={props.minutes / unit} onChange={(e) => props.onChange(Math.max(0, Math.round(Number(e.target.value) * unit)))} aria-label="等待时间" />
      <select value={unit} onChange={(e) => props.onChange(Math.round((props.minutes / unit) * Number(e.target.value)))} aria-label="单位">
        <option value={1}>分钟</option>
        <option value={60}>小时</option>
        <option value={1440}>天</option>
      </select>
    </span>
  )
}

function RuleRow(props: { rule: FlowRuleView | null; meta: Meta; onSaved: () => void; onCancel?: () => void }): React.JSX.Element {
  const [r, setR] = useState<FlowRuleInputView>(props.rule ?? EMPTY)
  const [error, setError] = useState<string | null>(null)
  const dirty = props.rule === null || JSON.stringify({ ...props.rule, id: undefined }) !== JSON.stringify({ ...r, id: undefined })
  const set = <K extends keyof FlowRuleInputView>(k: K, v: FlowRuleInputView[K]): void => setR((x) => ({ ...x, [k]: v }))
  const save = (): void => {
    window.api.flow
      .saveRule(props.rule?.id ?? null, { ...r, purpose: r.action === 'send' ? r.purpose : null })
      .then(() => {
        setError(null)
        props.onSaved()
      })
      .catch((e: unknown) => setError(errorText(e)))
  }
  return (
    <tr>
      <td><input type="checkbox" checked={r.enabled} onChange={(e) => set('enabled', e.target.checked)} aria-label="启用" /></td>
      <td>
        <select value={r.coopType ?? ''} onChange={(e) => set('coopType', e.target.value || null)} aria-label="合作类型">
          <option value="">全部</option>
          {props.meta.coopTypes.map((t) => <option key={t}>{t}</option>)}
        </select>
      </td>
      <td><select value={r.stage} onChange={(e) => set('stage', e.target.value)} aria-label="阶段">{props.meta.stages.map((s) => <option key={s}>{s}</option>)}</select></td>
      <td>
        <select value={r.trigger} onChange={(e) => set('trigger', e.target.value as FlowRuleInputView['trigger'])} aria-label="触发条件">
          {props.meta.triggers.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
      </td>
      <td><WaitInput minutes={r.waitMinutes} onChange={(m) => set('waitMinutes', m)} /></td>
      <td><input className="short" type="number" min={1} max={20} value={r.round} onChange={(e) => set('round', Math.max(1, Math.round(Number(e.target.value))))} aria-label="第几次" /></td>
      <td>
        <select value={r.action} onChange={(e) => set('action', e.target.value as FlowRuleInputView['action'])} aria-label="动作">
          {props.meta.actions.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
        </select>
      </td>
      <td>
        {r.action === 'send' && (
          <select value={r.purpose ?? ''} onChange={(e) => set('purpose', e.target.value || null)} aria-label="话术用途">
            <option value="">{r.stage === '合作准备中' ? '按缺项选话术' : '选择'}</option>
            {props.meta.purposes.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        )}
      </td>
      <td>
        {dirty && <button type="button" className="link-button" onClick={save}>保存</button>}{' '}
        {props.rule ? (
          <button type="button" className="link-button danger" onClick={() => window.confirm('删除这条规则？') && void window.api.flow.removeRule(props.rule!.id).then(props.onSaved)}>删除</button>
        ) : (
          <button type="button" className="link-button" onClick={props.onCancel}>取消</button>
        )}
        {error && <div className="error">{error}</div>}
      </td>
    </tr>
  )
}

/** 流程规则：每条一行，改完点保存；同一阶段同一触发条件按「第几次」依次执行。 */
export function RulesEditor(props: { view: FlowSettingsView; onChanged: () => void }): React.JSX.Element {
  const [adding, setAdding] = useState(false)
  const reset = (): void => {
    if (window.confirm('恢复默认规则？现有规则会被清空。')) void window.api.flow.resetRules().then(props.onChanged)
  }
  return (
    <div className="stack">
      <p className="muted">
        第 1 次从触发时刻（进入阶段 / 开场白发出 / 再联系日期当天 0 点）算等待时间，之后每次从上一次发出时算；达人回复、人工接管结束都会重新计时。关口和人工阶段只能「只提醒我」。
      </p>
      <div className="table-wrap preview">
        <table className="grid">
          <thead>
            <tr><th>启用</th><th>合作类型</th><th>阶段</th><th>触发条件</th><th>等待时间</th><th>第几次</th><th>动作</th><th>话术用途</th><th /></tr>
          </thead>
          <tbody>
            {props.view.rules.map((r) => <RuleRow key={`${r.id}-${JSON.stringify(r)}`} rule={r} meta={props.view.meta} onSaved={props.onChanged} />)}
            {adding && <RuleRow rule={null} meta={props.view.meta} onSaved={() => { setAdding(false); props.onChanged() }} onCancel={() => setAdding(false)} />}
          </tbody>
        </table>
      </div>
      <div className="toolbar">
        <button type="button" className="button secondary" onClick={() => setAdding(true)} disabled={adding}>新增规则</button>
        <button type="button" className="button secondary" onClick={reset}>恢复默认</button>
      </div>
    </div>
  )
}
