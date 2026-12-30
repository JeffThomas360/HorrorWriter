import { useLayoutEffect, useRef, useState } from 'react'
import { classifyInput } from '../lib/composeSignals'

let TextEditor = null

/**
 * The writing box (TextEditor.jsx), fetched when it is about to be seen, so people who only
 * read never download it. Until it arrives, and if it never does, a plain textarea with the
 * same text and handler stands in: the box can be used at once and nothing typed is lost.
 *
 * The editor is made ready out of sight, then takes over in one step, so there is never a
 * moment when a key pressed has nowhere to go.
 */
export default function LazyTextEditor(props) {
  const { id, label, value, onChange, placeholder, rows = 5, disabled } = props
  const box = useRef(null)
  const shell = useRef(null)
  const composing = useRef(false)
  const focusEditor = useRef(null)
  const [fetched, setFetched] = useState(false)
  const [swapped, setSwapped] = useState(false)

  useLayoutEffect(() => {
    if (TextEditor) {
      setFetched(true)
      return undefined
    }
    let here = true
    const fetchEditor = async () => {
      try {
        TextEditor = (await import('./TextEditor')).default
        if (here) setFetched(true)
      } catch (err) {
        console.error('The editor did not load; the plain box stays.', err)
      }
    }
    if (!('IntersectionObserver' in window)) {
      fetchEditor()
      return () => { here = false }
    }
    const nearby = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return
      nearby.disconnect()
      fetchEditor()
    }, { rootMargin: '400px' })
    nearby.observe(box.current)
    return () => { here = false; nearby.disconnect() }
  }, [])

  const swap = () => {
    const plain = box.current
    if (!focusEditor.current || !plain) return
    if (document.activeElement === plain) {
      // Halfway through a word on a phone's keyboard, or changing the middle of a draft: wait
      // for the word to end, or for the writer to leave the box.
      if (composing.current || plain.selectionStart !== plain.value.length) return
      // Shown first, because what is hidden can't take the focus.
      shell.current.hidden = false
      focusEditor.current()
    }
    setSwapped(true)
  }

  return (
    <>
      {!swapped && (
        <textarea
          ref={box}
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value, classifyInput(e, value))}
          onCompositionStart={() => { composing.current = true }}
          onCompositionEnd={() => { composing.current = false; setTimeout(swap) }}
          // The two boxes differ in height. Not at once, or a button being pressed would move
          // away from under the pointer.
          onBlur={() => setTimeout(swap, 400)}
          placeholder={placeholder}
          rows={rows}
          disabled={disabled}
          aria-label={label || placeholder}
          className="field block resize-y"
        />
      )}
      {fetched && TextEditor && (
        <div ref={shell} hidden={!swapped}>
          <TextEditor {...props} onReady={(focus) => { focusEditor.current = focus; swap() }} />
        </div>
      )}
    </>
  )
}
