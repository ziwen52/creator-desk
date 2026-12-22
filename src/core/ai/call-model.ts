/**
 * 调一次模型并校验输出：格式不对重试 1 次；回复触发时只标了「需要人工」没写回复，也补写 1 次（对方不能没人接，0.7.2）。
 */
import type { AdapterRouter } from './adapters'
import { parseAiOutput, type AiOutput } from './schema'
import type { AiSettings } from './settings'
import type { AiTrigger } from './model'

export async function callModel(deps: { router: AdapterRouter }, s: AiSettings, system: string, user: string, trigger: AiTrigger, needReply = false) {
  const timeoutMs = s.timeoutSec * 1000
  let res = await deps.router.call({ system, user, timeoutMs })
  if (!res.ok) return { res, output: null as AiOutput | null, raw: res.text, error: res.error ?? '调用失败' }
  let parsed = parseAiOutput(res.text, trigger)
  let raw = res.text
  if (!parsed.ok) {
    // 格式不对：重试 1 次
    const retry = await deps.router.call({ system, user: `${user}\n\n（上一次的输出不符合格式：${parsed.error.slice(0, 200)}。请只输出规定格式的 JSON。）`, timeoutMs })
    raw = `${raw}\n----- 重试 -----\n${retry.text}`
    if (!retry.ok) return { res: retry, output: null, raw, error: retry.error ?? '调用失败' }
    res = retry
    parsed = parseAiOutput(retry.text, trigger)
    if (!parsed.ok) return { res, output: null, raw, error: `输出格式错误（已重试 1 次）：${parsed.error}` }
  }
  if (needReply && parsed.value.reply === null && parsed.value.needs_human) {
    // 只标了需要人工、没写回复：对方不能没人接，补写一次（补写失败就用原来的结果）
    const again = await deps.router.call({ system, user: `${user}\n\n（你把 needs_human 设为 true，但 reply 是空的。需要我处理时也要先写一条接住对方的回复：不替我做决定、不承诺结果。请重新输出完整 JSON，needs_human 保持不变。）`, timeoutMs })
    raw = `${raw}\n----- 补写回复 -----\n${again.text}`
    const filled = again.ok ? parseAiOutput(again.text, trigger) : null
    // 只取补写的文字：判断和建议以第一次为准，需要人工的标记不能被补写去掉
    if (filled?.ok && filled.value.reply !== null) {
      const o = { ...parsed.value, reply: filled.value.reply, reply_language: filled.value.reply_language, involves_money_or_promise: parsed.value.involves_money_or_promise || filled.value.involves_money_or_promise }
      return { res: again, output: o, raw, error: null }
    }
  }
  return { res, output: parsed.value, raw, error: null }
}
