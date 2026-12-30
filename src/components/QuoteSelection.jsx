import { useEffect, useRef, useState } from 'react'

const SHOWN_AFTER_MS = 200
const ADDED_FOR_MS = 7000

/** What is selected of `el`, or null. A triple click runs on into the next block; that is cut off. */
function pickedFrom(el) {
  const selection = document.getSelection()
  if (!selection?.rangeCount || selection.isCollapsed) return null
  const range = selection.getRangeAt(0).cloneRange()
  const startsHere = el.contains(range.startContainer)
  const endsHere = el.contains(range.endContainer)
  if (!startsHere && !endsHere) return null
  if (!startsHere) range.setStart(el, 0)
  if (!endsHere) range.setEnd(el, el.childNodes.length)
  return /[\p{L}\p{N}]/u.test(range.toString()) ? range : null
}

/** The words, inside copies of what they sit in: part of an italic line stays italic. */
function wordsOf(range, el) {
  let words = range.cloneContents()
  let around = range.commonAncestorContainer
  if (around.nodeType !== Node.ELEMENT_NODE) around = around.parentElement
  for (; around !== el; around = around.parentElement) {
    const copy = around.cloneNode(false)
    copy.append(words)
    words = copy
  }
  return words
}

/** Above the first selected line, or under the last one when the site header is in the way. */
function placeBeside(range, el) {
  const lines = [...range.getClientRects()].filter((r) => r.width > 0)
  if (!lines.length) return {}
  const home = el.getBoundingClientRect()
  const [first, last] = [lines[0], lines.at(-1)]
  const line = first.top > 130 ? first : last
  const middle = line.left + line.width / 2 - home.left
  return {
    top: line === first ? first.top - home.top - 52 : last.bottom - home.top + 8,
    left: Math.min(Math.max(middle, 100), Math.max(home.width - 100, 100)),
  }
}

/**
 * Put round a piece of writing. Select some of it and a button offers to quote those words
 * in the critique; the reader keeps their place, and can go to the critique if they like.
 *
 *   enabled          signed in, and not the author
 *   into             what the box is called on this page: 'critique' or 'reply'
 *   onQuote(quote)   put this Markdown in the box
 *   onGoTo()         take the reader to the box
 */
export default function QuoteSelection({ enabled, into = 'critique', onQuote, onGoTo, children }) {
  const text = useRef(null)
  const picked = useRef(null)
  // A tap on a phone clears the selection before it counts as a click, and the button must
  // stay put until its words are in the box.
  const pressing = useRef(false)
  const adding = useRef(false)
  const [offer, setOffer] = useState(null)
  // The box may be typed in while the quote is being made, so ask the page as it is by then.
  const put = useRef(onQuote)
  useEffect(() => { put.current = onQuote })

  useEffect(() => {
    if (!enabled) return undefined
    let timer
    let dragging = false
    let touch = !!window.matchMedia?.('(pointer: coarse)').matches
    const look = () => {
      if (dragging || pressing.current || adding.current || !text.current) return
      const range = pickedFrom(text.current)
      if (range) {
        picked.current = range
        setOffer({ step: 'offer', touch, ...(!touch && placeBeside(range, text.current)) })
      } else setOffer((now) => (now?.step === 'added' ? now : null))
    }
    const lookSoon = () => { clearTimeout(timer); timer = setTimeout(look, SHOWN_AFTER_MS) }
    const down = (e) => { touch = e.pointerType !== 'mouse'; dragging = !touch }
    const up = () => { dragging = false; pressing.current = false; lookSoon() }
    document.addEventListener('selectionchange', lookSoon)
    document.addEventListener('pointerdown', down)
    document.addEventListener('pointerup', up)
    document.addEventListener('pointercancel', up)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('selectionchange', lookSoon)
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('pointerup', up)
      document.removeEventListener('pointercancel', up)
    }
  }, [enabled])

  const step = offer?.step
  useEffect(() => {
    if (step !== 'added') return undefined
    const timer = setTimeout(() => setOffer(null), ADDED_FOR_MS)
    return () => clearTimeout(timer)
  }, [step])

  const quote = async (e) => {
    // A keyboard press has no click count.
    const byKeyboard = e.detail === 0
    adding.current = true
    const words = wordsOf(picked.current, text.current)
    setOffer((now) => ({ ...now, step: 'adding' }))
    try {
      const { quoteOf } = await import('../lib/quoteText')
      put.current(quoteOf(words))
      document.getSelection()?.removeAllRanges()
      setOffer((now) => ({ ...now, step: 'added', byKeyboard }))
    } catch (err) {
      console.error('The quote was not added.', err)
      setOffer((now) => ({ ...now, step: 'failed' }))
    } finally {
      adding.current = false
    }
  }

  return (
    <div className="relative">
      <div ref={text}>{children}</div>
      {enabled && (
        <div role="status">
          {offer && (
            <div
              // On a phone it keeps clear of the system's own menu, which sits by the words,
              // and of what Android Chrome and Focus mode show along the bottom edge.
              className={`z-40 flex items-center gap-3 whitespace-nowrap rounded-full bg-[var(--color-ember)] text-base not-italic leading-none text-[var(--color-void)] shadow-lg select-none -translate-x-1/2 ${
                offer.touch ? 'fixed left-1/2 bottom-[calc(5.5rem+env(safe-area-inset-bottom))]' : 'absolute'
              }`}
              style={offer.touch ? undefined : { top: offer.top, left: offer.left }}
            >
              {step === 'added' ? (
                <>
                  {/* `!`: the light reading themes darken every span. */}
                  <span className="pl-5 text-inherit!">Added</span>
                  <button
                    type="button"
                    // The button a keyboard pressed is gone, so carry on from this one.
                    autoFocus={offer.byKeyboard}
                    onClick={() => { setOffer(null); onGoTo() }}
                    className="-ml-3 min-h-11 cursor-pointer rounded-full pl-3 pr-5 font-semibold underline underline-offset-4"
                  >
                    Go to {into}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={step === 'adding'}
                  onPointerDown={() => { pressing.current = true }}
                  // Keep the words selected.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={quote}
                  className="flex min-h-11 cursor-pointer items-center gap-2 px-5 font-semibold"
                >
                  <span aria-hidden="true" className="text-xl leading-none text-inherit!">&ldquo;</span>
                  {step === 'failed' ? 'Not added. Try again' : `Quote in ${into}`}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
