// Apply an op to the local view, as the server will apply it (applyOps in
// src/server/ops.ts), but without the clocks. The local result can be wrong
// for a short time, for example when an edit from a different device is
// newer. The next pull and rebuildView() then correct it.
import { parse } from "@/shared/hlc";
import { indexSections, isValidSection, localSection } from "@/client/sections";
import { findNameMatch } from "@/shared/names";
import { sectionKey } from "@/shared/section-key";
import type { Op } from "@/shared/ops";
import { cleanHints, labelKey, type SectionRecord } from "@/shared/sections";
import type { ItemRecord, ListRecord } from "@/shared/sync";

export interface LocalState {
  lists: Map<string, ListRecord>;
  items: Map<string, ItemRecord>;
  /** The store sections, by key, deleted sections too. */
  sections: Map<string, SectionRecord>;
}

/** The IDs of the rows that an op changed. */
interface Changed {
  lists: Set<string>;
  items: Set<string>;
  /** Section keys. */
  sections: Set<string>;
}

function emptyChanged(): Changed {
  return { lists: new Set(), items: new Set(), sections: new Set() };
}

/** The fields that a write sets, not a change of the row. */
const STAMP_FIELDS = new Set([
  "updatedAt",
  "updatedBy",
  "updatedVia",
  "updatedAgent",
]);

/** True if the two rows differ in a field that is not a stamp field. */
function differs(a: object, b: object): boolean {
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  for (const key of new Set([...Object.keys(ra), ...Object.keys(rb)])) {
    if (!STAMP_FIELDS.has(key) && ra[key] !== rb[key]) return true;
  }
  return false;
}

/**
 * The fields that mark an item in stock (#131). Empty if it is in stock: a
 * row from an older server has no `outOfStockAt`, and must not change.
 */
function inStock(item: ItemRecord): Partial<ItemRecord> {
  return item.outOfStockAt != null ? { outOfStockAt: null } : {};
}

/** Apply `op` to `state`, and add the IDs of the changed rows to `changed`. */
export function applyLocal(
  state: LocalState,
  op: Op,
  userId: string,
  changed: Changed = emptyChanged(),
): Changed {
  const time = parse(op.hlc).wall;
  const stamp = <T extends ListRecord | ItemRecord>(row: T): T => ({
    ...row,
    updatedBy: userId,
    updatedVia: "app",
    updatedAt: Math.max(row.updatedAt, time),
  });
  // As on the server, an op that changes no field does not stamp the row
  // (#115). Thus the row does not go to the top until the next pull.
  const putList = (row: ListRecord) => {
    const old = state.lists.get(row.id);
    if (old && !differs(old, row)) return;
    state.lists.set(row.id, stamp(row));
    changed.lists.add(row.id);
  };
  const putItem = (row: ItemRecord) => {
    const old = state.items.get(row.id);
    if (old && !differs(old, row)) return;
    // A change in the app has no MCP client (#222).
    state.items.set(row.id, { ...stamp(row), updatedAgent: null });
    changed.items.add(row.id);
  };
  const liveList = (id: string) => {
    const list = state.lists.get(id);
    return list && list.deletedAt === null ? list : undefined;
  };
  const liveItemsOf = (listId: string) =>
    [...state.items.values()].filter(
      (i) => i.listId === listId && i.deletedAt === null,
    );
  const sections = () => indexSections(state.sections.values());
  const putSection = (row: SectionRecord) => {
    state.sections.set(row.key, { ...row, updatedAt: time });
    changed.sections.add(row.key);
  };
  const liveWithLabel = (label: string, except?: string) =>
    [...state.sections.values()].find(
      (s) =>
        s.deletedAt === null &&
        s.key !== except &&
        labelKey(s.label) === labelKey(label),
    );

  switch (op.type) {
    case "createList": {
      const { listId, name } = op.args;
      if (state.lists.has(listId)) break;
      putList({
        id: listId,
        name,
        createdBy: userId,
        createdAt: time,
        updatedBy: userId,
        updatedAt: time,
        updatedVia: "app",
        deletedAt: null,
        summary: null,
        summaryKey: null,
        private: op.args.private,
        seq: 0,
      });
      break;
    }
    case "setListPrivate": {
      // Only the creator can (#154).
      const list = state.lists.get(op.args.listId);
      if (list && list.createdBy === userId) {
        putList({ ...list, private: op.args.private });
      }
      break;
    }
    case "renameList": {
      const list = state.lists.get(op.args.listId);
      if (list) putList({ ...list, name: op.args.name, deletedAt: null });
      break;
    }
    case "deleteList": {
      const list = state.lists.get(op.args.listId);
      if (list && list.deletedAt === null)
        putList({ ...list, deletedAt: time });
      break;
    }
    case "restoreList": {
      const list = state.lists.get(op.args.listId);
      if (list && list.deletedAt !== null)
        putList({ ...list, deletedAt: null });
      break;
    }
    case "addItem": {
      const { itemId, listId, name, quantity, notes, url, section } = op.args;
      const index = sections();
      const picked = isValidSection(section, index);
      // The server rejects an add to a missing or deleted list.
      if (!liveList(listId) || state.items.has(itemId)) break;
      const match = findNameMatch(liveItemsOf(listId), name);
      if (match) {
        // Dedupe: the server merges the add into this item. A section in
        // the add is a selection of the person.
        if (match.checked || picked) {
          putItem({
            ...match,
            ...(match.checked && { checked: false, checkedAt: null }),
            ...(picked && { section, sectionAuto: false }),
          });
        }
        break;
      }
      putItem({
        id: itemId,
        listId,
        name,
        quantity,
        notes,
        url,
        checked: false,
        checkedAt: null,
        outOfStockAt: null,
        // No selection: the section of the name on this device, as the
        // server does with its name_sections.
        section: picked
          ? section!
          : localSection(state.items.values(), name, notes, index),
        sectionAuto: !picked,
        createdBy: userId,
        createdAt: time,
        updatedBy: userId,
        updatedAt: time,
        updatedVia: "app",
        deletedAt: null,
        seq: 0,
      });
      break;
    }
    case "updateItem": {
      const item = state.items.get(op.args.itemId);
      if (!item) break;
      // An edit that changes the item also unchecks it (#112). A change of
      // the section only does not.
      const { section, ...fields } = op.args.fields;
      // A row from an older server has no url (#140): it is empty.
      const before = { ...item, url: item.url ?? "" };
      const changes = (Object.keys(fields) as (keyof typeof fields)[]).some(
        (key) => fields[key] !== undefined && fields[key] !== before[key],
      );
      const name = fields.name ?? item.name;
      const notes = fields.notes ?? item.notes;
      const index = sections();
      const auto = () => ({
        section: localSection(
          [...state.items.values()].filter((i) => i.id !== item.id),
          name,
          notes,
          index,
        ),
        sectionAuto: true,
      });
      const sectionChange =
        section !== undefined
          ? isValidSection(section, index)
            ? { section, sectionAuto: false }
            : item.sectionAuto === false
              ? auto()
              : {}
          : item.sectionAuto !== false &&
              sectionKey(name, notes) !== sectionKey(item.name, item.notes)
            ? auto()
            : {};
      putItem({
        ...item,
        ...fields,
        ...sectionChange,
        ...(changes && { checked: false, checkedAt: null }),
        deletedAt: null,
      });
      break;
    }
    case "check":
    case "uncheck": {
      const item = state.items.get(op.args.itemId);
      if (!item) break;
      const checked = op.type === "check";
      putItem({
        ...item,
        checked,
        checkedAt: checked ? (item.checked ? item.checkedAt : time) : null,
        // An item in the cart is in stock (#131).
        ...(checked && inStock(item)),
        deletedAt: null,
      });
      break;
    }
    case "markOutOfStock": {
      const item = state.items.get(op.args.itemId);
      if (!item) break;
      // The person did not get it: it is not in the cart.
      putItem({
        ...item,
        outOfStockAt: item.outOfStockAt ?? time,
        checked: false,
        checkedAt: null,
        deletedAt: null,
      });
      break;
    }
    case "markInStock": {
      const item = state.items.get(op.args.itemId);
      if (item) putItem({ ...item, ...inStock(item), deletedAt: null });
      break;
    }
    case "deleteItem": {
      const item = state.items.get(op.args.itemId);
      if (item && item.deletedAt === null)
        putItem({ ...item, deletedAt: time });
      break;
    }
    case "restoreItem": {
      const item = state.items.get(op.args.itemId);
      if (item && item.deletedAt !== null)
        putItem({ ...item, deletedAt: null });
      break;
    }
    case "moveItem": {
      const item = state.items.get(op.args.itemId);
      const target = liveList(op.args.toListId);
      if (!item || !target) break;
      // A move never takes an item across the privacy line (#154). A row
      // from an older server has no `private`.
      const source = state.lists.get(item.listId);
      if (!!source?.private !== !!target.private) break;
      // A move to another list also unchecks the item (#112), and marks it
      // in stock (#131).
      const moved = item.listId !== op.args.toListId;
      putItem({
        ...item,
        listId: op.args.toListId,
        ...(moved && { checked: false, checkedAt: null, ...inStock(item) }),
        deletedAt: null,
      });
      break;
    }
    case "clearChecked":
    case "uncheckAll": {
      if (!liveList(op.args.listId)) break;
      for (const item of liveItemsOf(op.args.listId)) {
        if (!item.checked) continue;
        if (op.type === "clearChecked") putItem({ ...item, deletedAt: time });
        else putItem({ ...item, checked: false, checkedAt: null });
      }
      break;
    }
    case "checkAll": {
      if (!liveList(op.args.listId)) break;
      for (const item of liveItemsOf(op.args.listId)) {
        if (!item.checked) {
          putItem({
            ...item,
            checked: true,
            checkedAt: time,
            ...inStock(item),
          });
        }
      }
      break;
    }
    // The store sections. The server also sorts the items again: the
    // pull brings the new sections of the items.
    case "addSection": {
      const { key, label } = op.args;
      // The server merges an add into a live section with the label.
      if (liveWithLabel(label)) break;
      const old = state.sections.get(key);
      // The key of a live section with a different label: the server
      // refuses it.
      if (
        old &&
        old.deletedAt === null &&
        labelKey(old.label) !== labelKey(label)
      ) {
        break;
      }
      putSection({
        key,
        label,
        hints: cleanHints(op.args.hints),
        updatedAt: time,
        deletedAt: null,
      });
      break;
    }
    case "updateSection": {
      const old = state.sections.get(op.args.key);
      if (!old) break;
      const { label, hints } = op.args.fields;
      if (label !== undefined && liveWithLabel(label, old.key)) break;
      // The edit brings the section back: the server refuses it if a live
      // section has its label (#179).
      if (
        old.deletedAt !== null &&
        liveWithLabel(label ?? old.label, old.key)
      ) {
        break;
      }
      putSection({
        ...old,
        ...(label !== undefined && { label }),
        ...(hints !== undefined && { hints: cleanHints(hints) }),
        deletedAt: null,
      });
      break;
    }
    case "deleteSection": {
      const old = state.sections.get(op.args.key);
      if (!old || old.deletedAt !== null) break;
      putSection({ ...old, deletedAt: time });
      // Each item of the section goes back to Auto: "Other" until the
      // server sorts it again.
      // No stamp: the server does not change `updatedAt`, thus the item
      // keeps its place in the list.
      for (const item of state.items.values()) {
        if (item.deletedAt === null && item.section === old.key) {
          state.items.set(item.id, {
            ...item,
            section: null,
            sectionAuto: true,
          });
          changed.items.add(item.id);
        }
      }
      break;
    }
    case "restoreSection": {
      const old = state.sections.get(op.args.key);
      if (!old || old.deletedAt === null) break;
      if (liveWithLabel(old.label, old.key)) break;
      putSection({ ...old, deletedAt: null });
      break;
    }
    case "askToAdd":
    case "cancelAsk":
      // A request to add items (#224) and its cancel (#228) change no list
      // data.
      break;
  }
  return changed;
}
