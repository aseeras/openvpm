/**
 * Identity of one emailed visit summary. Tied to the closeout and the moment
 * its clinical handoff was signed, so an amended handoff can be sent again
 * while a retry of the same one never sends twice.
 */
export function visitSummaryDedupeKey(
  closeoutId: string,
  clinicalFinalizedAt: Date | string,
): string {
  const signedAt = new Date(clinicalFinalizedAt).getTime();
  return `visit-summary:${closeoutId}:${signedAt}`;
}

/** "December 26, 2026" for a YYYY-MM-DD date, without time-zone drift. */
export function formatFollowUpDate(dateInput: string): string {
  const [year, month, day] = dateInput.split("-").map(Number);
  if (!year || !month || !day) return dateInput;
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}
