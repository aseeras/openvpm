import {
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { baseColumns } from "./common";
import { appointments } from "./scheduling";
import { clients } from "./clients";
import { practices } from "./practices";

/**
 * An owner's agreement, given when requesting an education-only tele-advice
 * session, that the session is general education and not veterinary care.
 * Stores the exact wording shown, its version, and the state the owner said
 * they are in. Insert-only: rows are never updated or deleted.
 */
export const teleAdviceConsents = pgTable(
  "tele_advice_consents",
  {
    ...baseColumns(),
    practiceId: uuid("practice_id")
      .notNull()
      .references(() => practices.id),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id),
    appointmentId: uuid("appointment_id")
      .notNull()
      .references(() => appointments.id),
    /** Two-letter US state code the owner reported. */
    ownerState: varchar("owner_state", { length: 2 }).notNull(),
    consentVersion: varchar("consent_version", { length: 32 }).notNull(),
    consentText: text("consent_text").notNull(),
    disclaimerText: text("disclaimer_text").notNull(),
    /** "booking_page" for the public request form. */
    source: varchar("source", { length: 32 }).notNull(),
    ipAddress: varchar("ip_address", { length: 64 }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    appointmentIdx: index("tele_advice_consents_appointment_idx").on(
      table.practiceId,
      table.appointmentId,
    ),
    clientIdx: index("tele_advice_consents_client_idx").on(
      table.practiceId,
      table.clientId,
      table.acceptedAt,
    ),
    appointmentTenantFk: foreignKey({
      columns: [table.practiceId, table.appointmentId],
      foreignColumns: [appointments.practiceId, appointments.id],
      name: "tele_advice_consents_appointment_tenant_fk",
    }),
    clientTenantFk: foreignKey({
      columns: [table.practiceId, table.clientId],
      foreignColumns: [clients.practiceId, clients.id],
      name: "tele_advice_consents_client_tenant_fk",
    }),
  }),
);
