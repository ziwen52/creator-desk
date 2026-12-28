/**
 * 真人使用检查表（docs/daily-flow-checklist.md）的主线，用 FakeConnection 从头跑到尾：
 * 导入号码 → 发开场白 → 对方回复 → AI 草稿 → 我发送草稿 → 对方编辑消息 → 对方发链接 / 视频 → 清单审核 →
 * 产品讲解（产品图，图片发送失败只补发图片）→ 心愿单寄样 → 对方说收到 → 视频发布 / 反馈；中间穿插「不想回复」。
 * 号码、链接、聊天内容都是虚构的测试数据。
 */
import { describe, expect, it } from 'vitest'
import { getRun, openDrafts, sendDraft } from '../../src/core/ai'
import { applyImport, detectMapping, listCreators, previewImport, updateCreators } from '../../src/core/creators'
import {
  advance,
  approveItem,
  enqueueOpeners,
  enterExplain,
  listHints,
  markVideoPublished,
  markReceived,
  noReplyNeeded,
  orderPlaced,
  pendingView,
  sendProductImages,
  setPolicy,
  skipItem,
  useHint
} from '../../src/core/flow'
import { listMessages } from '../../src/core/messages'
import { getTask, listTasks, requeueTask } from '../../src/core/outbox'
import { STAGE } from '../../src/core/stages'
import { saveTemplate } from '../../src/core/templates'
import { out, setupAi } from '../helpers/ai-setup'
import { MIN } from '../helpers/flow-setup'

const SEC = 1000
const IMG = `${'c'.repeat(32)}.png`

describe('一天的真实顺序（主线）', () => {
  it('从导入号码到收到反馈都能走通，每一步待办和状态符合检查表', async () => {
    const s = setupAi({ settings: { tierGlobal: 'draft' } })

    // 1. 导入号码：10 位美国号码自动补默认国家码 +1，预览写清楚
    const local = '(555) 010-' + '0199'
    const table = [['手机号', '名字'], [local, 'Demo Creator']]
    const preview = previewImport(s.db, table, detectMapping(table[0]!), { defaultCountryCode: '1' })
    expect(preview.rows[0]!.phoneNote).toContain('+1')
    applyImport(s.db, s.clock, table, detectMapping(table[0]!), {}, { defaultCountryCode: '1' })
    const c = listCreators(s.db)[0]!
    expect(c.phone).toBe('1' + '555010' + '0199')
    s.conn.addContact(c.phone)

    // 2. 发开场白 → 已建联
    enqueueOpeners(s.db, s.clock, [c.id], 'auto')
    await s.flush()
    expect(s.get(c.id).stage).toBe(STAGE.connected)

    // 3. 对方回复 → 沟通中，进「达人有新回复」；合并等待 10 秒后出 AI 草稿
    s.conn.simulateReply(c.phone, 'Hi, what product is it?')
    expect(s.get(c.id).stage).toBe(STAGE.talking)
    expect(pendingView(s.ctx).replies.map((r) => r.creatorId)).toEqual([c.id])
    s.primary.push({ text: out({ reply: 'It is a demo product (test).' }) })
    await s.advanceAi(15 * SEC, 5 * SEC)
    const [draft] = openDrafts(s.db, c.id)
    expect(draft?.draftText).toBe('It is a demo product (test).')

    // 4. 对方编辑消息：旧草稿作废，按编辑后的内容重新生成
    const msg = listMessages(s.db, c.phone).filter((m) => m.direction === 'in').at(-1)!
    s.primary.push({ text: out({ reply: 'Sure, here are the details (test).' }) })
    s.clock.advance(SEC)
    s.conn.simulateEdit(msg.waId, 'Hi, what product is it? Any details?')
    expect(getRun(s.db, draft!.id)!.outcome).toBe('void')
    await s.advanceAi(15 * SEC, 5 * SEC)
    const [draft2] = openDrafts(s.db, c.id)
    expect(draft2?.draftText).toBe('Sure, here are the details (test).')

    // 5. 我发送草稿：走发件箱，发出后新回复消失
    sendDraft(s.flowCtx, draft2!.id, draft2!.draftText!)
    await s.flush()
    expect(pendingView(s.ctx).replies).toHaveLength(0)

    // 6. 对方发链接 / 视频：助手栏一键提示（不判断内容）
    s.conn.simulateReply(c.phone, 'my store https://www.amazon.com/shop/demo-creator')
    s.conn.simulateReply(c.phone, '', { type: 'video' })
    const hints = listHints(s.ctx, c.id)
    expect(hints).toHaveLength(2)
    const link = hints.find((h) => h.key.startsWith('hint:link:'))!
    const video = hints.find((h) => h.key.startsWith('hint:video:'))!
    useHint(s.ctx, link.id, 'amazonUrl')
    useHint(s.ctx, video.id, 'video')
    expect(s.get(c.id)).toMatchObject({ amazonUrl: 'https://www.amazon.com/shop/demo-creator', amazonStatus: '待审核', videoStatus: '待审核' })

    // 7. 不想回复：清掉这一次
    noReplyNeeded(s.ctx, c.id)
    expect(pendingView(s.ctx).replies).toHaveLength(0)

    // 8. 清单审核：沟通中通过第一项自动进入合作准备中；其余通过 / 跳过；进入产品讲解
    approveItem(s.ctx, c.id, 'amazon')
    expect(s.get(c.id).stage).toBe(STAGE.prep)
    // 审核前对方又发了一个视频：待办里多一条提示，在清单里通过后它自动消失
    s.conn.simulateReply(c.phone, '', { type: 'video' })
    expect(listHints(s.ctx, c.id)).toHaveLength(1)
    approveItem(s.ctx, c.id, 'video')
    expect(listHints(s.ctx, c.id)).toEqual([])
    noReplyNeeded(s.ctx, c.id)
    skipItem(s.ctx, c.id, 'tk', '测试：没有 TK 账号')
    setPolicy(s.ctx, c.id, '示例政策：寄样 1 件，发布 1 条视频')
    skipItem(s.ctx, c.id, 'form', '测试：不用填表')
    // 9. 产品图（手动发不限阶段，这里在讲解前发）：素材（有图片可以不写文字），图片发送失败 → 部分失败，只补发图片；手动可以重复发
    const t = saveTemplate(s.db, s.clock, null, { name: '测试产品图', purpose: 'product_images', stages: [], body: '', images: [IMG] })
    sendProductImages(s.ctx, c.id, t.id)
    // 图片连续失败 3 次（每次重试前时间快进过重试间隔）
    for (let i = 0; i < 3; i++) {
      if (i > 0) s.clock.advance(16 * MIN)
      s.conn.failNextSend('SEND_FAILED')
      await s.flush(1)
    }
    const task = listTasks(s.db).find((x) => x.creatorId === c.id && x.images.length > 0)!
    expect(getTask(s.db, task.id)).toMatchObject({ status: 'failed' })
    requeueTask(s.db, s.clock, task.id)
    await s.flush()
    expect(getTask(s.db, task.id)!.status).toBe('sent')
    expect(sendProductImages(s.ctx, c.id, t.id).queued).toBe(true)

    // 进入产品讲解
    enterExplain(s.ctx, c.id, true)
    expect(s.get(c.id).stage).toBe(STAGE.explain)

    // 10. 心愿单寄样：产品讲解 → 待下单 → 填订单号 → 已寄样
    advance(s.ctx, c.id)
    orderPlaced(s.ctx, c.id, 'DEMO-ORDER-1', null)
    expect(s.get(c.id).stage).toBe(STAGE.shipped)

    // 11. 对方说收到：消息照常进新回复，我点「已收货」
    s.conn.simulateReply(c.phone, 'Got the package, thanks!')
    expect(pendingView(s.ctx).replies.map((r) => r.creatorId)).toEqual([c.id])
    markReceived(s.ctx, c.id)

    // 合作类型还没定：不走任何分支，先请我选
    expect(() => markVideoPublished(s.ctx, c.id, '')).toThrow('合作类型')
    updateCreators(s.db, s.clock, [c.id], { coopType: 'TK 视频' })

    // 12. 视频发布（TK 视频类型；私下反馈类型点「反馈」）
    markVideoPublished(s.ctx, c.id, 'https://www.tiktok.com/@demo-creator/video/1')
    expect(s.get(c.id).stage).toBe(STAGE.videoPosted)
  })
})
