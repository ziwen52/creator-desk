import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WAJS_SHA256, WAJS_VERSION, buildChromeUserAgent, sha256Hex } from '../../src/main/whatsapp/config'

const VENDOR_FILE = resolve(__dirname, '../../vendor/wppconnect-wa.js')

describe('WhatsApp 连接配置', () => {
  it('User-Agent 是普通 Chrome，不带 Electron 字样', () => {
    const ua = buildChromeUserAgent('140.0.7339.80')
    expect(ua).toContain('Chrome/140.0.0.0')
    expect(ua).toContain('Windows NT 10.0; Win64; x64')
    expect(ua).not.toMatch(/electron|creator/i)
  })

  it('User-Agent 跟随当前运行的 Chromium 主版本', () => {
    const chrome = process.versions.chrome
    if (chrome) expect(buildChromeUserAgent(chrome)).toContain(`Chrome/${chrome.split('.')[0]}.0.0.0`)
  })

  it('无效的版本号直接报错', () => {
    expect(() => buildChromeUserAgent('')).toThrow()
    expect(() => buildChromeUserAgent('abc.1')).toThrow()
  })

  it('vendor/wppconnect-wa.js 与记录的版本和 SHA-256 一致', () => {
    const source = readFileSync(VENDOR_FILE)
    expect(sha256Hex(source)).toBe(WAJS_SHA256)
    expect(source.subarray(0, 200).toString('utf8')).toContain(`wa-js v${WAJS_VERSION}`)
  })
})
