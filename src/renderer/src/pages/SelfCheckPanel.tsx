import { useState } from 'react'
import { errorText } from '../ui'
import type { ConnectionSelfCheck } from '../../../preload/api'

function yesNo(value: boolean | null): string {
  if (value === null) return '未知'
  return value ? '是' : '否'
}

const PAGE_LABELS: Record<ConnectionSelfCheck['page']['state'], string> = {
  'not-created': '未创建',
  loading: '加载中',
  loaded: '成功',
  failed: '失败'
}

/** 设置页里的「连接自检」。应用启动时也会自动做同样的检查，缺少函数或事件时连接状态为「不可用」。 */
export function SelfCheckPanel(): React.JSX.Element {
  const [result, setResult] = useState<ConnectionSelfCheck | null>(null)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = (): void => {
    setRunning(true)
    setError(null)
    window.api.connection
      .selfCheck()
      .then(setResult)
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setRunning(false))
  }

  return (
    <section className="self-check settings-section" aria-label="连接自检">
      <h3>WhatsApp 连接自检</h3>
      <p className="setting-desc">检查 WhatsApp 页面加载、登录、要用的函数和事件是否齐全。应用启动时也会自动做同样的检查。</p>
      <button type="button" className="button" onClick={run} disabled={running}>
        {running ? '检查中…' : '连接自检'}
      </button>
      {error && <p className="warn">自检失败：{error}</p>}
      {result && (
        <>
          <dl className="info">
            <dt>连接状态</dt>
            <dd className={result.status.status === 'connected' ? '' : 'warn'}>
              {result.status.label}
              {result.status.detail ? `（${result.status.detail}）` : ''}
            </dd>
            <dt>页面加载</dt>
            <dd>
              {PAGE_LABELS[result.page.state]}
              {result.page.error ? `（${result.page.error}）` : ''}
            </dd>
            <dt>已登录</dt>
            <dd>{yesNo(result.loggedIn)}</dd>
            <dt>WPP 就绪</dt>
            <dd>
              {yesNo(result.wppReady)}
              {result.readyAfterMs !== null ? `（加载后 ${result.readyAfterMs} ms）` : ''}
            </dd>
            <dt>连接模式</dt>
            <dd>
              {result.streamMode ?? '—'} / {result.streamInfo ?? '—'}
            </dd>
            <dt>函数和事件</dt>
            <dd className={result.missing?.length ? 'warn' : ''}>
              {result.missing === null
                ? '尚未检查'
                : result.missing.length === 0
                  ? `齐全（${result.required.functions.length} 个函数，${result.required.events.length} 个事件）`
                  : `缺少：${result.missing.join('、')}`}
            </dd>
            <dt>图片下载</dt>
            <dd className={result.mediaDownload === false ? 'warn' : ''}>
              {result.mediaDownload === null ? '尚未检查' : result.mediaDownload ? '可用' : '不可用（对方发来的图片不会下载和识别）'}
            </dd>
            <dt>当前对话</dt>
            <dd className={result.activeChatMode === 'unavailable' ? 'warn' : ''}>
              {result.activeChatMode === null ? '尚未检查' : result.activeChatMode === 'event' ? '用切换事件监听' : result.activeChatMode === 'poll' ? '事件不可用，每秒查一次' : '不可用（助手栏不会跟着切换）'}
            </dd>
            <dt>wa-js</dt>
            <dd>
              {result.wajs.version}，哈希{result.wajs.hashOk ? '一致' : '不一致'}，已注入：{yesNo(result.injected)}
              {result.injectError ? `（${result.injectError}）` : ''}；统计上报和链接预览：
              {result.analyticsDisabled ? '已关闭' : '未关闭'}
            </dd>
            <dt>User-Agent</dt>
            <dd>{result.userAgent}</dd>
            {result.probeError && (
              <>
                <dt>探测错误</dt>
                <dd className="warn">{result.probeError}</dd>
              </>
            )}
          </dl>
          {result.events.length > 0 && (
            <table className="event-table">
              <caption>事件实测（本次页面加载以来）</caption>
              <thead>
                <tr>
                  <th scope="col">事件</th>
                  <th scope="col">触发次数</th>
                  <th scope="col">最近一次</th>
                </tr>
              </thead>
              <tbody>
                {result.events.map((e) => (
                  <tr key={e.name}>
                    <td>{e.name}</td>
                    <td>
                      {e.count}
                      {e.fromMe !== undefined ? `（其中自己发出 ${e.fromMe}）` : ''}
                      {e.system !== undefined ? `（系统提示 ${e.system}，不入库）` : ''}
                    </td>
                    <td>{e.lastAt ? new Date(e.lastAt).toLocaleTimeString('zh-CN', { hour12: false }) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="muted">完整结果（点击文本框后 Ctrl+A、Ctrl+C 复制）：</p>
          <textarea className="result-json" readOnly value={JSON.stringify(result, null, 2)} />
        </>
      )}
    </section>
  )
}
