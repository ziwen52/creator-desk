/**
 * 托盘图标的红色数字角标：在原图标的位图右下角画一个红色圆点和白色数字（「需要你处理」的条数）。
 * 纯函数，只处理像素，方便测试；主进程用 nativeImage 的 toBitmap / createFromBitmap 接上（Windows 是 BGRA）。
 */

/** 3×5 点阵数字 */
const DIGITS: Record<string, string[]> = {
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '001', '001', '001'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
  '+': ['000', '010', '111', '010', '000']
}

export type PixelOrder = 'bgra' | 'rgba'

/** 角标上显示的文字：1–9 原样，10 以上显示 9+ */
export const badgeText = (count: number): string => (count <= 0 ? '' : count > 9 ? '9+' : String(count))

/** 返回画好角标的新位图（不改原来的）；count ≤ 0 原样返回副本 */
export function drawBadge(bitmap: Buffer, width: number, height: number, count: number, order: PixelOrder = 'bgra'): Buffer {
  const out = Buffer.from(bitmap)
  const text = badgeText(count)
  if (!text) return out
  const set = (x: number, y: number, r: number, g: number, b: number): void => {
    if (x < 0 || y < 0 || x >= width || y >= height) return
    const i = (y * width + x) * 4
    out[i] = order === 'bgra' ? b : r
    out[i + 1] = g
    out[i + 2] = order === 'bgra' ? r : b
    out[i + 3] = 255
  }
  const size = Math.min(width, height)
  const radius = Math.max(4, Math.round(size * 0.3))
  const cx = width - radius - 1
  const cy = height - radius - 1
  for (let y = cy - radius; y <= cy + radius; y++) {
    for (let x = cx - radius; x <= cx + radius; x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= radius * radius) set(x, y, 220, 38, 38)
    }
  }
  const scale = size >= 32 ? 2 : 1
  const glyphW = 3 * scale
  const gap = scale
  const totalW = text.length * glyphW + (text.length - 1) * gap
  const left = cx - Math.floor(totalW / 2)
  const top = cy - Math.floor((5 * scale) / 2)
  ;[...text].forEach((ch, n) => {
    const rows = DIGITS[ch]!
    rows.forEach((row, ry) => {
      ;[...row].forEach((bit, rx) => {
        if (bit !== '1') return
        for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) set(left + n * (glyphW + gap) + rx * scale + dx, top + ry * scale + dy, 255, 255, 255)
      })
    })
  })
  return out
}
