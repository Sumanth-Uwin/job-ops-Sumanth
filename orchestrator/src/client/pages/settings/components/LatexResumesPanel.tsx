// @ts-nocheck
import * as api from "@client/api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileCode2, FileText, Loader2, Trash2 } from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { queryKeys } from "@/client/lib/queryKeys";

type UploadDraft = {
  name: string;
  filename: string;
  zipBase64: string;
};

function looksLikeMojibake(value: string): boolean {
  return /â€”|â€“|â€™|â€œ|â€|Ã|�/.test(value);
}

async function readLatexFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const utf8 = new TextDecoder("utf-8").decode(buffer);
  if (!looksLikeMojibake(utf8)) return utf8;

  try {
    const cp1252 = new TextDecoder("windows-1252").decode(buffer);
    if (!looksLikeMojibake(cp1252)) return cp1252;
    return cp1252;
  } catch {
    return utf8;
  }
}

function inferResumeName(files: FileList): string {
  const first = files.item(0);
  const relativePath = first && "webkitRelativePath" in first ? first.webkitRelativePath : "";
  const [topLevel] = relativePath.split("/").filter(Boolean);
  return topLevel || "Latex Resume";
}

function normalizeRelativePath(file: File): string {
  const relativePath = "webkitRelativePath" in file ? file.webkitRelativePath : "";
  return (relativePath || file.name).replace(/\\/g, "/");
}

function chooseEntryFile(files: LatexResumeFile[]): string {
  const main = files.find((file) => {
    const normalized = file.path.toLowerCase();
    return normalized === "main.tex" || normalized.endsWith("/main.tex");
  });
  if (main) return main.path;
  const rootFile = files.find((file) => !file.path.includes("/"));
  return rootFile?.path ?? files[0]?.path ?? "main.tex";
}

async function filesToDraft(fileList: FileList): Promise<UploadDraft> {
  const files = await Promise.all(
    Array.from(fileList)
      .filter((file) => file.name.toLowerCase().endsWith(".tex"))
      .map(async (file) => ({
        path: normalizeRelativePath(file),
        content: await readLatexFile(file),
      })),
  );

  if (files.length === 0) {
    throw new Error("Select a LaTeX folder with at least one .tex file.");
  }

  files.sort((left, right) => left.path.localeCompare(right.path));

  return {
    name: inferResumeName(fileList),
    entryFile: chooseEntryFile(files),
    files,
  };
}

function relativeDisplayPath(path: string, resumeName: string): string {
  const prefix = `${resumeName}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

export function LatexResumesPanel(props: {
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
    if (draft?.files.length) {
      setSelectedFilePath(draft.files[0].path);
      return;
    }
    if (activeResumeQuery.data?.files.length) {
      setSelectedFilePath(activeResumeQuery.data.files[0].path);
    }
  }, [draft, activeResumeQuery.data]);

  const createMutation = useMutation({
    mutationFn: api.createLatexResume,
    onSuccess: async (resume) => {
      if (resume.compileError) {
        toast.warning("Resume saved without PDF preview", {
          description: resume.compileError,
        });
      } else {
        toast.success("Resume folder saved");
      }
      setDraft(null);
      setActiveResumeId(resume.id);
      setSelectedIds([]);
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
      }
      await queryClient.invalidateQueries({
        queryKey: [...queryKeys.settings.all, "latex-resumes"],
      });
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Failed to delete resumes");
    },
  });

  const workingResume = draft ?? activeResumeQuery.data ?? null;

  const visibleFiles = useMemo(() => {
    if (!workingResume) return [];
    return workingResume.files.map((file) => ({
      ...file,
      label:
        draft && "name" in workingResume
          ? relativeDisplayPath(file.path, workingResume.name)
          : file.path,
    }));
  }, [draft, workingResume]);

  const selectedFile =
    visibleFiles.find((file) => file.path === selectedFilePath) ?? visibleFiles[0] ?? null;
  const previewCompileError = draft
    ? null
    : (activeResumeQuery.data?.compileError ?? null);

  const allSelected =
    resumesQuery.data && resumesQuery.data.length > 0
      ? selectedIds.length === resumesQuery.data.length
      : false;

  const handleFolderPick = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;
    try {
      const nextDraft = await filesToDraft(files);
      setDraft(nextDraft);
      setSelectedFilePath(nextDraft.files[0]?.path ?? null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to read folder");
    } finally {
      event.target.value = "";
    }
  };

  const triggerFolderPicker = () => {
    inputRef.current?.click();
  };

  const toggleResumeSelection = (id: string, checked: boolean) => {
    setSelectedIds((current) =>
      checked ? [...current, id] : current.filter((value) => value !== id),
    );
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[340px_minmax(0,1fr)]">
      <Card>
        <CardHeader className="space-y-2">
          <CardTitle className="text-base">Resumes</CardTitle>
          <p className="text-sm text-muted-foreground">
            Upload a LaTeX folder, store every `.tex` file in the database, and keep
            a compiled PDF preview for later features.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <input
            ref={inputRef}
            type="file"
            multiple
            onChange={handleFolderPick}
            className="hidden"
            disabled={props.disabled || createMutation.isPending}
            {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
          />

          <div className="space-y-3 rounded-xl border border-dashed border-border/70 p-4">
            <div className="flex items-start gap-3">
              <FolderOpen className="mt-0.5 h-4 w-4 text-muted-foreground" />
              <div className="space-y-1">
                <div className="text-sm font-medium">Upload LaTeX folder</div>
                <p className="text-xs leading-5 text-muted-foreground">
                  Pick a resume folder containing files like `main.tex`, `header.tex`,
                  `skills.tex`, and other section files.
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={triggerFolderPicker}
              disabled={props.disabled || createMutation.isPending}
            >
              Select folder
            </Button>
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
                Entry file: <span className="font-mono">{draft.entryFile}</span> | Files:{" "}
                {draft.files.length}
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

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="text-sm font-medium">Saved resumes</div>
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
                <span>Resume library</span>
              </div>

              <div className="max-h-[320px] overflow-auto">
                {resumesQuery.isLoading ? (
                  <div className="flex items-center gap-2 px-3 py-4 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading saved resumes...
                  </div>
                ) : resumesQuery.data && resumesQuery.data.length > 0 ? (
                  resumesQuery.data.map((resume) => {
                    const isActive = activeResumeId === resume.id && !draft;
                    return (
                      <button
                        type="button"
                        key={resume.id}
                        onClick={() => {
                          setDraft(null);
                          setActiveResumeId(resume.id);
                        }}
                        className={`flex w-full items-start gap-3 border-b px-3 py-3 text-left last:border-b-0 ${
                          isActive ? "bg-accent/50" : "hover:bg-accent/20"
                        }`}
                      >
                        <Checkbox
                          checked={selectedIds.includes(resume.id)}
                          onCheckedChange={(checked) =>
                            toggleResumeSelection(resume.id, checked === true)
                          }
                          aria-label={`Select ${resume.name}`}
                          onClick={(event) => event.stopPropagation()}
                        />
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
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="space-y-3">
          <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
            <div>
              <CardTitle className="text-base">
                {draft?.name ?? activeResumeQuery.data?.name ?? "Resume Preview"}
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                Review uploaded files and open the generated PDF preview.
              </p>
            </div>
            {activeResumeQuery.data?.pdfUrl && !draft ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => window.open(activeResumeQuery.data?.pdfUrl ?? "", "_blank")}
              >
                View PDF
              </Button>
            ) : null}
          </div>
        </CardHeader>
        <CardContent>
          {workingResume ? (
            <div className="space-y-4">
              {previewCompileError ? (
                <Alert className="border-amber-500/30 bg-amber-500/10">
                  <AlertTitle>PDF preview unavailable</AlertTitle>
                  <AlertDescription>{previewCompileError}</AlertDescription>
                </Alert>
              ) : null}

              <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
                <div className="rounded-xl border">
                  <div className="border-b px-3 py-2 text-sm font-medium">File tree</div>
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
              Select a saved resume or upload a LaTeX folder to inspect its files.
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
