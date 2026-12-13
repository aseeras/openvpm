import type { Metadata } from "next";
import { headers } from "next/headers";
import { Download, FileText, ShieldCheck } from "lucide-react";
import { rateLimit } from "@/lib/rate-limit";
import { clientIpFromRequest } from "@/lib/request-ip";
import {
  findSharedRecords,
  recordSharedRecordsOpen,
} from "@/lib/records/records-release-access";

/**
 * No-login page behind a records-release email. Lists exactly the files
 * staff chose; each downloads through the token-checked API route.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Shared medical records",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

function formatBytes(bytes: number | null): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(value: Date | string | null, timeZone?: string | null) {
  if (!value) return "";
  const date = typeof value === "string" ? new Date(`${value}T12:00:00Z`) : value;
  return date.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: timeZone?.trim() || undefined,
  });
}

function Unavailable() {
  return (
    <main className="mx-auto max-w-xl px-4 py-16 text-center">
      <h1 className="text-xl font-semibold text-gray-900">
        This records link is no longer available
      </h1>
      <p className="mt-3 text-sm text-gray-600">
        It may have expired or been stopped by the clinic. Please contact the
        clinic that sent it for a new link.
      </p>
    </main>
  );
}

export default async function SharedRecordsPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const requestHeaders = await headers();
  const limited = await rateLimit({
    key: `shared-records-page:ip:${clientIpFromRequest({
      headers: {
        "x-forwarded-for": requestHeaders.get("x-forwarded-for") ?? undefined,
        "x-real-ip": requestHeaders.get("x-real-ip") ?? undefined,
      },
    })}`,
    limit: 60,
    windowMs: 60 * 60 * 1000,
  });
  if (!limited.success) return <Unavailable />;

  const shared = await findSharedRecords(token);
  if (!shared) return <Unavailable />;
  await recordSharedRecordsOpen(shared.id);

  const owner = [shared.clientFirstName, shared.clientLastName]
    .filter(Boolean)
    .join(" ");
  const tz = shared.practiceTimezone;

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-10">
      <div className="mx-auto max-w-2xl">
        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <p className="text-sm font-medium text-teal-700">
            {shared.practiceName}
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-gray-900">
            Medical records for {shared.patientName}
          </h1>
          <p className="mt-2 text-sm text-gray-600">
            {[
              shared.patientSpecies.charAt(0).toUpperCase() +
                shared.patientSpecies.slice(1),
              shared.patientBreed,
            ]
              .filter(Boolean)
              .join(" · ")}
            {owner ? ` · Owner: ${owner}` : ""}
          </p>
          <p className="mt-4 text-sm text-gray-700">
            Shared with {shared.recipientName} on{" "}
            {formatDate(shared.createdAt, tz)}, with the owner&apos;s signed
            permission.
          </p>
          {shared.message ? (
            <p className="mt-4 whitespace-pre-line rounded-lg border-l-4 border-teal-600 bg-gray-50 px-4 py-3 text-sm text-gray-800">
              {shared.message}
            </p>
          ) : null}

          <h2 className="mt-6 text-sm font-semibold text-gray-900">
            Files ({shared.files.length})
          </h2>
          {shared.files.length === 0 ? (
            <p className="mt-2 text-sm text-gray-600">
              These files are no longer available. Please contact the clinic.
            </p>
          ) : (
            <ul className="mt-2 divide-y divide-gray-100 rounded-lg border border-gray-200">
              {shared.files.map((file) => (
                <li
                  key={file.id}
                  className="flex items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <FileText
                      className="h-5 w-5 shrink-0 text-gray-400"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-gray-900">
                        {file.fileName}
                      </p>
                      <p className="text-xs text-gray-500">
                        {[
                          formatDate(file.documentDate ?? file.createdAt, tz),
                          formatBytes(file.fileSizeBytes),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                  </div>
                  <a
                    href={`/api/shared-records/${encodeURIComponent(token)}/${file.id}`}
                    rel="noreferrer"
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-teal-600/30 px-3 py-1.5 text-sm font-medium text-teal-700 hover:bg-teal-50"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    Download
                  </a>
                </li>
              ))}
            </ul>
          )}

          <p className="mt-6 flex items-start gap-2 text-xs text-gray-500">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              This link works until {formatDate(shared.expiresAt, tz)}. It
              contains private medical information, so please don&apos;t
              forward it.
              {shared.practicePhone || shared.practiceEmail
                ? ` Questions? Contact ${shared.practiceName}${shared.practicePhone ? ` at ${shared.practicePhone}` : ""}${shared.practiceEmail ? `${shared.practicePhone ? " or" : " at"} ${shared.practiceEmail}` : ""}.`
                : ""}
            </span>
          </p>
        </div>
      </div>
    </main>
  );
}
