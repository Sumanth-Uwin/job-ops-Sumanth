import { useSettings } from "@client/hooks/useSettings";
import type { Job } from "@shared/types.js";
import {
  CheckCircle2,
  ChevronUp,
  Edit2,
  Loader2,
  RefreshCcw,
  Sparkles,
  XCircle,
} from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import { JobDescriptionMarkdown } from "@/client/components/JobDescriptionMarkdown";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import { FitAssessment, JobHeader, TailoredSummary } from "..";
import { KbdHint } from "../KbdHint";
import { OpenJobListingButton } from "../OpenJobListingButton";
import { CollapsibleSection } from "./CollapsibleSection";
import { getRenderableJobDescription } from "./helpers";
import { ResumeMatchesPanel } from "./ResumeMatchesPanel";

interface DecideModeProps {
  job: Job;
  onGenerateCoverLetter: () => void;
  isGeneratingCoverLetter: boolean;
  onApply: () => void;
  isApplying: boolean;
  onMoveToReady: () => void;
  isMovingToReady: boolean;
  onSkip: () => void;
  isSkipping: boolean;
  onRescore: () => void;
  isRescoring: boolean;
  onEditDetails: () => void;
  onCheckSponsor?: () => Promise<void>;
}

export const DecideMode: React.FC<DecideModeProps> = ({
  job,
  onGenerateCoverLetter,
  isGeneratingCoverLetter,
  onApply,
  isApplying,
  onMoveToReady,
  isMovingToReady,
  onSkip,
  isSkipping,
  onRescore,
  isRescoring,
  onEditDetails,
  onCheckSponsor,
}) => {
  const [showDescription, setShowDescription] = useState(false);
  const jobLink = job.applicationLink || job.jobUrl;
  const { renderMarkdownInJobDescriptions } = useSettings();

  const description = useMemo(
    () => getRenderableJobDescription(job.jobDescription),
    [job.jobDescription],
  );

  return (
    <div className="flex flex-col h-full">
      <div className="space-y-4 pb-4">
        <JobHeader job={job} onCheckSponsor={onCheckSponsor} />

        <div className="flex flex-col gap-2.5 pt-2 sm:flex-row">
          {jobLink ? (
            <OpenJobListingButton
              href={jobLink}
              className="flex-1 h-11 text-sm sm:h-10 sm:text-xs"
            />
          ) : null}
          <Button
            size="default"
            onClick={onApply}
            disabled={isApplying}
            className="flex-1 h-11 text-sm bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600/30 border border-emerald-500/30 sm:h-10 sm:text-xs"
          >
            {isApplying ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="mr-2 h-4 w-4" />
            )}
            Mark Applied
            <KbdHint shortcut="a" className="ml-1.5" />
          </Button>
          <Button
            variant="outline"
            size="default"
            onClick={onMoveToReady}
            disabled={isMovingToReady}
            className="flex-1 h-11 text-sm sm:h-10 sm:text-xs"
          >
            {isMovingToReady ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="mr-2 h-4 w-4" />
            )}
            Move to Ready
          </Button>
          <Button
            variant="outline"
            size="default"
            onClick={onSkip}
            disabled={isSkipping}
            className="flex-1 h-11 text-sm text-muted-foreground hover:text-rose-500 hover:border-rose-500/30 hover:bg-rose-500/5 sm:h-10 sm:text-xs"
          >
            {isSkipping ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <XCircle className="mr-2 h-4 w-4" />
            )}
            Skip Job
            <KbdHint shortcut="s" className="ml-1.5" />
          </Button>
          <Button
            size="default"
            onClick={onGenerateCoverLetter}
            disabled={isGeneratingCoverLetter}
            className="flex-1 h-11 text-sm bg-primary/90 hover:bg-primary sm:h-10 sm:text-xs shadow-sm"
          >
            {isGeneratingCoverLetter ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="mr-2 h-4 w-4" />
            )}
            Tailor Cover Letter
          </Button>
        </div>
      </div>

      <Separator className="opacity-40" />

      <div className="flex-1 py-6 space-y-6 overflow-y-auto">
        <FitAssessment job={job} />
        <ResumeMatchesPanel job={job} />
        <TailoredSummary job={job} />

        <CollapsibleSection
          isOpen={showDescription}
          onToggle={() => setShowDescription((prev) => !prev)}
          label={`${showDescription ? "Hide" : "View"} Full Job Description`}
        >
          <div className="rounded-xl border border-border/40 bg-muted/5 p-4 mt-2 max-h-[400px] overflow-y-auto shadow-inner">
            {renderMarkdownInJobDescriptions ? (
              <JobDescriptionMarkdown description={description} />
            ) : (
              <p className="text-xs text-muted-foreground/90 whitespace-pre-wrap leading-relaxed">
                {description}
              </p>
            )}
          </div>
        </CollapsibleSection>
      </div>

      <Separator className="opacity-40" />

      <div className="pt-4 pb-2 space-y-4">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="w-full h-8 gap-2 text-xs text-muted-foreground hover:text-foreground justify-center"
            >
              More actions
              <ChevronUp className="h-3 w-3 ml-1" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="center" className="w-56">
            <DropdownMenuItem onSelect={onEditDetails}>
              <Edit2 className="mr-2 h-4 w-4" />
              Edit details
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onRescore} disabled={isRescoring}>
              <RefreshCcw
                className={
                  isRescoring ? "mr-2 h-4 w-4 animate-spin" : "mr-2 h-4 w-4"
                }
              />
              {isRescoring ? "Recalculating..." : "Recalculate match"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
};
