// Drizzle schema. After a change, run `npm run db:generate`.
import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import type {
  ItemClocks,
  ListClocks,
  ListOpType,
  SectionClocks,
} from "../shared/ops";
import { AGENT, VIA } from "../shared/ops";

const now = sql`(unixepoch() * 1000)`;

// Better Auth tables. The property names must match the Better Auth field
// names. The column names can be different.

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  /** The Google given name. The app shows the display name (`profiles`). */
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" })
    .notNull()
    .default(false),
  /** The Google avatar URL. */
  image: text("avatar_url"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(now),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(now),
});

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(now),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(now),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [index("sessions_user_id_idx").on(t.userId)],
);

export const accounts = sqliteTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: integer("access_token_expires_at", {
      mode: "timestamp_ms",
    }),
    refreshTokenExpiresAt: integer("refresh_token_expires_at", {
      mode: "timestamp_ms",
    }),
    scope: text("scope"),
    password: text("password"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(now),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(now),
  },
  (t) => [index("accounts_user_id_idx").on(t.userId)],
);

export const verifications = sqliteTable(
  "verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(now),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(now),
  },
  (t) => [index("verifications_identifier_idx").on(t.identifier)],
);

// The OAuth server for MCP clients (#18): the Better Auth JWT plugin and
// the OAuth provider of @better-auth/mcp. See "Authorization" in
// docs/PLAN.md. The adapter writes `string[]` and `json` fields as JSON
// text itself, thus these columns are plain text (no drizzle JSON mode).

const json = (name: string) => text(name);
const date = (name: string) => integer(name, { mode: "timestamp_ms" });

/** The signing keys of the access tokens. */
export const jwks = sqliteTable("jwks", {
  id: text("id").primaryKey(),
  publicKey: text("public_key").notNull(),
  privateKey: text("private_key").notNull(),
  createdAt: date("created_at").notNull(),
  expiresAt: date("expires_at"),
  alg: text("alg"),
  crv: text("crv"),
});

export const oauthClients = sqliteTable(
  "oauth_clients",
  {
    id: text("id").primaryKey(),
    /** A random ID (DCR), or the HTTPS URL of a metadata document (CIMD). */
    clientId: text("client_id").notNull().unique(),
    clientSecret: text("client_secret"),
    /** "cimd" for a client from a metadata document. */
    clientDiscoveryId: text("client_discovery_id"),
    disabled: integer("disabled", { mode: "boolean" }).default(false),
    skipConsent: integer("skip_consent", { mode: "boolean" }),
    enableEndSession: integer("enable_end_session", { mode: "boolean" }),
    subjectType: text("subject_type"),
    scopes: json("scopes"),
    clientCredentialsScopes: json("client_credentials_scopes").default("[]"),
    userId: text("user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    createdAt: date("created_at"),
    updatedAt: date("updated_at"),
    name: text("name"),
    uri: text("uri"),
    icon: text("icon"),
    contacts: json("contacts"),
    tos: text("tos"),
    policy: text("policy"),
    softwareId: text("software_id"),
    softwareVersion: text("software_version"),
    softwareStatement: text("software_statement"),
    redirectUris: json("redirect_uris").notNull(),
    postLogoutRedirectUris: json("post_logout_redirect_uris"),
    backchannelLogoutUri: text("backchannel_logout_uri"),
    backchannelLogoutSessionRequired: integer(
      "backchannel_logout_session_required",
      { mode: "boolean" },
    ),
    tokenEndpointAuthMethod: text("token_endpoint_auth_method"),
    applicationType: text("application_type"),
    jwks: text("jwks"),
    jwksUri: text("jwks_uri"),
    grantTypes: json("grant_types"),
    responseTypes: json("response_types"),
    requirePKCE: integer("require_pkce", { mode: "boolean" }),
    dpopBoundAccessTokens: integer("dpop_bound_access_tokens", {
      mode: "boolean",
    }).default(false),
    referenceId: text("reference_id"),
    metadata: json("metadata"),
  },
  (t) => [index("oauth_clients_user_id_idx").on(t.userId)],
);

/** A protected resource: the /mcp endpoint. */
export const oauthResources = sqliteTable("oauth_resources", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull().unique(),
  name: text("name").notNull(),
  accessTokenTtl: integer("access_token_ttl"),
  refreshTokenTtl: integer("refresh_token_ttl"),
  signingAlgorithm: text("signing_algorithm"),
  signingKeyId: text("signing_key_id"),
  allowedScopes: json("allowed_scopes"),
  customClaims: json("custom_claims"),
  dpopBoundAccessTokensRequired: integer("dpop_bound_access_tokens_required", {
    mode: "boolean",
  }).default(false),
  disabled: integer("disabled", { mode: "boolean" }).default(false),
  createdAt: date("created_at"),
  updatedAt: date("updated_at"),
  policyVersion: integer("policy_version").default(1),
  metadata: json("metadata"),
});

/** The resources that each client can get tokens for. */
export const oauthClientResources = sqliteTable(
  "oauth_client_resources",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: "cascade" }),
    resourceId: text("resource_id")
      .notNull()
      .references(() => oauthResources.identifier, { onDelete: "cascade" }),
    metadata: json("metadata"),
    createdAt: date("created_at"),
  },
  (t) => [
    index("oauth_client_resources_client_id_idx").on(t.clientId),
    index("oauth_client_resources_resource_id_idx").on(t.resourceId),
    uniqueIndex("oauth_client_resources_pair_idx").on(t.clientId, t.resourceId),
  ],
);

/** Refresh tokens (hashed). Each refresh rotates the token. */
export const oauthRefreshTokens = sqliteTable(
  "oauth_refresh_tokens",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: "cascade" }),
    sessionId: text("session_id").references(() => sessions.id, {
      onDelete: "set null",
    }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    referenceId: text("reference_id"),
    authorizationCodeId: text("authorization_code_id"),
    resources: json("resources"),
    requestedUserInfoClaims: json("requested_user_info_claims"),
    expiresAt: date("expires_at").notNull(),
    createdAt: date("created_at").notNull(),
    revoked: date("revoked"),
    rotatedAt: date("rotated_at"),
    rotationReplayResponse: text("rotation_replay_response"),
    rotationReplayExpiresAt: date("rotation_replay_expires_at"),
    authTime: date("auth_time"),
    confirmation: json("confirmation"),
    scopes: json("scopes").notNull(),
  },
  (t) => [
    index("oauth_refresh_tokens_client_id_idx").on(t.clientId),
    index("oauth_refresh_tokens_session_id_idx").on(t.sessionId),
    index("oauth_refresh_tokens_user_id_idx").on(t.userId),
    index("oauth_refresh_tokens_code_id_idx").on(t.authorizationCodeId),
  ],
);

/** Opaque access tokens (hashed). MCP tokens are JWTs and are not stored. */
export const oauthAccessTokens = sqliteTable(
  "oauth_access_tokens",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: "cascade" }),
    sessionId: text("session_id").references(() => sessions.id, {
      onDelete: "set null",
    }),
    userId: text("user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    referenceId: text("reference_id"),
    authorizationCodeId: text("authorization_code_id"),
    resources: json("resources"),
    requestedUserInfoClaims: json("requested_user_info_claims"),
    refreshId: text("refresh_id").references(() => oauthRefreshTokens.id, {
      onDelete: "cascade",
    }),
    expiresAt: date("expires_at").notNull(),
    createdAt: date("created_at").notNull(),
    revoked: date("revoked"),
    confirmation: json("confirmation"),
    scopes: json("scopes").notNull(),
  },
  (t) => [
    index("oauth_access_tokens_client_id_idx").on(t.clientId),
    index("oauth_access_tokens_session_id_idx").on(t.sessionId),
    index("oauth_access_tokens_user_id_idx").on(t.userId),
    index("oauth_access_tokens_code_id_idx").on(t.authorizationCodeId),
    index("oauth_access_tokens_refresh_id_idx").on(t.refreshId),
  ],
);

/**
 * The grants that a user gave to a client. The MCP endpoint accepts a
 * token only while its grant exists (src/server/mcp/auth.ts).
 */
export const oauthConsents = sqliteTable(
  "oauth_consents",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: "cascade" }),
    userId: text("user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    referenceId: text("reference_id"),
    resources: json("resources"),
    requestedUserInfoClaims: json("requested_user_info_claims"),
    scopes: json("scopes").notNull(),
    createdAt: date("created_at").notNull(),
    updatedAt: date("updated_at").notNull(),
  },
  (t) => [
    index("oauth_consents_client_id_idx").on(t.clientId),
    index("oauth_consents_user_id_idx").on(t.userId),
  ],
);

/** Single-use `private_key_jwt` assertion IDs. */
export const oauthClientAssertions = sqliteTable("oauth_client_assertions", {
  id: text("id").primaryKey(),
  expiresAt: date("expires_at").notNull(),
});

// App tables. See "Data model" and "Sync design" in docs/PLAN.md.
//
// Rules for lists and items:
//   - The client makes the ID (a UUID), thus an offline device can make rows.
//   - A delete sets `deleted_at` (a tombstone). Sync sends tombstones too.
//   - `clocks` has one serialized HLC for each field (ListClocks, ItemClocks).
//     The merge in applyOps (#5) writes a field only if the op is newer.
//   - `seq` is the value of `server_seq` at the last write. A pull sends the
//     rows with `seq` larger than the cursor of the client.

const userRef = () => users.id;

export const lists = sqliteTable(
  "lists",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    createdBy: text("created_by").notNull().references(userRef),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedBy: text("updated_by").notNull().references(userRef),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    updatedVia: text("updated_via", { enum: VIA }).notNull().default("app"),
    /** The MCP client kind of the change (#222). Null for "app". */
    updatedAgent: text("updated_agent", { enum: AGENT }),
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
    /** The server time of the delete. The purge uses it (#101). */
    tombstonedAt: integer("tombstoned_at", { mode: "timestamp_ms" }),
    /**
     * Only the creator (`created_by`) sees a private list and its items, and
     * it sends no push (#154). Only the creator can change it.
     */
    private: integer("private", { mode: "boolean" }).notNull().default(false),
    clocks: text("clocks", { mode: "json" })
      .$type<ListClocks>()
      .notNull()
      .default({}),
    /**
     * A one-line summary of the unchecked items, from Claude. Only the
     * summary worker (src/server/summary/) writes it. Null if there is none.
     */
    summary: text("summary"),
    /** summaryKey() of the items that `summary` tells about. */
    summaryKey: text("summary_key"),
    seq: integer("seq").notNull(),
  },
  (t) => [index("lists_seq_idx").on(t.seq)],
);

export const items = sqliteTable(
  "items",
  {
    id: text("id").primaryKey(),
    listId: text("list_id")
      .notNull()
      .references(() => lists.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** nameKey(name), from src/shared/names.ts. */
    nameKey: text("name_key").notNull(),
    quantity: integer("quantity").notNull().default(1),
    /** An empty string means no notes. */
    notes: text("notes").notNull().default(""),
    /** An http or https URL (#140). An empty string means no link. */
    url: text("url").notNull().default(""),
    checked: integer("checked", { mode: "boolean" }).notNull().default(false),
    checkedAt: integer("checked_at", { mode: "timestamp_ms" }),
    /**
     * The op time of the last uncheck (#150): an uncheck, or an edit, move,
     * add, or out-of-stock mark that unchecked the item. Null if the item is
     * checked, or no one unchecked it. Only the MCP tools read it: the
     * clients do not get it.
     */
    uncheckedAt: integer("unchecked_at", { mode: "timestamp_ms" }),
    /**
     * The op time when someone marked the item out of stock (#131). Null if
     * it is in stock.
     */
    outOfStockAt: integer("out_of_stock_at", { mode: "timestamp_ms" }),
    /**
     * The store section: the key of a section (the `sections` table),
     * "none" (not sold in a grocery store), or null (not sorted yet). The
     * key of a deleted or missing section counts as null.
     */
    section: text("section"),
    /**
     * True if the classifier (src/server/sections/) sets the section. False
     * if a person selected it: the classifier never changes it.
     */
    sectionAuto: integer("section_auto", { mode: "boolean" })
      .notNull()
      .default(true),
    createdBy: text("created_by").notNull().references(userRef),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedBy: text("updated_by").notNull().references(userRef),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    updatedVia: text("updated_via", { enum: VIA }).notNull().default("app"),
    /** The MCP client kind of the change (#222). Null for "app". */
    updatedAgent: text("updated_agent", { enum: AGENT }),
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
    /** The server time of the delete. The purge uses it (#101). */
    tombstonedAt: integer("tombstoned_at", { mode: "timestamp_ms" }),
    clocks: text("clocks", { mode: "json" })
      .$type<ItemClocks>()
      .notNull()
      .default({}),
    seq: integer("seq").notNull(),
  },
  (t) => [
    index("items_seq_idx").on(t.seq),
    // Also covers the queries on list_id only.
    index("items_list_id_name_key_idx").on(t.listId, t.nameKey),
    // Autocomplete (#14) reads the names of all lists.
    index("items_name_key_idx").on(t.nameKey),
  ],
);

/**
 * The store sections, for all lists and both people. The people edit them
 * through applyOps (addSection, updateSection, deleteSection,
 * restoreSection). A deleted section stays as a tombstone: an add of its
 * key brings it back. The pull sends all rows when they change (the
 * `sections` tag), thus the rows have no seq. Migration 0014 adds the first
 * sections.
 */
export const storeSections = sqliteTable("sections", {
  key: text("key").primaryKey(),
  label: text("label").notNull(),
  /** What the section has. Only the classifier reads them. */
  hints: text("hints", { mode: "json" })
    .$type<string[]>()
    .notNull()
    .default([]),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(now),
  /** Null for a section of the first migration. */
  updatedBy: text("updated_by").references(userRef, { onDelete: "set null" }),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(now),
  updatedVia: text("updated_via", { enum: VIA }).notNull().default("app"),
  /** The MCP client kind of the change (#222). Null for "app". */
  updatedAgent: text("updated_agent", { enum: AGENT }),
  deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
  clocks: text("clocks", { mode: "json" })
    .$type<SectionClocks>()
    .notNull()
    .default({}),
});

/**
 * One section for each item name (`name_key`), for all lists. A new item
 * gets the section of its name from here, with no Claude call. It is not
 * synced: the clients get the section on each item.
 */
export const nameSections = sqliteTable("name_sections", {
  nameKey: text("name_key").primaryKey(),
  /** A section key, or "none". */
  section: text("section").notNull(),
  /** False if a person selected it. The classifier never replaces it. */
  auto: integer("auto", { mode: "boolean" }).notNull(),
  /**
   * The catalog version when the classifier wrote the row. A row of an older
   * version is sorted again. A row with `auto` false has no version check.
   */
  version: text("version").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(now),
});

/**
 * The opIds that the server applied. A retry of a push sends the same opId,
 * and the server gives the stored result again.
 */
export const processedOps = sqliteTable(
  "processed_ops",
  {
    opId: text("op_id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(userRef, { onDelete: "cascade" }),
    /** The result that the push gave for this op (#5, #6). */
    result: text("result", { mode: "json" }).$type<unknown>(),
    processedAt: integer("processed_at", { mode: "timestamp_ms" })
      .notNull()
      .default(now),
  },
  (t) => [index("processed_ops_processed_at_idx").on(t.processedAt)],
);

/**
 * The output of each MCP write call with an `idempotency_key` (#178). A
 * retry with the same key and arguments gets it again, unchanged, before
 * any lookup (src/server/mcp/outputs.ts). No log line has it.
 */
export const mcpOutputs = sqliteTable(
  "mcp_outputs",
  {
    /** From the user, the tool, the key, and the arguments. */
    callId: text("call_id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(userRef, { onDelete: "cascade" }),
    output: text("output", { mode: "json" }).$type<unknown>().notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(now),
  },
  (t) => [index("mcp_outputs_created_at_idx").on(t.createdAt)],
);

/** The names in an activity row, at the time of the change. */
export interface ActivitySnapshot {
  listName: string;
  itemName?: string;
  /** renameList and updateItem: the name before. */
  oldName?: string;
  /** moveItem: the name of the list before. */
  fromListName?: string;
  /** moveItem: the ID of the list before (#152). Older rows do not have it. */
  fromListId?: string;
  /**
   * clearChecked, uncheckAll, and checkAll: the number of items they changed.
   * Only older rows have it: newer rows have one row for each item (#133).
   */
  count?: number;
  /** updateItem: the fields that changed (#89). Older rows do not have it. */
  fields?: ItemField[];
  /**
   * updateItem, moveItem, and markOutOfStock: the change also unchecked the
   * item (#112, #131). addItem: the name was on the list, and the add only
   * unchecked the item (#133).
   */
  unchecked?: boolean;
  /**
   * check, checkAll, and moveItem: the change also marked the item in stock
   * (#131).
   */
  inStock?: boolean;
  // The values below are only for collapse (#133). They do not go to the
  // push text or to Claude. Older rows do not have them.
  /**
   * The quantity, the notes, and the URL after the change: updateItem
   * (only the fields that changed), addItem, and deleteItem (the item
   * before the delete). Rows from before #140 have no URL.
   */
  quantity?: number;
  notes?: string;
  url?: string;
  /** updateItem: the quantity, the notes, and the URL before, if they changed. */
  oldQuantity?: number;
  oldNotes?: string;
  oldUrl?: string;
  /** deleteItem: the item was checked, or out of stock. */
  checked?: boolean;
  outOfStock?: boolean;
  /** setListPrivate: the new value (#154). */
  private?: boolean;
}

/** The fields that updateItem can change. */
export type ItemField = "name" | "quantity" | "notes" | "url";

/**
 * The `via` of an activity row: the app, MCP (an AI assistant), or the server
 * itself (#152), for example the expiry of a checked item.
 */
export const ACTIVITY_VIA = [...VIA, "system"] as const;

/**
 * The type of an activity row: the op type, or a change that the server
 * made itself (#152). `expireItem`: the expiry deleted a checked item
 * (#112).
 */
export type ActivityType = ListOpType | "expireItem";

/**
 * One row for each change: the history of the lists and items (#152). The
 * notifier (#16) sends the rows of people. The rows stay forever: the
 * purge does not delete them, and `list_id` and `item_id` are not foreign
 * keys, thus the history of a purged list or item stays.
 */
export const activity = sqliteTable(
  "activity",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    opId: text("op_id"),
    /** Null for a change of the server itself (`via` "system"). */
    actorId: text("actor_id").references(userRef, { onDelete: "cascade" }),
    via: text("via", { enum: ACTIVITY_VIA }).notNull(),
    /**
     * The MCP client kind (#222): "claude", "chatgpt", or "ai". Null for
     * "app" and "system", and for rows from before #222.
     */
    agent: text("agent", { enum: AGENT }),
    type: text("type").$type<ActivityType>().notNull(),
    listId: text("list_id").notNull(),
    itemId: text("item_id"),
    snapshot: text("snapshot", { mode: "json" })
      .$type<ActivitySnapshot>()
      .notNull(),
    /** The server time when the server got the change. */
    at: integer("at", { mode: "timestamp_ms" }).notNull().default(now),
    /**
     * The time of the change: the op time (the HLC wall time, the clock of
     * the device). It is before `at` for a change made offline (#152). Rows
     * from before #152 have `at`.
     */
    opAt: integer("op_at", { mode: "timestamp_ms" }).notNull(),
    notifiedAt: integer("notified_at", { mode: "timestamp_ms" }),
    /**
     * The user who can read the row in the history, if the list is private
     * (#154). Null: all users. A change of the list privacy changes it on
     * each row of the list. It is not a foreign key, as `list_id`.
     */
    privateTo: text("private_to"),
    /**
     * True for a change through MCP on a private list (#222): the notifier
     * sends it only to the actor, the owner. Unlike `private_to`, a later
     * share does not change it.
     */
    ownerOnly: integer("owner_only", { mode: "boolean" })
      .notNull()
      .default(false),
    /**
     * The list before a move: the same value as `snapshot.fromListId`
     * (#183). The history of a list also has the moves out of it, and an
     * index on this column finds them. Null for all other rows.
     */
    fromListId: text("from_list_id"),
  },
  (t) => [
    // The notifier reads only the rows that it did not send.
    index("activity_pending_idx")
      .on(t.actorId, t.at)
      .where(sql`${t.notifiedAt} IS NULL`),
    // The history (#152): all, by list, or by item, the last first.
    index("activity_op_at_idx").on(t.opAt),
    index("activity_list_id_op_at_idx").on(t.listId, t.opAt),
    index("activity_item_id_op_at_idx").on(t.itemId, t.opAt),
    // The moves out of a list (#183). Only moves have the column.
    index("activity_from_list_id_op_at_idx")
      .on(t.fromListId, t.opAt)
      .where(sql`${t.fromListId} IS NOT NULL`),
  ],
);

/** One row for each browser that allows push (#15). */
export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(userRef, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    /** The `keys` of the PushSubscription. */
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    deviceLabel: text("device_label"),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(now),
    lastSuccessAt: integer("last_success_at", { mode: "timestamp_ms" }),
    /** The failed pushes since the last success (#118). */
    failureCount: integer("failure_count").notNull().default(0),
    /** The first failure since the last success. */
    failingSince: integer("failing_since", { mode: "timestamp_ms" }),
    lastFailureAt: integer("last_failure_at", { mode: "timestamp_ms" }),
  },
  (t) => [index("push_subscriptions_user_id_idx").on(t.userId)],
);

/**
 * The admins (#200). Only an admin can edit the store sections. It is not a
 * Better Auth field: thus no Better Auth endpoint can read or set it. Set it
 * with `scripts/admin.mjs`.
 */
export const admins = sqliteTable("admins", {
  userId: text("user_id")
    .primaryKey()
    .references(userRef, { onDelete: "cascade" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(now),
});

/**
 * The display name of a user (#212). The app shows it in place of the Google
 * name (`users.name`). No row: the app shows the Google name. It is not a
 * Better Auth field: thus a sign-in does not change it. Set it with
 * `setDisplayName()` (`src/server/profiles.ts`).
 */
export const profiles = sqliteTable("profiles", {
  userId: text("user_id")
    .primaryKey()
    .references(userRef, { onDelete: "cascade" }),
  displayName: text("display_name").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(now),
});

/**
 * The preferences of a user, for all their devices (#241). No row gives the
 * defaults (`DEFAULT_PREFERENCES` in src/shared/preferences.ts). Not list
 * data: `setPreferences()` (src/server/preferences.ts) writes it.
 */
export const preferences = sqliteTable("preferences", {
  userId: text("user_id")
    .primaryKey()
    .references(userRef, { onDelete: "cascade" }),
  /** The emoji shower when a list is all checked off. */
  emojiShower: integer("emoji_shower", { mode: "boolean" })
    .notNull()
    .default(true),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(now),
});

/** A user gets no push for a list that they muted. */
export const listMutes = sqliteTable(
  "list_mutes",
  {
    userId: text("user_id")
      .notNull()
      .references(userRef, { onDelete: "cascade" }),
    listId: text("list_id")
      .notNull()
      .references(() => lists.id, { onDelete: "cascade" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(now),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.listId] }),
    index("list_mutes_list_id_idx").on(t.listId),
  ],
);

/**
 * The inbox of the bell in the header (#214). The notifier writes one row
 * for each reader of a burst, with the text of the push. The rows have
 * list and item names: never log them. The purge deletes the rows after
 * 30 days.
 */
export const inboxEntries = sqliteTable(
  "inbox_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** The reader. */
    userId: text("user_id")
      .notNull()
      .references(userRef, { onDelete: "cascade" }),
    actorId: text("actor_id")
      .notNull()
      .references(userRef, { onDelete: "cascade" }),
    via: text("via", { enum: VIA }).notNull(),
    /**
     * The MCP client kind (#222). An entry of the actor (`actor_id` is
     * `user_id`) shows its icon.
     */
    agent: text("agent", { enum: AGENT }),
    title: text("title").notNull(),
    body: text("body").notNull(),
    url: text("url").notNull(),
    listIds: text("list_ids", { mode: "json" }).$type<string[]>().notNull(),
    /**
     * True if the reader muted each list of the entry at the write. A muted
     * entry does not count as unread.
     */
    muted: integer("muted", { mode: "boolean" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(now),
  },
  (t) => [
    index("inbox_entries_user_id_id_idx").on(t.userId, t.id),
    index("inbox_entries_created_at_idx").on(t.createdAt),
  ],
);

/** The last inbox entry that the user read, on any device (#214). */
export const inboxReads = sqliteTable("inbox_reads", {
  userId: text("user_id")
    .primaryKey()
    .references(userRef, { onDelete: "cascade" }),
  lastReadId: integer("last_read_id").notNull(),
});

/**
 * One row (id 1) with the last seq. There is no seed row. To get the next
 * seq, in the write transaction:
 *   INSERT INTO server_seq (id, value) VALUES (1, 1)
 *   ON CONFLICT (id) DO UPDATE SET value = value + 1 RETURNING value
 */
export const serverSeq = sqliteTable(
  "server_seq",
  {
    id: integer("id").primaryKey(),
    value: integer("value").notNull(),
    /**
     * The largest seq of a row that purgeTombstones deleted. A client with a
     * cursor below it can miss a delete, thus it must pull again from 0 (#6).
     */
    purgedSeq: integer("purged_seq").notNull().default(0),
  },
  (t) => [check("server_seq_one_row", sql`${t.id} = 1`)],
);
