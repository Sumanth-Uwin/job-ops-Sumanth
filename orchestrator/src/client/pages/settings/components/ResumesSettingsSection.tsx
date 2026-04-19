import * as api from "@client/api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileCode2, FileText, Loader2, Trash2 } from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { queryKeys } from "@/client/lib/queryKeys";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";

type UploadDraft = {
  name: string;
  filename: string;
  zipBase64: string;
};

async function readFileAsBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  let binary = "";
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;

  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }

  return btoa(binary);
}

async function zipToDraft(file: File): Promise<UploadDraft> {
  if (!file.name.toLowerCase().endsWith(".zip")) {
    throw new Error("Select a .zip file.");
  }

  return {
    name: file.name.replace(/\.zip$/i, ""),
    filename: file.name,
    zipBase64: await readFileAsBase64(file),
  };
}

function relativeDisplayPath(path: string, resumeName: string): string {
  const prefix = `${resumeName}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

export function ResumesSettingsSection(props: {
  disabled: boolean;
}): React.ReactNode {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState<UploadDraft | null>(null);
  const [activeResumeId, setActiveResumeId] = useState<string | null>(null);
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const resumesQuery = useQuery({
    queryKey: [...queryKeys.settings.all, "latex-resumes"],
    queryFn: api.getLatexResumes,
  });

  const activeResumeQuery = useQuery({
    queryKey: [...queryKeys.settings.all, "latex-resume", activeResumeId],
    queryFn: () => api.getLatexResume(activeResumeId as string),
    enabled: Boolean(activeResumeId),
  });

  useEffect(() => {
    if (!activeResumeId && resumesQuery.data && resumesQuery.data.length > 0) {
      setActiveResumeId(resumesQuery.data[0].id);
    }
  }, [activeResumeId, resumesQuery.data]);

  useEffect(() => {
    if (activeResumeQuery.data?.files.length) {
      setSelectedFilePath((current) => current ?? activeResumeQuery.data?.files[0]?.path ?? null);
    }
  }, [activeResumeQuery.data]);

  const createMutation = useMutation({
    mutationFn: api.createLatexResumeFromZip,
    onSuccess: async (resume) => {
      if (resume.compileError) {
        toast.warning("Resume saved without PDF preview", {
          description: resume.compileError,
        });
      } else {
        toast.success("Resume saved");
      }

      setDraft(null);
      setActiveResumeId(resume.id);
      setSelectedIds([]);
      setSelectedFilePath(null);

      await queryClient.invalidateQueries({
        queryKey: [...queryKeys.settings.all, "latex-resumes"],
      });
      await queryClient.invalidateQueries({
        queryKey: [...queryKeys.settings.all, "latex-resume", resume.id],
      });
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Failed to save resume");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: api.deleteLatexResumes,
    onSuccess: async (result) => {
      toast.success(
        result.deletedIds.length === 1 ? "Resume deleted" : "Resumes deleted",
      );
      const deleted = new Set(result.deletedIds);
      setSelectedIds([]);
      if (activeResumeId && deleted.has(activeResumeId)) {
        setActiveResumeId(null);
        setSelectedFilePath(null);
      }
      await queryClient.invalidateQueries({
        queryKey: [...queryKeys.settings.all, "latex-resumes"],
      });
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Failed to delete resumes");
    },
  });

  const visibleFiles = useMemo(() => {
    const resume = activeResumeQuery.data;
    if (!resume) return [];
    return resume.files.map((file) => ({
      ...file,
      label: relativeDisplayPath(file.path, resume.name),
    }));
  }, [activeResumeQuery.data]);

  const selectedFile =
    visibleFiles.find((file) => file.path === selectedFilePath) ?? visibleFiles[0] ?? null;

  const allSelected =
    resumesQuery.data && resumesQuery.data.length > 0
      ? selectedIds.length === resumesQuery.data.length
      : false;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="space-y-2">
          <CardTitle className="text-base">Upload Resume</CardTitle>
          <p className="text-sm text-muted-foreground">
            Upload a `.zip` file containing `main.tex` and the rest of the LaTeX
            resume. The app extracts the archive automatically.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <input
            ref={inputRef}
            type="file"
            accept=".zip,application/zip"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              try {
                setDraft(await zipToDraft(file));
              } catch (error) {
                toast.error(
                  error instanceof Error ? error.message : "Failed to read zip file",
                );
              } finally {
                event.target.value = "";
              }
            }}
            className="hidden"
            disabled={props.disabled || createMutation.isPending}
          />

          <div className="space-y-3 rounded-xl border border-dashed border-border/70 p-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => inputRef.current?.click()}
              disabled={props.disabled || createMutation.isPending}
            >
              Select zip
            </Button>
            <p className="text-xs leading-5 text-muted-foreground">
              The zip should contain files like `main.tex`, `header.tex`,
              `skills.tex`, `work_experience.tex`, and the other LaTeX sections.
            </p>
          </div>

          {draft ? (
            <div className="space-y-3 rounded-xl border bg-muted/20 p-4">
              <div className="space-y-1">
                <label className="text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
                  Resume Name
                </label>
                <Input
                  value={draft.name}
                  onChange={(event) =>
                    setDraft((current) =>
                      current ? { ...current, name: event.target.value } : current,
                    )
                  }
                  disabled={createMutation.isPending}
                />
              </div>
              <div className="text-xs text-muted-foreground">
                Zip file: <span className="font-mono">{draft.filename}</span>
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  onClick={() => createMutation.mutate(draft)}
                  disabled={props.disabled || createMutation.isPending}
                >
                  {createMutation.isPending ? "Saving..." : "Save resume"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setDraft(null)}
                  disabled={createMutation.isPending}
                >
                  Clear draft
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <div className="grid gap-4 xl:grid-cols-[420px_minmax(0,1fr)]">
        <Card>
          <CardHeader className="space-y-2">
            <CardTitle className="text-base">Saved Resumes</CardTitle>
            <p className="text-sm text-muted-foreground">
              Use checkboxes to delete resumes. Open each generated PDF directly from
              the same row.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="text-sm font-medium">Resume library</div>
              {selectedIds.length > 0 ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => deleteMutation.mutate(selectedIds)}
                  disabled={deleteMutation.isPending}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  Delete selected
                </Button>
              ) : null}
            </div>

            <div className="rounded-xl border">
              <div className="flex items-center gap-3 border-b px-3 py-2 text-xs text-muted-foreground">
                <Checkbox
                  checked={allSelected}
                  onCheckedChange={(checked) =>
                    setSelectedIds(
                      checked === true
                        ? (resumesQuery.data ?? []).map((resume) => resume.id)
                        : [],
                    )
                  }
                  disabled={!resumesQuery.data?.length}
                  aria-label="Select all resumes"
                />
                <span>Saved resumes</span>
              </div>

              <div className="max-h-[520px] overflow-auto">
                {resumesQuery.isLoading ? (
                  <div className="flex items-center gap-2 px-3 py-4 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading saved resumes...
                  </div>
                ) : resumesQuery.data && resumesQuery.data.length > 0 ? (
                  resumesQuery.data.map((resume) => {
                    const isActive = activeResumeId === resume.id;
                    return (
                      <button
                        type="button"
                        key={resume.id}
                        onClick={() => {
                          setActiveResumeId(resume.id);
                          setSelectedFilePath(null);
                        }}
                        className={`flex w-full items-start gap-3 border-b px-3 py-3 text-left last:border-b-0 ${
                          isActive ? "bg-accent/50" : "hover:bg-accent/20"
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <Checkbox
                            checked={selectedIds.includes(resume.id)}
                            onCheckedChange={(checked) =>
                              setSelectedIds((current) =>
                                checked === true
                                  ? [...current, resume.id]
                                  : current.filter((value) => value !== resume.id),
                              )
                            }
                            aria-label={`Select ${resume.name}`}
                            onClick={(event) => event.stopPropagation()}
                          />
                          {resume.pdfUrl ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={(event) => {
                                event.stopPropagation();
                                window.open(resume.pdfUrl ?? "", "_blank");
                              }}
                            >
                              View PDF
                            </Button>
                          ) : null}
                        </div>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="truncate text-sm font-medium">{resume.name}</div>
                          <div className="text-xs text-muted-foreground">
                            {resume.fileCount} files | {resume.entryFile}
                          </div>
                          {resume.compileError ? (
                            <div className="text-xs text-amber-400">
                              Preview compile failed
                            </div>
                          ) : null}
                        </div>
                      </button>
                    );
                  })
                ) : (
                  <div className="px-3 py-4 text-sm text-muted-foreground">
                    No saved LaTeX resumes yet.
                  </div>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="space-y-2">
            <CardTitle className="text-base">
              {activeResumeQuery.data?.name ?? "Resume Preview"}
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              Review extracted LaTeX files from the selected resume.
            </p>
          </CardHeader>
          <CardContent>
            {activeResumeQuery.data ? (
              <div className="space-y-4">
                {activeResumeQuery.data.compileError ? (
                  <Alert className="border-amber-500/30 bg-amber-500/10">
                    <AlertTitle>PDF preview unavailable</AlertTitle>
                    <AlertDescription>
                      {activeResumeQuery.data.compileError}
                    </AlertDescription>
                  </Alert>
                ) : null}

                <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
                  <div className="rounded-xl border">
                    <div className="border-b px-3 py-2 text-sm font-medium">
                      File tree
                    </div>
                    <div className="max-h-[520px] overflow-auto p-2">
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
                    </div>
                    <pre className="max-h-[520px] overflow-auto whitespace-pre-wrap break-words px-4 py-3 font-mono text-xs leading-6">
                      {selectedFile?.content ?? "No file selected."}
                    </pre>
                  </div>
                </div>
              </div>
            ) : activeResumeQuery.isLoading ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading resume details...
              </div>
            ) : (
              <div className="rounded-xl border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
                Select a saved resume to inspect its extracted files.
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
