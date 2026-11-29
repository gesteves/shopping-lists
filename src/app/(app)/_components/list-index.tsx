"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { useListSummaries } from "@/client/hooks";
import { listLine, type ListSummary } from "@/client/queries";
import { useNow } from "@/client/use-now";
import { write } from "@/client/write";
import { copy } from "@/copy";
import { isBlankName } from "@/shared/names";
import { LIST_NAME_MAX } from "@/shared/ops";
import { DeleteDialog, PrivateIcon, RenameForm } from "./list-actions";
import { ListViewers } from "./presence";
import { Switch, useMenu } from "./wa";

/**
 * The lists, with create, rename, and delete. The page `/` shows it on a
 * phone. On a large screen it is the sidebar.
 */
export function ListIndex({ headingLevel = 1 }: { headingLevel?: 1 | 2 }) {
  const lists = useListSummaries();
  // The skeleton of a summary that is on the way ends after a time (#143).
  const now = useNow();
  const Heading = `h${headingLevel}` as const;
  // The layout and the page `/` both mount this list, thus the ID is unique.
  const headingId = useId();
  // One delete dialog for all the rows (#183). It keeps the last list
  // after it closes: the text does not change while it hides.
  const [deleting, setDeleting] = useState<{
    list: ListSummary;
    open: boolean;
  } | null>(null);
  const deleteTarget =
    deleting === null
      ? lists?.[0]
      : (lists?.find((l) => l.id === deleting.list.id) ?? deleting.list);

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <Heading
        id={headingId}
        className="px-1 text-3xl font-bold tracking-tight lg:text-xl"
      >
        {copy.lists.heading}
      </Heading>
      {lists === undefined ? null : lists.length === 0 ? (
        <p className="px-1 text-ink-muted">{copy.lists.empty}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {lists.map((list) => (
            <ListRow
              key={list.id}
              list={list}
              now={now}
              onDelete={() => setDeleting({ list, open: true })}
            />
          ))}
        </ul>
      )}
      {lists !== undefined && (
        <wa-divider
          suppressHydrationWarning
          style={{ "--spacing": "0" }}
        ></wa-divider>
      )}
      <CreateListForm />
      {deleteTarget && (
        <DeleteDialog
          open={deleting?.open ?? false}
          list={deleteTarget}
          onClose={() => setDeleting((d) => d && { ...d, open: false })}
        />
      )}
    </section>
  );
}

function ListRow({
  list,
  now,
  onDelete,
}: {
  list: ListSummary;
  now: number | null;
  onDelete: () => void;
}) {
  const pathname = usePathname();
  const href = `/lists/${list.id}`;
  const current = pathname === href;
  const [renaming, setRenaming] = useState(false);
  const menu = useMenu((value) => {
    if (value === "rename") setRenaming(true);
    if (value === "delete") onDelete();
  });

  if (renaming) {
    return (
      <li>
        <RenameForm list={list} onDone={() => setRenaming(false)} />
      </li>
    );
  }

  return (
    // The open list: the whole card is green, with a green border.
    <li
      className={`rounded-xl border ${current ? "border-accent bg-accent-soft ring-1 ring-accent" : "border-line bg-surface"}`}
    >
      <div className="flex items-center">
        <Link
          href={href}
          aria-current={current ? "page" : undefined}
          className="flex min-h-16 min-w-0 flex-1 flex-col justify-center self-stretch rounded-xl px-4 py-2"
        >
          <span className="text-xl leading-tight font-semibold text-balance wrap-anywhere">
            {list.name}
            {list.private === true && <PrivateIcon className="ms-2" />}
          </span>
          <span className="flex items-center gap-2 text-sm text-ink-muted tabular-nums">
            <SummaryLine list={list} now={now} />
            <ListViewers listId={list.id} />
          </span>
        </Link>
        {/* <wa-dropdown> is display: contents. The button is the flex item. */}
        <wa-dropdown suppressHydrationWarning ref={menu} placement="bottom-end">
          <wa-button
            suppressHydrationWarning
            slot="trigger"
            appearance="plain"
            size="l"
            className="me-2"
          >
            <wa-icon
              suppressHydrationWarning
              name="ellipsis-vertical"
              label={copy.lists.more(list.name)}
            ></wa-icon>
          </wa-button>
          <wa-dropdown-item suppressHydrationWarning value="rename">
            <wa-icon suppressHydrationWarning slot="icon" name="pen"></wa-icon>
            {copy.common.rename}
          </wa-dropdown-item>
          <wa-divider suppressHydrationWarning></wa-divider>
          <wa-dropdown-item
            suppressHydrationWarning
            value="delete"
            variant="danger"
          >
            <wa-icon
              suppressHydrationWarning
              slot="icon"
              name="trash-can"
            ></wa-icon>
            {copy.common.delete}
          </wa-dropdown-item>
        </wa-dropdown>
      </div>
    </li>
  );
}

/**
 * The line under the list name. While a summary for the items now is on
 * the way, a skeleton of one text line, not the old summary (#143).
 */
function SummaryLine({ list, now }: { list: ListSummary; now: number | null }) {
  const line = listLine(list, now);
  if (line === null) {
    return (
      // One line of the text, at the same place: the row does not move
      // when a summary of one line comes.
      <span
        data-summary-line
        className="flex h-lh w-40 max-w-full min-w-0 items-center"
      >
        <wa-skeleton
          suppressHydrationWarning
          effect="pulse"
          className="h-[1em]"
        ></wa-skeleton>
        <span className="sr-only">{copy.lists.summaryPending}</span>
      </span>
    );
  }
  return (
    <span data-summary-line className="line-clamp-2 min-w-0 wrap-anywhere">
      {line}
    </span>
  );
}

/**
 * The name of a new list, and a "Private list" switch (#154). A gift list
 * is private from the first second: the other person never sees it. The
 * switch goes back to off after each create.
 */
function CreateListForm() {
  const [name, setName] = useState("");
  const [isPrivate, setPrivate] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (isBlankName(trimmed)) return;
    // Clear first: text typed while the write runs must stay.
    setName("");
    setPrivate(false);
    await write(
      {
        type: "createList",
        args: {
          listId: crypto.randomUUID(),
          name: trimmed,
          private: isPrivate,
        },
      },
      // The form is clear already: the toast has the name.
      { message: copy.lists.createFailed(trimmed) },
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <div className="flex items-end gap-2">
        <wa-input
          suppressHydrationWarning
          className="wa-sr-label min-w-0 flex-1"
          label={copy.lists.newName}
          placeholder={copy.lists.newPlaceholder}
          value={name}
          onInput={(e) => setName((e.target as HTMLInputElement).value)}
          maxlength={LIST_NAME_MAX}
          enterkeyhint="go"
          autocomplete="off"
          size="l"
        ></wa-input>
        <wa-button
          suppressHydrationWarning
          type="submit"
          variant="brand"
          size="l"
          disabled={isBlankName(name)}
        >
          <wa-icon suppressHydrationWarning slot="start" name="plus"></wa-icon>
          {copy.lists.create}
        </wa-button>
      </div>
      <Switch className="px-1" checked={isPrivate} onToggle={setPrivate}>
        {copy.lists.newPrivate}
      </Switch>
    </form>
  );
}
