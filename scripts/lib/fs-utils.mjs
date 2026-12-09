// 只用 Node 自带模块，不引入额外依赖。
import { existsSync, lstatSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))

/** 项目内可清理的生成目录 */
export const DIRS = {
  out: { path: 'out', desc: '编译输出' },
  release: { path: 'release', desc: '安装包' },
  test: { path: 'test-output', desc: '测试产物' },
  dev: { path: 'dev-data', desc: '开发模式数据（含开发用数据库）' }
}

/** 递归统计目录大小（字节），不跟随符号链接。 */
export function dirSize(path) {
  if (!existsSync(path)) return 0
  const stat = lstatSync(path)
  if (!stat.isDirectory()) return stat.size
  let total = 0
  for (const entry of readdirSync(path)) total += dirSize(join(path, entry))
  return total
}

export function removeDir(path) {
  rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

export function formatBytes(bytes) {
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let i = 0
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024
    i++
  }
  return `${value.toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

/** Electron / electron-builder 的下载缓存位置（Windows 默认值，可被环境变量覆盖）。 */
export function downloadCaches() {
  const local = process.env.LOCALAPPDATA ?? join(process.env.USERPROFILE ?? '', 'AppData', 'Local')
  return [
    { name: 'Electron 下载缓存', path: process.env.electron_config_cache ?? join(local, 'electron', 'Cache') },
    { name: 'electron-builder 缓存', path: process.env.ELECTRON_BUILDER_CACHE ?? join(local, 'electron-builder', 'Cache') }
  ]
}
