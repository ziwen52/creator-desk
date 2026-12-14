/**
 * 模型 API Key：用 Electron safeStorage 加密后存在数据目录的 ai-keys.json 里（每个槽位一份：主用 / 备用）。
 * 明文只在调用时解密到内存，不写日志、不回传界面。
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { safeStorage } from 'electron'
import { z } from 'zod'
import type { KeySlot } from '../preload/api'
import { dataDir } from './paths'

const fileSchema = z.object({ primary: z.string().optional(), backup: z.string().optional() }).strict()
type KeyFile = z.infer<typeof fileSchema>

const file = (): string => join(dataDir(), 'ai-keys.json')

function readFile(): KeyFile {
  if (!existsSync(file())) return {}
  try {
    return fileSchema.parse(JSON.parse(readFileSync(file(), 'utf8')))
  } catch {
    console.warn('[ai] 密钥文件读不出来，按没有密钥处理')
    return {}
  }
}

function writeFile(data: KeyFile): void {
  const tmp = `${file()}.tmp`
  writeFileSync(tmp, JSON.stringify(data), { encoding: 'utf8', mode: 0o600 })
  renameSync(tmp, file())
}

export const encryptionAvailable = (): boolean => safeStorage.isEncryptionAvailable()

export function hasKey(slot: KeySlot): boolean {
  return Boolean(readFile()[slot])
}

export function getKey(slot: KeySlot): string | null {
  const enc = readFile()[slot]
  if (!enc || !encryptionAvailable()) return null
  try {
    return safeStorage.decryptString(Buffer.from(enc, 'base64'))
  } catch {
    console.warn(`[ai] ${slot === 'primary' ? '主用' : '备用'}密钥解密失败`)
    return null
  }
}

/** key 为空 = 删除 */
export function setKey(slot: KeySlot, key: string | null): void {
  const data = readFile()
  if (!key) delete data[slot]
  else {
    if (!encryptionAvailable()) throw new Error('这台电脑上没法加密保存密钥（系统加密不可用）')
    data[slot] = safeStorage.encryptString(key).toString('base64')
  }
  writeFile(data)
}
