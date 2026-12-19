/**
 * 快捷窗口。
 *
 * 这里只负责界面：输入自适应、消息渲染、顶栏悬停、复制。
 * 真正跟 DeepSeek 通信是主进程的事 —— 我们发 submitQuickMessage，
 * 然后等它把 answer-start / answer-update / answer-done 推回来。
 */

import type {
  AttachmentInfo,
  AttachmentPickResult,
  AttachmentPreview,
  HistoryMessage,
  QuickEvent,
  QuickListAnchor,
  QuickMode,
  QuickSubmitPayload,
  SearchInfo,
  SearchSource,
  SearchSummary,
  ThinkingInfo,
  ThinkingOpenSegment,
  ThinkingSearch,
  ThinkingSearchSegment,
  ThinkingSegment,
  ThinkingTextSegment,
  TerminalWindowInfo,
  TerminalWindowListResult,
} from '../../shared/types'
import { renderAiContent, setMarkdownLabels } from './markdown'
import {
  formatAttachmentSize,
  isTerminalAttachmentName,
  terminalDisplayNameFromFileName,
} from '../../shared/attachments'
import { clearMarkdownCache, renderApiMarkdown } from './markdown-render'

const MIN_WINDOW_HEIGHT = 100
const MAX_WINDOW_HEIGHT = 200
/** 输入框最多 2 万字符，超出不再接收 */
const MAX_INPUT_CHARS = 20_000
/** 一行的高度：line-height 22 + 上下 padding 各 3 */
const TEXTAREA_MIN = 28
/** 输入框之外的固定开销：外框描边 2 + 上下 padding 11/7 + 工具栏 36 */
const COMPOSER_CHROME = 56
/** 空态里输入框和工具栏之间的固定间距（对应 CSS 的 toolbar margin-top: 12px） */
const EMPTY_TOOLBAR_GAP = 12
/** 空态附件托盘的高度（卡片 56 + 上下 padding），用于先扩窗口再显示卡片 */
const EMPTY_TRAY_RESERVE = 70
/** 窗口最高 200，输入框最多占 144，再多就出滚动条 */
const TEXTAREA_MAX = MAX_WINDOW_HEIGHT - COMPOSER_CHROME

/** 鼠标进入窗口顶部多少像素内显示顶栏；移出后 1 秒自动消失 */
const TOPBAR_SHOW_ZONE = 120
const TOPBAR_HIDE_DELAY = 1000

/** 用户发送后气泡最多保留的视觉行数 */
const USER_BUBBLE_VISIBLE_LINES = 5
const USER_BUBBLE_LINE_HEIGHT = 22

/** 顶栏高 40；新消息的顶端对齐到它下面 10px */
const TOPBAR_HEIGHT = 40
const MESSAGE_TOP_GAP = 10
const MESSAGE_TOP_ANCHOR = TOPBAR_HEIGHT + MESSAGE_TOP_GAP
/** 被裁成最后 5 行的气泡：从外框内侧向下的顶部间距（顶栏是悬浮层，不计入） */
const CLIPPED_BUBBLE_TOP_ANCHOR = 10

/** 离顶部多少像素内就提前加载更早的历史 */
const OLDER_TRIGGER = 150
/**
 * 补位空间多留一点富余：等待回答的呼吸点只有几像素高，
 * 回答开始时它会被移除，若可滚动高度刚好卡满，scrollTop 会被浏览器夹一下，
 * 消息就会往下漂几像素。
 */
const TAIL_SLACK = 16

const COPY_ICON = `
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    <path fill="currentColor" d="M6.14929 4.02032C7.11197 4.02032 7.87983 4.02016 8.49597 4.07598C9.12128 4.13269 9.65792 4.25188 10.1415 4.53106C10.7202 4.8653 11.2008 5.3459 11.535 5.92462C11.8142 6.40818 11.9334 6.94481 11.9901 7.57012C12.0459 8.18625 12.0458 8.95419 12.0458 9.9168C12.0458 10.8795 12.0459 11.6473 11.9901 12.2635C11.9334 12.8888 11.8142 13.4254 11.535 13.909C11.2008 14.4877 10.7202 14.9683 10.1415 15.3025C9.65792 15.5817 9.12128 15.7009 8.49597 15.7576C7.87984 15.8134 7.11196 15.8133 6.14929 15.8133C5.18667 15.8133 4.41874 15.8134 3.80261 15.7576C3.1773 15.7009 2.64067 15.5817 2.1571 15.3025C1.5784 14.9683 1.09778 14.4877 0.76355 13.909C0.484366 13.4254 0.365184 12.8888 0.308472 12.2635C0.252649 11.6473 0.252808 10.8795 0.252808 9.9168C0.252808 8.95418 0.252664 8.18625 0.308472 7.57012C0.365184 6.94481 0.484366 6.40818 0.76355 5.92462C1.09777 5.34589 1.57839 4.86529 2.1571 4.53106C2.64067 4.25188 3.1773 4.13269 3.80261 4.07598C4.41874 4.02017 5.18666 4.02032 6.14929 4.02032ZM6.14929 5.37774C5.16181 5.37774 4.46634 5.37761 3.92566 5.42657C3.39434 5.47472 3.07859 5.56574 2.83582 5.70587C2.4632 5.92106 2.15354 6.2307 1.93835 6.60333C1.79823 6.8461 1.70721 7.16185 1.65906 7.69317C1.6101 8.23385 1.61023 8.92933 1.61023 9.9168C1.61023 10.9043 1.61009 11.5998 1.65906 12.1404C1.70721 12.6717 1.79823 12.9875 1.93835 13.2303C2.15356 13.6029 2.46321 13.9126 2.83582 14.1277C3.07859 14.2679 3.39434 14.3589 3.92566 14.407C4.46634 14.456 5.16182 14.4559 6.14929 14.4559C7.13682 14.4559 7.83224 14.456 8.37292 14.407C8.90425 14.3589 9.21999 14.2679 9.46277 14.1277C9.83535 13.9126 10.145 13.6029 10.3602 13.2303C10.5004 12.9875 10.5914 12.6717 10.6395 12.1404C10.6885 11.5998 10.6884 10.9043 10.6884 9.9168C10.6884 8.92934 10.6885 8.23384 10.6395 7.69317C10.5914 7.16185 10.5004 6.8461 10.3602 6.60333C10.1451 6.23071 9.83536 5.92107 9.46277 5.70587C9.21999 5.56574 8.90424 5.47472 8.37292 5.42657C7.83224 5.3776 7.13682 5.37774 6.14929 5.37774ZM9.80164 0.367975C10.7638 0.367975 11.5314 0.36788 12.1473 0.423639C12.7726 0.480307 13.3093 0.598759 13.7928 0.877741C14.3717 1.21192 14.8521 1.69355 15.1864 2.27227C15.4655 2.75574 15.5857 3.29164 15.6425 3.9168C15.6983 4.53301 15.6971 5.3016 15.6971 6.26446V7.82989C15.6971 8.29264 15.6989 8.58993 15.6649 8.84844C15.4668 10.3525 14.401 11.5738 12.9833 11.9988V10.5467C13.6973 10.1903 14.2105 9.49662 14.3192 8.67169C14.3387 8.52347 14.3407 8.3358 14.3407 7.82989V6.26446C14.3407 5.27706 14.3398 4.58149 14.2909 4.04083C14.2428 3.50968 14.1526 3.19372 14.0126 2.95098C13.7974 2.57849 13.4876 2.26869 13.1151 2.05352C12.8724 1.91347 12.5564 1.82237 12.0253 1.77423C11.4847 1.72528 10.7888 1.7254 9.80164 1.7254H7.71472C6.7562 1.72558 5.92665 2.27697 5.52332 3.07891H4.07019C4.54221 1.51132 5.9932 0.368186 7.71472 0.367975H9.80164Z" />
  </svg>`

/** 设计稿「修改」图标：和网页用户消息上的铅笔一致 */
const EDIT_ICON = `
  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true">
    <path d="M9.94076 1.34942C10.7047 0.90231 11.6503 0.902415 12.4143 1.34942C12.7061 1.52015 12.9688 1.79118 13.3104 2.13284C13.6521 2.47448 13.9231 2.73721 14.0939 3.02894C14.5408 3.79294 14.5409 4.73856 14.0939 5.50251C13.9231 5.79415 13.652 6.05704 13.3104 6.39861L6.65932 13.0497C6.28068 13.4284 6.00695 13.7108 5.66543 13.9097C5.32391 14.1085 4.94315 14.2074 4.42705 14.3498L3.24394 14.6761C2.77527 14.8054 2.34538 14.9262 2.00131 14.9684C1.65196 15.0112 1.17964 15.0013 0.810764 14.6325C0.441921 14.2637 0.432107 13.7913 0.47486 13.442C0.517035 13.0979 0.6379 12.668 0.767181 12.1993L1.09352 11.0162C1.23588 10.5001 1.33481 10.1193 1.5336 9.77784C1.7325 9.43632 2.0149 9.1626 2.39355 8.78395L9.04466 2.13284C9.38625 1.79126 9.64911 1.52016 9.94076 1.34942ZM15.5427 14.8398H7.55223L8.96707 13.425H15.5427V14.8398ZM3.39382 9.78422C2.965 10.213 2.84244 10.3436 2.75709 10.49C2.67183 10.6366 2.61862 10.8079 2.45733 11.3925L2.13099 12.5756C2.00183 13.0439 1.92194 13.3419 1.88863 13.5536C2.10041 13.5204 2.39872 13.4416 2.86764 13.3123L4.05075 12.9859C4.63544 12.8246 4.80669 12.7715 4.95323 12.6862C5.09968 12.6008 5.23022 12.4783 5.65905 12.0494L10.721 6.98644L8.45577 4.72121L3.39382 9.78422ZM11.7 2.57079C11.3774 2.38198 10.9777 2.38198 10.6551 2.57079C10.5602 2.62647 10.4487 2.72931 10.0449 3.13311L9.45604 3.72094L11.7213 5.98617L12.3102 5.39833C12.7139 4.99457 12.8168 4.88307 12.8725 4.78818C13.0613 4.46561 13.0612 4.06585 12.8725 3.74326C12.8169 3.64827 12.7146 3.53752 12.3102 3.13311C11.9057 2.72863 11.795 2.6264 11.7 2.57079Z" fill="currentColor"/>
  </svg>`

/** 和网页「重新生成」相同的圆形箭头 */
const REGENERATE_ICON = `
  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true">
    <path d="M7.92136 0.349152C10.3744 0.349234 12.5564 1.5052 13.9557 3.29894L15.1281 2.12759C15.3303 1.92546 15.6767 2.06943 15.6767 2.35538V5.53923C15.6766 5.71626 15.5329 5.85976 15.3559 5.86002H12.171C11.8854 5.8597 11.7426 5.51465 11.9443 5.31249L12.9641 4.29056C11.8237 2.74305 9.98908 1.74106 7.92136 1.74097C4.46436 1.74097 1.66233 4.543 1.66233 8C1.66233 11.457 4.46436 14.259 7.92136 14.259C11.3782 14.2589 14.1804 11.4569 14.1804 8H15.5722C15.5722 12.2251 12.1465 15.6507 7.92136 15.6508C3.69614 15.6508 0.270508 12.2252 0.270508 8C0.270508 3.77478 3.69614 0.349152 7.92136 0.349152Z" fill="currentColor"/>
  </svg>`

const SEARCH_ICON = `
  <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M11.748 6.7028C11.748 3.90104 9.47653 1.62976 6.6748 1.62956C3.87291 1.62956 1.60156 3.90091 1.60156 6.7028C1.60176 9.50453 3.87304 11.776 6.6748 11.776C9.47641 11.7759 11.7479 9.50441 11.748 6.7028ZM13.0479 6.7028C13.0477 10.2224 10.1944 13.0757 6.6748 13.0759C3.15507 13.0759 0.300977 10.2225 0.300781 6.7028C0.300781 3.18294 3.15494 0.328781 6.6748 0.328781C10.1945 0.328977 13.0479 3.18307 13.0479 6.7028Z" fill="currentColor"/>
    <path d="M15.6991 14.7513L14.7792 15.6712L11.3974 12.2894L12.3173 11.3694L15.6991 14.7513Z" fill="currentColor"/>
  </svg>`

/* 和快捷面板「深度思考」按钮使用同一个图标 */
const THINK_ICON = `
  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true">
    <path
      fill="currentColor"
      d="M8 6.77c0.679 0 1.23 0.551 1.23 1.23s-0.551 1.23-1.23 1.23S6.77 8.679 6.77 8 7.321 6.77 8 6.77z"
    />
    <path
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
      stroke-linejoin="round"
      d="M10.731 10.731C7.526 13.936 3.706 15.31 2.198 13.802 0.69 12.294 2.065 8.474 5.27 5.269 8.475 2.064 12.294 0.69 13.802 2.198 15.31 3.706 13.936 7.526 10.731 10.731z"
    />
    <path
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
      stroke-linejoin="round"
      d="M10.731 5.269C13.936 8.474 15.31 12.294 13.802 13.802 12.294 15.31 8.475 13.936 5.27 10.731 2.065 7.526 0.69 3.706 2.198 2.198 3.706 0.69 7.526 2.064 10.731 5.269z"
    />
  </svg>`

const CHEVRON_ICON = `
  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">
    <path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`

const OPEN_PAGE_ICON = `
  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">
    <path d="M4.5 2.2h4.2L12 5.5v8.3H4.5z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>
    <path d="M8.6 2.4v3.3h3.3M6.3 8h3.4M6.3 10.5h3.4" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/>
  </svg>`

const FILE_BASE = `<path d="M8.48924 28H19.5108C21.6479 28 22.7165 28 23.5594 27.6509C24.6833 27.1853 25.5762 26.2924 26.0417 25.1685C26.3909 24.3256 26.3909 23.257 26.3909 21.1199V8.79443C26.3909 8.32877 26.3909 8.09593 26.3471 7.87507C26.2887 7.58058 26.173 7.30042 26.0067 7.05048C25.882 6.86303 25.7177 6.69799 25.3893 6.36792L20.0611 1.01354C19.7304 0.681235 19.5651 0.515081 19.3769 0.38885C19.126 0.220541 18.8443 0.103463 18.5481 0.0443412C18.3259 0 18.0915 0 17.6226 0H8.48924C6.35209 0 5.28351 0 4.4406 0.349145C3.31672 0.814671 2.4238 1.70759 1.95828 2.83147C1.60913 3.67438 1.60913 4.74296 1.60913 6.88011V21.1199C1.60913 23.257 1.60913 24.3256 1.95828 25.1685C2.4238 26.2924 3.31672 27.1853 4.4406 27.6509C5.28351 28 6.35209 28 8.48924 28Z" fill="CURRENT_COLOR"></path><path d="M26.3909 7.37445L19.0525 0V3.77445C19.0525 4.89271 19.0525 5.45184 19.2352 5.89289C19.4788 6.48096 19.946 6.94818 20.5341 7.19176C20.9751 7.37445 21.5342 7.37445 22.6525 7.37445H26.3909Z" fill="white" fill-opacity=".7"></path>`
const TERMINAL_APP_ICON = `<svg viewBox="0 0 28 28" fill="none" aria-hidden="true"><rect x="1" y="1" width="26" height="26" rx="6" fill="#2C2C2E"></rect><path d="M7.6 9.6l3.8 3.4-3.8 3.4M13.4 17h6.8" stroke="#F9FAFB" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"></path></svg>`

const FILE_ICONS = {
  pdf: `<svg viewBox="0 0 28 28" fill="none" aria-hidden="true">${FILE_BASE.replace('CURRENT_COLOR', '#EE5138')}<path d="M58.7034 18.7826C57.7262 18.7103 56.7852 18.3483 56.0251 17.6969C54.5412 18.0226 53.1297 18.4931 51.7182 19.0722C50.5962 21.0628 49.5466 22.0762 48.6418 22.0762C48.4608 22.0762 48.2437 22.04 48.0989 21.9314C47.7008 21.7505 47.4836 21.3523 47.4836 20.9542C47.4836 20.6285 47.556 19.7237 50.9943 18.2398C51.7906 16.7921 52.4058 15.3082 52.9125 13.7519C52.4782 12.8832 51.5372 10.7479 52.1887 9.66209C52.4058 9.26397 52.8402 9.04682 53.3107 9.08301C53.6726 9.08301 54.0345 9.26397 54.2517 9.55351C54.7222 10.205 54.686 11.5803 54.0707 13.6071C54.6498 14.6929 55.4098 15.6701 56.3147 16.5025C57.0747 16.3577 57.8348 16.2492 58.5948 16.2492C60.2959 16.2854 60.5492 17.0816 60.513 17.5521C60.513 18.7826 59.3187 18.7826 58.7034 18.7826ZM48.5694 21.0266L48.678 20.9904C49.1847 20.8094 49.5828 20.4475 49.8724 19.977C49.3295 20.1942 48.8952 20.5561 48.5694 21.0266ZM53.3831 10.1688H53.2745C53.2383 10.1688 53.1659 10.1688 53.1297 10.205C52.9849 10.8203 53.0935 11.4717 53.3469 12.0508C53.564 11.4355 53.564 10.7841 53.3831 10.1688ZM53.6364 15.4167L53.6002 15.4891L53.564 15.4529C53.2383 16.2854 52.8764 17.1178 52.4782 17.914L52.5506 17.8778V17.9502C53.3469 17.6607 54.2155 17.4073 55.0117 17.2264L54.9755 17.1902H55.0841C54.5412 16.6473 54.0345 16.032 53.6364 15.4167ZM58.5586 17.3349C58.2329 17.3349 57.9433 17.3349 57.6176 17.4073C57.9795 17.5883 58.3415 17.6607 58.7034 17.6969C58.9567 17.7331 59.2101 17.6969 59.4272 17.6245C59.4272 17.5159 59.2825 17.3349 58.5586 17.3349Z" fill="white" transform="translate(-40)"></path></svg>`,
  doc: `<svg viewBox="0 0 28 28" fill="none" aria-hidden="true">${FILE_BASE.replace('CURRENT_COLOR', '#418CFF')}<path d="M8.10132 12.6846H19.8948" stroke="white" stroke-width="1.6"></path><path d="M8.10132 16.4688H19.8948" stroke="white" stroke-width="1.6"></path><path d="M8.10132 20.252H16.0199" stroke="white" stroke-width="1.6"></path></svg>`,
  sheet: `<svg viewBox="0 0 28 28" fill="none" aria-hidden="true">${FILE_BASE.replace('CURRENT_COLOR', '#3FB67F')}<g fill="white"><rect x="9.3879" y="11.6172" width="4.24569" height="4.24569" rx=".458674"></rect><rect x="9.3879" y="16.5879" width="4.24569" height="4.24569" rx=".458674"></rect><rect x="14.3665" y="11.6172" width="4.24569" height="4.24569" rx=".458674"></rect><rect x="14.3665" y="16.5879" width="4.24569" height="4.24569" rx=".458674"></rect></g></svg>`,
  presentation: `<svg viewBox="0 0 28 28" fill="none" aria-hidden="true">${FILE_BASE.replace('CURRENT_COLOR', '#FB8E34')}<g fill="white"><path d="M12.922 21.2661C15.337 21.2661 17.294 19.3088 17.294 16.8943H12.922V12.5225C10.508 12.5225 8.55 14.4798 8.55 16.8943C8.55 19.3088 10.508 21.2661 12.922 21.2661Z"></path><path d="M14.089 10.3672C17.049 10.3672 19.45 12.7674 19.45 15.7283H14.089V10.3672Z"></path></g></svg>`,
  terminal: TERMINAL_APP_ICON,
}
const IMAGE_PLACEHOLDER_ICON = `
  <svg viewBox="0 0 1244 1024" fill="none" aria-hidden="true">
    <path d="M986.634334 512.851913a255.574043 255.574043 0 1 0 255.574043 255.574044 255.574043 255.574043 0 0 0-255.574043-255.574044z m22.22383 405.525632h-44.44766v-63.774984h44.44766z m0-118.215959h-44.44766V608.621804h44.44766z" fill="currentColor"></path>
    <path d="M642.179787 768.396325a343.528554 343.528554 0 0 1 71.990393-210.430037l-345.95095-308.17044L88.895319 541.298416V177.790639a88.895319 88.895319 0 0 1 88.89532-88.89532h888.805035a88.895319 88.895319 0 0 1 88.895319 88.89532v290.650654a343.728568 343.728568 0 0 1 88.89532 71.997801V177.790639a177.790639 177.790639 0 0 0-177.790639-177.790639H177.790639A177.790639 177.790639 0 0 0 0 177.790639v666.618592a177.790639 177.790639 0 0 0 177.790639 177.790639h577.738088a342.869247 342.869247 0 0 1-113.341532-253.759097z" fill="currentColor"></path>
  </svg>`
/** 和 DeepSeek 网页失败卡片完全相同的圆形箭头重试图标 */
const RETRY_ICON = `
  <svg viewBox="0 0 16 16" width="26" height="26" fill="none" aria-hidden="true">
    <path d="M7.92136 0.349152C10.3744 0.349234 12.5564 1.5052 13.9557 3.29894L15.1281 2.12759C15.3303 1.92546 15.6767 2.06943 15.6767 2.35538V5.53923C15.6766 5.71626 15.5329 5.85976 15.3559 5.86002H12.171C11.8854 5.8597 11.7426 5.51465 11.9443 5.31249L12.9641 4.29056C11.8237 2.74305 9.98908 1.74106 7.92136 1.74097C4.46436 1.74097 1.66233 4.543 1.66233 8C1.66233 11.457 4.46436 14.259 7.92136 14.259C11.3782 14.2589 14.1804 11.4569 14.1804 8H15.5722C15.5722 12.2251 12.1465 15.6507 7.92136 15.6508C3.69614 15.6508 0.270508 12.2252 0.270508 8C0.270508 3.77478 3.69614 0.349152 7.92136 0.349152Z" fill="currentColor"/>
  </svg>`

const CLOSE_ICON = `
  <svg viewBox="0 0 14 14" width="10" height="10" fill="currentColor" aria-hidden="true">
    <path d="M3.1 1.7 7 5.6l3.9-3.9 1.4 1.4L8.4 7l3.9 3.9-1.4 1.4L7 8.4l-3.9 3.9-1.4-1.4L5.6 7 1.7 3.1z" />
  </svg>`

/** 默认发送图标（向上箭头）。HTML 里也有一份，状态切换时用这里覆盖 */
const SEND_ICON = `
  <svg viewBox="0 0 20 20" width="12" height="12" aria-hidden="true">
    <path
      fill="currentColor"
      d="M9.551 0.39c0.301-0.046 0.597-0.035 0.898 0 0.511 0.1 0.958 0.306 1.366 0.619 0.323 0.247 0.672 0.582 1.03 0.923l6.796 6.472-2.033 1.936-6.171-5.877v15.177h-2.875V4.463L2.391 10.341 0.359 8.405 7.154 1.932C7.513 1.591 7.862 1.256 8.185 1.009 8.529 0.745 8.971 0.477 9.551 0.39z"
    />
  </svg>`

/** 生成中的停止图标：白色圆角方块（设计稿 30px 圆内 10×10，圆角 2） */
const STOP_ICON = `
  <svg viewBox="0 0 30 30" width="30" height="30" aria-hidden="true">
    <rect x="10" y="10" width="10" height="10" rx="2" fill="currentColor" />
  </svg>`

const DONE_ICON = `
  <svg viewBox="0 0 1024 1024" width="16" height="16" aria-hidden="true">
    <path fill="currentColor" d="M510.999207 64.425312c-245.292636 0-445.986517 200.693882-445.986518 445.986517 0 245.293659 200.693882 445.98754 445.986518 445.98754 245.293659 0 445.98754-200.693882 445.98754-445.98754 0-245.292636-200.693882-445.986517-445.98754-445.986517z m0 802.776549c-196.234313 0-356.789009-160.554696-356.78901-356.790032 0-196.234313 160.554696-356.789009 356.78901-356.789009 196.235336 0 356.790032 160.554696 356.790032 356.789009S707.235566 867.201861 510.999207 867.201861z" />
    <path fill="currentColor" d="M509.09688 641.340787c-7.423063 7.42511-17.148565 11.136641-26.874067 11.136641-9.726525 0-19.453051-3.711532-26.874067-11.136641L328.643995 514.636037c-7.820106-7.818059-11.261485-18.160615-10.839882-28.384468 0.372483-9.205663 3.811816-18.334577 10.839882-25.36162 7.027044-7.03216 16.156982-10.471492 25.363668-10.843976 10.221806-0.417509 20.566408 3.019777 28.384467 10.843976l99.830683 99.825566 175.853124-175.850054c7.818059-7.820106 18.164708-11.261485 28.384467-10.839882 9.206686 0.37453 18.337647 3.811816 25.363667 10.839882 7.02909 7.027044 10.467399 16.161075 10.839883 25.363668 0.420579 10.221806-3.019777 20.566408-10.839883 28.386514l-202.727191 202.725144z" />
  </svg>`

/** 文案表（注意别和下面的 messages 元素重名） */
let texts: Record<string, string> = {}

function t(key: string, vars?: Record<string, string | number>): string {
  let text = texts[key] ?? key
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.replaceAll(`{${name}}`, String(value))
    }
  }
  return text
}

/** 把文案贴到各处的 title / placeholder / aria-label 上 */
function applyMessages(): void {
  input.placeholder = t('quick.placeholder')

  // 胶囊里显示的是短标签，完整名称留在 title / aria-label
  if (deepThinkLabel) deepThinkLabel.textContent = t('quick.deepThinkShort')
  if (appLabel) appLabel.textContent = t('quick.appApply')
  if (historyLabel) historyLabel.textContent = t('quick.history')
  if (searchPanelTitle) searchPanelTitle.textContent = t('quick.searchResults')
  if (cancelEditButton) cancelEditButton.textContent = t('quick.editCancel')
  if (modifyEditButton) {
    modifyEditButton.textContent = t('quick.editModify')
    modifyEditButton.title = t('quick.editModify')
    modifyEditButton.setAttribute('aria-label', t('quick.editModify'))
  }
  if (attachmentPanelClose) {
    attachmentPanelClose.title = t('quick.searchCollapse')
    attachmentPanelClose.setAttribute('aria-label', t('quick.searchCollapse'))
  }
  if (searchPanelClose) {
    searchPanelClose.title = t('quick.searchCollapse')
    searchPanelClose.setAttribute('aria-label', t('quick.searchCollapse'))
  }
  setMarkdownLabels({ copyCode: t('quick.copyCode') })

  const labelled: [Element | null, string][] = [
    [deepThinkButton, 'quick.deepThink'],
    [appButton, 'quick.appApply'],
    [historyButton, 'quick.history'],
    [sendButton, 'quick.send'],
    [attachButton, 'quick.attach'],
    [scrollBottomButton, 'quick.scrollBottom'],
    [tbClose, 'quick.close'],
    [tbNewChat, 'quick.newChat'],
    [tbExpand, 'quick.expand'],
  ]
  for (const [element, key] of labelled) {
    if (!element) continue
    element.setAttribute('title', t(key))
    element.setAttribute('aria-label', t(key))
  }

  // 上面把发送按钮的 title 固定成了「发送」，生成中要改回「停止生成」
  syncSendState()
}

async function loadMessages(): Promise<void> {
  texts = (await window.ds?.getMessages()) ?? {}
  applyMessages()
}

const app = document.getElementById('app') as HTMLElement
const topbar = document.getElementById('topbar') as HTMLElement
const messages = document.getElementById('messages') as HTMLElement
const messagesInner = document.getElementById('messagesInner') as HTMLElement
const messagesTail = document.getElementById('messagesTail') as HTMLElement
const messagesFade = document.getElementById('messagesFade') as HTMLElement
const composer = document.querySelector('.composer') as HTMLElement
const attachmentTray = document.getElementById('attachmentTray') as HTMLElement
const attachmentNotice = document.getElementById('attachmentNotice') as HTMLElement
const attachmentSendError = document.getElementById('attachmentSendError') as HTMLElement
const attachmentSendErrorText = document.getElementById('attachmentSendErrorText') as HTMLElement
const attachButton = document.getElementById('attach') as HTMLButtonElement
const attachmentPanel = document.getElementById('attachmentPanel') as HTMLElement
const attachmentPanelTitle = document.getElementById('attachmentPanelTitle') as HTMLElement
const attachmentPanelClose = document.getElementById('attachmentPanelClose') as HTMLButtonElement
const attachmentPanelBody = document.getElementById('attachmentPanelBody') as HTMLElement

const input = document.getElementById('input') as HTMLTextAreaElement
const deepThinkButton = document.getElementById('deepThink')
const appButton = document.getElementById('appApply') as HTMLButtonElement
const deepThinkLabel = document.getElementById('deepThinkLabel')
const appLabel = document.getElementById('appApplyLabel')
const cancelEditButton = document.getElementById('cancelEdit') as HTMLButtonElement
const modifyEditButton = document.getElementById('modifyEdit') as HTMLButtonElement
const sendButton = document.getElementById('send') as HTMLButtonElement
const scrollBottomButton = document.getElementById('scrollBottom') as HTMLButtonElement

const historyButton = document.getElementById('history') as HTMLButtonElement
const historyLabel = document.getElementById('historyLabel')
const historyLoader = document.getElementById('historyLoader') as HTMLElement

const tbClose = document.getElementById('tbClose')
const tbNewChat = document.getElementById('tbNewChat')
const tbExpand = document.getElementById('tbExpand')

const shell = document.getElementById('shell') as HTMLElement
const searchPanel = document.getElementById('searchPanel') as HTMLElement
const searchPanelTitle = document.getElementById('searchPanelTitle') as HTMLElement
const searchPanelClose = document.getElementById('searchPanelClose') as HTMLButtonElement
const searchPanelList = document.getElementById('searchPanelList') as HTMLElement

/** 右侧搜索结果栏是否展开 */
let searchPanelOpen = false
/** 本地待发送附件 */
let attachments: AttachmentInfo[] = []
/** 本地终端卡片 id → 已生成的真实上传附件；用于当前消息卡片升级为可预览 */
const terminalSentAttachments = new Map<string, AttachmentInfo>()
/** 托盘首次出现前，先为它预留的空态窗口高度 */
let trayReserveHeight = 0
/** 正在等窗口长高；多个附件操作共用同一次预留 */
let trayReservePromise: Promise<boolean> | null = null
let trayReserveToken = 0
/** 移除最后一张卡片后，等主进程把窗口变透明再重新布局 */
let collapseRevealPending = false
let collapseRevealTimer: number | undefined
/** 刚点发送、还没收到 answer-start 的附件；发送前置失败时用来恢复托盘 */
let pendingSubmission: AttachmentInfo[] | null = null
/** 用户消息组 → 原始文字和附件，修改消息时用来回填 */
const userMessageData = new WeakMap<
  HTMLElement,
  { text: string; attachments?: AttachmentInfo[] }
>()
/** 当前是否在修改最新消息 */
let editing = false
let editStarting = false
let editSubmitting = false
let editGroup: HTMLElement | null = null
let editExistingIds = new Set<string>()
let editDraftText = ''
let editDraftAttachments: AttachmentInfo[] = []
/** 正在等重新生成开始 */
let regenSubmitting = false
let regenGroup: HTMLElement | null = null
/** 右侧附件预览栏 */
let attachmentPanelOpen = false
let activeAttachmentId: string | null = null
let attachmentPanelToken = 0
let attachPicking = false
/** 当前搜索栏对应的消息组 */
let activeSearchGroup: HTMLElement | null = null
/** 消息组对应的搜索结果，用于回答结束后补上底部胶囊 */
const groupSearchInfo = new WeakMap<HTMLElement, SearchInfo>()
/** 深度思考块里每一次搜索按需拉到的完整结果 */
const groupSearchSegments = new WeakMap<HTMLElement, Map<number, SearchInfo>>()
/** 实时回答在网页里的序号，打开结果栏时按需拉完整列表 */
const groupAnswerIndex = new WeakMap<HTMLElement, number>()
/** 搜索结果栏按需请求令牌：关闭/切换回答时让旧请求失效 */
let searchDetailsToken = 0
/** 当前结果栏对应的是哪一次搜索；undefined 表示底部聚合 */
let activeSearchIndex: number | undefined
/** 搜索结果栏宽度（和主进程 quick-window.ts 保持一致） */
const SEARCH_PANEL_WIDTH = 260

/** 快捷窗口加宽/收窄时，左侧内容区宽度保持固定，避免底部气泡左右移动 */
function syncAppWidth(): void {
  const panelOpen = searchPanelOpen || attachmentPanelOpen
  const width = panelOpen ? window.innerWidth - SEARCH_PANEL_WIDTH : window.innerWidth
  app.style.width = `${Math.max(0, Math.round(width))}px`
}

let mode: QuickMode = 'empty'
/** 历史列表是否展开（列表本身在独立窗口里） */
let historyOpen = false
/** 正在等主进程把选中的历史对话读回来（这期间不让发送） */
let historyLoading = false

/** 终端窗口列表状态（列表本身在独立窗口里） */
let terminalPanelOpen = false
let terminalPanelLoading = false
let terminalWindows: TerminalWindowInfo[] = []
let terminalError: string | null = null
let terminalRequestToken = 0
/** 列表打开期间每 1.5 秒扫描一次终端窗口 */
let terminalPollTimer: number | undefined
let terminalPollInFlight = false
let terminalPollToken = 0
/** 历史对话加载后的落点，等布局稳定（字体/图片/窗口动画）再对齐一次 */
let historyLandingGroup: HTMLElement | null = null
/** 窗口展开动画期间还有历史落点要在动画结束后校正 */
let historyLandingPending = false
/** 首次发送时窗口会从空态高度展开，消息落点要在窗口尺寸稳定后再对齐一次 */
let sendAlignGroup: HTMLElement | null = null
let sendAlignTimer: number | undefined
/** 接口返回的完整历史（只渲染首屏需要的部分，其余留在内存里） */
let historyAllMessages: HistoryMessage[] | null = null
/** 历史首屏渲染的世代号，切换会话后让旧的延迟渲染失效 */
let historyRenderEpoch = 0
/** 首屏两页缓冲正在后台渲染，避免和用户滚动触发的懒加载并发 */
let historyPrefillRunning = false
/** historyAllMessages 里当前已经渲染到第几条 */
let historyRenderedStart = 0
/** 历史对话是否还有更早的消息可以加载 */
let historyHasOlder = false
/** 正在加载更早的历史消息 */
let historyOlderLoading = false
/** 用户已经主动滚动过，才允许触发按需加载 */
let historyLazyArmed = false
/** 拖动窗口：按下时的鼠标屏幕坐标 */
let dragOrigin: { x: number; y: number } | null = null
/** 正在等回答：这期间发送按钮变成「停止生成」 */
let busy = false
/** 已经点了停止、还没收到主进程的 answer-stopped，避免连点 */
let stopping = false
/** 当前正在流式更新的那条回答 */
let streamingBody: HTMLElement | null = null
/** 等待回答时的呼吸点占位 */
let thinkingEl: HTMLElement | null = null
let topbarTimer: number | undefined

// ── 输入框自适应 ──────────────────────────────────────────────

function autosize(): number | null {
  input.style.height = 'auto'
  const natural = input.scrollHeight
  const trayHeight = attachmentTray.hidden ? 0 : attachmentTray.offsetHeight
  // 提示条有 -2px 上边距和 7px 下边距，offsetHeight 不含外边距
  const noticeHeight = attachmentNotice.hidden ? 0 : attachmentNotice.offsetHeight + 5
  // 托盘尚未显示时用 trayReserveHeight 先占位，等窗口长高后再把卡片放进来
  const extraHeight = trayHeight + noticeHeight + trayReserveHeight
  // 空态窗口最高 200：输入框、固定间距、托盘/提示条都要算进去，否则 composer 会溢出
  const maxInput =
    mode === 'empty'
      ? Math.max(
          TEXTAREA_MIN,
          MAX_WINDOW_HEIGHT - COMPOSER_CHROME - EMPTY_TOOLBAR_GAP - extraHeight,
        )
      : TEXTAREA_MAX
  const height = Math.min(Math.max(natural, TEXTAREA_MIN), maxInput)

  input.style.height = `${height}px`
  // 达到上限后不再长高，改为出滚动条（设计稿原文）
  input.style.overflowY = natural > height ? 'auto' : 'hidden'

  let windowHeight: number | null = null
  if (mode === 'empty') {
    // 空态：附件托盘/提示条让窗口在真实内容高度上再向上顶出。
    // 有额外内容时不要带上 100px 最小高度的 4px 余量，否则卡片上边距会比左边多 4px。
    const contentHeight = COMPOSER_CHROME + EMPTY_TOOLBAR_GAP + height
    const baseHeight = Math.min(
      MAX_WINDOW_HEIGHT,
      Math.max(MIN_WINDOW_HEIGHT, contentHeight),
    )
    windowHeight = Math.min(
      MAX_WINDOW_HEIGHT,
      extraHeight > 0 ? contentHeight + extraHeight : baseHeight,
    )
    window.ds?.resizeQuickWindow(windowHeight)
  }

  syncListAnchor()
  placeMessagesFade()
  return windowHeight
}

/** 等渲染层真正拿到目标窗口高度；只等 IPC 返回不够，布局可能还没更新 */
function waitForWindowHeight(target: number): Promise<boolean> {
  return new Promise((resolve) => {
    const started = performance.now()
    const tick = (): void => {
      if (Math.abs(window.innerHeight - target) <= 1) {
        resolve(true)
        return
      }
      if (performance.now() - started >= 250) {
        resolve(false)
        return
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

/**
 * 附件卡片出现前，等窗口不仅“高度对了”，而且底边位置也稳定。
 *
 * 只看 innerHeight 会在窗口高度已经更新、但屏幕上原点还没移到位时提前
 * 放卡片，表现为面板还没展开就闪出卡片。这里额外要求：
 * 高度 = target，且 screenY + innerHeight = 展开前的底边。
 * 连续两帧满足才继续，避开窗口服务器/合成器的一帧延迟。
 */
function waitForTrayGeometry(target: number, baselineBottom: number): Promise<boolean> {
  return new Promise((resolve) => {
    const started = performance.now()
    let stableFrames = 0

    const tick = (): void => {
      const height = Math.round(window.innerHeight)
      const bottom = Math.round(window.screenY + window.innerHeight)
      const correct =
        Math.abs(height - target) <= 1 && Math.abs(bottom - baselineBottom) <= 1

      if (correct) {
        stableFrames += 1
        if (stableFrames >= 2) {
          resolve(true)
          return
        }
      } else {
        stableFrames = 0
      }

      if (performance.now() - started >= 350) {
        resolve(false)
        return
      }
      requestAnimationFrame(tick)
    }

    requestAnimationFrame(tick)
  })
}

/**
 * 托盘第一次出现时，先把空态窗口向上撑出托盘空间，等窗口真的变高后
 * 再让调用方把卡片放进来。这样输入框和工具栏不会被新内容挤出屏幕。
 */
function reserveTraySpaceIfNeeded(): Promise<boolean> {
  if (mode !== 'empty' || !attachmentTray.hidden) {
    return Promise.resolve(true)
  }
  if (trayReservePromise) return trayReservePromise

  const token = ++trayReserveToken
  const baselineBottom = Math.round(window.screenY + window.innerHeight)
  trayReserveHeight = EMPTY_TRAY_RESERVE
  const target = autosize()

  if (target === null) {
    trayReserveHeight = 0
    return Promise.resolve(true)
  }

  trayReservePromise = waitForTrayGeometry(target, baselineBottom)
    .then(() => token === trayReserveToken)
    .finally(() => {
      if (token === trayReserveToken) trayReservePromise = null
    })

  syncSendState()
  return trayReservePromise
}

/** 取消正在等待的托盘预留（切形态/清空时） */
function cancelTrayReserve(): void {
  trayReserveToken += 1
  trayReservePromise = null
  trayReserveHeight = 0
}

/** 当前发送按钮是不是「停止」形态，避免每次输入都重写 innerHTML */
let sendIconIsStop = false

function syncSendState(): void {
  if (editing) {
    sendButton.disabled = true
    attachButton.disabled =
      editSubmitting || attachPicking || attachments.length >= 20
    attachButton.title =
      attachments.length >= 20 ? t('quick.attachLimit') : t('quick.attach')
    attachButton.setAttribute('aria-label', attachButton.title)
    // 修改消息暂时不支持终端占位卡片，避免走编辑提交的附件解析
    appButton.disabled = true
    appButton.title = t('quick.appApply')
    appButton.setAttribute('aria-label', appButton.title)
    syncEditButtonState()
    return
  }

  if (busy !== sendIconIsStop) {
    sendIconIsStop = busy
    sendButton.innerHTML = busy ? STOP_ICON : SEND_ICON
  }

  const key = busy ? 'quick.stop' : 'quick.send'
  sendButton.setAttribute('title', t(key))
  sendButton.setAttribute('aria-label', t(key))

  // 生成中：发送按钮就是停止按钮，始终可点
  // 空闲时：没有文字也没有附件、或正在加载历史对话就禁用
  const hasAttachmentError = attachments.some(
    (attachment) => !attachment.terminal && attachment.status === 'error',
  )
  sendButton.disabled =
    historyLoading ||
    Date.now() < attachmentSendBlockedUntil ||
    (!busy && hasAttachmentError) ||
    (!busy && input.value.trim().length === 0 && attachments.length === 0)

  attachButton.disabled =
    busy || stopping || historyLoading || attachPicking || attachments.length >= 20
  attachButton.title =
    attachments.length >= 20 ? t('quick.attachLimit') : t('quick.attach')
  attachButton.setAttribute('aria-label', attachButton.title)
  appButton.disabled =
    busy ||
    stopping ||
    historyLoading ||
    // 列表已经打开时保持可点，用来再次点击关闭；只有“等待出列表”的阶段禁用
    (terminalPanelLoading && !terminalPanelOpen) ||
    trayReservePromise !== null
  appButton.title = t('quick.appApply')
  appButton.setAttribute('aria-label', appButton.title)
}

function syncEditButtonState(): void {
  if (!editing) {
    modifyEditButton.disabled = true
    return
  }
  const hasText = input.value.trim().length > 0
  const hasAttachment = attachments.length > 0
  const blocked =
    attachments.some(
      (attachment) => attachment.status === 'error' || attachment.status === 'uploading',
    ) || editSubmitting
  modifyEditButton.disabled = !hasText && !hasAttachment ? true : blocked
  cancelEditButton.disabled = editSubmitting
}

/**
 * 把光标放回输入框。
 *
 * 只在窗口本身是前台时生效 —— 面板在后台（比如回答流着的时候用户切走了）
 * 不应该把焦点抢回来。
 */
function focusInput(): void {
  if (!document.hasFocus()) return
  input.focus({ preventScroll: true })
}

/**
 * 面板刚被唤出时，系统焦点可能晚于界面事件到达。
 * 这里在短时间内重试几次，等窗口真正成为前台后把光标落到输入框。
 */
let showFocusTimer: number | undefined
let showFocusAttempts = 0

function focusInputAfterShow(): void {
  if (showFocusTimer !== undefined) {
    window.clearTimeout(showFocusTimer)
    showFocusTimer = undefined
  }
  showFocusAttempts = 0

  const tick = (): void => {
    showFocusTimer = undefined
    input.focus({ preventScroll: true })
    const ready = document.hasFocus() && document.activeElement === input
    if (ready || showFocusAttempts >= 16) return
    showFocusAttempts += 1
    showFocusTimer = window.setTimeout(tick, 50)
  }

  tick()
}

function isPressed(element: Element | null): boolean {
  return element?.getAttribute('aria-pressed') === 'true'
}

function togglePressed(element: Element | null): void {
  element?.setAttribute('aria-pressed', String(!isPressed(element)))
}

// ── 上传附件 ──────────────────────────────────────────────────

function attachmentMeta(attachment: AttachmentInfo): string {
  if (attachment.terminal || attachment.terminalStyle) return t('quick.terminalCardFormat')
  const label = attachment.ext ? attachment.ext.toLowerCase() : 'file'
  return `${label} ${formatAttachmentSize(attachment.size)}`
}

function attachmentFailureText(attachment: AttachmentInfo): string {
  let raw = (attachment.error || '').trim()
  if (attachment.name && raw.startsWith(attachment.name)) {
    raw = raw.slice(attachment.name.length).trim()
  }
  if (/未提取|无法提取|no text/i.test(raw)) return t('quick.attachNoText')
  if (/上传失败|upload/i.test(raw)) return t('quick.attachUploadFailed')
  if (/解析失败|parse|FILE_PARSE|FILE_OVER_SIZE|file.*fail/i.test(raw)) {
    return t('quick.attachParseFailed')
  }
  return raw || t('quick.attachParseFailed')
}

function attachmentStatusText(attachment: AttachmentInfo): string {
  if (attachment.terminal || attachment.terminalStyle) return t('quick.terminalCardFormat')
  if (attachment.status === 'error') return attachmentFailureText(attachment)
  if (attachment.status === 'uploading' || attachment.status === 'parsing') {
    return t('quick.attachUploading')
  }
  return attachmentMeta(attachment)
}

function attachmentIconType(attachment: AttachmentInfo): keyof typeof FILE_ICONS {
  if (attachment.terminal || attachment.terminalStyle) return 'terminal'
  const ext = attachment.ext.toLowerCase()
  if (ext === 'pdf') return 'pdf'
  if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') return 'sheet'
  if (ext === 'ppt' || ext === 'pptx') return 'presentation'
  return 'doc'
}

function makeAttachmentIcon(attachment: AttachmentInfo): HTMLElement {
  const icon = document.createElement('span')
  icon.className = 'attach-file-icon'
  icon.innerHTML = FILE_ICONS[attachmentIconType(attachment)]
  return icon
}

/** 上传失败卡片左侧的圆形箭头；和 DeepSeek 网页使用同一个路径 */
function makeRetryIcon(): HTMLElement {
  const icon = document.createElement('span')
  icon.className = 'attach-file-icon attach-retry-icon'
  icon.title = t('quick.attachRetry')
  icon.setAttribute('aria-label', t('quick.attachRetry'))
  icon.innerHTML = RETRY_ICON
  return icon
}

function makeImagePlaceholder(): HTMLElement {
  const icon = document.createElement('span')
  icon.className = 'attach-image-placeholder'
  icon.innerHTML = IMAGE_PLACEHOLDER_ICON
  return icon
}

function makeAttachmentThumb(attachment: AttachmentInfo): HTMLElement {
  const thumb = document.createElement('div')
  thumb.className = 'attach-thumb'
  const image = document.createElement('img')
  image.src = attachment.thumbnailUrl || ''
  image.alt = ''
  thumb.appendChild(image)
  return thumb
}

function applyImageWidth(card: HTMLElement, image: HTMLImageElement): void {
  const update = (): void => {
    if (!image.naturalWidth || !image.naturalHeight) return
    const width = Math.min(168, Math.max(56, Math.round((56 * image.naturalWidth) / image.naturalHeight)))
    card.style.width = `${width}px`
  }
  if (image.complete) update()
  else image.addEventListener('load', update, { once: true })
}

function makeAttachmentCard(attachment: AttachmentInfo, options: { removable?: boolean } = {}): HTMLElement {
  const card = document.createElement('div')
  card.className = 'attach-card'
  card.dataset.attachmentId = attachment.id
  if (attachment.terminal || attachment.terminalStyle) card.classList.add('is-terminal')
  const retryable =
    !editing && attachment.status === 'error' && attachment.retryable === true
  if (attachment.status === 'error') card.classList.add('is-error')
  if (retryable) {
    card.classList.add('is-retryable')
    card.title = t('quick.attachRetry')
  }
  if (attachment.status === 'uploading' || attachment.status === 'parsing') {
    card.classList.add('is-uploading')
  }

  if (attachment.kind === 'image') {
    card.classList.add('image-only')
    if (retryable) {
      card.classList.add('image-placeholder')
      card.appendChild(makeRetryIcon())
    } else if (attachment.thumbnailUrl && attachment.status !== 'error') {
      const thumb = makeAttachmentThumb(attachment)
      const image = thumb.querySelector('img') as HTMLImageElement
      image.addEventListener('error', () => {
        thumb.replaceWith(makeImagePlaceholder())
        card.classList.add('image-placeholder')
      }, { once: true })
      card.appendChild(thumb)
      applyImageWidth(card, image)
    } else {
      card.classList.add('image-placeholder')
      card.appendChild(makeImagePlaceholder())
    }
  } else {
    card.appendChild(retryable ? makeRetryIcon() : makeAttachmentIcon(attachment))
    const info = document.createElement('div')
    info.className = 'attach-info'
    const name = document.createElement('div')
    name.className = 'attach-name'
    name.textContent = attachment.name
    const meta = document.createElement('div')
    meta.className = 'attach-meta'
    meta.textContent = attachmentStatusText(attachment)
    info.append(name, meta)
    card.appendChild(info)
  }

  if (retryable && options.removable) {
    card.addEventListener('click', () => retryAttachment(attachment))
  }

  if (options.removable) {
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'attach-remove'
    remove.title = t('quick.attachRemove')
    remove.setAttribute('aria-label', t('quick.attachRemove'))
    remove.innerHTML = CLOSE_ICON
    remove.addEventListener('click', (event) => {
      event.stopPropagation()
      removeAttachment(attachment.id)
    })
    card.appendChild(remove)
  }
  return card
}

function makeMessageAttachmentCard(attachment: AttachmentInfo): HTMLElement {
  const card = document.createElement('button')
  card.type = 'button'
  card.className = 'msg-attachment'
  card.dataset.attachmentId = attachment.id
  if (attachment.terminal || attachment.terminalStyle) card.classList.add('is-terminal')
  if (attachment.terminalId) card.dataset.terminalId = attachment.terminalId
  const terminalSent =
    attachment.terminal && attachment.id
      ? terminalSentAttachments.get(attachment.id)
      : undefined
  const previewAttachment = terminalSent ?? attachment
  const clickable = previewAttachment.previewable && attachment.status !== 'error'
  if (attachment.status === 'error') card.classList.add('is-error')
  if (attachment.kind === 'image') {
    card.classList.add('image-only')
    if (attachment.thumbnailUrl && attachment.status !== 'error') {
      const thumb = makeAttachmentThumb(attachment)
      const image = thumb.querySelector('img') as HTMLImageElement
      image.addEventListener('error', () => {
        thumb.replaceWith(makeImagePlaceholder())
        card.classList.add('image-placeholder')
      }, { once: true })
      card.appendChild(thumb)
      applyImageWidth(card, image)
    } else {
      card.classList.add('image-placeholder')
      card.appendChild(makeImagePlaceholder())
    }
  } else {
    card.appendChild(makeAttachmentIcon(attachment))
    const info = document.createElement('div')
    info.className = 'attach-info'
    const name = document.createElement('div')
    name.className = 'attach-name'
    name.textContent = attachment.name
    const meta = document.createElement('div')
    meta.className = 'attach-meta'
    meta.textContent = attachmentStatusText(attachment)
    info.append(name, meta)
    card.appendChild(info)
  }
  if (clickable) {
    card.classList.add('previewable')
    if (terminalSent) card.dataset.terminalReady = '1'
    card.addEventListener('click', () => void openAttachmentPreview(previewAttachment))
  } else {
    card.disabled = true
  }
  return card
}

function buildSentAttachments(attachmentList: AttachmentInfo[]): HTMLElement | null {
  if (!attachmentList.length) return null
  const row = document.createElement('div')
  row.className = 'msg-attachments'
  for (const attachment of attachmentList) row.appendChild(makeMessageAttachmentCard(attachment))
  return row
}

let attachmentNoticeTimer = 0
let attachmentSendErrorTimer = 0
let attachmentSendBlockedUntil = 0
let attachmentStatusTimer = 0
/** 刚添加附件后继续轮询一段时间，等网页把“解析中/无法提取”最终状态写出来 */
let attachmentStatusUntil = 0

function showAttachmentNotice(message: string): void {
  attachmentNotice.textContent = message
  attachmentNotice.hidden = false
  autosize()
  window.clearTimeout(attachmentNoticeTimer)
  attachmentNoticeTimer = window.setTimeout(() => {
    attachmentNotice.hidden = true
    autosize()
  }, 4200)
}

function showAttachmentSendError(): void {
  attachmentSendErrorText.textContent = t('quick.attachResolveError')
  attachmentSendError.hidden = false
  attachmentSendBlockedUntil = Date.now() + 2000
  sendButton.disabled = true
  window.clearTimeout(attachmentSendErrorTimer)
  attachmentSendErrorTimer = window.setTimeout(() => {
    attachmentSendError.hidden = true
    attachmentSendBlockedUntil = 0
    syncSendState()
  }, 2000)
}

function renderAttachmentTray(): number | null {
  attachmentTray.replaceChildren()
  for (const attachment of attachments) {
    attachmentTray.appendChild(makeAttachmentCard(attachment, { removable: true }))
  }

  const visible = attachments.length > 0
  // 托盘已经显示后，实际托盘高度接管预留高度，避免 70+70 重复计算
  if (visible) trayReserveHeight = 0
  attachmentTray.hidden = !visible

  const target = autosize()
  syncSendState()
  return target
}

/** 主进程已经把窗口变透明：现在移除卡片、缩回基础高度，完成后恢复显示 */
function finishCollapseReveal(): void {
  if (!collapseRevealPending) return
  collapseRevealPending = false
  if (collapseRevealTimer !== undefined) {
    window.clearTimeout(collapseRevealTimer)
    collapseRevealTimer = undefined
  }

  const target = renderAttachmentTray()
  if (target === null) {
    window.ds?.finishQuickCollapse()
    return
  }
  void waitForWindowHeight(target).finally(() => window.ds?.finishQuickCollapse())
}

/** 请求主进程先把窗口变透明；收到 quick-collapse-start 后再真正重排 */
function beginCollapseReveal(): void {
  collapseRevealPending = true
  window.ds?.collapseQuickWindow()
  if (collapseRevealTimer !== undefined) window.clearTimeout(collapseRevealTimer)
  // 主进程异常时兜底，避免卡片一直留在界面上
  collapseRevealTimer = window.setTimeout(finishCollapseReveal, 200)
}

function scheduleAttachmentStatusPoll(): void {
  if (attachmentStatusTimer) return
  const tick = async (): Promise<void> => {
    attachmentStatusTimer = 0
    const waiting =
      attachments.some(
        (attachment) =>
          !attachment.terminal &&
          (attachment.status === 'uploading' || attachment.status === 'parsing'),
      ) || Date.now() < attachmentStatusUntil
    if (!waiting) return
    /*
     * 终端卡片是本地占位，主进程 pending 里没有它，必须排除在状态查询之外。
     * 编辑模式保留它来维持下标对齐，但下面合并时会跳过。
     */
    const ids = attachments
      .filter((attachment) => editing || !attachment.terminal)
      .map((attachment) => attachment.id)
    const updates = editing
      ? await window.ds?.getEditAttachmentStatuses(ids)
      : await window.ds?.getAttachmentStatuses(ids)
    if (!updates?.length) {
      attachmentStatusTimer = window.setTimeout(tick, 600)
      return
    }
    const byId = new Map(updates.map((update) => [update.id, update]))
    let changed = false
    attachments = attachments.map((attachment) => {
      // 终端卡片不会失败，也不参与上传状态
      if (attachment.terminal) return attachment
      const update = byId.get(attachment.id)
      if (!update) return attachment
      if (
        attachment.status === update.status &&
        attachment.error === update.error &&
        attachment.retryable === update.retryable
      ) {
        return attachment
      }
      changed = true
      return {
        ...attachment,
        status: update.status,
        error: update.error,
        retryable: update.retryable,
      }
    })
    // 状态没变时绝不重建卡片，否则鼠标悬浮会被 500ms 轮询打断
    if (changed) renderAttachmentTray()
    const stillWaiting =
      attachments.some(
        (attachment) =>
          !attachment.terminal &&
          (attachment.status === 'uploading' || attachment.status === 'parsing'),
      ) || Date.now() < attachmentStatusUntil
    if (stillWaiting) attachmentStatusTimer = window.setTimeout(tick, 500)
  }
  attachmentStatusTimer = window.setTimeout(() => void tick(), 400)
}

function retryAttachment(attachment: AttachmentInfo): void {
  if (editing) return
  if (attachment.status !== 'error' || !attachment.retryable) return
  attachment.status = 'uploading'
  attachment.error = undefined
  attachment.retryable = undefined
  attachmentStatusUntil = Date.now() + 30_000
  renderAttachmentTray()
  scheduleAttachmentStatusPoll()
  void window.ds?.retryAttachment(attachment.id)
}

function removeAttachment(id: string): void {
  const index = attachments.findIndex((attachment) => attachment.id === id)
  if (index < 0) return
  const removing = attachments[index]
  if (removing?.terminal && typeof removing.terminalId === 'string') {
    window.ds?.removeTerminalSnapshot(removing.terminalId)
  }
  if (editing) {
    void window.ds?.removeEditAttachment(id, index)
    editExistingIds.delete(id)
  } else {
    void window.ds?.removeAttachment(id)
  }

  const wasLast = attachments.length === 1
  attachments = attachments.filter((attachment) => attachment.id !== id)
  if (activeAttachmentId === id) closeAttachmentPanel()

  if (wasLast && mode === 'empty') {
    /*
     * 原生窗口缩小会出现“先缩高度、再移位置”的分步中间态。
     * 主进程先把窗口变透明；渲染层在透明期间移除卡片并缩回基础高度，
     * 完成后主进程立即恢复透明度。没有过渡动画。
     */
    beginCollapseReveal()
    return
  }

  renderAttachmentTray()
}

function clearAttachments(): void {
  cancelTrayReserve()
  terminalRequestToken += 1
  terminalPanelLoading = false
  resetTerminalPanelUi()
  for (const attachment of attachments) {
    if (attachment.terminal && typeof attachment.terminalId === 'string') {
      window.ds?.removeTerminalSnapshot(attachment.terminalId)
    }
  }
  attachments = []
  pendingSubmission = null
  attachmentStatusUntil = 0
  attachmentNotice.hidden = true
  attachmentSendError.hidden = true
  attachmentTray.replaceChildren()
  attachmentTray.hidden = true
  closeAttachmentPanel()
  autosize()
  syncSendState()
}

async function appendAcceptedAttachments(
  result: AttachmentPickResult,
  notifyRejected: boolean,
): Promise<void> {
  const remaining = Math.max(0, 20 - attachments.length)
  const accepted = result.attachments.slice(0, remaining)
  attachments.push(...accepted)
  if (accepted.length) window.ds?.prepareAttachments(accepted.map((attachment) => attachment.id))
  if (notifyRejected && (result.rejected.length || result.attachments.length > accepted.length)) {
    const count = result.rejected.length + Math.max(0, result.attachments.length - accepted.length)
    showAttachmentNotice(t('quick.attachRejected', { n: count }))
  }
  if (!accepted.length) return

  // 先撑高窗口，再显示托盘；期间附件上传已经在后台开始
  await reserveTraySpaceIfNeeded()
  if (!accepted.some((item) => attachments.some((attachment) => attachment.id === item.id))) {
    return
  }
  attachmentStatusUntil = Date.now() + 30_000
  renderAttachmentTray()
  scheduleAttachmentStatusPoll()
}

async function pickAttachments(): Promise<void> {
  if (attachPicking || busy || stopping || historyLoading) return
  if (attachments.length >= 20) {
    showAttachmentNotice(t('quick.attachLimit'))
    return
  }
  attachPicking = true
  syncSendState()
  try {
    const result = await window.ds?.pickAttachments()
    if (!result) return
    if (result.error) {
      showAttachmentNotice(result.error)
      return
    }
    await appendAcceptedAttachments(result, true)
  } finally {
    attachPicking = false
    syncSendState()
  }
}

/**
 * 点击终端按钮只在托盘里放一张占位卡片。
 * 真正的 Terminal 内容在用户点发送时才读取、生成 md 并上传。
 */
function terminalAttachmentFor(windowId: string): AttachmentInfo | undefined {
  return attachments.find(
    (attachment) => attachment.terminal && attachment.terminalId === windowId,
  )
}

function addTerminalCard(windowInfo: TerminalWindowInfo): boolean {
  // 设计稿：终端窗口卡片数量不设上限，这里不套用普通附件的 20 个限制
  if (terminalAttachmentFor(windowInfo.id)) return false

  attachments.unshift({
    id: `terminal-draft-${crypto.randomUUID()}`,
    name: windowInfo.name || t('quick.terminalCardName'),
    size: 0,
    ext: 'md',
    kind: 'text',
    previewable: false,
    status: 'ready',
    terminal: true,
    terminalId: windowInfo.id,
  })

  // 先让主进程建好本地空 md；内容抓到后会覆盖这个文件
  void window.ds?.createTerminalSnapshot(
    windowInfo.id,
    windowInfo.name || t('quick.terminalCardName'),
  )

  // 托盘第一次出现：先撑高窗口，再放卡片
  void (async () => {
    await reserveTraySpaceIfNeeded()
    if (!terminalAttachmentFor(windowInfo.id)) return
    renderAttachmentTray()
  })()
  return true
}

/**
 * 应用按钮：每次点击都重新枚举终端窗口，列表名称是本次打开的快照。
 * 列表显示后不再跟随 Terminal 标题变化更新。
 */
async function handleAppApply(): Promise<void> {
  if (terminalPanelOpen) {
    closeTerminalPanel()
    focusInput()
    return
  }
  if (editing || editSubmitting || busy || stopping || historyLoading) return

  /*
   * 历史列表可能正开着。先只改本地状态，不通知主进程：
   * - 如果接下来打开终端列表，主进程会把同一个独立窗口直接切成终端内容；
   * - 如果只有一个终端、直接加卡片，再通知主进程把历史列表收起来。
   */
  const hadHistory = historyOpen
  if (historyOpen) applyHistoryPanel(false)

  const token = ++terminalRequestToken
  terminalPanelLoading = true
  setAppPanelPressed(true)
  syncSendState()

  /*
   * 每次打开都重新枚举，不使用上一次的名称缓存。
   * 枚举很快时直接显示最终列表；超过 40ms 还没回来就先打开“加载中”，
   * 拿到结果后渲染一次名称，之后冻结。
   */
  let loadingShown = false
  let loadingTimer: number | undefined
  loadingTimer = window.setTimeout(() => {
    loadingTimer = undefined
    if (token !== terminalRequestToken || !terminalPanelLoading) return
    loadingShown = true
    openTerminalPanel(true)
  }, 40)

  let result: TerminalWindowListResult | null = null
  try {
    result = (await window.ds?.listTerminalWindows()) ?? null
  } catch {
    result = null
  }

  if (loadingTimer !== undefined) {
    window.clearTimeout(loadingTimer)
    loadingTimer = undefined
  }
  if (token !== terminalRequestToken) return
  terminalPanelLoading = false
  syncSendState()

  if (!result) {
    terminalWindows = []
    terminalError = t('quick.terminalFailed')
    openTerminalPanel()
    return
  }

  terminalWindows = result.windows
  terminalError =
    result.error && result.error !== 'not-running'
      ? result.error === 'permission'
        ? t('quick.terminalPermission')
        : t('quick.terminalFailed')
      : null
  updateTerminalCardNames(terminalWindows)

  /*
   * 只有一个窗口、且 loading 还没出现：保持原来的直接加卡片，不弹列表。
   * 如果 loading 已经出现，就用这次枚举的结果渲染成一行列表，避免闪现后消失。
   */
  if (
    !loadingShown &&
    !terminalError &&
    terminalWindows.length === 1 &&
    !terminalAttachmentFor(terminalWindows[0].id)
  ) {
    setAppPanelPressed(false)
    if (hadHistory) window.ds?.toggleQuickHistory(false)
    addTerminalCard(terminalWindows[0])
    return
  }

  // 本次打开的最终快照；列表打开后会每 1.5 秒刷新名称/新增/减少
  openTerminalPanel()
  if (!terminalError) startTerminalPolling()
}

// ── 历史对话弹框 ─────────────────────────────────────────────

/** 把弹框贴到输入框正上方（输入框高度变化时也要重新算） */
/** 底部渐隐蒙层：底边贴住输入框顶部，输入框长高时跟着上移 */
function placeMessagesFade(): void {
  const appRect = app.getBoundingClientRect()
  const composerRect = composer.getBoundingClientRect()
  const appBottom = appRect.top + app.clientTop + app.clientHeight
  // 渐变层底边贴在「消息内容」和输入区外框的交接位置。
  messagesFade.style.bottom = `${Math.round(appBottom - composerRect.top)}px`
}

function listAnchor(button: HTMLElement): QuickListAnchor {
  const rect = button.getBoundingClientRect()
  return {
    centerX: rect.left + rect.width / 2,
    top: rect.top,
  }
}

/** 快捷窗口尺寸变化时，让独立列表继续贴住对应按钮 */
function syncListAnchor(): void {
  if (historyOpen) window.ds?.updateQuickListAnchor(listAnchor(historyButton))
  else if (terminalPanelOpen) window.ds?.updateQuickListAnchor(listAnchor(appButton))
}

function applyHistoryPanel(open: boolean): void {
  if (open === historyOpen) return
  historyOpen = open
  historyButton.setAttribute('aria-pressed', String(open))
}

/** 点「历史」胶囊：列表由独立窗口显示，快捷窗口尺寸不变 */
function requestHistoryToggle(selectFirst = false): void {
  if (historyOpen) {
    applyHistoryPanel(false)
    window.ds?.toggleQuickHistory(false)
    return
  }
  if (busy || stopping || historyLoading || editing) return

  // 终端列表开着时直接切内容，不先隐藏再出现
  if (terminalPanelOpen || terminalPanelLoading) {
    terminalPanelOpen = false
    terminalPanelLoading = false
    terminalRequestToken += 1
    stopTerminalPolling()
    setAppPanelPressed(false)
    syncSendState()
  }

  // 先给按钮按下反馈；主进程确认后还会再推一次 history-panel
  applyHistoryPanel(true)
  window.ds?.toggleQuickHistory(true, {
    anchor: listAnchor(historyButton),
    selectFirst,
  })
  focusInput()
}

// ── 终端窗口列表（独立窗口） ─────────────────────────────────

function setAppPanelPressed(pressed: boolean): void {
  appButton.setAttribute('aria-pressed', String(pressed))
}

function terminalAttachedIds(): string[] {
  return attachments
    .filter(
      (attachment): attachment is AttachmentInfo & { terminalId: string } =>
        attachment.terminal === true && typeof attachment.terminalId === 'string',
    )
    .map((attachment) => attachment.terminalId)
}

/** 名称放在后台异步更新，卡片状态/宽度不受影响 */
function updateTerminalCardNames(windows: TerminalWindowInfo[]): void {
  const names = new Map(windows.map((windowInfo) => [windowInfo.id, windowInfo.name]))
  let changed = false

  attachments = attachments.map((attachment) => {
    if (!attachment.terminal || !attachment.terminalId) return attachment
    const name = names.get(attachment.terminalId)
    if (!name || name === attachment.name) return attachment
    changed = true
    return { ...attachment, name }
  })

  if (!changed) return
  for (const attachment of attachments) {
    if (!attachment.terminal) continue
    const card = Array.from(attachmentTray.children).find(
      (child) => (child as HTMLElement).dataset.attachmentId === attachment.id,
    ) as HTMLElement | undefined
    const name = card?.querySelector('.attach-name') as HTMLElement | null
    if (name) name.textContent = attachment.name
  }
}

function stopTerminalPolling(): void {
  terminalPollToken += 1
  if (terminalPollTimer !== undefined) {
    window.clearInterval(terminalPollTimer)
    terminalPollTimer = undefined
  }
  terminalPollInFlight = false
}

async function pollTerminalWindows(token: number): Promise<void> {
  if (token !== terminalPollToken || !terminalPanelOpen || !document.hasFocus()) return
  if (terminalPollInFlight) return

  terminalPollInFlight = true
  let result: TerminalWindowListResult | null = null
  try {
    result = (await window.ds?.listTerminalWindows()) ?? null
  } catch {
    result = null
  } finally {
    terminalPollInFlight = false
  }

  if (token !== terminalPollToken || !terminalPanelOpen || !document.hasFocus()) return

  if (!result) {
    // 单次扫描失败不清空已有列表，避免误报全部关闭
    stopTerminalPolling()
    return
  }

  if (result.error === 'permission' || result.error === 'failed') {
    terminalWindows = []
    terminalError =
      result.error === 'permission'
        ? t('quick.terminalPermission')
        : t('quick.terminalFailed')
    window.ds?.updateQuickTerminalList({
      windows: [],
      error: terminalError,
      attachedIds: terminalAttachedIds(),
    })
    stopTerminalPolling()
    return
  }

  terminalWindows = result.windows
  terminalError = null

  updateTerminalCardNames(terminalWindows)
  window.ds?.updateQuickTerminalList({
    windows: terminalWindows,
    error: null,
    attachedIds: terminalAttachedIds(),
  })
}

function startTerminalPolling(): void {
  stopTerminalPolling()
  if (!terminalPanelOpen) return
  const token = terminalPollToken
  terminalPollTimer = window.setInterval(() => {
    void pollTerminalWindows(token)
  }, 1500)
}

function openTerminalPanel(loading = false): void {
  terminalPanelOpen = true
  setAppPanelPressed(true)
  syncSendState()
  window.ds?.toggleQuickTerminalPanel(true, {
    anchor: listAnchor(appButton),
    // 加载阶段不显示上一次的快照，避免旧名称短暂出现
    windows: loading ? [] : terminalWindows,
    error: loading ? null : terminalError,
    loading,
    attachedIds: terminalAttachedIds(),
  })
}

function closeTerminalPanel(): void {
  if (!terminalPanelOpen) return
  terminalPanelOpen = false
  terminalPanelLoading = false
  terminalRequestToken += 1
  stopTerminalPolling()
  setAppPanelPressed(false)
  syncSendState()
  window.ds?.toggleQuickTerminalPanel(false)
}

function resetTerminalPanelUi(): void {
  terminalPanelOpen = false
  terminalPanelLoading = false
  terminalRequestToken += 1
  stopTerminalPolling()
  // 不在关闭后保留名称，下一次打开重新枚举最新标题
  terminalWindows = []
  terminalError = null
  setAppPanelPressed(false)
  syncSendState()
}

/** 列表里点了加号 / 减号：只改本地卡片，列表已经由主进程收起 */
function toggleTerminalFromList(id: string): void {
  const windowInfo =
    terminalWindows.find((item) => item.id === id) ?? {
      id,
      name: t('quick.terminalCardName'),
    }
  const existing = terminalAttachmentFor(id)
  terminalPanelOpen = false
  terminalPanelLoading = false
  // 取消可能还在后台刷新的枚举，避免列表刚消失又被迟到的结果打开
  terminalRequestToken += 1
  stopTerminalPolling()
  setAppPanelPressed(false)
  syncSendState()
  if (existing) removeAttachment(existing.id)
  else addTerminalCard(windowInfo)
  focusInput()
}

// ── 消息渲染 ──────────────────────────────────────────────────

/** 距离底部 4px 以内算「已经在底部」 */
const BOTTOM_EPSILON = 4

/**
 * 消息内容的底边（不含 messagesTail 补位）在滚动坐标系里的位置。
 * 用 rect 而不是 scrollHeight —— 内容比视口短时 scrollHeight 会被夹到视口高度。
 */
function contentBottom(): number {
  const containerTop = messages.getBoundingClientRect().top
  return messagesInner.getBoundingClientRect().bottom - containerTop + messages.scrollTop
}

function isAtBottom(): boolean {
  return contentBottom() - (messages.scrollTop + messages.clientHeight) <= BOTTOM_EPSILON
}

/**
 * 程序触发的平滑滚动期间先别让「滚动到底部」按钮冒出来：
 * 用户点按钮时它应该立刻消失，而不是跟着滚到底部才消失；
 * 新消息往上滚的动画过程中也不应该闪一下。
 */
let suppressScrollButton = false
let suppressScrollTimer: number | undefined

function suppressScrollButtonDuringAnimation(): void {
  suppressScrollButton = true
  scrollBottomButton.classList.remove('show')
  if (suppressScrollTimer) window.clearTimeout(suppressScrollTimer)
  // scrollend 没触发时兜底（smooth 滚动一般 300–500ms）
  suppressScrollTimer = window.setTimeout(() => {
    suppressScrollButton = false
    suppressScrollTimer = undefined
    updateScrollButton()
  }, 1200)
}

/** 设计稿（优化内容展示）：不在底部时浮出「滚动到底部」按钮。
 * 生成文字时**不自动跟随**，所以新内容长出来之后这个按钮会重新出现。
 */
function updateScrollButton(): void {
  if (suppressScrollButton || messages.classList.contains('thinking-locked')) {
    scrollBottomButton.classList.remove('show')
    return
  }
  const scrollable = contentBottom() - messages.clientHeight > 8
  scrollBottomButton.classList.toggle('show', mode === 'content' && scrollable && !isAtBottom())
}

/**
 * 把刚发出的用户消息顶到「顶栏下方 10px」。
 *
 * 超过 5 行的用户气泡只保留最后 5 行：
 * - 无附件：整体向上滚动，气泡上方滚出可视区，用户仍可向上滚动看全；
 * - 有附件：附件保持在可视区，只把文字气泡限制到 5 行并滚到末尾。
 *
 * 内容底部不够长时，光滚动是到不了那个位置的（滚动会夹在底部），
 * 所以先用 messagesTail 在下面补足一段空白，回答结束再收回。
 *
 * animate：第二条及以后的消息，先让气泡出现在可视区底部，再平滑滚上去，
 * 避免内容一下子「跳」到顶部。
 */
function alignMessageToTop(group: HTMLElement, animate: boolean): void {
  messagesTail.style.height = '0px'

  const bubble = group.querySelector('.bubble') as HTMLElement | null
  const hasAttachments = !!group.querySelector('.msg-attachments')
  let clippedTargetTop: number | null = null

  if (bubble) {
    // 先恢复自然高度，避免上一次裁剪影响本次测量
    bubble.style.maxHeight = ''
    bubble.style.overflowY = ''
    bubble.style.overscrollBehavior = ''
    bubble.scrollTop = 0

    const style = getComputedStyle(bubble)
    const lineHeight = parseFloat(style.lineHeight) || USER_BUBBLE_LINE_HEIGHT
    const paddingTop = parseFloat(style.paddingTop) || 0
    const paddingBottom = parseFloat(style.paddingBottom) || 0
    const contentHeight = bubble.clientHeight - paddingTop - paddingBottom
    const visibleHeight = lineHeight * USER_BUBBLE_VISIBLE_LINES

    if (contentHeight > visibleHeight + 1) {
      if (hasAttachments) {
        const maxHeight = visibleHeight + paddingTop + paddingBottom
        bubble.style.maxHeight = `${maxHeight}px`
        bubble.style.overflowY = 'auto'
        bubble.style.overscrollBehavior = 'contain'
        bubble.scrollTop = bubble.scrollHeight
      } else {
        const bubbleTop =
          bubble.getBoundingClientRect().top - messages.getBoundingClientRect().top + messages.scrollTop
        const offset = bubble.clientHeight - (visibleHeight + paddingBottom)
        clippedTargetTop = bubbleTop + offset - CLIPPED_BUBBLE_TOP_ANCHOR
      }
    }
  }

  const groupTop =
    group.getBoundingClientRect().top - messages.getBoundingClientRect().top + messages.scrollTop
  const target = Math.max(0, clippedTargetTop ?? groupTop - MESSAGE_TOP_ANCHOR)
  const needed = target + messages.clientHeight - contentBottom()
  if (needed > 0) messagesTail.style.height = `${needed + TAIL_SLACK}px`

  if (!animate) {
    // 空态发出的第一条：窗口还在展开，直接落位即可
    messages.scrollTop = target
    return
  }

  // 新消息先出现在内容底部（视口最下方），下一帧再平滑滚到顶部
  suppressScrollButtonDuringAnimation()
  messages.scrollTop = Math.max(0, contentBottom() - messages.clientHeight)
  requestAnimationFrame(() => {
    messages.scrollTo({ top: target, behavior: 'smooth' })
  })
}

function scheduleSendAlign(group: HTMLElement): void {
  sendAlignGroup = group
  if (sendAlignTimer) window.clearTimeout(sendAlignTimer)
  sendAlignTimer = window.setTimeout(() => {
    sendAlignTimer = undefined
    realignSendGroup()
    sendAlignGroup = null
  }, 600)
}

function realignSendGroup(): void {
  const group = sendAlignGroup
  if (!group || !group.isConnected || mode !== 'content') return
  // 思考已经开始并锁住外层滚动时，不再移动用户气泡，避免把思考模块顶走
  if (messages.classList.contains('thinking-locked')) return
  alignMessageToTop(group, false)
  updateScrollButton()
}

function clearSendAlign(): void {
  if (sendAlignTimer) {
    window.clearTimeout(sendAlignTimer)
    sendAlignTimer = undefined
  }
  sendAlignGroup = null
}

/** 实时思考正文的高度上限；下方空间不够时自动收缩，不移动标题位置 */
const LIVE_THINK_BODY_MAX_HEIGHT = 200
const LIVE_THINK_BODY_MIN_HEIGHT = 80
const THINK_BLOCK_BOTTOM_GAP = 10

/**
 * 不滚动标题，只在当前位置向下展开思考正文：
 * 可用空间不足 200px 时收缩到剩余高度，避免把标题顶走或让内容落到视口外。
 */
function fitLiveThinkingBody(block: HTMLElement): void {
  const body = block.querySelector('.think-body') as HTMLElement | null
  if (!body) return
  const messagesBottom = messages.getBoundingClientRect().bottom
  const bodyTop = body.getBoundingClientRect().top
  const available = Math.floor(messagesBottom - bodyTop - THINK_BLOCK_BOTTOM_GAP)
  const height = Math.max(
    LIVE_THINK_BODY_MIN_HEIGHT,
    Math.min(LIVE_THINK_BODY_MAX_HEIGHT, available),
  )
  body.style.height = `${height}px`
}


/** 滚动条本身已经到底（包含 messagesTail 补位） */
function isAtRawBottom(): boolean {
  return messages.scrollTop + messages.clientHeight >= messages.scrollHeight - 2
}

/**
 * 用户已经滚到最底部时，把补位空间收掉。
 * 否则用户会把最后一条回答底部和输入框之间的空白一路滑出来，
 * 看起来像还能继续往下滚。
 */
function collapseTailAtBottom(): void {
  if (busy || streamingBody) return
  if (!messagesTail.offsetHeight) return
  if (!isAtRawBottom()) return
  messagesTail.style.height = '0px'
  updateScrollButton()
}

/**
 * 回答结束：尽量收回补位空间。
 *
 * 只收到「不会让当前视图被夹走」的程度 —— 如果回答很短、内容底部撑不满视口，
 * 全部收回会让浏览器把 scrollTop 夹到新的最大值，用户刚顶到上面的消息会往下跳。
 * 留刚好够的那一点点空白，视图就保持不动。
 * 但如果用户本来就在最底部，就必须直接收回，不能留下可继续下滑的空白。
 */
function releaseTail(): void {
  if (isAtRawBottom()) {
    messagesTail.style.height = '0px'
    return
  }
  const keep = messages.scrollTop + messages.clientHeight - contentBottom()
  messagesTail.style.height = `${Math.max(0, keep)}px`
}

function makeCopyButton(read: () => string): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'copy-btn'
  button.title = t('quick.copy')
  button.setAttribute('aria-label', t('quick.copy'))
  button.innerHTML = COPY_ICON
  button.addEventListener('click', () => void copyText(read(), button))
  return button
}

function makeEditButton(group: HTMLElement): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'msg-edit-btn'
  button.title = t('quick.editMessage')
  button.setAttribute('aria-label', t('quick.editMessage'))
  button.innerHTML = EDIT_ICON
  button.addEventListener('click', () => void startEdit(group))
  return button
}

function makeRegenerateButton(group: HTMLElement): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'msg-regen-btn'
  button.title = t('quick.regenerate')
  button.setAttribute('aria-label', t('quick.regenerate'))
  button.innerHTML = REGENERATE_ICON
  button.addEventListener('click', () => regenerateAnswer(group))
  return button
}

async function copyText(text: string, button: HTMLButtonElement): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    // file:// 下 clipboard API 偶尔不可用，退回老办法
    const scratch = document.createElement('textarea')
    scratch.value = text
    scratch.style.position = 'fixed'
    scratch.style.opacity = '0'
    document.body.appendChild(scratch)
    scratch.select()
    document.execCommand('copy')
    scratch.remove()
  }

  // 设计稿：复制完成后按钮变成「完成」图标，2 秒后复原
  button.classList.add('done')
  button.innerHTML = DONE_ICON
  window.setTimeout(() => {
    button.classList.remove('done')
    button.innerHTML = COPY_ICON
  }, 2000)

  // 复制完把光标还给输入框
  focusInput()
}

function searchSiteLogo(source: SearchSource): HTMLElement {
  const logo = document.createElement('span')
  logo.className = 'site-logo'
  logo.textContent = (source.siteName || '?').slice(0, 1)

  if (/^https:\/\/cdn\.deepseek\.com\//i.test(source.siteIcon)) {
    const image = document.createElement('img')
    image.src = source.siteIcon
    image.alt = ''
    image.loading = 'lazy'
    image.referrerPolicy = 'no-referrer'
    image.addEventListener('error', () => image.remove())
    logo.appendChild(image)
  }
  return logo
}

function searchSiteLogos(sources: SearchSource[]): HTMLElement {
  const wrap = document.createElement('span')
  wrap.className = 'site-logos'
  for (const source of sources.slice(0, 4)) wrap.appendChild(searchSiteLogo(source))
  return wrap
}

function formatSearchDate(seconds: number): string {
  if (!seconds) return ''
  const date = new Date(seconds * 1000)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}/${month}/${day}`
}

function cleanSearchSnippet(text: string): string {
  return text.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()
}

function removeSearchUi(group: HTMLElement): void {
  for (const element of Array.from(group.querySelectorAll('.search-top, .search-pill'))) {
    element.remove()
  }
}

/**
 * 在回答组里增删顶部搜索胶囊时，保持回答正文在屏幕上的位置不变。
 * 否则回答结束补拉搜索结果时，顶部胶囊突然出现，会把整段回答往下推。
 *
 * 但如果这一轮的用户气泡还在可视区里，就不能通过改滚动位置来补偿：
 * 那会把用户气泡一起往上/下顶走。此时保持用户气泡不动，让回答自己顺延。
 */
function withStableAnswerPosition(group: HTMLElement, mutate: () => void): void {
  if (!group.isConnected) {
    mutate()
    return
  }
  const userGroup = group.previousElementSibling as HTMLElement | null
  const userBubble =
    userGroup?.classList.contains('msg-group-user')
      ? (userGroup.querySelector('.bubble') as HTMLElement | null)
      : null
  if (userBubble) {
    const messagesRect = messages.getBoundingClientRect()
    const bubbleRect = userBubble.getBoundingClientRect()
    if (bubbleRect.bottom > messagesRect.top + 1 && bubbleRect.top < messagesRect.bottom) {
      mutate()
      return
    }
  }
  const anchor = (group.querySelector('.msg-ai') ?? group) as HTMLElement
  const before = anchor.getBoundingClientRect().top
  mutate()
  const after = anchor.getBoundingClientRect().top
  const delta = after - before
  if (Math.abs(delta) > 0.5) messages.scrollTop += delta
}

function renderSearchTopContent(
  top: HTMLButtonElement,
  info: SearchInfo,
  sources: SearchSource[],
): void {
  const icon = document.createElement('span')
  icon.className = 'search-icon'
  icon.innerHTML = SEARCH_ICON
  const label = document.createElement('span')
  label.className = 'search-top-label'
  label.textContent = t('quick.searchCount', { n: info.count })
  top.replaceChildren(icon, label, searchSiteLogos(sources))
}

/** 给一条 AI 回答挂上顶部搜索入口和底部搜索胶囊 */
/** 摘要只有数量和图标，先合成一份临时 SearchInfo，详情回来后原地更新 */
function searchInfoFromSummary(summary: SearchSummary): SearchInfo {
  return {
    count: summary.count,
    sources: summary.icons.map((icon, index) => {
      const match = icon.match(/\/site-icons\/([^/?#]+)/i)
      const siteName = match ? match[1].split('.')[0] : ''
      return {
        url: '',
        title: '',
        snippet: '',
        citeIndex: index + 1,
        publishedAt: 0,
        siteIcon: icon,
        siteName,
      }
    }),
  }
}

function thinkingSearchInfo(search: ThinkingSearch): SearchInfo {
  return search.info ?? searchInfoFromSummary({ count: search.count, icons: search.icons })
}

/**
 * 底部聚合搜索的兜底：
 * 实时阶段网页底部的「N 个网页」有时晚于正文出现，先按思考块里的
 * 搜索片段拼一个摘要，保证胶囊不会完全不显示；拿到网页真实数量后再更新。
 */
function aggregateFromThinking(thinking: ThinkingInfo): ThinkingSearch | null {
  const searches = thinking.segments.filter(
    (segment): segment is ThinkingSearchSegment => segment.kind === 'search',
  )
  if (!searches.length) return null

  const allSources: SearchSource[] = []
  for (const search of searches) {
    if (search.info) allSources.push(...search.info.sources)
  }
  if (allSources.length) {
    const seen = new Set<string>()
    const sources: SearchSource[] = []
    for (const source of allSources) {
      if (!source.url || seen.has(source.url)) continue
      seen.add(source.url)
      sources.push(source)
    }
    if (sources.length) {
      return {
        count: thinking.aggregateSearch?.count || sources.length,
        icons: thinking.aggregateSearch?.icons ?? [],
        info: { count: sources.length, sources },
      }
    }
  }

  return thinking.aggregateSearch ?? {
    count: searches.reduce((sum, search) => sum + search.count, 0),
    icons: searches.flatMap((search) => search.icons ?? []).slice(0, 4),
  }
}

function getThinkingSegmentInfo(group: HTMLElement, searchIndex: number): SearchInfo | null {
  return groupSearchSegments.get(group)?.get(searchIndex) ?? null
}

function setThinkingSegmentInfo(group: HTMLElement, searchIndex: number, info: SearchInfo): void {
  let map = groupSearchSegments.get(group)
  if (!map) {
    map = new Map()
    groupSearchSegments.set(group, map)
  }
  map.set(searchIndex, info)
}

function thinkingTitle(thinking: ThinkingInfo): string {
  if (thinking.status === 'thinking') return t('quick.thinkThinking')
  if (thinking.status === 'stopped') return t('quick.thinkStopped')
  const elapsed = thinking.elapsedSecs
  if (typeof elapsed === 'number' && elapsed > 0) {
    const seconds = Math.max(1, Math.round(elapsed))
    return t(seconds > 1 ? 'quick.thinkDone' : 'quick.thinkDoneOne', { n: seconds })
  }
  return t('quick.thinkDoneShort')
}

/** 深度思考块的状态信息，回答结束/停止时用来更新标题 */
const groupThinkingInfo = new WeakMap<HTMLElement, ThinkingInfo>()

interface PendingAnswer {
  body: HTMLElement
  text: string
  html?: string
}

/** 思考结束后的收起动画期间，正文先暂存，动画结束再显示 */
const pendingAnswers = new WeakMap<HTMLElement, PendingAnswer>()

function renderStreamingAnswerUpdate(body: HTMLElement, text: string, html?: string): void {
  /*
   * 已经渲染过页面 HTML 的气泡，不能被一次没有 HTML 的增量
   * 降级成纯文本（网页收尾重排时偶尔会读到空 HTML）。
   */
  if (!html && body.classList.contains('md')) {
    updateScrollButton()
    return
  }
  renderAiContent(body, text, html)
  updateScrollButton()
}

function flushPendingAnswer(group: HTMLElement): void {
  const pending = pendingAnswers.get(group)
  if (!pending) return
  pendingAnswers.delete(group)
  if (!pending.body.isConnected) return
  removeThinking()
  renderStreamingAnswerUpdate(pending.body, pending.text, pending.html)
}

function createThinkBlock(group: HTMLElement, collapsed: boolean): HTMLElement {
  const block = document.createElement('div')
  block.className = 'think-block'
  block.innerHTML = `
    <button class="think-head" type="button">
      <span class="think-icon">${THINK_ICON}</span>
      <span class="think-title"></span>
      <span class="think-chevron">${CHEVRON_ICON}</span>
    </button>
    <div class="think-body"></div>
  `

  const anchor = group.querySelector('.search-top') || group.querySelector('.msg-ai')
  if (anchor) group.insertBefore(block, anchor)
  else group.appendChild(block)

  if (!collapsed) block.classList.add('is-open')

  const head = block.querySelector('.think-head') as HTMLButtonElement
  head.setAttribute('aria-expanded', String(block.classList.contains('is-open')))
  head.addEventListener('click', () => {
    if (block.dataset.status === 'thinking') return
    if (block.dataset.animating === '1') return
    if (block.classList.contains('is-open')) collapseThinkBlock(block, head)
    else {
      block.classList.add('is-open')
      head.setAttribute('aria-expanded', 'true')
    }
  })

  return block
}

/**
 * 收起思考块：一边把正文高度压到 0，一边把滚动位置调回
 * 「思考标题贴住顶部功能栏」的位置。
 *
 * 只看收起后的布局，标题会停在原位、正文贴到标题下面；
 * 高度和滚动同步动画，避免内容瞬间跳一下再滚很远。
 */
function collapseThinkBlock(block: HTMLElement, head: HTMLElement, onDone?: () => void): void {
  const body = block.querySelector('.think-body') as HTMLElement | null
  const close = (): void => {
    block.classList.remove('is-open')
    head.setAttribute('aria-expanded', 'false')
  }
  if (!body) {
    close()
    onDone?.()
    return
  }

  const messagesRect = messages.getBoundingClientRect()
  const blockRect = block.getBoundingClientRect()
  const headerTop = head.getBoundingClientRect().top - messagesRect.top
  const startScroll = messages.scrollTop
  const blockDocTop = blockRect.top - messagesRect.top + startScroll
  // 保持标题当前的屏幕位置不变，只把思考块顶端滚到标题所在的位置
  const targetScroll = Math.max(0, blockDocTop - headerTop)

  const height = body.offsetHeight
  const duration = 220
  block.dataset.animating = '1'
  close()
  block.classList.add('is-collapsing')
  body.style.height = `${height}px`
  body.style.opacity = '1'
  body.style.overflow = 'hidden'
  // 先让浏览器记住初始高度，再开始过渡
  void body.offsetHeight
  body.style.transition = `height ${duration}ms ease, opacity ${duration}ms ease`
  body.style.height = '0px'
  body.style.opacity = '0'
  suppressScrollButtonDuringAnimation()

  const started = performance.now()
  const ease = (t: number): number => 1 - (1 - t) ** 3

  const step = (now: number): void => {
    const t = Math.min(1, (now - started) / duration)
    const eased = ease(t)
    messages.scrollTop = startScroll + (targetScroll - startScroll) * eased
    if (t < 1) {
      requestAnimationFrame(step)
      return
    }

    body.style.transition = ''
    body.style.height = ''
    body.style.opacity = ''
    body.style.overflow = ''
    block.classList.remove('is-collapsing')
    delete block.dataset.animating
    onDone?.()
  }

  requestAnimationFrame(step)
}

function renderThinkingSegments(
  group: HTMLElement,
  container: HTMLElement,
  segments: ThinkingSegment[],
): void {
  const fragment = document.createDocumentFragment()

  for (const segment of segments) {
    if (segment.kind === 'think') {
      const text = segment as ThinkingTextSegment
      const row = document.createElement('div')
      row.className = 'think-text'
      const icon = document.createElement('span')
      icon.className = 'think-text-icon'
      row.appendChild(icon)
      const body = document.createElement('div')
      body.className = 'think-text-body'
      if (text.html) renderAiContent(body, text.text, text.html)
      else renderApiMarkdown(body, text.text)
      row.appendChild(body)
      fragment.appendChild(row)
      continue
    }

    if (segment.kind === 'search') {
      const search = segment as ThinkingSearchSegment
      if (search.info) setThinkingSegmentInfo(group, search.searchIndex, search.info)

      const row = document.createElement('button')
      row.type = 'button'
      row.className = 'think-search'
      const icon = document.createElement('span')
      icon.className = 'search-icon'
      icon.innerHTML = SEARCH_ICON
      const label = document.createElement('span')
      label.className = 'think-search-label'
      label.textContent = t('quick.searchCount', { n: search.count })
      row.append(icon, label, searchSiteLogos(thinkingSearchInfo(search).sources))
      row.addEventListener('click', () => {
        const info = getThinkingSegmentInfo(group, search.searchIndex) ?? thinkingSearchInfo(search)
        toggleSearchPanel(group, info, search.searchIndex)
      })
      fragment.appendChild(row)
      continue
    }

    const open = segment as ThinkingOpenSegment
    const row = document.createElement('div')
    row.className = 'think-open'
    const icon = document.createElement('span')
    icon.className = 'think-open-icon'
    icon.innerHTML = OPEN_PAGE_ICON
    const content = document.createElement('div')
    content.className = 'think-open-content'
    const label = document.createElement('div')
    label.className = 'think-open-label'
    label.textContent = t(
      open.pages.length === 1 ? 'quick.thinkOpenPageOne' : 'quick.thinkOpenPages',
      { n: open.pages.length },
    )
    const pages = document.createElement('div')
    pages.className = 'think-open-pages'
    for (const page of open.pages) {
      if (page.url) {
        const link = document.createElement('a')
        link.className = 'think-open-page is-link'
        link.href = page.url
        link.textContent = page.title
        link.addEventListener('click', (event) => {
          event.preventDefault()
          window.ds?.openExternal(page.url)
        })
        pages.appendChild(link)
      } else {
        const span = document.createElement('span')
        span.className = 'think-open-page'
        span.textContent = page.title
        pages.appendChild(span)
      }
    }
    content.append(label, pages)
    row.append(icon, content)
    fragment.appendChild(row)
  }

  container.replaceChildren(fragment)
}

/** 思考结束：收起动画完成后统一解除固定高度、滚动锁，并放出被暂存的正文 */
function autoCollapseThinking(
  group: HTMLElement,
  block: HTMLElement,
  status: 'done' | 'stopped',
): void {
  const head = block.querySelector('.think-head') as HTMLButtonElement | null
  const finish = (): void => {
    block.classList.remove('is-live-thinking')
    const body = block.querySelector('.think-body') as HTMLElement | null
    if (body) body.style.height = ''
    messages.classList.remove('thinking-locked')
    if (status === 'done') flushPendingAnswer(group)
    else pendingAnswers.delete(group)
    updateScrollButton()
  }

  if (!head || !block.classList.contains('is-open')) {
    finish()
    return
  }
  collapseThinkBlock(block, head, finish)
}

function attachThinking(
  group: HTMLElement,
  thinking: ThinkingInfo,
  options: { collapsed?: boolean } = {},
): void {
  const existing = group.querySelector('.think-block') as HTMLElement | null
  const previous = groupThinkingInfo.get(group)
  const previousStatus =
    (existing?.dataset.status as ThinkingInfo['status'] | undefined) ?? previous?.status

  // 已经结束的思考块不能被迟到的 thinking 事件改回“正在思考”
  if ((previousStatus === 'done' || previousStatus === 'stopped') && thinking.status === 'thinking') {
    return
  }

  const live = options.collapsed !== true
  const wasThinking = previousStatus === 'thinking'
  const sameBody =
    !!previous &&
    JSON.stringify(previous.segments) === JSON.stringify(thinking.segments) &&
    JSON.stringify(previous.aggregateSearch) === JSON.stringify(thinking.aggregateSearch)

  groupThinkingInfo.set(group, thinking)
  let block = existing
  if (!block) block = createThinkBlock(group, options.collapsed === true)

  block.dataset.status = thinking.status
  block.classList.toggle('is-thinking', thinking.status === 'thinking')

  const head = block.querySelector('.think-head') as HTMLButtonElement | null
  if (head) head.disabled = thinking.status === 'thinking'

  const title = block.querySelector('.think-title')
  if (title) title.textContent = thinkingTitle(thinking)

  const body = block.querySelector('.think-body') as HTMLElement | null
  if (body && !sameBody) renderThinkingSegments(group, body, thinking.segments)

  if (thinking.status === 'thinking') {
    if (live) {
      block.classList.add('is-open', 'is-live-thinking')
      if (head) head.setAttribute('aria-expanded', 'true')
      messages.classList.add('thinking-locked')
      fitLiveThinkingBody(block)
      updateScrollButton()
    }
    // 思考区始终自动跟随最新内容
    if (body) body.scrollTop = body.scrollHeight
    return
  }

  if (live && (wasThinking || previousStatus === undefined)) {
    // 首次就收到 done/stopped 的实时块，也按固定高度收起，避免从自然高度突然塌陷
    if (previousStatus === undefined) block.classList.add('is-live-thinking')
    autoCollapseThinking(group, block, thinking.status)
  }
}

function finishThinkingBlock(group: HTMLElement, status: 'done' | 'stopped'): void {
  const block = group.querySelector('.think-block') as HTMLElement | null
  if (!block || block.dataset.status !== 'thinking') return
  const previous = groupThinkingInfo.get(group)
  const thinking: ThinkingInfo = {
    status,
    segments: previous?.segments ?? [],
    aggregateSearch: previous?.aggregateSearch,
    elapsedSecs: previous?.elapsedSecs,
  }
  groupThinkingInfo.set(group, thinking)
  block.dataset.status = status
  block.classList.remove('is-thinking')
  const head = block.querySelector('.think-head') as HTMLButtonElement | null
  if (head) head.disabled = false
  const title = block.querySelector('.think-title')
  if (title) title.textContent = thinkingTitle(thinking)
  autoCollapseThinking(group, block, status)
}

function markThinkingStopped(group: HTMLElement): void {
  finishThinkingBlock(group, 'stopped')
}

function markThinkingDone(group: HTMLElement): void {
  finishThinkingBlock(group, 'done')
}


function addSearchBottom(group: HTMLElement, info: SearchInfo): void {
  const actions = group.querySelector('.msg-actions:not(.right)') as HTMLElement | null
  if (!actions) return

  const sources = info.sources.slice().sort((a, b) => a.citeIndex - b.citeIndex)
  const existing = group.querySelector('.search-pill') as HTMLButtonElement | null
  const pill = existing ?? document.createElement('button')
  if (!existing) {
    pill.type = 'button'
    pill.className = 'search-pill'
    pill.addEventListener('click', () => {
      const current = groupSearchInfo.get(group)
      if (current) toggleSearchPanel(group, current)
    })
  }

  const count = document.createElement('span')
  count.textContent = t('quick.webCount', { n: info.count || sources.length })
  // 数量/图标可能在网页底部胶囊出现后更新，原地刷新即可
  pill.replaceChildren(searchSiteLogos(sources), count)
  if (!existing) actions.appendChild(pill)
}

/** 给一条 AI 回答挂上顶部搜索入口；showBottom=false 时底部胶囊等回答结束再补 */
function attachSearchUi(group: HTMLElement, info: SearchInfo, showBottom = true): void {
  const sources = info.sources.slice().sort((a, b) => a.citeIndex - b.citeIndex)
  if (!sources.length) {
    withStableAnswerPosition(group, () => removeSearchUi(group))
    return
  }
  const normalized: SearchInfo = { count: info.count || sources.length, sources }
  groupSearchInfo.set(group, normalized)

  let top = group.querySelector('.search-top') as HTMLButtonElement | null
  if (!top) {
    top = document.createElement('button')
    top.type = 'button'
    top.className = 'search-top'
    top.addEventListener('click', () => {
      const current = groupSearchInfo.get(group)
      if (current) toggleSearchPanel(group, current)
    })
    const ai = group.querySelector('.msg-ai')
    withStableAnswerPosition(group, () => {
      if (ai?.parentElement === group) group.insertBefore(top!, ai)
      else group.prepend(top!)
    })
  }

  // 已经存在就原地更新内容，不删除重建，高度保持不变
  withStableAnswerPosition(group, () => {
    renderSearchTopContent(top!, normalized, sources)
  })

  if (showBottom) addSearchBottom(group, normalized)
  updateScrollButton()
}

/** 回答结束/停止后，把底部「N 个网页」胶囊补到操作行 */
function completeSearchBottom(group: HTMLElement): void {
  const info = groupSearchInfo.get(group)
  if (!info) return
  addSearchBottom(group, info)
  updateScrollButton()
}

function searchHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '')
  } catch {
    return ''
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

/** 结果栏占位：加载中 / 加载失败，整体在内容区域垂直居中 */
function showSearchPlaceholder(wrap: HTMLElement): void {
  searchPanelList.classList.add('is-placeholder')
  searchPanelList.replaceChildren(wrap)
  searchPanelList.scrollTop = 0
}

function renderSearchLoading(): void {
  const wrap = document.createElement('div')
  wrap.className = 'search-placeholder'
  const text = document.createElement('div')
  text.className = 'search-placeholder-text'
  text.textContent = t('quick.searchLoading')
  wrap.appendChild(text)
  showSearchPlaceholder(wrap)
}

function renderSearchError(
  group: HTMLElement,
  answerIndex: number,
  searchIndex?: number,
): void {
  const wrap = document.createElement('div')
  wrap.className = 'search-placeholder'

  const failed = document.createElement('div')
  failed.className = 'search-placeholder-text'
  failed.textContent = t('quick.searchLoadFailed')

  const retry = document.createElement('button')
  retry.type = 'button'
  retry.className = 'search-retry'
  retry.textContent = t('quick.searchRetry')
  retry.addEventListener('click', () => {
    if (!searchPanelOpen || activeSearchGroup !== group) return
    void loadSearchDetails(group, answerIndex, searchIndex)
  })

  wrap.append(failed, retry)
  showSearchPlaceholder(wrap)
}

/**
 * 用户打开结果栏后才按需拉完整网页列表。
 * 第一次立即请求，失败后每 500ms 再试，最多 6 次。
 * 关闭结果栏或切换回答时令牌变化，旧循环直接退出。
 *
 * searchIndex 指定第几次搜索；不传表示底部聚合。
 */
async function loadSearchDetails(
  group: HTMLElement,
  answerIndex: number,
  searchIndex?: number,
): Promise<void> {
  const token = ++searchDetailsToken
  renderSearchLoading()

  for (let attempt = 0; attempt < 6; attempt += 1) {
    if (token !== searchDetailsToken || !searchPanelOpen || activeSearchGroup !== group) {
      return
    }

    const info = await window.ds?.requestSearchDetails(answerIndex, searchIndex)

    if (token !== searchDetailsToken || !searchPanelOpen || activeSearchGroup !== group) {
      return
    }

    if (info && info.sources.some((source) => source.url)) {
      if (searchIndex === undefined) groupSearchInfo.set(group, info)
      else setThinkingSegmentInfo(group, searchIndex, info)
      renderSearchPanel(info)
      searchPanelList.scrollTop = 0
      return
    }

    if (attempt < 5) await wait(500)
  }

  if (token !== searchDetailsToken || !searchPanelOpen || activeSearchGroup !== group) {
    return
  }
  renderSearchError(group, answerIndex, searchIndex)
}

function renderSearchPanel(info: SearchInfo): void {
  const sources = info.sources.slice().sort((a, b) => a.citeIndex - b.citeIndex)

  // 正常路径下打开结果栏时已经确认有完整数据；这里兜底防御
  if (!sources.some((source) => source.url)) {
    renderSearchLoading()
    return
  }

  searchPanelList.classList.remove('is-placeholder')
  const fragment = document.createDocumentFragment()

  sources.forEach((source, index) => {
    const link = document.createElement('a')
    link.className = 'search-result'
    link.href = source.url
    link.rel = 'noreferrer noopener'
    link.target = '_blank'

    const meta = document.createElement('div')
    meta.className = 'search-result-meta'
    const site = document.createElement('span')
    site.className = 'search-result-site'
    site.textContent = source.siteName || searchHost(source.url)
    const date = document.createElement('span')
    date.className = 'search-result-date'
    date.textContent = formatSearchDate(source.publishedAt)
    const cite = document.createElement('span')
    cite.className = 'search-result-cite'
    // 结果栏使用网页端的顺序编号（1、2、3…），不显示接口的 cite_index
    cite.textContent = String(index + 1)
    meta.append(searchSiteLogo(source), site, date, cite)

    const title = document.createElement('div')
    title.className = 'search-result-title'
    title.textContent = source.title

    const snippet = document.createElement('div')
    snippet.className = 'search-result-snippet'
    snippet.textContent = cleanSearchSnippet(source.snippet)

    link.append(meta, title, snippet)
    fragment.appendChild(link)
  })

  searchPanelList.replaceChildren(fragment)
}

function openSearchPanel(
  group: HTMLElement,
  info: SearchInfo,
  searchIndex?: number,
): void {
  activeSearchGroup = group
  activeSearchIndex = searchIndex
  // 取消上一条回答可能还在进行的按需请求
  searchDetailsToken += 1

  const hasDetails = info.sources.some((source) => source.url)
  if (hasDetails) renderSearchPanel(info)
  else renderSearchLoading()

  const hadAttachment = attachmentPanelOpen
  if (hadAttachment) closeAttachmentPanel(true)
  if (!searchPanelOpen) {
    // 先固定左侧内容宽度，再显示结果栏；主进程随后加宽窗口时内容不会被拉伸
    app.style.width = `${Math.max(0, window.innerWidth - (hadAttachment ? SEARCH_PANEL_WIDTH : 0))}px`
    searchPanelOpen = true
    searchPanel.hidden = false
    shell.classList.add('search-open')
  } else {
    searchPanel.hidden = false
    shell.classList.add('search-open')
  }

  // 每次打开、或切换到另一条回答的搜索结果，都从顶部开始看
  searchPanelList.scrollTop = 0
  window.ds?.setSearchPanel(true)
  // 切换栏时不要让窗口先缩再展开；主进程此时已经是 search 状态，只关闭附件预览服务
  if (hadAttachment) window.ds?.setAttachmentPanel(false)

  if (!hasDetails) {
    const answerIndex = groupAnswerIndex.get(group)
    if (answerIndex !== undefined) {
      void loadSearchDetails(group, answerIndex, searchIndex)
    }
  }
}

function closeSearchPanel(keepWindow = false): void {
  if (!searchPanelOpen && searchPanel.hidden) return
  // 关闭后不再继续重试拉取
  searchDetailsToken += 1
  if (!keepWindow) {
    if (searchPanelOpen) {
      // 先把左侧内容宽度收回到 420，再移除结果栏并让主进程缩窗口
      app.style.width = `${Math.max(0, window.innerWidth - SEARCH_PANEL_WIDTH)}px`
    }
    shell.classList.remove('search-open')
    window.ds?.setSearchPanel(false)
  }
  searchPanelOpen = false
  activeSearchGroup = null
  activeSearchIndex = undefined
  searchPanel.hidden = true
  searchPanelList.classList.remove('is-placeholder')
  searchPanelList.replaceChildren()
}

function toggleSearchPanel(
  group: HTMLElement,
  info: SearchInfo,
  searchIndex?: number,
): void {
  if (
    searchPanelOpen &&
    activeSearchGroup === group &&
    activeSearchIndex === searchIndex
  ) {
    closeSearchPanel()
    return
  }
  openSearchPanel(group, info, searchIndex)
}

searchPanelClose.addEventListener('click', () => closeSearchPanel())

// ── 附件预览栏 ────────────────────────────────────────────────

function attachmentPreviewPlaceholder(text: string): void {
  const box = document.createElement('div')
  box.className = 'attachment-preview-placeholder'
  box.textContent = text
  attachmentPanelBody.replaceChildren(box)
}

function makePreviewImage(src: string, name: string): HTMLImageElement {
  const image = document.createElement('img')
  image.className = 'attachment-preview-image'
  image.alt = name
  image.src = src
  return image
}

/** 点击预览时先显示已有缩略图，原图/预览图到了再替换；没有 loading 文案 */
function showThumbnailPreview(attachment: AttachmentInfo): boolean {
  if (attachment.kind !== 'image' || !attachment.thumbnailUrl) return false
  const image = makePreviewImage(attachment.thumbnailUrl, attachment.name)
  image.addEventListener(
    'error',
    () => {
      if (image.isConnected) attachmentPreviewPlaceholder(t('quick.attachPreviewFailed'))
    },
    { once: true },
  )
  attachmentPanelBody.replaceChildren(image)
  return true
}

/** 预加载完整预览图，加载成功后一次性替换缩略图，避免闪成空白 */
function replaceWithPreviewImage(url: string, name: string, token: number): void {
  const image = document.createElement('img')
  image.className = 'attachment-preview-image'
  image.alt = name
  image.addEventListener(
    'load',
    () => {
      if (token !== attachmentPanelToken || !attachmentPanelOpen) return
      attachmentPanelBody.replaceChildren(image)
    },
    { once: true },
  )
  image.addEventListener(
    'error',
    () => {
      // 预览图失败时保留当前缩略图，不再显示额外错误
      if (token !== attachmentPanelToken || !attachmentPanelOpen) return
      if (attachmentPanelBody.querySelector('.attachment-preview-image')) return
      attachmentPreviewPlaceholder(t('quick.attachPreviewFailed'))
    },
    { once: true },
  )
  image.src = url
}

function renderAttachmentPreview(preview: AttachmentPreview): void {
  if (preview.kind === 'text') {
    const pre = document.createElement('pre')
    pre.className = 'attachment-preview-text'
    pre.textContent = preview.text || ''
    attachmentPanelBody.replaceChildren(pre)
    return
  }
  if (preview.kind === 'image' && preview.url) {
    const image = makePreviewImage(preview.url, preview.name)
    image.addEventListener('error', () =>
      attachmentPreviewPlaceholder(t('quick.attachPreviewFailed')),
    )
    attachmentPanelBody.replaceChildren(image)
    return
  }
  if (preview.kind === 'pdf' && preview.url) {
    const frame = document.createElement('iframe')
    frame.className = 'attachment-preview-pdf'
    frame.src = preview.url
    frame.title = preview.name
    attachmentPanelBody.replaceChildren(frame)
    return
  }
  attachmentPreviewPlaceholder(preview.message || t('quick.attachPreviewFailed'))
}

async function openAttachmentPreview(attachment: AttachmentInfo): Promise<void> {
  if (!attachment.previewable) return

  if (attachmentPanelOpen && activeAttachmentId === attachment.id) {
    closeAttachmentPanel()
    return
  }

  const hadSearch = searchPanelOpen
  if (hadSearch) closeSearchPanel(true)
  activeAttachmentId = attachment.id
  attachmentPanelTitle.textContent = attachment.name
  attachmentPanelTitle.title = attachment.name

  if (!attachmentPanelOpen) {
    app.style.width = `${Math.max(0, window.innerWidth - (hadSearch ? SEARCH_PANEL_WIDTH : 0))}px`
    attachmentPanelOpen = true
    attachmentPanel.hidden = false
    shell.classList.add('search-open')
  } else {
    attachmentPanel.hidden = false
    shell.classList.add('search-open')
  }

  attachmentPanelBody.replaceChildren()
  const hasThumb = showThumbnailPreview(attachment)
  if (!hasThumb && attachment.kind !== 'image') {
    attachmentPreviewPlaceholder(t('quick.attachPreviewLoading'))
  }
  window.ds?.setAttachmentPanel(true)

  const token = ++attachmentPanelToken
  const preview = await window.ds?.requestAttachmentPreview(attachment.id)
  if (token !== attachmentPanelToken || !attachmentPanelOpen) return

  if (attachment.kind === 'image') {
    if (preview?.kind === 'image' && preview.url) {
      replaceWithPreviewImage(preview.url, preview.name, token)
    } else if (!hasThumb) {
      attachmentPreviewPlaceholder(
        preview?.kind === 'error' && preview.message
          ? preview.message
          : t('quick.attachPreviewFailed'),
      )
    }
    // 有缩略图但预览失败：保留缩略图，什么都不用做
    return
  }

  if (!preview) {
    attachmentPreviewPlaceholder(t('quick.attachPreviewFailed'))
    return
  }
  renderAttachmentPreview(preview)
}

function closeAttachmentPanel(keepWindow = false): void {
  if (!attachmentPanelOpen && attachmentPanel.hidden) return
  attachmentPanelToken += 1
  if (!keepWindow) {
    if (attachmentPanelOpen) {
      app.style.width = `${Math.max(0, window.innerWidth - SEARCH_PANEL_WIDTH)}px`
    }
    shell.classList.remove('search-open')
    window.ds?.setAttachmentPanel(false)
  }
  attachmentPanelOpen = false
  activeAttachmentId = null
  attachmentPanel.hidden = true
  attachmentPanelBody.replaceChildren()
}

attachmentPanelClose.addEventListener('click', () => closeAttachmentPanel())
attachButton.addEventListener('click', () => void pickAttachments())
appButton.addEventListener('click', () => void handleAppApply())
cancelEditButton.addEventListener('click', () => void cancelEdit())
modifyEditButton.addEventListener('click', submitEdit)

// 从 Finder 复制的单个文件：粘贴时直接导入；格式不支持则静默忽略
document.addEventListener('paste', (event) => {
  const files = event.clipboardData?.files
  if (!files || files.length !== 1) return
  event.preventDefault()
  const file = files[0]
  let path = ''
  try {
    path = window.ds?.getPathForFile(file) || ''
  } catch {
    path = ''
  }
  if (!path) return
  void (async () => {
    if (attachments.length >= 20) {
      showAttachmentNotice(t('quick.attachLimit'))
      return
    }
    const result = await window.ds?.importAttachment(path)
    if (!result) return
    void appendAcceptedAttachments(result, false)
  })()
})

// 搜索结果用系统浏览器打开，不让面板自己导航
searchPanelList.addEventListener('click', (event) => {
  const target = event.target as HTMLElement | null
  const link = target?.closest('a')
  if (!link) return
  event.preventDefault()
  const href = link.getAttribute('href') || ''
  if (/^https?:\/\//i.test(href)) window.ds?.openExternal(href)
})

function decorateCitations(
  body: HTMLElement,
  sources: SearchInfo['sources'] | undefined,
): void {
  if (!sources?.length) return
  const urls = new Map<number, string>()
  sources.forEach((source, index) => {
    if (source.url) urls.set(source.citeIndex || index + 1, source.url)
  })
  for (const cite of Array.from(body.querySelectorAll<HTMLElement>('.md-cite:not(.md-cite-brand)'))) {
    const index = Number((cite.textContent || '').trim())
    const url = urls.get(index) || sources[index - 1]?.url
    if (url) {
      cite.dataset.citeUrl = url
      cite.classList.add('md-cite-clickable')
    }
  }
}

function buildMessageGroup(
  kind: 'user' | 'ai',
  text: string,
  html?: string,
  markdown?: string,
  messageKey?: string,
  search?: SearchInfo,
  thinking?: ThinkingInfo,
  attachments?: AttachmentInfo[],
): { group: HTMLElement; body: HTMLElement } {
  const group = document.createElement('div')
  // 用户提问 / AI 回答各自是一个独立的组，上下边距不同
  group.className = `msg-group msg-group-${kind}`

  const template = document.getElementById(kind === 'user' ? 'tplUser' : 'tplAi')
  if (template instanceof HTMLTemplateElement) group.appendChild(template.content.cloneNode(true))

  const body = group.querySelector(kind === 'user' ? '.bubble' : '.body') as HTMLElement
  if (kind === 'ai') {
    if (markdown) {
      renderApiMarkdown(body, markdown, messageKey)
    } else {
      renderAiContent(body, text, html)
    }
  } else {
    body.textContent = text
    if (attachments?.length) {
      const user = group.querySelector('.msg-user') as HTMLElement | null
      const row = buildSentAttachments(attachments)
      if (user && row) {
        user.insertBefore(row, body)
        if (!text.trim()) user.classList.add('no-text')
      }
    }
  }

  if (kind === 'ai') {
    const citationSources =
      search?.sources ||
      thinking?.aggregateSearch?.info?.sources ||
      thinking?.segments
        .filter((segment): segment is ThinkingSearchSegment => segment.kind === 'search')
        .flatMap((segment) => segment.info?.sources ?? [])
    decorateCitations(body, citationSources)
  }

  if (kind === 'user') {
    userMessageData.set(group, { text, attachments })
  }

  const actions = group.querySelector('.msg-actions') as HTMLElement
  if (kind === 'user') actions.appendChild(makeEditButton(group))
  actions.appendChild(makeCopyButton(() => body.textContent ?? ''))
  if (kind === 'ai') actions.appendChild(makeRegenerateButton(group))

  if (kind === 'ai' && thinking) {
    // 历史对话里的思考块默认收起；搜索行在思考块内部，不再单独挂顶部气泡
    attachThinking(group, thinking, { collapsed: true })
    const aggregate = thinking.aggregateSearch ?? aggregateFromThinking(thinking)
    if (aggregate) {
      const info = thinkingSearchInfo(aggregate)
      groupSearchInfo.set(group, info)
      addSearchBottom(group, info)
    }
  } else if (kind === 'ai' && search) {
    attachSearchUi(group, search)
  }

  return { group, body }
}

/**
 * 标记一条 AI 回答是否还在生成。
 * 生成期间隐藏下方操作行（复制按钮），结束或手动停止后再放出来。
 */
function setStreamingState(body: HTMLElement | null, streaming: boolean): void {
  body?.closest('.msg-group')?.classList.toggle('is-streaming', streaming)
}

/** 只给最后一条用户消息标出编辑入口；回答生成中把操作行藏起来 */
function syncUserMessageActions(): void {
  const users = messagesInner.querySelectorAll('.msg-group-user')
  const latest = users[users.length - 1] as HTMLElement | undefined
  for (const group of Array.from(users)) {
    const el = group as HTMLElement
    el.classList.toggle('is-latest-user', el === latest)
    el.classList.toggle('is-answering', el === latest && (busy || !!streamingBody))
    el.classList.toggle('is-editing-message', el === editGroup && editing)
  }

  const answers = messagesInner.querySelectorAll('.msg-group-ai')
  const latestAnswer = answers[answers.length - 1] as HTMLElement | undefined
  for (const group of Array.from(answers)) {
    const el = group as HTMLElement
    el.classList.toggle('is-latest-answer', el === latestAnswer)
    el.classList.toggle('is-regenerating', el === latestAnswer && regenSubmitting)
  }
}

function appendMessage(
  kind: 'user' | 'ai',
  text: string,
  html?: string,
  markdown?: string,
  messageKey?: string,
  search?: SearchInfo,
  thinking?: ThinkingInfo,
  attachments?: AttachmentInfo[],
): HTMLElement {
  const { group, body } = buildMessageGroup(
    kind,
    text,
    html,
    markdown,
    messageKey,
    search,
    thinking,
    attachments,
  )
  messagesInner.appendChild(group)
  syncUserMessageActions()
  updateScrollButton()
  return body
}

/**
 * 拿到当前正在生成的回答组；还没有就创建一个空组。
 * 深度思考、搜索摘要、正文谁先到都能落在同一个组里。
 */
function ensureStreamingAnswerGroup(): { group: HTMLElement; body: HTMLElement } | null {
  let group = streamingBody?.closest('.msg-group') as HTMLElement | null
  if (!group) {
    removeThinking()
    const body = appendMessage('ai', '')
    streamingBody = body
    setStreamingState(body, true)
    group = body.closest('.msg-group')
  }
  if (!group) return null
  const body =
    (group.querySelector('.body') as HTMLElement | null) || streamingBody || null
  if (!body) return null
  return { group, body }
}

/**
 * 把更早的历史消息插到列表顶部。
 * 插入前后补滚动高度，保证用户当前看到的内容不跳。
 */
function prependMessages(history: HistoryMessage[]): void {
  if (!history.length) return

  const oldHeight = messages.scrollHeight
  const oldTop = messages.scrollTop

  const fragment = document.createDocumentFragment()
  for (const message of history) {
    const { group } = buildMessageGroup(
      message.role === 'user' ? 'user' : 'ai',
      message.text,
      message.html,
      message.markdown,
      undefined,
      message.search,
      message.thinking,
      message.attachments,
    )
    fragment.appendChild(group)
  }
  messagesInner.insertBefore(fragment, messagesInner.firstChild)

  messages.scrollTop = oldTop + (messages.scrollHeight - oldHeight)
  syncUserMessageActions()
  updateScrollButton()
}

/** 消息区一页的高度（动态，跟随窗口大小） */
function historyPageHeight(): number {
  return Math.max(200, messages.clientHeight || 400)
}

/** 某条消息在当前主链里的 AI 回答下标（结果栏按需加载时使用） */
function answerIndexAt(all: HistoryMessage[], index: number): number {
  let count = 0
  for (let i = 0; i < index; i += 1) {
    if (all[i].role === 'ai') count += 1
  }
  return count
}

function prependOneHistoryMessage(message: HistoryMessage, answerIndex?: number): void {
  const { group } = buildMessageGroup(
    message.role === 'user' ? 'user' : 'ai',
    message.text,
    message.html,
    message.markdown,
    message.key,
    message.search,
    message.thinking,
    message.attachments,
  )
  if (message.role !== 'user' && typeof answerIndex === 'number') {
    groupAnswerIndex.set(group, answerIndex)
  }
  messagesInner.insertBefore(group, messagesInner.firstChild)
  syncUserMessageActions()
}

/** 把历史附件中文件名带终端标记的 md 补上仅用于显示的终端样式 */
function markTerminalHistoryAttachments(messages: HistoryMessage[]): HistoryMessage[] {
  let changed = false
  const next = messages.map((message) => {
    if (!message.attachments?.length) return message
    let attachmentsChanged = false
    const attachments = message.attachments.map((attachment) => {
      if (attachment.terminalStyle || attachment.terminal) return attachment
      if (!isTerminalAttachmentName(attachment.name)) return attachment
      attachmentsChanged = true
      const displayName = terminalDisplayNameFromFileName(attachment.name)
      return {
        ...attachment,
        terminalStyle: true,
        name: displayName || attachment.name,
      }
    })
    if (!attachmentsChanged) return message
    changed = true
    return { ...message, attachments }
  })
  return changed ? next : messages
}

/** 把历史附件中文件名带终端标记的 md 补上仅用于显示的终端样式 *//**
 * 接口历史首屏渲染：
 * 先完整渲染最后一组问答；如果不足两页，再向上补更早的消息到两页。
 */
function renderApiHistoryInitial(
  all: HistoryMessage[],
): { all: HistoryMessage[]; lastUser: number } {
  historyAllMessages = all

  let lastUser = -1
  for (let i = all.length - 1; i >= 0; i -= 1) {
    if (all[i].role === 'user') {
      lastUser = i
      break
    }
  }
  if (lastUser < 0) lastUser = Math.max(0, all.length - 1)

  // 第一阶段：只渲染最后一组；更早的两页缓冲等首屏画完再补
  for (let i = lastUser; i < all.length; i += 1) {
    const message = all[i]
    const body = appendMessage(
      message.role === 'user' ? 'user' : 'ai',
      message.text,
      message.html,
      message.markdown,
      message.key,
      message.search,
      message.thinking,
      message.attachments,
    )
    if (message.role !== 'user') {
      const group = body.closest('.msg-group') as HTMLElement | null
      if (group) groupAnswerIndex.set(group, answerIndexAt(all, i))
    }
  }

  historyRenderedStart = lastUser
  historyHasOlder = lastUser > 0
  return { all, lastUser }
}

/**
 * 第二阶段：首屏画完后，在后台把更早的两页缓冲补到顶部。
 * 每次 prepend 都补偿滚动高度，最后一条用户消息保持在原来的位置。
 */
function renderApiHistoryOlderBuffer(epoch: number, all: HistoryMessage[], lastUser: number): void {
  if (epoch !== historyRenderEpoch || historyAllMessages !== all) {
    historyPrefillRunning = false
    return
  }

  const limit = historyPageHeight() * 2
  let renderedStart = lastUser

  while (renderedStart > 0 && messagesInner.offsetHeight < limit) {
    const index = renderedStart - 1
    const oldHeight = messages.scrollHeight
    const oldTop = messages.scrollTop
    prependOneHistoryMessage(all[index], answerIndexAt(all, index))
    messages.scrollTop = oldTop + (messages.scrollHeight - oldHeight)
    renderedStart = index
  }

  historyRenderedStart = renderedStart
  historyHasOlder = renderedStart > 0
  historyPrefillRunning = false
  updateScrollButton()
}

/** 从内存里的完整历史中，向上渲染一批（一页） */
function renderOlderFromMemory(): void {
  const all = historyAllMessages
  if (!all || historyRenderedStart <= 0) {
    historyHasOlder = false
    historyOlderLoading = false
    historyLoader.hidden = true
    return
  }

  const page = historyPageHeight()
  const oldHeight = messages.scrollHeight
  const oldTop = messages.scrollTop
  let start = historyRenderedStart

  while (start > 0) {
    const index = start - 1
    prependOneHistoryMessage(all[index], answerIndexAt(all, index))
    start = index
    if (messages.scrollHeight - oldHeight >= page) break
  }

  historyRenderedStart = start
  messages.scrollTop = oldTop + (messages.scrollHeight - oldHeight)
  historyHasOlder = start > 0
  historyOlderLoading = false
  historyLoader.hidden = true
  updateScrollButton()
}

/** 滚到顶部后按需加载更早的一批消息 */
function requestOlderHistory(): void {
  if (!historyHasOlder || historyOlderLoading || historyPrefillRunning) return
  historyOlderLoading = true
  historyLoader.hidden = false

  if (historyAllMessages) {
    // 接口路径：数据都在内存里，只差渲染
    requestAnimationFrame(() => renderOlderFromMemory())
    return
  }

  window.ds?.loadOlderQuickHistory()
}

function addThinking(): void {
  if (thinkingEl) return
  const group = document.createElement('div')
  // 等待动画占的是「AI 回答组」的位置，上边距和回答保持一致
  group.className = 'msg-group msg-group-thinking'
  const box = document.createElement('div')
  box.className = 'thinking'
  box.innerHTML = '<i></i><i></i><i></i>'
  group.appendChild(box)
  messagesInner.appendChild(group)
  thinkingEl = group
}

function removeThinking(): void {
  thinkingEl?.remove()
  thinkingEl = null
}

function clearMessages(): void {
  historyLandingGroup = null
  clearSendAlign()
  historyHasOlder = false
  historyOlderLoading = false
  historyLazyArmed = false
  historyAllMessages = null
  historyRenderedStart = 0
  historyPrefillRunning = false
  historyLandingPending = false
  historyLoader.hidden = true
  messagesInner.replaceChildren()
  messages.classList.remove('thinking-locked')
  messagesTail.style.height = '0px'
  streamingBody = null
  thinkingEl = null
  continueButton = null
  editing = false
  editStarting = false
  editSubmitting = false
  editGroup = null
  editExistingIds.clear()
  regenSubmitting = false
  regenGroup = null
  setEditingUi(false)
  syncUserMessageActions()
}

// ── 「继续生成」按钮 ─────────────────────────────────────────

/** 当前位置上的「继续生成」胶囊（只有最新一条被截断的回答才有） */
let continueButton: HTMLButtonElement | null = null
/** 继续生成时复用的那条 AI 气泡（避免在下面再多出一个重复气泡） */
let continueBody: HTMLElement | null = null

function hideContinueButton(): void {
  if (!continueButton) return
  const actions = continueButton.parentElement
  continueButton.remove()
  actions?.classList.remove('has-continue')
  continueButton = null
  continueBody = null
}

/**
 * 在最后一条 AI 回答下方挂出「继续生成」。
 * 操作行原本只有左侧的复制按钮，这里加一个右侧的胶囊。
 */
function showContinueButton(): void {
  hideContinueButton()

  const groups = messagesInner.querySelectorAll('.msg-group')
  const last = groups[groups.length - 1] as HTMLElement | undefined
  if (!last) return

  const actions = last.querySelector('.msg-actions:not(.right)') as HTMLElement | null
  if (!actions) return

  const body = last.querySelector('.msg-ai .body') as HTMLElement | null
  if (!body) return

  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'continue-btn'
  button.textContent = t('quick.continue')
  button.addEventListener('click', () => {
    // 续写的结果是「同一条回答继续变长」，直接复用这条气泡，
    // 不要再多挂一条重复的 AI 消息
    const target = continueBody
    hideContinueButton()
    streamingBody = target
    setStreamingState(target, true)
    busy = true
    stopping = false
    syncSendState()
    window.ds?.continueQuickGeneration()
  })

  actions.classList.add('has-continue')
  actions.appendChild(button)
  continueButton = button
  continueBody = body
  updateScrollButton()
}

// ── 形态切换 ──────────────────────────────────────────────────

/**
 * 只改界面自身的状态，不通知主进程。
 * 主进程推来 mode-changed 时也走这里，避免来回互相调用。
 */
function applyMode(next: QuickMode): void {
  if (mode === next) return
  cancelTrayReserve()
  resetTerminalPanelUi()
  if (historyOpen) applyHistoryPanel(false)
  mode = next
  app.dataset.mode = next

  if (next === 'empty') {
    busy = false
    historyLoading = false
    closeSearchPanel()
    clearAttachments()
    clearMessages()
    topbar.classList.remove('show')
    app.classList.remove('content-enter')
    app.classList.remove('content-leave')
    input.value = ''
  }

  autosize()
  syncSendState()
  syncAppWidth()
  // 布局要等一帧才稳定（展开动画期间高度在变）
  requestAnimationFrame(() => {
    updateScrollButton()
    placeMessagesFade()
  })
}

function switchToContent(): void {
  applyMode('content')
  window.ds?.setQuickMode('content')
}

function resetToEmpty(): void {
  applyMode('empty')
  window.ds?.setQuickMode('empty')
}

// ── 发送 ──────────────────────────────────────────────────────

// ── 修改最新消息 ──────────────────────────────────────────────

function latestUserGroup(): HTMLElement | null {
  const groups = messagesInner.querySelectorAll('.msg-group-user')
  return (groups[groups.length - 1] as HTMLElement | undefined) ?? null
}

function latestAnswerGroup(): HTMLElement | null {
  const groups = messagesInner.querySelectorAll('.msg-group-ai')
  return (groups[groups.length - 1] as HTMLElement | undefined) ?? null
}

function regenerateAnswer(group: HTMLElement): void {
  if (busy || stopping || historyLoading || editing || regenSubmitting) return
  if (group !== latestAnswerGroup()) return
  regenSubmitting = true
  regenGroup = group
  syncUserMessageActions()
  window.ds?.regenerateLatestAnswer()
}

function setEditingUi(on: boolean): void {
  app.classList.toggle('is-editing', on)
  cancelEditButton.hidden = !on
  modifyEditButton.hidden = !on
  if (!on) {
    modifyEditButton.disabled = true
    cancelEditButton.disabled = false
  }
  syncSendState()
  syncUserMessageActions()
}

function replaceUserMessageContent(
  group: HTMLElement,
  text: string,
  attachmentList: AttachmentInfo[],
): void {
  const user = group.querySelector('.msg-user') as HTMLElement | null
  const bubble = user?.querySelector('.bubble') as HTMLElement | null
  if (!user || !bubble) return
  bubble.textContent = text
  user.querySelector('.msg-attachments')?.remove()
  const row = buildSentAttachments(attachmentList)
  if (row) {
    user.insertBefore(row, bubble)
    user.classList.toggle('no-text', text.trim().length === 0)
  } else {
    user.classList.remove('no-text')
  }
}

async function startEdit(group: HTMLElement): Promise<void> {
  if (editing || editStarting || busy || stopping || historyLoading) return
  if (group !== latestUserGroup()) return
  const data = userMessageData.get(group)
  if (!data) return

  if (searchPanelOpen) closeSearchPanel()
  if (attachmentPanelOpen) closeAttachmentPanel()
  editStarting = true
  try {
    const result = await window.ds?.startEdit()
    if (!result?.ok) {
      showAttachmentNotice(result?.error || t('quick.editOpenFailed'))
      return
    }
    editDraftText = input.value
    editDraftAttachments = attachments.slice()
    const existing = (data.attachments ?? []).map((attachment) => ({
      ...attachment,
      status: 'ready' as const,
      error: undefined,
      retryable: undefined,
    }))
    editExistingIds = new Set(existing.map((attachment) => attachment.id))
    attachments = existing
    editing = true
    editSubmitting = false
    editGroup = group
    input.value = data.text.slice(0, MAX_INPUT_CHARS)
    autosize()
    renderAttachmentTray()
    setEditingUi(true)
    attachmentStatusUntil = Date.now() + 30_000
    scheduleAttachmentStatusPoll()
    focusInput()
    input.setSelectionRange(input.value.length, input.value.length)
  } finally {
    editStarting = false
  }
}

async function cancelEdit(): Promise<void> {
  if (!editing || editSubmitting) return
  editing = false
  editGroup = null
  editExistingIds.clear()
  input.value = editDraftText
  attachments = editDraftAttachments
  editDraftText = ''
  editDraftAttachments = []
  attachmentStatusUntil = 0
  setEditingUi(false)
  renderAttachmentTray()
  autosize()
  await window.ds?.cancelEdit()
  focusInput()
}

function submitEdit(): void {
  if (!editing || editSubmitting) return
  clampInputLength()
  const text = input.value.trim()
  if (!text && attachments.length === 0) return
  if (
    attachments.some(
      (attachment) =>
        !attachment.terminal &&
        (attachment.status === 'error' || attachment.status === 'uploading'),
    )
  ) {
    showAttachmentNotice(t('quick.attachProcessing'))
    return
  }

  editSubmitting = true
  syncEditButtonState()
  const attachmentIds = attachments
    .filter((attachment) => !editExistingIds.has(attachment.id))
    .map((attachment) => attachment.id)
  window.ds?.submitEdit({
    text,
    attachmentIds,
    deepThink: isPressed(deepThinkButton),
    // 「智能搜索」已从面板移除，固定保持开启
    smartSearch: true,
  })
}

/** 主进程确认网页已经开始重新生成：删掉旧回答，进入等待态 */
function applyRegenerateOnAnswerStart(): void {
  const group = regenGroup
  if (!regenSubmitting || !group) return
  const user = latestUserGroup()
  group.remove()
  streamingBody = null
  thinkingEl = null
  continueBody = null
  hideContinueButton()
  regenSubmitting = false
  regenGroup = null
  if (historyAllMessages && historyAllMessages.length) {
    const last = historyAllMessages[historyAllMessages.length - 1]
    if (last.role === 'ai') historyAllMessages.pop()
  }
  if (user) alignMessageToTop(user, false)
  addThinking()
  updateScrollButton()
  syncUserMessageActions()
}

/** 主进程确认网页已经接受修改：替换用户消息、删掉原回答，然后进入等待态 */
function applyEditOnAnswerStart(): void {
  const group = editGroup
  if (!editing || !group) return
  const text = input.value.trim()
  const editedAttachments = attachments.slice()

  replaceUserMessageContent(group, text, editedAttachments)
  let node = group.nextElementSibling
  while (node) {
    const next = node.nextElementSibling
    node.remove()
    node = next
  }

  if (historyAllMessages) {
    let index = -1
    for (let i = historyAllMessages.length - 1; i >= 0; i -= 1) {
      if (historyAllMessages[i].role === 'user') {
        index = i
        break
      }
    }
    if (index >= 0) {
      historyAllMessages[index] = {
        ...historyAllMessages[index],
        text,
        attachments: editedAttachments.length ? editedAttachments : undefined,
      }
      historyAllMessages.length = index + 1
    }
  }

  userMessageData.set(group, {
    text,
    attachments: editedAttachments.length ? editedAttachments : undefined,
  })
  // 和普通发送一样，把修改后的用户消息顶到可视区顶部，新回答才会出现在眼前
  if (group.isConnected) alignMessageToTop(group, false)
  // 清掉旧回答留下的流式状态，否则深度思考的第一条事件可能挂到旧气泡上
  streamingBody = null
  thinkingEl = null
  continueBody = null
  hideContinueButton()
  editing = false
  editSubmitting = false
  editGroup = null
  editExistingIds.clear()
  attachments = []
  input.value = ''
  editDraftText = ''
  editDraftAttachments = []
  attachmentStatusUntil = 0
  setEditingUi(false)
  renderAttachmentTray()
  autosize()
  addThinking()
  updateScrollButton()
  syncUserMessageActions()
}

function submit(): void {
  if (editing || editSubmitting) return
  clampInputLength()
  const text = input.value.trim()
  const selectedAttachments = attachments.slice()
  // 有文字或附件才能发；stopping 时等主进程确认前不要发下一条
  if ((!text && !selectedAttachments.length) || busy || stopping || historyLoading) return
  /*
   * 和网页保持一致：只要还有异常附件，就不能发送。
   * 用户必须移除异常文件，或者点击「重新上传」成功后才能继续。
   */
  if (
    selectedAttachments.some(
      (attachment) => !attachment.terminal && attachment.status === 'error',
    )
  ) {
    showAttachmentSendError()
    return
  }
  if (
    selectedAttachments.some(
      (attachment) =>
        !attachment.terminal &&
        (attachment.status === 'uploading' || attachment.status === 'parsing'),
    )
  ) {
    showAttachmentNotice(t('quick.attachProcessing'))
    return
  }

  // 发了新消息，上一条被截断的回答就不能再继续了
  hideContinueButton()
  if (historyOpen) {
    applyHistoryPanel(false)
    window.ds?.toggleQuickHistory(false)
  }

  /*
   * 空态 → 有内容态。
   * 动效暂时关闭：主进程直接切到最终窗口，内容也跟着直接出现。
   * 恢复动效时取消下面 content-enter 那段注释即可。
   */
  const enteringContent = mode === 'empty'

  const terminalTargets = selectedAttachments
    .filter(
      (attachment): attachment is AttachmentInfo & { terminalId: string } =>
        attachment.terminal === true && typeof attachment.terminalId === 'string',
    )
    .map((attachment) => ({
      windowId: attachment.terminalId,
      cardId: attachment.id,
      name: attachment.name,
    }))
  const payload: QuickSubmitPayload = {
    text,
    attachmentIds: selectedAttachments
      .filter((attachment) => !attachment.terminal)
      .map((attachment) => attachment.id),
    terminalTargets,
    deepThink: isPressed(deepThinkButton),
    // 「智能搜索」已从面板移除，固定保持开启
    smartSearch: true,
    // 空态发出的消息 = 新对话的第一条，主进程会先开新会话
    startNewChat: enteringContent,
  }

  /*
   * 动效暂时关闭，直接展示最终效果：
   *
   * if (enteringContent) {
   *   app.classList.add('content-enter')
   *   // 兜底：万一没收到 transition-done，也不要把内容永久藏着
   *   window.setTimeout(() => app.classList.remove('content-enter'), 1500)
   * }
   */

  // 先把反馈给到用户：切形态 + 画出自己那条气泡，然后再等回答
  switchToContent()
  const bubble = appendMessage(
    'user',
    text,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    selectedAttachments.length ? selectedAttachments : undefined,
  )
  /*
   * 点发送后托盘立刻消失；先暂存这一批附件，只有主进程在真正点下发送前
   * 报错（例如网页仍然拒绝发送）时才恢复，避免用户看到附件已经发走。
   */
  pendingSubmission = selectedAttachments
  attachments = []
  attachmentStatusUntil = 0
  renderAttachmentTray()
  addThinking()

  // 先清空输入框并恢复输入区高度，再对齐用户消息，
  // 否则长文本刚发出去时输入区还很高，消息区高度不对，最后 5 行的落点会偏。
  busy = true
  input.value = ''
  autosize()

  // 新消息顶到「顶栏下方 10px」，长消息只保留最后 5 行
  const group = bubble.closest('.msg-group') as HTMLElement | null
  // 第一条（空态→有内容态）不做滚动动画，直接落位
  if (group) alignMessageToTop(group, !enteringContent)
  if (group && enteringContent) scheduleSendAlign(group)
  updateScrollButton()

  syncSendState()
  syncUserMessageActions()
  // 发送后光标留在输入框，方便接着写下一句
  focusInput()

  window.ds?.submitQuickMessage(payload)
}

// ── 主进程推来的事件 ──────────────────────────────────────────

window.ds?.onQuickEvent((event: QuickEvent) => {
  switch (event.type) {
    case 'answer-update': {
      if (!streamingBody) {
        const ensured = ensureStreamingAnswerGroup()
        if (!ensured) break
        streamingBody = ensured.body
      }

      const group = streamingBody.closest('.msg-group') as HTMLElement | null
      const thinkBlock = group?.querySelector('.think-block') as HTMLElement | null
      if (group && thinkBlock) {
        const status = thinkBlock.dataset.status
        if (
          status === 'thinking' ||
          thinkBlock.classList.contains('is-collapsing') ||
          thinkBlock.dataset.animating === '1'
        ) {
          // 主进程已经做了思考闸门；这里再兜一层，动画期间也不先吐正文
          if (status !== 'stopped') {
            pendingAnswers.set(group, { body: streamingBody, text: event.text, html: event.html })
          }
          updateScrollButton()
          break
        }
        if (status === 'stopped') {
          updateScrollButton()
          break
        }
      }

      removeThinking()
      renderStreamingAnswerUpdate(streamingBody, event.text, event.html)
      // 设计稿：生成过程中不自动滚动，只更新「滚动到底部」按钮
      updateScrollButton()
      break
    }

    case 'answer-thinking': {
      let group = streamingBody?.closest('.msg-group') as HTMLElement | null
      if (!group && busy) {
        const ensured = ensureStreamingAnswerGroup()
        group = ensured?.group ?? null
      }
      // 没有正在生成的新气泡时不能退回去挂到上一条回答上
      if (!group) break

      if (typeof event.answerIndex === 'number') {
        groupAnswerIndex.set(group, event.answerIndex)
      }

      attachThinking(group, event.thinking, { collapsed: false })

      const aggregate =
        event.thinking.aggregateSearch ?? aggregateFromThinking(event.thinking)
      if (aggregate) {
        const existing = groupSearchInfo.get(group)
        const existingHasDetails =
          !!existing && existing.sources.some((source) => source.url)
        // 已经拿到完整详情就不要被摘要覆盖
        if (!existingHasDetails) {
          const info = thinkingSearchInfo(aggregate)
          groupSearchInfo.set(group, info)
          // 已经挂出胶囊时，随着网页真实数量更新摘要
          if (group.querySelector('.search-pill')) addSearchBottom(group, info)
        }
        if (!busy) completeSearchBottom(group)
      }
      updateScrollButton()
      break
    }

    case 'answer-search-info': {
      let group = streamingBody?.closest('.msg-group') as HTMLElement | null
      if (!group) group = latestAnswerGroup()
      if (!group) break

      if (typeof event.answerIndex === 'number') {
        groupAnswerIndex.set(group, event.answerIndex)
      }
      groupSearchInfo.set(group, event.info)

      if (group.querySelector('.think-block')) {
        // 深度思考时搜索结果在思考块内部，这里只补底部聚合胶囊
        addSearchBottom(group, event.info)
      } else {
        attachSearchUi(group, event.info)
      }
      // 结果栏此时可能还在 loading，补到完整数据后直接渲染
      if (searchPanelOpen && activeSearchGroup === group && activeSearchIndex === undefined) {
        renderSearchPanel(event.info)
        searchPanelList.scrollTop = 0
      }
      updateScrollButton()
      break
    }

    case 'answer-search-summary': {
      let group = streamingBody?.closest('.msg-group') as HTMLElement | null
      if (!group && busy) {
        const ensured = ensureStreamingAnswerGroup()
        group = ensured?.group ?? null
      }
      if (!group) break

      if (typeof event.answerIndex === 'number') {
        groupAnswerIndex.set(group, event.answerIndex)
      }

      // 开了深度思考时搜索气泡在思考块里，不再挂顶部搜索气泡
      if (group.querySelector('.think-block')) break

      const existing = groupSearchInfo.get(group)
      // 详情已经先到了就不要被摘要覆盖
      if (existing && existing.sources.some((source) => source.url)) break

      const info = searchInfoFromSummary(event.summary)
      groupSearchInfo.set(group, info)
      if (!group.querySelector('.search-top')) attachSearchUi(group, info, false)
      if (!busy) completeSearchBottom(group)
      // 结果栏的完整数据等用户点击入口时再按需拉取，这里不动面板内容
      break
    }

    case 'answer-done': {
      removeThinking()
      const finishedGroup = streamingBody?.closest('.msg-group') as HTMLElement | null
      if (finishedGroup) {
        markThinkingDone(finishedGroup)
        completeSearchBottom(finishedGroup)
        finishedGroup.classList.remove('is-streaming')
      }
      releaseTail()
      streamingBody = null
      busy = false
      stopping = false
      hideContinueButton()
      syncSendState()
      syncUserMessageActions()
      updateScrollButton()
      // 回答结束，光标回到输入框
      focusInput()
      break
    }

    case 'answer-stopped': {
      const wasStopping = stopping
      stopping = false

      if (!event.stopped) {
        /*
         * 停止没生效，页面其实还在生成：
         * 把按钮恢复成停止态，继续等回答更新。
         * 如果这期间回答已经自己结束了（wasStopping 已被清掉），就不用管。
         */
        if (wasStopping) {
          busy = true
          syncSendState()
          syncUserMessageActions()
        }
        break
      }

      removeThinking()
      const stoppedGroup = streamingBody?.closest('.msg-group') as HTMLElement | null
      if (stoppedGroup) {
        markThinkingStopped(stoppedGroup)
        completeSearchBottom(stoppedGroup)
        stoppedGroup.classList.remove('is-streaming')
      }
      releaseTail()
      streamingBody = null
      busy = false
      syncSendState()
      syncUserMessageActions()
      // DeepSeek 只有最新一条被截断的回答会给出「继续生成」
      if (event.canContinue) showContinueButton()
      updateScrollButton()
      focusInput()
      break
    }

    case 'mode-changed': {
      applyMode(event.mode)
      // 收回空态之后，用户多半是要马上打字
      if (event.mode === 'empty') focusInput()
      break
    }

    case 'transition-done': {
      // 展开动画结束，内容淡入
      app.classList.remove('content-enter')
      placeMessagesFade()
      realignSendGroup()

      // 历史对话的落点：窗口动画结束后再精确对齐一次最后一条用户消息
      if (historyLandingPending && mode === 'content') {
        const users = messagesInner.querySelectorAll('.msg-user')
        const lastUser = users[users.length - 1] as HTMLElement | undefined
        const group = lastUser?.closest('.msg-group') as HTMLElement | null
        if (group) alignMessageToTop(group, false)
        updateScrollButton()
        historyLandingPending = false
      }
      break
    }

    case 'conversation-cleared': {
      // 退出登录：释放历史对话的 Markdown HTML 缓存
      clearMarkdownCache()
      resetToEmpty()
      break
    }

    case 'error': {
      if (editing) {
        editSubmitting = false
        syncEditButtonState()
        showAttachmentNotice(event.message)
        break
      }
      if (regenSubmitting) {
        regenSubmitting = false
        regenGroup = null
        syncUserMessageActions()
        showAttachmentNotice(event.message)
        break
      }
      removeThinking()
      const errorGroup = streamingBody?.closest('.msg-group') as HTMLElement | null
      if (errorGroup) {
        pendingAnswers.delete(errorGroup)
        markThinkingStopped(errorGroup)
      }
      messages.classList.remove('thinking-locked')
      releaseTail()
      setStreamingState(streamingBody, false)
      streamingBody = null
      historyLoading = false
      busy = false
      stopping = false
      /*
       * 主进程在真正点发送前失败：恢复刚才暂存的附件，
       * 用户可以直接重试/移除，而不是看着托盘已经空了。
       */
      if (pendingSubmission) {
        attachments = pendingSubmission
        pendingSubmission = null
        attachmentStatusUntil = Date.now() + 30_000
        renderAttachmentTray()
        scheduleAttachmentStatusPoll()
      }
      appendMessage('ai', `${t('quick.error')}：${event.message}`)
      syncSendState()
      syncUserMessageActions()
      updateScrollButton()
      break
    }

    case 'history-shortcut': {
      if (busy || stopping || historyLoading || editing) break
      if (historyOpen) {
        applyHistoryPanel(false)
        window.ds?.toggleQuickHistory(false)
        break
      }
      requestHistoryToggle(true)
      break
    }

    case 'terminal-panel': {
      if (event.open) terminalPanelOpen = true
      else resetTerminalPanelUi()
      break
    }

    case 'terminal-toggle': {
      toggleTerminalFromList(event.id)
      break
    }

    case 'terminal-attachment-ready': {
      terminalSentAttachments.set(event.cardId, event.attachment)
      const cards = Array.from(
        messagesInner.querySelectorAll<HTMLButtonElement>('.msg-attachment'),
      ).filter((card) => card.dataset.attachmentId === event.cardId)
      for (const card of cards) {
        if (card.dataset.terminalReady === '1') continue
        card.dataset.terminalReady = '1'
        card.disabled = false
        card.classList.add('previewable')
        card.addEventListener('click', () => void openAttachmentPreview(event.attachment))
      }
      break
    }

    case 'history-panel': {
      applyHistoryPanel(event.open)
      break
    }

    case 'history-start': {
      applyHistoryPanel(false)
      closeSearchPanel()
      clearAttachments()
      clearMessages()
      addThinking()
      historyLoading = true
      historyHasOlder = false
      historyOlderLoading = false
      historyLazyArmed = false
      historyAllMessages = null
      historyRenderedStart = 0
      historyLoader.hidden = true
      busy = false
      stopping = false
      syncSendState()
      break
    }

    case 'history-loaded': {
      removeThinking()
      historyLoader.hidden = true
      historyRenderEpoch += 1
      clearMessages()
      historyAllMessages = null
      historyRenderedStart = 0
      historyPrefillRunning = false

      const loadedMessages = markTerminalHistoryAttachments(event.messages)
      if (event.source === 'api') {
        const plan = renderApiHistoryInitial(loadedMessages)
        const epoch = historyRenderEpoch
        historyPrefillRunning = true
        // 双 rAF：先让最后一组完成一次绘制，再补两页缓冲
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            renderApiHistoryOlderBuffer(epoch, plan.all, plan.lastUser)
          })
        })
      } else {
        for (const message of loadedMessages) {
          appendMessage(
            message.role === 'user' ? 'user' : 'ai',
            message.text,
            message.html,
            message.markdown,
            message.key,
            message.search,
            message.thinking,
            message.attachments,
          )
        }
        historyHasOlder = event.hasOlder
      }

      historyLoading = false
      historyOlderLoading = false
      historyLazyArmed = false
      historyLandingPending = true
      busy = false
      stopping = false
      syncSendState()

      /*
       * 进入历史对话后的落点：最后一条用户消息的气泡顶端对齐到
       * 「顶栏下方 10px」—— 和空态发第一条消息时的位置一致。
       * 这样能先看清自己最后问了什么，再往下看回答。
       */
      requestAnimationFrame(() => {
        const users = messagesInner.querySelectorAll('.msg-user')
        const lastUser = users[users.length - 1] as HTMLElement | undefined
        const group = lastUser?.closest('.msg-group') as HTMLElement | null
        if (mode === 'content' && group) {
          alignMessageToTop(group, false)
          // 等字体/图片/代码块和窗口展开动画都稳定后再对齐一次，
          // 防止后面的内容把气泡顶偏
          const landingGroup = group
          const landingScrollTop = messages.scrollTop
          historyLandingGroup = group
          window.setTimeout(() => {
            if (historyLandingGroup !== landingGroup || !landingGroup.isConnected) return
            if (mode !== 'content') return
            // 用户已经自己滚动过，就不要再抢位置
            if (Math.abs(messages.scrollTop - landingScrollTop) > 2) {
              historyLandingGroup = null
              return
            }
            alignMessageToTop(landingGroup, false)
            updateScrollButton()
            historyLandingGroup = null
            historyLandingPending = false
          }, 450)
        } else {
          messages.scrollTop = messages.scrollHeight
        }
        updateScrollButton()
        focusInput()
      })
      break
    }

    case 'history-prepended': {
      prependMessages(markTerminalHistoryAttachments(event.messages))
      historyHasOlder = event.hasOlder
      historyOlderLoading = false
      historyLoader.hidden = true
      break
    }

    case 'answer-start': {
      // 重新生成被网页接受：删掉旧回答，进入普通等待态
      if (regenSubmitting) applyRegenerateOnAnswerStart()
      // 修改消息被网页接受：替换原问题、删掉原回答，然后进入普通等待态
      if (editSubmitting) applyEditOnAnswerStart()
      // 提交时已经放过呼吸点；继续生成时这里负责切回「停止」态
      busy = true
      stopping = false
      hideContinueButton()
      // 网页已经接受消息，之前暂存的附件不需要再恢复
      pendingSubmission = null
      if (attachments.length) clearAttachments()
      syncSendState()
      syncUserMessageActions()
      break
    }
  }
})

// ── 交互绑定 ──────────────────────────────────────────────────

function clampInputLength(): void {
  if (input.value.length > MAX_INPUT_CHARS) {
    input.value = input.value.slice(0, MAX_INPUT_CHARS)
  }
}

input.addEventListener('input', () => {
  clampInputLength()
  autosize()
  syncSendState()
})

input.addEventListener('keydown', (event) => {
  // 列表展开时，回车留给列表确认，不要发送消息
  if (historyOpen || terminalPanelOpen) {
    if (event.key === 'Enter') event.preventDefault()
    return
  }

  // isComposing：中文输入法选词时的回车不能当成发送
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    submit()
  }
})

// 列表展开时：快捷窗口保持焦点，把上下键 / 回车转给独立列表窗口
document.addEventListener('keydown', (event) => {
  if (!historyOpen && !terminalPanelOpen) return
  if (
    event.key === 'ArrowDown' ||
    event.key === 'ArrowUp' ||
    event.key === 'Enter'
  ) {
    event.preventDefault()
    window.ds?.sendQuickListKey(event.key)
  }
})

deepThinkButton?.addEventListener('click', () => togglePressed(deepThinkButton))
historyButton?.addEventListener('click', () => requestHistoryToggle())

// 点快捷窗口里列表按钮以外的任何地方都收起列表（列表本身是独立窗口，点不到这里）
app.addEventListener(
  'pointerdown',
  (event) => {
    if (!historyOpen && !terminalPanelOpen) return
    const target = event.target as Node | null
    // 点两个列表按钮本身不算「点外面」：下一次列表会直接切换，避免先隐藏再出现
    if (target && (appButton.contains(target) || historyButton.contains(target))) return
    if (terminalPanelOpen) closeTerminalPanel()
    if (historyOpen) {
      applyHistoryPanel(false)
      window.ds?.toggleQuickHistory(false)
    }
  },
  true,
)

// Markdown 里的链接：一律用系统浏览器打开，不让面板自己导航
messagesInner.addEventListener('click', (event) => {
  const target = event.target as HTMLElement | null

  // 历史接口路径的引用角标只是 <span class="md-cite">N</span>，没有 href；
  // 用当前回答的搜索结果把 N 映射回来源 URL。
  const numericCite = target?.closest('.md-cite:not(.md-cite-brand)') as HTMLElement | null
  if (numericCite && !numericCite.closest('a')) {
    const group = numericCite.closest('.msg-group') as HTMLElement | null
    const info = group ? groupSearchInfo.get(group) : undefined
    const index = Number((numericCite.textContent || '').trim())
    const source =
      info?.sources.find((item) => item.citeIndex === index) ||
      (Number.isInteger(index) && index > 0 ? info?.sources[index - 1] : undefined)
    const url = numericCite.dataset.citeUrl || source?.url
    if (url) {
      event.preventDefault()
      window.ds?.openExternal(url)
      return
    }
  }

  const link = target?.closest('a')
  if (!link) return
  event.preventDefault()
  const href = link.getAttribute('href') || ''
  if (href.startsWith('#')) {
    // Markdown 脚注等站内锚点：在消息区内滚动过去
    try {
      const dest = messagesInner.querySelector(href)
      dest?.scrollIntoView({ block: 'center' })
    } catch {
      // 非法选择器忽略
    }
    return
  }
  if (href) window.ds?.openExternal(href)
})

// 滚动时更新「滚动到底部」按钮；滚到历史顶部时按需加载更早消息
messages.addEventListener('scroll', () => {
  updateScrollButton()
  collapseTailAtBottom()
  if (
    historyLazyArmed &&
    historyHasOlder &&
    !historyOlderLoading &&
    messages.scrollTop <= 24
  ) {
    requestOlderHistory()
  }
}, { passive: true })

// 触控板/鼠标向上滑到顶：加载更早的消息
messages.addEventListener('wheel', (event) => {
  if (event.deltaY >= 0) return
  if (messages.scrollTop > OLDER_TRIGGER) return
  historyLazyArmed = true
  requestOlderHistory()
}, { passive: true })

// 拖滚动条/键盘滚动时，先标记用户主动滚动过
messages.addEventListener('pointerdown', () => {
  historyLazyArmed = true
}, { passive: true })
messages.addEventListener(
  'scrollend',
  () => {
    if (!suppressScrollButton) return
    suppressScrollButton = false
    if (suppressScrollTimer) {
      window.clearTimeout(suppressScrollTimer)
      suppressScrollTimer = undefined
    }
    updateScrollButton()
  },
  { passive: true },
)
const scrollObserver = new ResizeObserver(updateScrollButton)
scrollObserver.observe(messages)
scrollObserver.observe(messagesInner)

scrollBottomButton.addEventListener('click', () => {
  // 点下去立刻收起，不等滚到底部
  suppressScrollButtonDuringAnimation()
  // 先收掉补位空间，再滚到真正的底部；否则会滚进 last message 下面的空白
  messagesTail.style.height = '0px'
  messages.scrollTo({ top: Math.max(0, messages.scrollHeight - messages.clientHeight), behavior: 'smooth' })
  focusInput()
})
sendButton.addEventListener('click', () => {
  if (!busy) {
    submit()
    return
  }

  // 生成中：按钮是「停止生成」
  if (stopping) return

  /*
   * 乐观更新：点下去立刻切回发送态，不等主进程确认。
   * 如果停止失败，answer-stopped(stopped:false) 会把按钮恢复成停止态。
   */
  stopping = true
  busy = false
  syncSendState()
  window.ds?.stopQuickGeneration()
})

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault()
    if (searchPanelOpen) {
      closeSearchPanel()
      return
    }
    if (terminalPanelOpen) {
      closeTerminalPanel()
      focusInput()
      return
    }
    if (historyOpen) {
      applyHistoryPanel(false)
      window.ds?.toggleQuickHistory(false)
      return
    }
    window.ds?.hideQuickWindow()
  }
})

// 鼠标进入窗口顶部 120px 热区才显示顶栏；移出热区或窗口后 1 秒自动消失
function showTopbar(): void {
  if (mode !== 'content') return
  if (topbarTimer) window.clearTimeout(topbarTimer)
  topbarTimer = undefined
  topbar.classList.add('show')
}

function scheduleTopbarHide(): void {
  if (mode !== 'content') return
  if (topbarTimer) window.clearTimeout(topbarTimer)
  topbarTimer = window.setTimeout(() => {
    topbar.classList.remove('show')
    topbarTimer = undefined
  }, TOPBAR_HIDE_DELAY)
}

function handleTopbarPointer(event: MouseEvent): void {
  if (mode !== 'content') return
  const top = app.getBoundingClientRect().top
  if (event.clientY - top <= TOPBAR_SHOW_ZONE) showTopbar()
  else scheduleTopbarHide()
}

window.addEventListener('mousemove', handleTopbarPointer)
document.documentElement.addEventListener('mouseleave', scheduleTopbarHide)

tbClose?.addEventListener('click', () => window.ds?.hideQuickWindow())
tbNewChat?.addEventListener('click', () => {
  /*
   * 动效暂时关闭，直接切回空态。
   * 恢复动效时取消下面两行注释：
   *
   * app.classList.add('content-leave')
   * window.setTimeout(() => app.classList.remove('content-leave'), 1500)
   */
  window.ds?.quickNewChat()
})
tbExpand?.addEventListener('click', () => window.ds?.quickExpand())

// ── 拖动窗口 ──────────────────────────────────────────────────
/*
 * 窗口是透明的，-webkit-app-region: drag 在这种窗口上不可靠，
 * 所以改成手动拖动：按住面板上**没有被控件遮挡**的地方就能移动整个窗口。
 * 消息区排除在外（要能选中文字、滚动），按钮和输入框同理。
 */
app.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return
  // 历史弹框开着时，点哪都只是「关弹框」，不要顺手把窗口拖走
  if (historyOpen) return
  const target = event.target as HTMLElement | null
  if (target?.closest('button, textarea, input, select, a, .messages, .attachment-tray, .attachment-panel')) return
  // 个别情况下 screenX/Y 会是 NaN，不能拿它当拖动起点
  if (!Number.isFinite(event.screenX) || !Number.isFinite(event.screenY)) return

  dragOrigin = { x: event.screenX, y: event.screenY }
  try {
    app.setPointerCapture(event.pointerId)
  } catch {
    // 合成事件下没有活跃指针，捕获失败不影响拖动本身
  }
  window.ds?.beginWindowDrag(event.screenX, event.screenY)
  showTopbar()
  event.preventDefault()
})

app.addEventListener('pointermove', (event) => {
  if (!dragOrigin) return
  if (!Number.isFinite(event.screenX) || !Number.isFinite(event.screenY)) return
  window.ds?.moveWindowDrag(event.screenX, event.screenY)
})

function endWindowDrag(event: PointerEvent): void {
  if (!dragOrigin) return
  dragOrigin = null
  try {
    if (app.hasPointerCapture(event.pointerId)) app.releasePointerCapture(event.pointerId)
    if (searchPanel.hasPointerCapture(event.pointerId)) {
      searchPanel.releasePointerCapture(event.pointerId)
    }
  } catch {
    // 忽略
  }
  window.ds?.endWindowDrag()
}

app.addEventListener('pointerup', endWindowDrag)
app.addEventListener('pointercancel', endWindowDrag)

// 搜索结果栏也可以拖动整个窗口（按钮、链接除外）
searchPanel.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return
  const target = event.target as HTMLElement | null
  if (target?.closest('button, a, input, textarea, select')) return
  if (!Number.isFinite(event.screenX) || !Number.isFinite(event.screenY)) return

  dragOrigin = { x: event.screenX, y: event.screenY }
  try {
    searchPanel.setPointerCapture(event.pointerId)
  } catch {
    // 合成事件下没有活跃指针
  }
  window.ds?.beginWindowDrag(event.screenX, event.screenY)
  showTopbar()
  event.preventDefault()
})

searchPanel.addEventListener('pointermove', (event) => {
  if (!dragOrigin) return
  if (!Number.isFinite(event.screenX) || !Number.isFinite(event.screenY)) return
  window.ds?.moveWindowDrag(event.screenX, event.screenY)
})

searchPanel.addEventListener('pointerup', endWindowDrag)
searchPanel.addEventListener('pointercancel', endWindowDrag)

// 被重新唤出时：焦点回到输入框，并按输入框里**当前**的内容重新量一次高度 ——
// 用户收起面板时可能已经打了一大段字，不能缩回初始尺寸。
window.ds?.onQuickShown(() => {
  // 顺手重拉一次文案 —— 用户可能刚在设置里换了语言
  void loadMessages()
  app.classList.remove('content-enter')
  // 设计稿：隐藏后重新唤起，历史/终端弹框默认收起
  applyHistoryPanel(false)
  resetTerminalPanelUi()
  autosize()
  updateScrollButton()
  focusInputAfterShow()
})

// 主进程确认窗口已经拿到系统焦点后，再补一次（解决首次唤出焦点还在别的 App）
window.ds?.onQuickFocused(() => focusInputAfterShow())

// 移除最后一张卡片：主进程已经把窗口变透明，可以安全重排
window.ds?.onQuickCollapseStart(() => finishCollapseReveal())

// 焦点一回到窗口，光标就落在输入框里（从别的 App 切回来、重新唤出都算）
window.addEventListener('focus', focusInput)
window.addEventListener('blur', stopTerminalPolling)

// 窗口尺寸变化（输入折行、附件托盘、用户缩放有内容态）
window.addEventListener('resize', () => {
  syncAppWidth()
  syncListAnchor()
  placeMessagesFade()
  realignSendGroup()
  const liveBlock = messagesInner.querySelector('.think-block.is-live-thinking') as HTMLElement | null
  if (liveBlock) {
    fitLiveThinkingBody(liveBlock)
    const body = liveBlock.querySelector('.think-body') as HTMLElement | null
    if (body) body.scrollTop = body.scrollHeight
  }
})

/*
 * 点工具栏按钮、复制按钮之后，把光标还给输入框。
 * 消息区的点击不拦 —— 那里要能选中文字。
 */
app.addEventListener('click', (event) => {
  const target = event.target as HTMLElement | null
  if (!target) return
  if (target.closest('.toolbar .tool-btn, .copy-btn')) {
    focusInput()
    return
  }
  if (target.closest('.composer') && !target.closest('textarea, button')) {
    focusInput()
  }
})

void loadMessages()
autosize()
// 附件托盘高度变化时，渐变层跟着重新贴住托盘顶部
if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(() => placeMessagesFade()).observe(attachmentTray)
}

syncSendState()
syncAppWidth()
input.focus()
