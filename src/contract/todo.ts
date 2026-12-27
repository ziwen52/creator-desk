/** 待办页：一人一行的列表（合并需要你处理、AI 草稿、等你审核、新回复、提醒）和通知。单件事的操作走 flow.action / ai.*。 */
import { z } from 'zod'
import type { TodoView } from '../core/ai/model'
import { positiveId } from './common'
import { call, returns } from './define'

export const todoContract = {
  todo: {
    list: call(z.tuple([]), returns<TodoView>()),
    /** 不用回复：丢弃没发的草稿，清掉这一次；对方再发消息照常出现 */
    noReply: call(z.tuple([positiveId]), returns<void>())
  }
}
