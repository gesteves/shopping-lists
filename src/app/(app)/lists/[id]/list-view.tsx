"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useMemo, useState } from "react";
import {
  useList,
  useLists,
  useReportPresence,
  useSections,
} from "@/client/hooks";
import { splitOlder } from "@/client/queries";
import {
  NO_SECTIONS,
  groupBySection,
  groupCount,
  useGroupBySection,
} from "@/client/sections";
import { useNow } from "@/client/use-now";
import { showToast } from "@/client/toasts";
import { copy } from "@/copy";
import { daysLeft, expiresAt } from "@/shared/expiry";
import type { ItemRecord } from "@/shared/sync";
import { AddBar } from "./add-bar";
import { EmojiShower } from "./emoji-shower";
import { ItemRow } from "./item-row";
import { ItemSheet } from "./item-sheet";
import { ListPicker, pickTargets, type PickMode } from "./list-picker";
import { ListHeader } from "./list-menu";
import { ListSwitches } from "./list-switches";

/**
 * One list: its items (unchecked first), the add bar, and the item sheet.
 * `showerPerSecond`: the rate of the emoji shower, from the server env.
 */
export function ListView({ showerPerSecond }: { showerPerSecond: number }) {
  // The ID from the URL, not from useParams(): offline, the service worker
  // can give the HTML of the list shell for each list (#103). The pathname
  // follows the URL of the browser.
  const id = decodeURIComponent(usePathname().split("/")[2] ?? "");
  const view = useList(id);
  const [editing, setEditing] = useState<ItemRecord | null>(null);
  const [picking, setPicking] = useState<{
    id: string;
    mode: PickMode;
  } | null>(null);
  const lists = useLists() ?? [];
  const canMove = pickTargets(lists, id, "move").length > 0;
  const canCopy = pickTargets(lists, id, "copy").length > 0;
  // The newest copy of the item. If it left the list, the dialog closes.
  const pickItem = picking && view?.items.find((i) => i.id === picking.id);
  const pickMode = picking?.mode;
  // A stable object: the dialog keeps the last request in its state.
  const pickRequest = useMemo(
    () => (pickItem && pickMode ? { item: pickItem, mode: pickMode } : null),
    [pickItem, pickMode],
  );
  const onPick = (item: ItemRecord, mode: PickMode) =>
    setPicking({ id: item.id, mode });

  // Keep the sheet on the newest copy of the item (sync can change it).
  const live = editing && view?.items.find((i) => i.id === editing.id);
  // The item went from the list on another device while the sheet is open.
  // Close the sheet: a save would bring the item back. The sheet calls
  // onClose when it is hidden.
  const gone = editing !== null && view !== undefined && !live;
  const current = gone ? null : (live ?? editing);
  const goneName = gone ? editing.name : null;
  useEffect(() => {
    if (goneName !== null)
      showToast({ message: copy.itemSheet.gone(goneName) });
  }, [goneName]);
  // The checked items that the server deletes soon go in "Older items"
  // (#112), at the bottom.
  const now = useNow();
  const { current: shownItems, older } = splitOlder(view?.items ?? [], now);
  const olderId = useId();
  const groupId = useId();
  // The unchecked items (grouped: in sections, by label), a divider, then
  // the checked items as one list. The divider shows that the checked items
  // are not part of the last section.
  const uncheckedItems = shownItems.filter((i) => !i.checked);
  // Groups only where they change something: the unchecked items make 2
  // groups or more. If not, there is no switch and no groups (owner's
  // choice: one state for "nothing to group", not a hidden and a disabled
  // one). The setting stays, and comes back with 2 groups.
  const sections = useSections() ?? NO_SECTIONS;
  const showGroup = groupCount(uncheckedItems, sections) >= 2;
  const grouped = useGroupBySection(id) === true && showGroup;
  const checkedItems = shownItems.filter((i) => i.checked);
  const groups = grouped ? groupBySection(uncheckedItems, sections) : [];
  const row = (item: ItemRecord) => (
    <ItemRow
      key={item.id}
      item={item}
      onEdit={setEditing}
      onPick={onPick}
      canMove={canMove}
      canCopy={canCopy}
    />
  );
  // The counts of this list only: until the query of a new list ID gives
  // its result, `view` can be the last list.
  const progress =
    view && view.list.id === id
      ? {
          listId: id,
          total: view.items.length,
          checked: view.items.filter((i) => i.checked).length,
        }
      : null;
  useReportPresence({
    listId: view ? view.list.id : null,
    editingItemId: current?.id ?? null,
  });

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col pt-4 lg:pt-6">
      <Link
        href="/"
        className="-ml-2 inline-flex min-h-11 items-center gap-1 self-start rounded-md pr-2 font-medium text-accent lg:hidden"
      >
        <wa-icon suppressHydrationWarning name="chevron-left"></wa-icon>
        {copy.list.back}
      </Link>
      {view === undefined ? null : view === null ? (
        <p className="mt-4 text-lg text-ink-muted">{copy.list.notFound}</p>
      ) : (
        <>
          <ListHeader view={view} />
          <ListSwitches listId={view.list.id} showGroup={showGroup} />
          {/* Keep the live region in the DOM, so that a screen reader reads the callout when it shows. */}
          <div aria-live="polite">
            {view.items.length === 0 ? (
              <wa-callout
                suppressHydrationWarning
                variant="neutral"
                size="small"
                className="mt-4"
              >
                <wa-icon
                  suppressHydrationWarning
                  slot="icon"
                  name="cart-shopping"
                ></wa-icon>
                {copy.list.empty}
              </wa-callout>
            ) : null}
          </div>
          <div className="mt-5 mb-4 flex flex-col gap-4">
            {grouped ? (
              groups.map((group, i) => {
                const headingId = `${groupId}-${i}`;
                return (
                  <section
                    key={group.section?.key ?? "other"}
                    aria-labelledby={headingId}
                  >
                    <h2
                      id={headingId}
                      className="mb-2 px-1 text-sm font-semibold tracking-wide text-ink-muted uppercase"
                    >
                      {group.section?.label ?? copy.sections.other}
                    </h2>
                    <ul
                      aria-labelledby={headingId}
                      className="flex flex-col gap-2"
                    >
                      {group.items.map(row)}
                    </ul>
                  </section>
                );
              })
            ) : uncheckedItems.length > 0 ? (
              <ul aria-label={copy.list.items} className="flex flex-col gap-2">
                {uncheckedItems.map(row)}
              </ul>
            ) : null}
            {uncheckedItems.length > 0 && checkedItems.length > 0 && (
              <wa-divider
                suppressHydrationWarning
                style={{ "--spacing": "0" }}
              ></wa-divider>
            )}
            {checkedItems.length > 0 && (
              <ul
                aria-label={copy.list.checkedItems}
                className="flex flex-col gap-2"
              >
                {checkedItems.map(row)}
              </ul>
            )}
          </div>
          {older.length > 0 && now !== null && (
            <section aria-labelledby={olderId} className="mb-4">
              <h2
                id={olderId}
                className="mb-2 px-1 text-sm font-semibold tracking-wide text-ink-muted uppercase"
              >
                {copy.list.olderItems}
              </h2>
              <ul aria-labelledby={olderId} className="flex flex-col gap-2">
                {older.map((item) => (
                  <ItemRow
                    key={item.id}
                    item={item}
                    onEdit={setEditing}
                    onPick={onPick}
                    canMove={canMove}
                    canCopy={canCopy}
                    expiresInDays={daysLeft(expiresAt(item.checkedAt!), now)}
                  />
                ))}
              </ul>
            </section>
          )}
          <AddBar listId={view.list.id} items={view.items} />
          <ItemSheet item={current} onClose={() => setEditing(null)} />
          <ListPicker request={pickRequest} onClose={() => setPicking(null)} />
          <EmojiShower progress={progress} perSecond={showerPerSecond} />
        </>
      )}
    </div>
  );
}
