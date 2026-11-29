"use client";

// The list actions that the list index, the list header, and the list
// picker share: the lock of a private list, the delete dialog, and the
// rename form.
import { useState, type FormEvent } from "react";
import { useOtherUserNames } from "@/client/hooks";
import type { ListSummary } from "@/client/queries";
import { showUndo, write } from "@/client/write";
import { copy } from "@/copy";
import { isBlankName } from "@/shared/names";
import { LIST_NAME_MAX } from "@/shared/ops";
import { ConfirmDialog } from "./wa";

/**
 * The lock of a private list (#154). It has a label for a screen reader,
 * and it is muted: the name stays the main text.
 */
export function PrivateIcon({ className = "" }: { className?: string }) {
  return (
    <wa-icon
      suppressHydrationWarning
      name="lock"
      label={copy.lists.private}
      className={`align-[-0.1em] text-[0.8em] text-ink-muted ${className}`}
    ></wa-icon>
  );
}

/** Asks before a list delete, then offers Undo. */
export function DeleteDialog({
  open,
  list,
  onClose,
  onDeleted,
}: {
  open: boolean;
  list: Pick<ListSummary, "id" | "name" | "total" | "private">;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  // A private list is gone only for its creator (#154).
  const others = useOtherUserNames() ?? [];
  const affected = list.private === true ? [] : others;
  async function confirm() {
    onClose();
    if (!(await write({ type: "deleteList", args: { listId: list.id } }))) {
      return;
    }
    onDeleted?.();
    showUndo(copy.lists.deleted(list.name), {
      type: "restoreList",
      args: { listId: list.id },
    });
  }
  return (
    <ConfirmDialog
      open={open}
      label={copy.lists.deleteTitle(list.name)}
      confirmLabel={copy.lists.deleteConfirm}
      danger
      onConfirm={confirm}
      onClose={onClose}
    >
      {copy.lists.deleteBody(list.total, affected)}
    </ConfirmDialog>
  );
}

/** Rename a list inline. The list index and the list header use it. */
export function RenameForm({
  list,
  onDone,
}: {
  list: Pick<ListSummary, "id" | "name">;
  onDone: () => void;
}) {
  const [name, setName] = useState(list.name);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!isBlankName(trimmed) && trimmed !== list.name) {
      // On a failure, the form stays open, and a toast tells why (#184).
      const ok = await write({
        type: "renameList",
        args: { listId: list.id, name: trimmed },
      });
      if (!ok) return;
    }
    onDone();
  }

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => e.key === "Escape" && onDone()}
      className="flex flex-col gap-3 rounded-xl border border-accent bg-surface p-3"
    >
      <wa-input
        suppressHydrationWarning
        label={copy.lists.renameLabel(list.name)}
        value={name}
        onInput={(e) => setName((e.target as HTMLInputElement).value)}
        maxlength={LIST_NAME_MAX}
        required
        autofocus
        enterkeyhint="done"
      ></wa-input>
      <div className="flex justify-end gap-2">
        <wa-button suppressHydrationWarning appearance="plain" onClick={onDone}>
          {copy.common.cancel}
        </wa-button>
        <wa-button suppressHydrationWarning type="submit" variant="brand">
          {copy.common.save}
        </wa-button>
      </div>
    </form>
  );
}
