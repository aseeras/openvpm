import { describe, expect, it } from "vitest";
import { searchVpmActions, trimResult, VPM_TOOLS } from "../vpm-tools";
import { vpmActionAllowed, vpmActions } from "@/server/agent-vpm-bridge";
import { appRouter } from "@/server/routers/_app";
import { AGENT_TOOLS } from "../tools";
import type { VpmAction } from "../tool-kit";

describe("VPM actions for the assistant", () => {
  const actions = vpmActions(appRouter);

  it("offers the app's clinic actions with input schemas", () => {
    const paths = actions.map((a) => a.path);
    expect(paths).toContain("patients.getById");
    expect(paths).toContain("appointments.reschedule");
    expect(actions.find((a) => a.path === "appointments.reschedule")?.kind).toBe("change");
    expect(actions.find((a) => a.path === "appointments.list")?.kind).toBe("read");
    expect(actions.find((a) => a.path === "appointments.reschedule")?.input).toBeTruthy();
    expect(actions.length).toBeGreaterThan(100);
  });

  it("leaves out accounts, keys, the portal, settings changes, deletes and merges", () => {
    const paths = actions.map((a) => a.path);
    expect(paths.some((p) => /^(admin|apiKeys|auth|portal|subscription|agent)\./.test(p))).toBe(false);
    expect(paths).not.toContain("patients.merge");
    expect(paths).not.toContain("appointments.delete");
    expect(vpmActionAllowed("settings.update", "change")).toBe(false);
    expect(vpmActionAllowed("settings.get", "read")).toBe(true);
    expect(vpmActionAllowed("clients.update", "change")).toBe(true);
  });

  it("finds actions from a few words", () => {
    const sample: VpmAction[] = [
      { path: "appointments.reschedule", kind: "change" },
      { path: "clients.update", kind: "change" },
      { path: "patients.list", kind: "read" },
    ];
    expect(searchVpmActions(sample, "reschedule appointment")[0]?.path).toBe("appointments.reschedule");
    expect(searchVpmActions(sample, "list patients")[0]?.path).toBe("patients.list");
    expect(searchVpmActions(sample, "")).toEqual([]);
  });

  it("keeps long results short", () => {
    const big = { rows: "x".repeat(20_000) };
    const trimmed = trimResult(big) as { truncated?: boolean; start?: string };
    expect(trimmed.truncated).toBe(true);
    expect(trimmed.start?.length).toBe(12_000);
    expect(trimResult(undefined)).toEqual({ ok: true });
  });

  it("changes are write tools that need approval, and only runs with the bridge get them", () => {
    const change = VPM_TOOLS.find((t) => t.name === "vpm_change");
    expect(change?.readOnly).toBe(false);
    expect(VPM_TOOLS.every((t) => t.requiresVpm && t.requiresStaffUser)).toBe(true);
    expect(AGENT_TOOLS.map((t) => t.name)).toEqual(expect.arrayContaining(["find_patient", "vpm_find_actions"]));
  });
});
