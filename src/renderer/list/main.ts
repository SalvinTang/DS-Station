/**
 * 独立列表窗口：历史对话 / 终端窗口列表。
 *
 * 快捷窗口只负责发指令，列表的 DOM、滚动加载、键盘高亮都在这里。
 * 窗口本身不抢焦点，键盘事件由快捷窗口通过主进程转发过来；
 * 这里也监听自己的 keydown，作为窗口意外获得焦点时的兜底。
 */

import type {
  HistoryEntry,
  QuickListEvent,
  QuickListKind,
  TerminalWindowInfo,
} from '../../shared/types'

const MAX_HISTORY_ITEMS = 50

const TERMINAL_APP_ICON = `<svg viewBox="0 0 28 28" fill="none" aria-hidden="true"><rect x="1" y="1" width="26" height="26" rx="6" fill="#2C2C2E"></rect><path d="M7.6 9.6l3.8 3.4-3.8 3.4M13.4 17h6.8" stroke="#F9FAFB" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"></path></svg>`
const TERMINAL_PLUS_ICON = `<svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="6" fill="currentColor"></circle><path d="M6 3v6M3 6h6" stroke="var(--history-bg)" stroke-width="1.3" stroke-linecap="round"></path></svg>`
const TERMINAL_MINUS_ICON = `<svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="6" fill="currentColor"></circle><path d="M3 6h6" stroke="var(--history-bg)" stroke-width="1.3" stroke-linecap="round"></path></svg>`

/** 文案还没拉回来时的兜底 */
const FALLBACK: Record<string, string> = {
  'quick.noHistory': '无历史对话',
  'quick.terminalPanelTitle': '终端',
  'quick.terminalNoWindows': '未发现终端窗口',
  'quick.terminalAdd': '添加终端',
  'quick.terminalRemove': '移除终端',
  'quick.terminalCardName': '终端内容',
}

const panel = document.getElementById('panel') as HTMLElement
const historyView = document.getElementById('historyView') as HTMLElement
const historyList = document.getElementById('historyList') as HTMLElement
const historyEmpty = document.getElementById('historyEmpty') as HTMLElement
const terminalView = document.getElementById('terminalView') as HTMLElement
const terminalHeadIcon = document.getElementById('terminalHeadIcon') as HTMLElement
const terminalPanelTitle = document.getElementById('terminalPanelTitle') as HTMLElement
const terminalList = document.getElementById('terminalList') as HTMLElement
const terminalEmpty = document.getElementById('terminalEmpty') as HTMLElement

let messages: Record<string, string> = {}
let kind: QuickListKind | null = null
let lastReportedHeight = -1

let historySeen = new Set<string>()
let historySelected = -1
let historySelectFirst = false
let historyHasMore = false
let historyLoadPending = false

let terminalWindows: TerminalWindowInfo[] = []
let terminalError: string | null = null
let terminalAttached = new Set<string>()
let terminalSelected = -1

function t(key: string): string {
  return messages[key] || FALLBACK[key] || key
}

async function loadMessages(): Promise<void> {
  try {
    messages = (await window.ds?.getMessages()) ?? {}
  } catch {
    messages = {}
  }
  applyLabels()
}

function applyLabels(): void {
  historyEmpty.textContent = t('quick.noHistory')
  terminalPanelTitle.textContent = t('quick.terminalPanelTitle')
  if (kind === 'terminal') {
    renderTerminalEmpty()
  }
}

// ── 高度上报 ──────────────────────────────────────────────────

function reportHeight(): void {
  if (!kind) return
  // 同步量、同步发：窗口还隐藏时 rAF 可能被节流，会让列表出现慢半拍
  const height = Math.ceil(panel.getBoundingClientRect().height)
  if (height <= 0 || height === lastReportedHeight) return
  lastReportedHeight = height
  window.ds?.reportQuickListHeight(height)
}

if (typeof ResizeObserver !== 'undefined') {
  const observer = new ResizeObserver(() => reportHeight())
  observer.observe(panel)
  observer.observe(historyView)
  observer.observe(terminalView)
}

// ── 历史列表 ──────────────────────────────────────────────────

function historyItemElements(): HTMLButtonElement[] {
  return Array.from(historyList.querySelectorAll('.history-item')) as HTMLButtonElement[]
}

function setHistorySelection(index: number, scroll = true): void {
  const items = historyItemElements()
  if (!items.length) {
    historySelected = -1
    return
  }
  const next = Math.max(0, Math.min(items.length - 1, index))
  historySelected = next
  items.forEach((item, itemIndex) => item.classList.toggle('selected', itemIndex === next))
  if (scroll) items[next]?.scrollIntoView({ block: 'nearest' })
}

function clearHistorySelection(): void {
  historySelected = -1
  for (const item of historyItemElements()) item.classList.remove('selected')
}

function renderHistoryItems(items: HistoryEntry[], append: boolean): void {
  const remaining = append
    ? Math.max(0, MAX_HISTORY_ITEMS - historyList.children.length)
    : MAX_HISTORY_ITEMS
  items = items.slice(0, remaining)
  if (!items.length && append) {
    historyHasMore = false
    historyLoadPending = false
    return
  }

  if (!append) {
    /*
     * 再次打开历史列表时，DOM 里还保留着上次的条目。
     * 新数据如果和缓存完全一致，就不要重建 DOM —— 重建会让列表闪一下。
     */
    const current = Array.from(historyList.children) as HTMLElement[]
    const same =
      current.length === items.length &&
      items.every((item, index) => {
        const button = current[index]
        return button?.dataset.id === item.id && button.textContent === item.title
      })

    if (same) {
      historySeen = new Set(items.map((item) => item.id))
      panel.classList.remove('loading')
      panel.classList.toggle('empty', items.length === 0)
      historyLoadPending = false
      if (historySelectFirst && items.length > 0) {
        historySelectFirst = false
        setHistorySelection(0)
      } else if (historySelected >= 0) {
        setHistorySelection(historySelected, false)
      }
      reportHeight()
      return
    }

    historyList.replaceChildren()
    historyList.scrollTop = 0
    historySeen.clear()
    clearHistorySelection()
  }

  for (const item of items) {
    if (historySeen.has(item.id)) continue
    historySeen.add(item.id)

    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'history-item'
    button.dataset.id = item.id
    button.textContent = item.title
    button.title = item.title
    button.addEventListener('click', () => {
      window.ds?.selectQuickListHistory(item.id)
    })
    historyList.appendChild(button)
  }

  panel.classList.remove('loading')
  panel.classList.toggle('empty', historyList.children.length === 0)
  historyLoadPending = false

  if (historySelectFirst && historyList.children.length > 0) {
    historySelectFirst = false
    setHistorySelection(0)
  } else if (historySelected >= 0) {
    setHistorySelection(historySelected, false)
  }

  historyHasMore = false
  reportHeight()
}

historyList.addEventListener('scroll', () => {
  if (
    kind !== 'history' ||
    !historyHasMore ||
    historyLoadPending ||
    historyList.children.length >= MAX_HISTORY_ITEMS
  ) {
    return
  }
  const remaining = historyList.scrollHeight - historyList.scrollTop - historyList.clientHeight
  if (remaining > 80) return
  historyLoadPending = true
  window.ds?.loadMoreQuickListHistory()
})

// ── 终端列表 ──────────────────────────────────────────────────

function terminalItemElements(): HTMLButtonElement[] {
  return Array.from(terminalList.querySelectorAll('.terminal-item')) as HTMLButtonElement[]
}

function setTerminalSelection(index: number, scroll = true): void {
  const items = terminalItemElements()
  if (!items.length) {
    terminalSelected = -1
    return
  }
  const next = Math.max(0, Math.min(items.length - 1, index))
  terminalSelected = next
  items.forEach((item, itemIndex) => item.classList.toggle('selected', itemIndex === next))
  if (scroll) items[next]?.scrollIntoView({ block: 'nearest' })
}

function renderTerminalEmpty(): void {
  terminalEmpty.textContent = terminalError || t('quick.terminalNoWindows')
  terminalEmpty.hidden = terminalWindows.length > 0
}

function renderTerminal(): void {
  terminalHeadIcon.innerHTML = TERMINAL_APP_ICON
  terminalPanelTitle.textContent = t('quick.terminalPanelTitle')
  terminalList.replaceChildren()
  terminalSelected = -1

  terminalWindows.forEach((windowInfo, index) => {
    const added = terminalAttached.has(windowInfo.id)
    const item = document.createElement('button')
    item.type = 'button'
    item.className = 'terminal-item'
    item.title = windowInfo.name

    const name = document.createElement('span')
    name.className = 'terminal-item-name'
    name.textContent = windowInfo.name || t('quick.terminalCardName')
    item.appendChild(name)

    const action = document.createElement('span')
    action.className = 'terminal-item-action'
    action.innerHTML = added ? TERMINAL_MINUS_ICON : TERMINAL_PLUS_ICON
    action.title = added ? t('quick.terminalRemove') : t('quick.terminalAdd')
    item.appendChild(action)

    item.addEventListener('click', () => {
      setTerminalSelection(index, false)
      window.ds?.toggleQuickListTerminal(windowInfo.id)
    })
    terminalList.appendChild(item)
  })

  renderTerminalEmpty()
  reportHeight()
}

// ── 键盘 ──────────────────────────────────────────────────────

function handleKey(key: 'ArrowUp' | 'ArrowDown' | 'Enter'): boolean {
  if (kind === 'history') {
    const items = historyItemElements()
    if (!items.length) return false
    if (key === 'Enter') {
      const index = historySelected >= 0 ? historySelected : 0
      items[index]?.click()
      return true
    }
    if (historySelected < 0) setHistorySelection(0)
    else setHistorySelection(historySelected + (key === 'ArrowDown' ? 1 : -1))
    return true
  }

  if (kind === 'terminal') {
    const items = terminalItemElements()
    if (!items.length) return false
    if (key === 'Enter') {
      if (terminalSelected < 0) return false
      items[terminalSelected]?.click()
      return true
    }
    if (terminalSelected < 0) setTerminalSelection(0)
    else setTerminalSelection(terminalSelected + (key === 'ArrowDown' ? 1 : -1))
    return true
  }

  return false
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter') {
    if (handleKey(event.key)) event.preventDefault()
  }
})

// ── 主进程事件 ────────────────────────────────────────────────

function handleEvent(event: QuickListEvent): void {
  switch (event.type) {
    case 'init': {
      kind = event.kind
      panel.dataset.kind = event.kind
      panel.classList.remove('empty', 'loading')
      lastReportedHeight = -1

      historySelectFirst = event.selectFirst === true
      historyHasMore = false
      historyLoadPending = false

      if (event.kind === 'history') {
        historyView.hidden = false
        terminalView.hidden = true

        /*
         * 列表窗口是常驻的：上次的历史条目还在 DOM 里时直接复用，
         * 打开瞬间就有内容，后台刷新回来再按需替换。
         */
        if (historyList.children.length > 0 && event.resetHistory !== true) {
          if (historySelectFirst) {
            historySelectFirst = false
            setHistorySelection(0)
          } else if (historySelected >= 0) {
            setHistorySelection(historySelected, false)
          }
        } else {
          historyList.replaceChildren()
          historySeen.clear()
          clearHistorySelection()
          if (event.loading !== false) panel.classList.add('loading')
        }
      } else {
        historyView.hidden = true
        terminalView.hidden = false
        terminalWindows = event.terminal?.windows ?? []
        terminalError = event.terminal?.error ?? null
        terminalAttached = new Set(event.terminal?.attachedIds ?? [])
        renderTerminal()
      }
      reportHeight()
      break
    }

    case 'history-list': {
      if (kind !== 'history') break
      renderHistoryItems(event.items, event.append)
      historyHasMore = event.hasMore
      if (!event.hasMore) historyLoadPending = false
      break
    }

    case 'list-key': {
      handleKey(event.key)
      break
    }

    case 'tail': {
      panel.style.setProperty('--tail-x', `${event.x}px`)
      break
    }
  }
}

window.ds?.onQuickListEvent(handleEvent)

void loadMessages()
