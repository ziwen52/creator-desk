import { useState } from 'react'
import type { AiSettingsData, AiTriggerName, AiTryView } from '../../../../preload/api'
import { errorText } from '../../ui'
import { AI_GROUP, useAiView } from './ai-widgets'
import { useGroup } from './form'


type Rules = AiSettingsData['rules']

/** 回复规则：默认一份，可以按合作类型分开写 */
export function RulesWidget(): React.JSX.Element {
  const { values, set } = useGroup(AI_GROUP)
  const { view } = useAiView()
  const rules = values.rules as Rules
  const [coop, setCoop] = useState<string>('')
  const rulesText = coop ? (rules.byCoopType[coop] ?? '') : rules.default
  const setRules = (v: string): void => set('rules', coop ? { ...rules, byCoopType: { ...rules.byCoopType, [coop]: v } } : { ...rules, default: v })
  return (
    <fieldset className="setting-block">
      <legend>回复规则</legend>
      <p className="setting-desc">AI 写话的依据：语气、称呼、每个阶段怎么说、哪些问题怎么答。程序里没有任何业务话术，也不会改 AI 写的字。</p>
      <label className="inline">
        <span>合作类型</span>
        <select value={coop} onChange={(e) => setCoop(e.target.value)}>
          <option value="">默认（所有类型）</option>
          {view.coopTypes.map((c) => <option key={c} value={c}>{c}{rules.byCoopType[c]?.trim() ? '（单独写了）' : ''}</option>)}
        </select>
      </label>
      <textarea rows={10} value={rulesText} onChange={(e) => setRules(e.target.value)} aria-label="回复规则" placeholder={coop ? '留空 = 用默认规则' : '写给 AI 的回复规则：语气、称呼、每个阶段怎么说、哪些问题怎么答……'} />
    </fieldset>
  )
}

/** 固定底线：技术规则（只读）+ 内容底线（可查看、关闭、删除、恢复默认） */
export function BaselineWidget(): React.JSX.Element {
  const { values, set } = useGroup(AI_GROUP)
  const { view } = useAiView()
  const enabled = values.baselineEnabled === true
  const toggle = (on: boolean): void => {
    if (!on && !window.confirm('关闭内容底线后，AI 不再收到「不要求评价、不提退款返现、不编造信息、没把握就交给你」这些提醒（程序的拦截照常）。确定关闭？')) return
    set('baselineEnabled', on)
  }
  return (
    <fieldset className="setting-block">
      <legend>内容底线</legend>
      <label className="check">
        <input type="checkbox" checked={enabled} onChange={(e) => toggle(e.target.checked)} />
        发给 AI（默认打开；每次调用的记录里会写明当时是否打开）
      </label>
      <textarea rows={5} value={String(values.baselineText ?? '')} disabled={!enabled} onChange={(e) => set('baselineText', e.target.value)} aria-label="内容底线" />
      <div className="toolbar">
        <button type="button" className="link-button" onClick={() => set('baselineText', view.defaultBaseline)}>恢复默认内容</button>
        <button type="button" className="link-button" onClick={() => window.confirm('删除内容底线的全部文字？（程序的拦截照常；保存后生效）') && (set('baselineText', ''), set('baselineEnabled', false))}>
          删除
        </button>
      </div>
      <details>
        <summary>技术规则（不能删除）</summary>
        <pre className="prompt-preview small">{view.techRules}</pre>
      </details>
      <p className="setting-desc">
        自动发送前只拦这五种情况（命中就变成草稿等我看）：AI 自己标了需要人工、置信度低于阈值、AI 自己标了涉及金额或承诺、回复里有白名单以外的链接、和我方最近 3 条几乎一样。软件不用关键词检查回复内容。
      </p>
    </fieldset>
  )
}

const TRIGGERS: { value: AiTriggerName; label: string }[] = [
  { value: 'reply', label: '回复' },
  { value: 'followup', label: '跟进' },
  { value: 'stage_notice', label: '阶段通知' },
  { value: 'recontact', label: '再次联系' }
]

/** 预览拼好的完整内容 + 用最近一条消息试一下（用正在编辑的回复规则，不发送、不改数据） */
export function PreviewTry(): React.JSX.Element {
  const { values } = useGroup(AI_GROUP)
  const rules = values.rules as Rules
  const [creatorId, setCreatorId] = useState<number | ''>('')
  const [trigger, setTrigger] = useState<AiTriggerName>('reply')
  const [preview, setPreview] = useState<string | null>(null)
  const [tried, setTried] = useState<AiTryView | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const effective = rules.default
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
      <fieldset className="setting-block">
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
          {error && <span className="warn" role="alert">{error}</span>}
        </div>
        <p className="muted">用的是上面正在编辑的默认回复规则（还没保存也可以试）；按合作类型单独写的规则、其他设置用已保存的。</p>
        {tried && (
          <div className="ai-try">
            {tried.ok && tried.output ? (
              <>
                <p><b>回复：</b>{tried.output.reply ?? '（不需要回复）'}</p>
                <p className="muted">
                  意向备注 {tried.output.intent_note ?? '无'} · 把握 {tried.output.confidence} · 阶段建议 {JSON.stringify(tried.output.suggested_stage)}
                  {tried.output.needs_human ? ` · 需要人工：${tried.output.needs_human_reason ?? ''}` : ''}
                </p>
                {tried.blocked.length > 0 && <p className="warn">会被拦下：{tried.blocked.join('；')}</p>}
              </>
            ) : (
              <p className="warn">{tried.error}</p>
            )}
            <p className="muted">{tried.adapter ?? ''} {tried.model ?? ''} · {Math.round(tried.durationMs / 100) / 10} 秒</p>
          </div>
        )}
        {preview && <pre className="prompt-preview">{preview}</pre>}
      </fieldset>
    </>
  )
}
