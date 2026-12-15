import { NextRequest, NextResponse } from "next/server";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { appRouter } from "@/server/routers/_app";
import { createTRPCContext } from "@/server/trpc";
import { readJsonRequestBody } from "@/lib/request-json";
import { AGENT_INSTRUCTION_MAX_LENGTH } from "@/lib/agent/policy";
import { spokenAnswer } from "@/lib/agent/spoken";
import { WRITES_DISABLED_ERROR } from "@/lib/agent/runner";
import {
  WATCH_NO_STORE,
  watchError,
  watchFailure,
  watchRequestAllowed,
} from "@/lib/watch/route-helpers";

/**
 * The staff Apple Watch app's assistant: the same clinic assistant as the
 * Ask button in the web app (same tools, roles, feature gate and rate
 * limits), as a conversation with follow-up questions. Answers are written
 * for a small screen and reading aloud. A change the assistant wants to
 * make comes back as `needsApproval`, and the watch runs it again with
 * `approved: true` only after the staff member taps Yes, just as the web
 * assistant's "Allow this change" button does.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 90;

const turn = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(AGENT_INSTRUCTION_MAX_LENGTH),
});

const body = z.object({
  question: z.string().trim().min(1).max(AGENT_INSTRUCTION_MAX_LENGTH),
  /** Earlier turns of this conversation, oldest first. */
  history: z.array(turn).max(20).optional(),
  context: z
    .object({
      patientId: z.string().guid().optional(),
      appointmentId: z.string().guid().optional(),
    })
    .optional(),
  /** The staff member tapped Yes to the change proposed in the last answer. */
  approved: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  if (!watchRequestAllowed(req)) return watchError("This request isn't allowed.", 403);
  const parsed = await readJsonRequestBody(req);
  const input = parsed.ok ? body.safeParse(parsed.data) : null;
  if (!input?.success) return watchError("I didn't catch a question.", 400);

  try {
    const ctx = await createTRPCContext({ req });
    if (!ctx.session?.user) {
      return watchError("Open ZenPaws VPM on your iPhone and sign in.", 401);
    }
    const approved = input.data.approved === true;
    const result = await appRouter.createCaller(ctx).agent.run({
      instruction: input.data.question,
      allowWrites: approved,
      history: input.data.history,
      watch: true,
      context: input.data.context,
    });
    const needsApproval =
      !approved && result.toolCalls.some((call) => call.error === WRITES_DISABLED_ERROR);
    return NextResponse.json(
      {
        answer: spokenAnswer(result.text) || "I don't have an answer for that.",
        ...(needsApproval ? { needsApproval } : {}),
      },
      { headers: WATCH_NO_STORE },
    );
  } catch (error) {
    if (error instanceof TRPCError && error.code === "PRECONDITION_FAILED") {
      return watchError("The assistant isn't available right now.", 503);
    }
    if (error instanceof TRPCError && error.code === "FORBIDDEN") {
      return watchError("Your login can't use the assistant.", 403);
    }
    return watchFailure(error, "ask");
  }
}
