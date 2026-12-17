import { afterEach, expect, it, vi } from 'vitest'
import { useImageAttachments } from '../composables/useImageAttachments'
import { fileToImage } from '../utils/imageFile'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function mockImage(width: number, height: number) {
  vi.stubGlobal(
    'Image',
    class {
      width = width
      height = height
      onload?: () => void
      set src(_value: string) {
        this.onload?.()
      }
    },
  )
}

it('normalizes image/jpg uploads to the MIME accepted by storage', async () => {
  mockImage(2, 2)
  const image = await fileToImage(new File(['jpeg'], 'photo.jpg', { type: 'image/jpg' }))
  expect(image.dataUrl).toMatch(/^data:image\/jpeg;base64,/)
})

it('never scales a very thin image down to zero pixels', async () => {
  mockImage(4000, 1)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillRect: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) =>
    callback(new Blob(['x'], { type: 'image/jpeg' })),
  )
  const image = await fileToImage(new File(['x'], 'strip.png', { type: 'image/png' }))
  expect(image).toMatchObject({ width: 1568, height: 1 })
})

it('keeps the four-image limit when paste and file picker overlap', async () => {
  mockImage(2, 2)
  const { images, addFiles } = useImageAttachments()
  const files = Array.from(
    { length: 5 },
    (_, i) => new File(['x'], i + '.png', { type: 'image/png' }),
  )
  await Promise.all(files.map((file) => addFiles([file])))
  expect(images.value).toHaveLength(4)
})
