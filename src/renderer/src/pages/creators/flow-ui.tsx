import { useState } from 'react'
import type { CreatorView, FlowAction } from '../../../../preload/api'
import { errorText } from '../../ui'

/** 号码显示：号码待解析（LID）的记录不显示 LID 数字 */
export const phoneText = (phone: string): string => (phone.endsWith('@lid') ? '号码待解析' : `+${phone}`)

/** 时长 → 「3 天 4 小时」「25 分钟」 */
export function fmtDuration(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000))
  if (m < 60) return `${m} 分钟`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} 小时${m % 60 ? ` ${m % 60} 分钟` : ''}`
  return `${Math.floor(h / 24)} 天${h % 24 ? ` ${h % 24} 小时` : ''}`
}

/** 执行一个流程操作；出错时显示原因。返回 run 函数、是否进行中、错误文字。 */
export function useFlowAction(onDone?: (c: CreatorView | null) => void): {
  run: (a: FlowAction, confirmText?: string) => void
  busy: boolean
  error: string | null
} {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = (a: FlowAction, confirmText?: string): void => {
    if (confirmText && !window.confirm(confirmText)) return
    setBusy(true)
    setError(null)
    window.api.flow
      .action(a)
      .then((c) => onDone?.(c))
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(false))
  }
  return { run, busy, error }
}

/** 填一段文字再执行（打回原因、不符合要求的说明、骗子原因等） */
export function promptText(message: string, required = true): string | null {
  const v = window.prompt(message)
  if (v === null) return null
  if (required && !v.trim()) {
    window.alert('需要填写内容')
    return null
  }
  return v.trim()
}
