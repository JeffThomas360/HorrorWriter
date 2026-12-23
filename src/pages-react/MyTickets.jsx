import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../supabaseClient'
import { useAuth } from '../components/AuthContext'
import { withProviders } from '../components/Providers'
import RequireAuth from '../components/RequireAuth'
import {
  TICKETS_KEY,
  closedLabel,
  fetchMyTickets,
  isUnseen,
  markTicketSeen,
  memberStatus,
  replyTicket,
  topicLabel,
} from '../lib/tickets'

/**
 * The member's own tickets, newest first, each with its whole conversation.
 *
 * A ticket with Keeper words the member has not opened yet (an answer, or a closing
 * note) is expanded on load and marked seen once; that is what takes the reply banner
 * away on the next page they visit.
 * /my-tickets/#<id> (the banner's link) scrolls to that ticket and expands it.
 * Message text is member and Keeper text: it is only ever rendered as text.
 */

const REPLY_MAX = 2000
const REPLY_MIN = 25 // reply_ticket refuses fewer (20261107000000)

function StatusPill({ ticket }) {
  const status = memberStatus(ticket)
  const tone = status === 'Answered' ? 'text-[var(--color-ember)]' : 'text-[var(--color-ash)]'
  return <span className={`rounded-full bg-[var(--color-surface)] px-4 py-1.5 text-xs ${tone}`}>{status}</span>
}

function Message({ message }) {
  return (
    <div
      className={`rounded-lg px-5 py-4 ${message.from_keeper ? 'bg-[var(--color-raised)]' : 'bg-[var(--color-surface)]'}`}
    >
      <div className="mb-1 flex flex-wrap items-baseline gap-x-4">
        <span className="font-semibold">{message.from_keeper ? 'The Keeper' : 'You'}</span>
        <span className="text-xs text-[var(--color-ash)]">{new Date(message.created_at).toLocaleString()}</span>
      </div>
      <p className="whitespace-pre-wrap break-words">{message.body}</p>
    </div>
  )
}

function ReplyBox({ ticketId }) {
  const queryClient = useQueryClient()
  const [text, setText] = useState('')
  const send = useMutation({
    mutationFn: (body) => replyTicket(ticketId, body),
    onSuccess: () => {
      setText('')
      return queryClient.invalidateQueries({ queryKey: TICKETS_KEY })
    },
  })
  const body = text.trim()
  const fieldId = `reply-${ticketId}`
  const countId = `${fieldId}-count`
  const hintId = `${fieldId}-hint`

  return (
    <form
      className="mt-2 flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (body && !send.isPending) send.mutate(body)
      }}
    >
      <label htmlFor={fieldId} className="font-semibold">
        Reply
      </label>
      <span id={hintId} className="text-xs text-[var(--color-ash)]">{`At least ${REPLY_MIN} characters`}</span>
      <textarea
        id={fieldId}
        rows={4}
        maxLength={REPLY_MAX}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          if (send.isError) send.reset()
        }}
        aria-describedby={`${hintId} ${countId}`}
        className="field"
      />
      <span id={countId} className="self-end text-xs text-[var(--color-ash)]">{`${text.length} / ${REPLY_MAX}`}</span>
      {send.isError && (
        <p role="alert" className="text-[var(--color-ember)]">
          {send.error.message}
        </p>
      )}
      <button type="submit" className="btn btn-primary self-start" disabled={!body || send.isPending}>
        Send
      </button>
    </form>
  )
}

function TicketItem({ ticket, open, onToggle }) {
  const panelId = `conversation-${ticket.id}`
  const closed = ticket.status === 'closed'

  return (
    <li id={ticket.id} className="border-t border-[var(--color-line)] scroll-mt-24">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
        className="w-full flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-5 text-left cursor-pointer hover:text-[var(--color-ember)]"
      >
        <span className="flex min-w-0 flex-col gap-1">
          <span className="text-xl font-semibold leading-snug break-words">{ticket.subject}</span>
          <span className="flex flex-wrap items-center gap-x-4 text-xs text-[var(--color-ash)]">
            <span>{topicLabel(ticket.topic)}</span>
            <span>{new Date(ticket.updated_at).toLocaleDateString()}</span>
          </span>
        </span>
        <StatusPill ticket={ticket} />
      </button>
      {open && (
        <div id={panelId} className="flex flex-col gap-4 pb-8">
          {ticket.messages.map((m) => (
            <Message key={m.id} message={m} />
          ))}
          {closed ? (
            <p className="text-[var(--color-ash)]">{closedLabel(ticket)}</p>
          ) : (
            <ReplyBox ticketId={ticket.id} />
          )}
        </div>
      )}
    </li>
  )
}

function hashTarget() {
  try {
    return decodeURIComponent(window.location.hash.slice(1))
  } catch {
    return ''
  }
}

function MyTickets() {
  const { user, session } = useAuth()
  const userId = user?.id ?? session?.user?.id
  const queryClient = useQueryClient()
  const [expanded, setExpanded] = useState(() => new Set())
  // Once per ticket, however often the list refreshes.
  const marking = useRef(new Set())
  const hashHandled = useRef(false)
  const scrollTo = useRef(null)

  const {
    data: tickets,
    isLoading,
    error,
    refetch,
  } = useQuery({
    // The keeper's RLS can read every ticket, so the member's id is part of the question.
    queryKey: [...TICKETS_KEY, 'mine', userId],
    queryFn: () => fetchMyTickets(userId),
    enabled: Boolean(supabase && userId),
  })

  useEffect(() => {
    if (!tickets) return
    const unseen = tickets.filter(isUnseen)
    const open = unseen.map((t) => t.id)

    if (!hashHandled.current) {
      hashHandled.current = true
      const target = hashTarget()
      if (target && tickets.some((t) => t.id === target)) {
        open.push(target)
        scrollTo.current = target
      }
    }

    if (open.length) {
      setExpanded((prev) => {
        if (open.every((id) => prev.has(id))) return prev
        return new Set([...prev, ...open])
      })
    }

    const fresh = unseen.filter((t) => !marking.current.has(t.id))
    if (fresh.length) {
      fresh.forEach((t) => marking.current.add(t.id))
      Promise.allSettled(
        fresh.map(async (t) => {
          try {
            await markTicketSeen(t.id)
          } catch (e) {
            // Let the next refresh try this one again.
            marking.current.delete(t.id)
            throw e
          }
        }),
      ).then((results) => {
        if (results.some((r) => r.status === 'fulfilled')) {
          queryClient.invalidateQueries({ queryKey: TICKETS_KEY })
        }
      })
    }
  }, [tickets, queryClient])

  // Scroll once the target's row has its final place: after the expanded rows above it opened.
  useEffect(() => {
    const id = scrollTo.current
    if (!id || !expanded.has(id)) return
    scrollTo.current = null
    document.getElementById(id)?.scrollIntoView?.({ block: 'start' })
  }, [expanded])

  const toggle = (id) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })

  let content
  if (error) {
    content = (
      <div className="flex flex-wrap items-center gap-3">
        <p role="alert" className="text-[var(--color-ember)]">
          {error.message}
        </p>
        <button type="button" className="btn" onClick={() => refetch()}>
          Try again
        </button>
      </div>
    )
  } else if (isLoading) {
    content = (
      <p className="text-[var(--color-ash)] animate-pulse">Loading…</p>
    )
  } else if (!tickets?.length) {
    content = (
      <div>
        <p className="mb-6 text-lg">No tickets yet.</p>
        <a href="/help/" className="btn">Help</a>
      </div>
    )
  } else {
    content = (
      <ul className="border-b border-[var(--color-line)]">
        {tickets.map((t) => (
          <TicketItem key={t.id} ticket={t} open={expanded.has(t.id)} onToggle={() => toggle(t.id)} />
        ))}
      </ul>
    )
  }

  return (
    <div className="max-w-3xl pt-6 pb-12">
      <h1 className="title mb-10">My tickets</h1>
      {content}
    </div>
  )
}

function MyTicketsWithAuth(props) {
  return (
    <RequireAuth>
      <MyTickets {...props} />
    </RequireAuth>
  )
}

export default withProviders(MyTicketsWithAuth)
