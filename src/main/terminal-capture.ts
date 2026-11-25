import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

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

export const TERMINAL_CAPTURE_CHARS = 20_000

export type TerminalCaptureError =
  | 'unsupported'
  | 'not-running'
  | 'no-window'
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

/**
 * 抓取 Terminal.app 当前前台窗口、当前标签页的可见内容。
 * 只取最后 maxChars 个字符（按 Unicode 码点计数，避免截断 emoji）。
 */
export async function captureTerminalText(
  maxChars = TERMINAL_CAPTURE_CHARS,
): Promise<TerminalCaptureResult> {
  if (process.platform !== 'darwin') return { ok: false, error: 'unsupported' }
  if (!(await isTerminalRunning())) return { ok: false, error: 'not-running' }

  const script = `
tell application "Terminal"
  if (count of windows) is 0 then return "__DS_NO_WINDOW__"
  return contents of selected tab of front window as text
end tell
`

  let stdout = ''
  try {
    // 首次调用会弹 macOS 的自动化授权框，给用户足够时间确认
    const result = await execFileAsync(OSASCRIPT, ['-e', script], {
      timeout: 30_000,
      maxBuffer: MAX_BUFFER,
      encoding: 'utf8',
    })
    stdout = result.stdout || ''
  } catch (error) {
    const detail = String(
      (error as { stderr?: string; message?: string }).stderr ||
        (error as { message?: string }).message ||
        error,
    )
    if (/not authorized|not permitted|-1743|errAEEventNotPermitted/i.test(detail)) {
      return { ok: false, error: 'permission' }
    }
    console.log('[终端捕获] AppleScript 失败:', detail.slice(0, 300))
    return { ok: false, error: 'failed' }
  }

  if (stdout.includes('__DS_NO_WINDOW__')) return { ok: false, error: 'no-window' }

  const cleaned = stripTerminalControl(stdout).replace(/[ \t]+$/gm, '').trimEnd()
  if (!cleaned) return { ok: false, error: 'empty' }

  const chars = Array.from(cleaned)
  const truncated = chars.length > maxChars
  const content = (truncated ? chars.slice(-maxChars) : chars).join('')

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
  options: { truncated: boolean; capturedAt?: Date },
): string {
  const date = options.capturedAt ?? new Date()
  const fence = fenceFor(content)
  const note = options.truncated
    ? `已截取最后 ${TERMINAL_CAPTURE_CHARS} 个字符`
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
