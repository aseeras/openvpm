import { z } from "zod";
import type { AgentVpmBridge, VpmAction } from "@/lib/agent/tool-kit";
import type { TRPCContext } from "./trpc";

/**
 * Lets the clinic assistant use the VPM app's own actions (its tRPC
 * procedures) as the signed-in staff member. Calls run inside the agent
 * run's tenant transaction, through the procedures' own middleware, so
 * roles, the viewer read-only rule, validation and the audit log apply.
 */

/** Areas that are not clinic work: accounts, keys, billing plans, the client portal. */
const BLOCKED_AREAS = new Set([
  "admin",
  "agent",
  "apiKeys",
  "auth",
  "data",
  "migrationArchive",
  "portal",
  "portalSignIn",
  "portalTelehealth",
  "subscription",
  "webhooks",
]);

/**
 * Changes the assistant never makes: deleting or merging records, keys and
 * tokens, and practice settings (which lock the practice row the assistant
 * run already holds).
 */
const BLOCKED_CHANGE = /(^|\.)(delete|remove|purge|destroy|merge|rotate|revoke|erase|wipe)/i;

export function vpmActionAllowed(path: string, kind: VpmAction["kind"]): boolean {
  const area = path.split(".")[0] ?? "";
  if (BLOCKED_AREAS.has(area)) return false;
  if (kind === "change") {
    if (area === "settings") return false;
    if (BLOCKED_CHANGE.test(path)) return false;
  }
  return true;
}

type ProcedureLike = {
  _def?: { type?: string; inputs?: unknown[] };
};

function inputSchema(inputs: unknown[] | undefined): unknown {
  const parser = inputs?.[0];
  if (!parser || typeof parser !== "object") return undefined;
  try {
    return z.toJSONSchema(parser as z.ZodType, { io: "input", unrepresentable: "any" });
  } catch {
    return undefined;
  }
}

/** Every action the assistant may use, from a router's procedures. */
export function vpmActions(router: { _def: { procedures: Record<string, unknown> } }): VpmAction[] {
  const actions: VpmAction[] = [];
  for (const [path, value] of Object.entries(router._def.procedures)) {
    const def = (value as ProcedureLike)._def;
    const kind = def?.type === "query" ? "read" : def?.type === "mutation" ? "change" : null;
    if (!kind || !vpmActionAllowed(path, kind)) continue;
    actions.push({ path, kind, input: inputSchema(def?.inputs) });
  }
  return actions.sort((a, b) => a.path.localeCompare(b.path));
}

let cachedActions: VpmAction[] | null = null;

async function loadRouter() {
  // Imported when first used: the app router includes the agent router.
  const { appRouter } = await import("./routers/_app");
  return appRouter;
}

export function vpmBridge(ctx: {
  db: TRPCContext["db"];
  session: TRPCContext["session"];
  ip?: string | null;
}): AgentVpmBridge {
  return {
    async actions() {
      if (!cachedActions) cachedActions = vpmActions(await loadRouter());
      return cachedActions;
    },
    async call(path, input) {
      const router = await loadRouter();
      const caller = router.createCaller({
        db: ctx.db,
        session: ctx.session,
        ip: ctx.ip ?? null,
        portalSessionToken: null,
        requestOrigin: null,
        requestUrlOrigin: null,
      });
      let target: unknown = caller;
      for (const part of path.split(".")) {
        target = (target as Record<string, unknown> | undefined)?.[part];
      }
      if (typeof target !== "function") throw new Error(`No VPM action named ${path}.`);
      return (target as (input: unknown) => Promise<unknown>)(input);
    },
  };
}
