import { BrowserWindow, dialog, nativeImage } from 'electron'
import { execFile } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { createReadStream, promises as fs, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { promisify } from 'node:util'
import type {
  AttachmentInfo,
  AttachmentPickResult,
  AttachmentPreview,
  HistoryMessage,
} from '../shared/types'
import {
  acceptExtensions,
  classifyAttachment,
  extensionOf,
  terminalDisplayNameFromFileName,
} from '../shared/attachments'
import {
  TERMINAL_ATTACHMENT_MARKER,
  TERMINAL_GENERATED_MAX_FILES,
} from '../shared/constants'
import { getDeepseekSession } from './session'

export const MAX_ATTACHMENTS = 20
export const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024
const MAX_TEXT_PREVIEW_BYTES = 2 * 1024 * 1024

export interface PendingAttachment extends AttachmentInfo {
  path: string
  mime: string
  prepared: boolean
  prepareError?: string
  removed?: boolean
  sent?: boolean
}

interface AttachmentSource {
  id: string
  name: string
  kind: AttachmentInfo['kind']
  path?: string
  url?: string
}

const pending = new Map<string, PendingAttachment>()
const historySources = new Map<string, AttachmentSource>()
/** 应用自己生成、可以安全删除的临时附件（用户选择的文件绝不能删） */
const generatedIds = new Set<string>()

/** 已成功注入网页输入区的附件，按注入顺序排列（失败的文件没有卡片） */
const injectedOrder: string[] = []
/** 已发送的附件顺序，用于给主进程里的预览记录做上限 */
const sentOrder: string[] = []
const MAX_SENT_PENDING = 300

const execFileAsync = promisify(execFile)
const SIPS = '/usr/bin/sips'
const TEMP_DIR = join(tmpdir(), 'ds-station-attachments')
/** 终端生成的 md 单独放一个目录，便于数量限制和退出清空 */
const GENERATED_TEXT_DIR = join(TEMP_DIR, 'generated-text')
/** 旧版本直接放在 TEMP_DIR 里的终端文件名 */
const LEGACY_TERMINAL_MD = /^(?:DSS_APP_TERMINAL__)?terminal-.*\.md$/i
/** 当前终端卡片对应的本地 md 快照：terminalWindowId → path */
const terminalSnapshotPaths = new Map<string, string>()
const MAX_THUMB_BYTES = 48 * 1024
const MAX_THUMB_HARD_BYTES = 96 * 1024
const FALLBACK_DECODE_MAX_BYTES = 8 * 1024 * 1024
const PREVIEW_MAX_EDGE = 1600
let tempDirReady: Promise<void> | null = null
let previewTempPath: string | null = null

async function ensureTempDir(): Promise<void> {
  if (!tempDirReady) {
    tempDirReady = fs.mkdir(TEMP_DIR, { recursive: true, mode: 0o700 }).then(
      () => undefined,
      (error) => {
        tempDirReady = null
        throw error
      },
    )
  }
  await tempDirReady
}

async function removeFile(path: string | null | undefined): Promise<void> {
  if (!path) return
  await fs.unlink(path).catch(() => undefined)
}

interface ImageInfo {
  width: number
  height: number
  hasAlpha: boolean
}

/** 只读图片元数据，不把原图解码进主进程 */
async function readImageInfo(path: string): Promise<ImageInfo | null> {
  try {
    const { stdout } = await execFileAsync(
      SIPS,
      ['-g', 'pixelWidth', '-g', 'pixelHeight', '-g', 'hasAlpha', path],
      { timeout: 15_000, maxBuffer: 1024 * 1024 },
    )
    const width = Number(/pixelWidth:\s*(\d+)/.exec(stdout)?.[1] ?? 0)
    const height = Number(/pixelHeight:\s*(\d+)/.exec(stdout)?.[1] ?? 0)
    if (!width || !height) return null
    return { width, height, hasAlpha: /hasAlpha:\s*yes/i.test(stdout) }
  } catch {
    return null
  }
}

async function runSips(args: string[]): Promise<void> {
  await execFileAsync(SIPS, args, { timeout: 30_000, maxBuffer: 1024 * 1024 })
}

/**
 * 生成附件卡片缩略图。
 *
 * 优先让系统缩略图工具在子进程里缩放到目标尺寸，主进程只读取最终的小图；
 * 这样一张几十 MP 的照片不会先把整张位图解码进 Electron 主进程。
 * 只有 sips 不认识、且文件本身很小的图片，才退回 nativeImage 兜底。
 */
async function makeThumbnail(
  path: string,
  kind: AttachmentInfo['kind'],
  size: number,
): Promise<string | undefined> {
  if (kind !== 'image') return undefined

  const info = await readImageInfo(path)
  if (info) {
    const logicalWidth = Math.min(
      168,
      Math.max(56, Math.round((56 * info.width) / info.height)),
    )
    const width = logicalWidth * 2
    const ext = info.hasAlpha ? 'png' : 'jpg'
    const out = join(TEMP_DIR, `thumb-${randomUUID()}.${ext}`)
    try {
      await ensureTempDir()
      const encode = async (quality?: number): Promise<Buffer> => {
        const args = info.hasAlpha
          ? ['-s', 'format', 'png']
          : ['-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality ?? 75)]
        args.push('-z', '112', String(width), path, '--out', out)
        await runSips(args)
        return fs.readFile(out)
      }

      let buffer = await encode()
      if (!info.hasAlpha && buffer.byteLength > MAX_THUMB_BYTES) {
        buffer = await encode(50)
      }
      if (buffer.byteLength > MAX_THUMB_HARD_BYTES) return undefined
      return `data:image/${info.hasAlpha ? 'png' : 'jpeg'};base64,${buffer.toString('base64')}`
    } catch {
      return undefined
    } finally {
      await removeFile(out)
    }
  }

  // sips 失败时只对小图兜底；大图宁可显示占位图，也不在主进程全量解码。
  if (size > FALLBACK_DECODE_MAX_BYTES) return undefined
  try {
    const source = nativeImage.createFromPath(path)
    const dims = source.getSize()
    if (source.isEmpty() || !dims.width || !dims.height) return undefined
    const width = Math.min(168, Math.max(56, Math.round((56 * dims.width) / dims.height)))
    return source.resize({ width: width * 2, height: 112, quality: 'good' }).toDataURL()
  } catch {
    return undefined
  }
}

/** 预览图：长边限制在 1600px，返回临时文件路径；不返回原图 */
async function makePreviewImage(path: string): Promise<string | null> {
  const info = await readImageInfo(path)
  if (!info) return null

  const ext = info.hasAlpha ? 'png' : 'jpg'
  const out = join(TEMP_DIR, `preview-${randomUUID()}.${ext}`)
  try {
    await ensureTempDir()
    const args = info.hasAlpha
      ? ['-s', 'format', 'png']
      : ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80']
    // 小图不要被 sips 放大；只有长边超过预览上限时才缩到 1600px。
    if (Math.max(info.width, info.height) > PREVIEW_MAX_EDGE) {
      args.push('-Z', String(PREVIEW_MAX_EDGE))
    }
    args.push(path, '--out', out)
    await runSips(args)
    return out
  } catch {
    await removeFile(out)
    return null
  }
}

function fullSignedUrl(path: string, ty: 'p' | 'r' | 't' = 'r'): string {
  if (/^https?:\/\//i.test(path)) return path
  const normalized = path.startsWith('/') ? path : `/${path}`
  const base = normalized.startsWith('/api/')
    ? `https://files.deepseeksvc.com${normalized}`
    : `https://files.deepseeksvc.com/api${normalized}`
  return `${base}${base.includes('?') ? '&' : '?'}ty=${ty}`
}

function mimeForExt(ext: string): string {
  switch (ext) {
    case 'pdf': return 'application/pdf'
    case 'png': return 'image/png'
    case 'jpg':
    case 'jpeg': return 'image/jpeg'
    case 'gif': return 'image/gif'
    case 'webp': return 'image/webp'
    case 'svg': return 'image/svg+xml'
    case 'bmp': return 'image/bmp'
    case 'avif': return 'image/avif'
    case 'tif':
    case 'tiff': return 'image/tiff'
    case 'json': return 'application/json'
    case 'html':
    case 'htm': return 'text/html'
    case 'css': return 'text/css'
    case 'js':
    case 'mjs':
    case 'cjs': return 'text/javascript'
    case 'ts':
    case 'tsx': return 'text/typescript'
    case 'md':
    case 'markdown': return 'text/markdown'
    case 'csv': return 'text/csv'
    case 'xml': return 'application/xml'
    case 'yaml':
    case 'yml': return 'text/yaml'
    default: return 'text/plain'
  }
}

function isAllowed(name: string, accept: Set<string>): boolean {
  const ext = extensionOf(name)
  const key = ext || basename(name).replace(/^\./, '').toLowerCase()
  return accept.has(key)
}

async function validatePaths(
  filePaths: string[],
  accept: string,
  labels: { title: string; filter: string; button: string },
): Promise<AttachmentPickResult> {
  const extensions = acceptExtensions(accept)
  if (!extensions.length) {
    return { attachments: [], rejected: [], error: labels.filter }
  }

  const allowed = new Set(extensions)
  const attachments: AttachmentInfo[] = []
  const rejected: AttachmentPickResult['rejected'] = []

  for (const path of filePaths) {
    if (attachments.length >= MAX_ATTACHMENTS) {
      rejected.push({ name: basename(path), reason: 'limit' })
      continue
    }
    const name = basename(path)
    if (!isAllowed(name, allowed)) {
      rejected.push({ name, reason: 'format' })
      continue
    }

    let size = 0
    try {
      size = (await fs.stat(path)).size
    } catch {
      rejected.push({ name, reason: 'unreadable' })
      continue
    }
    if (size > MAX_ATTACHMENT_BYTES) {
      rejected.push({ name, reason: 'size' })
      continue
    }

    const ext = extensionOf(name)
    const kind = classifyAttachment(name)
    const id = `att-${randomUUID()}`
    const attachment: PendingAttachment = {
      id,
      name,
      size,
      ext,
      kind,
      previewable: kind !== 'file',
      status: 'uploading',
      thumbnailUrl: await makeThumbnail(path, kind, size),
      path,
      mime: mimeForExt(ext),
      prepared: false,
    }
    pending.set(id, attachment)
    const { path: _path, mime: _mime, ...safe } = attachment
    attachments.push(safe)
  }

  return { attachments, rejected }
}

async function ensureGeneratedTextDir(): Promise<void> {
  await ensureTempDir()
  await fs.mkdir(GENERATED_TEXT_DIR, { recursive: true, mode: 0o700 })
}

function removeIdFromOrder(id: string): void {
  const injectedIndex = injectedOrder.indexOf(id)
  if (injectedIndex >= 0) injectedOrder.splice(injectedIndex, 1)
  const sentIndex = sentOrder.indexOf(id)
  if (sentIndex >= 0) sentOrder.splice(sentIndex, 1)
}

/** 文件被数量限制淘汰后，同时丢掉对应的 pending 记录，避免留下无效卡片 */
function forgetPendingByPath(path: string): void {
  for (const [id, attachment] of pending) {
    if (attachment.path !== path) continue
    pending.delete(id)
    generatedIds.delete(id)
    removeIdFromOrder(id)
  }
  for (const [terminalId, snapshotPath] of terminalSnapshotPaths) {
    if (snapshotPath === path) terminalSnapshotPaths.delete(terminalId)
  }
}

/**
 * 只保留最近 maxKeep 个生成的 md。
 * 在新建文件前调用，确保新文件写入后总数不超过上限。
 */
async function pruneGeneratedTextFiles(maxKeep: number): Promise<void> {
  await ensureGeneratedTextDir()

  const paths = new Set<string>()

  try {
    for (const name of await fs.readdir(GENERATED_TEXT_DIR)) {
      if (name.toLowerCase().endsWith('.md')) paths.add(join(GENERATED_TEXT_DIR, name))
    }
  } catch {
    // 目录不存在
  }

  // 兼容旧版本直接在 TEMP_DIR 里生成的 md，把它们也计入总数
  try {
    for (const name of await fs.readdir(TEMP_DIR)) {
      if (LEGACY_TERMINAL_MD.test(name)) paths.add(join(TEMP_DIR, name))
    }
  } catch {
    // 目录不存在
  }

  const files: Array<{ path: string; mtimeMs: number }> = []
  for (const path of paths) {
    try {
      const stat = await fs.stat(path)
      if (stat.isFile()) files.push({ path, mtimeMs: stat.mtimeMs })
    } catch {
      // 已被别的流程删除
    }
  }

  files.sort((a, b) => a.mtimeMs - b.mtimeMs)
  const excess = files.length - Math.max(0, maxKeep)
  for (let i = 0; i < excess; i += 1) {
    const file = files[i]
    if (!file) break
    await removeFile(file.path)
    forgetPendingByPath(file.path)
  }
}

/** 文件名里最多保留 24 个字符的终端名称 */
const TERMINAL_FILE_NAME_CHARS = 24

function safeTerminalDisplayName(name: string): string {
  const cleaned = Array.from(
    name
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[. ]+$/g, ''),
  )
  return (
    cleaned
      .slice(0, TERMINAL_FILE_NAME_CHARS)
      .join('')
      .replace(/[. ]+$/g, '') || 'Terminal'
  )
}

function terminalFileName(displayName: string, date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  const safeName = safeTerminalDisplayName(displayName)
  const stamp =
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  return `${TERMINAL_ATTACHMENT_MARKER}${safeName}__${stamp}-${randomBytes(2).toString('hex')}.md`
}

/**
 * 添加终端卡片时先创建一个空 md 文件。
 * 之后抓到内容会覆盖它；抓取失败时这个空文件仍然可以随消息发送。
 */
export async function createTerminalSnapshot(
  terminalId: string,
  displayName: string,
): Promise<string> {
  await ensureGeneratedTextDir()
  await pruneGeneratedTextFiles(TERMINAL_GENERATED_MAX_FILES - 1)

  const path = join(GENERATED_TEXT_DIR, terminalFileName(displayName))
  await fs.writeFile(path, '', { encoding: 'utf8', mode: 0o600 })
  terminalSnapshotPaths.set(terminalId, path)
  return path
}

/**
 * 发送时名称可能已经变化：把已有快照改成最终名称对应的文件名。
 * 如果名称没变则保持原文件，避免重试时反复改名。
 */
export async function renameTerminalSnapshot(
  terminalId: string,
  displayName: string,
): Promise<string> {
  const current = terminalSnapshotPaths.get(terminalId)
  if (!current) return createTerminalSnapshot(terminalId, displayName)

  const safeName = safeTerminalDisplayName(displayName)
  const parsed = terminalDisplayNameFromFileName(basename(current))
  if (parsed === safeName) return current

  const next = join(GENERATED_TEXT_DIR, terminalFileName(displayName))
  try {
    await fs.rename(current, next)
  } catch {
    const replacement = await createTerminalSnapshot(terminalId, displayName)
    return replacement
  }

  terminalSnapshotPaths.set(terminalId, next)
  const existing = pendingAttachmentByPath(current)
  if (existing) {
    existing.path = next
    existing.name = basename(next)
  }
  return next
}

export function getTerminalSnapshotPath(terminalId: string): string | null {
  return terminalSnapshotPaths.get(terminalId) ?? null
}

/** 写入快照；如果卡片已被替换/移除，丢弃这次写入 */
export async function writeTerminalSnapshot(
  terminalId: string,
  path: string,
  content: string,
): Promise<boolean> {
  if (terminalSnapshotPaths.get(terminalId) !== path) return false
  await fs.writeFile(path, content, { encoding: 'utf8', mode: 0o600 })
  return true
}

/** 卡片被移除：删除当前快照和可能已生成的 pending 附件 */
export async function removeTerminalSnapshot(terminalId: string): Promise<void> {
  const path = terminalSnapshotPaths.get(terminalId)
  if (!path) return
  terminalSnapshotPaths.delete(terminalId)
  forgetPendingByPath(path)
  await removeFile(path)
}

function pendingAttachmentByPath(path: string): PendingAttachment | undefined {
  for (const attachment of pending.values()) {
    if (attachment.path === path) return attachment
  }
  return undefined
}

/** 把当前快照文件注册成可上传的终端附件；重试时复用同一个 pending 记录 */
export async function createAttachmentFromTerminalSnapshot(
  terminalId: string,
  displayName: string,
  accept: string,
  labels: { title: string; filter: string; button: string },
): Promise<AttachmentPickResult> {
  let path = terminalSnapshotPaths.get(terminalId)
  if (!path) path = await createTerminalSnapshot(terminalId, displayName)

  try {
    await fs.stat(path)
  } catch {
    // 可能被 50 个上限清理掉了：重新建一个空文件
    path = await createTerminalSnapshot(terminalId, displayName)
    terminalSnapshotPaths.set(terminalId, path)
  }

  const existing = pendingAttachmentByPath(path)
  if (existing) {
    try {
      existing.size = (await fs.stat(path)).size
    } catch {
      // 忽略
    }
    // 上一次发送失败后重试：重置状态，让它重新走一遍附件注入
    existing.status = 'uploading'
    existing.error = undefined
    existing.retryable = undefined
    existing.prepareError = undefined
    existing.prepared = false
    const { path: _path, mime: _mime, ...safe } = existing
    return { attachments: [safe], rejected: [] }
  }

  const result = await validatePaths([path], accept, labels)
  if (result.attachments.length) generatedIds.add(result.attachments[0].id)
  return result
}

/**
 * 应用自己生成一个临时文本附件（终端捕获用）。
 *
 * 仍然走 validatePaths，确保网页的 input.accept 真的接受这个扩展名；
 * 生成的文件会记进 generatedIds，移除/清空附件时自动删除。
 */
export async function createGeneratedTextAttachment(
  name: string,
  content: string,
  accept: string,
  labels: { title: string; filter: string; button: string },
): Promise<AttachmentPickResult> {
  await ensureGeneratedTextDir()
  // 先给新文件腾位置，保证写入后目录里的 md 不超过上限
  await pruneGeneratedTextFiles(TERMINAL_GENERATED_MAX_FILES - 1)

  const base = basename(name)
  const stem = base.replace(/\.[^.]+$/, '') || 'terminal'
  const ext = extensionOf(base) || 'md'
  const unique = `${stem}-${randomBytes(3).toString('hex')}.${ext}`
  const path = join(GENERATED_TEXT_DIR, unique)

  await fs.writeFile(path, content, { encoding: 'utf8', mode: 0o600 })

  const result = await validatePaths([path], accept, labels)
  if (!result.attachments.length) {
    await removeFile(path)
    return result
  }

  generatedIds.add(result.attachments[0].id)
  return result
}

export async function pickAttachments(
  parent: BrowserWindow,
  accept: string,
  labels: { title: string; filter: string; button: string },
): Promise<AttachmentPickResult> {
  const extensions = acceptExtensions(accept)
  if (!extensions.length) {
    return { attachments: [], rejected: [], error: labels.filter }
  }

  const result = await dialog.showOpenDialog(parent, {
    title: labels.title,
    buttonLabel: labels.button,
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: labels.filter, extensions }],
  })
  if (result.canceled) return { attachments: [], rejected: [] }
  return validatePaths(result.filePaths, accept, labels)
}

/** 开发自检用：绕过原生文件框直接校验路径；正式运行不会调用 */
export function pickAttachmentsForTest(
  filePaths: string[],
  accept: string,
  labels: { title: string; filter: string; button: string },
): Promise<AttachmentPickResult> {
  return validatePaths(filePaths, accept, labels)
}

export function setAttachmentPrepared(id: string): void {
  const attachment = pending.get(id)
  if (!attachment) return
  attachment.prepared = true
  attachment.prepareError = undefined
  attachment.retryable = undefined
  if (!injectedOrder.includes(id)) injectedOrder.push(id)
}

export function setAttachmentPrepareError(id: string, error: string): void {
  const attachment = pending.get(id)
  if (!attachment) return
  attachment.status = 'error'
  attachment.error = error
  attachment.prepareError = error
  attachment.retryable = true
  const index = injectedOrder.indexOf(id)
  if (index >= 0) injectedOrder.splice(index, 1)
}

/** 用户点了失败卡片上的重新上传：先回到上传中，等网页状态轮询确认结果 */
export function setAttachmentRetrying(id: string): void {
  const attachment = pending.get(id)
  if (!attachment) return
  attachment.status = 'uploading'
  attachment.error = undefined
  attachment.retryable = undefined
  attachment.prepareError = undefined
}

export function removePendingAttachment(id: string): number {
  const index = getPendingAttachmentIndex(id)
  const attachment = pending.get(id)
  pending.delete(id)
  if (generatedIds.delete(id) && attachment) void removeFile(attachment.path)
  const injectedIndex = injectedOrder.indexOf(id)
  if (injectedIndex >= 0) injectedOrder.splice(injectedIndex, 1)
  const sentIndex = sentOrder.indexOf(id)
  if (sentIndex >= 0) sentOrder.splice(sentIndex, 1)
  return index
}

/**
 * 已发送的附件仍保留在 pending 里供预览，但不再参与下一批上传索引。
 * 缩略图只用于输入区和刚发送的消息 DOM，主进程不再保留一份重复的 data URL。
 */
export function markAttachmentsSent(ids: string[]): void {
  for (const id of ids) {
    const attachment = pending.get(id)
    if (!attachment) continue
    attachment.sent = true
    attachment.thumbnailUrl = undefined
    sentOrder.push(id)
  }
  while (sentOrder.length > MAX_SENT_PENDING) {
    const oldest = sentOrder.shift()
    if (!oldest) break
    const attachment = pending.get(oldest)
    if (attachment?.sent) {
      pending.delete(oldest)
      if (generatedIds.delete(oldest)) void removeFile(attachment.path)
    }
    const injectedIndex = injectedOrder.indexOf(oldest)
    if (injectedIndex >= 0) injectedOrder.splice(injectedIndex, 1)
  }
}

export function getPendingAttachmentIndex(id: string): number {
  return injectedOrder.filter((item) => {
    const attachment = pending.get(item)
    return !!attachment && !attachment.sent
  }).indexOf(id)
}

export function getPendingAttachments(ids: string[]): PendingAttachment[] {
  return ids.map((id) => pending.get(id)).filter((item): item is PendingAttachment => !!item)
}

export function clearPendingAttachments(): void {
  cleanupGeneratedAttachments()
  pending.clear()
  injectedOrder.length = 0
  sentOrder.length = 0
}

/**
 * 删除应用自己生成的临时文件；用户选择的文件不会动。
 * 用同步删除，保证应用退出时文件一定被清掉。
 */
export function cleanupGeneratedAttachments(): void {
  for (const id of generatedIds) {
    const attachment = pending.get(id)
    if (!attachment) continue
    try {
      rmSync(attachment.path, { force: true })
    } catch {
      // 已经不在了
    }
  }
  generatedIds.clear()
  terminalSnapshotPaths.clear()

  // 清空整个生成目录（包括不在 pending 里的残留文件）
  try {
    rmSync(GENERATED_TEXT_DIR, { recursive: true, force: true })
  } catch {
    // 目录还没创建过
  }

  // 兼容旧版本直接把 terminal-*.md 放在 TEMP_DIR 的布局
  try {
    for (const name of readdirSync(TEMP_DIR)) {
      if (!LEGACY_TERMINAL_MD.test(name)) continue
      try {
        rmSync(join(TEMP_DIR, name), { force: true })
      } catch {
        // 忽略单个文件失败
      }
    }
  } catch {
    // TEMP_DIR 不存在
  }
}

export function registerHistoryAttachments(messages: HistoryMessage[]): void {
  for (const message of messages) {
    for (const attachment of message.attachments ?? []) {
      if (!attachment.signedPath) continue
      historySources.set(attachment.id, {
        id: attachment.id,
        name: attachment.name,
        kind: attachment.kind,
        url: fullSignedUrl(attachment.signedPath, attachment.kind === 'image' ? 'p' : 'r'),
      })
    }
  }
}

export function clearHistoryAttachments(): void {
  historySources.clear()
}

export function getAttachmentSource(id: string): AttachmentSource | null {
  const local = pending.get(id)
  if (local) return { id, name: local.name, kind: local.kind, path: local.path }
  return historySources.get(id) ?? null
}

let previewServer: Server | null = null

export async function closeAttachmentPreview(): Promise<void> {
  const server = previewServer
  const temp = previewTempPath
  previewServer = null
  previewTempPath = null
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
  await removeFile(temp)
}

async function startPreviewServer(
  source: AttachmentSource,
  tempPath: string | null = null,
): Promise<string> {
  await closeAttachmentPreview()
  previewTempPath = tempPath
  const token = randomBytes(18).toString('hex')
  const contentType =
    source.kind === 'pdf'
      ? 'application/pdf'
      : mimeForExt(extensionOf(source.path ?? source.name))
  const server = createServer(async (req, res) => {
    if (!req.url || !req.url.startsWith(`/preview/${token}`)) {
      res.statusCode = 404
      res.end()
      return
    }
    res.setHeader('Content-Type', contentType)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Accept-Ranges', 'bytes')
    try {
      if (source.path) {
        const stat = await fs.stat(source.path)
        let start = 0
        let end = stat.size - 1
        let status = 200
        const range = req.headers.range
        const match = range ? /^bytes=(\d*)-(\d*)$/.exec(range) : null
        if (match) {
          start = match[1] ? Number(match[1]) : 0
          end = match[2] ? Number(match[2]) : stat.size - 1
          if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= stat.size) {
            res.statusCode = 416
            res.setHeader('Content-Range', `bytes */${stat.size}`)
            res.end()
            return
          }
          end = Math.min(end, stat.size - 1)
          status = 206
          res.statusCode = 206
          res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`)
        }
        res.statusCode = status
        res.setHeader('Content-Length', String(end - start + 1))
        createReadStream(source.path, { start, end }).on('error', () => res.destroy()).pipe(res)
        return
      }
      if (!source.url) {
        res.statusCode = 404
        res.end()
        return
      }
      const headers: Record<string, string> = {}
      if (req.headers.range) headers.Range = req.headers.range
      const response = await getDeepseekSession().fetch(source.url, {
        credentials: 'include',
        headers,
      })
      if (!response.ok || !response.body) {
        res.statusCode = response.status || 502
        res.end()
        return
      }
      res.statusCode = response.status === 206 ? 206 : 200
      const length = response.headers.get('content-length')
      const contentRange = response.headers.get('content-range')
      const acceptRanges = response.headers.get('accept-ranges')
      if (length) res.setHeader('Content-Length', length)
      if (contentRange) res.setHeader('Content-Range', contentRange)
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges)
      Readable.fromWeb(response.body as unknown as ReadableStream<Uint8Array>).pipe(res)
    } catch {
      if (!res.headersSent) res.statusCode = 502
      res.end()
    }
  })
  previewServer = server
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => resolve())
    })
  } catch (error) {
    previewServer = null
    await removeFile(previewTempPath)
    previewTempPath = null
    throw error
  }
  const address = server.address()
  if (!address || typeof address === 'string') {
    await closeAttachmentPreview()
    throw new Error('preview server unavailable')
  }
  return `http://127.0.0.1:${address.port}/preview/${token}`
}

export async function openAttachmentPreview(id: string): Promise<AttachmentPreview | null> {
  const source = getAttachmentSource(id)
  if (!source) return null

  if (source.kind === 'text') {
    try {
      let text = ''
      if (source.path) {
        const buffer = await fs.readFile(source.path)
        if (buffer.byteLength > MAX_TEXT_PREVIEW_BYTES) {
          return { kind: 'error', name: source.name, message: '文件内容过长，无法全部展示' }
        }
        text = buffer.toString('utf8')
      } else if (source.url) {
        const response = await getDeepseekSession().fetch(source.url, { credentials: 'include' })
        if (!response.ok) throw new Error(`http ${response.status}`)
        text = await response.text()
        if (text.length > MAX_TEXT_PREVIEW_BYTES) {
          return { kind: 'error', name: source.name, message: '文件内容过长，无法全部展示' }
        }
      }
      return { kind: 'text', name: source.name, text }
    } catch (error) {
      return {
        kind: 'error',
        name: source.name,
        message: error instanceof Error ? error.message : '打开文件失败',
      }
    }
  }

  if (source.kind === 'image' && source.path) {
    /*
     * 本地图片不再把原图交给预览栏：先生成一张长边 1600px 的临时预览图，
     * 快捷窗口的缩略图会先显示，这张图加载好后再替换。
     */
    const temp = await makePreviewImage(source.path)
    if (!temp) return null
    try {
      const url = await startPreviewServer({ ...source, path: temp }, temp)
      return { kind: 'image', name: source.name, url }
    } catch {
      await removeFile(temp)
      return null
    }
  }

  if (source.kind === 'image' || source.kind === 'pdf') {
    try {
      const url = await startPreviewServer(source)
      return { kind: source.kind, name: source.name, url }
    } catch (error) {
      return {
        kind: 'error',
        name: source.name,
        message: error instanceof Error ? error.message : '打开文件失败',
      }
    }
  }

  return {
    kind: 'error',
    name: source.name,
    message: '该文件不支持预览',
  }
}

/** 页面端引用文件时给 File 的 MIME；没有扩展名时退回二进制 */
export function mimeForAttachment(name: string): string {
  return mimeForExt(extensionOf(name)) || 'application/octet-stream'
}

export { fullSignedUrl }

export interface AttachmentBridgeFile {
  path: string
  name: string
  mime: string
}

/** 给网页注入文件用的临时本机 URL；页面 fetch 完成后立即关闭 */
export async function createAttachmentBridge(
  files: AttachmentBridgeFile[],
): Promise<{ urls: Array<{ name: string; type: string; url: string }>; close: () => Promise<void> }> {
  const token = randomBytes(18).toString('hex')
  const server = createServer((req, res) => {
    const match = /^\/attach\/([^/]+)\/(\d+)$/.exec(req.url || '')
    if (!match || match[1] !== token) {
      res.statusCode = 404
      res.end()
      return
    }
    const file = files[Number(match[2])]
    if (!file) {
      res.statusCode = 404
      res.end()
      return
    }
    res.setHeader('Content-Type', file.mime || 'application/octet-stream')
    res.setHeader('Access-Control-Allow-Origin', 'https://chat.deepseek.com')
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
    res.setHeader('Cache-Control', 'no-store')
    createReadStream(file.path).on('error', () => res.destroy()).pipe(res)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const address = server.address()
  if (!address || typeof address === 'string') {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    throw new Error('attachment bridge unavailable')
  }
  return {
    urls: files.map((file, index) => ({
      name: file.name,
      type: file.mime,
      url: `http://127.0.0.1:${address.port}/attach/${token}/${index}`,
    })),
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
      }),
  }
}
