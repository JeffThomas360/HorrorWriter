// supabase/functions/tag-content/index.ts
//
// Content-warning worker. Claims a queued story, asks TypeSafe the five graded
// questions about it, and saves the numbers through service-role database
// functions. The model only judges; nothing it writes is stored.
//
// Two callers:
//   - the worker (a database cron job via pg_net), with the project's secret key;
//   - a story's author, with their own session, for their own story only.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { judge } from '../_shared/typesafe.ts'
import { bearerMatches } from '../_shared/security.ts'
import {
  WARNING_QUESTIONS, WARNING_MODEL,
  buildWarningState, chunkStory, parseWarningAnswers, combineChunks, toResults, StoryTooLongError,
} from '../_shared/contentWarnings.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// One worker run stays inside the function's time limit and the TypeSafe bill.
const MAX_STORIES_PER_RUN = 5
const MAX_CHUNKS_PER_RUN = 12

// The function cannot be type-checked locally, and the generic client type differs
// between supabase-js builds, so the client is typed loosely.
// deno-lint-ignore no-explicit-any
type Db = any

type Claimed = { book_id: string; content: string; queued_at: string }
type Outcome = 'saved' | 'stale' | 'failed'

// Checks one claimed story. Never throws: every failure is recorded as a failed
// attempt, so the caller can move on. `budget.chunks` counts pieces sent to
// TypeSafe, even when the story then fails.
async function checkStory(
  admin: Db,
  claimed: Claimed,
  live: boolean,
  budget: { chunks: number },
): Promise<Outcome> {
  // queued_at goes back exactly as the claim returned it. A JS Date would round
  // Postgres's microseconds to milliseconds, and every save would look stale.
  const { book_id: bookId, queued_at: queuedAt } = claimed
  try {
    const chunks = chunkStory(claimed.content)
    if (chunks.length === 0) throw new Error('story has no text to check')

    const parts = []
    for (const chunk of chunks) {
      budget.chunks++
      const raw = await judge({
        apiKey: Deno.env.get('TYPESAFE_API_KEY') ?? '',
        model: WARNING_MODEL,
        state: buildWarningState(chunk),
        questions: WARNING_QUESTIONS,
      })
      parts.push(parseWarningAnswers(raw))
    }

    const { data, error } = await admin.rpc('save_content_warnings', {
      p_book_id: bookId,
      p_queued_at: queuedAt,
      p_results: toResults(combineChunks(parts)),
      p_live: live,
    })
    if (error) throw error
    // false means the story was edited during the check. The result was ignored
    // and the story stays queued, so this is not a failure.
    return data === false ? 'stale' : 'saved'
  } catch (err: any) {
    // Book id and message only: never the story text or the model's raw answer.
    const message = String(err?.message ?? err)
    console.error(`[tag-content] check failed for ${bookId}: ${message}`)
    try {
      const { error } = await admin.rpc('fail_warning_check', {
        p_book_id: bookId,
        p_queued_at: queuedAt,
        p_error: message,
        p_final: err instanceof StoryTooLongError,
      })
      if (error) console.error(`[tag-content] could not record failure for ${bookId}: ${error.message}`)
    } catch (failErr: any) {
      console.error(`[tag-content] could not record failure for ${bookId}: ${failErr?.message ?? failErr}`)
    }
    return 'failed'
  }
}

// Claims at most one story. The claim counts an attempt, so only call this when
// the story will be processed.
async function claimOne(admin: Db, bookId: string | null): Promise<Claimed | null> {
  const { data, error } = await admin.rpc('claim_warning_checks', { p_limit: 1, p_book_id: bookId })
  if (error) throw error
  return (data as Claimed[] | null)?.[0] ?? null
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    // verify_jwt is off (config.toml): the worker's secret key is not a JWT.
    const isWorker = bearerMatches(req.headers.get('Authorization'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'))

    let user: { id: string } | null = null
    if (!isWorker) {
      const supabaseUser = createClient(
        Deno.env.get('SUPABASE_URL') ?? '',
        Deno.env.get('SUPABASE_ANON_KEY') ?? '',
        { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } }
      )
      user = (await supabaseUser.auth.getUser()).data.user
      if (!user) return json({ error: 'Unauthorized' }, 401)
    }

    let body: any
    try { body = await req.json() } catch { return json({ error: 'Bad request' }, 400) }

    const admin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )
    // Off until Jeff turns it on: results are stored but no tag is shown to readers.
    const live = Deno.env.get('CONTENT_WARNINGS_LIVE') === 'true'
    const budget = { chunks: 0 }

    if (isWorker) {
      if (body?.mode !== 'worker') return json({ error: 'Bad request' }, 400)
      let processed = 0
      while (processed < MAX_STORIES_PER_RUN && budget.chunks < MAX_CHUNKS_PER_RUN) {
        // A claim error ends the run but keeps the count of what was already done.
        let claimed: Claimed | null
        try { claimed = await claimOne(admin, null) } catch (err: any) {
          console.error(`[tag-content] claim failed: ${err?.message ?? err}`)
          break
        }
        if (!claimed) break
        await checkStory(admin, claimed, live, budget)
        processed++
      }
      return json({ processed })
    }

    // Author path. Every way of not checking looks the same from outside, so
    // this can't be used to probe which ids exist or who owns them.
    const bookId = body?.bookId
    if (typeof bookId !== 'string' || !UUID.test(bookId)) return json({ error: 'Bad request' }, 400)

    // While the feature is off, no page calls this path, so it does no work.
    // Each edit resets the 6-hour wait, so a member looping "edit, call" could
    // otherwise spend model calls without limit. The scheduled worker still
    // checks the story within five minutes.
    if (!live) return json({ checked: false })

    const { data: book } = await admin.from('books').select('author_id').eq('id', bookId).maybeSingle()
    if (!book || book.author_id !== user!.id) return json({ checked: false })

    const claimed = await claimOne(admin, bookId)
    if (!claimed) return json({ checked: false })
    const outcome = await checkStory(admin, claimed, live, budget)
    return json({ checked: outcome === 'saved' })
  } catch (err: any) {
    console.error('[tag-content] error', err?.message ?? err)
    return json({ error: 'Internal error' }, 500)
  }
})
