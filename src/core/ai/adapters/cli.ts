/**
 * Claude Code CLI / Codex CLI 适配器。
 * 第一次调用前运行 `--help`（Codex 是 `exec --help`）核对本机版本支持需要的参数：
 * 缺必须的参数就报「版本太旧」，不会在不确定的参数下运行。可选参数有才加。
 * 关掉所有工具和 MCP、只跑 1 轮、只要文字 / JSON。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { AdapterErrorKind, AdapterRequest, AdapterResult, ModelAdapter } from '../model'
import { failure, sinceStart } from './common'
import { helpText, looksRateLimited, looksUnauthenticated, resolveCommand, runCli, type ResolvedCommand } from './cli-runner'

export interface CliOptions {
  command: string | null
  model: string | null
  sandboxRoot: string
  now: () => number
}

interface CliSpec {
  kind: 'claude_cli' | 'codex_cli'
  defaultCommand: string
  helpArgs: string[]
  required: string[]
  optional: string[]
  args: (flags: Set<string>, model: string | null, workDir: string) => string[]
  parse: (stdout: string, collected: string | null, model: string | null) => { text: string; tokensIn: number | null; tokensOut: number | null; model: string | null } | { error: AdapterErrorKind; message: string }
}

const OUTPUT_FILE = 'last-message.txt'

const claudeJson = z.object({
  is_error: z.boolean().optional(),
  result: z.string().optional(),
  usage: z.object({ input_tokens: z.number().optional(), output_tokens: z.number().optional() }).partial().optional(),
  modelUsage: z.record(z.string(), z.unknown()).optional()
})

export const CLAUDE_SPEC: CliSpec = {
  kind: 'claude_cli',
  defaultCommand: 'claude',
  helpArgs: ['--help'],
  required: ['--print', '--output-format', '--tools', '--strict-mcp-config', '--max-turns'],
  optional: ['--no-session-persistence', '--model'],
  args: (flags, model) => [
    '-p',
    '--output-format',
    'json',
    '--tools',
    '',
    '--strict-mcp-config',
    '--max-turns',
    '1',
    ...(flags.has('--no-session-persistence') ? ['--no-session-persistence'] : []),
    ...(model && flags.has('--model') ? ['--model', model] : [])
  ],
  parse(stdout) {
    let json: unknown
    try {
      json = JSON.parse(stdout.trim())
    } catch {
      return { error: 'format', message: 'CLI 输出不是 JSON' }
    }
    const p = claudeJson.safeParse(json)
    if (!p.success || p.data.result === undefined) return { error: 'format', message: 'CLI 输出缺少 result' }
    if (p.data.is_error) return { error: looksRateLimited(p.data.result) ? 'rate_limit' : looksUnauthenticated(p.data.result) ? 'auth' : 'other', message: p.data.result.slice(0, 200) }
    return { text: p.data.result, tokensIn: p.data.usage?.input_tokens ?? null, tokensOut: p.data.usage?.output_tokens ?? null, model: Object.keys(p.data.modelUsage ?? {})[0] ?? null }
  }
}

export const CODEX_SPEC: CliSpec = {
  kind: 'codex_cli',
  defaultCommand: 'codex',
  helpArgs: ['exec', '--help'],
  required: ['--sandbox', '--skip-git-repo-check', '--output-last-message'],
  optional: ['--color', '--ephemeral', '--model'],
  args: (flags, model, workDir) => [
    'exec',
    '--sandbox',
    'read-only',
    '--skip-git-repo-check',
    ...(flags.has('--color') ? ['--color', 'never'] : []),
    ...(flags.has('--ephemeral') ? ['--ephemeral'] : []),
    '--output-last-message',
    join(workDir, OUTPUT_FILE),
    ...(model && flags.has('--model') ? ['--model', model] : []),
    '-'
  ],
  parse(_stdout, collected, model) {
    if (collected === null || !collected.trim()) return { error: 'format', message: 'CLI 没有写出回复' }
    return { text: collected, tokensIn: null, tokensOut: null, model }
  }
}

/** 核对参数的结果按命令缓存（换命令或重启后重新核对） */
const checked = new Map<string, Set<string> | string>()

export function clearCliCheckCache(): void {
  checked.clear()
}

async function verify(spec: CliSpec, cmd: ResolvedCommand, key: string, sandboxRoot: string): Promise<Set<string> | string> {
  const hit = checked.get(key)
  if (hit) return hit
  const help = await helpText(cmd, spec.helpArgs, sandboxRoot)
  const has = (f: string): boolean => new RegExp(`(^|[\\s,])${f.replace(/[-]/g, '\\-')}([\\s,=<\\[]|$)`, 'm').test(help)
  // --print 也可以写成 -p
  const missing = spec.required.filter((f) => !has(f) && !(f === '--print' && /(^|\s)-p[\s,]/m.test(help)))
  const result = missing.length ? `命令版本太旧或不是 ${spec.defaultCommand}：缺少参数 ${missing.join('、')}` : new Set([...spec.required, ...spec.optional].filter(has))
  // 版本太旧时不缓存：升级后再试能马上生效
  if (typeof result !== 'string') checked.set(key, result)
  return result
}

function createCliAdapter(spec: CliSpec, o: CliOptions): ModelAdapter {
  const name = o.command?.trim() || spec.defaultCommand
  const model = o.model?.trim() || null
  return {
    kind: spec.kind,
    async call(req: AdapterRequest): Promise<AdapterResult> {
      const start = o.now()
      const done = (r: AdapterResult): AdapterResult => ({ ...r, durationMs: sinceStart(o.now, start) })
      const cmd = resolveCommand(name)
      if (!cmd) return done(failure('other', `找不到命令 ${name}：请先安装，或在设置里填写完整路径`))
      const flags = await verify(spec, cmd, `${spec.kind}:${cmd.file}:${cmd.prefixArgs.join(' ')}`, o.sandboxRoot)
      if (typeof flags === 'string') return done(failure('other', flags))
      const run = await runCli({
        cmd,
        args: (dir) => spec.args(flags, model, dir),
        stdin: `${req.system}\n\n${req.user}`,
        sandboxRoot: o.sandboxRoot,
        timeoutMs: req.timeoutMs,
        collect: (dir) => (existsSync(join(dir, OUTPUT_FILE)) ? readFileSync(join(dir, OUTPUT_FILE), 'utf8') : null)
      })
      if (run.timedOut) return done(failure('timeout', 'CLI 运行超时'))
      const all = `${run.stdout}\n${run.stderr}`
      if (run.code !== 0) {
        if (looksUnauthenticated(all)) return done(failure('auth', `${spec.defaultCommand} 没有登录：请先在终端里运行 ${spec.defaultCommand} 登录`))
        if (looksRateLimited(all)) return done(failure('rate_limit', '达到频率或额度限制'))
        if (spec.kind === 'claude_cli' && run.stdout.trim().startsWith('{')) {
          const p = spec.parse(run.stdout, null, model)
          if ('error' in p) return done(failure(p.error, p.message))
        }
        return done(failure('other', `CLI 退出码 ${run.code ?? '无'}：${run.stderr.trim().slice(0, 200)}`))
      }
      const p = spec.parse(run.stdout, run.collected, model)
      if ('error' in p) return done(failure(p.error, p.message))
      return done({ ok: true, text: p.text, durationMs: 0, tokensIn: p.tokensIn, tokensOut: p.tokensOut, model: p.model ?? model, errorKind: null, error: null })
    }
  }
}

export const createClaudeCliAdapter = (o: CliOptions): ModelAdapter => createCliAdapter(CLAUDE_SPEC, o)
export const createCodexCliAdapter = (o: CliOptions): ModelAdapter => createCliAdapter(CODEX_SPEC, o)
