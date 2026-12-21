/** 设置 →「AI 回复」：总开关和全局档位、回复规则和内容底线、预览、模型和看图、常用指令；其余在「高级」里。 */
import { useCallback, useEffect, useState } from 'react'
import type { AiSettingsView } from '../../../../preload/api'
import { errorText } from '../../ui'
import { PreviewTry } from './AiRules'
import { AiViewContext } from './ai-widgets'
import { Advanced, OtherSections, Section } from './fields'
import { useForm } from './form'

const PAGE = 'ai'
const SECTIONS = ['top', 'rules', 'model', 'vision', 'quick']

export function AiPage(): React.JSX.Element {
  const { savedVersion } = useForm()
  const [view, setView] = useState<AiSettingsView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const reload = useCallback(() => {
    window.api.ai
      .get()
      .then(setView)
      .catch((e: unknown) => setError(errorText(e)))
  }, [])
  useEffect(reload, [reload, savedVersion])
  if (error) return <p className="warn">读取 AI 信息失败：{error}</p>
  if (!view) return <p className="muted">加载中…</p>

  return (
    <AiViewContext.Provider value={{ view, reload }}>
      <Section page={PAGE} id="top">
        <p className="setting-desc">
          AI 只负责写要发的话和判断意向；发送一律走发件箱，发送前的实时检查和安全阀照常生效。审核通过 / 打回 / 跳过、产品讲解、待下单、标骗子、改政策只能由你操作。今天已调用 {view.today.calls} / {view.today.limit} 次。
        </p>
      </Section>
      <Section page={PAGE} id="rules" title="回复规则与内容底线" after={<PreviewTry />} />
      <Section page={PAGE} id="model" title="模型">
        {view.factsMissing && <p className="warn-text">没有事实卡，AI 回答产品问题容易编造。请到「素材库 → 品牌事实卡」填写产品卖点、材质、尺码等。</p>}
      </Section>
      <Section
        page={PAGE}
        id="vision"
        title="看图"
        after={
          <>
            <p className="setting-desc">今天已看图 {view.vision.today} / {view.vision.limit} 次。</p>
            {!view.vision.available && <p className="warn-text">已保存的设置里没有能看图的适配器：对方发来的图片在聊天记录里只会写「暂时看不到内容」。</p>}
          </>
        }
      />
      <Section page={PAGE} id="quick" title="常用指令（让 AI 写）" />
      <OtherSections page={PAGE} known={SECTIONS} />
      <Advanced page={PAGE} />
      <p className="setting-desc ai-data-note">
        发给 AI 的内容：最近 20 条聊天（号码和邮箱已遮盖）、达人资料（不含手机号）、品牌事实卡、范例和回复规则，会发给你选的 AI 服务商。对方发的图片也会发给 AI 服务商识别（每张只识别一次，以后只发文字描述）。
      </p>
    </AiViewContext.Provider>
  )
}
