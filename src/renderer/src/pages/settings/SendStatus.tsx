import type { SendSettingsView } from '../../../../preload/api'
import { fmtTime } from '../../ui'

const pct = (x: number): string => `${Math.round(x * 100)}%`

/** 当前状态（只读）+ 急停 / 恢复发送（和托盘菜单同步）。 */
export function SendStatus(props: { view: SendSettingsView; onStop: () => void; onResume: () => void }): React.JSX.Element {
  const { status: s, safety: cfg } = props.view
  const w = s.warmup
  return (
    <section className={s.state === 'stopped' ? 'safety safety-stopped' : 'safety'} aria-label="当前状态">
      <dl className="info status-grid">
        <dt className="status-row-label">安全阀</dt>
        <dd className="status-row">
          {s.state === 'normal' && <span className="tag tag-green">正常</span>}
          {s.state === 'throttled' && (
            <>
              <span className="tag tag-amber">{s.limit === null ? '新建联异常' : '已降速'}</span>
              <span className="warn">{s.throttleReason}</span>
            </>
          )}
          {s.state === 'stopped' && (
            <>
              <span className="tag tag-red">已急停</span>
              <span>{s.stopReason}</span>
            </>
          )}
          {s.state === 'stopped' ? (
            <button type="button" className="button" onClick={props.onResume}>恢复发送</button>
          ) : (
            <button type="button" className="button danger" onClick={props.onStop}>急停</button>
          )}
        </dd>
        <dt>今日已发</dt>
        <dd>
          {s.usedToday} / {s.limit ?? '不限'}
          {s.limit !== null && s.limit !== s.base && <span className="muted">（设定 {s.base}）</span>}
        </dd>
        <dt>新号预热</dt>
        <dd>
          {w === null
            ? '未开启'
            : w.limitToday === null
              ? '每日不限，预热不起作用'
            : w.day <= w.totalDays
              ? `预热第 ${w.day} 天，今日上限 ${w.limitToday}`
              : `预热已结束（第 ${w.day} 天），按设定上限发送`}
        </dd>
        <dt>允许发送时间段</dt>
        <dd>
          {cfg.windowAllDay ? (
            <span className="tag tag-green">全天可发送</span>
          ) : (
            <>
              {cfg.windowStart}–{cfg.windowEnd}
              {s.inWindow ? <span className="tag tag-green">现在在时间段内</span> : <span className="tag tag-amber">现在不在时间段内</span>}
            </>
          )}
        </dd>
        <dt>下一条预计</dt>
        <dd>
          {s.nextSend.at === null ? '—' : fmtTime(s.nextSend.at)}
          <span className="muted">（{s.nextSend.reason}）</span>
        </dd>
        <dt>近期新建联</dt>
        <dd className="muted">
          近 {s.health.samples} 条：失败 {pct(s.health.failureRate)}，拒绝 {pct(s.health.refusalRate)}
        </dd>
      </dl>
    </section>
  )
}
