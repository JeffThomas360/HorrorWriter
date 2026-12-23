// Picked to suit the site. None of the four staff badges' own emoji are here, so the easy
// choice never looks like staff. Anything else can be typed or pasted in.
const CHOICES = [
  ['🩸', 'blood'], ['💀', 'skull'], ['☠️', 'skull and crossbones'], ['👻', 'ghost'],
  ['🧛', 'vampire'], ['🧟', 'zombie'], ['🧙', 'mage'], ['🎃', 'pumpkin'],
  ['🐺', 'wolf'], ['🦇', 'bat'], ['🕷️', 'spider'], ['🕸️', 'web'],
  ['🐍', 'snake'], ['🐈', 'cat'], ['🦉', 'owl'], ['🥀', 'wilted rose'],
  ['🪦', 'headstone'], ['⚰️', 'coffin'], ['🌕', 'full moon'], ['🌙', 'crescent moon'],
  ['🔥', 'fire'], ['⚡', 'lightning'], ['🔮', 'crystal ball'], ['⏳', 'hourglass'],
  ['🗡️', 'dagger'], ['🪓', 'axe'], ['🖋️', 'pen'], ['🪶', 'feather'],
  ['📖', 'book'], ['📜', 'scroll'], ['🏆', 'trophy'], ['🏅', 'medal'],
  ['👑', 'crown'], ['⭐', 'star'], ['🖤', 'black heart'], ['🤝', 'handshake'],
]

/** A set of emoji to click, and a box for one that isn't in it. Sits below the badge's row. */
export default function EmojiChoices({ name, value, onChange, onClose }) {
  const pick = (emoji) => { onChange(emoji); onClose() }

  return (
    <div
      role="group"
      aria-label={`Choose an emoji for ${name}`}
      onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}
      className="order-last basis-full rounded-md bg-[var(--color-surface)] p-3"
    >
      <div className="flex max-w-lg flex-wrap gap-1">
        {CHOICES.map(([emoji, label]) => (
          <button
            key={emoji}
            type="button"
            title={label}
            aria-label={label}
            aria-pressed={value === emoji}
            onClick={() => pick(emoji)}
            className="h-11 w-11 cursor-pointer rounded-md text-2xl leading-none hover:bg-[var(--color-raised)] aria-pressed:bg-[var(--color-bone)]"
          >
            {emoji}
          </button>
        ))}
      </div>
      <label className="mt-3 flex flex-wrap items-center gap-3 text-sm text-[var(--color-ash)]">
        Or paste your own
        <input value={value} onChange={(e) => onChange(e.target.value)} className="field w-20! px-2! text-center" />
      </label>
    </div>
  )
}
