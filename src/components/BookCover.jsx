import { storyAuthorLabel, storyUrlKey, isArchive } from '../lib/storyHelpers'
import { coverPlate } from '../lib/coverArt'
import { readMinutes } from '../lib/readMinutes'

function postedAgo(dateString) {
  if (!dateString) return null
  const diffDays = Math.floor((Date.now() - new Date(dateString)) / 86400000)
  if (diffDays <= 0) return 'Today'
  if (diffDays === 1) return 'Yesterday'
  if (diffDays < 30) return `${diffDays} days ago`
  const months = Math.floor(diffDays / 30)
  if (months < 12) return `${months} ${months === 1 ? 'month' : 'months'} ago`
  const years = Math.floor(months / 12)
  return `${years} ${years === 1 ? 'year' : 'years'} ago`
}

const COVERS = ['blood', 'cyan', 'bone', 'void']
const NEW_DAYS = 14

/**
 * A Library story as a printed book: the writer's cover colour with one of the
 * house engravings over it (see src/lib/coverArt.js). Every number shown is real.
 * A shelf passes `plate` (from shelfPlates) so neighbours never share an engraving; on
 * its own a book shows its own. `preview` renders the same card without the link, for
 * the publish form.
 */
export default function BookCover({ story, plate, preview = false }) {
  if (!story) return null

  const seriesLink = Array.isArray(story.series_books) && story.series_books.length > 0 ? story.series_books[0] : null
  const isSeries = Boolean(seriesLink?.series)
  // sort_order is 0-based; readers count from 1, same as SeriesContextBar's "Part N of M".
  const vol = (Number(seriesLink?.sort_order) || 0) + 1
  const archive = isArchive(story)
  const cover = COVERS.includes(story.cover) ? story.cover : 'blood'
  const critiques = story.comments_count || 0
  const minutes = readMinutes(story.content)
  const ageDays = story.created_at ? (Date.now() - new Date(story.created_at)) / 86400000 : Infinity

  const ribbon = isSeries ? `Vol ${vol}` : !archive && ageDays < NEW_DAYS ? 'New' : null
  const age = archive && story.created_at ? String(new Date(story.created_at).getUTCFullYear()) : postedAgo(story.created_at)

  const Shell = preview ? 'div' : 'a'
  const shellProps = preview
    ? { role: 'img', 'aria-label': `Preview of your Library card: ${story.title}` }
    : { href: `/library/read/${storyUrlKey(story)}/` }

  return (
    <Shell {...shellProps} className="book">
      <div className={`book-cover book-${cover}`}>
        <img className="book-plate" src={(plate ?? coverPlate(story.id)).src} alt="" width="440" height="600" loading="lazy" decoding="async" />
        {ribbon && <span className="book-ribbon">{ribbon}</span>}
        <div className="book-face">
          <h3 className="book-title">{story.title}</h3>
          <span className="book-author">{storyAuthorLabel(story)}</span>
        </div>
      </div>
      <div className="book-notes">
        {isSeries && <span className="book-series">{seriesLink.series.title}</span>}
        {story.lede && <p className="book-lede">{story.lede}</p>}
        <p className="book-facts">
          {minutes != null && <span>{minutes} min read</span>}
          {critiques === 0 && !archive
            ? <span className="book-wanted">Needs a first reader</span>
            : <span>{critiques} {critiques === 1 ? 'critique' : 'critiques'}</span>}
          {age && <span>{age}</span>}
        </p>
      </div>
    </Shell>
  )
}
