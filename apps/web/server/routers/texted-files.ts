import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { createRouter, protectedProcedure, requireRole } from "../trpc";
import { clients, communications, files, patients } from "@openpims/db";
import {
  TEXTED_FILE_SOURCE_PREFIX,
  textedFileSource,
} from "@/lib/records/file-kinds";

const inboxStaffProcedure = protectedProcedure.use(
  requireRole("admin", "veterinarian", "technician", "front_desk"),
);

/**
 * Photos and files an owner texted to the practice number. A text names a
 * phone number, not a pet, so each file is saved against its text message
 * first. Staff then add it to the right pet's chart from the Inbox.
 */
export const textedFilesRouter = createRouter({
  /** Texted files in one client's conversation, and the client's pets. */
  byClient: protectedProcedure
    .input(z.object({ clientId: z.string().guid() }))
    .query(async ({ ctx, input }) => {
      const [client] = await ctx.db
        .select({ id: clients.id })
        .from(clients)
        .where(
          and(
            eq(clients.id, input.clientId),
            eq(clients.practiceId, ctx.practiceId),
            isNull(clients.deletedAt),
          ),
        )
        .limit(1);
      if (!client) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Client not found" });
      }

      const [messages, pets] = await Promise.all([
        ctx.db
          .select({ id: communications.id })
          .from(communications)
          .where(
            and(
              eq(communications.practiceId, ctx.practiceId),
              eq(communications.clientId, input.clientId),
              eq(communications.direction, "inbound"),
              eq(communications.channel, "sms"),
              isNull(communications.deletedAt),
            ),
          ),
        ctx.db
          .select({ id: patients.id, name: patients.name })
          .from(patients)
          .where(
            and(
              eq(patients.practiceId, ctx.practiceId),
              eq(patients.clientId, input.clientId),
              isNull(patients.deletedAt),
            ),
          )
          .orderBy(asc(patients.name)),
      ]);
      if (messages.length === 0) return { pets, files: [] };

      const rows = await ctx.db
        .select({
          id: files.id,
          source: files.source,
          fileName: files.fileName,
          fileUrl: files.fileUrl,
          mimeType: files.mimeType,
          entityType: files.entityType,
          patientId: files.patientId,
          patientName: patients.name,
        })
        .from(files)
        .leftJoin(
          patients,
          and(
            eq(patients.id, files.patientId),
            eq(patients.practiceId, ctx.practiceId),
          ),
        )
        .where(
          and(
            eq(files.practiceId, ctx.practiceId),
            inArray(
              files.source,
              messages.map((message) => textedFileSource(message.id)),
            ),
            eq(files.storageStatus, "available"),
            isNull(files.deletedAt),
          ),
        )
        .orderBy(asc(files.fileName));

      return {
        pets,
        files: rows.map((row) => ({
          id: row.id,
          communicationId: row.source!.slice(TEXTED_FILE_SOURCE_PREFIX.length),
          fileName: row.fileName,
          fileUrl: row.fileUrl,
          mimeType: row.mimeType,
          onChart: row.entityType === "patient",
          patientId: row.entityType === "patient" ? row.patientId : null,
          patientName: row.entityType === "patient" ? row.patientName : null,
        })),
      };
    }),

  /** File a texted photo or document on one of the sender's pets. */
  addToChart: inboxStaffProcedure
    .input(
      z.object({ fileId: z.string().guid(), patientId: z.string().guid() }),
    )
    .mutation(async ({ ctx, input }) => {
      const [file] = await ctx.db
        .select({
          id: files.id,
          entityType: files.entityType,
          entityId: files.entityId,
        })
        .from(files)
        .where(
          and(
            eq(files.id, input.fileId),
            eq(files.practiceId, ctx.practiceId),
            isNull(files.deletedAt),
          ),
        )
        .limit(1);
      if (
        !file ||
        file.entityType !== "communication" ||
        !file.entityId
      ) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "That file is not waiting to be added to a chart.",
        });
      }

      // The pet must belong to the client who sent the text.
      const [match] = await ctx.db
        .select({ patientId: patients.id })
        .from(communications)
        .innerJoin(
          patients,
          and(
            eq(patients.clientId, communications.clientId),
            eq(patients.practiceId, ctx.practiceId),
            eq(patients.id, input.patientId),
            isNull(patients.deletedAt),
          ),
        )
        .where(
          and(
            eq(communications.id, file.entityId),
            eq(communications.practiceId, ctx.practiceId),
            isNull(communications.deletedAt),
          ),
        )
        .limit(1);
      if (!match) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Pick one of this client's pets.",
        });
      }

      const [updated] = await ctx.db
        .update(files)
        .set({
          entityType: "patient",
          entityId: input.patientId,
          patientId: input.patientId,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(files.id, file.id),
            eq(files.practiceId, ctx.practiceId),
            eq(files.entityType, "communication"),
            eq(files.source, textedFileSource(file.entityId)),
          ),
        )
        .returning({ id: files.id });
      if (!updated) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "This file was just added to a chart.",
        });
      }
      return { id: updated.id, patientId: input.patientId };
    }),
});
