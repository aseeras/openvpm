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
 * A request to the pet's previous veterinarian for a copy of its records,
 * under the owner's signed records-request consent.
 *
 * The other clinic gets an emailed link to a no-login page that shows the
 * owner's signed authorization and lets them upload files straight into the
 * pet's chart. Only the SHA-256 of the link token is stored. Rows are never
 * deleted; staff can stop a link early with revokedAt.
 */
export const recordsRequests = pgTable(
  "records_requests",
  {
    ...baseColumns(),
    practiceId: uuid("practice_id")
      .notNull()
      .references(() => practices.id),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id),
    /** The owner's signed request this relies on; its PDF is shown to the
     * other clinic as the authorization. */
    consentRequestId: uuid("consent_request_id")
      .notNull()
      .references(() => consentRequests.id),
    sentBy: uuid("sent_by").references(() => users.id),
    recipientName: varchar("recipient_name", { length: 200 }).notNull(),
    recipientEmail: varchar("recipient_email", { length: 320 }).notNull(),
    /** Optional note shown in the email and on the upload page. */
    message: text("message"),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    emailStatus: varchar("email_status", { length: 16 })
      .notNull()
      .default("pending"),
    providerMessageId: varchar("provider_message_id", { length: 255 }),
    firstOpenedAt: timestamp("first_opened_at", { withTimezone: true }),
    uploadCount: integer("upload_count").notNull().default(0),
    lastUploadAt: timestamp("last_upload_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by").references(() => users.id),
  },
  (table) => ({
    tokenHashUq: uniqueIndex("records_requests_token_hash_uq").on(
      table.tokenHash,
    ),
    patientIdx: index("records_requests_patient_idx").on(
      table.practiceId,
      table.patientId,
      table.createdAt,
    ),
    practiceIdUq: uniqueIndex("records_requests_practice_id_uq").on(
      table.practiceId,
      table.id,
    ),
    patientTenantFk: foreignKey({
      columns: [table.practiceId, table.patientId],
      foreignColumns: [patients.practiceId, patients.id],
      name: "records_requests_patient_tenant_fk",
    }),
    consentTenantFk: foreignKey({
      columns: [table.practiceId, table.consentRequestId],
      foreignColumns: [consentRequests.practiceId, consentRequests.id],
      name: "records_requests_consent_tenant_fk",
    }),
    senderTenantFk: foreignKey({
      columns: [table.practiceId, table.sentBy],
      foreignColumns: [users.practiceId, users.id],
      name: "records_requests_sender_tenant_fk",
    }),
    revokerTenantFk: foreignKey({
      columns: [table.practiceId, table.revokedBy],
      foreignColumns: [users.practiceId, users.id],
      name: "records_requests_revoker_tenant_fk",
    }),
    tokenHashFormatCheck: check(
      "records_requests_token_hash_format_check",
      sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`,
    ),
    emailStatusCheck: check(
      "records_requests_email_status_check",
      sql`${table.emailStatus} in ('pending', 'sent', 'failed')`,
    ),
  }),
);
