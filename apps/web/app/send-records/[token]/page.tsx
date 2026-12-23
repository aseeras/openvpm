import type { Metadata } from "next";
import { headers } from "next/headers";
import { FileText, ShieldCheck } from "lucide-react";
import { rateLimit } from "@/lib/rate-limit";
import { clientIpFromRequest } from "@/lib/request-ip";
import {
  findRecordsRequest,
  recordRecordsRequestOpen,
} from "@/lib/records/records-release-access";
import { EXTERNAL_RECORD_ACCEPT } from "@/lib/records/store-external-record";
import { PATIENT_DOCUMENT_MAX_MB } from "@/lib/upload-limits";
import { RecordsUploadForm } from "./upload-form";

/**
 * No-login page behind a records-request email: the previous clinic sees
 * the owner's signed authorization and uploads files into the pet's chart.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Send medical records",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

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
        This upload link is no longer available
      </h1>
      <p className="mt-3 text-sm text-gray-600">
        It may have expired or been stopped by the clinic. Please contact the
        clinic that sent it for a new link.
      </p>
    </main>
  );
}

export default async function SendRecordsPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const requestHeaders = await headers();
  const limited = await rateLimit({
    key: `send-records-page:ip:${clientIpFromRequest({
      headers: {
        "x-forwarded-for": requestHeaders.get("x-forwarded-for") ?? undefined,
        "x-real-ip": requestHeaders.get("x-real-ip") ?? undefined,
      },
    })}`,
    limit: 60,
    windowMs: 60 * 60 * 1000,
  });
  if (!limited.success) return <Unavailable />;

  const request = await findRecordsRequest(token);
  if (!request) return <Unavailable />;
  await recordRecordsRequestOpen(request.id);

  const tz = request.practiceTimezone;
  const owner = [request.clientFirstName, request.clientLastName]
    .filter(Boolean)
    .join(" ");
  const species = request.patientSpecies
    ? request.patientSpecies.charAt(0).toUpperCase() +
      request.patientSpecies.slice(1)
    : null;

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-10">
      <div className="mx-auto max-w-2xl">
        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <p className="text-sm font-medium text-teal-700">
            {request.practiceName}
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-gray-900">
            Records request for {request.patientName}
          </h1>
          <p className="mt-2 text-sm text-gray-600">
            {[
              species,
              request.patientBreed,
              request.patientDob
                ? `Born ${formatDate(request.patientDob, tz)}`
                : null,
              owner ? `Owner: ${owner}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <p className="mt-4 text-sm text-gray-700">
            {request.practiceName} asks {request.recipientName} for a copy of{" "}
            {request.patientName}&apos;s records: exam and visit notes, vaccine
            history, lab results, medications, and X-rays or other imaging.
          </p>
          {request.message ? (
            <p className="mt-4 whitespace-pre-line rounded-lg border-l-4 border-teal-600 bg-gray-50 px-4 py-3 text-sm text-gray-800">
              {request.message}
            </p>
          ) : null}

          <div className="mt-5 flex items-start gap-3 rounded-lg border border-gray-200 px-4 py-3">
            <FileText className="mt-0.5 h-5 w-5 shrink-0 text-gray-400" aria-hidden="true" />
            <div className="text-sm">
              <p className="font-medium text-gray-900">
                Owner&apos;s signed authorization
              </p>
              <p className="text-gray-600">
                Signed by {request.consentSignerName ?? owner} on{" "}
                {formatDate(request.consentSignedAt, tz)}.{" "}
                <a
                  href={`/api/send-records/${encodeURIComponent(token)}/authorization`}
                  rel="noreferrer"
                  className="font-medium text-teal-700 underline"
                >
                  Download PDF
                </a>
              </p>
            </div>
          </div>

          <RecordsUploadForm
            token={token}
            accept={EXTERNAL_RECORD_ACCEPT}
            maxMb={PATIENT_DOCUMENT_MAX_MB}
            alreadyUploaded={request.uploaded.map((file) => file.fileName)}
          />

          <p className="mt-6 flex items-start gap-2 text-xs text-gray-500">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Files go securely and only to {request.practiceName}. This link
              works until {formatDate(request.expiresAt, tz)}.
              {request.practicePhone || request.practiceEmail
                ? ` Questions? Contact ${request.practiceName}${request.practicePhone ? ` at ${request.practicePhone}` : ""}${request.practiceEmail ? `${request.practicePhone ? " or" : " at"} ${request.practiceEmail}` : ""}.`
                : ""}
            </span>
          </p>
        </div>
      </div>
    </main>
  );
}
