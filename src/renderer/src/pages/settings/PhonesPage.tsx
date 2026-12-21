/** 设置 →「号码」：我的号码、自动建档、默认国家区号、忽略名单、骗子黑名单（可查看、可撤销）。 */
import { useCallback, useEffect, useState } from 'react'
import type { CreatorView, FlowSettingsView } from '../../../../preload/api'
import { errorText, fmtTime } from '../../ui'
import { Advanced, OtherSections, Section } from './fields'
import { useForm } from './form'

const PAGE = 'phones'
const SECTIONS = ['own', 'country']
const phoneText = (p: string): string => (p.endsWith('@lid') ? '号码待解析' : `+${p}`)

export function PhonesPage(): React.JSX.Element {
  const { savedVersion } = useForm()
  const [flow, setFlow] = useState<FlowSettingsView | null>(null)
  const [scammers, setScammers] = useState<CreatorView[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    void window.api.flow.settings().then(setFlow)
    void window.api.creators.list({ scammer: true }).then(setScammers)
  }, [])
  useEffect(load, [load, savedVersion])
  const act = (p: Promise<unknown>): void => {
    setError(null)
    p.then(load).catch((e: unknown) => setError(errorText(e)))
  }

  return (
    <>
      <Section page={PAGE} id="own" title="我的号码与自动建档" />
      <Section page={PAGE} id="country" title="国家区号" />
      <OtherSections page={PAGE} known={SECTIONS} />
      <section className="settings-section" aria-label="忽略名单">
        <h3>忽略名单</h3>
        <p className="setting-desc">朋友、同事等不用管的号码：不建档、不提醒。达人详情页或对话页可以「忽略此号码」。移除立即生效。</p>
        {flow === null ? (
          <p className="muted">加载中…</p>
        ) : flow.ignored.length === 0 ? (
          <p className="muted">没有。</p>
        ) : (
          <ul className="compact">
            {flow.ignored.map((x) => (
              <li key={x.phone}>
                {phoneText(x.phone)} {x.note && `（${x.note}）`} <span className="muted">{fmtTime(x.createdAt)}</span>{' '}
                <button type="button" className="link-button" onClick={() => window.confirm(`把 ${phoneText(x.phone)} 移出忽略名单？以后发来的消息会照常建档。`) && act(window.api.flow.unignore(x.phone))}>
                  移除
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="settings-section" aria-label="骗子黑名单">
        <h3>骗子黑名单</h3>
        <p className="setting-desc">在达人详情页「标记为骗子」的号码：不再发任何消息。撤销后回到普通达人（阶段不自动改回），立即生效。</p>
        {scammers === null ? (
          <p className="muted">加载中…</p>
        ) : scammers.length === 0 ? (
          <p className="muted">没有。</p>
        ) : (
          <ul className="compact">
            {scammers.map((c) => (
              <li key={c.id}>
                #{c.id} {c.name || '（没有名字）'} {phoneText(c.phone)} <span className="muted">{c.blacklistReason ?? ''}</span>{' '}
                <button type="button" className="link-button" onClick={() => window.confirm(`撤销 ${c.name || phoneText(c.phone)} 的骗子标记？`) && act(window.api.flow.action({ kind: 'unmarkScammer', id: c.id }))}>
                  撤销
                </button>
              </li>
            ))}
          </ul>
        )}
        {error && <p className="warn" role="alert">{error}</p>}
      </section>
      <Advanced page={PAGE} />
    </>
  )
}
