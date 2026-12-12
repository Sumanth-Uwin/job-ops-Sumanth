import type { SavedSearch, SavedSearchInput } from "@shared/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type React from "react";
import { useState } from "react";
import { toast } from "sonner";
import {
  createSavedSearch,
  deleteSavedSearch,
  getSavedSearches,
  updateSavedSearch,
} from "@/client/api/client";
import { SavedSearchForm } from "@/client/components/saved-searches/SavedSearchForm";
import { describeSavedSearch } from "@/client/components/saved-searches/saved-search-form";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";

type EditorState = { mode: "new" } | { mode: "edit"; search: SavedSearch };

const errorMessage = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

export const SavedSearchesPage: React.FC = () => {
  const queryClient = useQueryClient();
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [pendingDelete, setPendingDelete] = useState<SavedSearch | null>(null);

  const searches = useQuery({
    queryKey: ["saved-searches"],
    queryFn: async () => (await getSavedSearches()).searches,
  });

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ["saved-searches"] });

  const save = useMutation({
    mutationFn: (input: SavedSearchInput) =>
      editor?.mode === "edit"
        ? updateSavedSearch(editor.search.id, input)
        : createSavedSearch(input),
    onSuccess: async () => {
      toast.success("Saved search saved");
      setEditor(null);
      await refresh();
    },
    onError: (error) => {
      toast.error(errorMessage(error, "Could not save the search"));
    },
  });

  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      updateSavedSearch(id, { enabled }),
    onSuccess: refresh,
    onError: (error) => {
      toast.error(errorMessage(error, "Could not update the search"));
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteSavedSearch(id),
    onSuccess: async () => {
      toast.success("Saved search deleted");
      setPendingDelete(null);
      await refresh();
    },
    onError: (error) => {
      toast.error(errorMessage(error, "Could not delete the search"));
    },
  });

  const list = searches.data ?? [];

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 p-4 md:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold">Saved searches</h1>
          <p className="text-sm text-muted-foreground">
            Only newly imported jobs that match an enabled search are scored and
            processed. With no enabled search, every job is scored as before.
          </p>
        </div>
        {editor === null ? (
          <Button onClick={() => setEditor({ mode: "new" })}>
            New saved search
          </Button>
        ) : null}
      </div>

      {editor !== null ? (
        <SavedSearchForm
          key={editor.mode === "edit" ? editor.search.id : "new"}
          initial={editor.mode === "edit" ? editor.search : null}
          saving={save.isPending}
          onSubmit={(input) => save.mutate(input)}
          onCancel={() => setEditor(null)}
        />
      ) : null}

      {searches.isError ? (
        <p className="text-sm text-destructive">
          Could not load saved searches.
        </p>
      ) : null}

      {!searches.isError && list.length === 0 && !searches.isPending ? (
        <p className="text-sm text-muted-foreground">
          No saved searches yet. Create one to start filtering new jobs.
        </p>
      ) : null}

      <div className="grid gap-3">
        {list.map((search) => (
          <Card key={search.id}>
            <CardContent className="flex flex-col gap-3 p-4 md:flex-row md:items-center md:justify-between">
              <div className="min-w-0 space-y-1">
                <p className="font-medium">{search.name}</p>
                <p className="truncate text-sm text-muted-foreground">
                  {describeSavedSearch(search) || "No criteria"}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2 text-sm">
                  <Switch
                    aria-label={`Enable ${search.name}`}
                    checked={search.enabled}
                    onCheckedChange={(enabled) =>
                      toggle.mutate({ id: search.id, enabled })
                    }
                  />
                  <span>{search.enabled ? "Enabled" : "Paused"}</span>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setEditor({ mode: "edit", search })}
                >
                  Edit
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setPendingDelete(search)}
                >
                  Delete
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this saved search?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDelete
                ? `"${pendingDelete.name}" and its match history will be removed. Jobs stay in your list.`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingDelete) remove.mutate(pendingDelete.id);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
