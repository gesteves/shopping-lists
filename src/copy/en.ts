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

/**
 * Who a delete affects: "", " for you and Sam", or " for everyone" (more
 * than three other users). `others` are the names of the other users.
 */
const forWho = (others: string[]) =>
  others.length === 0
    ? ""
    : others.length > 3
      ? " for everyone"
      : ` for ${andList.format(["you", ...others])}`;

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
    emailNotAllowed: `This Google account doesn’t have access to ${APP_NAME}. Try a different account.`,
    failed: "Couldn’t sign you in. Try again.",
  },

  offline: {
    title: "Offline",
    heading: "You’re offline",
    body: "This page isn’t available offline yet. Your lists are, and any changes you make will sync when you’re back online.",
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
    menu: (name: string) => `Account menu for ${name}`,
    settings: "Settings",
    /**
     * The top of the menu of the user: one at random, a new one at each
     * open (as the account menu of the Web Awesome site). Each greeting is
     * in a different language: `lang` (and `dir` for a right-to-left
     * script) goes on its element, for screen readers and fonts.
     */
    greetings: (
      name: string,
    ): { lang: string; dir?: "rtl"; text: string }[] => [
      { lang: "es", text: `¡Hola, ${name}!` },
      { lang: "fr", text: `Bonjour, ${name} !` },
      { lang: "it", text: `Ciao, ${name}!` },
      { lang: "pt", text: `Olá, ${name}!` },
      { lang: "ca", text: `Bon dia, ${name}!` },
      { lang: "gl", text: `Ola, ${name}!` },
      { lang: "eu", text: `Kaixo, ${name}!` },
      { lang: "ro", text: `Bună, ${name}!` },
      { lang: "la", text: `Salve, ${name}!` },
      { lang: "de", text: `Hallo, ${name}!` },
      { lang: "nl", text: `Hoi, ${name}!` },
      { lang: "sv", text: `Hej, ${name}!` },
      { lang: "nb", text: `Hei, ${name}!` },
      { lang: "fi", text: `Moi, ${name}!` },
      { lang: "is", text: `Halló, ${name}!` },
      { lang: "ga", text: `Dia duit, ${name}!` },
      { lang: "cy", text: `Shwmae, ${name}!` },
      { lang: "pl", text: `Cześć, ${name}!` },
      { lang: "cs", text: `Ahoj, ${name}!` },
      { lang: "hu", text: `Szia, ${name}!` },
      { lang: "et", text: `Tere, ${name}!` },
      { lang: "lv", text: `Sveiki, ${name}!` },
      { lang: "lt", text: `Labas, ${name}!` },
      { lang: "ru", text: `Привет, ${name}!` },
      { lang: "uk", text: `Привіт, ${name}!` },
      { lang: "el", text: `Γεια σου, ${name}!` },
      { lang: "tr", text: `Merhaba, ${name}!` },
      { lang: "ka", text: `გამარჯობა, ${name}!` },
      { lang: "hy", text: `Բարև, ${name}!` },
      { lang: "mn", text: `Сайн уу, ${name}!` },
      { lang: "ar", dir: "rtl", text: `مرحبًا، ${name}!` },
      { lang: "he", dir: "rtl", text: `שלום, ${name}!` },
      { lang: "fa", dir: "rtl", text: `سلام، ${name}!` },
      { lang: "hi", text: `नमस्ते, ${name}!` },
      { lang: "bn", text: `নমস্কার, ${name}!` },
      { lang: "ta", text: `வணக்கம், ${name}!` },
      { lang: "th", text: `สวัสดี ${name}!` },
      { lang: "vi", text: `Xin chào, ${name}!` },
      { lang: "id", text: `Halo, ${name}!` },
      { lang: "fil", text: `Kumusta, ${name}!` },
      { lang: "zh", text: `${name}，你好！` },
      { lang: "ja", text: `${name}さん、こんにちは！` },
      { lang: "ko", text: `안녕하세요, ${name}님!` },
      { lang: "sw", text: `Habari, ${name}!` },
      { lang: "zu", text: `Sawubona, ${name}!` },
      { lang: "ha", text: `Sannu, ${name}!` },
      { lang: "am", text: `ሰላም፣ ${name}!` },
      { lang: "haw", text: `Aloha, ${name}!` },
      { lang: "mi", text: `Kia ora, ${name}!` },
      { lang: "sm", text: `Talofa, ${name}!` },
      { lang: "nv", text: `Yáʼátʼééh, ${name}!` },
      { lang: "eo", text: `Saluton, ${name}!` },
      { lang: "tok", text: `toki, jan ${name}!` },
      // Fictional languages: only the ones with a registered code.
      { lang: "tlh", text: `nuqneH, ${name}!` },
      { lang: "sjn", text: `Mae govannen, ${name}!` },
      { lang: "qya", text: `Aiya, ${name}!` },
    ],
    /** Screen readers only, before the email in the menu of the user. */
    signedInAs: "Signed in as",
    signOut: "Sign out",
    /** Sign-out with ops that did not sync (#115). */
    signOutPendingTitle: "Sign out with unsynced changes?",
    signOutPendingBody: (n: number) =>
      `${plural(n, { one: `${n} change`, other: `${n} changes` })} on this device ${plural(n, { one: "hasn’t", other: "haven’t" })} synced yet. If you sign out now, ${plural(n, { one: "it’ll", other: "they’ll" })} be lost.`,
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

  /** The page of a path that is not there, or not for this user (#201). */
  notFound: {
    message: "This page isn’t available.",
    home: "Go to your lists",
  },

  /** The error boundary of the app (#147). */
  pageError: {
    message:
      "Something went wrong on this page. Your lists and changes are safe on this device.",
    retry: "Try again",
  },

  lists: {
    heading: "Lists",
    /** The label of the sidebar on a large screen. */
    sidebar: "All lists",
    empty: "No lists yet. Create one for each store you go to.",
    pickOne: "Select a list, or create a new one.",
    /** A write on this device failed (#184). The form is clear already. */
    createFailed: (name: string) =>
      `Couldn’t create the ${q(name)} list. Try again.`,
    /** The unchecked items of a list. */
    remaining: (n: number) => items(n),
    nothingToGet: "Nothing to get",
    /** Screen reader text of the skeleton of a summary on the way (#143). */
    summaryPending: "Summary is updating",
    /** The unchecked items of a short list, for example "Milk and Eggs". */
    names: (names: string[]) => andList.format(names),
    more: (name: string) => `More options for ${name}`,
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
    deleteBody: (total: number, others: string[]) =>
      total > 0
        ? `This deletes the list and its ${items(total)}${forWho(others)}.`
        : `This deletes the list${forWho(others)}.`,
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
      return added > 0
        ? `${only} ${who} won’t see it anymore, including the ${items(added)} they added.`
        : `${only} ${who} won’t see it anymore.`;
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
    menu: "Ask to add items",
    title: (others: string[]) => `Ask ${whoAsked(others)} to add items`,
    lists: "Lists",
    placeholder: "Select lists",
    /** A list that this device asked about in the cooldown. */
    askedRecently: "Asked recently",
    send: "Send",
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
    items: "Items",
    /** The checked items, below the divider. Screen reader text. */
    checkedItems: "Checked items",
    /** The checked items that the server deletes soon (#112). */
    olderItems: "Older items",
    /**
     * The emoji that fall when a check makes the list complete (#241).
     * Screen readers do not read them. Repeat an emoji to show it more.
     */
    doneEmoji: [
      // Fruit.
      "🍇", // grapes
      "🍉", // watermelon
      "🍊", // tangerine
      "🍋", // lemon
      "🍍", // pineapple
      "🥭", // mango
      "🍎", // red apple
      "🍏", // green apple
      "🍐", // pear
      "🍒", // cherries
      "🍓", // strawberry
      "🫐", // blueberries
      "🍅", // tomato
      // Vegetables.
      "🥑", // avocado
      "🥔", // potato
      "🥕", // carrot
      "🌽", // ear of corn
      "🌶️", // hot pepper
      "🫑", // bell pepper
      "🥬", // leafy green
      "🥦", // broccoli
      "🧄", // garlic
      "🌰", // chestnut
      "🫛", // pea pod
      "🫜", // root vegetable
      // Prepared food.
      "🥐", // croissant
      "🥖", // baguette bread
      "🥨", // pretzel
      "🧀", // cheese wedge
      // Sweets.
      "🍩", // doughnut
      "🍪", // cookie
      "🧁", // cupcake
      "🥧", // pie
    ] as readonly string[],
    actions: "List actions",
    notificationsFailed:
      "Couldn’t update notifications for this list. Try again.",
    checkAll: "Check all",
    uncheckAll: "Uncheck all",
    deleteChecked: "Delete checked items",
    deleteList: "Delete list",
    checkedAll: (n: number) => `Checked ${items(n)}.`,
    unchecked: (n: number) => `Unchecked ${items(n)}.`,
    deletedChecked: (n: number) => `Deleted ${items(n)}.`,
    deleteCheckedTitle: (n: number, list: string) =>
      `Delete ${plural(n, { one: `${n} checked item`, other: `${n} checked items` })} from ${q(list)}?`,
    deleteCheckedConfirm: "Delete",
    /** `others`: the other users who see the list. None for a private list. */
    deleteCheckedBody: (n: number, others: string[]) =>
      others.length === 0
        ? `${plural(n, { one: "It’ll", other: "They’ll" })} be removed from the list.`
        : `${plural(n, { one: "It’ll", other: "They’ll" })} be removed${forWho(others)}.`,
  },

  item: {
    /** The "…" menu of an item row (#131). */
    more: (name: string) => `More options for ${name}`,
    edit: "Edit",
    move: "Move",
    copy: "Copy",
    /** The badge on the row. */
    outOfStock: "Out of stock",
    /** The menu items. */
    markOutOfStock: "Mark out of stock",
    markInStock: "Mark in stock",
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
      `${q(name)} was already on the ${q(list)} list, so it’s unchecked now.`,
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
    editing: (names: string[]) =>
      `${andList.format(names)} ${plural(names.length, { one: "is", other: "are" })} editing…`,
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
    urlPlaceholder: "Link to the product page",
    notes: "Notes",
    notesPlaceholder: "Brand, size, substitutes…",
    checkedTitle: (name: string) => `${q(name)} is already checked off`,
    checkedConfirm: "Uncheck",
    checkedBody: "Uncheck it to add it back to your list.",
    /** The user typed a new quantity, new notes, a new URL, or more. */
    checkedBodyChanges: (
      quantity: number | undefined,
      { notes, url }: { notes: boolean; url: boolean },
    ) => {
      const yours =
        notes && url
          ? "your notes and URL"
          : notes
            ? "your notes"
            : url
              ? "your URL"
              : "";
      if (quantity === undefined) {
        return yours === ""
          ? "Uncheck it to add it back to your list."
          : `Uncheck it to add it back to your list, with ${yours}.`;
      }
      return yours === ""
        ? `Uncheck it and change the quantity to ×${quantity}.`
        : `Uncheck it and change the quantity to ×${quantity}, with ${yours}.`;
    },
    /** A write on this device failed. The form is clear already. */
    failed: (name: string) => `Couldn’t add ${q(name)}. Try again.`,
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
    pasteFailed: "Some items couldn’t be added. Try pasting them again.",
    duplicateTitle: (name: string) => `${q(name)} is already on the list.`,
    duplicateConfirm: "Add more",
    duplicateBody: (add: number, total: number) =>
      `Add ${add} more, for a total of ×${total}?`,
  },

  itemSheet: {
    title: "Edit item",
    name: "Name",
    quantity: "Quantity",
    url: "URL",
    urlPlaceholder: "Link to the product page",
    notes: "Notes",
    /** The item went from the list (a delete or a move on another device). */
    gone: (name: string) =>
      `${q(name)} isn’t on this list anymore. Someone moved or deleted it.`,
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
    settingsHint: "Group grocery items on your lists by store section.",
    manage: "Edit sections",
    back: "Settings",
    intro:
      "Sections group grocery items on your lists by where they are in the store. When you add, edit, or delete a section, AI sorts the items again.",
    add: "Add section",
    addTitle: "Add section",
    editTitle: (label: string) => `Edit ${q(label)}`,
    name: "Name",
    namePlaceholder: "Bakery",
    nameTaken: (label: string) =>
      `There’s already a section named ${q(label)}.`,
    hints: "Example products",
    hintsHint: "These help AI sort items into this section.",
    hintsPlaceholder: "Add one or more products",
    /** The badge of a row: the items in the section now. */
    items: (n: number) => plural(n, { one: `${n} item`, other: `${n} items` }),
    empty: "No sections yet. Add one to group items on your lists.",
    delete: "Delete section",
    deleted: (label: string, n: number) =>
      n === 0
        ? `Deleted ${q(label)}.`
        : `Deleted ${q(label)}. AI will sort its ${plural(n, { one: "item", other: `${n} items` })} again.`,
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
    /** `agent`: the name of the host (#230), or null if it is not known. */
    noLists: (agent: string | null) =>
      agent === null
        ? "No lists yet. Ask your assistant to make one."
        : `No lists yet. Ask ${agent} to make one.`,
    empty: "Nothing on this list yet. Add the first item below.",
    allChecked: "Everything is checked off.",
    /** The unchecked items of a list, in the index (an old output). */
    remaining: (n: number) =>
      n === 0 ? "Nothing to get" : `${items(n)} to get`,
    /** A tap on a list in the index: a message in the chat (#204). */
    showList: (name: string) => `Show the ${q(name)} shopping list.`,
    /** In full screen: back from a list to the index. */
    backToLists: "All lists",
    messageFailed: (agent: string | null) =>
      agent === null
        ? "Couldn’t send the message. Try again."
        : `${agent} didn’t get the message. Try again.`,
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
    fewer: (name: string) => `Decrease quantity of ${name}`,
    more: (name: string) => `Increase quantity of ${name}`,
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
    decrement: "Decrease",
    increment: "Increase",
  },

  toasts: {
    rejected: (reason: string) =>
      `A change couldn’t be saved because ${reason}.`,
    /** A reason that this version of the app does not know. */
    rejectedGeneral: "A change couldn’t be saved.",
    /** A write on this device failed (#184), for example a full disk. */
    writeFailed: "Couldn’t save your change. Try again.",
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
      op_conflict: "someone else changed it at the same time",
      not_owner: "only the person who made the list can change that",
      privacy_mismatch: "items can’t move between private and shared lists",
      section_not_found: "the section doesn’t exist anymore",
      section_exists: "there’s already a section with that name",
      not_admin: "only an admin can change the store sections",
      invalid: "something about it wasn’t valid",
    },
    mergedUnchecked: (name: string) =>
      `${q(name)} was already on the list, so it’s unchecked now.`,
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
      "On iPhone and iPad, notifications only work when you open the app from your Home Screen. In Safari, tap Share, then Add to Home Screen. Then open the app from there and come back here.",
    pushUnsupported: "This browser can’t get notifications.",
    pushBlocked:
      "Notifications are blocked for this app. Allow them in your browser or system settings, then come back.",
    pushOn: "This device gets a notification when someone else changes a list.",
    pushOffer:
      "Get a notification on this device when someone else changes a list.",
    enablePush: "Enable notifications",
    enableFailed: "Couldn’t turn on notifications. Try again.",
    deviceFailed: "Couldn’t update this device. Try again.",
    removeFailed: "Couldn’t remove the device. Try again.",
    devices: "Your devices",
    noDevices: "None of your devices get notifications yet.",
    unnamedDevice: "Unnamed device",
    currentDevice: "This device",
    deviceSwitch: (device: string) => `Notifications on ${device}`,
    /** The server turned the device off after 7 days of failed pushes. */
    notDelivering:
      "Paused after 7 days of failed notifications. Turn it back on to try again.",
    on: "On",
    off: "Off",
    removeDevice: (device: string) => `Remove ${device}`,
    sendTest: "Send a test notification",
    testSent: (n: number) =>
      `Sent a test notification to ${plural(n, { one: `${n} device`, other: `${n} devices` })}.`,
    testUndelivered:
      "The test notification didn’t reach your devices. Try again later.",
    testNoDevices: "None of your devices have notifications turned on.",
    testFailed: "Couldn’t send the test notification. Try again.",
    lists: "List notifications",
    listsHint:
      "Turn off a list to mute its push notifications on all your devices.",
    listSwitch: (list: string) => `Notifications for ${list}`,
    /** The display name (#212). */
    profile: "Profile",
    displayName: "Display name",
    displayNameHint: "The name other people see, including in notifications.",
    displayNameSaved: "Name saved.",
    displayNameFailed: "Couldn’t save your name. Try again.",
    screen: "Screen",
    keepScreenOn: "Keep screen on",
    keepScreenOnHint:
      "Keeps the screen awake while the app is open, so your list stays visible in the store. Only on this device.",
    keepScreenOnUnsupported: "This browser can’t keep the screen on.",
    keepScreenOnFailed: "Couldn’t keep the screen on right now.",
    /** The emoji shower (#241): on or off for all the devices of the user. */
    animations: "Animations",
    emojiShower: "Emoji shower",
    emojiShowerHint:
      "Drops emoji over the screen when everything on a list is checked off.",
    /** The device asks for reduced motion: the shower never shows on it. */
    emojiShowerReducedMotion:
      "Your device is set to reduce motion, so emoji won’t fall here.",
    emojiShowerFailed: (on: boolean) =>
      on
        ? "Couldn’t turn on the emoji shower. Try again."
        : "Couldn’t turn off the emoji shower. Try again.",
    connectedApps: "Connected apps",
    noApps:
      "No apps are connected. Connect an AI assistant to add and check off items for you.",
    appUsage: (host: string, connected: string, lastUsed: string | null) =>
      lastUsed === null
        ? `${host} · Connected ${connected}`
        : `${host} · Connected ${connected} · Last used ${lastUsed}`,
    connectorUrl: "Connector URL",
    connectorUrlHint:
      "To connect an AI assistant, like Claude or ChatGPT, add a custom connector with this URL in its settings.",
    copyUrl: "Copy URL",
    copied: "Copied the URL.",
    copyFailed: "Couldn’t copy. Select the URL and copy it manually.",
    disconnect: "Disconnect",
    disconnectApp: (app: string) => `Disconnect ${app}`,
    disconnectTitle: (app: string) => `Disconnect ${app}?`,
    disconnectBody:
      "It won’t be able to see or change your lists until you reconnect it.",
    disconnected: (app: string) => `Disconnected ${app}.`,
    disconnectFailed: "Couldn’t disconnect the app. Try again.",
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
      "Its changes show under your name, labeled with the assistant (for example, “Sam using Claude”). You can disconnect it anytime in Settings.",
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
        `${e.who} updated ${q(e.item)} on the ${q(e.list)} list.`,
      deleteItem: (e: PushEvent) =>
        `${e.who} removed ${q(e.item)} from the ${q(e.list)} list.`,
      restoreItem: (e: PushEvent) =>
        `${e.who} put ${q(e.item)} back on the ${q(e.list)} list.`,
      check: (e: PushEvent) =>
        `${e.who} checked ${q(e.item)} off the ${q(e.list)} list.`,
      uncheck: (e: PushEvent) =>
        `${e.who} unchecked ${q(e.item)} on the ${q(e.list)} list.`,
      moveItem: (e: PushEvent) =>
        `${e.who} moved ${q(e.item)} from the ${q(e.fromList)} list to the ${q(e.list)} list.`,
      clearChecked: (e: PushEvent) =>
        `${e.who} deleted the checked items from the ${q(e.list)} list.`,
      uncheckAll: (e: PushEvent) =>
        `${e.who} unchecked everything on the ${q(e.list)} list.`,
      checkAll: (e: PushEvent) =>
        `${e.who} checked everything off the ${q(e.list)} list.`,
      markOutOfStock: (e: PushEvent) =>
        `${e.who} marked ${q(e.item)} as out of stock on the ${q(e.list)} list.`,
      markInStock: (e: PushEvent) =>
        `${e.who} marked ${q(e.item)} as in stock on the ${q(e.list)} list.`,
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
