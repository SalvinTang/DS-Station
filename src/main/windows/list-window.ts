import { BrowserWindow, screen, type Rectangle } from 'electron'
import { join } from 'node:path'
import type {
  QuickListAnchor,
  QuickListEvent,
  QuickListKind,
} from '../../shared/types'

/**
 * 历史 / 终端列表的独立小窗口。
 *
 * 快捷窗口永远保持 100–200px，不再因为列表展开而 resize：
 * - 列表窗口贴在快捷窗口对应按钮的正上方；
 * - 不抢键盘焦点（focusable: false），快捷窗口继续接收 ↑ ↓ / 回车；
 * - 高度固定：历史 166、终端 182，内容多少都不会让窗口在显示后改变高度；
 * - 作为快捷窗口的子窗口，稳定排在快捷面板之上；
 * - 列表打开/关闭、两个列表切换都不会动快捷窗口。
 */

/**
 * 列表宽度：历史 200，终端 220。
 * 左边缘使用同一个基准，终端只向右多出 20px。
 */
const PANEL_WIDTHS: Record<QuickListKind, number> = {
  history: 200,
  terminal: 220,
}
/** 左侧基准：两个列表左边缘对齐 */
const ANCHOR_HALF_WIDTH = PANEL_WIDTHS.history / 2
/** 气泡下方指向按钮的小尾巴高度 */
const LIST_TAIL_HEIGHT = 13
/** 气泡底边离按钮顶边的距离 */
const LIST_GAP = 12
/** 两个列表共用同一高度（含 1px 边框） */
const PANEL_HEIGHT = 166
/** 渲染层迟迟没有上报时就先显示，避免异常情况下列表永远不出来 */
const SHOW_FALLBACK_MS = 80

export class QuickListWindow {
  readonly window: BrowserWindow

  private ready = false
  private kind: QuickListKind | null = null
  private anchor: QuickListAnchor | null = null
  private panelWidth = PANEL_WIDTHS.history
  private panelHeight = PANEL_HEIGHT
  private visible = false
  private pendingShow = false
  private showTimer: NodeJS.Timeout | null = null
  private queue: QuickListEvent[] = []
  private lastTailX = -1

  constructor(
    parent: BrowserWindow,
    private readonly getQuickBounds: () => Rectangle | null,
  ) {
    this.window = new BrowserWindow({
      parent,
      width: PANEL_WIDTHS.history,
      height: PANEL_HEIGHT + LIST_TAIL_HEIGHT,
      show: false,
      frame: false,
      modal: false,
      transparent: true,
      backgroundColor: '#00000000',
      roundedCorners: false,
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      /*
       * 不拿键盘焦点：列表只是一个“挂在”快捷窗口上方的小面板，
       * 输入框、方向键、回车都应该继续留在快捷窗口里。
       * 鼠标点击仍然会送到这个窗口。
       */
      focusable: false,
      acceptFirstMouse: true,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })

    this.window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    })
    this.window.setAlwaysOnTop(true, 'screen-saver')

    void this.window.loadFile(join(__dirname, '../renderer/list/index.html'))

    this.window.webContents.on('did-finish-load', () => {
      this.ready = true
      this.flush()
    })
    this.window.webContents.on('did-fail-load', (_event, code, description) => {
      if (code === -3) return
      console.error(`[列表窗口] 界面加载失败 ${code} ${description}`)
    })
  }

  get currentKind(): QuickListKind | null {
    return this.kind
  }

  get isOpen(): boolean {
    return this.kind !== null
  }

  /** 打开列表；同一时间只显示一种列表 */
  show(kind: QuickListKind, anchor: QuickListAnchor, init: QuickListEvent): void {
    this.kind = kind
    this.anchor = anchor
    this.panelWidth = PANEL_WIDTHS[kind]
    this.panelHeight = PANEL_HEIGHT
    this.visible = this.window.isVisible()
    this.pendingShow = true
    this.lastTailX = -1

    // 每次打开都以新的 init 开始，旧会话排队的事件全部丢掉
    this.queue = [init]
    if (this.ready) this.flush()

    if (this.showTimer) clearTimeout(this.showTimer)
    this.showTimer = setTimeout(() => {
      this.showTimer = null
      this.showNow()
    }, SHOW_FALLBACK_MS)
  }

  hide(): void {
    if (this.showTimer) {
      clearTimeout(this.showTimer)
      this.showTimer = null
    }
    this.pendingShow = false
    this.kind = null
    this.anchor = null
    this.queue = []
    this.lastTailX = -1
    if (!this.visible) return
    this.visible = false
    if (!this.window.isDestroyed()) this.window.hide()
  }

  /**
   * 渲染层完成一次布局的信号。
   * 高度已经固定，这里不再改尺寸；只用来把窗口显示出来的时机对上渲染结果，
   * 避免窗口先出来、内容下一帧才出现。
   */
  setHeight(panelHeight: number): void {
    if (!Number.isFinite(panelHeight)) return
    if (this.pendingShow) this.showNow()
  }

  updateAnchor(anchor: QuickListAnchor): void {
    if (!this.kind) return
    this.anchor = anchor
    if (this.visible) this.applyBounds()
  }

  /** 快捷窗口被移动 / 缩放后，列表跟着重新贴上去 */
  reposition(): void {
    if (!this.kind || !this.visible) return
    this.applyBounds()
  }

  sendEvent(event: QuickListEvent): void {
    if (!this.kind) return
    if (!this.ready || this.window.webContents.isLoading()) {
      this.queue.push(event)
      return
    }
    if (this.window.isDestroyed()) return
    this.window.webContents.send('ds:list-event', event)
  }

  private showNow(): void {
    if (!this.kind || !this.anchor) return
    if (this.pendingShow) {
      this.pendingShow = false
      if (this.showTimer) {
        clearTimeout(this.showTimer)
        this.showTimer = null
      }
    }
    this.applyBounds()
    if (!this.visible) {
      this.visible = true
      // showInactive：窗口出现，但不从快捷窗口手里抢键盘焦点
      this.window.showInactive()
      this.window.moveTop()
    }
  }

  private flush(): void {
    if (!this.ready || this.window.isDestroyed()) return
    const events = this.queue
    this.queue = []
    for (const event of events) {
      this.window.webContents.send('ds:list-event', event)
    }
  }

  /** 底边固定：内容变高时窗口只向上长 */
  private applyBounds(): void {
    const quick = this.getQuickBounds()
    if (!quick || !this.anchor) return

    const height = this.panelHeight + LIST_TAIL_HEIGHT
    const display = screen.getDisplayNearestPoint({
      x: Math.round(quick.x + quick.width / 2),
      y: Math.round(quick.y + quick.height / 2),
    })
    const area = display.workArea

    // 两个列表左边缘使用同一个基准；终端宽度多出的 20px 只向右扩展
    let x = Math.round(quick.x + this.anchor.centerX - ANCHOR_HALF_WIDTH)
    x = Math.min(
      Math.max(x, area.x + 4),
      Math.max(area.x + 4, area.x + area.width - this.panelWidth - 4),
    )

    // 尾巴尖落在按钮上沿略下方；两个列表都按同一套公式，垂直位置保持一致
    const bottom = Math.round(quick.y + this.anchor.top - LIST_GAP + LIST_TAIL_HEIGHT)
    let y = bottom - height
    if (y < area.y + 4) y = area.y + 4

    this.window.setBounds({ x, y, width: this.panelWidth, height })

    /*
     * --tail-x 是尾巴左边缘，不是中心：内层三角形宽 14px，
     * 所以要用按钮中心减 7px，尖角才会正对按钮中心。
     */
    const tailCenter = Math.round(quick.x + this.anchor.centerX - x)
    const tailX = Math.min(Math.max(tailCenter - 7, 10), this.panelWidth - 22)
    if (tailX !== this.lastTailX) {
      this.lastTailX = tailX
      this.sendEvent({ type: 'tail', x: tailX })
    }
  }
}
