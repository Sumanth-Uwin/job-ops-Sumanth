import { ATS_TYPES, type AtsType, type WatchlistEntry } from "@shared/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type React from "react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  createWatchlistEntry,
  deleteWatchlistEntry,
  getWatchlistEntries,
  updateWatchlistEntry,
} from "@/client/api/client";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const PLATFORM_LABELS: Record<AtsType, string> = {
  workday: "Workday",
  icims: "iCIMS",
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  phenom: "Phenom",
  successfactors: "SAP SuccessFactors",
  custom: "Custom careers page",
  unknown: "Unknown",
};

// Workday and iCIMS can also be scraped from the Settings page. The others are
// read when the pipeline runs.
const DIRECT_SCRAPE: AtsType[] = ["workday", "icims"];

export const CompaniesPage: React.FC = () => {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [platformFilter, setPlatformFilter] = useState<AtsType | "all">("all");
  const [newCompany, setNewCompany] = useState("");
  const [newPlatform, setNewPlatform] = useState<AtsType>("custom");
  const [newUrl, setNewUrl] = useState("");
  const [pendingDelete, setPendingDelete] = useState<WatchlistEntry | null>(
    null,
  );

  const companies = useQuery({
    queryKey: ["watchlist"],
    queryFn: async () => (await getWatchlistEntries()).entries,
  });

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ["watchlist"] });

  const add = useMutation({
    mutationFn: () =>
      createWatchlistEntry({
        atsType: newPlatform,
        companyName: newCompany.trim(),
        careerUrl: newUrl.trim(),
      }),
    onSuccess: async (entry) => {
      toast.success(`Added ${entry.companyName}`);
      setNewCompany("");
      setNewUrl("");
      await refresh();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Could not add");
    },
  });

  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      updateWatchlistEntry(id, { enabled }),
    onSuccess: refresh,
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Could not update");
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteWatchlistEntry(id),
    onSuccess: async () => {
      toast.success("Company removed");
      setPendingDelete(null);
      await refresh();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Could not delete");
    },
  });

  const entries = companies.data ?? [];

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return entries.filter(
      (entry) =>
        (platformFilter === "all" || entry.atsType === platformFilter) &&
        (term === "" ||
          entry.companyName.toLowerCase().includes(term) ||
          entry.careerUrl.toLowerCase().includes(term)),
    );
  }, [entries, search, platformFilter]);

  const countsByPlatform = useMemo(() => {
    const counts = new Map<AtsType, number>();
    for (const entry of entries) {
      counts.set(entry.atsType, (counts.get(entry.atsType) ?? 0) + 1);
    }
    return counts;
  }, [entries]);

  const canAdd =
    newCompany.trim().length > 0 && /^https?:\/\//i.test(newUrl.trim());

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 p-4 md:p-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold">Companies</h1>
        <p className="text-sm text-muted-foreground">
          {entries.length} companies, {entries.filter((e) => e.enabled).length}{" "}
          enabled. Enabled companies are read on each pipeline run.
        </p>
        <div className="flex flex-wrap gap-2 pt-1">
          {ATS_TYPES.filter((type) => countsByPlatform.has(type)).map(
            (type) => (
              <Badge key={type} variant="secondary">
                {PLATFORM_LABELS[type]}: {countsByPlatform.get(type)}
              </Badge>
            ),
          )}
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Add a company</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-4">
          <div className="space-y-2">
            <Label htmlFor="company-name">Company</Label>
            <Input
              id="company-name"
              value={newCompany}
              onChange={(event) => setNewCompany(event.target.value)}
              placeholder="Acme Corp"
            />
          </div>
          <div className="space-y-2">
            <Label>Platform</Label>
            <Select
              value={newPlatform}
              onValueChange={(value) => setNewPlatform(value as AtsType)}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ATS_TYPES.map((type) => (
                  <SelectItem key={type} value={type}>
                    {PLATFORM_LABELS[type]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="company-url">Careers or job board URL</Label>
            <Input
              id="company-url"
              value={newUrl}
              onChange={(event) => setNewUrl(event.target.value)}
              placeholder="https://jobs.example.com/acme"
            />
          </div>
          <div className="md:col-span-4">
            <Button
              onClick={() => add.mutate()}
              disabled={!canAdd || add.isPending}
            >
              {add.isPending ? "Adding..." : "Add company"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <Input
          aria-label="Search companies"
          placeholder="Search by name or URL"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="md:max-w-xs"
        />
        <Select
          value={platformFilter}
          onValueChange={(value) => setPlatformFilter(value as AtsType | "all")}
        >
          <SelectTrigger className="md:w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All platforms</SelectItem>
            {ATS_TYPES.map((type) => (
              <SelectItem key={type} value={type}>
                {PLATFORM_LABELS[type]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {companies.isError ? (
        <p className="text-sm text-destructive">
          Could not load companies.{" "}
          <button
            type="button"
            className="underline"
            onClick={() => companies.refetch()}
          >
            Try again
          </button>
        </p>
      ) : null}

      {companies.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading companies...</p>
      ) : visible.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {entries.length === 0
            ? "No companies yet. Add one above."
            : "No companies match this search."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Company</TableHead>
                <TableHead>Platform</TableHead>
                <TableHead>URL</TableHead>
                <TableHead>Enabled</TableHead>
                <TableHead className="text-right">Last jobs</TableHead>
                <TableHead>Last error</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell className="font-medium">
                    {entry.companyName}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col gap-1">
                      <span>{PLATFORM_LABELS[entry.atsType]}</span>
                      {DIRECT_SCRAPE.includes(entry.atsType) ? null : (
                        <span className="text-xs text-muted-foreground">
                          Read by pipeline
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="max-w-xs truncate">
                    <a
                      href={entry.careerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="underline-offset-2 hover:underline"
                    >
                      {entry.careerUrl}
                    </a>
                  </TableCell>
                  <TableCell>
                    <Switch
                      aria-label={`Enable ${entry.companyName}`}
                      checked={entry.enabled}
                      onCheckedChange={(enabled) =>
                        toggle.mutate({ id: entry.id, enabled })
                      }
                    />
                  </TableCell>
                  <TableCell className="text-right">
                    {entry.lastJobCount}
                  </TableCell>
                  <TableCell className="max-w-xs truncate text-xs text-destructive">
                    {entry.lastError ?? ""}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setPendingDelete(entry)}
                    >
                      Delete
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Remove {pendingDelete?.companyName}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This removes the company from the list. It will not be read on
              future runs. Jobs already saved are kept.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingDelete) remove.mutate(pendingDelete.id);
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
