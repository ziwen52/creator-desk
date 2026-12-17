/** AI 的建议：跟一次调用绑在一起，我确认前不写入资料。 */

export type SuggestionKind = 'intent' | 'tk' | 'amazon' | 'stage'

/**
 * pending 等我勾选 / queued 我点了发送、等文字发出后应用 / applied 已应用 / skipped 应用前重新检查不允许，跳过 /
 * discarded 我没勾选或丢弃了 / void 草稿作废（对方又来新消息、我手动回复等）/ shadow 影子档只记录
 */
export type SuggestionStatus = 'pending' | 'queued' | 'applied' | 'skipped' | 'discarded' | 'void' | 'shadow'

export interface Suggestion {
  /** 在这次调用里唯一，如 intent、tk、stage:已收货 */
  id: string
  kind: SuggestionKind
  /** 给我看的说明，如「阶段：已寄样 → 已收货」 */
  label: string
  /** 意向备注文字 / 账号 / 链接 / 建议的阶段 */
  value: string
  /** 暂不感兴趣：再联系日期 */
  recontactOn: string | null
  status: SuggestionStatus
  /** 应用的结果或跳过的原因 */
  note: string | null
}
