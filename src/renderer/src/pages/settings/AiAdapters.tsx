import { useState } from 'react'
import type { AdapterConfigView, AdapterKindName, AiSettingsView, AiTestView, KeySlot } from '../../../../preload/api'
import { errorText } from '../../ui'
import { AI_GROUP, useAiView } from './ai-widgets'
import { useGroup, useSavePart } from './form'

const NEEDS_KEY: AdapterKindName[] = ['anthropic', 'openai']
const NEEDS_URL: AdapterKindName[] = ['openai', 'ollama']
const IS_CLI: AdapterKindName[] = ['claude_cli', 'codex_cli']
const MODEL_HINT: Record<AdapterKindName, string> = {
  anthropic: '留空 = claude-opus-5-5',
  openai: '必填，如服务商给的模型名',
  ollama: '必填，如本机已下载的模型名',
  claude_cli: '留空 = CLI 默认模型',
  codex_cli: '留空 = CLI 默认模型'
}

/**
 * 一个槽位（主用 / 备用）：类型、模型、地址或命令、密钥、测试连接。
 * 新填的密钥跟着页面的「保存」一起保存（加密存放，不进设置表）；删除密钥立即生效。
 */
function SlotEditor(props: {
  slot: KeySlot
  view: AiSettingsView
  value: AdapterConfigView | null
  onChange: (v: AdapterConfigView | null) => void
  onView: () => void
}): React.JSX.Element {
  const [key, setKey] = useState('')
  useSavePart(`key-${props.slot}`, {
    dirty: key.trim() !== '',
    save: async () => {
      if (!key.trim()) return
      await window.api.ai.setKey(props.slot, key.trim())
      setKey('')
      props.onView()
    },
    reset: () => setKey('')
  })
  const [test, setTest] = useState<AiTestView | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const v = props.value
  const label = props.slot === 'primary' ? '主用模型' : '备用模型'
  const set = (patch: Partial<AdapterConfigView>): void => props.onChange(v ? { ...v, ...patch } : null)

  const removeKey = (): void => {
    if (!window.confirm('删除这个密钥？（立即生效）')) return
    window.api.ai
      .setKey(props.slot, null)
      .then(() => {
        props.onView()
        setKey('')
        setError(null)
      })
      .catch((e: unknown) => setError(errorText(e)))
  }
  const runTest = (): void => {
    setBusy(true)
    setTest(null)
    window.api.ai
      .test(props.slot, v)
      .then(setTest)
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false))
  }

  return (
    <fieldset className="setting-block">
      <legend>{label}</legend>
      <div className="form-grid">
        <label className="field">
          <span>类型</span>
          <select
            value={v?.kind ?? ''}
            onChange={(e) => props.onChange(e.target.value ? { kind: e.target.value as AdapterKindName, model: v?.model ?? '', baseUrl: v?.baseUrl ?? null, command: v?.command ?? null } : null)}
          >
            <option value="">不使用</option>
            {(Object.keys(props.view.adapterLabels) as AdapterKindName[]).map((k) => <option key={k} value={k}>{props.view.adapterLabels[k]}</option>)}
          </select>
        </label>
        {v && (
          <label className="field">
            <span>模型（{MODEL_HINT[v.kind]}）</span>
            <input value={v.model} onChange={(e) => set({ model: e.target.value })} />
          </label>
        )}
        {v && (NEEDS_URL.includes(v.kind) || v.kind === 'anthropic') && (
          <label className="field">
            <span>{v.kind === 'anthropic' ? 'API 地址（留空 = 官方地址）' : v.kind === 'ollama' ? 'Ollama 地址（留空 = http://127.0.0.1:11434）' : 'API 地址（如 https://api.example.com/v1）'}</span>
            <input value={v.baseUrl ?? ''} onChange={(e) => set({ baseUrl: e.target.value.trim() || null })} />
          </label>
        )}
        {v && IS_CLI.includes(v.kind) && (
          <label className="field">
            <span>命令或完整路径（留空 = {v.kind === 'claude_cli' ? 'claude' : 'codex'}）</span>
            <input value={v.command ?? ''} onChange={(e) => set({ command: e.target.value.trim() || null })} />
          </label>
        )}
        {v && NEEDS_KEY.includes(v.kind) && (
          <label className="field">
            <span>API Key（{props.view.keys[props.slot] ? '已保存，加密存放；填新的会覆盖' : '还没有保存'}；填好后点页面底部的「保存」）</span>
            <span className="inline">
              <input type="password" autoComplete="off" disabled={!props.view.encryptionAvailable} value={key} onChange={(e) => setKey(e.target.value)} aria-label={`${label} API Key`} />
              {props.view.keys[props.slot] && <button type="button" className="link-button" onClick={removeKey}>删除密钥</button>}
            </span>
          </label>
        )}
      </div>
      {v && IS_CLI.includes(v.kind) && (
        <p className="muted">
          CLI 由程序直接启动（不经过命令行外壳），提示词从标准输入传入，每次在数据目录 ai-sandbox/ 下新建空目录运行、用完删除，关闭所有工具和 MCP，只跑 1 轮。第一次使用请先在终端里登录。
        </p>
      )}
      {v && (
        <div className="toolbar">
          <button type="button" className="button secondary" disabled={busy} onClick={runTest}>{busy ? '测试中…' : '测试连接'}</button>
          {test && (test.ok ? <span role="status">连接正常：{test.model ?? '模型'}，{Math.round(test.durationMs / 100) / 10} 秒</span> : <span className="warn" role="alert">{test.error}</span>)}
          {error && <span className="warn" role="alert">{error}</span>}
        </div>
      )}
    </fieldset>
  )
}

/** 主用、备用模型（注册表里 primary / backup 两项共用这个组件） */
export function AdaptersWidget(): React.JSX.Element {
  const { values, set } = useGroup(AI_GROUP)
  const { view, reload } = useAiView()
  return (
    <>
      {!view.encryptionAvailable && <p className="warn-text">这台电脑上系统加密不可用，不能保存 API Key（CLI 和 Ollama 不需要密钥）。</p>}
      {view.backupUntil && <p className="warn-text">主用模型出错，正在用备用模型，{new Date(view.backupUntil).toLocaleTimeString('zh-CN', { hour12: false })} 后再试主用。</p>}
      <SlotEditor slot="primary" view={view} value={(values.primary as AdapterConfigView | null) ?? null} onChange={(v) => set('primary', v)} onView={reload} />
      <SlotEditor slot="backup" view={view} value={(values.backup as AdapterConfigView | null) ?? null} onChange={(v) => set('backup', v)} onView={reload} />
      <p className="setting-desc">测试连接用的是正在编辑的设置（还没保存也可以测）；密钥要先保存。主用超时、限流或连续失败 2 次会切到备用并通知你，30 分钟后再试主用。</p>
    </>
  )
}
