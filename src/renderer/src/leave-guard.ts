/** 离开当前页前问一下（设置页有没保存的修改时登记）；单独成文件，方便测试。 */
let leaveGuard: (() => boolean) | null = null

export function setLeaveGuard(guard: (() => boolean) | null): void {
  leaveGuard = guard
}

/** 返回 false = 不离开 */
export function confirmLeave(): boolean {
  return leaveGuard ? leaveGuard() : true
}
