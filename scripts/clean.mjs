// 用法：node scripts/clean.mjs <build|release|test|dev|all>
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { DIRS, ROOT, dirSize, formatBytes, removeDir } from './lib/fs-utils.mjs'

const TARGETS = {
  build: ['out', 'release'],
  release: ['release'],
  test: ['test'],
  dev: ['dev'],
  all: ['out', 'release', 'test', 'dev']
}

const mode = process.argv[2]
if (!mode || !TARGETS[mode]) {
  console.error('用法：node scripts/clean.mjs <build|release|test|dev|all>')
  process.exit(1)
}

async function confirmDevData() {
  const path = join(ROOT, DIRS.dev.path)
  const size = dirSize(path)
  if (size === 0) return true
  console.log(`\n即将删除 dev-data/（${formatBytes(size)}）：开发模式下的数据库、设置和备份都会丢失。`)
  console.log('正式安装版的数据不受影响。')
  if (!process.stdin.isTTY) {
    console.log('非交互环境，跳过 dev-data/（需要在终端里手动输入 yes 确认）。')
    return false
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const answer = (await rl.question('确认删除请输入 yes：')).trim()
  rl.close()
  return answer === 'yes'
}

let freed = 0
for (const key of TARGETS[mode]) {
  const dir = DIRS[key]
  const path = join(ROOT, dir.path)
  const size = dirSize(path)
  if (size === 0) {
    console.log(`- ${dir.path}/ 不存在或为空，跳过`)
    continue
  }
  if (key === 'dev' && !(await confirmDevData())) {
    console.log(`- ${dir.path}/ 未确认，保留`)
    continue
  }
  removeDir(path)
  freed += size
  console.log(`✓ 已删除 ${dir.path}/（${dir.desc}，${formatBytes(size)}）`)
}

if (mode === 'all') console.log(`\n共释放 ${formatBytes(freed)}`)
