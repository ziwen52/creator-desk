import { useEffect, useState } from 'react'
import type { FlowRuleInputView, FlowRuleView, FlowSettingsView } from '../../../../preload/api'
import { STAGE } from '../../../../core/stages'
import { useSavePart } from './form'

type Meta = FlowSettingsView['meta']
/** 表里的一行：已有规则带 id；新增的 id 为负数（保存时新建） */
type Row = FlowRuleInputView & { id: number }

const EMPTY: FlowRuleInputView = { coopType: null, stage: STAGE.received, trigger: 'stay', waitMinutes: 60, round: 1, action: 'remind_me', enabled: true }
const inputOf = (r: FlowRuleView | Row): FlowRuleInputView => ({ coopType: r.coopType, stage: r.stage, trigger: r.trigger, waitMinutes: r.waitMinutes, round: r.round, action: r.action, enabled: r.enabled })
const same = (a: FlowRuleInputView, b: FlowRuleInputView): boolean => JSON.stringify(inputOf(a as Row)) === JSON.stringify(inputOf(b as Row))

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

function RuleRow(props: { r: Row; meta: Meta; changed: boolean; onChange: (r: Row) => void; onRemove: () => void }): React.JSX.Element {
  const { r } = props
  const set = <K extends keyof FlowRuleInputView>(k: K, v: FlowRuleInputView[K]): void => props.onChange({ ...r, [k]: v })
  return (
    <tr className={props.changed ? 'changed' : undefined}>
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
      <td><button type="button" className="link-button" onClick={props.onRemove}>删除</button></td>
    </tr>
  )
}

/**
 * 流程规则：每条一行；新增、修改、删除都跟着页面底部的「保存」一起保存。
 * 同一阶段同一触发条件按「第几次」依次执行。「恢复默认」立即生效。
 */
export function RulesEditor(props: { view: FlowSettingsView; onChanged: () => void }): React.JSX.Element {
  const saved = props.view.rules
  const [rows, setRows] = useState<Row[]>(saved)
  const [nextId, setNextId] = useState(-1)
  useEffect(() => setRows(saved), [saved])

  const original = new Map(saved.map((r) => [r.id, r]))
  const added = rows.filter((r) => r.id < 0)
  const edited = rows.filter((r) => r.id > 0 && original.has(r.id) && !same(original.get(r.id)!, r))
  const removed = saved.filter((r) => !rows.some((x) => x.id === r.id))
  const count = added.length + edited.length + removed.length

  useSavePart('flow-rules', {
    dirty: count > 0,
    count,
    // 表里有重复的就什么都不保存（这页的其他设置也不保存）
    check: () => {
      const seen = new Set<string>()
      for (const r of rows) {
        const k = JSON.stringify([r.coopType, r.stage, r.trigger, r.round])
        if (seen.has(k)) throw new Error(`流程规则里有两条「${r.coopType ?? '全部'} / ${r.stage} / ${props.view.meta.triggers.find((t) => t.value === r.trigger)?.label ?? r.trigger} / 第 ${r.round} 次」，请改掉一条`)
        seen.add(k)
      }
    },
    // 按「先删、再改、再加」保存：同一阶段同一触发同一次数换成新规则时不冲突
    save: async () => {
      let wrote = false
      try {
        for (const r of removed) await window.api.flow.removeRule(r.id).then(() => (wrote = true))
        for (const r of edited) await window.api.flow.saveRule(r.id, inputOf(r)).then(() => (wrote = true))
        for (const r of added) await window.api.flow.saveRule(null, inputOf(r)).then(() => (wrote = true))
      } catch (e) {
        // 已经写进去一部分：按实际保存的重新显示
        if (wrote) props.onChanged()
        throw e
      }
      props.onChanged()
    },
    reset: () => setRows(saved)
  })

  const reset = (): void => {
    if (window.confirm('恢复默认规则？现有规则会被清空（立即生效，表里没保存的修改也会丢掉）。')) void window.api.flow.resetRules().then(props.onChanged)
  }
  return (
    <div className="stack">
      <p className="setting-desc">
        第 1 次从触发时刻（进入阶段 / 开场白发出 / 再联系日期当天 0 点）算等待时间，之后每次从上一次发出时算；达人回复、我手动发消息都会重新计时。关口和人工阶段只能「只提醒我」。
        规则只决定什么时候、给谁、触发哪种 AI 消息（对方没回复 → 跟进；阶段停留 → 停留提醒；到了再联系日期 → 再次联系），写什么由 AI 决定。AI 关闭、影子档或没有接手时只通知你，软件不会自动发范例。
      </p>
      <div className="table-wrap preview">
        <table className="grid">
          <thead>
            <tr><th>启用</th><th>合作类型</th><th>阶段</th><th>触发条件</th><th>等待时间</th><th>第几次</th><th>动作</th><th /></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <RuleRow
                key={r.id}
                r={r}
                meta={props.view.meta}
                changed={r.id < 0 || edited.includes(r)}
                onChange={(n) => setRows((list) => list.map((x) => (x.id === r.id ? n : x)))}
                onRemove={() => setRows((list) => list.filter((x) => x.id !== r.id))}
              />
            ))}
          </tbody>
        </table>
      </div>
      {removed.length > 0 && <p className="muted">保存后删除 {removed.length} 条规则。</p>}
      <div className="toolbar">
        <button
          type="button"
          className="button secondary"
          onClick={() => {
            setRows((list) => [...list, { ...EMPTY, id: nextId }])
            setNextId((n) => n - 1)
          }}
        >
          新增规则
        </button>
        <button type="button" className="button secondary" onClick={reset}>恢复默认</button>
      </div>
    </div>
  )
}
