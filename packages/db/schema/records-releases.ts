import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { baseColumns } from "./common";
import { practices } from "./practices";
import { patients } from "./patients";
import { users } from "./users";
import { consentRequests } from "./consents";

/**
 * A copy of a patient's records sent to another veterinarian (a referral or
 * the pet's primary-care clinic), under the owner's signed release.
 *
 * The recipient gets an emailed link to a no-login page listing exactly the
 * files chosen here. Only the SHA-256 of the link token is stored. The row is
 * the chart's disclosure log: who sent which files to whom, under which
 * signed consent, and whether the recipient opened them. Rows are never
 * deleted; staff can stop a link early with revokedAt.
 */
export const recordsReleases = pgTable(
  "records_releases",
  {
    ...baseColumns(),
    practiceId: uuid("practice_id")
      .notNull()
      .references(() => practices.id),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id),
    /** The owner's signed records-release consent this disclosure relies on. */
    consentRequestId: uuid("consent_request_id")
      .notNull()
      .references(() => consentRequests.id),
    sentBy: uuid("sent_by").references(() => users.id),
    recipientName: varchar("recipient_name", { length: 200 }).notNull(),
    recipientEmail: varchar("recipient_email", { length: 320 }).notNull(),
    /** Optional cover note shown in the email and on the records page. */
    message: text("message"),
    /** Files the recipient may download, in the order shown. */
    fileIds: uuid("file_ids").array().notNull(),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** pending until the email provider accepts it, then sent or failed. */
    emailStatus: varchar("email_status", { length: 16 })
      .notNull()
      .default("pending"),
    providerMessageId: varchar("provider_message_id", { length: 255 }),
    firstOpenedAt: timestamp("first_opened_at", { withTimezone: true }),
    lastOpenedAt: timestamp("last_opened_at", { withTimezone: true }),
    openCount: integer("open_count").notNull().default(0),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by").references(() => users.id),
  },
  (table) => ({
    tokenHashUq: uniqueIndex("records_releases_token_hash_uq").on(
      table.tokenHash,
    ),
    patientIdx: index("records_releases_patient_idx").on(
      table.practiceId,
      table.patientId,
      table.createdAt,
    ),
    patientTenantFk: foreignKey({
      columns: [table.practiceId, table.patientId],
      foreignColumns: [patients.practiceId, patients.id],
      name: "records_releases_patient_tenant_fk",
    }),
    consentTenantFk: foreignKey({
      columns: [table.practiceId, table.consentRequestId],
      foreignColumns: [consentRequests.practiceId, consentRequests.id],
      name: "records_releases_consent_tenant_fk",
    }),
    senderTenantFk: foreignKey({
      columns: [table.practiceId, table.sentBy],
      foreignColumns: [users.practiceId, users.id],
      name: "records_releases_sender_tenant_fk",
    }),
    revokerTenantFk: foreignKey({
      columns: [table.practiceId, table.revokedBy],
      foreignColumns: [users.practiceId, users.id],
      name: "records_releases_revoker_tenant_fk",
    }),
    tokenHashFormatCheck: check(
      "records_releases_token_hash_format_check",
      sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`,
    ),
    emailStatusCheck: check(
      "records_releases_email_status_check",
      sql`${table.emailStatus} in ('pending', 'sent', 'failed')`,
    ),
    fileIdsCheck: check(
      "records_releases_file_ids_check",
      sql`cardinality(${table.fileIds}) between 1 and 50`,
    ),
  }),
);
