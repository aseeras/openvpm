"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  emptyEkoFindings,
  type EkoMurmurStatus,
  type EkoReportFindings,
} from "@/lib/records/eko-report";

/**
 * Reads an imported Eko Vet+ PDF with AI and shows the findings as an
 * editable form. Nothing reaches the chart until a veterinarian checks the
 * values and presses "Add to chart".
 */
export function EkoFindingsReview({
  patientId,
  fileId,
  fileName,
  canSave,
  onDone,
}: {
  patientId: string;
  fileId: string;
  fileName: string;
  canSave: boolean;
  onDone?: () => void;
}) {
  const utils = trpc.useUtils();
  const [findings, setFindings] = useState<EkoReportFindings | null>(null);
  const [nameMismatch, setNameMismatch] = useState(false);
  const [addProblem, setAddProblem] = useState(false);
  const [saved, setSaved] = useState(false);

  const read = trpc.cardiology.readEkoReport.useMutation({
    onSuccess: (result) => {
      setFindings(result.findings);
      setNameMismatch(result.nameMismatch);
    },
  });
  const save = trpc.cardiology.saveEkoFindings.useMutation({
    onSuccess: async () => {
      setSaved(true);
      toast.success("Stethoscope findings added to the chart");
      await Promise.all([
        utils.records.listPatientFiles.invalidate({ patientId }),
        utils.vitals.listByPatient.invalidate(),
        utils.records.listProblems.invalidate({ patientId }),
      ]);
      onDone?.();
    },
    onError: (error) => toast.error(error.message),
  });

  // Read once per report. (React's development mode runs this twice; a
  // production build reads once.)
  useEffect(() => {
    read.mutate({ patientId, fileId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId, fileId]);

  function update<K extends keyof EkoReportFindings>(key: K, value: EkoReportFindings[K]) {
    setFindings((current) => ({ ...(current ?? emptyEkoFindings()), [key]: value }));
  }

  if (saved) {
    return (
      <p className="flex items-center gap-2 rounded-md bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
        <CheckCircle2 className="h-4 w-4" />
        Added to the chart: heart rate and findings are in Vitals
        {addProblem ? ", and the murmur is on the problem list" : ""}.
      </p>
    );
  }

  if (read.isPending) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        Reading {fileName} with AI…
      </p>
    );
  }

  const form = findings ?? (read.isError ? emptyEkoFindings() : null);
  if (!form) return null;

  return (
    <div className="space-y-3" data-testid="eko-findings-review">
      {read.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {read.error.message} You can enter the findings by hand below.
        </p>
      ) : (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Sparkles className="h-3.5 w-3.5" />
          AI draft from {fileName}. Check every value against the report
          before adding it to the chart.
        </p>
      )}
      {nameMismatch && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          The report is for &quot;{form.patientNameOnReport}&quot;. Make sure it
          belongs to this patient.
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="space-y-1 text-xs font-medium">
          <span className="block">Recorded on</span>
          <Input
            type="date"
            value={form.recordedOn ?? ""}
            onChange={(e) => update("recordedOn", e.target.value || null)}
          />
        </label>
        <label className="space-y-1 text-xs font-medium">
          <span className="block">Heart rate (bpm)</span>
          <Input
            type="number"
            inputMode="numeric"
            min={1}
            max={400}
            value={form.heartRateBpm ?? ""}
            onChange={(e) =>
              update("heartRateBpm", e.target.value ? Math.round(Number(e.target.value)) : null)
            }
          />
        </label>
        <label className="space-y-1 text-xs font-medium">
          <span className="block">Murmur</span>
          <select
            aria-label="Murmur"
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
            value={form.murmur ?? ""}
            onChange={(e) => {
              const value = (e.target.value || null) as EkoMurmurStatus | null;
              update("murmur", value);
              if (value !== "detected") setAddProblem(false);
            }}
          >
            <option value="">Not stated</option>
            <option value="detected">Heard</option>
            <option value="not_detected">Not heard</option>
            <option value="unclear">Unclear</option>
          </select>
        </label>
        {form.murmur && form.murmur !== "not_detected" && (
          <label className="space-y-1 text-xs font-medium">
            <span className="block">Murmur grade</span>
            <select
              aria-label="Murmur grade"
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={form.murmurGrade ?? ""}
              onChange={(e) => update("murmurGrade", e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">Not stated</option>
              {["I", "II", "III", "IV", "V", "VI"].map((roman, index) => (
                <option key={roman} value={index + 1}>
                  {roman}/VI
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="space-y-1 text-xs font-medium sm:col-span-2">
          <span className="block">Murmur timing and location</span>
          <Input
            value={form.murmurDetail}
            maxLength={500}
            onChange={(e) => update("murmurDetail", e.target.value)}
          />
        </label>
      </div>
      <label className="block space-y-1 text-xs font-medium">
        <span className="block">AI result on the report (for example CANINEBEAT)</span>
        <Input value={form.aiResult} maxLength={500} onChange={(e) => update("aiResult", e.target.value)} />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-xs font-medium">
          <span className="block">Rhythm</span>
          <Input value={form.rhythm} maxLength={500} onChange={(e) => update("rhythm", e.target.value)} />
        </label>
        <label className="space-y-1 text-xs font-medium">
          <span className="block">Recording sites</span>
          <Input
            value={form.recordingSites}
            maxLength={500}
            onChange={(e) => update("recordingSites", e.target.value)}
          />
        </label>
      </div>
      <label className="block space-y-1 text-xs font-medium">
        <span className="block">Other findings</span>
        <Input
          value={form.otherFindings}
          maxLength={500}
          onChange={(e) => update("otherFindings", e.target.value)}
        />
      </label>
      {canSave ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={addProblem}
              disabled={form.murmur !== "detected"}
              onChange={(e) => setAddProblem(e.target.checked)}
            />
            Add the murmur to the problem list
          </label>
          <Button
            type="button"
            size="sm"
            disabled={save.isPending}
            onClick={() =>
              save.mutate({
                patientId,
                fileId,
                findings: form,
                addMurmurToProblemList: addProblem,
              })
            }
          >
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Add to chart
          </Button>
        </div>
      ) : (
        <p className="border-t border-border pt-3 text-xs text-muted-foreground">
          The report is saved in Documents. A veterinarian reviews these
          findings and adds them to the chart.
        </p>
      )}
    </div>
  );
}
