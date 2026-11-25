import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { TERMINAL_CAPTURE_MAX_CHARS } from '../shared/constants'
import type { TerminalWindowInfo, TerminalWindowListResult } from '../shared/types'

/**
 * 读取 macOS Terminal.app 当前前台窗口的内容。
 *
 * 技术验证阶段只做 Terminal.app：
 * - 用户点击按钮后才调用，不后台轮询；
 * - 多个窗口时取 front window 的当前标签页；
 * - 只保留最后 maxChars 个字符。
 *
 * 走 AppleScript（osascript），首次使用会触发 macOS 的
 * “自动化 / Apple Events”授权。打包时需要在 Info.plist 里提供
 * NSAppleEventsUsageDescription（见 package.json 的 mac.extendInfo）。
 */

const execFileAsync = promisify(execFile)
const OSASCRIPT = '/usr/bin/osascript'
const PS = '/bin/ps'
const MAX_BUFFER = 2 * 1024 * 1024

export type TerminalCaptureError =
  | 'unsupported'
  | 'not-running'
  | 'no-window'
  | 'window-closed'
  | 'permission'
  | 'empty'
  | 'failed'

export interface TerminalCaptureResult {
  ok: boolean
  content?: string
  charCount?: number
  truncated?: boolean
  error?: TerminalCaptureError
}

/** Terminal 的 contents 里偶尔会带颜色/光标控制序列，落盘前清掉 */
function stripTerminalControl(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    // CSI：ESC [ ... 字母
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    // OSC：ESC ] ... BEL / ESC \
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '')
    // 其它单字符 ESC 序列
    .replace(/\x1b[@-Z\\-_]/g, '')
    // 除换行、制表符外的控制字符
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
}

async function isTerminalRunning(): Promise<boolean> {
  try {
    /*
     * 不用 pgrep：部分 macOS 环境里它看不到 GUI 启动的 Terminal，
     * 会把正在运行的终端误判成未运行。ps 的 command 列是稳定的。
     */
    const result = await execFileAsync(PS, ['-axo', 'command='], {
      timeout: 2000,
      maxBuffer: MAX_BUFFER,
      encoding: 'utf8',
    })
    const marker = '/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal'
    return String(result.stdout || '')
      .split('\n')
      .some((line) => line.trim().startsWith(marker))
  } catch {
    return false
  }
}

/** 执行一段 AppleScript，并把常见错误归类 */
async function runTerminalScript(
  script: string,
): Promise<{ ok: true; stdout: string } | { ok: false; error: TerminalCaptureError }> {
  try {
    // 首次调用会弹 macOS 的自动化授权框，给用户足够时间确认
    const result = await execFileAsync(OSASCRIPT, ['-e', script], {
      timeout: 30_000,
      maxBuffer: MAX_BUFFER,
      encoding: 'utf8',
    })
    return { ok: true, stdout: result.stdout || '' }
  } catch (error) {
    const detail = String(
      (error as { stderr?: string; message?: string }).stderr ||
        (error as { message?: string }).message ||
        error,
    )
    if (/not authorized|not permitted|-1743|errAEEventNotPermitted/i.test(detail)) {
      return { ok: false, error: 'permission' }
    }
    if (/window id|-1728|Can.t get window/i.test(detail)) {
      return { ok: false, error: 'window-closed' }
    }
    console.log('[终端捕获] AppleScript 失败:', detail.slice(0, 300))
    return { ok: false, error: 'failed' }
  }
}

/** 枚举当前真实存在的 Terminal 窗口（跳过失效的 window id） */
export async function listTerminalWindows(): Promise<TerminalWindowListResult> {
  if (process.platform !== 'darwin') {
    return { windows: [], error: 'not-running' }
  }
  if (!(await isTerminalRunning())) {
    return { windows: [], error: 'not-running' }
  }

  const script = `
tell application "Terminal"
  set output to ""
  repeat with wi from 1 to (count of windows)
    try
      set w to window wi
      set wid to (id of w) as text
      set wname to (name of w) as text
      set output to output & wid & (ASCII character 9) & wname & linefeed
    end try
  end repeat
  return output
end tell
`

  const result = await runTerminalScript(script)
  if (!result.ok) {
    return {
      windows: [],
      error: result.error === 'permission' ? 'permission' : 'failed',
    }
  }

  const windows: TerminalWindowInfo[] = []
  for (const line of result.stdout.split('\n')) {
    const separator = line.indexOf('\t')
    if (separator <= 0) continue
    const id = line.slice(0, separator).trim()
    const name = line.slice(separator + 1).trim()
    if (!/^\d+$/.test(id)) continue
    windows.push({ id, name: name || `Terminal ${windows.length + 1}` })
  }
  return { windows }
}

/**
 * 抓取指定 Terminal 窗口当前标签页的滚动内容。
 * 不传 windowId 时抓前台窗口；只取最后 maxChars 个字符。
 *
 * Terminal 的 `history` 是整个滚动缓冲区（`contents` 只有当前可见屏幕）。
 * 完整 history 可能非常大，所以先让 AppleScript 只返回末尾一小段
 * （maxChars 的 4 倍 + 余量），保证 osascript 的 stdout 远低于 2MB；
 * 返回前再按 Unicode 字符精确截到最后 maxChars 个。
 */
export async function captureTerminalText(
  windowId?: string,
  maxChars = TERMINAL_CAPTURE_MAX_CHARS,
): Promise<TerminalCaptureResult> {
  if (process.platform !== 'darwin') return { ok: false, error: 'unsupported' }
  if (!(await isTerminalRunning())) return { ok: false, error: 'not-running' }

  const target = windowId && /^\d+$/.test(windowId) ? `window id ${windowId}` : 'front window'
  /*
   * AppleScript 按字符截取；留 4 倍余量：
   * - emoji 等 UTF-16 代理对会让「原始字符数」大于最终 Unicode 字符数；
   * - 终端里的 ANSI 控制序列清理后也会变短。
   * 20k 时最多返回约 80k 字符，UTF-8 下也远低于 2MB。
   */
  const scriptLimit = maxChars * 4 + 4096
  const script = `
tell application "Terminal"
  if (count of windows) is 0 then return "__DS_NO_WINDOW__"
  set t to selected tab of ${target}
  set h to history of t
  if h is missing value then set h to ""
  if h is "" then set h to contents of t as text
  set total to length of h
  if total > ${scriptLimit} then
    set snippet to text (total - ${scriptLimit} + 1) thru -1 of h
  else
    set snippet to h
  end if
  return (total as text) & linefeed & snippet
end tell
`

  const result = await runTerminalScript(script)
  if (!result.ok) return { ok: false, error: result.error }
  const stdout = result.stdout

  // 只认脚本本身返回的哨兵，不能被终端历史里恰好出现的同名字符串误伤
  if (stdout.trim() === '__DS_NO_WINDOW__') return { ok: false, error: 'no-window' }

  /*
   * 第一行是 history 的原始长度，后面才是截取后的正文。
   * 这样即使正文被裁剪，也能准确判断是否提示「已截取」。
   */
  let originalChars: number | null = null
  let raw = stdout
  const firstLineEnd = stdout.indexOf('\n')
  if (firstLineEnd > 0) {
    const head = stdout.slice(0, firstLineEnd).trim()
    if (/^\d+$/.test(head)) {
      originalChars = Number(head)
      raw = stdout.slice(firstLineEnd + 1)
    }
  }

  const cleaned = stripTerminalControl(raw).replace(/[ \t]+$/gm, '').trimEnd()
  if (!cleaned) return { ok: false, error: 'empty' }

  const chars = Array.from(cleaned)
  // AppleScript 侧裁过，或清理后仍超过 maxChars，都算截取
  const scriptClipped = originalChars !== null && originalChars > scriptLimit
  const truncated = scriptClipped || chars.length > maxChars
  const content = chars.length > maxChars ? chars.slice(-maxChars).join('') : cleaned

  return {
    ok: true,
    content,
    charCount: Array.from(content).length,
    truncated,
  }
}

/** 生成不会和内容里的反引号冲突的围栏 */
function fenceFor(content: string): string {
  const runs = content.match(/`+/g) ?? []
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 0)
  return '`'.repeat(Math.max(3, longest + 1))
}

function displayTime(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** 临时 md 文件名：terminal-20261119-014530.md */
export function terminalCaptureFileName(date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `terminal-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}.md`
}

export function buildTerminalMarkdown(
  content: string,
  options: { truncated: boolean; capturedAt?: Date; maxChars?: number },
): string {
  const date = options.capturedAt ?? new Date()
  const fence = fenceFor(content)
  const note = options.truncated
    ? `已截取最后 ${options.maxChars ?? TERMINAL_CAPTURE_MAX_CHARS} 个字符`
    : '完整内容'

  return [
    '# Terminal 内容',
    '',
    '- 来源：Terminal.app',
    `- 获取时间：${displayTime(date)}`,
    `- 内容：${note}`,
    '',
    `${fence}text`,
    content,
    fence,
    '',
  ].join('\n')
}
