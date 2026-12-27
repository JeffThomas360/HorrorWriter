import { SUBREDDIT, SUBREDDIT_URL } from './seo'
import { absoluteUrl } from './urls'

// Where a page can be shared to. Plain links, so they work without JavaScript
// and send nothing anywhere until the visitor clicks one.
// X/Twitter was removed on purpose (#129); don't add it back here.
// `toSubreddit` sends the Reddit link to our own subreddit (Ritual prompts);
// without it the visitor picks a community on Reddit (stories).
export function shareTargets({ url, title, toSubreddit = false }) {
  const u = encodeURIComponent(url)
  const t = encodeURIComponent(title)
  const base = toSubreddit ? SUBREDDIT_URL : 'https://www.reddit.com/'
  return [
    { id: 'reddit', label: toSubreddit ? SUBREDDIT : 'Reddit', href: `${base}submit?url=${u}&title=${t}` },
    { id: 'bluesky', label: 'Bluesky', href: `https://bsky.app/intent/compose?text=${encodeURIComponent(`${title} ${url}`)}` },
  ]
}

// Reddit caps a post title at 300 characters; a prompt can run to 400.
export function promptShareTitle(body, max = 240) {
  const text = String(body ?? '').replace(/\s+/g, ' ').trim()
  const cut = text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
  return `Horror writing prompt: ${cut}`
}

/**
 * The keeper's "Post to Reddit" link: a filled-in post in our subreddit. It
 * leads to the prompt's writing box, not its thread, because a new prompt has
 * no thread until its first entry. The tag shows in a new member's case file.
 */
export function promptPostUrl({ id, body }) {
  const url = absoluteUrl(`/?prompt=${encodeURIComponent(id)}&utm_source=reddit#midnight-ritual`)
  return shareTargets({ url, title: promptShareTitle(body), toSubreddit: true })[0].href
}
