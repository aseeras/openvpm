/**
 * Phone callers waiting for a decision.
 *
 * When the phone assistant adds a new caller as a client (see
 * lib/messaging/quo-caller-clients.ts), the client starts with a
 * "Needs review:" line in its notes. After staff talk to the caller they either
 * keep the client (the caller will use the practice) or remove it (the caller
 * is not going to use the practice). These helpers decide which clients are
 * still waiting and rewrite the notes when a caller is kept.
 */

/** Must match QUO_CALLER_CLIENT_SOURCE in lib/messaging/quo-caller-clients.ts. */
export const CALLER_CLIENT_SOURCE = "quo_call";

export const CALLER_REVIEW_PREFIX = "Needs review:";

const REVIEW_LINE = /^\s*needs review:/i;

export function notesNeedCallerReview(notes: string | null | undefined): boolean {
  return (notes ?? "").split("\n").some((line) => REVIEW_LINE.test(line));
}

export function callerNeedsReview(client: {
  externalSource: string | null | undefined;
  notes: string | null | undefined;
}): boolean {
  return (
    client.externalSource === CALLER_CLIENT_SOURCE &&
    notesNeedCallerReview(client.notes)
  );
}

/** The "Reason for calling:" line the phone assistant saved, if any. */
export function callerReasonFromNotes(
  notes: string | null | undefined,
): string | null {
  const line = (notes ?? "")
    .split("\n")
    .find((entry) => /^\s*reason for calling:/i.test(entry));
  const reason = line?.replace(/^\s*reason for calling:\s*/i, "").trim();
  return reason ? reason : null;
}

/**
 * Notes after staff confirm the caller will use the practice: the
 * "Needs review" line is replaced by who confirmed it and when. Everything
 * else in the notes is kept.
 */
export function keptCallerNotes(
  notes: string | null | undefined,
  opts: { confirmedBy: string | null | undefined; dateLabel: string },
): string {
  const by = opts.confirmedBy?.trim();
  const kept = `Kept: confirmed ${opts.dateLabel}${by ? ` by ${by}` : ""} that this caller will use our services.`;
  const rest = (notes ?? "")
    .split("\n")
    .filter((line) => !REVIEW_LINE.test(line));
  return [kept, ...rest].join("\n").trim().slice(0, 2000);
}
