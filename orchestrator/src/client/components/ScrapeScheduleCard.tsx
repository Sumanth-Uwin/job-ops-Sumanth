import * as api from "@client/api";
import type { ScrapeScheduleConfig } from "@shared/types";
import type React from "react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";

const formatDate = (date: string | null) => {
  if (!date) return "—";
  return new Date(date).toLocaleString();
};

// Turns the company watchlist scrape on or off. The value is saved in the
// database through the schedule API.
export const ScrapeScheduleCard: React.FC = () => {
  const [schedule, setSchedule] = useState<ScrapeScheduleConfig | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .getScrapeSchedule()
      .then((data) => {
        if (!cancelled) setSchedule(data);
      })
      .catch((error) => {
        if (!cancelled) {
          toast.error(
            error instanceof Error ? error.message : "Failed to load schedule",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleToggle = async (enabled: boolean) => {
    setIsSaving(true);
    try {
      const updated = await api.updateScrapeSchedule({ enabled });
      setSchedule(updated);
      toast.success(
        enabled
          ? "Scheduled scrape turned on."
          : "Scheduled scrape turned off.",
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to update schedule",
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Company scrape schedule</CardTitle>
        <CardDescription>
          Scrapes enabled watchlist companies automatically every{" "}
          {schedule?.intervalHours ?? 12} hours.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium">
            {schedule?.enabled ? "On" : "Off"}
          </span>
          {schedule?.enabled && (
            <span className="text-xs text-muted-foreground">
              Next run: {formatDate(schedule.nextRunAt)}
            </span>
          )}
        </div>
        <Switch
          aria-label="Turn company scrape schedule on or off"
          checked={schedule?.enabled ?? false}
          onCheckedChange={(checked) => void handleToggle(checked)}
          disabled={!schedule || isSaving}
        />
      </CardContent>
    </Card>
  );
};
