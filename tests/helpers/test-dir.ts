import { mkdirSync, readdirSync, rmdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { expect, onTestFinished } from 'vitest'

/** 所有测试产物的根目录。测试里只能通过 createTestDir() 拿目录写文件。 */
export const TEST_OUTPUT_ROOT = resolve(__dirname, '../../test-output')

/**
 * 为当前测试创建独立的临时目录：test-output/<测试文件>/<测试名>-<随机>/。
 * 测试通过后自动删除；失败则保留现场，便于排查（用 npm run clean:test 清理）。
 * 只能在测试体内调用。
 */
export function createTestDir(): string {
  const state = expect.getState()
  const file = sanitize((state.testPath ?? 'unknown').split(/[\\/]/).pop() ?? 'unknown')
  const name = sanitize(state.currentTestName ?? 'test')
  const dir = join(TEST_OUTPUT_ROOT, file, `${name}-${Math.random().toString(36).slice(2, 8)}`)
  mkdirSync(dir, { recursive: true })

  onTestFinished((ctx) => {
    if (ctx.task.result?.state === 'fail') {
      console.warn(`[test-dir] 测试失败，保留现场：${dir}`)
      return
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    removeIfEmpty(dirname(dir))
    removeIfEmpty(TEST_OUTPUT_ROOT)
  })
  return dir
}

function sanitize(value: string): string {
  return value.replace(/[^a-zA-Z0-9一-龥._-]+/g, '_').slice(0, 80)
}

function removeIfEmpty(dir: string): void {
  try {
    if (readdirSync(dir).length === 0) rmdirSync(dir)
  } catch {
    // 目录不存在或被并发测试占用，忽略
  }
}
