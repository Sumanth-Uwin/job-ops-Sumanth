import { useScoreAll } from "@client/hooks/useScoreAll";
import { Gauge, Loader2, Square } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ScoreAllDialog } from "./ScoreAllDialog";

interface ScoreAllControlProps {
  isPipelineRunning: boolean;
}

/** Header control: opens the score-all dialog, or shows progress + cancel. */
export const ScoreAllControl: React.FC<ScoreAllControlProps> = ({
  isPipelineRunning,
}) => {
  const [dialogOpen, setDialogOpen] = useState(false);
  const { status, isRunning, start, isStarting, cancel, isCancelling } =
    useScoreAll();

  if (isRunning && status) {
    return (
      <div className="flex items-center gap-2">
        <output className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {`Scoring ${status.scored}/${status.total} (failed ${status.failed})`}
        </output>
        <Button
          size="sm"
          variant="destructive"
          onClick={cancel}
          disabled={isCancelling}
          aria-label="Cancel scoring"
          className="gap-2"
        >
          <Square className="h-4 w-4" />
          <span className="hidden sm:inline">Cancel scoring</span>
        </Button>
      </div>
    );
  }

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={() => setDialogOpen(true)}
        disabled={isPipelineRunning}
        aria-label="Score all"
        title={
          isPipelineRunning
            ? "Unavailable while the pipeline is running"
            : undefined
        }
        className="gap-2"
      >
        <Gauge className="h-4 w-4" />
        <span className="hidden sm:inline">Score all</span>
      </Button>
      <ScoreAllDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        isStarting={isStarting}
        onConfirm={start}
      />
    </>
  );
};
