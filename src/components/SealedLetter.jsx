import { useState } from 'react'

/** A small secret at the foot of the Library: the site's own note to its first members. */
export default function SealedLetter() {
  const [open, setOpen] = useState(false)

  return (
    <div className="mt-24 p-6 sm:p-10 rounded-md bg-[var(--color-surface)]">
      <div className="flex flex-wrap items-center justify-between gap-6">
        <div>
          <h2 className="text-4xl mb-2">A sealed letter</h2>
          <p className="text-[var(--color-ash)]">Left on the bottom shelf. The seal is unbroken.</p>
        </div>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="btn">
          {open ? 'Close the letter' : 'Break the seal'}
        </button>
      </div>

      {open && (
        <div className="mt-8 max-w-2xl flex flex-col gap-5">
          <p className="text-xl italic">
            &ldquo;If you are reading this, you are one of the few who still understands why stories must bleed.
            The algorithm wants you to write comfort. The market wants formula.
            We built this site so the dark has a place to breathe.&rdquo;
          </p>
          <p>
            Those who sign their names while the site is young will be remembered as Founding Members.
            The mark is recognition, not privilege: it opens no door other members cannot walk through.
          </p>
          <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('open-signin'))} className="btn btn-primary self-start">
            Sign your name
          </button>
        </div>
      )}
    </div>
  )
}
