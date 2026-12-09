// 敏感信息检查：疑似 API 密钥（sk- / sk-ant-）、连续 10 位以上数字（疑似电话号码）、超过 5MB 的文件。
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { ROOT } from './lib/fs-utils.mjs'

const MAX_BYTES = 5 * 1024 * 1024
const BINARY = new Set(['.png', '.ico', '.jpg', '.jpeg', '.gif', '.webp', '.woff', '.woff2', '.ttf'])
// lock 文件里全是哈希，数字检查容易误报；密钥检查仍然做。
const SKIP_NUMBER_CHECK = new Set(['package-lock.json'])
const KEY_RE = /\bsk-(?:ant-)?[A-Za-z0-9_-]{8,}/g
const NUMBER_RE = /(?<![\d.])\d{10,}(?![\d.])/g

function trackedFiles() {
  // 已提交 + 未被 .gitignore 忽略的新文件
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT })
  return out.toString('utf8').split('\0').filter(Boolean)
}

const problems = []
for (const file of trackedFiles()) {
  const full = join(ROOT, file)
  let size
  try {
    size = statSync(full).size
  } catch {
    continue // 已删除但未提交
  }
  if (size > MAX_BYTES) problems.push(`${file}: 文件超过 5MB（${(size / 1048576).toFixed(1)} MB）`)
  if (BINARY.has(extname(file).toLowerCase())) continue
  const lines = readFileSync(full, 'utf8').split(/\r?\n/)
  lines.forEach((line, i) => {
    for (const m of line.matchAll(KEY_RE)) problems.push(`${file}:${i + 1}: 疑似密钥 ${m[0].slice(0, 6)}…`)
    if (SKIP_NUMBER_CHECK.has(file)) return
    for (const m of line.matchAll(NUMBER_RE)) problems.push(`${file}:${i + 1}: 连续 ${m[0].length} 位数字（疑似号码）`)
  })
}

if (problems.length > 0) {
  console.error('敏感信息检查未通过：')
  for (const p of problems) console.error('  ' + p)
  process.exit(1)
}
console.log('check:secrets 通过')
