import { describe, expect, it } from 'vitest'
import { badgeText, drawBadge } from '../../src/main/tray-badge'

describe('托盘角标', () => {
  it('1–9 原样，10 以上 9+，0 不画', () => {
    expect([0, 1, 9, 10, 120].map(badgeText)).toEqual(['', '1', '9', '9+', '9+'])
  })

  it('在右下角画红点和白字，不改原位图；左上角保持原样', () => {
    const w = 32
    const h = 32
    const src = Buffer.alloc(w * h * 4, 0)
    const px = (b: Buffer, x: number, y: number) => [...b.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)]
    const out = drawBadge(src, w, h, 3, 'rgba')
    expect(px(src, 30, 30)).toEqual([0, 0, 0, 0])
    expect(px(out, 0, 0)).toEqual([0, 0, 0, 0])
    const colors = new Set<string>()
    for (let y = 16; y < h; y++) for (let x = 16; x < w; x++) colors.add(px(out, x, y).join(','))
    expect(colors.has('220,38,38,255')).toBe(true)
    expect(colors.has('255,255,255,255')).toBe(true)
    // BGRA：红色存在第三个字节
    const bgra = drawBadge(src, w, h, 3, 'bgra')
    const all = new Set<string>()
    for (let y = 16; y < h; y++) for (let x = 16; x < w; x++) all.add(px(bgra, x, y).join(','))
    expect(all.has('38,38,220,255')).toBe(true)
    expect(drawBadge(src, w, h, 0).equals(src)).toBe(true)
  })
})
