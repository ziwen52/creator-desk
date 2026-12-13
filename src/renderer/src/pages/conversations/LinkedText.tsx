/**
 * 消息文字：里面的 http(s) 链接显示成可以点开的样子（在系统浏览器打开），方便我核对。
 * 只是显示，不触发任何流程动作。
 */
const URL_RE = /https?:\/\/[^\s<>"']+/g
/** 链接末尾常见的标点不算链接 */
const TRAILING = /[.,;:!?)\]}，。；：！？）】]+$/

export function LinkedText(props: { text: string }): React.JSX.Element {
  const parts: React.ReactNode[] = []
  let last = 0
  for (const m of props.text.matchAll(URL_RE)) {
    const raw = m[0]
    const url = raw.replace(TRAILING, '')
    const start = m.index
    if (start > last) parts.push(props.text.slice(last, start))
    parts.push(
      <a key={start} href={url} target="_blank" rel="noreferrer noopener" className="msg-link">
        {url}
      </a>
    )
    last = start + url.length
  }
  if (last < props.text.length) parts.push(props.text.slice(last))
  return <>{parts}</>
}
