"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronRight, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";

/** Only admins can delete or restore clients (matches the server). */
export function canDeleteClientRole(role?: string | null): boolean {
  return role === "admin";
}

function petList(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function useClientListRefresh() {
  const utils = trpc.useUtils();
  return () =>
    Promise.all([
      utils.clients.list.invalidate(),
      utils.clients.listDeleted.invalidate(),
      utils.clients.callersToReview.invalidate(),
      utils.clients.getById.invalidate(),
      utils.patients.list.invalidate(),
    ]);
}

/** "Delete client" with a confirm step, shown to admins on the client page. */
export function DeleteClientSection({
  clientId,
  name,
  petNames,
}: {
  clientId: string;
  name: string;
  petNames: string[];
}) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const refresh = useClientListRefresh();
  const [confirming, setConfirming] = useState(false);
  // Undo runs from the toast after this page has closed, so call the API
  // directly rather than through a hook tied to this component.
  const undo = async () => {
    try {
      await utils.client.clients.restore.mutate({ id: clientId });
      toast.success(`${name} restored`);
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not restore");
    }
  };
  const remove = trpc.clients.delete.useMutation({
    onSuccess: async () => {
      toast.success(`${name} deleted`, {
        duration: 10_000,
        action: {
          label: "Undo",
          onClick: () => void undo(),
        },
      });
      await refresh();
      router.push("/clients");
    },
    onError: (err) => {
      setConfirming(false);
      toast.error(err.message);
    },
  });

  return (
    <div
      data-testid="delete-client"
      className="mt-6 rounded-lg border border-destructive/40 bg-card p-6"
    >
      <h3 className="font-heading text-lg font-semibold">Delete client</h3>
      {confirming ? (
        <div className="mt-2 flex flex-col gap-3">
          <p className="text-sm">
            Delete {name}
            {petNames.length ? ` and ${petList(petNames)}` : ""}? They will
            disappear from your client and patient lists. Nothing is erased:
            an admin can restore them from Deleted clients at the bottom of
            the Clients page.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate({ id: clientId, includePets: true })
              }
              className="gap-2"
            >
              <Trash2 className="h-4 w-4" />
              {remove.isPending ? "Deleting..." : "Yes, delete"}
            </Button>
            <Button
              variant="ghost"
              disabled={remove.isPending}
              onClick={() => setConfirming(false)}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">
            Remove this client and their pets from your lists. Clients with
            visit records, scheduled visits, or open invoices can&apos;t be
            deleted.
          </p>
          <Button
            variant="outline"
            onClick={() => setConfirming(true)}
            className="shrink-0 gap-2 text-destructive hover:text-destructive"
          >
            <Trash2 className="h-4 w-4" />
            Delete client
          </Button>
        </div>
      )}
    </div>
  );
}

/** Admin-only list of deleted clients with a Restore button. */
export function DeletedClientsPanel() {
  const [open, setOpen] = useState(false);
  const refresh = useClientListRefresh();
  const { data, isLoading } = trpc.clients.listDeleted.useQuery(undefined, {
    enabled: open,
  });
  const restore = trpc.clients.restore.useMutation({
    onSuccess: async (result) => {
      toast.success(
        result.petsRestored
          ? `Client and ${result.petsRestored} pet${result.petsRestored === 1 ? "" : "s"} restored`
          : "Client restored",
      );
      await refresh();
    },
    onError: (err) => toast.error(err.message),
  });

  return (
    <div data-testid="deleted-clients" className="mt-8">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex min-h-11 items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground"
        aria-expanded={open}
      >
        {open ? (
          <ChevronDown className="h-4 w-4" />
        ) : (
          <ChevronRight className="h-4 w-4" />
        )}
        Deleted clients
      </button>
      {open ? (
        <div className="mt-2 rounded-lg border border-border bg-card">
          {isLoading ? (
            <p className="p-4 text-sm text-muted-foreground">Loading...</p>
          ) : !data?.length ? (
            <p className="p-4 text-sm text-muted-foreground">
              No deleted clients.
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {data.map((client) => (
                <li
                  key={client.id}
                  className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 text-sm">
                    <p className="truncate font-medium">
                      {client.firstName} {client.lastName}
                    </p>
                    <p className="truncate text-muted-foreground">
                      {[client.phone, client.email].filter(Boolean).join(" · ") ||
                        "No contact on file"}
                      {client.deletedAt
                        ? ` · deleted ${new Date(client.deletedAt).toLocaleDateString()}`
                        : ""}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={restore.isPending}
                    onClick={() => restore.mutate({ id: client.id })}
                    className="shrink-0 gap-2"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Restore
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
