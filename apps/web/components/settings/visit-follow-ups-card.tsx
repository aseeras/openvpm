"use client";

import { useState } from "react";
import { toast } from "sonner";
import { HeartHandshake, Loader2, Save } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  CHECK_IN_DAYS_RANGE,
  REBOOK_WEEKS_RANGE,
  REVIEW_DAYS_RANGE,
  VISIT_FOLLOW_UP_TYPES_MAX_LENGTH,
  VISIT_FOLLOW_UP_URL_MAX_LENGTH,
  type VisitFollowUpMode,
  type VisitFollowUpSettings,
} from "@/lib/visit-follow-ups/settings";

type Editable = Omit<VisitFollowUpSettings, "since">;

const MODES: Array<{
  value: VisitFollowUpMode;
  label: string;
  help: string;
}> = [
  { value: "off", label: "Off", help: "No follow-ups are sent." },
  {
    value: "draft",
    label: "Draft in the Inbox",
    help: "Each follow-up waits in the client's Inbox conversation; staff tap Send or Discard.",
  },
  {
    value: "live",
    label: "Send automatically",
    help: "Check-ins and rebook reminders go out on their own. Review requests go out on their own only when the owner's reply to the check-in sounds happy; otherwise they wait as drafts.",
  },
];

function NumberField({
  id,
  value,
  range,
  onChange,
}: {
  id: string;
  value: number;
  range: { min: number; max: number };
  onChange: (value: number) => void;
}) {
  return (
    <Input
      id={id}
      type="number"
      inputMode="numeric"
      className="w-20"
      min={range.min}
      max={range.max}
      value={value}
      onChange={(event) => {
        const next = Number(event.target.value);
        if (Number.isInteger(next)) {
          onChange(Math.min(range.max, Math.max(range.min, next)));
        }
      }}
    />
  );
}

/**
 * Admin settings for automatic follow-ups after a finished visit: a
 * check-in, a rebook reminder for chosen visit types, and a review request.
 */
export function VisitFollowUpsCard() {
  const utils = trpc.useUtils();
  const { data, isLoading, error } = trpc.visitFollowUps.getSettings.useQuery(
    undefined,
    { retry: false },
  );
  const [draft, setDraft] = useState<Editable | null>(null);
  const save = trpc.visitFollowUps.updateSettings.useMutation({
    onSuccess: async (saved) => {
      setDraft(null);
      await utils.visitFollowUps.getSettings.invalidate();
      toast.success(
        saved.mode === "off"
          ? "Visit follow-ups are off"
          : "Visit follow-ups saved",
      );
    },
    onError: (mutationError) => toast.error(mutationError.message),
  });

  // Only admins can see or change this.
  if (error) return null;
  if (isLoading || !data) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading visit follow-ups…
      </div>
    );
  }

  const current: Editable = draft ?? {
    mode: data.mode,
    checkIn: data.checkIn,
    rebook: data.rebook,
    review: data.review,
  };
  const update = (patch: Partial<Editable>) =>
    setDraft({ ...current, ...patch });

  return (
    <div className="space-y-4 rounded-lg border border-border bg-card p-4 sm:p-5">
      <div>
        <p className="flex items-center gap-2 font-medium">
          <HeartHandshake className="h-4 w-4" /> Visit follow-ups
        </p>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          After a visit is checked out, the owner gets a check-in, a reminder
          to book the next session, and a request for a review. Texts go to
          owners who agreed to texts; everyone else with an email gets an
          email. Messages go out between 10 AM and 7 PM clinic time, only for
          visits finished after you turn this on, never for pets marked
          deceased, and never for names marked (demo) or (test).
        </p>
      </div>

      {current.mode !== "off" && !data.textingEnabled ? (
        <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          Outgoing texting isn&apos;t active yet, so text follow-ups will
          fail. Email follow-ups still work.
        </p>
      ) : null}
      {current.mode === "live" &&
      current.review.enabled &&
      !data.aiConfigured ? (
        <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          AI isn&apos;t set up on this server, so every review request will
          wait as a draft for staff to send.
        </p>
      ) : null}

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Mode</legend>
        {MODES.map((mode) => (
          <label key={mode.value} className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="visit-follow-ups-mode"
              className="mt-1"
              checked={current.mode === mode.value}
              onChange={() => update({ mode: mode.value })}
            />
            <span>
              <span className="font-medium">{mode.label}</span>
              <span className="text-muted-foreground"> · {mode.help}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <div className="space-y-2 rounded-md border border-border p-3">
        <label className="flex items-center gap-2 text-sm font-medium">
          <Checkbox
            checked={current.checkIn.enabled}
            onChange={(event) =>
              update({
                checkIn: { ...current.checkIn, enabled: event.target.checked },
              })
            }
          />
          Check-in
        </label>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <NumberField
            id="follow-up-check-in-days"
            value={current.checkIn.daysAfter}
            range={CHECK_IN_DAYS_RANGE}
            onChange={(daysAfter) =>
              update({ checkIn: { ...current.checkIn, daysAfter } })
            }
          />
          days after the visit: &quot;How is Bear doing? Just reply here with
          any questions.&quot;
        </div>
      </div>

      <div className="space-y-2 rounded-md border border-border p-3">
        <label className="flex items-center gap-2 text-sm font-medium">
          <Checkbox
            checked={current.rebook.enabled}
            onChange={(event) =>
              update({
                rebook: { ...current.rebook, enabled: event.target.checked },
              })
            }
          />
          Rebook reminder
        </label>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <NumberField
            id="follow-up-rebook-weeks"
            value={current.rebook.weeksAfter}
            range={REBOOK_WEEKS_RANGE}
            onChange={(weeksAfter) =>
              update({ rebook: { ...current.rebook, weeksAfter } })
            }
          />
          weeks after the visit, unless the pet already has another visit
          booked.
        </div>
        <div className="space-y-1">
          <label htmlFor="follow-up-rebook-types" className="text-xs">
            Only for visit types whose name includes (separate with commas)
          </label>
          <Input
            id="follow-up-rebook-types"
            value={current.rebook.visitTypes}
            maxLength={VISIT_FOLLOW_UP_TYPES_MAX_LENGTH}
            placeholder="acupuncture"
            onChange={(event) =>
              update({
                rebook: { ...current.rebook, visitTypes: event.target.value },
              })
            }
          />
        </div>
      </div>

      <div className="space-y-2 rounded-md border border-border p-3">
        <label className="flex items-center gap-2 text-sm font-medium">
          <Checkbox
            checked={current.review.enabled}
            onChange={(event) =>
              update({
                review: { ...current.review, enabled: event.target.checked },
              })
            }
          />
          Review request
        </label>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <NumberField
            id="follow-up-review-days"
            value={current.review.daysAfter}
            range={REVIEW_DAYS_RANGE}
            onChange={(daysAfter) =>
              update({ review: { ...current.review, daysAfter } })
            }
          />
          days after the visit, at most once a year per client.
        </div>
        <div className="space-y-1">
          <label htmlFor="follow-up-review-url" className="text-xs">
            Review link (for example your Google review link)
          </label>
          <Input
            id="follow-up-review-url"
            type="url"
            value={current.review.url}
            maxLength={VISIT_FOLLOW_UP_URL_MAX_LENGTH}
            placeholder="https://g.page/r/…/review"
            onChange={(event) =>
              update({ review: { ...current.review, url: event.target.value } })
            }
          />
        </div>
      </div>

      <Button
        disabled={save.isPending || !draft}
        onClick={() => save.mutate(current)}
      >
        {save.isPending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Save className="h-4 w-4" />
        )}
        Save
      </Button>
    </div>
  );
}
