/**
 * 气泡文案的高亮切分：只把「时间」和「全幅 / 半幅」挑出来，其余保持默认样式。
 *
 * 页面气泡、PDF 调用框、总图气泡共用这一份规则，三处高亮的词永远一致，
 * 不会出现「页面上时间是高亮的、导出的 PDF 里又不是」。
 *
 * 时间的实际写法有好几种（都在 time.ts 里生成）：
 *   12月9日 14:59–18:00            （车辆时段，en dash 连接；同日不重复日期）
 *   12月9日 18:00–12月10日 18:00    （跨日，结束端带日期）
 *   12月9日 18:00 至 12月10日 18:00 （表单里的写法，用「至」连接）
 *   09:19-18:00                     （总图 / 审批记录的短时段，普通连字符）
 *   次日 18:00–次日 08:30           （不带日期时用「次日 / 当日」）
 * 所以不能按固定表单匹配，而是先找出「日期 / 钟点」这些原子，
 * 再把它们连同中间的空格、连接符一起并成一段连续的高亮。
 */
export interface BubbleTextPart {
  text: string
  /** 需要高亮的片段（时间 / 全幅 / 半幅） */
  hl: boolean
}

/**
 * 时间原子：一个「日期 + 可选星期」或一个「钟点」，
 * 前面允许带「次日 / 当日 / 今日」这类相对日期的说法。
 */
const TIME_ATOM = '(?:次日|当日|今日)?\\s*(?:\\d{1,2}月\\d{1,2}日(?:\\s*周[一二三四五六日天])?|\\d{1,2}:\\d{2})'

/** 时间片段：把相邻的时间原子连同中间的空格、连接符（– - ~ 至 等）并成一段 */
const TIME_RUN = new RegExp(`${TIME_ATOM}(?:\\s*(?:–|—|-|~|～|至)?\\s*${TIME_ATOM})*`, 'g')

/**
 * 幅别：全幅 / 半幅（occupyWidthText 的取值）；
 * 总图气泡用的是同义的「全占 / 半占」（occupyText），一并高亮，避免同一个位置两种写法只亮一半。
 */
const WIDTH_RUN = /全幅|半幅|全占|半占/g

/**
 * 实时地图倒计时：剩余占道：3 时 25 分 / 即将占道：25 分。
 * 整段倒计时加深显示（与时间、幅别同一套高亮规则，颜色由气泡样式决定）。
 */
const COUNTDOWN_RUN = /(?:剩余占道|即将占道)[：:]\s*\d+\s*(?:时\s*\d+\s*)?分/g

/**
 * 把一段文案切成「普通 / 高亮」两种片段。
 * 用等长的布尔掩码标记再合并，两条规则重叠时也不会互相打断。
 */
export function bubbleParts(text: string): BubbleTextPart[] {
  if (!text) return []
  const mask = new Array<boolean>(text.length).fill(false)
  for (const rule of [TIME_RUN, WIDTH_RUN, COUNTDOWN_RUN]) {
    rule.lastIndex = 0
    let match = rule.exec(text)
    while (match) {
      const start = match.index
      const end = start + match[0].length
      for (let i = start; i < end; i += 1) mask[i] = true
      // 空匹配（理论上不会出现）防死循环
      if (match[0].length === 0) rule.lastIndex += 1
      match = rule.exec(text)
    }
  }
  // 高亮段首尾的空格退回去：两段高亮之间、或高亮与普通文字之间不要出现「有色空格」
  for (let i = 0; i < text.length; i += 1) {
    if (!mask[i]) continue
    let end = i
    while (end < text.length && mask[end]) end += 1
    let left = i
    let right = end - 1
    while (left < end && /\s/.test(text[left])) left += 1
    while (right >= left && /\s/.test(text[right])) right -= 1
    for (let k = i; k < left; k += 1) mask[k] = false
    for (let k = right + 1; k < end; k += 1) mask[k] = false
    i = end - 1
  }
  const parts: BubbleTextPart[] = []
  for (let i = 0; i < text.length; i += 1) {
    const hl = mask[i]
    const last = parts[parts.length - 1]
    if (last && last.hl === hl) last.text += text[i]
    else parts.push({ text: text[i], hl })
  }
  return parts
}

/** 片段拼回整串（量宽度、算行数用） */
export function partsText(parts: BubbleTextPart[]): string {
  return parts.map((part) => part.text).join('')
}

/** 高亮片段在整串里的字符区间，画 PDF（canvas 逐段绘制）时用 */
export function highlightRuns(text: string): { start: number; end: number }[] {
  const runs: { start: number; end: number }[] = []
  let offset = 0
  for (const part of bubbleParts(text)) {
    if (part.hl) {
      const last = runs[runs.length - 1]
      if (last && last.end === offset) last.end = offset + part.text.length
      else runs.push({ start: offset, end: offset + part.text.length })
    }
    offset += part.text.length
  }
  return runs
}
