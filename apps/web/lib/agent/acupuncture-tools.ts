import { z } from "zod";
import { lookupPoint, lookupTutorial, mentionedPoints, pictureKey } from "@/lib/acupuncture-map/lookup";
import type { AgentTool, AgentToolContext } from "./tool-kit";

/**
 * Acupuncture map lookups for the assistant (and so for Siri and the smart
 * glasses). They read only the map's own cited reference data, never the
 * chart, and are offered to the same roles that can open the map.
 */

const MAP_ROLES = new Set(["admin", "veterinarian"]);

function assertMapRole(ctx: AgentToolContext) {
  if (!ctx.staffUser || !MAP_ROLES.has(ctx.staffUser.role)) {
    throw new Error("The acupuncture map is for veterinarians and admins.");
  }
}

const SIZES = ["toy", "small", "medium", "large", "giant"] as const;
const AGES = ["young", "adult", "senior"] as const;

export const LOOKUP_ACUPUNCTURE_POINT = "lookup_acupuncture_point";

const lookupAcupuncturePoint: AgentTool = {
  name: LOOKUP_ACUPUNCTURE_POINT,
  description:
    "Look up a canine acupuncture point on the clinic's acupuncture map: where it is, needling depth, traditional actions and the published source. " +
    "Use it for any question about where a point is or how deep to needle, and answer only from its result, naming the source briefly " +
    "(for example 'per Jia 2023'). If locationCited is false, say the location is not yet checked against a cited source. " +
    "If depth.mm is present give it in millimetres; otherwise give the depth in cun and, if roughMmForSize is present, say it is a rough range. " +
    "Mention a pregnancy caution when pregnancyCaution is true. Never guess a location the tool did not return.",
  inputSchema: {
    type: "object",
    properties: {
      point: {
        type: "string",
        description:
          "The point as asked: a code like 'ST-36', a spoken form like 'stomach 36', or a name like 'Zu San Li' or 'Bai Hui'.",
      },
      elbowToCarpusCm: {
        type: "number",
        description: "The dog's elbow-to-carpus length in cm, if given (12 cun), to turn depth into millimetres.",
      },
      size: { type: "string", enum: [...SIZES], description: "The dog's size, if mentioned." },
    },
    required: ["point"],
  },
  zod: z.object({
    point: z.string().trim().min(1).max(120),
    elbowToCarpusCm: z.number().positive().max(60).optional(),
    size: z.enum(SIZES).optional(),
  }),
  readOnly: true,
  requiresStaffUser: true,
  async execute(args, ctx) {
    assertMapRole(ctx);
    const input = lookupAcupuncturePoint.zod.parse(args) as {
      point: string;
      elbowToCarpusCm?: number;
      size?: (typeof SIZES)[number];
    };
    return lookupPoint(input.point, { elbowToCarpusCm: input.elbowToCarpusCm, size: input.size });
  },
};

export const GET_ACUPUNCTURE_TUTORIAL = "get_acupuncture_tutorial";

const getAcupunctureTutorial: AgentTool = {
  name: GET_ACUPUNCTURE_TUTORIAL,
  description:
    "Get one of the acupuncture map's cited tutorials (thoracolumbar IVDD, cervical disc/neck pain, osteoarthritis, nausea and vomiting, " +
    "fear and stress, seizure support) for a dog: steps, the point plan, safety notes and sources. " +
    "Answer only from its result. Read steps in order, keep each short, and name the source. These are acupuncture protocols only: " +
    "do not suggest drugs. If the result uses default choices (usedDefaults), say which, so the vet can ask for another.",
  inputSchema: {
    type: "object",
    properties: {
      tutorial: {
        type: "string",
        description: "The condition as asked, for example 'IVDD', 'hip arthritis', 'car sickness', 'neck pain'.",
      },
      size: { type: "string", enum: [...SIZES] },
      age: { type: "string", enum: [...AGES] },
      elbowToCarpusCm: { type: "number", description: "Elbow-to-carpus length in cm, if given." },
    },
    required: ["tutorial"],
  },
  zod: z.object({
    tutorial: z.string().trim().min(1).max(200),
    size: z.enum(SIZES).optional(),
    age: z.enum(AGES).optional(),
    elbowToCarpusCm: z.number().positive().max(60).optional(),
  }),
  readOnly: true,
  requiresStaffUser: true,
  async execute(args, ctx) {
    assertMapRole(ctx);
    const input = getAcupunctureTutorial.zod.parse(args) as {
      tutorial: string;
      size?: (typeof SIZES)[number];
      age?: (typeof AGES)[number];
      elbowToCarpusCm?: number;
    };
    return lookupTutorial(input.tutorial, input);
  },
};

export const ACUPUNCTURE_TOOLS: AgentTool[] = [lookupAcupuncturePoint, getAcupunctureTutorial];

type ToolCallRecord = { name: string; result?: unknown; error?: string };

/**
 * The lens picture for an answer, as a picture key (see `pictureKey`):
 * a treatment plan the assistant fetched shows all of its points; otherwise
 * the points it looked up; otherwise any points the answer names. Null when
 * the answer is not about any drawn point.
 */
export function answerPicture(toolCalls: ReadonlyArray<ToolCallRecord>, answer = ""): string | null {
  const planCodes: string[] = [];
  const lookedUp: string[] = [];
  for (const call of toolCalls) {
    if (call.error) continue;
    if (call.name === GET_ACUPUNCTURE_TUTORIAL) {
      const result = call.result as { found?: boolean; plan?: Array<{ points?: unknown }> } | undefined;
      if (result?.found !== true) continue;
      for (const item of result.plan ?? []) {
        if (Array.isArray(item.points)) planCodes.push(...item.points.filter((c): c is string => typeof c === "string"));
      }
    } else if (call.name === LOOKUP_ACUPUNCTURE_POINT) {
      const result = call.result as { found?: boolean; code?: unknown; notDrawn?: boolean } | undefined;
      if (result?.found === true && typeof result.code === "string" && !result.notDrawn) lookedUp.push(result.code);
    }
  }
  return pictureKey(planCodes) ?? pictureKey(lookedUp) ?? pictureKey(mentionedPoints(answer));
}
