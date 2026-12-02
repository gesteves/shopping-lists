"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMyUserId, useOtherUserNames } from "@/client/hooks";
import { useOnline } from "@/client/online";
import type { ListView } from "@/client/queries";
import { showToast } from "@/client/toasts";
import { showUndo, write } from "@/client/write";
import { copy } from "@/copy";
import {
  DeleteDialog,
  PrivateIcon,
  RenameForm,
} from "../../_components/list-actions";
import { ConfirmDialog, useMenu } from "../../_components/wa";
import { AskDialog } from "./ask-dialog";

/**
 * The list name, and a menu: rename, check all, uncheck all, delete the
 * checked items, ask the other people to add items (#224, a shared list
 * only), make private or share (#154, the creator only), and delete the
 * list. Each bulk change has an undo (#67).
 */
export function ListHeader({ view }: { view: ListView }) {
  const { list, items } = view;
  const router = useRouter();
  const [renaming, setRenaming] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [asking, setAsking] = useState(false);
  const me = useMyUserId();
  const others = useOtherUserNames() ?? [];
  const online = useOnline();
  // A row from an older server has no `private`.
  const isPrivate = list.private === true;
  const isOwner = me !== undefined && list.createdBy === me;
  const checked = items.filter((i) => i.checked).map((i) => i.id);
  const unchecked = items.filter((i) => !i.checked).map((i) => i.id);

  async function checkAll() {
    if (!(await write({ type: "checkAll", args: { listId: list.id } }))) {
      return;
    }
    showUndo(
      copy.list.checkedAll(unchecked.length),
      ...unchecked.map((itemId) => ({
        type: "uncheck" as const,
        args: { itemId },
      })),
    );
  }

  async function uncheckAll() {
    if (!(await write({ type: "uncheckAll", args: { listId: list.id } }))) {
      return;
    }
    showUndo(
      copy.list.unchecked(checked.length),
      ...checked.map((itemId) => ({
        type: "check" as const,
        args: { itemId },
      })),
    );
  }

  async function deleteChecked() {
    setClearing(false);
    if (!(await write({ type: "clearChecked", args: { listId: list.id } }))) {
      return;
    }
    showUndo(
      copy.list.deletedChecked(checked.length),
      ...checked.map((itemId) => ({
        type: "restoreItem" as const,
        args: { itemId },
      })),
    );
  }

  const menu = useMenu((value) => {
    if (value === "rename") setRenaming(true);
    if (value === "check-all") void checkAll();
    if (value === "uncheck-all") void uncheckAll();
    if (value === "delete-checked") setClearing(true);
    if (value === "ask") setAsking(true);
    if (value === "privacy") setPrivacy(true);
    if (value === "delete") setDeleting(true);
  });

  if (renaming) {
    return (
      <div className="mt-2">
        <RenameForm list={list} onDone={() => setRenaming(false)} />
      </div>
    );
  }

  return (
    <div className="mt-2">
      <div className="flex items-start gap-2">
        <h1 className="min-w-0 flex-1 text-4xl font-bold tracking-tight text-balance wrap-anywhere">
          {list.name}
          {isPrivate && <PrivateIcon className="ms-3" />}
        </h1>
        <wa-dropdown suppressHydrationWarning ref={menu} placement="bottom-end">
          <wa-button
            suppressHydrationWarning
            slot="trigger"
            appearance="plain"
            size="l"
          >
            <wa-icon
              suppressHydrationWarning
              name="ellipsis-vertical"
              label={copy.list.actions}
            ></wa-icon>
          </wa-button>
          <wa-dropdown-item suppressHydrationWarning value="rename">
            <wa-icon suppressHydrationWarning slot="icon" name="pen"></wa-icon>
            {copy.common.rename}
          </wa-dropdown-item>
          <wa-dropdown-item
            suppressHydrationWarning
            value="check-all"
            disabled={unchecked.length === 0}
          >
            <wa-icon
              suppressHydrationWarning
              slot="icon"
              name="square-check"
            ></wa-icon>
            {copy.list.checkAll}
          </wa-dropdown-item>
          <wa-dropdown-item
            suppressHydrationWarning
            value="uncheck-all"
            disabled={checked.length === 0}
          >
            <wa-icon
              suppressHydrationWarning
              slot="icon"
              name="square"
            ></wa-icon>
            {copy.list.uncheckAll}
          </wa-dropdown-item>
          <wa-dropdown-item
            suppressHydrationWarning
            value="delete-checked"
            disabled={checked.length === 0}
          >
            <wa-icon
              suppressHydrationWarning
              slot="icon"
              name="trash-can-check"
            ></wa-icon>
            {copy.list.deleteChecked}
          </wa-dropdown-item>
          {!isPrivate && others.length > 0 && (
            <>
              <wa-divider suppressHydrationWarning></wa-divider>
              <wa-dropdown-item
                suppressHydrationWarning
                value="ask"
                disabled={!online}
              >
                <wa-icon
                  suppressHydrationWarning
                  slot="icon"
                  name="bullhorn"
                ></wa-icon>
                {copy.ask.menu}
              </wa-dropdown-item>
            </>
          )}
          {isOwner && (
            <>
              <wa-divider suppressHydrationWarning></wa-divider>
              <wa-dropdown-item suppressHydrationWarning value="privacy">
                <wa-icon
                  suppressHydrationWarning
                  slot="icon"
                  name={isPrivate ? "lock-open" : "lock"}
                ></wa-icon>
                {isPrivate
                  ? copy.privacy.share(others)
                  : copy.privacy.makePrivate}
              </wa-dropdown-item>
            </>
          )}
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
            {copy.list.deleteList}
          </wa-dropdown-item>
        </wa-dropdown>
      </div>
      <ConfirmDialog
        open={clearing}
        label={copy.list.deleteCheckedTitle(checked.length, list.name)}
        confirmLabel={copy.list.deleteCheckedConfirm}
        onConfirm={deleteChecked}
        onClose={() => setClearing(false)}
      >
        {copy.list.deleteCheckedBody(checked.length, isPrivate ? [] : others)}
      </ConfirmDialog>
      {!isPrivate && (
        <AskDialog
          open={asking}
          listId={list.id}
          onClose={() => setAsking(false)}
        />
      )}
      {isOwner && (
        <PrivacyDialog
          open={privacy}
          view={view}
          me={me}
          others={others}
          onClose={() => setPrivacy(false)}
        />
      )}
      <DeleteDialog
        open={deleting}
        list={{ ...list, total: items.length }}
        onClose={() => setDeleting(false)}
        onDeleted={() => router.push("/")}
      />
    </div>
  );
}

/**
 * Asks before a change of the list privacy (#154). Both ways ask: "Make
 * private" takes the list away from the other people at once, also the
 * items that they added. "Share" shows a surprise, and sends a push: it
 * is the change that can spoil a gift. No Undo: the other devices can
 * pull the list at once.
 */
function PrivacyDialog({
  open,
  view,
  me,
  others,
  onClose,
}: {
  open: boolean;
  view: ListView;
  me: string;
  others: string[];
  onClose: () => void;
}) {
  const { list, items } = view;
  const makePrivate = list.private !== true;
  const added = items.filter((i) => i.createdBy !== me).length;

  async function confirm() {
    onClose();
    const ok = await write({
      type: "setListPrivate",
      args: { listId: list.id, private: makePrivate },
    });
    if (!ok) return;
    showToast({
      message: (makePrivate ? copy.privacy.madePrivate : copy.privacy.shared)(
        list.name,
      ),
    });
  }

  return (
    <ConfirmDialog
      open={open}
      label={(makePrivate
        ? copy.privacy.makePrivateTitle
        : copy.privacy.shareTitle)(list.name)}
      confirmLabel={
        makePrivate
          ? copy.privacy.makePrivateConfirm
          : copy.privacy.shareConfirm
      }
      onConfirm={() => void confirm()}
      onClose={onClose}
    >
      {makePrivate
        ? copy.privacy.makePrivateBody(others, added)
        : copy.privacy.shareBody(others)}
    </ConfirmDialog>
  );
}
