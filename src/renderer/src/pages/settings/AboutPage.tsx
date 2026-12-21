/** 设置 →「关于与诊断」：版本、自动更新、数据目录、数据库版本、连接自检、导出日志。 */
import { useEffect, useState } from 'react'
import type { AppInfo } from '../../../../preload/api'
import { errorText } from '../../ui'
import { SelfCheckPanel } from '../SelfCheckPanel'
import { Advanced, OtherSections, Section } from './fields'
import { UpdateStatus } from './UpdatePanel'

const PAGE = 'about'

export function AboutPage(): React.JSX.Element {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => void window.api.app.info().then(setInfo), [])
  const exportLog = (): void => {
    setMsg(null)
    window.api.app
      .exportLog()
      .then((path) => path && setMsg(`已保存到 ${path}`))
      .catch((e: unknown) => setMsg(`导出失败：${errorText(e)}`))
  }
  return (
    <>
      <section className="settings-section" aria-label="版本与数据">
        <h3>版本与数据</h3>
        {info ? (
          <dl className="info">
            <dt>版本</dt>
            <dd>{info.version}</dd>
            <dt>运行模式</dt>
            <dd>{info.isDev ? '开发模式（数据和正式版分开）' : '正式版'}</dd>
            <dt>数据目录</dt>
            <dd>{info.dataDir}</dd>
            <dt>数据库文件</dt>
            <dd>{info.dbFile}</dd>
            <dt>数据库版本</dt>
            <dd>{info.schemaVersion}</dd>
          </dl>
        ) : (
          <p className="muted">加载中…</p>
        )}
      </section>
      <Section page={PAGE} id="update" title="更新" after={<UpdateStatus />} />
      <OtherSections page={PAGE} known={['update']} />
      <SelfCheckPanel />
      <section className="settings-section" aria-label="导出日志">
        <h3>导出日志</h3>
        <p className="setting-desc">把本次启动以来的运行日志和最近的设置修改存成一个文本文件，出问题时发给开发者。日志里不含密钥，但可能有达人号码，发给别人前请看一下。</p>
        <div className="toolbar">
          <button type="button" className="button secondary" onClick={exportLog}>导出日志…</button>
          {msg && <span className="muted" role="status">{msg}</span>}
        </div>
      </section>
      <Advanced page={PAGE} />
    </>
  )
}
