import * as api from "@client/api";
import { EmptyState, ListItem, ListPanel } from "@client/components/layout";
import { SettingsSectionFrame } from "@client/pages/settings/components/SettingsSectionFrame";
import type { AtsType, ScrapeScheduleConfig, WatchlistEntry } from "@shared/types";
import {
  Clock,
  Eye,
  EyeOff,
  Loader2,
  Play,
  Plus,
  Trash2,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";

type WatchlistSettingsSectionProps = {
  layoutMode?: "accordion" | "panel";
};

export const WatchlistSettingsSection: React.FC<
  WatchlistSettingsSectionProps
> = ({ layoutMode }) => {
  const [entries, setEntries] = useState<WatchlistEntry[]>([]);
  const [schedule, setSchedule] = useState<ScrapeScheduleConfig | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isScraping, setIsScraping] = useState<string | null>(null);
  const [isScrapingAll, setIsScrapingAll] = useState(false);

  const [newAtsType, setNewAtsType] = useState<AtsType>("workday");
  const [newCompanyName, setNewCompanyName] = useState("");
  const [newCareerUrl, setNewCareerUrl] = useState("");
  const [isAdding, setIsAdding] = useState(false);

  const [scheduleIntervalHours, setScheduleIntervalHours] = useState(12);

  const loadData = useCallback(async () => {
    try {
      setIsLoading(true);
      const [watchlistData, scheduleData] = await Promise.all([
        api.getWatchlistEntries(),
        api.getScrapeSchedule(),
      ]);
      setEntries(watchlistData.entries);
      setSchedule(scheduleData);
      setScheduleIntervalHours(scheduleData.intervalHours);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to load watchlist",
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleAdd = async () => {
    if (!newCompanyName.trim() || !newCareerUrl.trim()) {
      toast.error("Company name and career URL are required.");
      return;
    }

    try {
      setIsAdding(true);
      await api.createWatchlistEntry({
        atsType: newAtsType,
        companyName: newCompanyName.trim(),
        careerUrl: newCareerUrl.trim(),
      });
      setNewCompanyName("");
      setNewCareerUrl("");
      toast.success("Watchlist entry added.");
      await loadData();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to add entry",
      );
    } finally {
      setIsAdding(false);
    }
  };

  const handleToggle = async (entry: WatchlistEntry) => {
    try {
      await api.updateWatchlistEntry(entry.id, { enabled: !entry.enabled });
      await loadData();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to update entry",
      );
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteWatchlistEntry(id);
      toast.success("Entry removed.");
      await loadData();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to delete entry",
      );
    }
  };

  const handleScrape = async (id: string) => {
    try {
      setIsScraping(id);
      const result = await api.scrapeWatchlistEntry(id);
      if (result.error) {
        toast.error(`Scrape failed: ${result.error}`);
      } else {
        toast.success(
          `Found ${result.jobsFound} jobs, imported ${result.jobsImported} new.`,
        );
      }
      await loadData();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Scrape failed",
      );
    } finally {
      setIsScraping(null);
    }
  };

  const handleScrapeAll = async () => {
    try {
      setIsScrapingAll(true);
      const result = await api.scrapeAllWatchlist();
      const totalFound = result.results.reduce((s, r) => s + r.jobsFound, 0);
      const totalImported = result.results.reduce(
        (s, r) => s + r.jobsImported,
        0,
      );
      toast.success(
        `Scraped ${result.scraped} sources: ${totalFound} jobs found, ${totalImported} new.`,
      );
      await loadData();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Scrape all failed",
      );
    } finally {
      setIsScrapingAll(false);
    }
  };

  const handleScheduleToggle = async (enabled: boolean) => {
    try {
      const updated = await api.updateScrapeSchedule({ enabled });
      setSchedule(updated);
      toast.success(enabled ? "Schedule enabled." : "Schedule disabled.");
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Failed to update schedule",
      );
    }
  };

  const handleScheduleIntervalChange = async () => {
    try {
      const updated = await api.updateScrapeSchedule({
        intervalHours: scheduleIntervalHours,
      });
      setSchedule(updated);
      toast.success(`Schedule interval updated to ${scheduleIntervalHours}h.`);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Failed to update schedule",
      );
    }
  };

  const formatDate = (date: string | null) => {
    if (!date) return "—";
    return new Date(date).toLocaleString();
  };

  return (
    <SettingsSectionFrame
      mode={layoutMode}
      title="ATS Watchlist"
      value="watchlist"
    >
      <div className="space-y-6">
        <p className="text-sm text-muted-foreground">
          Monitor company career pages on Workday and iCIMS. Jobs discovered here
          are imported into the pipeline automatically. "Scrape All" also reads
          Greenhouse, Lever, Ashby and custom pages; Phenom, SuccessFactors,
          Avature and TalentBrew companies are read when the pipeline runs.
        </p>

        {/* Add new entry */}
        <div className="space-y-3 rounded-lg border p-4">
          <div className="text-sm font-medium">Add Career Page</div>
          <div className="grid gap-3 sm:grid-cols-4">
            <Select
              value={newAtsType}
              onValueChange={(v) => setNewAtsType(v as AtsType)}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="workday">Workday</SelectItem>
                <SelectItem value="icims">iCIMS</SelectItem>
              </SelectContent>
            </Select>
            <Input
              placeholder="Company name"
              value={newCompanyName}
              onChange={(e) => setNewCompanyName(e.target.value)}
            />
            <Input
              placeholder="Career page URL"
              value={newCareerUrl}
              onChange={(e) => setNewCareerUrl(e.target.value)}
              className="sm:col-span-2"
            />
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={handleAdd} disabled={isAdding}>
              <Plus className="mr-1 h-4 w-4" />
              {isAdding ? "Adding..." : "Add"}
            </Button>
            <span className="text-xs text-muted-foreground">
              Workday example: https://company.wd5.myworkdayjobs.com/en-US/External
            </span>
          </div>
        </div>

        {/* Entries list */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-sm font-medium">
              Watched Career Pages ({entries.length})
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={handleScrapeAll}
              disabled={isScrapingAll || entries.length === 0}
            >
              {isScrapingAll ? (
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
              ) : (
                <Play className="mr-1 h-4 w-4" />
              )}
              Scrape All
            </Button>
          </div>

          <ListPanel>
            {isLoading ? (
              <EmptyState
                icon={Loader2}
                title="Loading..."
                description="Fetching watchlist entries."
              />
            ) : entries.length === 0 ? (
              <EmptyState
                icon={Eye}
                title="No career pages watched"
                description="Add a Workday or iCIMS career page above to start monitoring."
              />
            ) : (
              entries.map((entry) => (
                <ListItem
                  key={entry.id}
                  className="flex items-center justify-between"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <button
                      type="button"
                      className="shrink-0"
                      onClick={() => handleToggle(entry)}
                      title={entry.enabled ? "Disable" : "Enable"}
                    >
                      {entry.enabled ? (
                        <Eye className="h-4 w-4 text-green-500" />
                      ) : (
                        <EyeOff className="h-4 w-4 text-muted-foreground" />
                      )}
                    </button>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium">
                          {entry.companyName}
                        </span>
                        <Badge variant="secondary" className="text-xs">
                          {entry.atsType.toUpperCase()}
                        </Badge>
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        {entry.careerUrl}
                      </div>
                      <div className="flex gap-3 text-xs text-muted-foreground">
                        <span>Last: {formatDate(entry.lastScrapedAt)}</span>
                        <span>Jobs: {entry.lastJobCount}</span>
                        {entry.lastError && (
                          <span className="text-destructive">
                            Error: {entry.lastError}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      onClick={() => handleScrape(entry.id)}
                      disabled={
                        isScraping === entry.id ||
                        isScrapingAll ||
                        !entry.enabled
                      }
                      title="Scrape now"
                    >
                      {isScraping === entry.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Play className="h-4 w-4" />
                      )}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-destructive hover:text-destructive"
                      onClick={() => handleDelete(entry.id)}
                      title="Remove"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </ListItem>
              ))
            )}
          </ListPanel>
        </div>

        <Separator />

        {/* Schedule */}
        <div className="space-y-4">
          <div className="text-sm font-medium">Scrape Schedule</div>
          <div className="flex items-start space-x-3">
            <Checkbox
              id="scrapeScheduleEnabled"
              checked={schedule?.enabled ?? false}
              onCheckedChange={(checked) =>
                handleScheduleToggle(checked === true)
              }
              disabled={isLoading}
            />
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="scrapeScheduleEnabled"
                className="cursor-pointer text-sm font-medium leading-none"
              >
                Enable automatic scraping
              </label>
              <p className="text-xs text-muted-foreground">
                Automatically scrape all enabled watchlist entries on a recurring
                schedule.
              </p>
            </div>
          </div>

          {schedule?.enabled && (
            <div className="flex items-center gap-3 pl-7">
              <label className="text-sm">Every</label>
              <Input
                type="number"
                min={1}
                max={168}
                className="w-20"
                value={scheduleIntervalHours}
                onChange={(e) =>
                  setScheduleIntervalHours(
                    Math.max(1, parseInt(e.target.value, 10) || 12),
                  )
                }
              />
              <label className="text-sm">hours</label>
              <Button
                size="sm"
                variant="outline"
                onClick={handleScheduleIntervalChange}
              >
                Save
              </Button>
            </div>
          )}

          {schedule?.enabled && schedule.nextRunAt && (
            <div className="flex items-center gap-2 pl-7 text-sm text-muted-foreground">
              <Clock className="h-4 w-4" />
              <span>Next scheduled scrape: {formatDate(schedule.nextRunAt)}</span>
            </div>
          )}
        </div>
      </div>
    </SettingsSectionFrame>
  );
};
