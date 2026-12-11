/**
 * Licensure-aware video care. Pure rules, no I/O.
 *
 * Veterinary telemedicine (diagnosing or treating a specific pet) needs a
 * veterinarian-client-patient relationship (VCPR) and a license in the state
 * where the pet is. A few states let that relationship start over live
 * video; most require an in-person exam first. "Tele-advice" is general
 * education that is not specific to one pet's health. It needs no VCPR, so a
 * practice can offer it to pet owners anywhere, provided it stays general.
 *
 * Practices describe their licensure in `practices.settings.telehealth`:
 *
 *   licensedStates    two-letter codes where the practice's veterinarians
 *                     are licensed. Empty means "not configured": the
 *                     state checks below are skipped and video stays limited
 *                     to pets seen in person, as before.
 *   videoFirstStates  licensed states where the practice starts care over
 *                     video, so a pet there needs no in-person visit first.
 *                     Codes outside licensedStates are ignored.
 *   teleAdvice        { typeIds, requirePaidInvoice, label }: the appointment
 *                     types that are education-only tele-advice sessions,
 *                     whether the session's invoice must be paid before the
 *                     owner can enter the video waiting room, and the name
 *                     owners see for the service (default "Tele-advice").
 *
 * Nothing here is legal advice. Each practice decides its own scope.
 */

/** Video visit reason recorded for an education-only session. */
export const TELE_ADVICE_REASON = "Tele-advice (education only)";

/** Bump when the consent wording below changes; stored with every consent. */
export const TELE_ADVICE_CONSENT_VERSION = "2026-12-11";

/**
 * How early an owner may enter the waiting room for a booked tele-advice
 * session, and how late after its start time.
 */
export const TELE_ADVICE_JOIN_EARLY_MS = 60 * 60 * 1000;
export const TELE_ADVICE_JOIN_LATE_MS = 90 * 60 * 1000;

export const US_STATES: ReadonlyArray<{ code: string; name: string }> = [
  { code: "AL", name: "Alabama" },
  { code: "AK", name: "Alaska" },
  { code: "AZ", name: "Arizona" },
  { code: "AR", name: "Arkansas" },
  { code: "CA", name: "California" },
  { code: "CO", name: "Colorado" },
  { code: "CT", name: "Connecticut" },
  { code: "DE", name: "Delaware" },
  { code: "DC", name: "District of Columbia" },
  { code: "FL", name: "Florida" },
  { code: "GA", name: "Georgia" },
  { code: "HI", name: "Hawaii" },
  { code: "ID", name: "Idaho" },
  { code: "IL", name: "Illinois" },
  { code: "IN", name: "Indiana" },
  { code: "IA", name: "Iowa" },
  { code: "KS", name: "Kansas" },
  { code: "KY", name: "Kentucky" },
  { code: "LA", name: "Louisiana" },
  { code: "ME", name: "Maine" },
  { code: "MD", name: "Maryland" },
  { code: "MA", name: "Massachusetts" },
  { code: "MI", name: "Michigan" },
  { code: "MN", name: "Minnesota" },
  { code: "MS", name: "Mississippi" },
  { code: "MO", name: "Missouri" },
  { code: "MT", name: "Montana" },
  { code: "NE", name: "Nebraska" },
  { code: "NV", name: "Nevada" },
  { code: "NH", name: "New Hampshire" },
  { code: "NJ", name: "New Jersey" },
  { code: "NM", name: "New Mexico" },
  { code: "NY", name: "New York" },
  { code: "NC", name: "North Carolina" },
  { code: "ND", name: "North Dakota" },
  { code: "OH", name: "Ohio" },
  { code: "OK", name: "Oklahoma" },
  { code: "OR", name: "Oregon" },
  { code: "PA", name: "Pennsylvania" },
  { code: "PR", name: "Puerto Rico" },
  { code: "RI", name: "Rhode Island" },
  { code: "SC", name: "South Carolina" },
  { code: "SD", name: "South Dakota" },
  { code: "TN", name: "Tennessee" },
  { code: "TX", name: "Texas" },
  { code: "UT", name: "Utah" },
  { code: "VT", name: "Vermont" },
  { code: "VA", name: "Virginia" },
  { code: "WA", name: "Washington" },
  { code: "WV", name: "West Virginia" },
  { code: "WI", name: "Wisconsin" },
  { code: "WY", name: "Wyoming" },
];

const STATE_BY_CODE = new Map(US_STATES.map((s) => [s.code, s]));
const STATE_BY_NAME = new Map(US_STATES.map((s) => [s.name.toLowerCase(), s]));

/** "fl", "FL.", "Florida" -> "FL"; anything else -> null. */
export function normalizeUsState(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().replace(/\.$/, "");
  if (!cleaned) return null;
  const upper = cleaned.toUpperCase();
  if (STATE_BY_CODE.has(upper)) return upper;
  return STATE_BY_NAME.get(cleaned.toLowerCase())?.code ?? null;
}

export function usStateName(code: string): string {
  return STATE_BY_CODE.get(code)?.name ?? code;
}

/** ["FL"] -> "Florida"; ["FL","GA"] -> "Florida and Georgia"; 3+ -> "A, B and C". */
export function stateListLabel(codes: readonly string[]): string {
  const names = codes.map(usStateName);
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export interface LicensureSettings {
  licensedStates: string[];
  videoFirstStates: string[];
  teleAdvice: {
    typeIds: string[];
    requirePaidInvoice: boolean;
    /** The name owners see for the service, e.g. "Nationwide Advice". */
    label: string;
  };
}

/** Name shown to owners when a practice hasn't chosen its own. */
export const DEFAULT_TELE_ADVICE_LABEL = "Tele-advice";

function teleAdviceLabel(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_TELE_ADVICE_LABEL;
  const cleaned = value.replace(/\s+/g, " ").trim();
  return cleaned && cleaned.length <= 40 ? cleaned : DEFAULT_TELE_ADVICE_LABEL;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stateCodes(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const codes = value
    .map(normalizeUsState)
    .filter((code): code is string => code !== null);
  return [...new Set(codes)];
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Malformed or missing settings mean "not configured" (no new access). */
export function licensureSettings(practiceSettings: unknown): LicensureSettings {
  const telehealth = isRecord(practiceSettings)
    ? practiceSettings.telehealth
    : undefined;
  const raw = isRecord(telehealth) ? telehealth : {};
  const licensedStates = stateCodes(raw.licensedStates);
  const licensed = new Set(licensedStates);
  const videoFirstStates = stateCodes(raw.videoFirstStates).filter((code) =>
    licensed.has(code),
  );
  const teleAdviceRaw = isRecord(raw.teleAdvice) ? raw.teleAdvice : {};
  const typeIds = Array.isArray(teleAdviceRaw.typeIds)
    ? [
        ...new Set(
          teleAdviceRaw.typeIds.filter(
            (id): id is string => typeof id === "string" && UUID_RE.test(id),
          ),
        ),
      ]
    : [];
  return {
    licensedStates,
    videoFirstStates,
    teleAdvice: {
      typeIds,
      requirePaidInvoice: teleAdviceRaw.requirePaidInvoice === true,
      label: teleAdviceLabel(teleAdviceRaw.label),
    },
  };
}

export function isTeleAdviceType(
  settings: LicensureSettings,
  typeId: string | null | undefined,
): boolean {
  return Boolean(typeId) && settings.teleAdvice.typeIds.includes(typeId!);
}

/**
 * Whether a client's state on file is outside every licensed state. Unknown
 * when the practice hasn't configured licensure or the client has no state.
 */
export function isOutOfStateClient(
  settings: LicensureSettings,
  clientState: string | null | undefined,
): boolean {
  if (settings.licensedStates.length === 0) return false;
  const code = normalizeUsState(clientState);
  return code !== null && !settings.licensedStates.includes(code);
}

/**
 * What kind of video visit a pet can have right now.
 *
 * - "telemedicine": an established patient (seen in person before).
 * - "video_first":  not seen in person, but the owner's state on file is one
 *                   where the practice starts care over video.
 * - "teleadvice":   only an education session the owner booked for now.
 * - null:           no video visit.
 *
 * A pet with both a relationship and a booked tele-advice session gets the
 * relationship; the owner can still pick the tele-advice reason.
 */
export type VideoAccess = "telemedicine" | "video_first" | "teleadvice";

export function videoAccessFor(input: {
  settings: LicensureSettings;
  established: boolean;
  clientState: string | null | undefined;
  hasTeleAdviceSession: boolean;
}): VideoAccess | null {
  if (input.established) return "telemedicine";
  const state = normalizeUsState(input.clientState);
  if (state && input.settings.videoFirstStates.includes(state)) {
    return "video_first";
  }
  if (input.hasTeleAdviceSession) return "teleadvice";
  return null;
}

/**
 * Pet-specific video care happens where the pet is, so when licensure is
 * configured the owner confirms the pet is in a licensed state for the call.
 */
export function needsLocationConfirmation(
  settings: LicensureSettings,
  access: VideoAccess | null,
): boolean {
  return (
    settings.licensedStates.length > 0 &&
    (access === "telemedicine" || access === "video_first")
  );
}

/**
 * "Tele-advice" reads as "tele-advice" mid-sentence; a multi-word name such
 * as "Nationwide Advice" is a proper name and keeps its capitals.
 */
export function lowerFirstWord(label: string): string {
  return /\s/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1);
}

/** Shown on the request form, booking confirmation and video page. */
export function teleAdviceDisclaimer(input: {
  practiceName: string;
  licensedStates: readonly string[];
  label?: string;
}): string {
  const label = input.label ?? DEFAULT_TELE_ADVICE_LABEL;
  const licensed = input.licensedStates.length
    ? ` Our veterinarians are licensed in ${stateListLabel(input.licensedStates)} only.`
    : "";
  return (
    `${input.practiceName} ${lowerFirstWord(label)} is general education, not veterinary care.${licensed}` +
    ` A ${lowerFirstWord(label)} session does not create a veterinarian-client-patient relationship.` +
    " We will not examine, diagnose or treat your pet, recommend medications, herbs, supplements or doses for your pet, or review your pet's medical records." +
    " Information shared is general and may not apply to your pet. Always consult your own licensed veterinarian about your pet's health." +
    " If your pet has an emergency, contact your nearest emergency veterinary hospital now."
  );
}

/** The exact words the owner agrees to; stored with the consent record. */
export function teleAdviceConsentText(ownerState: string): string {
  return (
    "I understand this is a general education session, not a veterinary visit." +
    " The veterinarian will not diagnose or treat my pet, and no veterinarian-client-patient relationship is created." +
    " I will consult my own veterinarian for my pet's care and call an emergency clinic for emergencies." +
    ` I am located in ${usStateName(ownerState)}.`
  );
}
