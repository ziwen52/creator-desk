import { useEffect, useState } from 'react'
import type { ConnectionStatusView } from '../../preload/api'

/** 当前连接状态（启动时读取一次，之后跟随主进程推送）。 */
export function useConnectionStatus(): ConnectionStatusView | null {
  const [status, setStatus] = useState<ConnectionStatusView | null>(null)
  useEffect(() => {
    let alive = true
    void window.api.connection.status().then((s) => alive && setStatus(s))
    const off = window.api.connection.onStatus(setStatus)
    return () => {
      alive = false
      off()
    }
  }, [])
  return status
}
