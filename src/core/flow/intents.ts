/** 意向的可选值固定写在代码里；每个值的含义说明在设置里（flow.settings.intentDescriptions）。 */
export const INTENTS = ['有兴趣', '犹豫', '想要其他产品', '暂不感兴趣', '明确拒绝', '无法判断'] as const
export type Intent = (typeof INTENTS)[number]

export const isIntent = (v: string): v is Intent => (INTENTS as readonly string[]).includes(v)
