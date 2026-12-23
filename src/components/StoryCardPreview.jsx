import BookCover from './BookCover'

// The four covers BookCover draws; `cover` is the only look the writer picks
// that is saved. The ribbon (New / Vol N) is set by the card itself.
export const COVER_CHOICES = [
  { id: 'blood', label: 'Blood' },
  { id: 'cyan', label: 'Verdigris' },
  { id: 'bone', label: 'Bone' },
  { id: 'void', label: 'Midnight' },
]

/**
 * The publish form's live preview: the real Library card, fed from the form,
 * so what the writer sees is what readers will see on the shelf.
 *
 * series: { id, title, position } with a 0-based position, or null.
 */
export default function StoryCardPreview({
  storyId, createdAt, critiqueCount = 0,
  title = '', lede = '', content = '', cover = 'blood', handle, series = null,
  onCoverChange,
}) {
  const story = {
    id: storyId || 'preview',
    title: title.trim() || 'Your title',
    lede: lede.trim() || null,
    cover,
    content,
    created_at: createdAt || new Date().toISOString(),
    comments_count: critiqueCount,
    profiles: { handle: handle || 'you' },
    series_books: series ? [{ sort_order: series.position, series: { id: series.id, title: series.title } }] : [],
  }

  return (
    <div className="flex items-start gap-6 lg:flex-col lg:gap-8">
      <div className="w-[9.5rem] shrink-0 sm:w-52 lg:w-72">
        <BookCover story={story} preview />
      </div>

      <fieldset>
        <legend className="mb-3 font-semibold">Cover colour</legend>
        <div className="grid grid-cols-2 gap-x-3 gap-y-4 sm:flex sm:gap-2.5">
          {COVER_CHOICES.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-pressed={cover === c.id}
              onClick={() => onCoverChange?.(c.id)}
              className="group flex w-16 cursor-pointer flex-col items-start gap-2.5 text-left text-xs text-[var(--color-ash)] hover:text-[var(--color-bone)] aria-pressed:text-[var(--color-bone)]"
            >
              <span
                aria-hidden="true"
                className={`book-${c.id} block h-16 w-11 rounded-[2px_4px_4px_2px] outline-2 outline-offset-4 outline-transparent transition-[outline-color] group-hover:outline-[var(--color-line-hi)] group-aria-pressed:outline-[var(--color-ember)]!`}
                style={{ background: 'linear-gradient(to top, var(--book-face) 34%, var(--book) 34%)' }}
              />
              {c.label}
            </button>
          ))}
        </div>
        {!storyId && (
          <p className="mt-5 text-xs text-[var(--color-ash)]">The engraving is chosen for you when the story is published.</p>
        )}
      </fieldset>
    </div>
  )
}
