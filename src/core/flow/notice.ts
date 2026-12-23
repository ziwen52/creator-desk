/**
 * 阶段通知：我点了按钮（清单项通过 / 打回、推进、已下单、已收货、视频已发布）之后的内部事件。
 * 事件只是给 AI 的内部背景：要不要回复对方、说什么由 AI 按回复规则决定（可以只致谢，也可以不回复），不把内部清单或后续流程念给对方。
 * - AI 接手（草稿 / 自动档）：交给 AI（默认档位是草稿：我刚点完按钮，人就在电脑前）；AI 只给内部结果（不回复）也正常；
 * - AI 关闭、影子档或不在 AI 可处理的阶段：只提醒我，软件不发范例。
 * 人工阶段（产品讲解、待下单）、结束状态、历史数据、黑名单、号码待解析不产生阶段通知。
 */
import type { Creator } from '../creators'
import { alert, changed, who, type FlowContext } from './context'
import { isEndStage, isManualStage, uniqueStamp } from './stages'

export function notifyStage(ctx: FlowContext, c: Creator, event: string, detail = ''): void {
  if (c.fromHistory || c.blacklisted || c.scammer || c.phonePending || isEndStage(c.stage) || isManualStage(c.stage)) return
  const key = `notice:${c.id}:${uniqueStamp(ctx.clock.now())}`
  if (ctx.ai?.stageNotice(c, { key, event, detail })) return
  alert(ctx, {
    key: `todo:${key}`,
    creatorId: c.id,
    kind: 'todo',
    title: `${who(c)}：${event}`,
    body: `${detail ? `${detail}。` : ''}AI 没有接手（关闭、暂停、影子档或不在 AI 可处理的阶段），软件不会自动发消息；需要的话点开对话自己决定要不要回复。`
  })
  changed(ctx)
}
