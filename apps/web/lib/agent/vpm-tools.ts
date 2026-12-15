import { z } from "zod";
import type { AgentTool, VpmAction } from "./tool-kit";

/**
 * The VPM app's own actions as assistant tools, so a staff member can ask
 * the assistant (on the Apple Watch) for anything the app does: find the
 * action, then read or change. Actions run as the signed-in staff member
 * through the app's tRPC procedures, so their roles, validation, audit log
 * and tenant isolation all apply. Changes are write tools: they run only
 * after the clinician approves (the watch's Yes button).
 */

/** Keeps tool results small enough for the model. */
const MAX_RESULT_CHARS = 12_000;
const MAX_SCHEMA_CHARS = 2_500;

export function trimResult(value: unknown): unknown {
  if (value === undefined) return { ok: true };
  let text: string;
  try {
    text = JSON.stringify(value);
  } catch {
    return { ok: true };
  }
  if (text === undefined) return { ok: true };
  if (text.length <= MAX_RESULT_CHARS) return value;
  return {
    truncated: true,
    note: "The result was long; this is its start. Ask for something narrower (a filter, a date, a name) for the rest.",
    start: text.slice(0, MAX_RESULT_CHARS),
  };
}

function words(text: string): string[] {
  return text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1);
}

/** Actions whose path best matches the query, best first. */
export function searchVpmActions(actions: VpmAction[], query: string, limit = 8): VpmAction[] {
  const wanted = words(query).map((w) => w.replace(/s$/, ""));
  if (wanted.length === 0) return [];
  const scored = actions
    .map((action) => {
      const have = words(action.path).map((w) => w.replace(/s$/, ""));
      let score = 0;
      for (const w of wanted) {
        if (have.includes(w)) score += 3;
        else if (have.some((h) => h.startsWith(w) || w.startsWith(h))) score += 1;
      }
      return { action, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.action.path.localeCompare(b.action.path));
  return scored.slice(0, limit).map((s) => s.action);
}

function schemaText(input: unknown): unknown {
  if (input === undefined) return "none";
  const text = JSON.stringify(input);
  return text.length <= MAX_SCHEMA_CHARS ? input : `${text.slice(0, MAX_SCHEMA_CHARS)}…`;
}

const findActions: AgentTool = {
  name: "vpm_find_actions",
  description:
    "Find actions of the VPM app (everything staff can do in it: clients, patients, the schedule, visits and records, messages, billing and invoices, inventory, reminders, holistic workups, nutrition, exercises, treatment plans, check-ins and more) when no dedicated tool fits. Search with a few words such as 'reschedule appointment', 'client update phone', 'invoice create', 'unread messages'. Returns each action's name, whether it reads or changes data, and its input schema. Leave query empty to list every action name.",
  inputSchema: {
    type: "object",
    properties: { query: { type: "string" } },
  },
  zod: z.object({ query: z.string().max(200).optional() }),
  readOnly: true,
  requiresStaffUser: true,
  requiresVpm: true,
  async execute(args, ctx) {
    const { query } = this.zod.parse(args) as { query?: string };
    const actions = (await ctx.vpm?.actions()) ?? [];
    if (!query?.trim()) {
      return { actions: actions.map((a) => `${a.path} (${a.kind})`) };
    }
    const matches = searchVpmActions(actions, query);
    if (matches.length === 0) {
      const areas = [...new Set(actions.map((a) => a.path.split(".")[0]))];
      return { matches: [], note: "Nothing matched. Try other words, or one of these areas.", areas };
    }
    return {
      matches: matches.map((a) => ({ action: a.path, kind: a.kind, input: schemaText(a.input) })),
    };
  },
};

const actionInput = z.object({
  action: z.string().min(3).max(120),
  input: z.unknown().optional(),
});

async function runAction(
  kind: VpmAction["kind"],
  args: unknown,
  ctx: Parameters<AgentTool["execute"]>[1],
): Promise<unknown> {
  const { action, input } = actionInput.parse(args);
  const actions = (await ctx.vpm?.actions()) ?? [];
  const found = actions.find((a) => a.path === action);
  if (!found) return { error: `No VPM action named ${action}. Use vpm_find_actions.` };
  if (found.kind !== kind) {
    return {
      error:
        kind === "read"
          ? `${action} changes data: use vpm_change.`
          : `${action} only reads data: use vpm_read.`,
    };
  }
  try {
    return trimResult(await ctx.vpm!.call(action, input));
  } catch (error) {
    const message = error instanceof Error ? error.message : "The action failed.";
    return { error: message.slice(0, 1_000) };
  }
}

const readAction: AgentTool = {
  name: "vpm_read",
  description:
    "Run a VPM app action that reads data (kind 'read' from vpm_find_actions) with its input, as the signed-in staff member.",
  inputSchema: {
    type: "object",
    properties: { action: { type: "string" }, input: {} },
    required: ["action"],
  },
  zod: actionInput,
  readOnly: true,
  requiresStaffUser: true,
  requiresVpm: true,
  execute: (args, ctx) => runAction("read", args, ctx),
};

const changeAction: AgentTool = {
  name: "vpm_change",
  description:
    "Run a VPM app action that changes data (kind 'change' from vpm_find_actions) with its input, as the signed-in staff member. Read first to get the right ids. Say exactly what will change.",
  inputSchema: {
    type: "object",
    properties: { action: { type: "string" }, input: {} },
    required: ["action"],
  },
  zod: actionInput,
  readOnly: false,
  // Never offered to API-key runs (it needs a signed-in staff member); the
  // scopes are a second lock should that change.
  requiredApiScopes: ["appointments:write", "records:write"],
  requiresStaffUser: true,
  requiresVpm: true,
  execute: (args, ctx) => runAction("change", args, ctx),
};

export const VPM_TOOLS: AgentTool[] = [findActions, readAction, changeAction];
