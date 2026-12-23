import { useState, useRef, useEffect } from 'react'
import { toast } from '../lib/notify'
import { supabase } from '../supabaseClient'

const TRANSCRIBE_URL = import.meta.env.VITE_TRANSCRIBE_URL
const MAX_BYTES = 4 * 1024 * 1024
const ACCEPTED = '.mp3,.wav,.m4a,.ogg,audio/mpeg,audio/wav,audio/mp4,audio/ogg'
const MAX_RECORD_MS = 10 * 60 * 1000
const HELPER = 'Speak clearly in a quiet room. Up to ~4 min.'
const STEPS = ['Record', 'Review', 'Add']

async function postAudio(blob, filename) {
  if (!TRANSCRIBE_URL) throw new Error('Transcription service is not configured.')
  // The worker only transcribes for signed-in users; it checks this token.
  const { data } = (await supabase?.auth.getSession()) ?? {}
  const token = data?.session?.access_token
  if (!token) throw new Error('Please sign in to use Dictate.')
  const form = new FormData()
  form.append('audio', blob, filename)
  const res = await fetch(`${TRANSCRIBE_URL}/transcribe`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  })
  if (!res.ok) {
    let msg = 'Transcription failed.'
    try { const d = await res.json(); msg = d.error ?? msg } catch { /* ignore */ }
    throw new Error(msg)
  }
  const body = await res.json()
  return body.text
}

function fmtTime(s) {
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

function wordCount(t) {
  return t.trim() ? t.trim().split(/\s+/).length : 0
}

export default function TranscribeModal({ onTranscribed, onClose }) {
  // step: 'record' | 'transcribing' | 'review'
  const [step, setStep] = useState('record')
  const [source, setSource] = useState('record') // 'record' | 'upload' — labels the discard button
  const [showUpload, setShowUpload] = useState(false)
  const [text, setText] = useState('')
  const [error, setError] = useState(null)

  const [recording, setRecording] = useState(false)
  const [recSecs, setRecSecs] = useState(0)

  const mrRef = useRef(null)
  const chunksRef = useRef([])
  const timerRef = useRef(null)
  const autoStopRef = useRef(null)

  useEffect(() => {
    const onEsc = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onEsc)
    return () => window.removeEventListener('keydown', onEsc)
  }, [onClose])

  useEffect(() => () => {
    clearInterval(timerRef.current)
    clearTimeout(autoStopRef.current)
    if (mrRef.current?.state && mrRef.current.state !== 'inactive') mrRef.current.stop()
  }, [])

  const currentStepIndex = step === 'record' ? 0 : step === 'review' ? 1 : 0

  const transcribe = async (blob, filename) => {
    setStep('transcribing')
    setError(null)
    try {
      const t = await postAudio(blob, filename)
      setText(t)
      setStep('review')
    } catch (err) {
      setError(err.message || 'Could not reach the transcription service. Check your connection.')
      setStep('record')
    }
  }

  const startRec = async () => {
    setError(null)
    setRecSecs(0)
    chunksRef.current = []
    let stream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      setError('Microphone access was denied. Allow it in your browser settings.')
      return
    }
    const mr = new MediaRecorder(stream)
    mrRef.current = mr
    mr.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data) }
    mr.onstop = () => {
      stream.getTracks().forEach(t => t.stop())
      clearInterval(timerRef.current)
      clearTimeout(autoStopRef.current)
      setRecording(false)
      const blob = new Blob(chunksRef.current, { type: mr.mimeType || 'audio/webm' })
      if (blob.size > MAX_BYTES) {
        setError('Recording is too large — try a shorter clip.')
        return
      }
      setSource('record')
      transcribe(blob, 'recording.webm')
    }
    mr.start(1000)
    setRecording(true)
    timerRef.current = setInterval(() => setRecSecs(s => s + 1), 1000)
    autoStopRef.current = setTimeout(() => {
      if (mrRef.current?.state !== 'inactive') mrRef.current.stop()
    }, MAX_RECORD_MS)
  }

  const stopRec = () => {
    if (mrRef.current?.state !== 'inactive') mrRef.current.stop()
  }

  const onFileChange = (e) => {
    const f = e.target.files?.[0]
    if (!f) return
    setError(null)
    if (f.size > MAX_BYTES) { setError('That file is over the 4 MB limit — try a shorter clip.'); return }
    setSource('upload')
    transcribe(f, f.name)
  }

  const addToPost = () => {
    const n = wordCount(text)
    toast.success(`Added ${n} ${n === 1 ? 'word' : 'words'} to your draft.`)
    onTranscribed(text)
  }

  const reset = () => {
    setText('')
    setError(null)
    setRecSecs(0)
    setStep('record')
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Dictate a post"
        className="relative w-full max-w-md rounded-md bg-[var(--color-surface)] p-8"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full cursor-pointer hover:bg-[var(--color-raised)]"
        >
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>

        <h2 className="mb-4 text-4xl">Dictate a post</h2>

        {/* Stepper */}
        <ol className="mb-4 flex gap-6">
          {STEPS.map((label, i) => (
            <li
              key={label}
              className={i === currentStepIndex
                ? 'border-b-2 border-[var(--color-ember)] pb-1'
                : 'pb-1 text-[var(--color-ash)]'}
            >
              {label}
            </li>
          ))}
        </ol>

        <p className="mb-6">{HELPER}</p>

        {error && <p className="mb-4 text-[var(--color-ember)]">{error}</p>}

        {/* Record step */}
        {step === 'record' && (
          <div>
            {!recording && (
              <>
                <button type="button" onClick={startRec} className="btn btn-primary btn-lg w-full">
                  Tap to record
                </button>
                <button
                  type="button"
                  onClick={() => setShowUpload(v => !v)}
                  className="link mx-auto mt-4 block min-h-10 cursor-pointer"
                >
                  or upload an audio file instead
                </button>
                {showUpload && (
                  <input
                    type="file"
                    accept={ACCEPTED}
                    onChange={onFileChange}
                    className="field mt-3"
                  />
                )}
              </>
            )}
            {recording && (
              <div className="text-center">
                <p className="mb-1 flex items-center justify-center gap-3 text-3xl tabular-nums">
                  <span aria-hidden="true" className="h-3 w-3 rounded-full bg-[var(--color-blood)] animate-pulse" />
                  {fmtTime(recSecs)}
                </p>
                <p className="mb-5 text-[var(--color-ash)]">Listening…</p>
                <button type="button" onClick={stopRec} className="btn btn-primary btn-lg w-full">
                  Stop &amp; review
                </button>
              </div>
            )}
          </div>
        )}

        {/* Transcribing step */}
        {step === 'transcribing' && (
          <p className="py-8 text-center text-[var(--color-ash)] animate-pulse">
            Transcribing…
          </p>
        )}

        {/* Review step */}
        {step === 'review' && (
          <div>
            <textarea
              aria-label="Transcript"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={6}
              className="field resize-y"
            />
            <p className="mb-5 mt-1 text-xs text-[var(--color-ash)]">
              ~{wordCount(text)} {wordCount(text) === 1 ? 'word' : 'words'} transcribed
            </p>
            <div className="flex flex-col gap-3">
              <button type="button" onClick={addToPost} className="btn btn-primary">
                Add to post
              </button>
              <button type="button" onClick={reset} className="btn">
                {source === 'upload' ? 'Choose another file' : 'Re-record'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
