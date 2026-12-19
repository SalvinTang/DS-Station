/** DeepSeek 网页版 —— 整个应用唯一的「引擎」所在地 */
export const DEEPSEEK_HOST = 'chat.deepseek.com'
export const DEEPSEEK_ORIGIN = `https://${DEEPSEEK_HOST}`
export const DEEPSEEK_URL = `${DEEPSEEK_ORIGIN}/`

/** 持久化分区：主窗口与快捷窗口共享同一份登录态（产品说明书 §8） */
export const SESSION_PARTITION = 'persist:deepseek'

/**
 * 允许在应用内部打开的第三方域。
 * 第三方登录（DeepSeek 登录页提供 Apple 账号登录）和 Cloudflare 人机验证
 * 需要留在应用内，其他一律交给系统浏览器，避免把 DeepSeek 页面导航走。
 */
export const IN_APP_AUTH_HOSTS: readonly string[] = [
  'appleid.apple.com',
  'idmsa.apple.com',
  'challenges.cloudflare.com',
]

// ── 快捷窗口（数值全部取自设计稿）────────────────────────────────

/** 空态宽度。设计稿：快捷框 400×100 */
export const QUICK_WINDOW_WIDTH = 400

/** 空态初始高度 */
export const QUICK_WINDOW_MIN_HEIGHT = 100

/** 设计稿：「输入框和外框会向上变高，最高变为初始高度的 2 倍」 */
export const QUICK_WINDOW_MAX_HEIGHT = 200

/** 快捷窗口圆角 */
export const QUICK_WINDOW_CORNER_RADIUS = 17

// ── 快捷窗口「有内容」状态（设计稿：快捷窗口-有内容）─────────────

/** 有内容态：默认 420×500，可拖拽放大（设计稿是 716，按实际使用调小了） */
export const QUICK_WINDOW_CONTENT_WIDTH = 420
export const QUICK_WINDOW_CONTENT_DEFAULT_HEIGHT = 500

/** 最小尺寸：宽度固定为默认宽度；高度也收紧到同样的最小值，避免窗口过矮时思考区放不下 */
export const QUICK_WINDOW_CONTENT_MIN_WIDTH = QUICK_WINDOW_CONTENT_WIDTH
export const QUICK_WINDOW_CONTENT_MIN_HEIGHT = QUICK_WINDOW_CONTENT_MIN_WIDTH

/** 设计稿（ui尺寸.html）：顶部功能栏高 40，鼠标移入才出现，移出 1 秒后隐藏 */
export const QUICK_TOPBAR_HEIGHT = 40
export const QUICK_TOPBAR_HIDE_DELAY = 1000

/**
 * 默认呼出快捷键。
 * 设计稿写的就是 ⌥ Space。产品说明书里写的 ⌘ Space 在 macOS 上
 * 根本注册不上（被 Spotlight 独占），所以一切以设计稿为准。
 */
export const DEFAULT_QUICK_HOTKEY = 'Alt+Space'

// ── Terminal 内容获取 ──────────────────────────────────────────

/**
 * 每个 Terminal 标签页最多抓取的字符数（取最后 N 个字符）。
 * 调整这个值即可改变终端附件上限；AppleScript 侧会按它自动扩大/缩小截取范围。
 *
 * 注意：AppleScript 侧会返回约 4×N 个字符。UTF-8 最坏 4 字节/字符，
 * 为不超过 osascript 的 2MB stdout 上限，N 建议不要超过约 13 万。
 */
export const TERMINAL_CAPTURE_MAX_CHARS = 20_000

/** 应用生成的终端 md 临时文件最多同时存在多少个 */
export const TERMINAL_GENERATED_MAX_FILES = 50

/**
 * 终端附件文件名前缀。
 * 历史附件没有本地的 terminal 标记，只能靠文件名识别出这是终端 md。
 */
export const TERMINAL_ATTACHMENT_MARKER = 'DSS_APP_TERMINAL__'
