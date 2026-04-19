import * as api from "@client/api";
import { useUpdateJobMutation } from "@client/hooks/queries/useJobMutations";
import type { Job } from "@shared/types.js";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ExternalLink, FileCode2, FileText, Loader2 } from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type ResumeMatch = Awaited<ReturnType<typeof api.getJobResumeMatches>>[number];

function relativeDisplayPath(path: string, resumeName: string): string {
  const prefix = `${resumeName}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

export const ResumeMatchesPanel: React.FC<{ job: Job }> = ({ job }) => {
  const [selectedResumeId, setSelectedResumeId] = useState<string | null>(null);
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [isSavingSelection, setIsSavingSelection] = useState(false);
  const updateJobMutation = useUpdateJobMutation();

  const cachedMatches = useMemo(
    () => job.resumeMatches ?? [],
    [job.resumeMatches],
  );

  const matchesQuery = useQuery({
    queryKey: ["jobs", "resume-matches", job.id],
    queryFn: () => api.getJobResumeMatches(job.id),
    enabled: cachedMatches.length === 0,
  });

  const activeMatch = matchesQuery.data?.find(
    (match) => match.resumeId === selectedResumeId,
  ) ??
    cachedMatches.find((match) => match.resumeId === selectedResumeId) ??
    null;

  const resumeQuery = useQuery({
    queryKey: ["jobs", "resume-match-detail", selectedResumeId],
    queryFn: () => api.getLatexResume(selectedResumeId as string),
    enabled: Boolean(selectedResumeId),
  });

  const availableMatches = matchesQuery.data ?? cachedMatches;

  useEffect(() => {
    if (!availableMatches.length) {
      setSelectedResumeId(null);
      return;
    }
    setSelectedResumeId((current) =>
      current && availableMatches.some((match) => match.resumeId === current)
        ? current
        : job.selectedResumeId ||
            job.recommendedResumeId ||
            availableMatches[0].resumeId,
    );
  }, [
    availableMatches,
    job.recommendedResumeId,
    job.selectedResumeId,
  ]);

  useEffect(() => {
    if (!resumeQuery.data?.files.length) {
      setSelectedFilePath(null);
      return;
    }
    setSelectedFilePath((current) =>
      current && resumeQuery.data.files.some((file) => file.path === current)
        ? current
        : resumeQuery.data.files[0]?.path ?? null,
    );
  }, [resumeQuery.data]);

  const visibleFiles = useMemo(() => {
    const resume = resumeQuery.data;
    if (!resume) return [];
    return resume.files.map((file) => ({
      ...file,
      label: relativeDisplayPath(file.path, resume.name),
    }));
  }, [resumeQuery.data]);

  const selectedFile =
    visibleFiles.find((file) => file.path === selectedFilePath) ??
    visibleFiles[0] ??
    null;

  const handleSelectResume = async (resumeId: string) => {
    setSelectedResumeId(resumeId);
    const match = availableMatches.find((item) => item.resumeId === resumeId);
    if (!match) return;

    setIsSavingSelection(true);
    try {
      await updateJobMutation.mutateAsync({
        id: job.id,
        update: {
          selectedResumeId: match.resumeId,
          selectedResumeName: match.resumeName,
          selectedResumeScore: match.score,
        },
      });
    } finally {
      setIsSavingSelection(false);
    }
  };

  return (
    <Card className="border-border/50">
      <CardHeader className="space-y-2">
        <CardTitle className="text-base">Saved Resumes</CardTitle>
        <p className="text-sm text-muted-foreground">
          Review your uploaded LaTeX resumes for this job and compare their match scores before moving forward.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {matchesQuery.isLoading && cachedMatches.length === 0 ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading resume matches...
          </div>
        ) : availableMatches.length > 0 ? (
          <>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <Select
                  value={selectedResumeId ?? undefined}
                  onValueChange={(value) => {
                    void handleSelectResume(value);
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select a saved resume" />
                  </SelectTrigger>
                  <SelectContent>
                    {availableMatches.map((match) => (
                      <SelectItem key={match.resumeId} value={match.resumeId}>
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="truncate">{match.resumeName}</span>
                          <span className="text-xs text-muted-foreground">
                            {match.score}% resume match
                          </span>
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {activeMatch?.pdfUrl ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => window.open(activeMatch.pdfUrl ?? "", "_blank")}
                  disabled={isSavingSelection}
                >
                  <ExternalLink className="mr-2 h-4 w-4" />
                  View PDF
                </Button>
              ) : null}
            </div>

            {activeMatch ? (
              <div className="rounded-xl border bg-muted/10 px-4 py-3 text-sm text-muted-foreground">
                <div className="font-medium text-foreground">{activeMatch.resumeName}</div>
                <div className="mt-1">
                  {activeMatch.score}% resume match | {activeMatch.fileCount} files | {activeMatch.entryFile}
                </div>
                {job.selectedResumeId === activeMatch.resumeId ? (
                  <div className="mt-2 text-xs text-emerald-300">Selected for this job</div>
                ) : null}
              </div>
            ) : null}

            {resumeQuery.data?.compileError ? (
              <Alert className="border-amber-500/30 bg-amber-500/10">
                <AlertTitle>PDF preview unavailable</AlertTitle>
                <AlertDescription>{resumeQuery.data.compileError}</AlertDescription>
              </Alert>
            ) : null}

            {resumeQuery.isLoading ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading resume details...
              </div>
            ) : resumeQuery.data ? (
              <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
                <div className="rounded-xl border">
                  <div className="border-b px-3 py-2 text-sm font-medium">File tree</div>
                  <div className="max-h-[360px] overflow-auto p-2">
                    {visibleFiles.map((file) => {
                      const isSelected = selectedFile?.path === file.path;
                      return (
                        <button
                          key={file.path}
                          type="button"
                          onClick={() => setSelectedFilePath(file.path)}
                          className={`flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm ${
                            isSelected
                              ? "bg-emerald-500/15 text-emerald-100"
                              : "hover:bg-accent/30"
                          }`}
                        >
                          <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <span className="truncate">{file.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-xl border">
                  <div className="flex items-center gap-2 border-b px-3 py-2 text-sm font-medium">
                    <FileCode2 className="h-4 w-4" />
                    <span className="truncate">
                      {selectedFile?.label ?? selectedFile?.path ?? "Select a file"}
                    </span>
                    <ChevronDown className="ml-auto h-4 w-4 text-muted-foreground" />
                  </div>
                  <pre className="max-h-[360px] overflow-auto whitespace-pre-wrap break-words px-4 py-3 font-mono text-xs leading-6">
                    {selectedFile?.content ?? "No file selected."}
                  </pre>
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <div className="rounded-xl border border-dashed px-4 py-8 text-sm text-muted-foreground">
            No saved resumes are available yet. Upload them in Settings &gt; Resumes first.
          </div>
        )}
      </CardContent>
    </Card>
  );
};
