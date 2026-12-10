/** 本地时间的「天」。core 里不取当前时间，只换算传进来的时间戳。 */

/** 本地时间当天 0 点 */
export function startOfLocalDay(ms: number): number {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** 本地时间第二天 0 点 */
export function nextLocalDay(ms: number): number {
  const d = new Date(startOfLocalDay(ms))
  d.setDate(d.getDate() + 1)
  return d.getTime()
}

/** 本地日期 YYYY-MM-DD */
export function localDate(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
