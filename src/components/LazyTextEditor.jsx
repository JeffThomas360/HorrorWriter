import { useLayoutEffect, useRef, useState } from 'react'
import { classifyInput } from '../lib/composeSignals'

let TextEditor = null

/**
 * The writing box (TextEditor.jsx), fetched when it is about to be seen, so people who only
 * read never download it. Until it arrives, and if it never does, a plain textarea with the
 * same text and handler stands in: the box can be used at once and nothing typed is lost.
 */
export default function LazyTextEditor(props) {
  const { id, label, value, onChange, placeholder, rows = 5, disabled } = props
  const box = useRef(null)
  const [ready, setReady] = useState(null)

  useLayoutEffect(() => {
    if (TextEditor) {
      setReady({ takeFocus: false })
      return undefined
    }
    let here = true
    const fetchEditor = async () => {
      try {
        TextEditor = (await import('./TextEditor')).default
        if (here) setReady({ takeFocus: document.activeElement === box.current })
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

  if (ready && TextEditor) return <TextEditor {...props} takeFocus={ready.takeFocus} />
  return (
    <textarea
      ref={box}
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value, classifyInput(e, value))}
      placeholder={placeholder}
      rows={rows}
      disabled={disabled}
      aria-label={label || placeholder}
      className="field block resize-y"
    />
  )
}
