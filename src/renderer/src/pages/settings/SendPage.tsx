/** 设置 →「发送与安全」：当前状态和急停、时间段、间隔、上限、预热；高级里是过期时限、异常降速、开场白默认模式、默认称呼；最近修改记录。 */
import { useCallback, useEffect, useState } from 'react'
import type { SendSettingsView } from '../../../../preload/api'
import { fmtTime } from '../../ui'
import { Advanced, OtherSections, Section } from './fields'
import { useForm } from './form'
import { SendStatus } from './SendStatus'

const PAGE = 'send'
const SECTIONS = ['window', 'pace', 'limits', 'warmup']

export function SendPage(): React.JSX.Element {
  const { catalog, savedVersion } = useForm()
  const [view, setView] = useState<SendSettingsView | null>(null)
  const reload = useCallback(() => void window.api.safety.get().then(setView), [])
  useEffect(() => {
    reload()
    const off = window.api.outbox.onChanged(reload)
    const timer = setInterval(reload, 15_000)
    return () => {
      off()
      clearInterval(timer)
    }
  }, [reload, savedVersion])

  return (
    <>
      {view ? (
        <SendStatus view={view} onStop={() => void window.api.safety.stop().then(reload)} onResume={() => void window.api.safety.resume().then(reload)} />
      ) : (
        <p className="muted">加载发送状态…</p>
      )}
      <Section page={PAGE} id="window" title="什么时候发" />
      <Section page={PAGE} id="pace" title="间隔">
        {view && (
          <p className="setting-desc">
            {view.isDev ? <em className="dev-only">开发模式：随机间隔最小值可以低到 {view.intervalFloor} 秒（正式版不低于 {view.productionFloor} 秒）</em> : `随机间隔最小值不低于 ${view.intervalFloor} 秒。`}
          </p>
        )}
      </Section>
      <Section page={PAGE} id="limits" title="上限" />
      <Section page={PAGE} id="warmup" title="新号预热" />
      <OtherSections page={PAGE} known={SECTIONS} />
      <Advanced page={PAGE} />
      {catalog.recentChanges.length > 0 && (
        <details className="changes">
          <summary>最近修改记录</summary>
          <ul>
            {catalog.recentChanges.map((c) => (
              <li key={c.id}>
                <span className="muted">{fmtTime(c.at)}</span> {c.scope} · {c.label}：{c.from} → {c.to}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  )
}
