"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { ArrowLeft, Loader2, Utensils } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { DogNutritionCard } from "@/components/nutrition/dog-nutrition-card";
import { PORTAL_RECORD_SOURCE_PREFIX } from "@/lib/records/file-kinds";
import { CLIENT_UPLOAD_TIMEOUT_MS, fetchWithClientTimeout } from "@/lib/client-fetch";

const CLINICAL_ROLES = new Set(["admin", "veterinarian", "technician"]);

async function uploadFoodPhoto(patientId: string, file: File): Promise<boolean> {
  const body = new FormData();
  body.append("file", file);
  body.append("category", "documents");
  body.append("purpose", "food");
  body.append("patientId", patientId);
  const response = await fetchWithClientTimeout(
    "/api/upload",
    { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body },
    CLIENT_UPLOAD_TIMEOUT_MS,
  );
  return response.ok;
}

export default function PatientNutritionPage() {
  const params = useParams<{ id: string }>();
  const patientId = params.id;
  const { data: session, status } = useSession();
  const allowed = CLINICAL_ROLES.has(session?.user?.role ?? "");
  const utils = trpc.useUtils();

  const patient = trpc.patients.getById.useQuery(
    { id: patientId },
    { enabled: !!patientId && allowed },
  );
  const facts = trpc.nutrition.facts.useQuery(
    { patientId },
    { enabled: !!patientId && allowed },
  );
  const readFoodPhoto = trpc.nutrition.readFoodPhoto.useMutation();

  if (status === "loading" || (allowed && (patient.isLoading || facts.isLoading))) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading...
      </p>
    );
  }
  if (!allowed) {
    return (
      <p className="text-sm text-muted-foreground">
        Only veterinarians, technicians and admins can use the nutrition guide.
      </p>
    );
  }
  if (!patient.data || !facts.data) {
    return (
      <p className="text-sm text-red-700">
        {patient.error?.message ?? facts.error?.message ?? "Patient not found."}
      </p>
    );
  }

  const p = patient.data;
  const latest = p.weights[0];
  const formatDate = (d: string | Date) =>
    new Date(d).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });

  return (
    <div className="mx-auto max-w-3xl">
      <Button variant="ghost" size="sm" asChild className="mb-4">
        <Link href={`/patients/${encodeURIComponent(patientId)}`}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to patient
        </Link>
      </Button>

      <h2 className="flex items-center gap-2 font-heading text-xl font-semibold">
        <Utensils className="h-5 w-5 text-primary" />
        Nutrition
      </h2>
      <p className="mb-6 text-sm text-muted-foreground">
        {p.name}
        {p.breed ? ` · ${p.breed}` : ""}
      </p>

      {p.species !== "canine" ? (
        <p className="text-sm text-muted-foreground">
          The feeding guide is for dogs for now.
        </p>
      ) : (
        <DogNutritionCard
          petId={p.id}
          petName={p.name}
          sex={p.sex}
          dob={p.dob}
          latestWeight={
            latest ? { weightKg: String(latest.weightKg), recordedAt: latest.recordedAt } : null
          }
          bodyCondition={facts.data.bodyCondition}
          allergies={p.allergies.map((a) => ({ id: a.id, allergen: a.allergen }))}
          practiceName={facts.data.practiceName}
          practicePhone={facts.data.practicePhone}
          formatDate={formatDate}
          readPhoto={(input) => readFoodPhoto.mutateAsync({ patientId: p.id, ...input })}
          savePhoto={async (file) => {
            const ok = await uploadFoodPhoto(p.id, file);
            if (ok) {
              await Promise.all([
                utils.nutrition.facts.invalidate({ patientId }),
                utils.records.listPatientFiles.invalidate({ patientId }),
              ]);
            }
            return ok;
          }}
          savedPhotos={facts.data.foodPhotos.map((photo) => ({
            id: photo.id,
            fileName: photo.fileName,
            fileUrl: photo.fileUrl,
            createdAt: photo.createdAt,
            fromOwner: !!photo.source?.startsWith(PORTAL_RECORD_SOURCE_PREFIX),
          }))}
        />
      )}
    </div>
  );
}
