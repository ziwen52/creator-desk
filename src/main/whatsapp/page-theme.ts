/**
 * WhatsApp 当前的深色 / 浅色主题：在 WhatsApp Web 主世界里运行（紧跟页面桥注入），只读 class，不改页面样式。
 * WhatsApp 深色时在 body（或 html）上加 class「dark」。变化时发 theme 事件；助手栏跟着换配色。
 *
 * installThemeWatch 通过 Function.prototype.toString 注入页面，函数体必须自包含（同 page-bridge.ts）。
 */

interface ClassHolder {
  classList: { contains(name: string): boolean }
}

export interface ThemeHost {
  __creatorDeskTheme?: boolean
  location: { origin: string }
  postMessage(message: unknown, targetOrigin: string): void
  document: { body: ClassHolder | null; documentElement: ClassHolder }
  MutationObserver: new (cb: () => void) => { observe(target: unknown, options: { attributes: boolean; attributeFilter: string[] }): void }
  setInterval(cb: () => void, ms: number): unknown
}

export function installThemeWatch(w: ThemeHost, tag: string): void {
  if (w.__creatorDeskTheme) return
  w.__creatorDeskTheme = true
  let last: string | null = null
  const check = (): void => {
    const body = w.document.body
    if (!body) return
    const theme = body.classList.contains('dark') || w.document.documentElement.classList.contains('dark') ? 'dark' : 'light'
    if (theme === last) return
    last = theme
    w.postMessage({ tag, dir: 'evt', event: 'theme', data: { theme } }, w.location.origin)
  }
  const observer = new w.MutationObserver(check)
  observer.observe(w.document.documentElement, { attributes: true, attributeFilter: ['class'] })
  // body 可能还没出现、也可能被替换：每 3 秒再对一次（只读 class）
  w.setInterval(() => {
    const body = w.document.body
    if (body) observer.observe(body, { attributes: true, attributeFilter: ['class'] })
    check()
  }, 3000)
  check()
}
