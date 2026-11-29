"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { initials } from "@/client/format";
import { clearDeviceForSignOut, syncBeforeSignOut } from "@/client/sign-out";
import { copy } from "@/copy";
import { signOut } from "../../actions";
import { ConfirmDialog, useWaEvents } from "./wa";

/** The browser part of sign-out (#103), then the server sign-out. */
async function finishSignOut() {
  await clearDeviceForSignOut();
  await signOut();
}

/**
 * The avatar in the header, with the menu of the user: Settings and Sign
 * out. The store sections are in Settings (owner's choice: a person edits
 * them seldom).
 *
 * Sign out: first the browser syncs. If changes did not sync, a dialog asks
 * first: the sign-out deletes them (#115). Then the browser deletes the
 * data, the pages, and the push subscription of the user (#103), and the
 * server ends the session.
 */
export function UserMenu({
  name,
  email,
  image,
}: {
  name: string;
  email: string;
  image: string | null;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<number | null>(null);
  const [, startTransition] = useTransition();

  async function startSignOut() {
    const count = await syncBeforeSignOut();
    if (count > 0) setPending(count);
    else await finishSignOut();
  }

  const greeting = useRef<HTMLElement & { randomize(): void }>(null);
  const menu = useWaEvents<HTMLElement>({
    // A new greeting at each open. The random content is inside the
    // dropdown: check the target, as its own events can bubble.
    "wa-show": (event) => {
      if (event.target === event.currentTarget) greeting.current?.randomize();
    },
    "wa-select": (event) => {
      const value = (event as CustomEvent<{ item: { value: string } }>).detail
        .item.value;
      // The router, not `href`: a client navigation keeps the app state.
      if (value === "settings") router.push("/settings");
      if (value === "sign-out") void startSignOut();
    },
  });

  return (
    <>
      {/* As the account menu of the Web Awesome site: the avatar, the name,
          and a caret. On a small screen, only the avatar (globals.css). */}
      <wa-dropdown
        suppressHydrationWarning
        ref={menu}
        placement="bottom-end"
        size="s"
      >
        <wa-button
          suppressHydrationWarning
          slot="trigger"
          appearance="plain"
          variant="neutral"
          size="s"
          with-caret
          with-start
          className="user-menu-trigger"
        >
          <wa-avatar
            suppressHydrationWarning
            slot="start"
            image={image ?? undefined}
            initials={initials(name)}
            // The button has the name: the avatar is only a picture.
            aria-hidden="true"
            style={{ "--size": "1.75rem" }}
          ></wa-avatar>
          <span
            aria-hidden="true"
            className="hidden max-w-40 truncate sm:inline"
          >
            {name}
          </span>
          <span className="sr-only">{copy.header.menu(name)}</span>
        </wa-button>
        <div className="flex min-w-0 flex-col gap-0.5 px-3 pt-1 pb-2">
          <span className="truncate font-semibold">
            {/* It sets `hidden` on the greetings that it does not show,
                maybe before hydration. */}
            <wa-random-content
              suppressHydrationWarning
              ref={greeting as never}
              mode="unique"
            >
              {copy.header.greetings(name).map((text) => (
                <span key={text} suppressHydrationWarning>
                  {text}
                </span>
              ))}
            </wa-random-content>
          </span>
          <small className="truncate text-sm text-ink-muted">
            <span className="sr-only">{`${copy.header.signedInAs} `}</span>
            {email}
          </small>
        </div>
        <wa-divider suppressHydrationWarning></wa-divider>
        <wa-dropdown-item suppressHydrationWarning value="settings">
          <wa-icon suppressHydrationWarning slot="icon" name="gear"></wa-icon>
          {copy.header.settings}
        </wa-dropdown-item>
        <wa-divider suppressHydrationWarning></wa-divider>
        <wa-dropdown-item suppressHydrationWarning value="sign-out">
          <wa-icon
            suppressHydrationWarning
            slot="icon"
            name="arrow-right-from-bracket"
          ></wa-icon>
          {copy.header.signOut}
        </wa-dropdown-item>
      </wa-dropdown>
      <ConfirmDialog
        open={pending !== null}
        label={copy.header.signOutPendingTitle}
        confirmLabel={copy.header.signOut}
        danger
        onConfirm={() => {
          setPending(null);
          startTransition(finishSignOut);
        }}
        onClose={() => setPending(null)}
      >
        {copy.header.signOutPendingBody(pending ?? 0)}
      </ConfirmDialog>
    </>
  );
}
