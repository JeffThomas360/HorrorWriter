import { useState, useEffect } from 'react'

// Authored writing prompts, not user submissions, so the UI labels each one a seed.
const SEED_WHISPERS = [
  {
    id: 'seed-1',
    text: 'I keep thinking about the fact that if a person I love was replaced by an exact double, I would never know until it was too late.',
    seed: true,
    category: 'The Uncanny',
  },
  {
    id: 'seed-2',
    text: 'When I lived in the cabin upstate, I heard crying beneath the living room floorboards. My father said it was pipes. The cabin had no plumbing.',
    seed: true,
    category: 'Rural Dread',
  },
  {
    id: 'seed-3',
    text: 'I’m not afraid of being alone in the dark. I’m afraid of realizing I’m not alone, but whatever is there refuses to make a sound.',
    seed: true,
    category: 'Sensory Isolation',
  },
  {
    id: 'seed-4',
    text: 'Every night at 3:12 AM, our baby monitor picks up static and the unmistakable sound of someone slowly turning the pages of an old book.',
    seed: true,
    category: 'Domestic Haunting',
  },
  {
    id: 'seed-5',
    text: 'I wrote a gruesome fictional murder scene ten years ago. Last winter, an unsolved disappearance in my hometown matched every single sentence.',
    seed: true,
    category: 'The Unwritten Curse',
  },
]

export default function VoidWhispers() {
  const [whispers, setWhispers] = useState(SEED_WHISPERS)
  const [inputVal, setInputVal] = useState('')
  const [isWhispering, setIsWhispering] = useState(false)
  const [claimedId, setClaimedId] = useState(null)
  const [dissolving, setDissolving] = useState(false)

  useEffect(() => {
    try {
      const saved = localStorage.getItem('hw_void_whispers')
      if (saved) {
        const parsed = JSON.parse(saved)
        if (Array.isArray(parsed) && parsed.length > 0) {
          setWhispers([...parsed, ...SEED_WHISPERS])
        }
      }
    } catch {
      // Ignore storage errors
    }
  }, [])

  function handleRelease(e) {
    e.preventDefault()
    if (!inputVal.trim()) return

    setDissolving(true)

    setTimeout(() => {
      const newWhisper = {
        id: 'whisper-' + Date.now(),
        text: inputVal.trim(),
        seed: false,
        category: 'Your seed',
      }

      const updated = [newWhisper, ...whispers]
      setWhispers(updated)
      setInputVal('')
      setDissolving(false)
      setIsWhispering(false)

      try {
        const userSubmissions = updated.filter(w => !w.id.startsWith('seed-'))
        localStorage.setItem('hw_void_whispers', JSON.stringify(userSubmissions))
      } catch {
        // Ignore
      }
    }, 600)
  }

  function handleClaimSeed(item) {
    navigator.clipboard?.writeText(item.text).then(() => {
      setClaimedId(item.id)
      setTimeout(() => setClaimedId(null), 2500)
    }).catch(() => {})
  }

  return (
    <section id="void-whispers">
      <h2 className="text-5xl md:text-6xl mb-4">Whispers in the Void</h2>
      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-6 mb-12">
        <p className="max-w-2xl text-[var(--color-ash)]">
          Each seed is a one-paragraph horror premise. Tap "Copy seed" to copy it, then paste it into a story or a Ritual to build from. Seeds you add stay on this device only; no one else sees them.
        </p>
        <button
          type="button"
          onClick={() => {
            setIsWhispering(!isWhispering)
          }}
          className="btn"
        >
          {isWhispering ? 'Close' : 'Add your own seed'}
        </button>
      </div>

      {isWhispering && (
        <form onSubmit={handleRelease} className="mb-12 p-5 sm:p-8 rounded-md bg-[var(--color-surface)]">
          <label htmlFor="seed-text" className="block mb-2">
            Write a seed (kept on this device only):
          </label>
          <textarea
            id="seed-text"
            value={inputVal}
            onChange={(e) => setInputVal(e.target.value)}
            placeholder="e.g. I live alone, but sometimes my footsteps on the hardwood have an echo that hesitates..."
            className={`field min-h-[7rem] transition-opacity duration-500 ${dissolving ? 'opacity-20' : ''}`}
            maxLength={280}
            required
          />
          <div className="flex flex-wrap justify-between items-center gap-3 mt-3">
            <span className="text-[var(--color-ash)]">{280 - inputVal.length} characters left</span>
            <button type="submit" disabled={dissolving || !inputVal.trim()} className="btn btn-primary">
              {dissolving ? 'Saving…' : 'Save seed'}
            </button>
          </div>
        </form>
      )}

      <ul className="grid md:grid-cols-2 gap-x-14 gap-y-12">
        {whispers.map((item) => (
          <li key={item.id} className="flex flex-col items-start">
            <p className="text-xl italic leading-relaxed">&ldquo;{item.text}&rdquo;</p>
            <p className="mt-3 flex flex-wrap gap-x-5 text-[var(--color-ash)]">
              <span className="text-[var(--color-upside)]">{item.category}</span>
              <span>{item.seed ? 'Seed' : 'Yours, this device'}</span>
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-x-6">
              <a href={`/library/publish/?seed=${encodeURIComponent(item.text)}`} className="link py-2">
                Write story from seed
              </a>
              <button type="button" onClick={() => handleClaimSeed(item)} className="link py-2 cursor-pointer">
                {claimedId === item.id ? 'Copied. Paste it into your story' : 'Copy seed'}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
