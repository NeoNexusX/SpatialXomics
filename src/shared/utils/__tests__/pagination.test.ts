import { expect, it } from 'vitest'
import { buildPageList } from '../pagination'

it.each([
  [1, 0, '1'],
  [3, 7, '1 2 3 4 5 6 7'],
  [1, 8, '1 2 3 4 ... 8'],
  [3, 8, '1 2 3 4 ... 8'],
  [4, 8, '1 ... 3 4 5 ... 8'],
  [6, 8, '1 ... 5 6 7 8'],
  [8, 8, '1 ... 5 6 7 8'],
  [10, 20, '1 ... 9 10 11 ... 20'],
])('lists the buttons for page %i of %i', (current, total, expected) => {
  expect(buildPageList(current, total).join(' ')).toBe(expected)
})
