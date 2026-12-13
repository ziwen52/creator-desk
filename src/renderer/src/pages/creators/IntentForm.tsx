import { useState } from 'react'
import type { CreatorView, FlowAction, IntentName } from '../../../../preload/api'

const INTENTS: IntentName[] = ['有兴趣', '犹豫', '想要其他产品', '暂不感兴趣', '明确拒绝', '无法判断']

/** 设置意向（这一版由我手动判断；M4 的 AI 写入同一组字段）。 */
export function IntentForm(props: { creator: CreatorView; run: (a: FlowAction, confirmText?: string) => void; busy: boolean }): React.JSX.Element {
  const c = props.creator
  const [intent, setIntent] = useState<IntentName>((c.intent as IntentName | null) ?? '无法判断')
  const [products, setProducts] = useState(c.intentProducts ?? '')
  const [recontactOn, setRecontactOn] = useState(c.recontactOn ?? '')
  const [reason, setReason] = useState('')
  const save = (): void => {
    const confirmText = intent === '明确拒绝' ? '设为「明确拒绝」会加入黑名单并取消全部待发任务，确定？' : undefined
    props.run(
      { kind: 'setIntent', id: c.id, input: { intent, products: products || null, recontactOn: recontactOn || null, reason: reason || null } },
      confirmText
    )
  }
  return (
    <fieldset className="intent">
      <legend>意向</legend>
      <div className="toolbar wrap">
        <select value={intent} onChange={(e) => setIntent(e.target.value as IntentName)} aria-label="意向">
          {INTENTS.map((i) => <option key={i}>{i}</option>)}
        </select>
        {intent === '想要其他产品' && <input placeholder="感兴趣的产品" value={products} onChange={(e) => setProducts(e.target.value)} aria-label="感兴趣的产品" />}
        {intent === '暂不感兴趣' && (
          <label className="inline">
            再联系日期
            <input type="date" value={recontactOn} onChange={(e) => setRecontactOn(e.target.value)} />
            <span className="muted">（不填默认按设置的天数）</span>
          </label>
        )}
        <input placeholder="理由（可不填）" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="意向理由" />
        <button type="button" className="button secondary" disabled={props.busy} onClick={save}>保存意向</button>
      </div>
    </fieldset>
  )
}
