/** AI 回复页的专门组件：全局档位（切到自动前看采纳率）、AI 可处理的阶段、按触发类型 / 阶段的档位。 */
import { createContext, useContext } from 'react'
import type { AiSettingsView, AiTriggerName, TierName } from '../../../../preload/api'
import { stageIs } from '../../../../core/stages'
import { useGroup } from './form'

export const AI_GROUP = 'ai.settings'
export const TIER_LABELS: Record<TierName, string> = { shadow: '影子', draft: '草稿', auto: '自动' }
const TIER_HINTS: Record<TierName, string> = { shadow: '只记录 AI 会怎么写', draft: '我审核后发', auto: '没被拦下的直接进发件箱' }
const TRIGGER_LABELS: Record<AiTriggerName, string> = { reply: '回复', followup: '跟进', stage_notice: '阶段通知', recontact: '再次联系' }

/** AI 页的辅助信息（模型列表、密钥状态、今天的用量……），由 AI 页读取后提供 */
export const AiViewContext = createContext<{ view: AiSettingsView; reload: () => void } | null>(null)
export function useAiView(): { view: AiSettingsView; reload: () => void } {
  const v = useContext(AiViewContext)
  if (!v) throw new Error('useAiView 只能在 AI 回复页里用')
  return v
}

/** 切到自动档前看同类草稿的采纳率：不到 80% 或样本不足 30 条时提醒，但允许坚持 */
async function confirmAuto(trigger: AiTriggerName | null, stage: string | null): Promise<boolean> {
  const a = await window.api.ai.adoption(trigger, stage)
  if (a.ok) return true
  const why = a.samples < 30 ? `同类草稿只有 ${a.samples} 条（不到 30 条）` : `最近 ${a.samples} 条同类草稿的采纳率只有 ${Math.round((a.rate ?? 0) * 100)}%（不到 80%）`
  return window.confirm(`${why}，现在切到自动档可能发出你不满意的话。仍然切到自动？`)
}

export function TierGlobalWidget(): React.JSX.Element {
  const { values, set } = useGroup(AI_GROUP)
  const current = values.tierGlobal as TierName
  const choose = async (t: TierName): Promise<void> => {
    if (t === 'auto' && !(await confirmAuto(null, null))) return
    set('tierGlobal', t)
  }
  return (
    <div className="setting-row">
      <div className="setting-label">
        <label id="tierGlobal-label">全局档位</label>
        <p className="setting-desc">{TIER_HINTS[current]}。下面「高级」里可以按触发类型、阶段单独设置。</p>
      </div>
      <div className="setting-control">
        <span className="segmented" role="radiogroup" aria-labelledby="tierGlobal-label">
          {(Object.keys(TIER_LABELS) as TierName[]).map((t) => (
            <label key={t} className={current === t ? 'seg active' : 'seg'} title={TIER_HINTS[t]}>
              <input type="radio" name="tierGlobal" checked={current === t} onChange={() => void choose(t)} />
              {TIER_LABELS[t]}
            </label>
          ))}
        </span>
      </div>
    </div>
  )
}

export function StagesWidget(): React.JSX.Element {
  const { values, set } = useGroup(AI_GROUP)
  const { view } = useAiView()
  const allowed = (values.allowedStages as string[]) ?? []
  return (
    <fieldset className="setting-block">
      <legend>AI 可处理的阶段</legend>
      <p className="setting-desc">标「只写草稿」的阶段勾了也只写草稿：不自动发、不改资料、不推进阶段。明确拒绝 / 不符合要求不调用 AI。</p>
      <div className="chips">
        {view.stageChoices.map((s) => (
          <label key={s} className="chip">
            <input type="checkbox" checked={allowed.includes(s)} onChange={(e) => set('allowedStages', e.target.checked ? [...allowed, s] : allowed.filter((x) => x !== s))} />
            {s}
            {stageIs(s, 'aiFollowupOnly') ? '（只跟进）' : stageIs(s, 'aiDraftOnly') ? '（只写草稿）' : ''}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export function TierOverridesWidget(): React.JSX.Element {
  const { values, set } = useGroup(AI_GROUP)
  const { view } = useAiView()
  const overrides = (values.tierOverrides as Record<string, TierName>) ?? {}
  const change = async (key: string, tier: TierName | ''): Promise<void> => {
    if (tier === 'auto') {
      const [trig, stage] = key.split('|')
      if (!(await confirmAuto(trig === '*' ? null : (trig as AiTriggerName), stage === '*' ? null : (stage ?? null)))) return
    }
    const next = { ...overrides }
    if (tier === '') delete next[key]
    else next[key] = tier
    set('tierOverrides', next)
  }
  const select = (key: string, label: string): React.JSX.Element => (
    <label key={key} className="inline">
      <span>{label}</span>
      <select value={overrides[key] ?? ''} onChange={(e) => void change(key, e.target.value as TierName | '')} aria-label={`档位：${label}`}>
        <option value="">跟随上一级</option>
        {(Object.keys(TIER_LABELS) as TierName[]).map((t) => <option key={t} value={t}>{TIER_LABELS[t]}（{TIER_HINTS[t]}）</option>)}
      </select>
    </label>
  )
  return (
    <fieldset className="setting-block">
      <legend>按触发类型和阶段的档位</legend>
      <p className="setting-desc">优先级：触发 + 阶段 &gt; 触发 &gt; 阶段 &gt; 全局。影子档：跟进和阶段通知只提醒你。被拦下的内容在自动档也会变成草稿并通知你。</p>
      <div className="tier-grid">
        {(Object.keys(TRIGGER_LABELS) as AiTriggerName[]).map((t) => select(`${t}|*`, TRIGGER_LABELS[t]))}
        {view.stageChoices.map((s) => select(`*|${s}`, `阶段「${s}」`))}
      </div>
    </fieldset>
  )
}
