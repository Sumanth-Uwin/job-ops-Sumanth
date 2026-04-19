import * as api from "@client/api";
import {
  useMarkAsAppliedMutation,
  useSkipJobMutation,
} from "@client/hooks/queries/useJobMutations";
import { useRescoreJob } from "@client/hooks/useRescoreJob";
import type { Job } from "@shared/types.js";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { trackProductEvent } from "@/lib/analytics";
import { JobDetailsEditDrawer } from "../JobDetailsEditDrawer";
import { DecideMode } from "./DecideMode";
import { EmptyState } from "./EmptyState";
import { ProcessingState } from "./ProcessingState";
import { TailorMode } from "./TailorMode";

type PanelMode = "decide" | "tailor";

interface DiscoveredPanelProps {
  job: Job | null;
  onJobUpdated: () => void | Promise<void>;
  onJobMoved: (jobId: string) => void;
  onTailoringDirtyChange?: (isDirty: boolean) => void;
}

export const DiscoveredPanel: React.FC<DiscoveredPanelProps> = ({
  job,
  onJobUpdated,
  onJobMoved,
  onTailoringDirtyChange,
}) => {
  const [mode, setMode] = useState<PanelMode>("decide");
  const [isSkipping, setIsSkipping] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [isMovingToReady, setIsMovingToReady] = useState(false);
  const [isGeneratingCoverLetter, setIsGeneratingCoverLetter] = useState(false);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [isEditDetailsOpen, setIsEditDetailsOpen] = useState(false);
  const previousJobIdRef = useRef<string | null>(null);
  const markAsAppliedMutation = useMarkAsAppliedMutation();
  const skipJobMutation = useSkipJobMutation();
  const { isRescoring, rescoreJob } = useRescoreJob(onJobUpdated);

  useEffect(() => {
    const currentJobId = job?.id ?? null;
    if (previousJobIdRef.current === currentJobId) return;
    previousJobIdRef.current = currentJobId;
    setMode("decide");
    setIsSkipping(false);
    setIsApplying(false);
    setIsGeneratingCoverLetter(false);
    setIsFinalizing(false);
    setIsEditDetailsOpen(false);
    onTailoringDirtyChange?.(false);
  }, [job?.id, onTailoringDirtyChange]);

  useEffect(() => {
    if (mode !== "tailor") {
      onTailoringDirtyChange?.(false);
    }
  }, [mode, onTailoringDirtyChange]);

  useEffect(() => {
    return () => onTailoringDirtyChange?.(false);
  }, [onTailoringDirtyChange]);

  const handleSkip = async () => {
    if (!job) return;
    try {
      setIsSkipping(true);
      await skipJobMutation.mutateAsync(job.id);
      trackProductEvent("jobs_job_action_completed", {
        action: "skip",
        result: "success",
        from_status: job.status,
        to_status: "skipped",
      });
      toast.message("Job skipped");
      onJobMoved(job.id);
      await onJobUpdated();
    } catch (error) {
      trackProductEvent("jobs_job_action_completed", {
        action: "skip",
        result: "error",
        from_status: job.status,
        to_status: "skipped",
      });
      const message =
        error instanceof Error ? error.message : "Failed to skip job";
      toast.error(message);
    } finally {
      setIsSkipping(false);
    }
  };

  const handleMoveToReady = async () => {
    if (!job) return;
    try {
      setIsMovingToReady(true);
      await api.processJob(job.id);
      trackProductEvent("jobs_job_action_completed", {
        action: "process_job",
        result: "success",
        from_status: job.status,
        to_status: "ready",
      });
      toast.success("Job moved to Ready");
      onJobMoved(job.id);
      await onJobUpdated();
    } catch (error) {
      trackProductEvent("jobs_job_action_completed", {
        action: "process_job",
        result: "error",
        from_status: job.status,
        to_status: "ready",
      });
      const message =
        error instanceof Error ? error.message : "Failed to move job to Ready";
      toast.error(message);
    } finally {
      setIsMovingToReady(false);
    }
  };

  const handleFinalize = async () => {
    if (!job) return;
    try {
      setIsFinalizing(true);
      await api.processJob(job.id);
      trackProductEvent("jobs_job_action_completed", {
        action: "process_job",
        result: "success",
        from_status: job.status,
        to_status: "ready",
      });

      toast.success("Job moved to Ready", {
        description: "Your tailored PDF has been generated.",
      });

      onJobMoved(job.id);
      await onJobUpdated();
    } catch (error) {
      trackProductEvent("jobs_job_action_completed", {
        action: "process_job",
        result: "error",
        from_status: job.status,
        to_status: "ready",
      });
      const message =
        error instanceof Error ? error.message : "Failed to finalize job";
      toast.error(message);
    } finally {
      setIsFinalizing(false);
    }
  };

  const handleApply = async () => {
    if (!job) return;
    try {
      setIsApplying(true);
      await markAsAppliedMutation.mutateAsync(job.id);
      trackProductEvent("jobs_job_action_completed", {
        action: "mark_applied",
        result: "success",
        from_status: job.status,
        to_status: "applied",
      });
      toast.success("Marked as applied");
      onJobMoved(job.id);
      await onJobUpdated();
    } catch (error) {
      trackProductEvent("jobs_job_action_completed", {
        action: "mark_applied",
        result: "error",
        from_status: job.status,
        to_status: "applied",
      });
      const message =
        error instanceof Error ? error.message : "Failed to mark as applied";
      toast.error(message);
    } finally {
      setIsApplying(false);
    }
  };

  const handleGenerateCoverLetter = async () => {
    if (!job) return;
    try {
      setIsGeneratingCoverLetter(true);
      const result = await api.generateCoverLetter(job.id);
      trackProductEvent("jobs_job_action_completed", {
        action: "generate_cover_letter",
        result: "success",
        from_status: job.status,
      });
      toast.success("Cover letter generated");
      if (result.coverLetterPath) {
        window.open(
          `/pdfs/cover-letter_${job.id}.pdf?v=${encodeURIComponent(new Date().toISOString())}`,
          "_blank",
          "noopener,noreferrer",
        );
      }
    } catch (error) {
      trackProductEvent("jobs_job_action_completed", {
        action: "generate_cover_letter",
        result: "error",
        from_status: job.status,
      });
      const message =
        error instanceof Error
          ? error.message
          : "Failed to generate cover letter";
      toast.error(message);
    } finally {
      setIsGeneratingCoverLetter(false);
    }
  };

  const handleRescore = () => rescoreJob(job?.id);

  if (!job) {
    return <EmptyState />;
  }

  if (job.status === "processing") {
    return <ProcessingState />;
  }

  return (
    <div className="h-full">
      {mode === "decide" ? (
        <DecideMode
          job={job}
          onGenerateCoverLetter={handleGenerateCoverLetter}
          isGeneratingCoverLetter={isGeneratingCoverLetter}
          onApply={handleApply}
          isApplying={isApplying}
          onMoveToReady={handleMoveToReady}
          isMovingToReady={isMovingToReady}
          onSkip={handleSkip}
          isSkipping={isSkipping}
          onRescore={handleRescore}
          isRescoring={isRescoring}
          onEditDetails={() => setIsEditDetailsOpen(true)}
          onCheckSponsor={async () => {
            try {
              await api.checkSponsor(job.id);
              trackProductEvent("jobs_job_action_completed", {
                action: "check_sponsor",
                result: "success",
                from_status: job.status,
              });
              await onJobUpdated();
            } catch (error) {
              trackProductEvent("jobs_job_action_completed", {
                action: "check_sponsor",
                result: "error",
                from_status: job.status,
              });
              throw error;
            }
          }}
        />
      ) : (
        <TailorMode
          job={job}
          onBack={() => setMode("decide")}
          onFinalize={handleFinalize}
          isFinalizing={isFinalizing}
          onDirtyChange={onTailoringDirtyChange}
        />
      )}

      <JobDetailsEditDrawer
        open={isEditDetailsOpen}
        onOpenChange={setIsEditDetailsOpen}
        job={job}
        onJobUpdated={onJobUpdated}
      />
    </div>
  );
};

export default DiscoveredPanel;
