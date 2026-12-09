// 只统计各目录大小，不删除任何东西。
import { join } from 'node:path'
import { DIRS, ROOT, dirSize, downloadCaches, formatBytes } from './lib/fs-utils.mjs'

const rows = [
  ...Object.values(DIRS).map((d) => ({ name: `${d.path}/`, desc: d.desc, size: dirSize(join(ROOT, d.path)) })),
  { name: 'node_modules/', desc: '依赖（npm ci 可重建）', size: dirSize(join(ROOT, 'node_modules')) }
]
const caches = downloadCaches().map((c) => ({ name: c.name, desc: c.path, size: dirSize(c.path) }))

const pad = (s, n) => s + ' '.repeat(Math.max(0, n - [...s].length * (/[^\x00-\x7f]/.test(s) ? 2 : 1)))
console.log('项目目录')
for (const r of rows) console.log(`  ${pad(r.name, 16)} ${formatBytes(r.size).padStart(10)}  ${r.desc}`)
const cleanable = rows.slice(0, 4).reduce((sum, r) => sum + r.size, 0)
console.log(`  可由 clean:all 清理：${formatBytes(cleanable)}`)
console.log('\n全局下载缓存（不在项目内，清理方法见 README）')
for (const c of caches) console.log(`  ${formatBytes(c.size).padStart(10)}  ${c.name}  ${c.desc}`)
