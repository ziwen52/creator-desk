// 用 Electron 自带的 Node 运行 Vitest，保证测试与正式运行时使用同一个 ABI 加载 better-sqlite3。
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { ROOT } from './lib/fs-utils.mjs'

const require = createRequire(import.meta.url)
const electronPath = require('electron') // 在 Node 中 require('electron') 返回可执行文件路径
const vitest = join(ROOT, 'node_modules', 'vitest', 'vitest.mjs')

const result = spawnSync(electronPath, [vitest, ...process.argv.slice(2)], {
  cwd: ROOT,
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
})
process.exit(result.status ?? 1)
