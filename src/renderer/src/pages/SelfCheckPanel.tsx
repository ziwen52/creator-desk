import { useState } from 'react'
import type { ConnectionSelfCheck } from '../../../preload/api'

function yesNo(value: boolean | null): string {
  if (value === null) return '未知'
  return value ? '是' : '否'
}

/** 设置页里的「连接自检」（可行性验证用）。 */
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
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setRunning(false))
  }

  return (
    <section className="self-check">
      <h2>WhatsApp 连接自检</h2>
      <button type="button" className="button" onClick={run} disabled={running}>
        {running ? '检查中…' : '连接自检'}
      </button>
      {error && <p className="error">自检失败：{error}</p>}
      {result && (
        <>
          <dl className="info">
            <dt>页面加载</dt>
            <dd>
              {result.page.state === 'loaded' ? '成功' : result.page.state}
              {result.page.error ? `（${result.page.error}）` : ''}
            </dd>
            <dt>页面地址</dt>
            <dd>{result.page.url || '—'}</dd>
            <dt>已登录</dt>
            <dd>
              {yesNo(result.loggedIn)}
              {result.loggedInSource ? `（来源：${result.loggedInSource}）` : ''}
            </dd>
            <dt>WPP 就绪</dt>
            <dd>
              {yesNo(result.wppIsReady)}
              {result.readyAfterMs !== null ? `（加载后 ${result.readyAfterMs} ms）` : ''}
              ；isFullReady：{yesNo(result.wppIsFullReady)}
            </dd>
            <dt>wa-js</dt>
            <dd>
              {result.wajs.version}，哈希{result.wajs.hashOk ? '一致' : '不一致'}，已注入：{yesNo(result.injected)}
              {result.injectError ? `（${result.injectError}）` : ''}
            </dd>
            <dt>WhatsApp 版本</dt>
            <dd>{result.waWebVersion ?? '未知'}</dd>
            <dt>User-Agent</dt>
            <dd>{result.userAgent}</dd>
            <dt>WPP.chat 函数</dt>
            <dd>{result.chatFunctions.length} 个</dd>
            <dt>WPP.contact 函数</dt>
            <dd>{result.contactFunctions.length} 个</dd>
            {result.probeError && (
              <>
                <dt>探测错误</dt>
                <dd className="error">{result.probeError}</dd>
              </>
            )}
          </dl>
          <p className="muted">完整结果（点击文本框后 Ctrl+A、Ctrl+C 复制）：</p>
          <textarea className="result-json" readOnly value={JSON.stringify(result, null, 2)} />
        </>
      )}
    </section>
  )
}
