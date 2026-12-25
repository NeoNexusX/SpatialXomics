/** 离子极性。界面和后端用的是词表原值 Positive / Negative，算法里统一用小写 */
export type Polarity = 'positive' | 'negative'

/** 「Positive」「pos」「+」等写法归一；空值和认不出的返回 null */
export function normalizePolarity(value: string | null | undefined): Polarity | null {
  const s = (value ?? '').trim().toLowerCase()
  if (s.startsWith('pos') || s === '+') return 'positive'
  if (s.startsWith('neg') || s === '-') return 'negative'
  return null
}
