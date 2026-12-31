/**
 * m/z 跳转标记的格式说明。只在当前页面注册了页面动作（工作台可跳）时注入；
 * 其他页面（首页、数据集列表等）返回空串，普通对话的 system prompt 完全不变。
 * 刻意不注册工具：跳转发生在用户点击按钮时，不需要模型参与。
 */
import type { Context } from '@deepseek-ai/cordis'
import { pageActions } from '../../bridge/pageActions'

export const name = 'mz-jump-prompt'
export const inject = ['systemPrompt']

export const MZ_JUMP_PROMPT = [
  '## Clickable m/z values',
  'This page can jump to any m/z the user clicks. Whenever your answer names a specific ion by its m/z, write it as `m/z -> NUMBER`. The interface renders the whole marker as a clickable button (shown verbatim as `m/z -> NUMBER`), so it reads as a jump affordance.',
  '- Use the marker by default for every m/z you mention: candidate ions, annotation rows, peaks in a list or table, the currently selected ion, adduct or isotope peaks. Example: `[M+H]+ at m/z -> NUMBER` or a table cell `m/z -> NUMBER`.',
  '- Leave it out only when the number is not an ion the user could view here: m/z ranges or intervals (`m/z 700–800`), theoretical masses from databases, mass errors or differences (`Δ 21.98 Da`), ppm values, or numbers that are not m/z at all.',
  '- Put only the number after `->` (digits and a decimal point); no units, parentheses, or adduct brackets inside the marker. Keep adduct labels outside it, e.g. `m/z -> NUMBER ([M+H]+)`.',
  '- Write the marker as plain text, not inside a fenced code block or a link; inline backticks around a marker are tolerated but unnecessary.',
].join('\n')

export function apply(ctx: Context) {
  ctx.systemPrompt.section({
    key: 'mz-jump',
    // 放在最后：技能（20）和工具（30）之后，模型对靠后的格式指令更守规矩
    order: 40,
    render: () => (pageActions() ? MZ_JUMP_PROMPT : ''),
  })
}
