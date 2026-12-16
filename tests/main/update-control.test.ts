import { describe, expect, it } from 'vitest'
import { CHECK_EVERY_MS, createUpdateControl, WAIT_SENDING_MS, type UpdaterLike, type UpdateState } from '../../src/main/update-control'

type Handler = (arg?: unknown) => void

function setup(opts: { enabled?: boolean; sending?: boolean } = {}) {
  const handlers: Record<string, Handler> = {}
  let checks = 0
  let installs = 0
  const updater = {
    autoDownload: false,
    autoInstallOnAppQuit: true,
    checkForUpdates: async () => {
      checks++
    },
    quitAndInstall: () => {
      installs++
    },
    on: (event: string, cb: Handler) => {
      handlers[event] = cb
    }
  } as unknown as UpdaterLike
  const timers: { fn: () => void; ms: number; live: boolean }[] = []
  const state = { enabled: opts.enabled ?? true, sending: opts.sending ?? false }
  const states: UpdateState[] = []
  const ready: string[] = []
  const c = createUpdateControl({
    updater,
    now: () => 1,
    enabled: () => state.enabled,
    isSending: () => state.sending,
    onState: (s) => states.push(s),
    onReady: (v) => ready.push(v),
    setInterval: (fn, ms) => {
      const t = { fn, ms, live: true }
      timers.push(t)
      return t
    },
    clearInterval: (h) => {
      ;(h as { live: boolean }).live = false
    }
  })
  const fire = (ms: number): void => timers.filter((t) => t.live && t.ms === ms).forEach((t) => t.fn())
  return { c, updater, handlers, timers, state, states, ready, fire, checks: () => checks, installs: () => installs }
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('自动更新', () => {
  it('启动后检查一次，之后每 6 小时检查；后台下载，退出时不偷偷安装', async () => {
    const t = setup()
    await tick()
    expect(t.updater.autoDownload).toBe(true)
    expect(t.updater.autoInstallOnAppQuit).toBe(false)
    expect(t.checks()).toBe(1)
    t.fire(CHECK_EVERY_MS)
    await tick()
    expect(t.checks()).toBe(2)
  })

  it('设置里关掉：不检查；手动「立即检查」照常', async () => {
    const t = setup({ enabled: false })
    await tick()
    expect(t.checks()).toBe(0)
    expect(t.c.state().phase).toBe('disabled')
    await t.c.check(true)
    expect(t.checks()).toBe(1)
  })

  it('下载完只提示，由我点「重启安装」才安装', async () => {
    const t = setup()
    await tick()
    t.handlers['update-available']!({ version: '0.6.0' })
    expect(t.c.state().phase).toBe('downloading')
    t.handlers['update-downloaded']!({ version: '0.6.0' })
    expect(t.ready).toEqual(['0.6.0'])
    expect(t.c.state()).toMatchObject({ phase: 'ready', version: '0.6.0' })
    expect(t.installs()).toBe(0)
    t.c.install()
    expect(t.installs()).toBe(1)
  })

  it('正在发送时点了「重启安装」：等这条发完再重启', async () => {
    const t = setup({ sending: true })
    await tick()
    t.handlers['update-downloaded']!({ version: '0.6.0' })
    t.c.install()
    expect(t.installs()).toBe(0)
    expect(t.c.state().phase).toBe('waiting_send')
    t.fire(WAIT_SENDING_MS)
    expect(t.installs()).toBe(0)
    t.state.sending = false
    t.fire(WAIT_SENDING_MS)
    expect(t.installs()).toBe(1)
  })

  it('检查失败只记下原因；没有下载好的版本时点「重启安装」什么也不做', async () => {
    const t = setup()
    await tick()
    t.handlers['error']!(new Error('网络不通'))
    expect(t.c.state()).toMatchObject({ phase: 'error', error: '网络不通' })
    t.c.install()
    expect(t.installs()).toBe(0)
  })
})
