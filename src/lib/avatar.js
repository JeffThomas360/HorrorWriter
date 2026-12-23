import { supabase } from '../supabaseClient'
import { updateProfile } from './profile'

/**
 * Profile pictures. Every picture is redrawn in the browser as a small square JPEG before it is
 * uploaded. Phone photos are far over the bucket's 2 MB limit, and the bucket is public: redrawing
 * also drops what a photo carries with it, such as where it was taken.
 */
const SIZE = 512
const FILE = 'avatar.jpg'

const NOT_A_PICTURE = "We couldn't open that file as a picture. Try a JPEG, PNG or WebP."
const NOT_UPLOADED = "The picture didn't upload. Check your connection and try again."
const NOT_REMOVED = "We couldn't remove the picture. Try again in a moment."

async function toSquareJpeg(file) {
  let bitmap
  try {
    // Not an <img> with a blob: URL: the CSP in public/_headers blocks those on the live site.
    // This also turns the photo upright from its EXIF orientation.
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error(NOT_A_PICTURE)
  }
  const side = Math.min(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = Math.min(SIZE, side)
  const ctx = canvas.getContext('2d')
  // JPEG has no transparency; without this, see-through parts come out black.
  ctx.fillStyle = '#e8e4da'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(
    bitmap,
    (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side,
    0, 0, canvas.width, canvas.height,
  )
  bitmap.close()
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88))
  if (!blob) throw new Error(NOT_A_PICTURE)
  return blob
}

/** Delete the member's picture files, except `keep`. Throws unless every one is really gone. */
async function deleteFiles(userId, keep) {
  const bucket = supabase.storage.from('avatars')
  const { data: files, error } = await bucket.list(userId)
  if (error) throw error
  const paths = files.filter((f) => f.name !== keep).map((f) => `${userId}/${f.name}`)
  if (!paths.length) return
  const { data: deleted, error: removeErr } = await bucket.remove(paths)
  if (removeErr) throw removeErr
  // Storage answers "ok" with an empty list when it deleted nothing.
  if (deleted.length < paths.length) throw new Error('Some picture files were not deleted')
}

/** Shrink and save a new profile picture. Rejects with a message fit to show the member. */
export async function savePicture(userId, file) {
  const picture = await toSquareJpeg(file)
  try {
    const bucket = supabase.storage.from('avatars')
    const path = `${userId}/${FILE}`
    const { error } = await bucket.upload(path, picture, { upsert: true, contentType: 'image/jpeg' })
    if (error) throw error
    // The path never changes, so ?t= is what makes browsers fetch the new picture.
    const { data } = bucket.getPublicUrl(path)
    await updateProfile(userId, { avatar_url: `${data.publicUrl}?t=${Date.now()}` })
  } catch (err) {
    console.error('[avatar] save failed', err)
    throw new Error(NOT_UPLOADED)
  }
  // Older uploads kept the file's own extension, so an avatar.png can be left beside the new one.
  // The new picture is already saved: a failed clean-up is not the member's problem.
  await deleteFiles(userId, FILE).catch((err) => console.error('[avatar] clean-up failed', err))
}

/** Delete the profile picture for good. Files first: if that fails, the button stays to retry. */
export async function removePicture(userId) {
  try {
    await deleteFiles(userId)
    await updateProfile(userId, { avatar_url: null })
  } catch (err) {
    console.error('[avatar] remove failed', err)
    throw new Error(NOT_REMOVED)
  }
}
