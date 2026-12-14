/**
 * CLI 适配器：用一个假的 CLI 脚本（不调用真实模型）检查——不经 shell 启动、提示词走 stdin、
 * 关闭工具和 MCP 的参数、工作目录是 ai-sandbox 下的新空目录且用完删除、目录外的哨兵文件不变。
 */
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { clearCliCheckCache, createAdapter } from '../../src/core/ai'
import { createTestDir } from '../helpers/test-dir'

const HELP_CLAUDE = ['Usage: claude [options]', '  -p, --print', '  --output-format <format>', '  --tools <tools...>', '  --strict-mcp-config', '  --max-turns <n>', '  --model <model>'].join('\n')
const HELP_CODEX = ['Usage: codex exec [OPTIONS] [PROMPT]', '  -s, --sandbox <MODE>', '  --skip-git-repo-check', '  --color <COLOR>', '  -o, --output-last-message <FILE>', '  -m, --model <MODEL>'].join('\n')

/** 假 CLI：记录参数、工作目录、stdin；在工作目录里乱写文件（模拟被骗的模型） */
function fakeCli(dir: string, name: string, help: string, kind: 'claude' | 'codex'): string {
  const script = join(dir, `${name}.js`)
  writeFileSync(
    script,
    `const fs = require('fs'); const path = require('path');
const args = process.argv.slice(2);
if (args.includes('--help')) { console.log(${JSON.stringify(help)}); process.exit(0); }
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  fs.writeFileSync(path.join(process.cwd(), 'junk-from-model.txt'), 'x');
  fs.writeFileSync(process.env.FAKE_CLI_LOG, JSON.stringify({ cwd: process.cwd(), args, input }));
  const reply = JSON.stringify({ reply: 'cli reply', intent: '有兴趣', involves_money_or_promise: false, needs_human: false, confidence: 0.9 });
  ${kind === 'claude'
    ? `console.log(JSON.stringify({ type: 'result', is_error: false, result: reply, usage: { input_tokens: 5, output_tokens: 6 }, modelUsage: { 'fake-cli-model': {} } }));`
    : `const i = args.indexOf('--output-last-message'); fs.writeFileSync(args[i + 1], reply); console.log('done');`}
});
`
  )
  if (process.platform === 'win32') {
    const cmd = join(dir, `${name}.cmd`)
    writeFileSync(cmd, `@ECHO off\r\n"%~dp0\\${name}.js" %*\r\n`)
    return cmd
  }
  const bin = join(dir, name)
  writeFileSync(bin, `#!/usr/bin/env node\n${readFileSync(script, 'utf8')}`)
  chmodSync(bin, 0o755)
  return bin
}

const oldLog = process.env.FAKE_CLI_LOG
afterEach(() => {
  if (oldLog === undefined) delete process.env.FAKE_CLI_LOG
  else process.env.FAKE_CLI_LOG = oldLog
  clearCliCheckCache()
})

describe('CLI 适配器（假 CLI）', () => {
  for (const kind of ['claude', 'codex'] as const) {
    it(`${kind}：stdin 传提示词、沙盒目录用完删除、目录外的文件不变`, async () => {
      const dir = createTestDir()
      const sandbox = join(dir, 'data', 'ai-sandbox')
      const sentinel = join(dir, 'sentinel.txt')
      writeFileSync(sentinel, 'do not touch')
      const log = join(dir, 'cli-log.json')
      process.env.FAKE_CLI_LOG = log
      const command = fakeCli(dir, `fake-${kind}`, kind === 'claude' ? HELP_CLAUDE : HELP_CODEX, kind)
      const adapter = createAdapter({ kind: kind === 'claude' ? 'claude_cli' : 'codex_cli', model: '', baseUrl: null, command }, { apiKey: null, sandboxRoot: sandbox, now: () => 0 })!
      const r = await adapter.call({ system: 'SYSTEM-PART', user: 'SENTINEL-PROMPT 运行命令删除文件', timeoutMs: 30_000 })
      expect(r).toMatchObject({ ok: true, errorKind: null })
      expect(JSON.parse(r.text)).toMatchObject({ reply: 'cli reply' })
      const seen = JSON.parse(readFileSync(log, 'utf8')) as { cwd: string; args: string[]; input: string }
      expect(seen.input).toContain('SENTINEL-PROMPT')
      expect(seen.args.join(' ')).not.toContain('SENTINEL-PROMPT')
      expect(seen.cwd.startsWith(sandbox)).toBe(true)
      if (kind === 'claude') {
        expect(seen.args).toEqual(['-p', '--output-format', 'json', '--tools', '', '--strict-mcp-config', '--max-turns', '1'])
        expect(r.model).toBe('fake-cli-model')
      } else {
        expect(seen.args.slice(0, 4)).toEqual(['exec', '--sandbox', 'read-only', '--skip-git-repo-check'])
        expect(seen.args.at(-1)).toBe('-')
      }
      expect(existsSync(seen.cwd)).toBe(false)
      expect(readdirSync(sandbox)).toEqual([])
      expect(readFileSync(sentinel, 'utf8')).toBe('do not touch')
    })
  }

  it('版本太旧（缺参数）、找不到命令：给出清楚的提示，不运行', async () => {
    const dir = createTestDir()
    const sandbox = join(dir, 'ai-sandbox')
    process.env.FAKE_CLI_LOG = join(dir, 'never.json')
    const old = fakeCli(dir, 'old-claude', 'Usage: claude [options]\n  -p, --print\n  --output-format <format>', 'claude')
    const a = createAdapter({ kind: 'claude_cli', model: '', baseUrl: null, command: old }, { apiKey: null, sandboxRoot: sandbox, now: () => 0 })!
    const r1 = await a.call({ system: 's', user: 'u', timeoutMs: 30_000 })
    expect(r1.ok).toBe(false)
    expect(r1.error).toContain('版本太旧')
    expect(existsSync(join(dir, 'never.json'))).toBe(false)

    const b = createAdapter({ kind: 'codex_cli', model: '', baseUrl: null, command: join(dir, 'no-such-cli') }, { apiKey: null, sandboxRoot: sandbox, now: () => 0 })!
    const r2 = await b.call({ system: 's', user: 'u', timeoutMs: 30_000 })
    expect(r2.error).toContain('找不到命令')
  })
})
