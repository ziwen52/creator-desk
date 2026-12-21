import { useEffect, useState } from 'react'
import { errorText } from '../ui'
import type { AppInfo } from '../../../preload/api'
import { SelfCheckPanel } from './SelfCheckPanel'
import { AiSettingsPanel } from './settings/AiSettingsPanel'
import { FlowSettingsPanel } from './settings/FlowSettingsPanel'
import { QuickInstructions } from './settings/QuickInstructions'
import { SendSettingsPanel } from './settings/SendSettingsPanel'
import { UpdatePanel } from './settings/UpdatePanel'
import { PhoneSettings } from './settings/PhoneSettings'

export function SettingsPage(): React.JSX.Element {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    window.api.app
      .info()
      .then(setInfo)
      .catch((e: unknown) => setError(errorText(e)))
  }, [])

  if (error) return <p className="error">读取应用信息失败：{error}</p>
  if (!info) return <p className="muted">加载中…</p>
  return (
    <>
      <dl className="info">
        <dt>版本</dt>
        <dd>{info.version}</dd>
        <dt>运行模式</dt>
        <dd>{info.isDev ? '开发模式（数据在 dev-data/）' : '正式版'}</dd>
        <dt>数据目录</dt>
        <dd>{info.dataDir}</dd>
        <dt>数据库</dt>
        <dd>{info.dbFile}</dd>
        <dt>数据库版本</dt>
        <dd>{info.schemaVersion}</dd>
      </dl>
      <PhoneSettings />
      <SendSettingsPanel />
      <FlowSettingsPanel />
      <AiSettingsPanel />
      <QuickInstructions />
      <UpdatePanel />
      <SelfCheckPanel />
    </>
  )
}
