import { useCallback, useEffect, useState } from 'react'
import type { SendSettingsView } from '../../../../preload/api'
import { fmtTime } from '../../ui'

/** 发件箱页顶部的安全阀简况（只读 + 急停 / 恢复）。设置都在「设置」页的「发送与安全」。 */
export function SafetyPanel(): React.JSX.Element {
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
  }, [reload])

  if (!view) return <p className="muted">加载安全阀…</p>
  const s = view.status
  return (
    <section className={s.state === 'stopped' ? 'safety safety-stopped' : 'safety'} aria-label="安全阀">
      <div className="toolbar wrap">
        <strong>安全阀</strong>
        {s.state === 'stopped' ? (
          <>
            <span className="tag tag-red">已急停：{s.stopReason}</span>
            <button type="button" className="button" onClick={() => void window.api.safety.resume().then(reload)}>恢复发送</button>
          </>
        ) : (
          <>
            {s.state === 'throttled' && <span className="tag tag-amber">{s.limit === null ? '新建联异常' : '已降速'}</span>}
            <button type="button" className="button danger" onClick={() => void window.api.safety.stop().then(reload)}>急停</button>
          </>
        )}
        <span>今天已发 {s.usedToday} / {s.limit ?? '不限'}</span>
        <span className="muted">
          下一条预计 {s.nextSend.at === null ? '—' : fmtTime(s.nextSend.at)}（{s.nextSend.reason}）· 参数在「设置」页修改
        </span>
      </div>
    </section>
  )
}
