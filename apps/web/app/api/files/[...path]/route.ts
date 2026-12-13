import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@openpims/db/client";
import { files, practices, users } from "@openpims/db";
import { and, eq, isNull } from "drizzle-orm";
import {
  findActiveStoredFile,
  readStoredFileBody,
} from "@/lib/stored-file-read";
import { withSystem } from "@/lib/tenant-db";
import { hasBlankConfiguredNextAuthSecret } from "@/lib/auth-secret";
import {
  contentDispositionForFile,
  isAllowedUploadCategory,
} from "@/lib/upload-security";

export const dynamic = "force-dynamic";

function objectKeyFromPath(path: string[]): string | null {
  const decoded: string[] = [];

  for (const segment of path) {
    let value: string;
    try {
      value = decodeURIComponent(segment);
    } catch {
      return null;
    }

    if (!value || value.includes("/") || value.includes("\\")) {
      return null;
    }

    decoded.push(value);
  }

  if (decoded.length !== 3) {
    return null;
  }

  return decoded.join("/");
}

/**
 * Same-origin file proxy. Uploaded objects live in a PRIVATE R2/S3 bucket, so
 * the raw storage URL can't be loaded by an <img> tag (it 401s). This streams
 * the object through the app instead.
 *
 * Access model, keyed off the object path `{practiceId}/{category}/{file}`:
 *  - `branding/*` (logos) is PUBLIC — logos must render in emails and the
 *    unauthenticated client portal, and contain nothing sensitive.
 *  - everything else (patient-photos, documents, lab-results) is tenant-private:
 *    the caller must be signed in and belong to the owning practice.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path } = await params;
  const key = objectKeyFromPath(path);
  if (!key) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const [practiceId, category] = key.split("/");
  if (!practiceId || !category || !isAllowedUploadCategory(category)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const isPublic = category === "branding";
  if (!isPublic) {
    if (hasBlankConfiguredNextAuthSecret()) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const session = await getServerSession(authOptions);
    if (!session?.user || session.user.practiceId !== practiceId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const [activeUser] = await withSystem(db, (tx) =>
      tx
        .select({ id: users.id })
        .from(users)
        .innerJoin(
          practices,
          and(eq(practices.id, users.practiceId), isNull(practices.deletedAt)),
        )
        .where(
          and(
            eq(users.id, session.user.id),
            eq(users.practiceId, practiceId),
            isNull(users.deletedAt),
          ),
        )
        .limit(1),
    );
    if (!activeUser) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
  }

  const metadata = await findActiveStoredFile(
    practiceId,
    and(eq(files.fileKey, key), eq(files.category, category))!,
  );
  if (!metadata) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (isPublic && !metadata.mimeType?.toLowerCase().startsWith("image/")) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const obj = await readStoredFileBody(practiceId, key, metadata);
  if (obj.status !== "available") {
    const definitiveMissing = obj.status === "missing";
    return NextResponse.json(
      {
        error: definitiveMissing ? "Not found" : "File temporarily unavailable",
      },
      { status: definitiveMissing ? 404 : 503 },
    );
  }
  if (isPublic && !obj.contentType?.toLowerCase().startsWith("image/")) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return new NextResponse(Buffer.from(obj.body), {
    headers: {
      "Content-Type": obj.contentType ?? "application/octet-stream",
      "Content-Disposition": contentDispositionForFile({
        filename: metadata.fileName,
        contentType: obj.contentType,
        isPublic,
      }),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": isPublic
        ? "public, max-age=86400"
        : "private, max-age=3600",
    },
  });
}
