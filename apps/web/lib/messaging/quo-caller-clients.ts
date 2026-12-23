import { generateText } from "ai";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { clients, communications, patients, practices } from "@openpims/db";
import { db, type Database } from "@openpims/db/client";
import { configuredModel, isAgentConfigured } from "@/lib/agent/runner";
import { appBaseUrl } from "@/lib/app-url";
import { queueInboxAlert } from "@/lib/communications/inbox-alert";
import { withSystem } from "@/lib/tenant-db";
import { CALLER_CLIENT_SOURCE } from "@/lib/clients/caller-review";
import { appendSmsConsentEventInTransaction } from "./consent-events";
import {
  findMessagingLocationCandidatesForWebhookInTransaction,
  normalizedClientPhoneCondition,
} from "./inbound";
import { normalizeE164 } from "./phone";
import {
  acquireSmsRecipientLockInTransaction,
  revokeSmsConsentAfterRecipientLockInTransaction,
} from "./suppression";

/**
 * New callers become clients.
 *
 * When Quo sends a call summary (including the answers a caller gave Quo's AI
 * phone agent) and the caller's number does not belong to any client yet, a
 * client is created from what the caller said: name, email, address and pet.
 * The record is marked for staff review, linked to the call's inbox entry, and
 * the practice's inbox alert email is sent.
 *
 * When the agent asked the caller whether the practice may text them, the
 * answer is recorded as SMS consent evidence for the matching client (new or
 * existing).
 *
 * Off unless the practice sets `settings.callerClients.enabled`.
 */

export const QUO_CALLER_CLIENT_SOURCE = CALLER_CLIENT_SOURCE;

/**
 * Evidence stored with spoken SMS consent. The practice's phone agent must ask
 * a question that matches it (see the job instructions in the Quo setup
 * guide): what will be texted, that rates may apply and that STOP opts out.
 */
export const SMS_CALL_CONSENT = Object.freeze({
  version: "v1",
  source: "phone_agent_call:v1",
  snapshot:
    "On a recorded phone call, the caller was asked by the practice's AI phone agent whether this veterinary practice may send appointment reminders, care updates and two-way service messages by text, including automated messages, to the number they called from, and was told that message and data rates may apply and that they can reply STOP to opt out at any time. The caller said yes.",
});

export type CallerDetails = {
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  address: string | null;
  petName: string | null;
  petSpecies: string | null;
  petBreed: string | null;
  /** Patient sex enum value, when the caller said it. */
  petSex: "male" | "female" | "male_neutered" | "female_spayed" | null;
  /** Estimated date of birth (YYYY-MM-DD) from the age the caller gave. */
  petDob: string | null;
  reason: string | null;
  /** true: agreed to texts, false: declined, null: not asked or unclear. */
  smsConsent: boolean | null;
  /** What the caller said when asked about texts, for the audit trail. */
  smsConsentAnswer: string | null;
};

export type QuoCallSummaryForClients = {
  callId: string;
  phoneNumberId: string;
  externalPhone: string;
  summary: string[];
  nextSteps: string[];
  details: Array<{ name: string; value: string }>;
  occurredAt: Date;
};

export type CallerClientOutcome =
  | "disabled"
  | "unrouted"
  | "existing_client"
  | "created"
  | "already_created"
  | "not_enough_details";

const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const UNKNOWN_VALUES =
  /^(n\/?a|none|unknown|not (provided|given|stated|mentioned|asked)|-|no answer|unsure|declined to (say|answer|give))\.?$/i;

function clean(value: string | null | undefined, max = 200): string | null {
  const trimmed = value?.replace(/\s+/g, " ").trim() ?? "";
  if (!trimmed || UNKNOWN_VALUES.test(trimmed)) return null;
  return trimmed.slice(0, max);
}

function labelOf(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function titleCase(value: string): string {
  return value.replace(/\p{L}[\p{L}'’-]*/gu, (word) =>
    word === word.toLowerCase() || word === word.toUpperCase()
      ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
      : word,
  );
}

/** "Jane Q. Smith" → first "Jane", last "Q. Smith". */
export function splitFullName(raw: string): {
  firstName: string | null;
  lastName: string | null;
} {
  const name = clean(raw, 255)
    ?.replace(/^(mr|mrs|ms|miss|dr)\.?\s+/i, "")
    .trim();
  if (!name) return { firstName: null, lastName: null };
  if (name.includes(",")) {
    const [last, first] = name.split(",", 2).map((part) => part.trim());
    return {
      firstName: first ? titleCase(first).slice(0, 128) : null,
      lastName: last ? titleCase(last).slice(0, 128) : null,
    };
  }
  const parts = name.split(" ");
  const first = parts.shift() ?? "";
  return {
    firstName: first ? titleCase(first).slice(0, 128) : null,
    lastName: parts.length ? titleCase(parts.join(" ")).slice(0, 128) : null,
  };
}

/** Reads a caller's spoken yes/no. Anything unclear stays null. */
export function parseYesNo(raw: string | null | undefined): boolean | null {
  const value = clean(raw)?.toLowerCase();
  if (!value) return null;
  if (
    /\b(not sure|maybe|unsure|didn'?t answer|did not answer|not asked|unclear)\b/.test(
      value,
    )
  ) {
    return null;
  }
  if (
    /^(no|nope|nah|n|false|declined|refused|denied|opted out)\b/.test(value) ||
    /\b(does not|doesn'?t|do not|don'?t|did not|didn'?t) (agree|consent|want|wish)\b/.test(
      value,
    ) ||
    /\b(declined|refused|no texts?)\b/.test(value)
  ) {
    return false;
  }
  if (
    /^(yes|yeah|yep|yup|y|sure|ok|okay|true|agreed|agrees|consented|granted|absolutely|of course|that'?s fine|fine)\b/.test(
      value,
    ) ||
    /\b(agreed|consented|agrees|is ok with|is okay with|okay with|ok with|happy to)\b/.test(
      value,
    )
  ) {
    return true;
  }
  return null;
}

const SPECIES_WORDS: Array<[RegExp, string]> = [
  [/\b(dog|dogs|puppy|pup|canine|k9)\b/i, "canine"],
  [/\b(cat|cats|kitten|kitty|feline)\b/i, "feline"],
  [/\b(bird|parrot|parakeet|budgie|cockatiel|avian)\b/i, "avian"],
  [/\b(rabbit|bunny)\b/i, "rabbit"],
  [/\b(horse|pony|equine)\b/i, "equine"],
  [/\b(lizard|snake|turtle|tortoise|gecko|reptile|iguana)\b/i, "reptile"],
  [/\b(goat)\b/i, "caprine"],
  [/\b(pig|piglet)\b/i, "porcine"],
  [/\b(chicken|duck|hen)\b/i, "poultry"],
];

export function speciesFromText(raw: string | null | undefined): string | null {
  if (!raw) return null;
  for (const [pattern, species] of SPECIES_WORDS) {
    if (pattern.test(raw)) return species;
  }
  return null;
}

/** "Female, spayed" → female_spayed. Unclear answers stay null. */
export function petSexFromText(
  raw: string | null | undefined,
): CallerDetails["petSex"] {
  const value = raw?.toLowerCase() ?? "";
  const female = /\b(female|girl|she|her|spayed)\b/.test(value);
  const male = /\b(male|boy|he|his|neutered|castrated)\b/.test(
    value.replace(/female/g, ""),
  );
  if (female === male) return null;
  const fixed =
    /\b(spayed|neutered|fixed|castrated)\b/.test(value) &&
    !/\b(not|un|intact)\b/.test(value);
  if (female) return fixed ? "female_spayed" : "female";
  return fixed ? "male_neutered" : "male";
}

/**
 * "10 years", "8 months old", "about 2 and a half" → an estimated date of
 * birth (YYYY-MM-DD). Anything unclear stays null.
 */
export function petDobFromAge(
  raw: string | null | undefined,
  now: Date = new Date(),
): string | null {
  const value = raw?.toLowerCase() ?? "";
  const words: Record<string, number> = {
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
    eleven: 11,
    twelve: 12,
    thirteen: 13,
    fourteen: 14,
    fifteen: 15,
    sixteen: 16,
    seventeen: 17,
    eighteen: 18,
    nineteen: 19,
    twenty: 20,
  };
  const match =
    /(\d+(?:\.\d+)?|[a-z]+)\s*(?:and a half\s*)?(year|yr|month|mo|week|wk)?/.exec(
      value.replace(/[^a-z0-9. ]+/g, " "),
    );
  if (!match) return null;
  const count = /\d/.test(match[1]!) ? Number(match[1]) : words[match[1]!];
  if (count === undefined || !Number.isFinite(count) || count <= 0) return null;
  const half = /and a half/.test(value) ? 0.5 : 0;
  const unit = match[2] ?? "year";
  const months = unit.startsWith("w")
    ? 0
    : unit.startsWith("mo")
      ? count + half
      : (count + half) * 12;
  const days = unit.startsWith("w") ? count * 7 : 0;
  if (months > 12 * 35) return null;
  const dob = new Date(now);
  dob.setUTCMonth(dob.getUTCMonth() - Math.round(months));
  dob.setUTCDate(dob.getUTCDate() - days);
  return dob.toISOString().slice(0, 10);
}

function isSmsConsentLabel(label: string): boolean {
  return (
    /\b(sms|text|texts|texting|text message|text messages)\b/.test(label) &&
    /\b(consent|agree|agrees|agreed|ok|okay|permission|opt|allow|allowed|may|can|contact|contacted)\b/.test(
      label,
    )
  );
}

/**
 * Pull caller details out of the name/value pairs Quo's AI agent collected.
 * The agent words its own labels, so matching is by keyword.
 */
export function callerDetailsFromFields(
  fields: Array<{ name: string; value: string }>,
): CallerDetails {
  const out: CallerDetails = {
    firstName: null,
    lastName: null,
    email: null,
    address: null,
    petName: null,
    petSpecies: null,
    petBreed: null,
    petSex: null,
    petDob: null,
    reason: null,
    smsConsent: null,
    smsConsentAnswer: null,
  };
  let fullName: string | null = null;
  const addressParts: string[] = [];
  const sexAnswers: string[] = [];

  for (const field of fields) {
    const label = labelOf(field.name);
    const value = clean(field.value, 500);
    if (!label || !value) continue;

    if (isSmsConsentLabel(label)) {
      out.smsConsentAnswer ??= value.slice(0, 300);
      out.smsConsent ??= parseYesNo(value);
      continue;
    }
    if (/\be ?mail\b/.test(label)) {
      const email = value.replace(/\s+/g, "").replace(/\.$/, "").toLowerCase();
      if (!out.email && EMAIL_PATTERN.test(email) && email.length <= 255) {
        out.email = email;
      }
      continue;
    }
    if (/\b(sex|gender|spayed|neutered|fixed)\b/.test(label)) {
      // Sex and spay/neuter may come as one answer or as two fields.
      if (/\b(sex|gender)\b/.test(label)) sexAnswers.push(value);
      else {
        const fixed = parseYesNo(value);
        sexAnswers.push(
          fixed === true ? "fixed" : fixed === false ? "intact" : value,
        );
      }
      continue;
    }
    if (/\b(age|old|birth|born|dob)\b/.test(label)) {
      out.petDob ??= petDobFromAge(value);
      continue;
    }
    if (/\b(pet|animal|patient|dog|cat)\b/.test(label)) {
      if (/\bbreed\b/.test(label)) out.petBreed ??= value.slice(0, 128);
      else if (/\b(species|type|kind)\b/.test(label)) {
        out.petSpecies ??= speciesFromText(value) ?? "other";
        if (!speciesFromText(value)) out.petBreed ??= value.slice(0, 128);
      } else if (
        /\bname\b/.test(label) ||
        /^(pet|pets|dog|cat|patient)$/.test(label)
      ) {
        out.petName ??= titleCase(value).slice(0, 128);
        if (/^(dog|cat)\b/.test(label)) {
          out.petSpecies ??= speciesFromText(label);
        }
      }
      continue;
    }
    if (/\bspecies\b/.test(label)) {
      out.petSpecies ??= speciesFromText(value) ?? "other";
      continue;
    }
    if (/\bbreed\b/.test(label)) {
      out.petBreed ??= value.slice(0, 128);
      continue;
    }
    if (/\bfirst name\b/.test(label)) {
      out.firstName ??= titleCase(value).slice(0, 128);
      continue;
    }
    if (/\b(last name|surname|family name)\b/.test(label)) {
      out.lastName ??= titleCase(value).slice(0, 128);
      continue;
    }
    if (
      /^((caller|client|owner|customer|contact|pet owner)( s)? )?(full )?name$/.test(
        label,
      ) ||
      /\b(caller|owner|client|customer) name\b/.test(label)
    ) {
      fullName ??= value;
      continue;
    }
    if (/\b(address|street|city|zip|postal)\b/.test(label)) {
      // Agents often repeat the city or ZIP in a second field.
      const lower = value.toLowerCase();
      if (!addressParts.some((part) => part.toLowerCase().includes(lower))) {
        addressParts.push(value);
      }
      continue;
    }
    if (
      /\b(reason|concern|need|needs|service|request|issue|message)\b/.test(
        label,
      )
    ) {
      out.reason ??= value.slice(0, 500);
    }
  }

  if (fullName && (!out.firstName || !out.lastName)) {
    const split = splitFullName(fullName);
    out.firstName ??= split.firstName;
    out.lastName ??= split.lastName;
  }
  if (addressParts.length) out.address = addressParts.join(", ").slice(0, 500);
  if (sexAnswers.length) out.petSex = petSexFromText(sexAnswers.join(" "));
  return out;
}

/**
 * Callers asked for their last name often say their whole name, so the agent
 * records e.g. first "Sam", last "Sam Rivera". Drop the repeated first
 * name, and split a full name given as the first name.
 */
export function tidyCallerName(details: CallerDetails): CallerDetails {
  let { firstName, lastName } = details;
  if (firstName && !lastName && firstName.includes(" ")) {
    const split = splitFullName(firstName);
    firstName = split.firstName;
    lastName = split.lastName;
  }
  if (firstName && lastName) {
    const first = firstName.toLowerCase();
    const last = lastName.toLowerCase();
    if (last === first) lastName = null;
    else if (last.startsWith(`${first} `)) {
      lastName = lastName.slice(firstName.length).trim() || null;
    }
  }
  return { ...details, firstName, lastName };
}

const extractedSchema = z.object({
  callerFirstName: z.string().nullable().optional(),
  callerLastName: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
  petName: z.string().nullable().optional(),
  petSpecies: z.string().nullable().optional(),
  petBreed: z.string().nullable().optional(),
  petSex: z.string().nullable().optional(),
  petAge: z.string().nullable().optional(),
  reason: z.string().nullable().optional(),
  smsConsent: z.enum(["yes", "no", "unknown"]).nullable().optional(),
});

/**
 * Fills gaps the agent's labelled fields left, using the configured AI model
 * on the call summary. Returns null when no model is configured or the answer
 * cannot be read. Never throws.
 */
async function callerDetailsFromSummary(
  call: QuoCallSummaryForClients,
): Promise<Partial<CallerDetails> | null> {
  if (!isAgentConfigured()) return null;
  const text = [
    ...call.details.map((detail) => `${detail.name}: ${detail.value}`),
    ...call.summary.map((line) => `- ${line}`),
    ...call.nextSteps.map((line) => `- Next step: ${line}`),
  ]
    .join("\n")
    .slice(0, 6000);
  if (!text.trim()) return null;
  try {
    const result = await generateText({
      model: configuredModel(),
      system:
        "You read notes from a phone call to a veterinary practice and copy out the caller's details. Use only what the notes state; never guess or invent. Use null for anything not stated. smsConsent is yes only if the notes say the caller agreed to receive text messages, no only if they declined, otherwise unknown. Reply with one JSON object and nothing else.",
      prompt: `Call notes:\n${text}\n\nReturn JSON with keys: callerFirstName, callerLastName, email, address, petName, petSpecies (dog, cat, or other animal word), petBreed, petSex (e.g. female spayed), petAge (e.g. 10 years), reason, smsConsent.`,
      maxOutputTokens: 400,
    });
    const match = /\{[\s\S]*\}/.exec(result.text);
    if (!match) return null;
    const parsed = extractedSchema.safeParse(JSON.parse(match[0]));
    if (!parsed.success) return null;
    const value = parsed.data;
    const email = clean(value.email)?.replace(/\s+/g, "").toLowerCase() ?? null;
    return {
      firstName: clean(value.callerFirstName, 128)
        ? titleCase(clean(value.callerFirstName, 128)!)
        : null,
      lastName: clean(value.callerLastName, 128)
        ? titleCase(clean(value.callerLastName, 128)!)
        : null,
      email: email && EMAIL_PATTERN.test(email) ? email.slice(0, 255) : null,
      address: clean(value.address, 500),
      petName: clean(value.petName, 128)
        ? titleCase(clean(value.petName, 128)!)
        : null,
      petSpecies: clean(value.petSpecies)
        ? (speciesFromText(value.petSpecies) ?? "other")
        : null,
      petBreed: clean(value.petBreed, 128),
      petSex: petSexFromText(value.petSex),
      petDob: petDobFromAge(value.petAge),
      reason: clean(value.reason, 500),
      smsConsent:
        value.smsConsent === "yes"
          ? true
          : value.smsConsent === "no"
            ? false
            : null,
    };
  } catch (err) {
    console.error("[quo] caller details from summary failed", err);
    return null;
  }
}

function merge(
  primary: CallerDetails,
  fallback: Partial<CallerDetails> | null,
): CallerDetails {
  if (!fallback) return primary;
  const out = { ...primary };
  for (const key of Object.keys(out) as Array<keyof CallerDetails>) {
    if (out[key] === null && fallback[key] !== undefined) {
      (out as Record<string, unknown>)[key] = fallback[key] ?? null;
    }
  }
  if (primary.smsConsent === null && fallback.smsConsent != null) {
    out.smsConsentAnswer =
      primary.smsConsentAnswer ??
      `Call summary: caller ${fallback.smsConsent ? "agreed to" : "declined"} text messages.`;
  }
  return out;
}

export function callerClientsEnabled(settings: unknown): boolean {
  if (!settings || typeof settings !== "object") return false;
  const raw = (settings as Record<string, unknown>).callerClients;
  return Boolean(
    raw &&
    typeof raw === "object" &&
    (raw as { enabled?: unknown }).enabled === true,
  );
}

function formatPhone(e164: string): string {
  const match = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return match ? `(${match[1]}) ${match[2]}-${match[3]}` : e164;
}

function petLine(details: CallerDetails): string | null {
  if (!details.petName) return null;
  const kind = [
    details.petBreed,
    details.petSpecies && details.petSpecies !== "other"
      ? details.petSpecies
      : null,
  ]
    .filter(Boolean)
    .join(" ");
  return `${details.petName}${kind ? ` (${kind})` : ""}`;
}

export function describeNewCallerClient(opts: {
  details: CallerDetails;
  phone: string;
  occurredAt: Date;
  summary: string[];
  clientUrl: string | null;
  possibleDuplicateName: string | null;
}): string {
  const { details } = opts;
  const consent =
    details.smsConsent === true
      ? "Yes, agreed on the call"
      : details.smsConsent === false
        ? "No, declined on the call"
        : "Not asked or unclear";
  const lines = [
    `Name: ${[details.firstName, details.lastName].filter(Boolean).join(" ")}`,
    `Phone: ${formatPhone(opts.phone)}`,
    details.email ? `Email: ${details.email}` : null,
    details.address ? `Address: ${details.address}` : null,
    petLine(details) ? `Pet: ${petLine(details)}` : null,
    details.reason ? `Reason for calling: ${details.reason}` : null,
    `OK to text: ${consent}`,
    ...(opts.summary.length
      ? [
          "",
          "Call summary:",
          ...opts.summary.slice(0, 10).map((line) => `- ${line}`),
        ]
      : []),
    "",
    "These details come from the AI phone agent and may be misheard, so check the spelling.",
    'Once you have talked with the caller, open the client and choose "Keep client" if they will use your services, or "Not using us" to remove them. Callers waiting for a decision are listed at the top of the Clients page.',
    opts.possibleDuplicateName
      ? `Possible duplicate: ${opts.possibleDuplicateName} already has this email address.`
      : null,
    opts.clientUrl ? `Open the client: ${opts.clientUrl}` : null,
  ];
  return lines.filter((line) => line !== null).join("\n");
}

function clientUrl(clientId: string): string | null {
  try {
    return `${appBaseUrl()}/clients/${clientId}`;
  } catch {
    return null;
  }
}

/**
 * Records the caller's spoken answer to "may we text you?" for one client.
 * Runs under the recipient lock that SMS sending uses.
 */
async function applySpokenSmsConsentInTransaction(
  tx: Database,
  opts: {
    practiceId: string;
    locationId: string | null;
    clientId: string;
    phone: string;
    callId: string;
    occurredAt: Date;
    details: CallerDetails;
  },
): Promise<"granted" | "revoked" | "unchanged"> {
  const { details } = opts;
  if (details.smsConsent === null) return "unchanged";
  const answer = details.smsConsentAnswer
    ? ` Caller's answer: "${details.smsConsentAnswer}".`
    : "";

  const [client] = await tx
    .select({ smsConsent: clients.smsConsent })
    .from(clients)
    .where(eq(clients.id, opts.clientId))
    .limit(1);
  if (!client) return "unchanged";

  if (details.smsConsent === false) {
    // Declining on a call only matters when texts were allowed before.
    if (!client.smsConsent) return "unchanged";
    await revokeSmsConsentAfterRecipientLockInTransaction(tx, {
      practiceId: opts.practiceId,
      phone: opts.phone,
      locationId: opts.locationId ?? undefined,
      reason: "stop",
      detail: "Caller declined text messages on a phone call.",
      evidence: {
        clientId: opts.clientId,
        locationId: opts.locationId,
        source: SMS_CALL_CONSENT.source,
        detail: `Caller declined text messages when asked by the phone agent.${answer}`,
        actorType: "client",
        provider: "quo",
        providerMessageId: opts.callId,
        eventKey: `call:quo:${opts.callId}:revoked`.slice(0, 200),
        occurredAt: opts.occurredAt,
      },
    });
    return "revoked";
  }

  // Already allowed: nothing new to record.
  if (client.smsConsent) return "unchanged";
  const inserted = await appendSmsConsentEventInTransaction(tx, {
    practiceId: opts.practiceId,
    clientId: opts.clientId,
    locationId: opts.locationId,
    destinationE164: opts.phone,
    action: "granted",
    source: SMS_CALL_CONSENT.source,
    disclosureVersion: SMS_CALL_CONSENT.version,
    disclosure: SMS_CALL_CONSENT.snapshot,
    detail: `Caller agreed to text messages when asked by the phone agent.${answer}`,
    actorType: "client",
    provider: "quo",
    providerMessageId: opts.callId,
    eventKey: `call:quo:${opts.callId}:granted`.slice(0, 200),
    occurredAt: opts.occurredAt,
  });
  if (!inserted) return "unchanged";
  await tx
    .update(clients)
    .set({
      smsConsent: true,
      smsConsentAt: opts.occurredAt,
      smsConsentSource: SMS_CALL_CONSENT.source,
      smsConsentDisclosure: SMS_CALL_CONSENT.snapshot,
    })
    .where(
      and(
        eq(clients.id, opts.clientId),
        eq(clients.practiceId, opts.practiceId),
        isNull(clients.deletedAt),
      ),
    );
  return "granted";
}

async function attachCallToExistingClientInTransaction(
  tx: Database,
  opts: {
    practiceId: string;
    locationId: string | null;
    client: { id: string; phone: string | null };
    phone: string;
    call: QuoCallSummaryForClients;
    details: CallerDetails;
  },
): Promise<"granted" | "revoked" | "unchanged"> {
  const { practiceId, client, phone, call, details } = opts;
  let clientPhone = client.phone;
  if (!normalizeE164(clientPhone)) {
    await tx
      .update(clients)
      .set({ phone: formatPhone(phone) })
      .where(
        and(eq(clients.id, client.id), eq(clients.practiceId, practiceId)),
      );
    clientPhone = phone;
  }

  if (details.petName) {
    const [samePet] = await tx
      .select({ id: patients.id })
      .from(patients)
      .where(
        and(
          eq(patients.practiceId, practiceId),
          eq(patients.clientId, client.id),
          isNull(patients.deletedAt),
          sql`lower(${patients.name}) = ${details.petName.toLowerCase()}`,
        ),
      )
      .limit(1);
    if (!samePet) {
      await tx
        .insert(patients)
        .values({
          practiceId,
          clientId: client.id,
          name: details.petName,
          species: (details.petSpecies ??
            "other") as (typeof patients.$inferInsert)["species"],
          breed: details.petBreed,
          sex: details.petSex,
          dob: details.petDob,
          externalSource: QUO_CALLER_CLIENT_SOURCE,
          externalId: `${call.callId}:pet`.slice(0, 160),
        })
        .onConflictDoNothing();
    }
  }

  await tx
    .update(communications)
    .set({ clientId: client.id })
    .where(
      and(
        eq(communications.practiceId, practiceId),
        eq(communications.dedupeKey, `quo:summary:${call.callId}`),
        isNull(communications.clientId),
      ),
    );

  // Texting consent is only recorded for the number on the client's record.
  if (normalizeE164(clientPhone) !== phone) return "unchanged";
  return applySpokenSmsConsentInTransaction(tx, {
    practiceId,
    locationId: opts.locationId,
    clientId: client.id,
    phone,
    callId: call.callId,
    occurredAt: call.occurredAt,
    details,
  });
}

async function syncInTransaction(
  tx: Database,
  call: QuoCallSummaryForClients,
  phone: string,
  getDetails: () => Promise<CallerDetails>,
): Promise<{ outcome: CallerClientOutcome; consent?: string }> {
  const candidates =
    await findMessagingLocationCandidatesForWebhookInTransaction(tx, {
      provider: "quo",
      messagingProfileId: call.phoneNumberId,
    });
  const practiceId = candidates.location?.practiceId;
  const locationId = candidates.location?.locationId ?? null;
  if (!practiceId) return { outcome: "unrouted" };

  const [practice] = await tx
    .select({ settings: practices.settings, timezone: practices.timezone })
    .from(practices)
    .where(eq(practices.id, practiceId))
    .limit(1);
  if (!callerClientsEnabled(practice?.settings)) return { outcome: "disabled" };

  // One caller at a time: the same lock SMS sends and opt-outs use, so two
  // summaries for the same number cannot both create a client.
  await acquireSmsRecipientLockInTransaction(tx, practiceId, phone);

  const phoneCondition = normalizedClientPhoneCondition(phone);
  const existing = phoneCondition
    ? await tx
        .select({ id: clients.id })
        .from(clients)
        .where(
          and(
            eq(clients.practiceId, practiceId),
            isNull(clients.deletedAt),
            phoneCondition,
          ),
        )
        .limit(2)
    : [];

  if (existing.length > 0) {
    // Consent is only recorded when exactly one client has this number.
    if (existing.length !== 1) return { outcome: "existing_client" };
    const details = await getDetails();
    const consent = await applySpokenSmsConsentInTransaction(tx, {
      practiceId,
      locationId,
      clientId: existing[0]!.id,
      phone,
      callId: call.callId,
      occurredAt: call.occurredAt,
      details,
    });
    return { outcome: "existing_client", consent };
  }

  // A client created from this number before (and since deleted by staff)
  // is not created again.
  const [earlier] = await tx
    .select({ id: clients.id })
    .from(clients)
    .where(
      and(
        eq(clients.practiceId, practiceId),
        eq(clients.externalSource, QUO_CALLER_CLIENT_SOURCE),
        eq(clients.externalId, phone),
      ),
    )
    .limit(1);
  if (earlier) return { outcome: "already_created" };

  const details = await getDetails();
  if (
    !details.firstName ||
    !(
      details.petName ||
      details.email ||
      details.petSpecies ||
      details.lastName
    )
  ) {
    return { outcome: "not_enough_details" };
  }

  let possibleDuplicateName: string | null = null;
  if (details.email) {
    const sameEmail = await tx
      .select({
        id: clients.id,
        firstName: clients.firstName,
        lastName: clients.lastName,
        phone: clients.phone,
      })
      .from(clients)
      .where(
        and(
          eq(clients.practiceId, practiceId),
          isNull(clients.deletedAt),
          sql`lower(${clients.email}) = ${details.email}`,
        ),
      )
      .limit(2);
    if (sameEmail.length === 1) {
      // A known client calling from a number not on file: never a second
      // client. Fill in what's missing on the existing record instead.
      const consent = await attachCallToExistingClientInTransaction(tx, {
        practiceId,
        locationId,
        client: sameEmail[0]!,
        phone,
        call,
        details,
      });
      return { outcome: "existing_client", consent };
    }
    if (sameEmail.length > 1) {
      possibleDuplicateName = `${sameEmail[0]!.firstName} ${sameEmail[0]!.lastName}`;
    }
  }

  const callDate = new Intl.DateTimeFormat("en-US", {
    timeZone: practice?.timezone ?? "America/New_York",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(call.occurredAt);
  const notes = [
    `Needs review: created automatically from a phone call on ${callDate}. The AI phone agent took these details, so check the spelling.`,
    details.reason ? `Reason for calling: ${details.reason}` : null,
    possibleDuplicateName
      ? `Possible duplicate of ${possibleDuplicateName} (same email).`
      : null,
  ]
    .filter(Boolean)
    .join("\n");

  const [created] = await tx
    .insert(clients)
    .values({
      practiceId,
      firstName: details.firstName,
      lastName: details.lastName ?? "(last name not given)",
      phone: formatPhone(phone),
      email: details.email,
      address: details.address,
      preferredContactMethod: "phone",
      notes,
      externalSource: QUO_CALLER_CLIENT_SOURCE,
      externalId: phone,
    })
    .onConflictDoNothing()
    .returning({ id: clients.id });
  if (!created) return { outcome: "already_created" };

  if (details.petName) {
    await tx.insert(patients).values({
      practiceId,
      clientId: created.id,
      name: details.petName,
      species: (details.petSpecies ??
        "other") as (typeof patients.$inferInsert)["species"],
      breed: details.petBreed,
      sex: details.petSex,
      dob: details.petDob,
      externalSource: QUO_CALLER_CLIENT_SOURCE,
      externalId: `${phone}:pet`,
    });
  }

  const consent = await applySpokenSmsConsentInTransaction(tx, {
    practiceId,
    locationId,
    clientId: created.id,
    phone,
    callId: call.callId,
    occurredAt: call.occurredAt,
    details,
  });

  // Link the call's inbox entry, logged before the client existed.
  await tx
    .update(communications)
    .set({ clientId: created.id })
    .where(
      and(
        eq(communications.practiceId, practiceId),
        eq(communications.dedupeKey, `quo:summary:${call.callId}`),
        isNull(communications.clientId),
      ),
    );

  const name = [details.firstName, details.lastName].filter(Boolean).join(" ");
  await queueInboxAlert({ db: tx }, practiceId, {
    subject: `New client from a phone call: ${name}`,
    content: describeNewCallerClient({
      details,
      phone,
      occurredAt: call.occurredAt,
      summary: call.summary,
      clientUrl: clientUrl(created.id),
      possibleDuplicateName,
    }),
  });
  return { outcome: "created", consent };
}

/**
 * Entry point for a completed Quo call summary. Never throws: a failure here
 * leaves the call in the inbox for staff, exactly as before.
 */
export async function syncQuoCallerToClients(
  call: QuoCallSummaryForClients,
): Promise<{ outcome: CallerClientOutcome | "failed"; consent?: string }> {
  const phone = normalizeE164(call.externalPhone);
  if (!phone) return { outcome: "unrouted" };
  let details: CallerDetails | null = null;
  const getDetails = async () => {
    if (details) return details;
    let parsed = callerDetailsFromFields(call.details);
    if (
      !parsed.firstName ||
      parsed.smsConsent === null ||
      !(parsed.petName || parsed.email)
    ) {
      parsed = merge(parsed, await callerDetailsFromSummary(call));
    }
    details = tidyCallerName(parsed);
    return details;
  };
  try {
    // The AI read (if any) happens before the transaction so no lock is held
    // while waiting on the model.
    const enabled = await withSystem(db, async (tx) => {
      const candidates =
        await findMessagingLocationCandidatesForWebhookInTransaction(tx, {
          provider: "quo",
          messagingProfileId: call.phoneNumberId,
        });
      const practiceId = candidates.location?.practiceId;
      if (!practiceId) return false;
      const [practice] = await tx
        .select({ settings: practices.settings })
        .from(practices)
        .where(eq(practices.id, practiceId))
        .limit(1);
      return callerClientsEnabled(practice?.settings);
    });
    if (!enabled) return { outcome: "disabled" };
    await getDetails();
    return await withSystem(db, (tx) =>
      syncInTransaction(tx, call, phone, getDetails),
    );
  } catch (err) {
    console.error("[quo] caller client sync failed", err);
    return { outcome: "failed" };
  }
}
