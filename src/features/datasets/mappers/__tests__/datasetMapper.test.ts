import { expect, it } from 'vitest'
import { mapItemToDataset } from '../datasetMapper'

const public_id = 'qW3rT5yU7iO9pA1s'

it('fills defaults for a record that only has an id', () => {
  expect(mapItemToDataset({ public_id })).toMatchObject({
    publicId: public_id,
    name: public_id,
    filename: '',
    imagePath: null,
    organism: '',
    isPublic: false,
    defaultRunPublicId: null,
  })
})

it('drops the file extension from the display name only', () => {
  expect(mapItemToDataset({ public_id, filename: 'kidney.imzML' })).toMatchObject({
    name: 'kidney',
    filename: 'kidney.imzML',
  })
})

it('reads 0 in the numeric instrument fields as not filled in', () => {
  const blank = { pixel_size_horizontal: 0, pixel_size_vertical: 0, resolving_power: 0, mz: 0 }
  const file = mapItemToDataset({ public_id, size: 0, ...blank })
  expect(file.pixelSizeHorizontal).toBeUndefined()
  expect(file.pixelSizeVertical).toBeUndefined()
  expect(file.resolvingPower).toBeUndefined()
  expect(file.mz).toBeUndefined()
  // 文件大小的 0 是真实数值
  expect(file.sizeBytes).toBe(0)
})
