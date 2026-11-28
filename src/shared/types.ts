import type { Language, ResolvedLanguage } from './i18n'

/** 主题：跟随系统 / 浅色 / 深色 */
export type ThemeSetting = 'system' | 'light' | 'dark'

/** 功能引导的两个页面：1 欢迎 / 2 关联 DeepSeek */
export type GuideStep = 1 | 2

/** 一个可用的 Terminal 窗口 */
export interface TerminalWindowInfo {
  id: string
  name: string
}

/** 枚举 Terminal 窗口的结果 */
export interface TerminalWindowListResult {
  windows: TerminalWindowInfo[]
  error?: 'permission' | 'not-running' | 'failed'
}

/** 状态栏弹出菜单需要的数据 */
export interface TrayState {
  loggedIn: boolean
  accountName: string | null
  version: string
  messages: Record<string, string>
}

export type TrayAction = 'open-main' | 'logout' | 'settings' | 'quit' | 'connect'

/** 快捷窗口的两种形态（设计稿：快捷窗口-无内容 / 快捷窗口-有内容） */
export type QuickMode = 'empty' | 'content'

/** 历史对话列表里的一条 */
export interface HistoryEntry {
  id: string
  title: string
}

/** 独立列表窗口当前显示的列表 */
export type QuickListKind = 'history' | 'terminal'

/**
 * 列表尾巴要对准的按钮位置，单位是快捷窗口内的 CSS 像素。
 * 列表是独立窗口，主进程据此把它贴到按钮上方。
 */
export interface QuickListAnchor {
  /** 按钮中心相对快捷窗口左边 */
  centerX: number
  /** 按钮顶边相对快捷窗口顶边 */
  top: number
}

export interface HistoryPanelOptions {
  anchor: QuickListAnchor
  /** 用快捷键打开时，列表第一项默认高亮 */
  selectFirst?: boolean
}

export interface TerminalPanelOptions {
  anchor: QuickListAnchor
  windows: TerminalWindowInfo[]
  error?: string | null
  /** 快捷窗口里已经有卡片的终端 id，列表用减号表示 */
  attachedIds: string[]
  /** 终端窗口还在枚举中：列表先打开显示加载状态 */
  loading?: boolean
}

/** 主进程推给独立列表窗口的事件 */
export type QuickListEvent =
  | {
      type: 'init'
      kind: QuickListKind
      /** 历史列表：数据回来前先显示 loading */
      loading?: boolean
      /** 历史列表：第一条默认高亮 */
      selectFirst?: boolean
      /** 退出登录后让列表丢掉上一次缓存的条目 */
      resetHistory?: boolean
      /** 终端列表：打开时已经拿到的窗口和错误 */
      terminal?: {
        windows: TerminalWindowInfo[]
        error?: string | null
        attachedIds: string[]
        loading?: boolean
      }
    }
  | { type: 'history-list'; items: HistoryEntry[]; append: boolean; hasMore: boolean }
  /** 终端列表轮询更新：窗口存在性、新增、减少和名称变化 */
  | {
      type: 'terminal-update'
      windows: TerminalWindowInfo[]
      error?: string | null
      attachedIds: string[]
    }
  /** 快捷窗口把键盘事件转给列表窗口 */
  | { type: 'list-key'; key: 'ArrowUp' | 'ArrowDown' | 'Enter' }
  /** 尾巴对准的 x 坐标（列表窗口内） */
  | { type: 'tail'; x: number }

/** 智能搜索的一条网页结果 */
export interface SearchSource {
  url: string
  title: string
  snippet: string
  /** 对应回答里的 [citation:N] */
  citeIndex: number
  /** Unix 秒 */
  publishedAt: number
  siteIcon: string
  siteName: string
}

/** 搜索结果摘要：数量 + 前 4 个网站图标，页面 DOM 一出现就能拿到 */
export interface SearchSummary {
  count: number
  icons: string[]
}

/** 一条 AI 回答附带的搜索结果 */
export interface SearchInfo {
  count: number
  sources: SearchSource[]
}

/** 深度思考里夹着的一次搜索：数量 + 图标，详情按需拉取 */
export interface ThinkingSearch {
  count: number
  icons: string[]
  /** 历史对话里直接带完整结果；实时阶段只有图标，打开结果栏时再拉 */
  info?: SearchInfo
}

/** 深度思考里的正文片段 */
export interface ThinkingTextSegment {
  kind: 'think'
  text: string
  /** 实时阶段页面已经渲染好的 HTML；历史对话只有 Markdown */
  html?: string
}

/** 深度思考里夹着的一次搜索 */
export interface ThinkingSearchSegment extends ThinkingSearch {
  kind: 'search'
  /** 这条回答里的第几次搜索（从 0 开始），用于按需拉取 */
  searchIndex: number
}

/** 深度思考里的「浏览 N 个页面」 */
export interface ThinkingOpenPage {
  title: string
  url: string
}

export interface ThinkingOpenSegment {
  kind: 'open'
  pages: ThinkingOpenPage[]
}

export type ThinkingSegment = ThinkingTextSegment | ThinkingSearchSegment | ThinkingOpenSegment

/** 一条 AI 回答的深度思考内容（按网页里的片段顺序） */
export interface ThinkingInfo {
  status: 'thinking' | 'done' | 'stopped'
  /** 思考结束后的用时；思考中不显示 */
  elapsedSecs?: number
  segments: ThinkingSegment[]
  /** 底部「N 个网页」的聚合搜索结果 */
  aggregateSearch?: ThinkingSearch
}


/** 上传附件在快捷窗口里的安全元数据；本地路径只留在主进程 */
export type AttachmentStatus = 'ready' | 'uploading' | 'parsing' | 'error'

export interface AttachmentStatusInfo {
  id: string
  status: Exclude<AttachmentStatus, 'parsing'>
  error?: string
  /** 只有上传失败可以点卡片重新上传；解析/提取失败不可重试 */
  retryable?: boolean
}

export interface AttachmentInfo {
  id: string
  name: string
  size: number
  ext: string
  kind: 'image' | 'pdf' | 'text' | 'file'
  /** 与 DeepSeek 网页端预览能力一致；false 时卡片不可点击 */
  previewable: boolean
  status?: AttachmentStatus
  error?: string
  /** 上传失败时为 true，卡片可以点击重新上传 */
  retryable?: boolean
  /** 本地图片的 data URL，或历史文件的可访问缩略图地址 */
  thumbnailUrl?: string
  /** 历史附件在文件服务上的签名路径；只给主进程预览使用 */
  signedPath?: string
  /** 终端捕获占位卡片：发送时才真正生成 md 并上传 */
  terminal?: boolean
  /** 历史附件里按文件名识别出的终端 md，仅用于显示终端卡片样式 */
  terminalStyle?: boolean
  /** 对应的 Terminal 窗口 id；发送时按这个窗口抓取内容 */
  terminalId?: string
}

/** 提交时的一个终端目标：窗口 id + 快捷窗口里的本地卡片 id */
export interface QuickTerminalTarget {
  windowId: string
  cardId: string
  /** 发送那一刻卡片上的终端窗口名称 */
  name: string
}

export interface RejectedAttachment {
  name: string
  reason: string
}

export interface AttachmentPickResult {
  attachments: AttachmentInfo[]
  rejected: RejectedAttachment[]
  /** 页面未就绪、无法读取 accept 等整体性错误 */
  error?: string
}

export type AttachmentPreviewKind = 'image' | 'pdf' | 'text' | 'error'

export interface AttachmentPreview {
  kind: AttachmentPreviewKind
  name: string
  /** image / pdf 的临时本地预览地址 */
  url?: string
  /** text/code 的内容 */
  text?: string
  message?: string
}
/** 历史对话里的消息。AI 消息额外带渲染好的 HTML（快速窗口负责清洗） */
export interface HistoryMessage {
  role: 'user' | 'ai'
  text: string
  html?: string
  /** 接口返回的原始 Markdown（历史对话走接口时使用） */
  markdown?: string
  /** 页面虚拟列表的消息 key，用于继续加载更早的消息 */
  key?: string
  /** 智能搜索的网页结果（没有深度思考、只有搜索时使用） */
  search?: SearchInfo
  /** 深度思考的内容 */
  thinking?: ThinkingInfo
  /** 用户消息附带的附件；AI 消息为 undefined */
  attachments?: AttachmentInfo[]
}

/** 主进程推给快捷窗口的事件，走同一条通道 */
export type QuickEvent =
  /** 消息已发出，界面可以进入「等待回答」 */
  | { type: 'answer-start' }
  /** 回答增量更新：text 用于纯文本兜底/复制，html 是页面里渲染好的 Markdown */
  | { type: 'answer-update'; text: string; html?: string }
  /** 深度思考增量：按网页里的片段顺序带上思考正文和夹杂的搜索 */
  | { type: 'answer-thinking'; thinking: ThinkingInfo; answerIndex?: number }
  /** 搜索结果摘要（先到）：顶部气泡只需要数量和图标 */
  | {
      type: 'answer-search-summary'
      summary: SearchSummary
      /** 这条回答在网页里的序号，打开结果栏时按需拉完整列表 */
      answerIndex?: number
    }
  /** 回答结束后从接口补一次完整搜索结果，保证上下气泡不会漏显示 */
  | {
      type: 'answer-search-info'
      info: SearchInfo
      answerIndex?: number
    }
  /** 回答结束 */
  | { type: 'answer-done' }
  /**
   * 停止操作的结果。
   * stopped=false 表示 DeepSeek 那边没停成功（页面还在生成），界面要恢复成停止态。
   * canContinue 表示 DeepSeek 页面是否给出了「继续生成」按钮。
   */
  | { type: 'answer-stopped'; stopped: boolean; canContinue: boolean }
  /** 主进程改了窗口形态，界面要跟着切（避免两边状态不一致） */
  | { type: 'mode-changed'; mode: QuickMode }
  /** 空态 → 有内容态的窗口展开动画结束，界面可以把内容淡入 */
  | { type: 'transition-done' }
  /** 对话被清空（顶栏「新对话」） */
  | { type: 'conversation-cleared' }
  /** 出错，界面应把消息撤掉并提示 */
  | { type: 'error'; message: string }
  /** 历史弹框的展开/收起（列表由独立窗口显示） */
  | { type: 'history-panel'; open: boolean }
  /** 历史列表（第一次打开 append=false，滚动加载 append=true） */
  | { type: 'history-list'; items: HistoryEntry[]; append: boolean; hasMore: boolean }
  /** 正在从 DeepSeek 页面加载选中的历史对话 */
  | { type: 'history-start' }
  /** 历史对话加载完成：只包含最后一段完整问答 */
  | { type: 'history-loaded'; messages: HistoryMessage[]; hasOlder: boolean; source?: 'api' | 'dom' }
  /** 按需加载的更早历史消息（prepend 到列表顶部） */
  | { type: 'history-prepended'; messages: HistoryMessage[]; hasOlder: boolean }
  /** 本地快捷键：打开/关闭历史对话（Ctrl/⌘+H） */
  | { type: 'history-shortcut' }
  /** 终端窗口列表弹框的展开/收起（列表由独立窗口显示） */
  | { type: 'terminal-panel'; open: boolean }
  /** 独立列表里点了某个终端窗口的加号/减号 */
  | { type: 'terminal-toggle'; id: string }
  /** 终端 md 已生成：把本地终端卡片升级成可点击的真实附件 */
  | {
      type: 'terminal-attachment-ready'
      cardId: string
      terminalId: string
      attachment: AttachmentInfo
    }

export interface QuickSubmitPayload {
  text: string
  /** 主进程 pickAttachments 返回的本地附件 id；提交时由主进程解析 */
  attachmentIds?: string[]
  /** 发送时按这些 Terminal 窗口分别抓取内容并生成 md 附件 */
  terminalTargets?: QuickTerminalTarget[]
  /** 「深度思考」开关 */
  deepThink: boolean
  /** 「智能搜索」开关 */
  smartSearch: boolean
  /**
   * 面板当时是空态（没有对话内容）。
   * 空态发出第一条消息必须**新开一个 DeepSeek 对话**，
   * 不能接着主窗口里正在看的那个会话往下写。
   */
  startNewChat: boolean
}

export interface QuickEditStartResult {
  ok: boolean
  error?: string
}

export interface QuickEditSubmitPayload {
  text: string
  /** 新加的本地附件 id；原消息附件已经在网页编辑框里 */
  attachmentIds: string[]
  deepThink: boolean
  smartSearch: boolean
}

export interface HotkeyUpdateResult {
  ok: boolean
  /** 给用户看的一句话（已按当前语言翻译好） */
  message: string
  /** 生效后的展示文本，例如 "⌥ Space" */
  display: string
}

/** 设置窗口一次拿齐所有需要的东西 */
export interface SettingsSnapshot {
  messages: Record<string, string>
  language: ResolvedLanguage
  languageSetting: Language
  /** 主题设置：system / light / dark */
  theme: ThemeSetting
  /** Electron accelerator，例如 'Alt+Space' */
  hotkey: string
  hotkeyDisplay: string
  /** 快捷窗口激活时，新对话的本地快捷键 */
  newChatShortcut: string
  newChatShortcutDisplay: string
  /** 快捷窗口激活时，打开历史对话的本地快捷键 */
  historyShortcut: string
  historyShortcutDisplay: string
  /** 0 表示「从不」重置 */
  resetAfterMinutes: number
  version: string
}

/** 主进程通过 preload 暴露给渲染层的接口 —— 保持最小，按需增加 */
export interface DsApi {
  // ── 通用 ──────────────────────────────────────────────────

  /** 读取应用版本号 */
  getVersion: () => Promise<string>

  /** 拉取当前语言的文案表 */
  getMessages: () => Promise<Record<string, string>>

  /** 用系统浏览器打开链接（只允许 http/https） */
  openExternal: (url: string) => void

  // ── 设置 ──────────────────────────────────────────────────

  getSettings: () => Promise<SettingsSnapshot>
  setHotkey: (accelerator: string) => Promise<HotkeyUpdateResult>
  /** 修改快捷窗口内的本地快捷键（newChat / history） */
  setQuickShortcut: (
    name: 'newChat' | 'history',
    accelerator: string,
  ) => Promise<HotkeyUpdateResult>
  setResetAfter: (minutes: number) => Promise<void>
  setLanguage: (language: Language) => Promise<void>
  setTheme: (theme: ThemeSetting) => Promise<void>

  // ── 快捷窗口 ──────────────────────────────────────────────

  hideQuickWindow: () => void

  /** 移除最后一张附件卡片后：先把窗口变透明，等渲染层缩回基础高度 */
  collapseQuickWindow: () => void

  /** 渲染层已完成基础高度布局，可以恢复窗口显示 */
  finishQuickCollapse: () => void

  /** 主进程已把窗口变透明，可以安全地移除卡片并重新布局 */
  onQuickCollapseStart: (callback: () => void) => void

  /**
   * 空态下输入折行时请求改高。
   * 主进程会保持底边不动、只把顶边上移，并夹在 100–200 之间。
   */
  resizeQuickWindow: (height: number) => void

  /** 提交一条消息，主进程会驱动主窗口里的 DeepSeek 网页完成这次对话 */
  submitQuickMessage: (payload: QuickSubmitPayload) => void

  /** 重新生成最新一条回答 */
  regenerateLatestAnswer: () => void

  /** 打开网页里最后一条用户消息的编辑框 */
  startEdit: () => Promise<QuickEditStartResult>

  /** 取消编辑，恢复原消息 */
  cancelEdit: () => Promise<void>

  /** 提交修改后的消息 */
  submitEdit: (payload: QuickEditSubmitPayload) => void

  /** 编辑模式下的附件状态（顺序和快捷窗口里的附件一致） */
  getEditAttachmentStatuses: (ids: string[]) => Promise<AttachmentStatusInfo[]>

  /** 移除编辑框里的附件；同时更新本地待发送记录 */
  removeEditAttachment: (id: string, index: number) => Promise<void>

  /** 停止生成：点掉 DeepSeek 页面上的停止按钮 */
  stopQuickGeneration: () => void

  /** 继续生成：点掉 DeepSeek 页面上的「继续生成」按钮 */
  continueQuickGeneration: () => void

  /** 打开 / 收起历史对话列表（独立窗口显示，快捷窗口尺寸不变） */
  toggleQuickHistory: (open: boolean, options?: HistoryPanelOptions) => void

  /** 枚举当前可用的 Terminal 窗口 */
  listTerminalWindows: () => Promise<TerminalWindowListResult>

  /** 打开 / 收起终端窗口列表（独立窗口显示，快捷窗口尺寸不变） */
  toggleQuickTerminalPanel: (open: boolean, options?: TerminalPanelOptions) => void

  /** 快捷窗口尺寸变化时同步列表尾巴要对准的按钮位置 */
  updateQuickListAnchor: (anchor: QuickListAnchor) => void

  // ── 独立列表窗口 ──────────────────────────────────────────

  /** 列表内容高度变化，主进程据此把列表窗口贴到按钮上方 */
  reportQuickListHeight: (panelHeight: number) => void

  /** 列表里选了某条历史对话 */
  selectQuickListHistory: (id: string) => void

  /** 历史列表滚到底部，让主进程再去页面里滚一屏 */
  loadMoreQuickListHistory: () => void

  /** 列表里点了某个终端窗口的加号/减号 */
  toggleQuickListTerminal: (id: string) => void

  /** 列表打开期间的轮询结果：更新窗口名称/新增/减少 */
  updateQuickTerminalList: (options: {
    windows: TerminalWindowInfo[]
    error?: string | null
    attachedIds: string[]
  }) => void

  /** 添加终端卡片时立即创建一个本地空 md 快照，并异步抓取内容覆盖 */
  createTerminalSnapshot: (terminalId: string, displayName: string) => Promise<void>

  /** 删除终端卡片对应的本地 md 快照 */
  removeTerminalSnapshot: (terminalId: string) => void

  /** 快捷窗口把 ↑ ↓ / 回车转给列表窗口 */
  sendQuickListKey: (key: 'ArrowUp' | 'ArrowDown' | 'Enter') => void

  /** 订阅主进程推给独立列表窗口的事件 */
  onQuickListEvent: (callback: (event: QuickListEvent) => void) => void

  /** 滚到历史消息顶部时，请求更早的一批消息 */
  loadOlderQuickHistory: () => void

  /** 切换窗口形态：空态 ↔ 有内容 */
  setQuickMode: (mode: QuickMode) => void

  /** 搜索结果栏展开/收起：主进程会相应加宽/收窄窗口 */
  setSearchPanel: (open: boolean) => void

  /** 打开系统文件选择器，返回校验后的附件元数据 */
  pickAttachments: () => Promise<AttachmentPickResult>

  /** 把从系统剪贴板粘贴进来的文件路径导入为待发送附件 */
  importAttachment: (path: string) => Promise<AttachmentPickResult>

  /** 取 Finder 文件对象对应的真实路径（Electron webUtils） */
  getPathForFile: (file: unknown) => string

  /** 把快捷窗口最终接受的附件立即交给网页上传 */
  prepareAttachments: (ids: string[]) => void

  /** 已发送附件预览栏展开/收起：复用右侧栏的宽度 */
  setAttachmentPanel: (open: boolean) => void

  /** 按附件 id 获取预览内容；图片/PDF 返回临时地址，文本返回内容 */
  requestAttachmentPreview: (id: string) => Promise<AttachmentPreview | null>

  /** 查询待发送附件的上传/解析状态 */
  getAttachmentStatuses: (ids: string[]) => Promise<AttachmentStatusInfo[]>

  /** 移除一个待发送附件（同时从网页输入区移除） */
  removeAttachment: (id: string) => Promise<void>

  /** 上传失败后重新上传；解析/提取失败不会显示这个入口 */
  retryAttachment: (id: string) => Promise<void>

  /**
   * 按需拉取某条回答的完整搜索结果。
   * searchIndex 指定第几次搜索；不传则聚合去重（底部「N 个网页」）。
   * 失败返回 null。
   */
  requestSearchDetails: (
    answerIndex: number,
    searchIndex?: number,
  ) => Promise<SearchInfo | null>

  /** 顶栏「新对话」：清空当前对话 */
  quickNewChat: () => void

  /** 顶栏「扩大」：切到主窗口，关闭快捷窗口 */
  quickExpand: () => void

  // ── 功能引导 ──────────────────────────────────────────────

  /** 引导页 1 → 引导页 2 */
  guideNext: () => void
  /** 引导页 2 → DeepSeek 登录页（显示主窗口） */
  guideStart: () => void
  /** 主进程切换引导页时通知渲染层 */
  onGuideStep: (callback: (step: GuideStep) => void) => void

  // ── 状态栏菜单 ────────────────────────────────────────────

  getTrayState: () => Promise<TrayState>
  trayAction: (action: TrayAction) => void
  hideTrayMenu: () => void
  onTrayShown: (callback: () => void) => void

  // ── 窗口拖动（透明窗口下原生拖拽区不可靠，改为手动移动）──

  /** 按下鼠标，记录起点（屏幕坐标） */
  beginWindowDrag: (screenX: number, screenY: number) => void
  /** 拖动中，更新到当前鼠标位置（屏幕坐标） */
  moveWindowDrag: (screenX: number, screenY: number) => void
  /** 松开鼠标，落位并记住位置 */
  endWindowDrag: () => void

  /** 面板被呼出时触发，界面据此重新量高度、拉文案、把焦点收回输入框 */
  onQuickShown: (callback: () => void) => void

  /** 窗口真正拿到系统焦点后触发；渲染层据此再把光标放回输入框 */
  onQuickFocused: (callback: () => void) => void

  /** 订阅主进程推来的对话事件 */
  onQuickEvent: (callback: (event: QuickEvent) => void) => void
}
