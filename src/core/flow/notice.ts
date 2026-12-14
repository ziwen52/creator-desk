/**
 * 阶段通知：我点了按钮（清单项通过 / 打回、推进、已下单、已收货、视频已发布）之后，需要告诉达人下一步做什么。
 * - AI 开启（草稿 / 自动档）：交给 AI 写（默认档位是草稿：我刚点完按钮，人就在电脑前）；
 * - AI 关闭或影子档：有「阶段通知」用途的范例就按 M3 的方式发它，没有就只提醒我，不发。
 * 人工阶段（产品讲解、待下单）、结束状态、历史数据、黑名单、号码待解析不产生阶段通知。
 */
import type { Creator } from '../creators'
import { enqueue, getOutboxSettings } from '../outbox'
import { alert, availableTemplate, changed, renderFor, who, type FlowContext } from './context'
import { isEndStage, isManualStage, stamp } from './stages'

export function notifyStage(ctx: FlowContext, c: Creator, event: string, detail = ''): void {
  if (c.fromHistory || c.blacklisted || c.scammer || c.phonePending || isEndStage(c.stage) || isManualStage(c.stage)) return
  const key = `notice:${c.id}:${stamp(ctx.clock.now())}`
  if (ctx.ai?.stageNotice(c, { key, event, detail })) return
  const t = availableTemplate(ctx, c, 'stage_notice', undefined, ctx.random)
  if (t) {
    enqueue(ctx.db, ctx.clock, {
      key,
      creatorId: c.id,
      phone: c.phone,
      scheduledAt: ctx.clock.now(),
      body: renderFor(ctx, c, t),
      images: t.images,
      templateId: t.id,
      source: '阶段通知',
      mode: getOutboxSettings(ctx.db).defaultMode
    })
  } else {
    alert(ctx, {
      key: `notpl:${key}`,
      creatorId: c.id,
      kind: 'no_template',
      title: `${who(c)}：${event}，需要告诉达人下一步`,
      body: 'AI 没有接手（关闭、影子档或不在 AI 可处理的阶段），也没有可用的「阶段通知」范例，没有发送。'
    })
  }
  changed(ctx)
}
