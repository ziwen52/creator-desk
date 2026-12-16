/**
 * 处理 AI 的判断（意向备注、提取到的字段、阶段建议）。草稿档和自动档执行；影子档只写出「会怎么做」。
 * 意向备注只是一句话的记录，不触发任何动作；阶段只按 flow 的白名单推进（暂不感兴趣带上再联系日期，明确拒绝通知我、不拉黑）；
 * 审核通过 / 打回 / 跳过、进产品讲解、标骗子、改政策都不会由这里发生。
 */
import type { Creator } from '../creators'
import { AI_SUGGESTIONS, applyAiSuggestion, fillAiFields, notifyMe, setIntentNote, type FlowContext } from '../flow'
import { suggestionsOf, type AiOutput } from './schema'
import { validAmazonUrl, validDate, validTkAccount } from './text'

const who = (c: Creator): string => c.name?.trim() || `达人 #${c.id}`
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** 执行（execute=false 时只描述会怎么做）；返回动作记录 */
export function applyJudgment(ctx: FlowContext, c: Creator, o: AiOutput, execute: boolean): string[] {
  const actions: string[] = []
  const say = (s: string): void => void actions.push(execute ? s : `（影子）${s}`)
  const now = ctx.clock.now()
  const note = o.intent_note?.trim() || null

  // 1. 意向备注：只记录
  if (note && note !== c.intentNote) {
    if (execute) {
      try {
        setIntentNote(ctx, c.id, note, 'AI')
        say(`意向备注：${note}`)
      } catch (e) {
        say(`意向备注没有写入：${errText(e)}`)
      }
    } else say(`意向备注：${note}`)
  }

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
  const recontactOn = validDate(o.extracted.recontact_date)
  for (const s of suggestionsOf(o)) {
    if (!(AI_SUGGESTIONS as readonly string[]).includes(s)) {
      say(`阶段建议「${s.slice(0, 40)}」不在 AI 可以推进的范围，只记录`)
      continue
    }
    if (!execute) {
      say(`阶段建议：${s}${s === '暂不感兴趣' && recontactOn ? `（${recontactOn} 再联系）` : ''}`)
      continue
    }
    try {
      actions.push(applyAiSuggestion(ctx, c.id, s, (note ?? '').slice(0, 300), { recontactOn }).note)
    } catch (e) {
      say(`阶段建议「${s}」没有执行：${errText(e)}`)
    }
  }
  return actions
}
