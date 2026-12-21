import { useCallback, useEffect, useState } from 'react'
import type { AiSettingsData, AiSettingsView, AiTriggerName, TierName } from '../../../../preload/api'
import { errorText } from '../../ui'
import { AiAdapters } from './AiAdapters'
import { AiRules } from './AiRules'
import { stageIs } from '../../../../core/stages'

const TIER_LABELS: Record<TierName, string> = { shadow: '影子（只记录）', draft: '草稿（我审核后发）', auto: '自动（没被拦下的直接进发件箱）' }
const TRIGGER_LABELS: Record<AiTriggerName, string> = { reply: '回复', followup: '跟进', stage_notice: '阶段通知', recontact: '再次联系' }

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
      <p className="muted">
        发给 AI 的内容：最近 20 条聊天（号码和邮箱已遮盖）、达人资料（不含手机号）、品牌事实卡、范例和回复规则，会发给你选的 AI 服务商。对方发的图片也会发给 AI 服务商识别（每张只识别一次，以后只发文字描述）。
      </p>
      {view.factsMissing && <p className="warn-text">没有事实卡，AI 回答产品问题容易编造。请到「素材库 → 品牌事实卡」填写产品卖点、材质、尺码等。</p>}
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
              {stageIs(s, 'aiFollowupOnly') ? '（只跟进）' : ''}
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

        <fieldset className="field span-2">
          <legend>看图（对方发来的图片：识别一次，存下文字描述给 AI 参考）</legend>
          <label className="check">
            <input type="checkbox" checked={form.visionEnabled} onChange={(e) => set('visionEnabled', e.target.checked)} />
            识别图片
          </label>
          <label className="inline">
            <span>看图用哪个适配器</span>
            <select value={form.visionAdapter} onChange={(e) => set('visionAdapter', e.target.value as AiSettingsData['visionAdapter'])}>
              <option value="auto">自动（主用支持就用主用，否则用备用）</option>
              <option value="primary">主用</option>
              <option value="backup">备用</option>
            </select>
          </label>
          <label className="inline">
            <span>每天最多看图（次）</span>
            <input type="number" min={1} value={form.visionDailyLimit} onChange={(e) => set('visionDailyLimit', Math.round(Number(e.target.value)))} />
          </label>
          <p className="muted">今天已看图 {view.vision.today} / {view.vision.limit} 次。CLI 适配器不能看图；Ollama 只有视觉模型能看图。</p>
          {form.visionEnabled && !view.vision.available && (
            <p className="warn-text">已保存的设置里没有能看图的适配器：对方发来的图片在聊天记录里只会写「暂时看不到内容」。</p>
          )}
        </fieldset>

        <label className="field">
          <span>把握度阈值（低于这个值变草稿，0–1）</span>
          <input type="number" min={0} max={1} step={0.05} value={form.confidenceThreshold} onChange={(e) => set('confidenceThreshold', Number(e.target.value))} />
        </label>
        <label className="field">
          <span>合并等待（秒）：对方最后一条消息后等多久再调用</span>
          <input type="number" min={0} max={120} value={form.mergeWaitSec} onChange={(e) => set('mergeWaitSec', Math.round(Number(e.target.value)))} />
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
          <span>AI 记录保留天数（对方发来的图片也保留这么久）</span>
          <input type="number" min={1} value={form.retentionDays} onChange={(e) => set('retentionDays', Math.round(Number(e.target.value)))} />
        </label>

<p className="muted span-2">
          自动发送前只拦这五种情况（命中就变成草稿等我看）：AI 自己标了需要人工、置信度低于阈值、AI 自己标了涉及金额或承诺、回复里有白名单以外的链接、和我方最近 3 条几乎一样。
          软件不用关键词检查回复内容，措辞的底线写在「内容底线」里交给 AI。
        </p>
      </div>
      <div className="toolbar">
        <button type="button" className="button" onClick={save}>保存 AI 设置</button>
        {message && <span className="muted" role="status">{message}</span>}
        {error && <span className="error" role="alert">{error}</span>}
      </div>
    </section>
  )
}
