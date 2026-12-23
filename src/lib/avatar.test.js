import { test, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({ upload: vi.fn(), list: vi.fn(), remove: vi.fn(), updateProfile: vi.fn(), calls: [] }))
vi.mock('../supabaseClient', () => ({
  supabase: {
    storage: {
      from: () => ({
        upload: h.upload, list: h.list, remove: h.remove,
        getPublicUrl: (path) => ({ data: { publicUrl: `https://cdn/${path}` } }),
      }),
    },
  },
}))
vi.mock('./profile', () => ({ updateProfile: h.updateProfile }))

const { savePicture, removePicture } = await import('./avatar')

const photo = (size = 6_000_000) => ({ name: 'IMG_1.HEIC.png', type: 'image/png', size })
const drawImage = vi.fn()

beforeEach(() => {
  h.calls = []
  h.upload.mockReset().mockImplementation(async () => { h.calls.push('upload'); return { error: null } })
  h.updateProfile.mockReset().mockImplementation(async () => { h.calls.push('profile') })
  h.list.mockReset().mockResolvedValue({ data: [{ name: 'avatar.jpg' }, { name: 'avatar.png' }], error: null })
  h.remove.mockReset().mockImplementation(async (paths) => { h.calls.push('remove'); return { data: paths.map((name) => ({ name })), error: null } })
  drawImage.mockReset()
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 4000, height: 3000, close() {} })))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect() {}, drawImage })
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (cb, type) {
    cb(new Blob([`${this.width}x${this.height}`], { type }))
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

test('a photo over the 2 MB storage limit is cropped to a small square JPEG, not refused', async () => {
  await savePicture('u-1', photo())
  const [path, blob, options] = h.upload.mock.calls[0]
  expect(path).toBe('u-1/avatar.jpg')
  expect(await blob.text()).toBe('512x512')
  expect(options).toMatchObject({ upsert: true, contentType: 'image/jpeg' })
  // The middle of the picture: 3000 square, 500 in from the left.
  expect(drawImage.mock.calls[0].slice(1)).toEqual([500, 0, 3000, 3000, 0, 0, 512, 512])
  expect(h.updateProfile).toHaveBeenCalledWith('u-1', { avatar_url: expect.stringMatching(/^https:\/\/cdn\/u-1\/avatar\.jpg\?t=\d+$/) })
})

test('a small picture is not blown up', async () => {
  createImageBitmap.mockResolvedValue({ width: 200, height: 300, close() {} })
  await savePicture('u-1', photo(9000))
  expect(await h.upload.mock.calls[0][1].text()).toBe('200x200')
})

test('older files are deleted, but only once the new picture is on the profile', async () => {
  await savePicture('u-1', photo())
  expect(h.remove).toHaveBeenCalledWith(['u-1/avatar.png'])
  expect(h.calls).toEqual(['upload', 'profile', 'remove'])
})

test('a failed clean-up does not undo a saved picture', async () => {
  h.list.mockResolvedValue({ data: null, error: new Error('down') })
  await expect(savePicture('u-1', photo())).resolves.toBeUndefined()
})

test('a file that is not a picture gets a plain message and nothing is uploaded', async () => {
  createImageBitmap.mockRejectedValue(new Error('The source image could not be decoded.'))
  await expect(savePicture('u-1', photo())).rejects.toThrow(/couldn't open that file/i)
  expect(h.upload).not.toHaveBeenCalled()
})

test('a storage error is never shown raw', async () => {
  h.upload.mockResolvedValue({ error: new Error('The object exceeded the maximum allowed size') })
  await expect(savePicture('u-1', photo())).rejects.toThrow(/didn't upload/i)
  expect(h.updateProfile).not.toHaveBeenCalled()
})

test('removing a picture deletes every file, then clears the profile', async () => {
  await removePicture('u-1')
  expect(h.remove).toHaveBeenCalledWith(['u-1/avatar.jpg', 'u-1/avatar.png'])
  expect(h.updateProfile).toHaveBeenCalledWith('u-1', { avatar_url: null })
  expect(h.calls).toEqual(['remove', 'profile'])
})

test('if the files were not deleted the picture is not reported as removed', async () => {
  h.remove.mockResolvedValue({ data: [], error: null })
  await expect(removePicture('u-1')).rejects.toThrow(/couldn't remove/i)
  expect(h.updateProfile).not.toHaveBeenCalled()
})
