import { useScoreAllDryRun } from "@client/hooks/useScoreAll";
import type { ScoreAllMode } from "@shared/types";
import { Loader2 } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

interface ScoreAllDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isStarting: boolean;
  onConfirm: (mode: ScoreAllMode) => Promise<unknown>;
}

const MODE_OPTIONS: Array<{ value: ScoreAllMode; label: string }> = [
  { value: "llm", label: "AI (cheapest model, 1 call per job)" },
  { value: "heuristic", label: "Quick heuristic (free, no AI)" },
];

export const ScoreAllDialog: React.FC<ScoreAllDialogProps> = ({
  open,
  onOpenChange,
  isStarting,
  onConfirm,
}) => {
  const dryRun = useScoreAllDryRun(open);
  const data = dryRun.data;
  const apiKeyConfigured = data?.apiKeyConfigured ?? false;
  const [mode, setMode] = useState<ScoreAllMode>("heuristic");

  useEffect(() => {
    if (data) setMode(data.apiKeyConfigured ? "llm" : "heuristic");
  }, [data]);

  const canConfirm = Boolean(data) && (data?.willScore ?? 0) > 0 && !isStarting;

  const handleConfirm = async () => {
    try {
      await onConfirm(mode);
      onOpenChange(false);
    } catch {
      // The hook already surfaced the error as a toast; keep the dialog open.
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Score all unscored jobs</DialogTitle>
          <DialogDescription>
            Scores discovered jobs that have no suitability score yet.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {dryRun.isLoading ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Checking unscored jobs…
            </p>
          ) : dryRun.isError ? (
            <p className="text-sm text-destructive">
              {dryRun.error instanceof Error
                ? dryRun.error.message
                : "Failed to count unscored jobs"}
            </p>
          ) : data ? (
            <p className="text-sm font-medium" data-testid="score-all-counts">
              {data.eligibleCount} unscored jobs; will score {data.willScore}
            </p>
          ) : null}

          <RadioGroup
            value={mode}
            onValueChange={(value) => setMode(value as ScoreAllMode)}
            aria-label="Scoring mode"
          >
            {MODE_OPTIONS.map((option) => {
              const id = `score-all-mode-${option.value}`;
              const disabled = option.value === "llm" && !apiKeyConfigured;
              return (
                <div key={option.value} className="flex items-center gap-2">
                  <RadioGroupItem
                    id={id}
                    value={option.value}
                    disabled={disabled}
                  />
                  <Label htmlFor={id}>{option.label}</Label>
                </div>
              );
            })}
          </RadioGroup>

          {data && !apiKeyConfigured && (
            <p className="text-xs text-muted-foreground">
              No AI API key is configured, so only the quick heuristic is
              available. Add a key in Settings to use AI scoring.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={handleConfirm} disabled={!canConfirm}>
            {isStarting && <Loader2 className="h-4 w-4 animate-spin" />}
            Start scoring
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
