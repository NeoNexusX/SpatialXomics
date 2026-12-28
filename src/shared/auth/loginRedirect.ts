import type { LocationQuery } from 'vue-router'

/** 跳到登录页；redirect 是登录后要回的页面 */
export const loginRoute = (redirect: string) => ({ path: '/login', query: { redirect } })

/** 登录后去哪：有 redirect 就回原来的页面，否则进公开数据集列表 */
export const landingPath = (query: LocationQuery): string =>
  typeof query.redirect === 'string' ? query.redirect : '/datasets'
