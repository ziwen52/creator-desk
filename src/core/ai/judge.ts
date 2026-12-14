/**
 * 处理 AI 的判断（意向、提取到的字段、阶段建议）。草稿档和自动档执行；影子档只写出「会怎么做」。
 * 阶段只按 flow 的白名单推进；审核通过 / 打回 / 跳过、进产品讲解、标骗子、改政策都不会由这里发生。
 */
import type { Creator } from '../creators'
import { AI_SUGGESTIONS, applyAiSuggestion, fillAiFields, notifyMe, setIntent, type FlowContext } from '../flow'
import { suggestionsOf, type AiOutput } from './schema'
import { validAmazonUrl, validDate, validTkAccount } from './text'

/** 我手动改过意向后多久内 AI 不覆盖 */
export const MANUAL_INTENT_HOLD_MS = 24 * 3_600_000

const who = (c: Creator): string => c.name?.trim() || `达人 #${c.id}`
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** 执行（execute=false 时只描述会怎么做）；返回动作记录 */
export function applyJudgment(ctx: FlowContext, c: Creator, o: AiOutput, execute: boolean): string[] {
  const actions: string[] = []
  const say = (s: string): void => void actions.push(execute ? s : `（影子）${s}`)
  const now = ctx.clock.now()

  // 1. 意向
  const manualRecent = c.intentSource === '手动' && c.intentUpdatedAt !== null && now - c.intentUpdatedAt < MANUAL_INTENT_HOLD_MS
  if (manualRecent && o.intent !== c.intent) say(`意向：AI 判断「${o.intent}」，我 24 小时内手动改过意向，不覆盖`)
  else if (o.intent === c.intent) say(`意向：仍是「${o.intent}」`)
  else if (o.intent === '无法判断' && c.intent) say(`意向：AI 无法判断，保留「${c.intent}」`)
  else if (execute) {
    try {
      setIntent(ctx, c.id, {
        intent: o.intent,
        reason: `AI：${o.intent_reason}`.slice(0, 500),
        source: 'AI',
        products: o.extracted.interested_product,
        recontactOn: validDate(o.extracted.recontact_date)
      })
      say(`意向：${c.intent ?? '未判断'} → ${o.intent}`)
      if (o.intent === '明确拒绝') {
        notifyMe(ctx, {
          key: `ai-refuse:${c.id}:${now.toString(36)}`,
          creatorId: c.id,
          title: `${who(c)} 明确拒绝`,
          body: 'AI 判断对方明确拒绝：阶段已改为明确拒绝，待发任务已取消（没有拉黑，可以在操作记录里撤销）。'
        })
      }
    } catch (e) {
      say(`意向没有写入：${errText(e)}`)
    }
  } else say(`意向：${c.intent ?? '未判断'} → ${o.intent}`)

  // 2. 提取到的字段：程序校验格式，只填空的
  const tk = validTkAccount(o.extracted.tk_account)
  const amazon = validAmazonUrl(o.extracted.amazon_profile_url)
  if (o.extracted.tk_account && !tk) say(`TK 账号「${o.extracted.tk_account.slice(0, 60)}」格式不对，没有写入`)
  if (o.extracted.amazon_profile_url && !amazon) say('亚马逊主页链接格式不对，没有写入')
  if (tk || amazon) {
    if (execute) {
      try {
        const r = fillAiFields(ctx, c.id, { tkAccount: tk, amazonUrl: amazon })
        actions.push(...r.written)
        if (r.kept.length) {
          actions.push(...r.kept)
          notifyMe(ctx, { key: `ai-field:${c.id}:${now.toString(36)}`, creatorId: c.id, title: `${who(c)}：AI 提取的资料和现有的不同`, body: r.kept.join('\n') })
        }
      } catch (e) {
        say(`资料没有写入：${errText(e)}`)
      }
    } else say(`提取：${[tk && `TK 账号 ${tk}`, amazon && '亚马逊主页'].filter(Boolean).join('、')}`)
  }

  // 3. 阶段建议：只执行白名单里的，其他只记录
  for (const s of suggestionsOf(o)) {
    if (!(AI_SUGGESTIONS as readonly string[]).includes(s)) {
      say(`阶段建议「${s.slice(0, 40)}」不在 AI 可以推进的范围，只记录`)
      continue
    }
    if (!execute) {
      say(`阶段建议：${s}`)
      continue
    }
    try {
      actions.push(applyAiSuggestion(ctx, c.id, s, `AI：${o.intent_reason}`.slice(0, 300)).note)
    } catch (e) {
      say(`阶段建议「${s}」没有执行：${errText(e)}`)
    }
  }
  return actions
}
