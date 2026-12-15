"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, PhoneIncoming, UserX } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";

/** Roles that may keep or remove a phone caller (matches the server). */
export function canDecideCallerRole(role?: string | null): boolean {
  return role === "admin" || role === "veterinarian" || role === "front_desk";
}

function CallerDecisionButtons({
  clientId,
  name,
  onDone,
  compact = false,
}: {
  clientId: string;
  name: string;
  onDone?: (decision: "kept" | "removed") => void;
  compact?: boolean;
}) {
  const utils = trpc.useUtils();
  const [confirmRemove, setConfirmRemove] = useState(false);
  const refresh = async () => {
    await Promise.all([
      utils.clients.callersToReview.invalidate(),
      utils.clients.list.invalidate(),
      utils.clients.getById.invalidate({ id: clientId }),
    ]);
  };
  const keep = trpc.clients.keepCaller.useMutation({
    onSuccess: async () => {
      toast.success(`${name} kept as a client`);
      await refresh();
      onDone?.("kept");
    },
    onError: (err) => toast.error(err.message),
  });
  const remove = trpc.clients.removeCaller.useMutation({
    onSuccess: async () => {
      toast.success(`${name} removed`);
      await refresh();
      onDone?.("removed");
    },
    onError: (err) => {
      setConfirmRemove(false);
      toast.error(err.message);
    },
  });
  const busy = keep.isPending || remove.isPending;
  const size = compact ? "sm" : "default";

  if (confirmRemove) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm">
          Remove {name}
          {compact ? "" : " and the pet they told us about"}? They won&apos;t
          be added again if they call back; you can add them by hand.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="destructive"
            size={size}
            disabled={busy}
            onClick={() => remove.mutate({ id: clientId })}
            className="gap-2"
          >
            <UserX className="h-4 w-4" />
            {remove.isPending ? "Removing..." : "Yes, remove"}
          </Button>
          <Button
            variant="ghost"
            size={size}
            disabled={busy}
            onClick={() => setConfirmRemove(false)}
          >
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Button
        size={size}
        disabled={busy}
        onClick={() => keep.mutate({ id: clientId })}
        className="gap-2"
      >
        <Check className="h-4 w-4" />
        {keep.isPending ? "Saving..." : "Keep client"}
      </Button>
      <Button
        variant="outline"
        size={size}
        disabled={busy}
        onClick={() => setConfirmRemove(true)}
        className="gap-2"
      >
        <UserX className="h-4 w-4" />
        Not using us
      </Button>
    </div>
  );
}

/** Shown on a client the phone assistant added, until staff decide. */
export function CallerDecisionBanner({
  clientId,
  name,
  canDecide,
}: {
  clientId: string;
  name: string;
  canDecide: boolean;
}) {
  const router = useRouter();
  return (
    <div
      data-testid="caller-decision"
      className="mb-6 rounded-lg border border-amber-300 bg-amber-50 p-5 text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100"
    >
      <div className="flex items-start gap-3">
        <PhoneIncoming className="mt-0.5 h-5 w-5 shrink-0" />
        <div className="min-w-0 flex-1">
          <h3 className="font-heading text-base font-semibold">
            New caller: will they use our services?
          </h3>
          <p className="mt-1 text-sm">
            The phone assistant added {name} from a call. After you talk with
            them, keep them as a client or remove them if they are not going
            to use us. Details were taken by the AI agent, so check the
            spelling.
          </p>
          <div className="mt-4">
            {canDecide ? (
              <CallerDecisionButtons
                clientId={clientId}
                name={name}
                onDone={(decision) => {
                  if (decision === "removed") router.push("/clients");
                }}
              />
            ) : (
              <p className="text-sm">
                The veterinarian or front desk will decide.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** List of callers waiting for a decision, at the top of the Clients page. */
export function CallersToReviewPanel({ canDecide }: { canDecide: boolean }) {
  const router = useRouter();
  const { data } = trpc.clients.callersToReview.useQuery();
  if (!data || data.length === 0) return null;

  return (
    <section
      data-testid="callers-to-review"
      className="mt-6 rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100"
    >
      <div className="flex items-center gap-2">
        <PhoneIncoming className="h-5 w-5" />
        <h3 className="font-heading text-base font-semibold">
          New callers to follow up ({data.length})
        </h3>
      </div>
      <p className="mt-1 text-sm">
        The phone assistant added these callers. Once you have talked with
        them, keep the ones who will use our services and remove the rest.
      </p>
      <ul className="mt-4 space-y-3">
        {data.map((caller) => {
          const name = `${caller.firstName} ${caller.lastName}`;
          const pets = caller.pets
            .map((pet) =>
              pet.species && pet.species !== "other"
                ? `${pet.name} (${pet.species === "canine" ? "dog" : pet.species === "feline" ? "cat" : pet.species})`
                : pet.name,
            )
            .join(", ");
          return (
            <li
              key={caller.id}
              className="flex flex-col gap-3 rounded-md border border-amber-200 bg-background p-3 text-foreground dark:border-amber-800 sm:flex-row sm:items-center sm:justify-between"
            >
              <button
                type="button"
                onClick={() => router.push(`/clients/${caller.id}`)}
                className="min-w-0 text-left"
              >
                <span className="block font-medium underline-offset-2 hover:underline">
                  {name}
                </span>
                <span className="block text-sm text-muted-foreground">
                  {[caller.phone, pets ? `Pet: ${pets}` : null]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {caller.reason ? (
                  <span className="block text-sm text-muted-foreground">
                    Called about: {caller.reason}
                  </span>
                ) : null}
              </button>
              {canDecide ? (
                <div className="shrink-0">
                  <CallerDecisionButtons
                    clientId={caller.id}
                    name={name}
                    compact
                  />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
