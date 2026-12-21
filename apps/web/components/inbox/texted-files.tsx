"use client";

import { useState } from "react";
import { Check, FileText, Loader2, Paperclip } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";

/**
 * Photos and files an owner texted in, shown under their text message, with
 * one step to add each to the right pet's chart.
 */
export function TextedFiles({
  clientId,
  communicationId,
  canMutate,
}: {
  clientId: string;
  communicationId: string;
  canMutate: boolean;
}) {
  const { data } = trpc.textedFiles.byClient.useQuery(
    { clientId },
    { staleTime: 30_000 },
  );
  const attachments =
    data?.files.filter((file) => file.communicationId === communicationId) ??
    [];
  if (attachments.length === 0) return null;

  return (
    <div className="mt-2 space-y-2" data-testid="texted-files">
      {attachments.map((file) => (
        <TextedFile
          key={file.id}
          clientId={clientId}
          file={file}
          pets={data?.pets ?? []}
          canMutate={canMutate}
        />
      ))}
    </div>
  );
}

function TextedFile({
  clientId,
  file,
  pets,
  canMutate,
}: {
  clientId: string;
  file: {
    id: string;
    fileName: string;
    fileUrl: string;
    mimeType: string | null;
    onChart: boolean;
    patientId: string | null;
    patientName: string | null;
  };
  pets: { id: string; name: string }[];
  canMutate: boolean;
}) {
  const utils = trpc.useUtils();
  const [patientId, setPatientId] = useState(
    pets.length === 1 ? pets[0]!.id : "",
  );
  const addToChart = trpc.textedFiles.addToChart.useMutation({
    onSuccess: async () => {
      const pet = pets.find((p) => p.id === patientId);
      toast.success(`Added to ${pet?.name ?? "the pet"}'s chart`);
      await utils.textedFiles.byClient.invalidate({ clientId });
    },
    onError: (error) => toast.error(error.message),
  });
  const isImage = file.mimeType?.startsWith("image/") ?? false;

  return (
    <div className="rounded-md border bg-background p-2 text-foreground">
      <a
        href={file.fileUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="block"
      >
        {isImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={file.fileUrl}
            alt={file.fileName}
            className="max-h-48 w-auto rounded"
          />
        ) : (
          <span className="flex items-center gap-1.5 text-sm underline">
            <FileText className="h-4 w-4" />
            {file.fileName}
          </span>
        )}
      </a>
      {file.onChart ? (
        <p className="mt-1.5 flex items-center gap-1 text-xs text-muted-foreground">
          <Check className="h-3 w-3" />
          {file.patientId ? (
            <a href={`/patients/${file.patientId}`} className="underline">
              On {file.patientName}&apos;s chart
            </a>
          ) : (
            "On the pet's chart"
          )}
        </p>
      ) : !canMutate ? (
        <p className="mt-1.5 flex items-center gap-1 text-xs text-muted-foreground">
          <Paperclip className="h-3 w-3" />
          Not on a chart yet
        </p>
      ) : pets.length === 0 ? (
        <p className="mt-1.5 text-xs text-muted-foreground">
          Add a pet for this client to file it on a chart.
        </p>
      ) : (
        <div className="mt-1.5 flex items-center gap-1.5">
          <select
            aria-label="Pet"
            value={patientId}
            onChange={(event) => setPatientId(event.target.value)}
            className="h-8 rounded-md border bg-background px-2 text-xs"
          >
            {pets.length > 1 ? <option value="">Pick a pet</option> : null}
            {pets.map((pet) => (
              <option key={pet.id} value={pet.id}>
                {pet.name}
              </option>
            ))}
          </select>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 text-xs"
            disabled={!patientId || addToChart.isPending}
            onClick={() => addToChart.mutate({ fileId: file.id, patientId })}
          >
            {addToChart.isPending ? (
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            ) : null}
            Add to chart
          </Button>
        </div>
      )}
    </div>
  );
}
