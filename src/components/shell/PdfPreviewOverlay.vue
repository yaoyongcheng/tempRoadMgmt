<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { closePdfPreview, usePdfPreview } from '@/composables/usePdfPreview'
import { deliverPdf, type PdfOrientation } from '@/utils/exportApplyPdf'
import {
  buildSafariPrintHref,
  clearPrintHandoffLanding,
  isIosInAppBrowser,
  isIosStandalone,
  isPrintHandoffLanding,
} from '@/utils/printHandoff'
import { useUiStore } from '@/stores/ui'
import AppIcon from '@/components/ui/AppIcon.vue'

/**
 * 导出的 PDF 全屏预览 + 打印（方案 A：window.print() 走手机系统打印）
 *
 * 背景：项目是纯 Web/PWA（含纯 HTTP 部署），网页无法枚举局域网打印机，浏览器也拿不到
 * mDNS / IPP；但 window.print() 不受 HTTPS 限制，会调起系统打印面板（iOS AirPrint /
 * Android 系统打印服务）由系统搜索并选择打印机。因此这里不改 PDF 内容，只在预览层
 * 右上角放「打印」：把与 PDF 内嵌页同一张图交给打印专用图层（@media print 只留它），
 * 点击时同步调用 window.print()（必须在手势里同步，不能先 await）。
 *
 * iOS 桌面图标（standalone）模式下 WebKit 会静默忽略 window.print()（iframe 里也一样），
 * 没有任何网页 API 能绕过；而且 iOS 18 里同源 target=_blank 常被留在应用内打开（闪一下），
 * 所以这里不再依赖“闪转”Safari：点「打印」弹出指引，给出带 print=1 的链接，复制到
 * Safari 手动打开（登录后自动回到预览并尝试调起打印面板），同时保留“尝试自动打开”。
 *
 * 屏幕预览用 <img> 而不是 <iframe src="*.pdf">：iOS Safari iframe 只显第一页、
 * Android Chrome 常直接触发下载，且打印 iframe 里的 PDF 在移动端不可靠。
 * 现有 PDF 本身是单页 JPEG 内嵌，预览图与 PDF 页面完全一致。
 */
const { current } = usePdfPreview()
const ui = useUiStore()

/** iOS 桌面图标打开时走 Safari 交接，其余环境（含 iOS Safari / Android）直接 window.print() */
const iosStandalone = isIosStandalone()
/** 从桌面图标内打开的 Safari 内嵌浏览器（navigator.standalone 仍为 true，但 display-mode 是 browser） */
const iosInApp = isIosInAppBrowser()
const safariHref = ref('')
const previewReady = ref(false)
const printReady = ref(false)
const sharing = ref(false)
/** 桌面图标模式下的 Safari 打印指引弹层 */
const handoffOpen = ref(false)
const copied = ref(false)
const copyFailed = ref(false)
const urlInput = ref<HTMLInputElement | null>(null)
let autoPrintTried = false
let autoPrintTimer: number | undefined

const PAGE_STYLE_ID = 'pdf-print-page-style'

/** 动态 @page 尺寸：申请表 A4 纵向、总图 A4 横向；margin 0 避免浏览器默认页眉页脚占边 */
function setPageStyle(orientation: PdfOrientation): void {
  let el = document.getElementById(PAGE_STYLE_ID) as HTMLStyleElement | null
  if (!el) {
    el = document.createElement('style')
    el.id = PAGE_STYLE_ID
    document.head.appendChild(el)
  }
  el.textContent = `@page { size: A4 ${orientation}; margin: 0; }`
}

function clearPageStyle(): void {
  document.getElementById(PAGE_STYLE_ID)?.remove()
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') closePdfPreview()
}

watch(
  current,
  (doc) => {
    if (autoPrintTimer) {
      window.clearTimeout(autoPrintTimer)
      autoPrintTimer = undefined
    }
    autoPrintTried = false
    previewReady.value = false
    printReady.value = false
    handoffOpen.value = false
    copied.value = false
    copyFailed.value = false
    if (doc) {
      setPageStyle(doc.orientation)
      safariHref.value = buildSafariPrintHref()
      // 从 Safari 交接链接进来的，却仍落在桌面图标里（说明自动跳转被系统拦截，刚才“闪一下”即此情况）：
      // 直接把手动用 Safari 打开的指引弹出来。
      if (iosStandalone && isPrintHandoffLanding()) handoffOpen.value = true
      window.addEventListener('keydown', onKeydown)
    } else {
      clearPrintHandoffLanding()
      clearPageStyle()
      window.removeEventListener('keydown', onKeydown)
    }
  },
  { immediate: true },
)

/** Safari 交接落地（非桌面图标）后图片就绪时自动尝试一次 window.print()；被拦截仍可手动点「打印」 */
watch([current, printReady], ([doc, ready]) => {
  if (!doc || !ready || iosStandalone || autoPrintTried || !isPrintHandoffLanding()) return
  autoPrintTried = true
  autoPrintTimer = window.setTimeout(() => {
    autoPrintTimer = undefined
    if (current.value !== doc) return
    onPrint()
  }, 350)
})

onBeforeUnmount(() => {
  if (autoPrintTimer) window.clearTimeout(autoPrintTimer)
  clearPrintHandoffLanding()
  clearPageStyle()
  window.removeEventListener('keydown', onKeydown)
})

/** 打印：打印图层的 @media print 样式只显示整页图，系统面板负责搜打印机与选择 */
function onPrint(): void {
  const doc = current.value
  if (!doc || iosStandalone) return
  setPageStyle(doc.orientation)
  window.print()
}

/** 打开桌面图标模式的 Safari 打印指引 */
function openHandoff(): void {
  copied.value = false
  copyFailed.value = false
  handoffOpen.value = true
}

function selectUrlInput(event: FocusEvent): void {
  const el = event.target as HTMLInputElement | null
  el?.select()
}

/** 复制交接链接：HTTP 非安全上下文没有 Clipboard API，先同步 execCommand（必须在手势里），失败再退 Clipboard API */
async function copyHandoffUrl(): Promise<void> {
  const text = safariHref.value
  if (!text) return
  copied.value = false
  copyFailed.value = false
  let ok = false
  const input = urlInput.value
  if (input) {
    input.focus()
    input.select()
    input.setSelectionRange(0, text.length)
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    }
  }
  if (!ok) {
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.setAttribute('readonly', '')
      ta.style.position = 'fixed'
      ta.style.top = '-1000px'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      ta.setSelectionRange(0, text.length)
      ok = document.execCommand('copy')
      ta.remove()
    } catch {
      ok = false
    }
  }
  if (!ok && navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text)
      ok = true
    } catch {
      ok = false
    }
  }
  if (ok) {
    copied.value = true
    ui.toast('已复制链接，请到 Safari 地址栏粘贴打开')
  } else {
    copyFailed.value = true
    urlInput.value?.focus()
    urlInput.value?.select()
  }
}

/**
 * 保存 / 导出原 PDF 文件：沿用原有 deliverPdf 能力，不做任何改动。
 * 移动端在安全上下文（HTTPS）下走系统分享面板（可选微信 / 文件等）；
 * 纯 HTTP 部署下按原逻辑直接下载 PDF 文件，可再自行发到微信。
 */
async function onDeliver(): Promise<void> {
  const doc = current.value
  if (!doc || sharing.value) return
  sharing.value = true
  try {
    const result = await deliverPdf(doc.blob, doc.filename, doc.title)
    if (result === 'saved') ui.toast(`已保存 ${doc.filename}`)
    else if (result === 'shared') ui.toast('已分享 PDF')
  } catch (error) {
    console.error('[pdf-preview] 保存/分享 PDF 失败', error)
    ui.toast('保存失败，请重试')
  } finally {
    sharing.value = false
  }
}
</script>

<template>
  <!-- 直接渲染在 App.vue 的 #app-frame 内（absolute 铺满手机壳）：不能 Teleport 到 #app-frame 自身，
       同一次挂载里目标节点还没进 DOM，Vue 会报 Failed to locate Teleport target -->
  <Transition name="pdf-pv">
    <div v-if="current" class="pdf-pv" role="dialog" aria-modal="true" aria-label="PDF 预览">
      <header class="pdf-pv-bar">
        <button type="button" class="pdf-pv-close" aria-label="关闭预览" @click="closePdfPreview">
          <AppIcon name="close" :size="20" />
        </button>
        <div class="pdf-pv-title">
          <b>PDF 预览</b>
          <span>{{ current.filename }}</span>
        </div>
        <!-- iOS 桌面图标模式：window.print() 被系统静默忽略，点「打印」弹出 Safari 打印指引 -->
        <button
          v-if="iosStandalone"
          type="button"
          class="pdf-print-btn"
          aria-label="查看在 Safari 中打印的步骤"
          @click="openHandoff"
        >
          <AppIcon name="print" :size="17" />
          <span>打印</span>
        </button>
        <button
          v-else
          type="button"
          class="pdf-print-btn"
          :disabled="!printReady"
          aria-label="打印 PDF"
          @click="onPrint"
        >
          <AppIcon name="print" :size="17" />
          <span>打印</span>
        </button>
      </header>

      <div class="pdf-pv-stage">
        <div
          class="pdf-pv-paper"
          :class="{ 'is-landscape': current.orientation === 'landscape', 'is-ready': previewReady }"
        >
          <img
            :src="current.dataUrl"
            :alt="current.title"
            draggable="false"
            @load="previewReady = true"
          />
        </div>
      </div>

      <footer class="pdf-pv-foot">
        <p v-if="iosStandalone" class="pdf-pv-hint">
          桌面图标模式下 iOS 不允许网页直接打印：点右上角「打印」查看用 Safari 打印的步骤；也可以直接导出 PDF 文件。
        </p>
        <p v-else-if="iosInApp" class="pdf-pv-hint">
          点右上角「打印」调起系统打印；若没有反应，请点浏览器右上角的分享按钮，选择「打印」。保存或分享 PDF 用下方导出。
        </p>
        <p v-else class="pdf-pv-hint">
          点右上角「打印」由手机系统选择打印机（打印机需支持 AirPrint 隔空打印且与手机同一 Wi-Fi）；保存或分享 PDF 用下方导出。
        </p>
        <button type="button" class="btn ghost block" :disabled="sharing" @click="onDeliver">
          {{ sharing ? '处理中…' : '导出 PDF（保存 / 分享）' }}
        </button>
      </footer>

      <!-- 桌面图标模式的 Safari 打印指引：复制带 print=1 的链接到 Safari 打开（登录后自动预览并尝试打印） -->
      <div v-if="handoffOpen" class="pdf-guide-mask" @click.self="handoffOpen = false">
        <section class="pdf-guide" role="dialog" aria-modal="true" aria-label="在 Safari 中打印">
          <header class="pdf-guide-hd">
            <b>用 Safari 打印</b>
            <button type="button" class="pdf-pv-close" aria-label="关闭打印指引" @click="handoffOpen = false">
              <AppIcon name="close" :size="18" />
            </button>
          </header>
          <p class="pdf-guide-desc">
            从桌面图标打开时，iOS 会拦截网页直接打印（点打印没有反应或页面只闪一下）。请按下面步骤用 Safari 打开本页；登录后会自动回到这张单据的 PDF 预览并尝试调起打印，未弹出时再点一次「打印」即可。
          </p>
          <ol class="pdf-guide-steps">
            <li>点下方「复制本页链接」（已带上自动打开预览的标记）。</li>
            <li>打开手机的 <b>Safari 浏览器</b>，在地址栏粘贴并访问。</li>
            <li>如提示登录，登录后会自动打开这张 PDF 预览，再点右上角「打印」。</li>
          </ol>
          <div class="pdf-guide-url">
            <input
              ref="urlInput"
              :value="safariHref"
              readonly
              aria-label="需要在 Safari 打开的链接"
              @focus="selectUrlInput"
            />
          </div>
          <button type="button" class="btn primary block" @click="copyHandoffUrl">
            {{ copied ? '已复制，请到 Safari 粘贴打开' : copyFailed ? '已选中链接，请长按上方输入框复制' : '复制本页链接' }}
          </button>
          <a class="btn ghost block pdf-guide-try" :href="safariHref" target="_blank" rel="noopener">
            尝试自动打开 Safari（部分系统会拦截）
          </a>
          <button type="button" class="btn ghost block" @click="handoffOpen = false">关闭</button>
        </section>
      </div>
    </div>
  </Transition>

  <!-- 打印专用图层直接挂 body：@media print 时只显示这一张纸，其余界面全部隐藏 -->
  <Teleport to="body">
    <div
      v-if="current"
      id="pdf-print-root"
      class="pdf-print-root"
      :class="{ 'is-landscape': current.orientation === 'landscape' }"
      aria-hidden="true"
    >
      <img :src="current.dataUrl" alt="" draggable="false" @load="printReady = true" />
    </div>
  </Teleport>
</template>

<style scoped>
.pdf-pv {
  position: absolute;
  inset: 0;
  /* 压过底部抽屉遮罩（.mask z-index:100），低于轻提示（.toast z-index:120） */
  z-index: 110;
  display: flex;
  flex-direction: column;
  background: #e9eef6;
  color: var(--text);
}

.pdf-pv-enter-active,
.pdf-pv-leave-active {
  transition: opacity var(--dur-base, 0.2s) ease;
}

.pdf-pv-enter-from,
.pdf-pv-leave-to {
  opacity: 0;
}

.pdf-pv-bar {
  flex: none;
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  padding: calc(8px + env(safe-area-inset-top)) 12px 8px;
  background: #fff;
  border-bottom: 1px solid var(--line);
}

.pdf-pv-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--text);
}

.pdf-pv-close:active {
  background: var(--bg);
}

.pdf-pv-title {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.pdf-pv-title b {
  font-size: 16px;
  font-weight: 600;
  line-height: 1.25;
}

.pdf-pv-title span {
  overflow: hidden;
  color: var(--sub);
  font-size: 12px;
  line-height: 1.3;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.pdf-print-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 38px;
  padding: 0 15px;
  border: 0;
  border-radius: 10px;
  background: var(--primary);
  box-shadow: 0 4px 12px rgba(59, 124, 255, 0.28);
  color: #fff;
  font-size: 15px;
  font-weight: 600;
  white-space: nowrap;
  text-decoration: none;
  transition: transform var(--dur-tap, 0.15s) ease, opacity var(--dur-fast, 0.15s) ease;
}

.pdf-print-btn:disabled {
  opacity: 0.55;
  box-shadow: none;
}

.pdf-print-btn:active:not(:disabled) {
  transform: scale(0.96);
}

.pdf-pv-stage {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 16px;
  overflow: auto;
  -webkit-overflow-scrolling: touch;
}

.pdf-pv-paper {
  flex: none;
  width: 100%;
  max-width: 420px;
  overflow: hidden;
  border-radius: 2px;
  background: #fff;
  box-shadow: 0 6px 24px rgba(15, 23, 42, 0.16);
}

.pdf-pv-paper img {
  display: block;
  width: 100%;
  height: auto;
  opacity: 0;
  transition: opacity 0.15s ease;
}

.pdf-pv-paper.is-ready img {
  opacity: 1;
}

.pdf-pv-foot {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px calc(10px + env(safe-area-inset-bottom));
  background: #fff;
  border-top: 1px solid var(--line);
}

.pdf-pv-hint {
  margin: 0;
  color: var(--sub);
  font-size: 13px;
  line-height: 1.5;
  text-align: center;
}

.pdf-pv-foot .btn {
  width: 100%;
}

.pdf-guide-mask {
  position: absolute;
  inset: 0;
  z-index: 3;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  background: rgba(15, 23, 42, 0.45);
}

.pdf-guide {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 88%;
  overflow: auto;
  padding: 14px 16px calc(14px + env(safe-area-inset-bottom));
  border-radius: 18px 18px 0 0;
  background: #fff;
  color: var(--text);
}

.pdf-guide-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.pdf-guide-hd b {
  font-size: 17px;
  font-weight: 600;
}

.pdf-guide-desc {
  margin: 0;
  color: var(--sub);
  font-size: 13px;
  line-height: 1.55;
}

.pdf-guide-steps {
  margin: 0;
  padding-left: 19px;
  font-size: 13px;
  line-height: 1.7;
}

.pdf-guide-url input {
  box-sizing: border-box;
  width: 100%;
  height: 38px;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--bg);
  color: var(--sub);
  font-size: 12px;
}

.pdf-guide-try {
  text-align: center;
  text-decoration: none;
}
</style>
