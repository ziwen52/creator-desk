import { useCallback, useEffect, useState } from 'react'
import type { AiSettingsData, AiSettingsView, AiTriggerName, OptionalCheckName, TierName } from '../../../../preload/api'
import { errorText } from '../../ui'
import { AiAdapters } from './AiAdapters'
import { AiRules } from './AiRules'

const TIER_LABELS: Record<TierName, string> = { shadow: '影子（只记录）', draft: '草稿（我审核后发）', auto: '自动（没被拦下的直接进发件箱）' }
const TRIGGER_LABELS: Record<AiTriggerName, string> = { reply: '回复', followup: '跟进', stage_notice: '阶段通知', recontact: '再次联系' }
const lines = (v: string[]): string => v.join('\n')
const parseLines = (s: string): string[] => s.split('\n').map((x) => x.trim()).filter((x) => x !== '')

/** 设置页「AI」：总开关、模型、回复规则、预览、可以处理的阶段、档位、阈值和上限、拦截。 */
export function AiSettingsPanel(): React.JSX.Element {
  const [view, setView] = useState<AiSettingsView | null>(null)
  const [form, setForm] = useState<AiSettingsData | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const apply = (v: AiSettingsView): void => {
    setView(v)
    setForm(v.settings)
  }
  const load = useCallback(() => void window.api.ai.get().then(apply), [])
  useEffect(load, [load])
  if (!view || !form) return <p className="muted">加载中…</p>
  const set = <K extends keyof AiSettingsData>(k: K, v: AiSettingsData[K]): void => setForm((f) => (f ? { ...f, [k]: v } : f))

  const save = (): void => {
    window.api.ai
      .save(form)
      .then((v) => {
        apply(v)
        setError(null)
        setMessage('已保存，立即生效')
      })
      .catch((e: unknown) => {
        setMessage(null)
        setError(errorText(e))
      })
  }

  /** 切到自动档前看同类草稿的采纳率：不到 80% 或样本不足 30 条时提醒，但允许坚持 */
  const setTier = async (key: string, tier: TierName | ''): Promise<void> => {
    if (tier === 'auto') {
      const [trig, stage] = key.split('|')
      const a = await window.api.ai.adoption(trig === '*' ? null : (trig as AiTriggerName), stage === '*' ? null : (stage ?? null))
      if (!a.ok) {
        const why = a.samples < 30 ? `同类草稿只有 ${a.samples} 条（不到 30 条）` : `最近 ${a.samples} 条同类草稿的采纳率只有 ${Math.round((a.rate ?? 0) * 100)}%（不到 80%）`
        if (!window.confirm(`${why}，现在切到自动档可能发出你不满意的话。仍然切到自动？`)) return
      }
    }
    const next = { ...form.tierOverrides }
    if (tier === '') delete next[key]
    else next[key] = tier
    set('tierOverrides', next)
  }
  const setGlobal = async (tier: TierName): Promise<void> => {
    if (tier === 'auto') {
      const a = await window.api.ai.adoption(null, null)
      if (!a.ok && !window.confirm(`最近 ${a.samples} 条草稿的采纳率 ${a.rate === null ? '无数据' : `${Math.round(a.rate * 100)}%`}（要求至少 30 条、80% 以上）。仍然把全局切到自动？`)) return
    }
    set('tierGlobal', tier)
  }
  const tierSelect = (key: string): React.JSX.Element => (
    <select value={form.tierOverrides[key] ?? ''} onChange={(e) => void setTier(key, e.target.value as TierName | '')} aria-label={`档位 ${key}`}>
      <option value="">跟随上一级</option>
      {(Object.keys(TIER_LABELS) as TierName[]).map((t) => <option key={t} value={t}>{TIER_LABELS[t]}</option>)}
    </select>
  )

  return (
    <section className="send-settings" aria-label="AI">
      <h2>AI 回复</h2>
      <p className="muted">
        AI 只负责写要发的话和判断意向；发送一律走发件箱，发送前的实时检查和安全阀照常生效。审核通过 / 打回 / 跳过、产品讲解、待下单、标骗子、改政策只能由你操作。今天已调用 {view.today.calls} / {view.today.limit} 次。
      </p>
      <div className="form-grid">
        <label className="check span-2">
          <input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} />
          <b>AI 总开关</b>（关掉 = 回到 M3 的做法；托盘菜单里也能开关）
        </label>
        <AiAdapters view={view} primary={form.primary} backup={form.backup} onChange={(slot, v) => set(slot, v)} onView={(v) => (setView(v), setForm((f) => (f ? { ...f, enabled: v.settings.enabled } : f)))} />
        <AiRules view={view} form={form} set={set} />

        <fieldset className="field span-2">
          <legend>AI 可以处理的阶段（产品讲解、待下单永远不交给 AI；明确拒绝 / 不符合要求只通知你）</legend>
          {view.stageChoices.map((s) => (
            <label key={s} className="chip">
              <input type="checkbox" checked={form.allowedStages.includes(s)} onChange={(e) => set('allowedStages', e.target.checked ? [...form.allowedStages, s] : form.allowedStages.filter((x) => x !== s))} />
              {s}
              {s === '已建联' ? '（只跟进）' : ''}
            </label>
          ))}
        </fieldset>

        <fieldset className="field span-2">
          <legend>档位（优先级：触发 + 阶段 &gt; 触发 &gt; 阶段 &gt; 全局）</legend>
          <label className="inline">
            <span>全局</span>
            <select value={form.tierGlobal} onChange={(e) => void setGlobal(e.target.value as TierName)}>
              {(Object.keys(TIER_LABELS) as TierName[]).map((t) => <option key={t} value={t}>{TIER_LABELS[t]}</option>)}
            </select>
          </label>
          <div className="tier-grid">
            {(Object.keys(TRIGGER_LABELS) as AiTriggerName[]).map((t) => (
              <label key={t} className="inline">
                <span>{TRIGGER_LABELS[t]}</span>
                {tierSelect(`${t}|*`)}
              </label>
            ))}
            {view.stageChoices.map((s) => (
              <label key={s} className="inline">
                <span>阶段「{s}」</span>
                {tierSelect(`*|${s}`)}
              </label>
            ))}
          </div>
          <p className="muted">影子档：只记录「AI 会怎么写」，跟进和阶段通知照 M3 的方式发范例（没有范例就通知你）。被拦下的内容在自动档也会变成草稿并通知你。</p>
        </fieldset>

        <label className="field">
          <span>把握度阈值（低于这个值变草稿，0–1）</span>
          <input type="number" min={0} max={1} step={0.05} value={form.confidenceThreshold} onChange={(e) => set('confidenceThreshold', Number(e.target.value))} />
        </label>
        <label className="field">
          <span>合并等待（秒）：对方最后一条消息后等多久再调用</span>
          <input type="number" min={0} value={form.mergeWaitSec} onChange={(e) => set('mergeWaitSec', Math.round(Number(e.target.value)))} />
        </label>
        <label className="field">
          <span>每天最多调用次数</span>
          <input type="number" min={1} value={form.dailyCallLimit} onChange={(e) => set('dailyCallLimit', Math.round(Number(e.target.value)))} />
        </label>
        <label className="field">
          <span>每位达人每天最多 AI 消息</span>
          <input type="number" min={1} value={form.perCreatorDaily} onChange={(e) => set('perCreatorDaily', Math.round(Number(e.target.value)))} />
        </label>
        <label className="field">
          <span>单次调用超时（秒）</span>
          <input type="number" min={5} value={form.timeoutSec} onChange={(e) => set('timeoutSec', Math.round(Number(e.target.value)))} />
        </label>
        <label className="field">
          <span>AI 记录保留天数</span>
          <input type="number" min={1} value={form.retentionDays} onChange={(e) => set('retentionDays', Math.round(Number(e.target.value)))} />
        </label>

        <fieldset className="field span-2">
          <legend>可选拦截（默认全部关闭；固定拦截：需要人工、把握度低、涉及钱或承诺、白名单外的链接、和最近 3 条几乎一样）</legend>
          {(Object.keys(view.checkLabels) as OptionalCheckName[]).map((k) => (
            <label key={k} className="chip">
              <input type="checkbox" checked={form.optionalChecks[k]} onChange={(e) => set('optionalChecks', { ...form.optionalChecks, [k]: e.target.checked })} />
              {view.checkLabels[k]}
            </label>
          ))}
          <label className="inline">
            <span>超长的字数</span>
            <input className="short" type="number" min={20} value={form.maxLength} onChange={(e) => set('maxLength', Math.round(Number(e.target.value)))} />
          </label>
        </fieldset>
        <label className="field span-2">
          <span>拦截词（每行一个；回复里出现就变草稿）</span>
          <textarea rows={3} value={lines(form.blockWords)} onChange={(e) => set('blockWords', parseLines(e.target.value))} />
        </label>
      </div>
      <div className="toolbar">
        <button type="button" className="button" onClick={save}>保存 AI 设置</button>
        {message && <span className="muted" role="status">{message}</span>}
        {error && <span className="error" role="alert">{error}</span>}
      </div>
    </section>
  )
}
