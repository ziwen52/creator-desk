/**
 * 助手栏收起后的竖条（约 36px）：AI 图标、竖排「AI 助手」、待处理数字角标；当前对话有草稿时多一个「草稿」标记。
 * 有「需要你处理」时整条红底、白字，每隔几秒轻轻呼吸一次；只有草稿 / 新回复时主题色角标，不闪。点竖条展开。
 */
export function AiIcon(): React.JSX.Element {
  return (
    <svg className="ai-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path d="M12 2.5l1.9 4.6 4.6 1.9-4.6 1.9L12 15.5l-1.9-4.6L5.5 9l4.6-1.9z" fill="currentColor" />
      <path d="M18.5 14l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9zM6 15.5l.7 1.6 1.6.7-1.6.7L6 20.1l-.7-1.6-1.6-.7 1.6-.7z" fill="currentColor" opacity="0.75" />
    </svg>
  )
}

export function AssistantRail(props: { total: number; attention: number; hasDraft: boolean; onOpen: () => void }): React.JSX.Element {
  const urgent = props.attention > 0
  const label = `展开 AI 助手（${props.total} 位待处理${urgent ? `，${props.attention} 位需要你处理` : ''}${props.hasDraft ? '，当前对话有草稿' : ''}）`
  return (
    <button type="button" className={urgent ? 'assistant-rail urgent' : 'assistant-rail'} onClick={props.onOpen} aria-label={label} title={label}>
      <AiIcon />
      <span className="rail-text">AI 助手</span>
      {props.total > 0 && <span className="rail-badge">{props.total > 99 ? '99+' : props.total}</span>}
      {props.hasDraft && <span className="rail-draft">草稿</span>}
    </button>
  )
}
