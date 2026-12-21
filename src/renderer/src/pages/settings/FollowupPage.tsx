/** 设置 →「跟进与提醒」：流程规则表、人工参与、再联系、「需要你处理」的提醒。 */
import { useCallback, useEffect, useState } from 'react'
import type { FlowSettingsView } from '../../../../preload/api'
import { Advanced, OtherSections, Section } from './fields'
import { useForm } from './form'
import { RulesEditor } from './RulesEditor'

const PAGE = 'followup'
const SECTIONS = ['takeover', 'recontact', 'attention']

export function FollowupPage(): React.JSX.Element {
  const { savedVersion } = useForm()
  const [view, setView] = useState<FlowSettingsView | null>(null)
  const load = useCallback(() => void window.api.flow.settings().then(setView), [])
  useEffect(load, [load, savedVersion])
  return (
    <>
      <section className="settings-section" aria-label="流程规则">
        <h3>流程规则</h3>
        {view ? <RulesEditor view={view} onChanged={load} /> : <p className="muted">加载中…</p>}
      </section>
      <Section page={PAGE} id="takeover" title="人工参与" />
      <Section page={PAGE} id="recontact" title="再次联系" />
      <Section page={PAGE} id="attention" title="「需要你处理」的提醒" />
      <OtherSections page={PAGE} known={SECTIONS} />
      <Advanced page={PAGE} />
    </>
  )
}
