import type { ExperiencePriority } from "@shared/types.js";
import { EXPERIENCE_PRIORITY_OPTIONS } from "@shared/types.js";
import type React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

interface ExperienceFilterCardProps {
  experienceFilter: ExperiencePriority[];
  onExperienceFilterChange: (value: ExperiencePriority[]) => void;
  includeUnknownExperience: boolean;
  onIncludeUnknownExperienceChange: (value: boolean) => void;
}

export const ExperienceFilterCard: React.FC<ExperienceFilterCardProps> = ({
  experienceFilter,
  onExperienceFilterChange,
  includeUnknownExperience,
  onIncludeUnknownExperienceChange,
}) => {
  const toggle = (value: ExperiencePriority) => {
    onExperienceFilterChange(
      experienceFilter.includes(value)
        ? experienceFilter.filter((item) => item !== value)
        : [...experienceFilter, value],
    );
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle>Experience</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {EXPERIENCE_PRIORITY_OPTIONS.map((option) => {
            const selected = experienceFilter.includes(option.value);
            return (
              <Button
                key={option.value}
                type="button"
                size="sm"
                variant={selected ? "default" : "outline"}
                aria-pressed={selected}
                onClick={() => toggle(option.value)}
              >
                {option.label}
              </Button>
            );
          })}
        </div>

        {experienceFilter.length > 0 && (
          <div className="flex items-center gap-2">
            <Switch
              id="include-unknown-experience"
              checked={includeUnknownExperience}
              onCheckedChange={(checked) =>
                onIncludeUnknownExperienceChange(checked === true)
              }
            />
            <Label htmlFor="include-unknown-experience">
              Include jobs with unknown experience
            </Label>
          </div>
        )}

        <p className="text-xs text-muted-foreground">
          Many listings don&apos;t state a detectable experience level. No
          selection shows all jobs.
        </p>
      </CardContent>
    </Card>
  );
};
