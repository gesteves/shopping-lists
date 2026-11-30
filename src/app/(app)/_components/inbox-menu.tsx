"use client";

import Link from "next/link";
import { useCallback, useRef, useState } from "react";
import { inboxTime, initials } from "@/client/format";
import { useUsers } from "@/client/hooks";
import {
  loadOlderInbox,
  markInboxRead,
  useInbox,
  type InboxEntry,
} from "@/client/inbox";
import { useNow } from "@/client/use-now";
import { copy } from "@/copy";
import { useWaEvents } from "./wa";

type Popover = HTMLElement & { hide(): void };

/**
 * The bell in the header (#214): the unread count, and a popover with the
 * recent notifications. An open marks them as read on all devices. The
 * dots of the entries that were new at the open stay until the next open.
 * A muted entry has no dot and does not count.
 * A popover, not a dropdown: a dropdown is for a menu of actions.
 */
export function InboxMenu() {
  const inbox = useInbox();
  const [newAtOpen, setNewAtOpen] = useState<ReadonlySet<number>>(new Set());
  const popover = useRef<Popover | null>(null);

  const events = useWaEvents<Popover>({
    "wa-show": (event) => {
      if (event.target !== event.currentTarget) return;
      setNewAtOpen(
        new Set(
          inbox.entries.filter((e) => !e.read && !e.muted).map((e) => e.id),
        ),
      );
      void markInboxRead();
    },
  });
  const ref = useCallback(
    (el: Popover | null) => {
      popover.current = el;
      return events(el);
    },
    [events],
  );
  const close = () => popover.current?.hide();

  return (
    <>
      {/* No count: a badge was too large beside the icon (owner's choice).
          Unread entries change the shape and the color of the bell, thus
          the state does not depend on the color only. The label has the
          count. */}
      <wa-button
        suppressHydrationWarning
        id="inbox-trigger"
        appearance="plain"
        variant="neutral"
        size="s"
        className="inbox-trigger"
      >
        <wa-icon
          suppressHydrationWarning
          name={inbox.unread > 0 ? "bell-on" : "bell"}
          label={copy.inbox.open(inbox.unread)}
          className={inbox.unread > 0 ? "text-danger" : "text-ink-muted"}
        ></wa-icon>
      </wa-button>
      <wa-popover
        suppressHydrationWarning
        ref={ref}
        for="inbox-trigger"
        placement="bottom-end"
        className="inbox-popover"
      >
        <div className="flex max-h-[min(36rem,70dvh)] flex-col">
          <div className="flex items-center justify-between gap-3 py-1 ps-4 pe-1">
            <h2 className="font-semibold">{copy.inbox.title}</h2>
            <Link
              href="/settings#notifications"
              onClick={close}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-sm text-ink-muted hover:text-ink"
            >
              <wa-icon
                suppressHydrationWarning
                name="gear"
                label={copy.inbox.settings}
              ></wa-icon>
            </Link>
          </div>
          {inbox.entries.length === 0 ? (
            <EmptyInbox />
          ) : (
            <ul className="overflow-y-auto overscroll-contain border-t border-line">
              {inbox.entries.map((entry) => (
                <InboxRow
                  key={entry.id}
                  entry={entry}
                  // A muted entry is never new: it does not count for the bell.
                  unread={
                    !entry.muted && (!entry.read || newAtOpen.has(entry.id))
                  }
                  onOpen={close}
                />
              ))}
              {inbox.hasMore && (
                <li className="flex justify-center p-2">
                  <wa-button
                    suppressHydrationWarning
                    appearance="plain"
                    size="s"
                    onClick={() => void loadOlderInbox()}
                  >
                    {copy.inbox.showOlder}
                  </wa-button>
                </li>
              )}
            </ul>
          )}
        </div>
      </wa-popover>
    </>
  );
}

/**
 * No entries yet. Also before the first read: offline with no cache, the
 * panel must not stay blank.
 */
function EmptyInbox() {
  return (
    <div className="flex flex-col items-center gap-3 border-t border-line px-6 pt-6 pb-7 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-accent-soft text-xl text-accent">
        <wa-icon suppressHydrationWarning name="bell"></wa-icon>
      </span>
      <p className="font-semibold">{copy.inbox.empty}</p>
    </div>
  );
}

function InboxRow({
  entry,
  unread,
  onOpen,
}: {
  entry: InboxEntry;
  unread: boolean;
  onOpen: () => void;
}) {
  const users = useUsers();
  const now = useNow();
  const actor = users?.get(entry.actorId);
  const name = actor?.name ?? copy.people.someone;
  return (
    <li className="border-b border-line last:border-b-0">
      <Link
        href={entry.url}
        onClick={onOpen}
        className={`flex min-h-11 gap-3 px-4 py-3 hover:bg-surface focus-visible:bg-surface ${unread ? "bg-accent-soft/50" : ""}`}
      >
        {entry.self ? (
          <wa-avatar
            suppressHydrationWarning
            aria-hidden="true"
            className="shrink-0"
            style={{ "--size": "2.25rem" }}
          >
            <wa-icon
              suppressHydrationWarning
              slot="icon"
              family="brands"
              name="claude"
            ></wa-icon>
          </wa-avatar>
        ) : (
          <wa-avatar
            suppressHydrationWarning
            image={actor?.image ?? undefined}
            initials={initials(name)}
            aria-hidden="true"
            className="shrink-0"
            style={{ "--size": "2.25rem" }}
          ></wa-avatar>
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate font-semibold">
              {entry.title}
            </span>
            {unread && (
              <span className="size-2 shrink-0 self-center rounded-full bg-accent">
                <span className="sr-only">{copy.inbox.unread}</span>
              </span>
            )}
          </span>
          <span className="text-sm [overflow-wrap:anywhere]">{entry.body}</span>
          <span className="flex items-center gap-1.5 text-xs text-ink-muted">
            {now !== null && inboxTime(entry.createdAt, now)}
            {entry.muted && (
              <wa-icon
                suppressHydrationWarning
                name="bell-slash"
                label={copy.inbox.muted}
              ></wa-icon>
            )}
          </span>
        </span>
      </Link>
    </li>
  );
}
