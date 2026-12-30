import { coverPlate } from '../lib/coverArt'

const COVERS = ['blood', 'cyan', 'bone', 'void']

// A short title fills the page; a long one steps down so it stays under five lines.
function titleSize(title) {
  if (title.length > 44) return 'clamp(2.75rem, 5vw, 4.25rem)'
  if (title.length > 24) return 'clamp(3rem, 6.6vw, 5.5rem)'
  return 'clamp(3.5rem, 8.4vw, 7rem)'
}

// Keeps a short hyphenated word on one line ("Tell-Tale", not "Tell- / Tale").
function titleWords(title) {
  return title.split(/(\s+)/).map((part, i) => (
    part.length <= 14 && part.slice(1, -1).includes('-')
      ? <span key={i} className="whitespace-nowrap">{part}</span>
      : part
  ))
}

/**
 * The opening of a story or a series, laid out like a book open at its title
 * page: the cover engraving of `book` as the frontispiece, printed in the colour
 * its writer chose, facing the title. Leave `book` out for a title on its own.
 */
export default function TitlePage({ title = '', book, className = '', children }) {
  return (
    <header className={`bleed bg-[var(--color-surface)] ${className}`}>
      <div className="mx-auto flex max-w-[74rem] flex-col gap-8 px-6 pt-10 md:flex-row md:items-end md:gap-14 md:pt-14 lg:gap-20">
        {book && (
          <div
            className={`arch book-${COVERS.includes(book.cover) ? book.cover : 'blood'} aspect-[3/4] w-48 shrink-0 md:w-[17rem] md:rounded-b-none! lg:w-[23rem]`}
            style={{ background: 'var(--book)', viewTransitionName: 'story-plate' }}
          >
            <img src={coverPlate(book.id).src} width="440" height="600" alt="" fetchPriority="high" className="scale-105" />
          </div>
        )}
        <div className="min-w-0 flex-1 pb-10 md:self-center md:py-14">
          <h1 className="title [overflow-wrap:anywhere]" style={{ fontSize: titleSize(title) }}>{titleWords(title)}</h1>
          {children}
        </div>
      </div>
    </header>
  )
}
