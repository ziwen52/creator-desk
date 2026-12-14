import { useState } from 'react'
import type { AiSettingsData, AiSettingsView, AiTriggerName, AiTryView } from '../../../../preload/api'
import { errorText } from '../../ui'

const TRIGGERS: { value: AiTriggerName; label: string }[] = [
  { value: 'reply', label: '回复' },
  { value: 'followup', label: '跟进' },
  { value: 'stage_notice', label: '阶段通知' },
  { value: 'recontact', label: '再次联系' }
]

/** 回复规则（可按合作类型分开写）+ 内容底线 + 预览拼好的完整内容 + 用最近一条消息试一下。 */
export function AiRules(props: { view: AiSettingsView; form: AiSettingsData; set: <K extends keyof AiSettingsData>(k: K, v: AiSettingsData[K]) => void }): React.JSX.Element {
  const { form, set } = props
  const [coop, setCoop] = useState<string>('')
  const [creatorId, setCreatorId] = useState<number | ''>('')
  const [trigger, setTrigger] = useState<AiTriggerName>('reply')
  const [preview, setPreview] = useState<string | null>(null)
  const [tried, setTried] = useState<AiTryView | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const rulesText = coop ? (form.rules.byCoopType[coop] ?? '') : form.rules.default
  const setRules = (v: string): void =>
    set('rules', coop ? { ...form.rules, byCoopType: { ...form.rules.byCoopType, [coop]: v } } : { ...form.rules, default: v })
  const effective = (coop ? form.rules.byCoopType[coop] : '')?.trim() || form.rules.default

  const toggleBaseline = (on: boolean): void => {
    if (!on && !window.confirm('关闭内容底线后，AI 不再收到「不要求评价、不提退款返现、不编造信息、没把握就交给你」这些提醒（程序的拦截照常）。确定关闭？')) return
    set('baselineEnabled', on)
  }
  const input = (): { creatorId: number; trigger: AiTriggerName; rules: string } | null => {
    if (creatorId === '') {
      setError('先填一个达人编号（达人页的 #编号）')
      return null
    }
    setError(null)
    return { creatorId, trigger, rules: effective }
  }
  const doPreview = (): void => {
    const i = input()
    if (i) window.api.ai.preview(i).then((r) => setPreview(r.full), (e: unknown) => setError(errorText(e)))
  }
  const doTry = (): void => {
    const i = input()
    if (!i) return
    setBusy(true)
    setTried(null)
    window.api.ai
      .tryRules(i)
      .then(setTried)
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false))
  }

  return (
    <>
      <fieldset className="field span-2">
        <legend>回复规则（AI 写话的依据；程序里没有任何业务话术，也不会改 AI 写的字）</legend>
        <label className="inline">
          <span>合作类型</span>
          <select value={coop} onChange={(e) => setCoop(e.target.value)}>
            <option value="">默认（所有类型）</option>
            {props.view.coopTypes.map((c) => <option key={c} value={c}>{c}{form.rules.byCoopType[c]?.trim() ? '（单独写了）' : ''}</option>)}
          </select>
        </label>
        <textarea rows={10} value={rulesText} onChange={(e) => setRules(e.target.value)} placeholder={coop ? '留空 = 用默认规则' : '写给 AI 的回复规则：语气、称呼、每个阶段怎么说、哪些问题怎么答……'} />
      </fieldset>

      <fieldset className="field span-2">
        <legend>固定底线</legend>
        <p className="muted">技术规则（不能删除）：</p>
        <pre className="prompt-preview small">{props.view.techRules}</pre>
        <label className="check">
          <input type="checkbox" checked={form.baselineEnabled} onChange={(e) => toggleBaseline(e.target.checked)} />
          内容底线（默认打开；每次调用的记录里会写明当时是否打开）
        </label>
        <textarea rows={5} value={form.baselineText} disabled={!form.baselineEnabled} onChange={(e) => set('baselineText', e.target.value)} />
        <div className="toolbar">
          <button type="button" className="link-button" onClick={() => set('baselineText', props.view.defaultBaseline)}>恢复默认内容</button>
          <button
            type="button"
            className="link-button danger"
            onClick={() => window.confirm('删除内容底线的全部文字？（程序的拦截照常）') && (set('baselineText', ''), set('baselineEnabled', false))}
          >
            删除
          </button>
        </div>
      </fieldset>

      <fieldset className="field span-2">
        <legend>预览 / 试一下（只显示，不发送、不改任何数据）</legend>
        <div className="toolbar wrap">
          <label className="inline">
            <span>达人编号 #</span>
            <input className="short" type="number" min={1} value={creatorId} onChange={(e) => setCreatorId(e.target.value ? Number(e.target.value) : '')} />
          </label>
          <select value={trigger} onChange={(e) => setTrigger(e.target.value as AiTriggerName)} aria-label="触发类型">
            {TRIGGERS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
          <button type="button" className="button secondary" onClick={doPreview}>预览完整内容</button>
          <button type="button" className="button secondary" disabled={busy} onClick={doTry}>{busy ? '调用中…' : '用最近一条消息试一下'}</button>
          {error && <span className="error" role="alert">{error}</span>}
        </div>
        <p className="muted">用的是上面正在编辑的回复规则（还没保存也可以试）；其他设置用已保存的。</p>
        {tried && (
          <div className="ai-try">
            {tried.ok && tried.output ? (
              <>
                <p><b>回复：</b>{tried.output.reply ?? '（不需要回复）'}</p>
                <p className="muted">
                  意向 {tried.output.intent}（{tried.output.intent_reason}）· 把握 {tried.output.confidence} · 阶段建议 {JSON.stringify(tried.output.suggested_stage)}
                  {tried.output.needs_human ? ` · 需要人工：${tried.output.needs_human_reason ?? ''}` : ''}
                </p>
                {tried.blocked.length > 0 && <p className="warn">会被拦下：{tried.blocked.join('；')}</p>}
              </>
            ) : (
              <p className="error">{tried.error}</p>
            )}
            <p className="muted">{tried.adapter ?? ''} {tried.model ?? ''} · {Math.round(tried.durationMs / 100) / 10} 秒</p>
          </div>
        )}
        {preview && <pre className="prompt-preview">{preview}</pre>}
      </fieldset>
    </>
  )
}
