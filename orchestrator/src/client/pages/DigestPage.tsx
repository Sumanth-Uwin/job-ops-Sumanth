import { useMutation, useQuery } from "@tanstack/react-query";
import type React from "react";
import { useState } from "react";
import { toast } from "sonner";
import { getDigest, saveDigest } from "@/client/api/client";
import { Button } from "@/components/ui/button";

const WINDOWS: Array<{ hours: number; label: string }> = [
  { hours: 24, label: "Last 24 hours" },
  { hours: 72, label: "Last 3 days" },
  { hours: 168, label: "Last 7 days" },
];

export const DigestPage: React.FC = () => {
  const [hours, setHours] = useState(24);

  const digest = useQuery({
    queryKey: ["digest", hours],
    queryFn: () => getDigest(hours),
  });

  const save = useMutation({
    mutationFn: () => saveDigest(hours),
    onSuccess: (result) => {
      toast.success(`Saved ${result.count} jobs to ${result.path}`);
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Save failed");
    },
  });

  const data = digest.data;

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Daily digest</h1>
          <p className="text-sm text-muted-foreground">
            New jobs discovered by the pipeline, with apply links.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {WINDOWS.map((window) => (
            <Button
              key={window.hours}
              variant={window.hours === hours ? "default" : "outline"}
              size="sm"
              onClick={() => setHours(window.hours)}
            >
              {window.label}
            </Button>
          ))}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => save.mutate()}
            disabled={save.isPending}
          >
            Save Markdown
          </Button>
        </div>
      </header>

      {digest.isLoading && <p className="text-sm">Loading digest…</p>}
      {digest.isError && (
        <p className="text-sm text-destructive">Could not load the digest.</p>
      )}

      {data && (
        <>
          <p className="text-sm text-muted-foreground">
            {data.count} new {data.count === 1 ? "job" : "jobs"} in the last{" "}
            {data.hours} hours. Generated{" "}
            {new Date(data.generatedAt).toLocaleString()}.
          </p>

          {data.entries.length === 0 ? (
            <p className="text-sm">No new jobs in this window.</p>
          ) : (
            <ul className="divide-y rounded-md border">
              {data.entries.map((entry) => (
                <li key={entry.id} className="flex flex-col gap-1 p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <a
                      href={entry.jobUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium underline-offset-4 hover:underline"
                    >
                      {entry.title}
                    </a>
                    <span className="text-xs text-muted-foreground">
                      {entry.suitabilityScore === null
                        ? "not scored"
                        : `score ${Math.round(entry.suitabilityScore)}`}
                    </span>
                  </div>
                  <div className="text-sm text-muted-foreground">
                    {entry.employer}
                    {entry.location ? ` · ${entry.location}` : ""}
                    {entry.isRemote ? " · remote" : ""}
                    {" · "}
                    {entry.source}
                  </div>
                  <div>
                    <a
                      href={entry.applicationLink ?? entry.jobUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sm text-primary underline-offset-4 hover:underline"
                    >
                      Apply
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
};
