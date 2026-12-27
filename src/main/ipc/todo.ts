/** 待办页的数据和「不用回复」。 */
import { contract } from '../../contract'
import { noReply, todoView } from '../../core/ai'
import type { FlowContext } from '../../core/flow'
import { handle } from './handle'

export function registerTodoIpc(ctx: FlowContext): void {
  handle(contract.todo.list, () => todoView(ctx))
  handle(contract.todo.noReply, (creatorId) => noReply(ctx, creatorId))
}
