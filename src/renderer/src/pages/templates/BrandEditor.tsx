import { useState } from 'react'
import type { BrandInputView, BrandView } from '../../../../preload/api'
import { errorText, Modal, TextField } from '../../ui'
import { ImagePicker } from './TemplateEditor'

const DISCLOSURE = /#ad\b|#gifted\b|内容披露|披露开关|content disclosure|branded content|paid partnership/i

/** 新增 / 编辑品牌：名称、TK 账号、标签、合作标注、视频要求、事实卡、链接、示意图。 */
export function BrandEditor(props: { item: BrandView | null; onClose: (msg?: string) => void }): React.JSX.Element {
  const b = props.item
  const [form, setForm] = useState<BrandInputView>({
    name: b?.name ?? '',
    tkAccount: b?.tkAccount ?? null,
    hashtags: b?.hashtags ?? null,
    disclosure: b?.disclosure ?? '#ad #gifted',
    videoRequirements: b?.videoRequirements ?? null,
    facts: b?.facts ?? null,
    links: b?.links ?? null,
    images: b?.images ?? []
  })
  const [error, setError] = useState<string | null>(null)
  const set = <K extends keyof BrandInputView>(k: K) => (v: BrandInputView[K]) => setForm((f) => ({ ...f, [k]: v }))

  // 只是提醒（和 core 的 hasDisclosure 同一个规则），不阻止保存
  const noDisclosure = !!form.videoRequirements?.trim() && !DISCLOSURE.test(form.videoRequirements)

  const save = (): void => {
    window.api.brands
      .save(b?.id ?? null, form)
      .then((saved) => props.onClose(`已保存品牌「${saved.name}」${saved.warnings.length ? `（提醒：${saved.warnings.join('；')}）` : ''}`))
      .catch((e: unknown) => setError(errorText(e)))
  }

  return (
    <Modal title={b ? `编辑品牌「${b.name}」` : '新增品牌'} onClose={() => props.onClose()} wide>
      <div className="form-grid">
        <TextField label="名称" value={form.name} onChange={(v) => set('name')(v ?? '')} />
        <TextField label="TK 账号" value={form.tkAccount} onChange={set('tkAccount')} placeholder="@brand" />
        <TextField label="标签" value={form.hashtags} onChange={set('hashtags')} placeholder="#tag1 #tag2" />
        <TextField label="合作标注（广告披露）" value={form.disclosure} onChange={set('disclosure')} placeholder="#ad #gifted" />
        <div className="span-2">
          <TextField label="视频要求（应带 #ad / #gifted，或注明打开 TikTok 内容披露开关）" multiline value={form.videoRequirements} onChange={set('videoRequirements')} />
          {noDisclosure && <p className="warn-text">提醒：视频要求里没有广告披露（#ad / #gifted，或注明打开 TikTok 的内容披露开关）。可以保存。</p>}
        </div>
        <div className="span-2">
          <TextField label="事实卡（产品卖点、材质、尺码等，回答达人问题时参考）" multiline value={form.facts} onChange={set('facts')} />
        </div>
        <div className="span-2">
          <TextField label="链接" multiline value={form.links} onChange={set('links')} />
        </div>
        <div className="span-2">
          <ImagePicker value={form.images} max={3} onChange={set('images')} onError={setError} />
        </div>
      </div>
      <div className="toolbar">
        <button type="button" className="button" onClick={save}>保存</button>
        {error && <span className="error" role="alert">{error}</span>}
      </div>
    </Modal>
  )
}
