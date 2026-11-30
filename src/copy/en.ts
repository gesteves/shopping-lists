// The English UI copy (#66). All the text that the app shows is here:
// components, toasts, push notifications, and metadata. List and item
// names are data, not copy. Text with values is a function. Use `plural`
// for counts, not `n === 1`.
//
// Keep this file free of imports from the app: the server, the client,
// the service worker, and the e2e tests all import it.
import { pluralFor } from "./plural";

const plural = pluralFor("en");

/** A name in curly quotes. */
const q = (name: string) => `“${name}”`;

const APP_NAME = "Shopping Lists";

/** A person who made a change through an MCP client (#222). */
const using = (name: string, agent: string) => `${name} using ${agent}`;

/**
 * "a" or "an" before a name, from its first sound: a vowel letter, or a
 * number said with a vowel. Names like "Uber" or "Hour" can be wrong.
 */
export function article(name: string): "a" | "an" {
  const s = name.trim().toLowerCase();
  // "8…" is "eight…"; "11" and "18" are "eleven" and "eighteen".
  if (/^8/.test(s) || /^1[18](\D|$)/.test(s)) return "an";
  return /^[aeiou]/.test(s) ? "an" : "a";
}

const andList = new Intl.ListFormat("en", { type: "conjunction" });

/** The other users of a request to add items (#224), or "everyone". */
const whoAsked = (others: string[], start = false) =>
  others.length === 0 || others.length > 3
    ? start
      ? "Everyone"
      : "everyone"
    : andList.format(others);

/** "“Costco” list", or "“Costco” and “Target” lists". */
const listNames = (lists: string[]) =>
  `${andList.format(lists.map(q))} ${plural(lists.length, { one: "list", other: "lists" })}`;

const items = (n: number) =>
  plural(n, { one: `${n} item`, other: `${n} items` });

/** The values of a push notification sentence. */
interface PushEvent {
  /** The person, or "You". */
  who: string;
  list: string;
  item: string;
  /** The old name of a renamed list. */
  oldList: string;
  /** The list that an item moved from. */
  fromList: string;
}

export const en = {
  app: {
    name: APP_NAME,
    /** The name under the icon on a Home Screen. */
    shortName: "Lists",
    description: "Shared shopping lists.",
    /** The description in the web app manifest. */
    manifestDescription: "Shared shopping lists that work offline.",
    /** The browser tab title of a page. */
    pageTitle: (page: string) => `${page} – ${APP_NAME}`,
  },

  common: {
    cancel: "Cancel",
    save: "Save",
    delete: "Delete",
    rename: "Rename",
    undo: "Undo",
    reload: "Reload",
    /** The URL field of an item (#140) has text that is not a web address. */
    urlInvalid: "Enter a web address, for example store.com/milk.",
  },

  people: {
    /** A person that this device does not know. */
    someone: "Someone",
    using,
  },

  /**
   * The names of the MCP client kinds (`AGENT` in src/shared/ops.ts, #222).
   * "ai" is a client that the server cannot identify, and a change from
   * before #222.
   */
  agents: {
    claude: "Claude",
    chatgpt: "ChatGPT",
    ai: "AI",
  },

  time: {
    justNow: "just now",
    /** The time of an inbox entry (#214). */
    todayAt: (time: string) => `Today at ${time}`,
    yesterdayAt: (time: string) => `Yesterday at ${time}`,
    dateAt: (date: string, time: string) => `${date} at ${time}`,
  },

  signIn: {
    title: "Sign in",
    intro: "Sign in to see the lists you share.",
    button: "Sign in with Google",
    opening: "Opening Google…",
    emailNotAllowed: `This Google account can’t use ${APP_NAME}. Sign in with the account you use for the lists.`,
    failed: "Sign-in didn’t finish. Try again.",
  },

  offline: {
    title: "Offline",
    heading: "You’re offline",
    body: "This page isn’t saved on this device yet. Your lists are, and changes you make sync when you’re back online.",
    goToLists: "Go to your lists",
  },

  /** The bell in the header and its panel (#214). */
  inbox: {
    title: "Notifications",
    /** The bell button. */
    open: (unread: number) =>
      unread === 0 ? "Notifications" : `Notifications, ${unread} unread`,
    empty: "No notifications yet",
    settings: "Notification settings",
    showOlder: "Show older",
    /** Screen readers only, on an entry that is new. */
    unread: "Unread",
    /** The icon on an entry for a muted list. */
    muted: "Muted list",
  },

  header: {
    /** The avatar button that opens the menu of the user. */
    menu: (name: string) => `Menu of ${name}`,
    settings: "Settings",
    /**
     * The top of the menu of the user: one at random, a new one at each
     * open (as the account menu of the Web Awesome site).
     */
    greetings: (name: string) => [
      `Hello there, ${name}!`,
      `Oh hi, ${name}!`,
      `Ahoy-hoy, ${name}!`,
      `Well met, ${name}!`,
      `Salutations, ${name}!`,
      `Beep boop, ${name}!`,
      `Fresh greetings, ${name}!`,
      `Lettuce begin, ${name}!`,
      `What’s cookin’, ${name}?`,
      `Mellow greetings, ${name}!`,
      `What’s your boggle, ${name}?`,
    ],
    /** Screen readers only, before the email in the menu of the user. */
    signedInAs: "Signed in as",
    signOut: "Sign out",
    /** Sign-out with ops that did not sync (#115). */
    signOutPendingTitle: "Sign out with changes that didn’t sync?",
    signOutPendingBody: (n: number) =>
      `${plural(n, { one: `${n} change`, other: `${n} changes` })} on this device didn’t sync. If you sign out now, ${plural(n, { one: "it’s", other: "they’re" })} lost.`,
    /** The server did not end the session: nothing was deleted (#181). */
    signOutFailed:
      "You’re still signed in. Connect to the internet and try again.",
  },

  sync: {
    signInAgain: "Sign in again to sync",
    signInAgainWithChanges: (n: number) =>
      `Sign in again to sync ${plural(n, { one: `${n} change`, other: `${n} changes` })}`,
    offline: "Offline",
    offlineWithChanges: (n: number) =>
      `Offline · ${plural(n, { one: `${n} change`, other: `${n} changes` })} to sync`,
    changesToSync: (n: number) =>
      `${plural(n, { one: `${n} change`, other: `${n} changes` })} to sync`,
    error: "Can’t sync · Trying again",
    errorWithChanges: (n: number) =>
      `Can’t sync ${plural(n, { one: `${n} change`, other: `${n} changes` })} · Trying again`,
  },

  newVersion: {
    message: "A new version of the app is ready.",
  },

  /** The error boundary of the app (#147). */
  /** The page of a path that is not there, or not for this user (#201). */
  notFound: {
    message: "This page isn’t available.",
    home: "Go to your lists",
  },

  pageError: {
    message:
      "This page stopped working. Your lists and changes are still on this device.",
    retry: "Try again",
  },

  lists: {
    heading: "Lists",
    /** The label of the sidebar on a large screen. */
    sidebar: "All lists",
    empty: "No lists yet. Make one for each store you go to.",
    pickOne: "Select a list, or make a new one.",
    /** A write on this device failed (#184). The form is clear already. */
    createFailed: (name: string) =>
      `The ${q(name)} list wasn’t saved on this device. Make it again.`,
    /** The unchecked items of a list. */
    remaining: (n: number) => items(n),
    nothingToGet: "Nothing to get",
    /** Screen reader text of the skeleton of a summary on the way (#143). */
    summaryPending: "Summary is updating",
    /** The unchecked items of a short list, for example "Milk and Eggs". */
    names: (names: string[]) => andList.format(names),
    more: (name: string) => `More for ${name}`,
    newName: "New list name",
    newPlaceholder: "New list",
    create: "Create",
    /** The create form: a private list (#154). */
    newPrivate: "Private list",
    /** The label of the lock icon of a private list (#154). */
    private: "Private",
    renameLabel: (name: string) => `New name for ${q(name)}`,
    deleteTitle: (name: string) => `Delete the ${q(name)} list?`,
    deleteConfirm: "Delete list",
    /**
     * `total` counts all the items of the list, checked or not. `others` are
     * the names of the other users. More than three become "everyone".
     */
    deleteBody: (total: number, others: string[]) => {
      const who =
        others.length === 0
          ? ""
          : others.length > 3
            ? " for everyone"
            : ` for ${andList.format(others)} too`;
      return total > 0
        ? `It has ${items(total)}. ${plural(total, { one: "It’ll", other: "They’ll" })} be deleted${who}.`
        : `It’ll be deleted${who}.`;
    },
    deleted: (name: string) => `Deleted the ${q(name)} list.`,
  },

  /** Private lists (#154). `others` are the names of the other users. */
  privacy: {
    makePrivate: "Make private",
    share: (others: string[]) =>
      others.length === 0 ? "Share" : `Share with ${andList.format(others)}`,
    makePrivateTitle: (name: string) => `Make the ${q(name)} list private?`,
    /** `added`: the items of the list that the other users added. */
    makePrivateBody: (others: string[], added: number) => {
      const only = "Only you will see it, and it won’t send notifications.";
      if (others.length === 0) return only;
      const who = andList.format(others);
      const theirs =
        added > 0
          ? ` That includes the ${items(added)} that ${who} added.`
          : "";
      return `${only} ${who} won’t see it anymore.${theirs}`;
    },
    makePrivateConfirm: "Make private",
    shareTitle: (name: string) => `Share the ${q(name)} list?`,
    shareBody: (others: string[]) =>
      others.length === 0
        ? "Everyone will see this list and all its items."
        : `${andList.format(others)} will see this list, all its items, and its history, and will get a notification.`,
    shareConfirm: "Share list",
    madePrivate: (name: string) => `The ${q(name)} list is private now.`,
    shared: (name: string) => `Shared the ${q(name)} list.`,
  },

  /**
   * A request to add items (#224): the menu item of a list and its dialog.
   * `others` are the names of the other users.
   */
  ask: {
    /** The menu item names nobody: there can be many people. */
    menu: "Ask to add items…",
    title: (others: string[]) => `Ask ${whoAsked(others)} to add items`,
    lists: "Lists",
    placeholder: "Select lists",
    /** A list that this device asked about in the cooldown. */
    askedRecently: "Asked recently",
    /** The confirm button, with the number of selected lists. */
    send: (n: number) =>
      n === 0
        ? "Ask"
        : `Ask about ${plural(n, { one: `${n} list`, other: `${n} lists` })}`,
    /** The toast after a send. `lists` are the names of the lists. */
    sent: (others: string[], lists: string[]) =>
      `Asked ${whoAsked(others)} to add items to ${
        lists.length === 1 ? `the ${q(lists[0])} list` : `${lists.length} lists`
      }.`,
  },

  list: {
    back: "Lists",
    notFound: "This list doesn’t exist or was deleted.",
    empty: "Nothing on this list yet. Add the first item below.",
    allChecked: "Everything is checked off.",
    items: "Items",
    /** The checked items, below the divider. Screen reader text. */
    checkedItems: "Checked items",
    /** The checked items that the server deletes soon (#112). */
    olderItems: "Older items",
    actions: "List actions",
    notificationsFailed:
      "Notifications for this list didn’t change. Try again.",
    checkAll: "Check all",
    uncheckAll: "Uncheck all",
    deleteChecked: "Delete checked items",
    deleteList: "Delete list",
    checkedAll: (n: number) => `Checked ${items(n)}.`,
    unchecked: (n: number) => `Unchecked ${items(n)}.`,
    deletedChecked: (n: number) => `Deleted ${items(n)}.`,
    deleteCheckedTitle: (n: number, list: string) =>
      `Delete ${items(n)} checked off ${q(list)}?`,
    deleteCheckedConfirm: "Delete",
    deleteCheckedBody: "They go from the list for both of you.",
  },

  item: {
    /** The "…" menu of an item row (#131). */
    more: (name: string) => `More for ${name}`,
    edit: "Edit",
    move: "Move",
    copy: "Copy",
    /** The menu item, and the badge on the row. */
    outOfStock: "Out of stock",
    inStock: "In stock",
    /** The menu item of an item with a URL (#140). It opens a new tab. */
    visitPage: "Visit page",
    /** Screen reader text before the host of the URL on the row. */
    linkPrefix: "link to ",
    deleted: (name: string) => `Deleted ${q(name)}.`,
    moved: (name: string, list: string) =>
      `Moved ${q(name)} to the ${q(list)} list.`,
    copied: (name: string, list: string) =>
      `Copied ${q(name)} to the ${q(list)} list.`,
    /** A copy to a list that has the name already. */
    copyOnList: (name: string, list: string) =>
      `${q(name)} is already on the ${q(list)} list.`,
    copyUnchecked: (name: string, list: string) =>
      `${q(name)} was already on the ${q(list)} list. It’s unchecked now.`,
    /** After "Out of stock": the toast offers Move and Copy. */
    markedOutOfStock: (name: string) =>
      `${q(name)} is out of stock. Get it at another store?`,
    moveTitle: (name: string) => `Move ${q(name)} to another list`,
    copyTitle: (name: string) => `Copy ${q(name)} to another list`,
    /** The select of target lists in the Move and Copy dialogs (#134). */
    targets: "List",
    pickList: "Select a list",
    /** Screen reader text before the quantity badge. */
    quantityPrefix: "quantity ",
    quantity: (n: number) => `×${n}`,
    editing: (names: string[]) => `${names.join(", ")} is editing…`,
    added: (who: string, when: string) => `Added by ${who} · ${when}`,
    updated: (who: string, when: string) => `Updated by ${who} · ${when}`,
    /** The automatic delete of an old checked item (#112). Local calendar days. */
    expiresIn: (days: number) =>
      days <= 0
        ? "Expires today"
        : days === 1
          ? "Expires tomorrow"
          : `Expires in ${plural(days, { one: `${days} day`, other: `${days} days` })}`,
  },

  addBar: {
    label: "Add an item",
    suggestions: "Suggestions",
    name: "Item name",
    placeholder: "Add item",
    details: "Quantity, section, URL, and notes",
    add: "Add",
    quantity: "Quantity",
    url: "URL",
    urlPlaceholder: "For example, a link to the product page",
    notes: "Notes",
    notesPlaceholder:
      "For example, brand, size, acceptable substitutions, etc.",
    checkedTitle: (name: string) => `Already on the list. Uncheck ${q(name)}?`,
    checkedConfirm: "Uncheck",
    checkedBody: "It’s checked off. Uncheck it to get it again.",
    /** The user typed a new quantity, new notes, a new URL, or more. */
    checkedBodyChanges: (
      quantity: number | undefined,
      { notes, url }: { notes: boolean; url: boolean },
    ) => {
      const yours =
        notes && url
          ? ", with your notes and URL"
          : notes
            ? ", with your notes"
            : url
              ? ", with your URL"
              : "";
      return quantity === undefined
        ? `It’s checked off. Uncheck it to get it again${yours}.`
        : `It’s checked off. Uncheck it to get ×${quantity}${yours}.`;
    },
    /** A write on this device failed. The form is clear already. */
    failed: (name: string) =>
      `${q(name)} wasn’t saved on this device. Add it again.`,
    /** A paste of many lines (#184): one item for each line. */
    pasted: (added: number, unchecked: number, onList: number) =>
      [
        added > 0 && `Added ${items(added)}.`,
        unchecked > 0 &&
          `Unchecked ${items(unchecked)} that ${plural(unchecked, {
            one: "was",
            other: "were",
          })} already on the list.`,
        onList > 0 &&
          `${items(onList)} ${plural(onList, {
            one: "was",
            other: "were",
          })} already on the list.`,
      ]
        .filter(Boolean)
        .join(" "),
    /** A write of a paste failed. Some items can be on the list. */
    pasteFailed: "Some items weren’t saved on this device. Paste them again.",
    duplicateTitle: (name: string) => `${q(name)} is already on the list.`,
    duplicateConfirm: "Add more",
    duplicateBody: (add: number, total: number) =>
      `Add ${add} more? Then it’s ×${total}.`,
  },

  itemSheet: {
    title: "Edit item",
    name: "Name",
    quantity: "Quantity",
    url: "URL",
    urlPlaceholder: "For example, a link to the product page",
    notes: "Notes",
    /** The item went from the list (a delete or a move on another device). */
    gone: (name: string) => `${q(name)} isn’t on this list anymore.`,
  },

  /**
   * Store sections. The sections themselves are data: the people edit them
   * on /settings/sections.
   */
  sections: {
    /** The label of the dropdown in the add bar and the item sheet. */
    label: "Section",
    auto: "Auto",
    none: "No section",
    /** The last group of the grouped view. */
    other: "Other",
    /** The switch on the list page, for this list on this device. */
    group: "Group by section",
    /** The last option of the dropdown: it opens the section editor. */
    edit: "Edit sections…",

    // Settings, and the section editor (/settings/sections).
    title: "Store sections",
    count: (n: number) =>
      plural(n, { one: `${n} section`, other: `${n} sections` }),
    settingsHint: "Used to group grocery items together in a list.",
    manage: "Edit sections",
    back: "Settings",
    intro:
      "Sections are used to group grocery items together in a list. Adding, editing, or deleting a section will categorize the items again.",
    add: "Add section",
    addTitle: "Add section",
    editTitle: (label: string) => `Edit ${q(label)}`,
    name: "Name",
    namePlaceholder: "Bakery",
    nameTaken: (label: string) =>
      `There’s already a section named ${q(label)}.`,
    hints: "Example products",
    hintsHint:
      "This helps the AI identify which products belong in this section.",
    hintsPlaceholder: "Add one or more products",
    /** The badge of a row: the items in the section now. */
    items: (n: number) => plural(n, { one: `${n} item`, other: `${n} items` }),
    empty: "There are no sections. Items aren’t grouped until you add one.",
    delete: "Delete section",
    deleted: (label: string, n: number) =>
      n === 0
        ? `Deleted ${q(label)}.`
        : `Deleted ${q(label)}. Claude will sort its ${plural(n, { one: "item", other: `${n} items` })} again.`,
  },

  presence: {
    viewing: (name: string) => `${name} has this list open`,
  },

  /**
   * The list view in Claude (MCP Apps, #204). The host shows it in a frame
   * when Claude calls get_list or list_lists.
   */
  mcpApp: {
    title: "Shopping lists",
    /** Screen reader text of the skeleton before the data comes. */
    loading: "Loading the list",
    heading: "Lists",
    private: "Private",
    noLists: "No lists yet. Ask Claude to make one.",
    empty: "Nothing on this list yet. Add the first item below.",
    allChecked: "Everything is checked off.",
    /** The unchecked items of a list, in the index (an old output). */
    remaining: (n: number) =>
      n === 0 ? "Nothing to get" : `${items(n)} to get`,
    /** A tap on a list in the index: a message in the chat (#204). */
    showList: (name: string) => `Show the ${q(name)} shopping list.`,
    messageFailed: "Claude didn’t get the message. Try again.",
    /** The undo card after a delete through Claude (#207). */
    receipt: {
      deletedItems: (n: number, list: string) =>
        n === 0
          ? `No checked items to delete on the ${q(list)} list.`
          : `Deleted ${items(n)} from the ${q(list)} list.`,
      deletedList: (list: string, n: number) =>
        n === 0
          ? `Deleted the ${q(list)} list.`
          : `Deleted the ${q(list)} list and its ${items(n)}.`,
      /** The names of the deleted items: at most 5, then a count. */
      names: (names: string[], total: number) =>
        total <= names.length
          ? andList.format(names)
          : `${names.join(", ")}, and ${total - names.length} more`,
      undo: "Undo",
      restored: "Restored.",
      alreadyBack: "It’s already back.",
    },
    /** An older view of a list, when a newer view shows it (#206). */
    superseded: "There’s a newer view of this list below.",
    /** The button under the first items of a long list (#204). */
    showAll: (n: number) => `Show all ${items(n)}`,
    addLabel: "New item",
    addPlaceholder: "Add an item",
    add: "Add",
    check: (name: string) => `Check off ${name}`,
    uncheck: (name: string) => `Uncheck ${name}`,
    /** The fold of the checked items. */
    checked: (n: number) => `Checked (${n})`,
    quantity: (name: string) => `Quantity of ${name}`,
    fewer: (name: string) => `Fewer ${name}`,
    more: (name: string) => `More ${name}`,
    edit: (name: string) => `Edit ${name}`,
    /** Screen reader text before the host of the link of an item. */
    linkFor: (name: string) => `Page for ${name}: `,
    name: "Name",
    notes: "Notes",
    outOfStock: "Out of stock",
    save: "Save",
    cancel: "Cancel",
    /** A call failed with no message from the server. */
    failed: "The change wasn’t saved. Try again.",
    loadFailed: "The list didn’t load. Try again.",
    dismiss: "Dismiss",
    /**
     * What the user did in the view, for Claude (model context). The host
     * gives Claude the last text only, thus the view sends all the lines.
     */
    context: {
      intro: "The user made these changes in the shopping list view:",
      checked: (item: string, list: string) =>
        `- Checked off ${q(item)} on the ${q(list)} list.`,
      unchecked: (item: string, list: string) =>
        `- Unchecked ${q(item)} on the ${q(list)} list.`,
      added: (item: string, list: string) =>
        `- Added ${q(item)} to the ${q(list)} list.`,
      quantity: (item: string, list: string, n: number) =>
        `- Set the quantity of ${q(item)} on the ${q(list)} list to ${n}.`,
      edited: (item: string, list: string) =>
        `- Edited ${q(item)} on the ${q(list)} list.`,
      restoredItems: (names: string[], list: string) =>
        `- Undid the delete of ${andList.format(names.map(q))} on the ${q(list)} list.`,
      restoredList: (list: string) =>
        `- Undid the delete of the ${q(list)} list.`,
      outro: "Call get_list for the current items.",
    },
  },

  stepper: {
    /** The − and + buttons of a number input. */
    decrement: "Fewer",
    increment: "More",
  },

  toasts: {
    rejected: (reason: string) => `A change didn’t save: ${reason}.`,
    /** A reason that this version of the app does not know. */
    rejectedGeneral: "A change didn’t save.",
    /** A write on this device failed (#184), for example a full disk. */
    writeFailed: "The change wasn’t saved on this device. Try again.",
    /** An add or a move to a list that someone deleted while you were offline. */
    listDeletedAdd: (list: string, item: string) =>
      `The ${q(list)} list was deleted, so ${q(item)} wasn’t added.`,
    listDeletedMove: (list: string, item: string) =>
      `The ${q(list)} list was deleted, so ${q(item)} wasn’t moved.`,
    /** Many adds or moves to one deleted list: one toast. */
    listDeletedMany: (
      list: string,
      n: number,
      kind: "add" | "move" | "mixed",
    ) =>
      `The ${q(list)} list was deleted, so ${items(n)} ${plural(n, {
        one: "wasn’t",
        other: "weren’t",
      })} ${
        kind === "add" ? "added" : kind === "move" ? "moved" : "added or moved"
      }.`,
    recreate: "Re-create list",
    /** Why the server refused a change. */
    reasons: {
      list_deleted: "the list was deleted",
      list_not_found: "the list doesn’t exist anymore",
      list_exists: "that list already exists",
      item_not_found: "the item doesn’t exist anymore",
      item_exists: "that item already exists",
      clock_ahead: "this device’s clock is wrong",
      op_conflict: "it conflicts with a change from another person",
      not_owner: "only the person who made the list can change that",
      privacy_mismatch: "items can’t move between private and shared lists",
      section_not_found: "the section doesn’t exist anymore",
      section_exists: "there’s already a section with that name",
      not_admin: "only an admin can change the store sections",
      invalid: "the change wasn’t valid",
    },
    mergedUnchecked: (name: string) =>
      `${q(name)} was already on the list. It’s unchecked now.`,
    merged: (name: string) => `${q(name)} was already on the list.`,
  },

  settings: {
    title: "Settings",
    /** The tabs of Settings (#210). */
    tabs: {
      general: "General",
      notifications: "Notifications",
      apps: "Apps",
      admin: "Admin",
    },
    thisDevice: "This device",
    pushNotConfigured: "Notifications aren’t set up on the server yet.",
    pushNeedsInstall:
      "On iPhone and iPad, notifications work only in the app on your Home Screen. In Safari, tap Share, then Add to Home Screen. Open the app from there and come back to this page.",
    pushUnsupported: "This browser can’t get notifications.",
    pushBlocked:
      "Notifications are blocked for this app. Allow them in your browser or system settings, then come back.",
    pushOn:
      "This device gets a notification when the other person changes a list.",
    pushOffer: "Get a notification when the other person changes a list.",
    enablePush: "Enable notifications",
    enableFailed: "Notifications couldn’t be turned on. Try again.",
    deviceFailed: "The device didn’t change. Try again.",
    removeFailed: "The device wasn’t removed. Try again.",
    devices: "Your devices",
    noDevices: "No device gets notifications yet.",
    unnamedDevice: "Unnamed device",
    currentDevice: "This device",
    deviceSwitch: (device: string) => `Notifications on ${device}`,
    /** The server turned the device off after 7 days of failed pushes. */
    notDelivering:
      "Not delivering. Notifications failed for 7 days. Turn it on to try again.",
    on: "On",
    off: "Off",
    removeDevice: (device: string) => `Remove ${device}`,
    sendTest: "Send a test notification",
    testSent: (n: number) =>
      `Sent a test notification to ${plural(n, { one: `${n} device`, other: `${n} devices` })}.`,
    testUndelivered:
      "The test notification didn’t reach your devices. Try again later.",
    testNoDevices: "No device has notifications on.",
    testFailed: "The test notification didn’t send.",
    lists: "List notifications",
    listsHint:
      "Turn off a list to mute its push notifications on all your devices.",
    listSwitch: (list: string) => `Notifications about ${list}`,
    /** The display name (#212). */
    profile: "Profile",
    displayName: "Display name",
    displayNameHint:
      "This is the name the other people in this app will see, including in notifications.",
    displayNameSaved: "Your name is saved.",
    displayNameFailed: "Your name didn’t change. Try again.",
    screen: "Screen",
    keepScreenOn: "Keep screen on",
    keepScreenOnHint:
      "While the app is open, so you can see your list in the store. Only on this device.",
    keepScreenOnUnsupported: "This browser can’t keep the screen on.",
    keepScreenOnFailed: "The screen can’t stay on right now.",
    connectedApps: "Connected apps",
    noApps:
      "No apps are connected. Connect Claude to add and check off items for you.",
    appUsage: (host: string, connected: string, lastUsed: string | null) =>
      lastUsed === null
        ? `${host} · Connected ${connected}`
        : `${host} · Connected ${connected} · Last used ${lastUsed}`,
    connectorUrl: "Connector URL",
    connectorUrlHint:
      "To connect Claude, add a custom connector in Claude’s settings with this URL.",
    copyUrl: "Copy URL",
    copied: "Copied the URL.",
    copyFailed: "Can’t copy the URL. Select it and copy it.",
    disconnect: "Disconnect",
    disconnectApp: (app: string) => `Disconnect ${app}`,
    disconnectTitle: (app: string) => `Disconnect ${app}?`,
    disconnectBody:
      "It can’t see or change your lists until you connect it again.",
    disconnected: (app: string) => `Disconnected ${app}.`,
    disconnectFailed: "The app didn’t disconnect. Try again.",
  },

  devices: {
    /** A device that the user agent does not name. */
    unknown: "Device",
    /** Device and browser names, from the user agent. */
    iphone: "iPhone",
    ipad: "iPad",
    android: "Android",
    mac: "Mac",
    windows: "Windows",
    linux: "Linux",
    edge: "Edge",
    firefox: "Firefox",
    chrome: "Chrome",
    safari: "Safari",
    label: (device: string, browser: string) => `${device} · ${browser}`,
  },

  consent: {
    title: "Connect an app",
    /** The name of a client that gives no name. */
    unnamedApp: "An app",
    heading: (app: string) => `Connect ${q(app)} to your lists?`,
    appFrom: "App from",
    /** For an app that registered itself (DCR), with no address to check. */
    unverified: "Not verified",
    sendsYouTo: "Sends you to",
    account: "Account",
    loopback:
      "This app runs on a computer, not on a website. Connect it only if you started it yourself.",
    canDo: "It will be able to:",
    /** What each scope lets an app do. The keys are the keys of SCOPES. */
    scopes: {
      read: "See your lists and items",
      write: "Add, change, check off, and delete lists and items",
      offline: "Stay connected when you aren’t using it",
    },
    attribution:
      "Its changes show as yours, with the name of the AI assistant. You can disconnect it at any time in Settings.",
    connect: "Connect",
    dontConnect: "Don’t connect",
    failed:
      "That didn’t work. Go back to the app that sent you here and connect again.",
    problem: "Can’t connect the app",
    expired:
      "This request expired. Go back to the app that sent you here and connect again.",
    unknownApp:
      "This app isn’t available. Go back to the app that sent you here and connect again.",
  },

  push: {
    /** The title of a push about more than one list. */
    title: APP_NAME,
    testBody: "Notifications work on this device.",
    /** The sentence for one event (#16). See "Notification templates" in docs/PLAN.md. */
    events: {
      createList: (e: PushEvent) =>
        `${e.who} created ${article(e.list)} ${q(e.list)} list.`,
      deleteList: (e: PushEvent) => `${e.who} deleted the ${q(e.list)} list.`,
      renameList: (e: PushEvent) =>
        `${e.who} renamed the ${q(e.oldList)} list to ${q(e.list)}.`,
      restoreList: (e: PushEvent) => `${e.who} restored the ${q(e.list)} list.`,
      addItem: (e: PushEvent) =>
        `${e.who} added ${q(e.item)} to the ${q(e.list)} list.`,
      updateItem: (e: PushEvent) =>
        `${e.who} updated ${q(e.item)} in the ${q(e.list)} list.`,
      deleteItem: (e: PushEvent) =>
        `${e.who} removed ${q(e.item)} from the ${q(e.list)} list.`,
      restoreItem: (e: PushEvent) =>
        `${e.who} put ${q(e.item)} back on the ${q(e.list)} list.`,
      check: (e: PushEvent) =>
        `${e.who} checked ${q(e.item)} off the ${q(e.list)} list.`,
      uncheck: (e: PushEvent) =>
        `${e.who} unchecked ${q(e.item)} in the ${q(e.list)} list.`,
      moveItem: (e: PushEvent) =>
        `${e.who} moved ${q(e.item)} from the ${q(e.fromList)} list to the ${q(e.list)} list.`,
      clearChecked: (e: PushEvent) =>
        `${e.who} deleted the checked items from the ${q(e.list)} list.`,
      uncheckAll: (e: PushEvent) =>
        `${e.who} unchecked everything in the ${q(e.list)} list.`,
      checkAll: (e: PushEvent) =>
        `${e.who} checked everything off the ${q(e.list)} list.`,
      markOutOfStock: (e: PushEvent) =>
        `${e.who} marked ${q(e.item)} as out of stock in the ${q(e.list)} list.`,
      markInStock: (e: PushEvent) =>
        `${e.who} marked ${q(e.item)} as in stock in the ${q(e.list)} list.`,
      // Only a share sends a push: a private list sends none (#154).
      setListPrivate: (e: PushEvent) =>
        `${e.who} shared the ${q(e.list)} list.`,
      askToAdd: (e: PushEvent) =>
        `${e.who} would like you to add items to the ${q(e.list)} list.`,
    },
    /**
     * A request to add items (#224), for one or more lists. The other
     * person: "Sam would like you to add items to the “Costco” and “Target”
     * lists." The actor of a request through MCP, before the suffix
     * "for you": "Claude asked Alex to add items to the “Costco” list".
     */
    ask: {
      toReader: (who: string, lists: string[]) =>
        `${who} would like you to add items to the ${listNames(lists)}.`,
      toActor: (agent: string, others: string[], lists: string[]) =>
        `${agent} asked ${andList.format(others)} to add items to the ${listNames(lists)}.`,
    },
    /**
     * More than one event, when Claude gives no summary: "Sam made 3
     * changes to the “Costco” list.", or "… to 2 lists.". `list` is the name
     * when there is one list.
     */
    burst: (who: string, changes: number, lists: number, list: string) =>
      `${who} made ${plural(changes, { one: `${changes} change`, other: `${changes} changes` })} to ${
        lists === 1
          ? `the ${q(list)} list`
          : plural(lists, { one: `${lists} list`, other: `${lists} lists` })
      }.`,
    /**
     * The end of the sentence for a change through MCP (#222). The other
     * person: "Sam added eggs to the “Costco” list using Claude." The actor:
     * "Claude added eggs to the “Costco” list for you."
     */
    suffix: {
      using: (agent: string) => `using ${agent}`,
      forYou: "for you",
    },
  },
};
