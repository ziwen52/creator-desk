/**
 * 运行本机 CLI（Claude Code / Codex）：
 * - 不经过 shell，直接 spawn；提示词从 stdin 传入，不放在命令行参数里；
 * - 每次调用在 ai-sandbox/ 下新建一个空的临时目录作为工作目录，用完删除；
 * - 超时结束整个进程树。
 * npm 安装的 .cmd 启动脚本不能不经 shell 运行：解析出里面的 js 入口，用 node 直接运行。
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { delimiter, dirname, extname, isAbsolute, join, resolve } from 'node:path'

export interface ResolvedCommand {
  file: string
  prefixArgs: string[]
  /** 用 Electron 自带的 Node 运行脚本时需要的环境变量 */
  env: Record<string, string>
}

export interface CliRun {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  /** 工作目录（已删除） */
  workDir: string
}

const isWin = process.platform === 'win32'

function searchPath(name: string, env: NodeJS.ProcessEnv): string | null {
  const exts = isWin ? ['.exe', '.cmd', '.bat', ''] : ['']
  const dirs = (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)
  const candidates = isAbsolute(name) || name.includes('/') || name.includes('\\') ? [resolve(name)] : dirs.map((d) => join(d, name))
  for (const base of candidates) {
    for (const ext of extname(base) ? [''] : exts) {
      if (existsSync(base + ext)) return base + ext
    }
  }
  return null
}

/** 找到命令的实际可执行文件；找不到返回 null */
export function resolveCommand(name: string, env: NodeJS.ProcessEnv = process.env): ResolvedCommand | null {
  const found = searchPath(name, env)
  if (!found) return null
  const ext = extname(found).toLowerCase()
  if (ext !== '.cmd' && ext !== '.bat') return { file: found, prefixArgs: [], env: {} }
  const text = readFileSync(found, 'utf8')
  const m = /"%(?:~)?dp0%?\\([^"]+?\.(?:c?js|mjs))"/i.exec(text)
  if (!m?.[1]) return null
  const script = join(dirname(found), m[1])
  if (!existsSync(script)) return null
  const node = searchPath('node', env)
  if (node && extname(node).toLowerCase() !== '.cmd') return { file: node, prefixArgs: [script], env: {} }
  return { file: process.execPath, prefixArgs: [script], env: { ELECTRON_RUN_AS_NODE: '1' } }
}

function killTree(pid: number | undefined): void {
  if (!pid) return
  if (isWin) {
    try {
      spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    } catch {
      /* 进程可能已经结束 */
    }
  } else {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      /* 进程可能已经结束 */
    }
  }
}

export interface RunOptions {
  cmd: ResolvedCommand
  /** 参数可以用到临时工作目录 */
  args: (workDir: string) => string[]
  stdin: string
  sandboxRoot: string
  timeoutMs: number
  /** 进程结束后、删目录前读取工作目录里的结果文件 */
  collect?: (workDir: string) => string | null
}

export async function runCli(o: RunOptions): Promise<CliRun & { collected: string | null }> {
  mkdirSync(o.sandboxRoot, { recursive: true })
  const workDir = mkdtempSync(join(o.sandboxRoot, 'run-'))
  try {
    const run = await new Promise<CliRun>((done) => {
      let stdout = ''
      let stderr = ''
      let timedOut = false
      const child = spawn(o.cmd.file, [...o.cmd.prefixArgs, ...o.args(workDir)], {
        cwd: workDir,
        shell: false,
        windowsHide: true,
        env: { ...process.env, ...o.cmd.env },
        stdio: ['pipe', 'pipe', 'pipe']
      })
      const timer = setTimeout(() => {
        timedOut = true
        killTree(child.pid)
      }, o.timeoutMs)
      child.stdout.setEncoding('utf8').on('data', (d: string) => (stdout += d))
      child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d))
      child.on('error', (e) => {
        clearTimeout(timer)
        done({ code: null, stdout, stderr: stderr + e.message, timedOut, workDir })
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        done({ code, stdout, stderr, timedOut, workDir })
      })
      child.stdin.on('error', () => undefined)
      child.stdin.end(o.stdin, 'utf8')
    })
    return { ...run, collected: o.collect ? o.collect(workDir) : null }
  } finally {
    rmSync(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

/** 运行 `--help` 一类的命令拿说明文字（不带提示词） */
export async function helpText(cmd: ResolvedCommand, args: string[], sandboxRoot: string, timeoutMs = 20_000): Promise<string> {
  const r = await runCli({ cmd, args: () => args, stdin: '', sandboxRoot, timeoutMs })
  return `${r.stdout}\n${r.stderr}`
}

/** 输出里像是没登录的说法 */
export const looksUnauthenticated = (s: string): boolean => /not logged in|please log ?in|run .*login|unauthori[sz]ed|authentication|invalid api key|401/i.test(s)
export const looksRateLimited = (s: string): boolean => /rate limit|usage limit|quota|429|too many requests/i.test(s)
