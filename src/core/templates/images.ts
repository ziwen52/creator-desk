/**
 * 话术和品牌的图片：存成数据目录 images/ 下的文件，按内容哈希命名（相同图片只存一份）。
 * 数据库里只存文件名。
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { imageNameSchema } from './types'

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }

/** 按文件头判断图片格式（不信任文件名） */
export function sniffImage(bytes: Uint8Array): 'png' | 'jpg' | 'webp' | 'gif' | null {
  const b = bytes
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg'
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif'
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    return 'webp'
  }
  return null
}

/** 保存图片，返回文件名。不是图片或超过 5MB 时抛错。 */
export function saveImage(dir: string, bytes: Uint8Array): string {
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error('图片超过 5MB')
  const ext = sniffImage(bytes)
  if (!ext) throw new Error('只支持 PNG、JPG、WebP、GIF 图片')
  const name = `${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}.${ext}`
  mkdirSync(dir, { recursive: true })
  const file = join(dir, name)
  if (!existsSync(file)) writeFileSync(file, bytes)
  return name
}

/** data:image/...;base64,... → 文件名 */
export function saveDataUri(dir: string, uri: string): string {
  const m = /^data:image\/[a-z+.-]+;base64,([A-Za-z0-9+/=\s]+)$/i.exec(uri)
  if (!m) throw new Error('不是 base64 图片')
  return saveImage(dir, new Uint8Array(Buffer.from(m[1]!, 'base64')))
}

/** 文件名 → 完整路径（校验文件名，防止路径穿越） */
export function imagePath(dir: string, name: string): string {
  return join(dir, imageNameSchema.parse(name))
}

/** 图片 → data URI（界面预览用） */
export function imageDataUri(dir: string, name: string): string {
  const ext = name.split('.').pop() ?? 'png'
  return `data:${MIME[ext] ?? 'image/png'};base64,${readFileSync(imagePath(dir, name)).toString('base64')}`
}
