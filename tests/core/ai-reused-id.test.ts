/**
 * 0.7.2 复现「只发了图片、没发文字」：删掉达人（连同 AI 记录）后，同一个 ID 又分给新的 AI 记录，编号和旧任务撞上。
 * 号码、聊天内容都是虚构的测试数据。
 */
import { describe, expect, it } from 'vitest'
import { deleteRunsFor, sendDraft } from '../../src/core/ai'
import { forgetCreators } from '../../src/core/flow'
import { listTasks } from '../../src/core/outbox'
import { STAGE } from '../../src/core/stages'
import { saveTemplate } from '../../src/core/templates'
import { out, setupAi } from '../helpers/ai-setup'

const IMG = `${'d'.repeat(32)}.png`

describe('删掉达人后重新测试', () => {
  for (const tier of ['auto', 'draft'] as const) {
    it(`${tier === 'auto' ? '自动档' : '草稿档'}：新达人的文字和图片都发出`, async () => {
      const s = setupAi({ settings: { tierGlobal: tier } })
      const pic = saveTemplate(s.db, s.clock, null, { name: '测试产品图', purpose: 'product_images', body: '', images: [IMG] })
      const round = async (phone: string, text: string) => {
        const c = s.creator(phone, { stage: STAGE.talking })
        s.primary.push({ text: out({ reply: text, product_image_template_id: pic.id }) })
        s.conn.simulateReply(phone, 'pictures please (test)')
        await s.advanceAi(12_000, 1000)
        for (const d of s.drafts(c.id)) sendDraft(s.flowCtx, d.id, d.draftText!)
        await s.flush()
        s.runDelayed()
        return c
      }
      const a = await round('15558001', 'first person (test)')
      expect(s.sentTo(a.phone).map((m) => m.type)).toEqual(['chat', 'image'])
      // 和「达人」页的删除一样
      deleteRunsFor(s.db, a.id)
      forgetCreators(s.flowCtx, [a.id])
      const b = await round('15558002', 'second person (test)')
      expect(s.sentTo(b.phone).map((m) => m.text || m.type)).toEqual(['second person (test)', 'image'])
      expect(listTasks(s.db).filter((t) => t.phone === b.phone).map((t) => t.status)).toEqual(['sent', 'sent'])
    })
  }
})
