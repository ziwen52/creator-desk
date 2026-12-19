/** 助手栏配色跟随 WhatsApp 当前的深色 / 浅色主题；还不知道时跟随系统主题。 */
import { useEffect, useState } from 'react'

export type Theme = 'dark' | 'light'

const systemTheme = (): Theme => (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')

export function useWaTheme(): Theme {
  const [page, setPage] = useState<Theme | null>(null)
  const [system, setSystem] = useState<Theme>(systemTheme)
  useEffect(() => {
    void window.api.whatsapp.theme().then(setPage)
    const off = window.api.whatsapp.onTheme(setPage)
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onSystem = (): void => setSystem(systemTheme())
    mq.addEventListener('change', onSystem)
    return () => {
      off()
      mq.removeEventListener('change', onSystem)
    }
  }, [])
  return page ?? system
}
