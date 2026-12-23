export const prerender = false

import { ImageResponse } from 'workers-og'
import { supabase } from '../../../supabaseClient'
import { lookupOutcome } from '../../../lib/lookup'
import { isArchive, storyKeyColumn } from '../../../lib/storyHelpers'

// Mirrors the --book colours in global.css
const COVER_COLORS = {
  blood: '#D13A45',
  cyan: '#8FC7B4',
  bone: '#F0D9B8',
  void: '#8C7FC0'
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export async function GET({ params }) {
  const { id } = params

  let book = null
  let outcome = 'unknown'
  try {
    if (supabase) {
      const result = await supabase
        .from('books')
        .select('title, cover, archive_author, profiles(handle)')
        .eq(storyKeyColumn(id), id)
        .maybeSingle()
      book = result.data
      outcome = lookupOutcome(result)
    }
  } catch (e) {
    console.error('Error fetching book details for OG image:', e)
  }

  // Don't render (and spend Worker CPU on) an image for a story that doesn't exist.
  if (outcome === 'missing') {
    return new Response('Not found', { status: 404 })
  }

  const title = escapeHtml(book?.title || 'A story on Horror Writer')
  const author = escapeHtml(isArchive(book) ? book.archive_author : book?.profiles?.handle ? `@${book.profiles.handle}` : 'a member')
  const accent = COVER_COLORS[book?.cover] || COVER_COLORS.blood

  const html = `
    <div style="display: flex; flex-direction: column; justify-content: center; width: 1200px; height: 630px; background: #2A0711; padding: 80px; font-family: sans-serif;">
      <div style="display: flex; width: 60px; height: 6px; background: ${accent}; margin-bottom: 40px;"></div>
      <div style="display: flex; font-size: 56px; color: #F7E6D4; line-height: 1.2; max-height: 380px; overflow: hidden;">${title}</div>
      <div style="display: flex; font-size: 28px; color: #DBB3A6; margin-top: 40px;">by ${author}, on Horror Writer</div>
    </div>
  `

  return new ImageResponse(html, {
    width: 1200,
    height: 630,
    headers: { 'Cache-Control': 'public, max-age=86400' }
  })
}
