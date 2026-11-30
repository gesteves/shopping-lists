"use client";

import { useCallback, useState } from "react";
import { recentlyAsked, saveAsked } from "@/client/ask";
import { useLists } from "@/client/hooks";
import { showToast } from "@/client/toasts";
import { useOtherUserNames } from "@/client/users";
import { write } from "@/client/write";
import { copy } from "@/copy";
import { useWaEvents } from "../../_components/wa";

/**
 * Ask the other people to add items (#224): a select of the shared lists,
 * with the current list selected at each open, and an Ask button with the
 * count. The select shows one tag and "+n": more tags wrap to new rows on
 * a phone, the dialog then grows and moves, and the menu covers the title. One send
 * gives them one notification for all the lists. A list that this device
 * asked about in the cooldown is disabled; the server applies the cooldown
 * for all devices. Cancel, Escape, and a tap outside close it.
 */
export function AskDialog({
  open,
  listId,
  onClose,
}: {
  open: boolean;
  listId: string;
  onClose: () => void;
}) {
  const others = useOtherUserNames() ?? [];
  const lists = (useLists() ?? []).filter((l) => l.private !== true);
  const [selected, setSelected] = useState<string[]>([]);
  const [recent, setRecent] = useState<Set<string>>(new Set());
  // Each open starts again: the current list, if it is not in the cooldown.
  const [shownOpen, setShownOpen] = useState(false);
  if (open !== shownOpen) {
    setShownOpen(open);
    if (open) {
      const asked = recentlyAsked();
      setRecent(asked);
      setSelected(asked.has(listId) ? [] : [listId]);
    }
  }
  // A list can go (a delete, or private) while the dialog is open.
  const targets = lists.filter(
    (l) => selected.includes(l.id) && !recent.has(l.id),
  );

  const ref = useWaEvents<HTMLElement>({
    // Only this dialog: the events of the select in it bubble too.
    "wa-after-hide": (event) => {
      if (event.target === event.currentTarget) onClose();
    },
  });
  const selectEvents = useWaEvents<HTMLElement>({
    change: (event) => {
      const value = (event.currentTarget as unknown as { value: unknown })
        .value;
      setSelected(Array.isArray(value) ? value.map(String) : []);
    },
  });
  // The dialog focuses the element with "autofocus" when it opens. The JSX
  // types of wa-select do not have it, thus set it here.
  const selectRef = useCallback(
    (el: HTMLElement | null) => {
      el?.setAttribute("autofocus", "");
      return selectEvents(el);
    },
    [selectEvents],
  );

  async function send() {
    if (targets.length === 0) return;
    const listIds = targets.map((l) => l.id);
    onClose();
    if (!(await write({ type: "askToAdd", args: { listIds } }))) return;
    saveAsked(listIds);
    showToast({
      message: copy.ask.sent(
        others,
        targets.map((l) => l.name),
      ),
    });
  }

  return (
    <wa-dialog
      suppressHydrationWarning
      ref={ref}
      open={open}
      label={copy.ask.title(others)}
      light-dismiss
    >
      <wa-select
        suppressHydrationWarning
        ref={selectRef}
        label={copy.ask.lists}
        placeholder={copy.ask.placeholder}
        multiple
        max-options-visible={1}
        value={selected}
        // A list name is not cut at the default 10ch.
        style={{ "--tag-max-size": "22ch" }}
      >
        {lists.map((list) => (
          <wa-option
            suppressHydrationWarning
            key={list.id}
            value={list.id}
            disabled={recent.has(list.id)}
          >
            {list.name}
            {recent.has(list.id) && (
              <span slot="end" className="text-sm text-ink-muted">
                {copy.ask.askedRecently}
              </span>
            )}
          </wa-option>
        ))}
      </wa-select>
      <wa-button
        suppressHydrationWarning
        slot="footer"
        appearance="plain"
        onClick={onClose}
      >
        {copy.common.cancel}
      </wa-button>
      <wa-button
        suppressHydrationWarning
        slot="footer"
        variant="brand"
        disabled={targets.length === 0}
        onClick={() => void send()}
      >
        <wa-icon
          suppressHydrationWarning
          slot="start"
          name="paper-plane"
        ></wa-icon>
        {copy.ask.send(targets.length)}
      </wa-button>
    </wa-dialog>
  );
}
