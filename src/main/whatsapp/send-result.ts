/** 页面桥交回的发送结果怎么判断（纯函数，不 import electron，便于测试）。 */
/**
 * 页面桥交回的发送结果 → 发出了 / 确定没发出（SEND_FAILED）/ 不确定（POSSIBLY_SENT，发件箱先核对聊天记录）。
 * wa-js 不检查发送结果：图片上传失败时照样返回消息 ID，以前因此把没发出的图片记成了已发。
 */
export function judgeSend(r: { id: string; ack: number; result?: string | null; mediaStage?: string | null }): 'ok' | { code: 'SEND_FAILED' | 'POSSIBLY_SENT'; message: string } {
  if (r.result && /ERROR|FAIL/i.test(r.result)) return { code: 'SEND_FAILED', message: `WhatsApp 返回发送失败（${r.result}）` }
  if (r.mediaStage && /ERROR|FAIL|REUPLOAD|EXPIRED/i.test(r.mediaStage)) return { code: 'SEND_FAILED', message: `图片上传失败（${r.mediaStage}）` }
  if (r.ack < 0) return { code: 'SEND_FAILED', message: 'WhatsApp 标记为发送失败' }
  if (!r.id || r.ack < 1) return { code: 'POSSIBLY_SENT', message: '没有收到「已发出」确认' }
  return 'ok'
}
