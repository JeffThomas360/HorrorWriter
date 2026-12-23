import { useEffect, useRef, useState } from 'react';
import { useAuth } from './AuthContext';
import { withProviders } from './Providers';
import {
  useUnreadCount,
  useNotifications,
  useMarkNotificationRead,
  useMarkAllNotificationsRead,
} from '../lib/useNotifications';

function timeAgo(iso) {
  const seconds = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function NotificationsBell() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  const { data: unreadCount = 0 } = useUnreadCount(user?.id);
  const { data: notifications = [] } = useNotifications(user?.id, { enabled: open });
  const markRead = useMarkNotificationRead(user?.id);
  const markAllRead = useMarkAllNotificationsRead(user?.id);

  useEffect(() => {
    if (!open) return;
    const onClickOutside = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    const onEscape = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('click', onClickOutside);
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('click', onClickOutside);
      document.removeEventListener('keydown', onEscape);
    };
  }, [open]);

  if (!user) return null;

  return (
    // The negative margin lets the bell's own padding stand in for the header gap on phones.
    <div className="relative max-sm:static -ml-3 sm:ml-0" ref={ref}>
      <button
        className="relative flex w-10 h-11 sm:w-11 items-center justify-center rounded-full hover:text-[var(--color-ember)] cursor-pointer"
        aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <svg className="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 17V11a6 6 0 0 1 12 0v6l1.5 1.5h-15L6 17zM10 21h4M12 5V3" />
        </svg>
        {unreadCount > 0 && (
          <span className="absolute top-0 right-0 min-w-5 h-5 px-1 rounded-full bg-[var(--color-blood)] text-[var(--color-bone)] text-xs leading-5 font-semibold text-center">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute z-50 top-full inset-x-4 sm:left-auto sm:right-0 sm:w-96 sm:mt-2 max-h-[min(32rem,75vh)] overflow-y-auto rounded-lg bg-[var(--color-raised)] shadow-2xl">
          <div className="flex items-center justify-between gap-4 px-5 pt-4 pb-1">
            <span className="text-lg font-semibold">Notifications</span>
            {unreadCount > 0 && (
              <button
                className="link min-h-10 text-xs cursor-pointer"
                onClick={() => markAllRead.mutate()}
              >
                Mark all read
              </button>
            )}
          </div>

          {notifications.length === 0 ? (
            <p className="px-5 pt-3 pb-6 text-[var(--color-ash)]">No notifications yet.</p>
          ) : (
            <ul className="px-5 pb-2">
              {notifications.map((n) => {
                const safeHref = typeof n.href === 'string' && n.href.startsWith('/') ? n.href : null;
                return (
                  <li
                    key={n.id}
                    className={`py-4 border-t border-[var(--color-line-hi)]/50 first:border-t-0 text-sm ${
                      n.read_at ? 'text-[var(--color-ash)]' : 'cursor-pointer'
                    }`}
                    onClick={() => !n.read_at && markRead.mutate(n.id)}
                  >
                    <div className="flex items-start justify-between gap-3">
                      {safeHref ? (
                        <a
                          href={safeHref}
                          onClick={() => !n.read_at && markRead.mutate(n.id)}
                          className={`hover:underline underline-offset-4 ${n.read_at ? '' : 'font-semibold'}`}
                        >
                          {n.title}
                        </a>
                      ) : (
                        <p className={n.read_at ? '' : 'font-semibold'}>{n.title}</p>
                      )}
                      {!n.read_at && (
                        <span className="mt-2 w-2 h-2 rounded-full bg-[var(--color-ember)] shrink-0" />
                      )}
                    </div>
                    {n.body && <p className="mt-1">{n.body}</p>}
                    <div className="flex items-center justify-between gap-3 mt-1 text-xs">
                      <p className="text-[var(--color-ash)]">{timeAgo(n.created_at)}</p>
                      {safeHref && (
                        <a
                          href={safeHref}
                          onClick={() => !n.read_at && markRead.mutate(n.id)}
                          className="link py-2"
                        >
                          Open
                        </a>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export default withProviders(NotificationsBell);
