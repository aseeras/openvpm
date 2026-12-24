"use client";

import { Leaf } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import {
  HERBAL_CONFIRMATION_LABEL,
  HERBAL_FORMULA_SUGGESTIONS,
  HERBAL_ONLY_NOTICE,
  checkHerbalPrescription,
  findVisitInjectable,
  isKnownHerbalFormula,
} from "@/lib/records/herbal-prescriptions";

export const HERBAL_FORMULA_DATALIST_ID = "herbal-formula-suggestions";

/** Suggestion list for the herbal formula name input. */
export function HerbalFormulaDatalist() {
  return (
    <datalist id={HERBAL_FORMULA_DATALIST_ID}>
      {HERBAL_FORMULA_SUGGESTIONS.map((name) => (
        <option key={name} value={name} />
      ))}
    </datalist>
  );
}

export function herbalPrescriptionReady(
  medicationName: string,
  herbalConfirmed: boolean,
  onVisit = false,
): boolean {
  return checkHerbalPrescription({ medicationName, herbalConfirmed, onVisit })
    .ok;
}

/**
 * Shown in the prescription form when the practice prescribes herbs only:
 * the policy notice, a drug-name refusal, or the herbal confirmation box for
 * products that are not on the classical formula list.
 */
export function HerbalPrescriptionGuard({
  medicationName,
  herbalConfirmed,
  onConfirmChange,
  onVisit = false,
}: {
  medicationName: string;
  herbalConfirmed: boolean;
  onConfirmChange: (confirmed: boolean) => void;
  /** True when this entry is recorded on a visit. */
  onVisit?: boolean;
}) {
  const name = medicationName.trim();
  const check = name
    ? checkHerbalPrescription({ medicationName: name, herbalConfirmed, onVisit })
    : null;
  const injectable = name ? findVisitInjectable(name) : null;
  const drug = check && !check.ok && check.reason === "drug" ? check.drug : null;
  const known = name ? isKnownHerbalFormula(name) : false;

  return (
    <div className="space-y-2">
      <p className="flex items-start gap-2 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
        <Leaf className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>{HERBAL_ONLY_NOTICE}</span>
      </p>
      {drug ? (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          &quot;{drug}&quot; looks like a drug. Only herbal formulas and
          supplements can be prescribed here.
        </p>
      ) : injectable ? (
        onVisit ? (
          <p className="text-xs text-emerald-800">
            {injectable} can be recorded as given during this visit.
          </p>
        ) : (
          <p
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {injectable} can only be recorded on a visit, as given during
            that visit.
          </p>
        )
      ) : known ? (
        <p className="text-xs text-emerald-800">
          Recognized herbal formula.
        </p>
      ) : name.length >= 2 ? (
        <label className="flex items-start gap-2 rounded-md border border-border px-3 py-2 text-sm">
          <Checkbox
            checked={herbalConfirmed}
            onChange={(event) => onConfirmChange(event.currentTarget.checked)}
            className="mt-0.5"
          />
          <span>{HERBAL_CONFIRMATION_LABEL}</span>
        </label>
      ) : null}
    </div>
  );
}
