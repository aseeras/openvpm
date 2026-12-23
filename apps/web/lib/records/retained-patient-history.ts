import { sql } from "drizzle-orm";
import {
  clinicalRecordCorrections,
  prescriptionEvents,
  soapNotes,
  vitalSigns,
} from "@openpims/db";

/**
 * True when a patient has clinical or prescription history the practice must
 * keep: prescription events, record corrections, or visit notes and vitals
 * written during an appointment. Such a patient can't be deleted; mark it
 * inactive or deceased instead.
 *
 * Takes a patient id value, not a column: in a single-table select Drizzle
 * writes columns without their table name, so a correlated column reference
 * here would silently compare against the subquery's own id.
 */
export function retainedPatientHistoryPredicate(
  practiceId: string,
  patientId: string,
) {
  return sql<boolean>`
    exists (
      select 1
      from ${prescriptionEvents}
      where ${prescriptionEvents.practiceId} = ${practiceId}
        and ${prescriptionEvents.patientId} = ${patientId}
    )
    or exists (
      select 1
      from ${clinicalRecordCorrections}
      where ${clinicalRecordCorrections.practiceId} = ${practiceId}
        and ${clinicalRecordCorrections.patientId} = ${patientId}
    )
    or exists (
      select 1
      from ${soapNotes}
      where ${soapNotes.practiceId} = ${practiceId}
        and ${soapNotes.patientId} = ${patientId}
        and ${soapNotes.appointmentId} is not null
    )
    or exists (
      select 1
      from ${vitalSigns}
      where ${vitalSigns.practiceId} = ${practiceId}
        and ${vitalSigns.patientId} = ${patientId}
        and ${vitalSigns.appointmentId} is not null
    )
  `;
}
