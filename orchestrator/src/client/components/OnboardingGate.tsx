import * as api from "@client/api";
import { useDemoInfo } from "@client/hooks/useDemoInfo";
import { useSettings } from "@client/hooks/useSettings";
import { SettingsInput } from "@client/pages/settings/components/SettingsInput";
import {
  getLlmProviderConfig,
  LLM_PROVIDER_LABELS,
  LLM_PROVIDERS,
  normalizeLlmProvider,
} from "@client/pages/settings/utils";
import { getDefaultModelForProvider } from "@shared/settings-registry";
import type { UpdateSettingsInput } from "@shared/settings-schema.js";
import type { ResumeProfile, ValidationResult } from "@shared/types.js";
import { Check } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

type ValidationState = ValidationResult & { checked: boolean };

type OnboardingFormData = {
  llmProvider: string;
  llmBaseUrl: string;
  llmApiKey: string;
  latexSource: string;
};

type LatexReviewState = {
  summary: string;
  skills: string;
  experience: string;
  projects: string;
  education: string;
};

const EMPTY_LATEX_REVIEW: LatexReviewState = {
  summary: "",
  skills: "",
  experience: "",
  projects: "",
  education: "",
};

function getEducationItems(profile: ResumeProfile): Array<{
  institution?: string;
  area?: string;
  date?: string;
  summary?: string;
}> {
  const educationSection = profile.sections?.education as
    | {
        items?: Array<{
          institution?: string;
          area?: string;
          date?: string;
          summary?: string;
        }>;
      }
    | undefined;

  return Array.isArray(educationSection?.items) ? educationSection.items : [];
}

function serializeProfileForLatexReview(profile: ResumeProfile): LatexReviewState {
  const skills = (profile.sections?.skills?.items ?? [])
    .map((item) => item.description || item.name)
    .join("\n");
  const experience = (profile.sections?.experience?.items ?? [])
    .map((item) =>
      [item.company, item.position, item.date, item.summary]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");
  const projects = (profile.sections?.projects?.items ?? [])
    .map((item) =>
      [item.name, item.description, item.date, item.summary]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");
  const education = getEducationItems(profile)
    .map((item) =>
      [item.institution, item.area, item.date, item.summary]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");

  return {
    summary:
      profile.basics?.summary ?? profile.sections?.summary?.content ?? "",
    skills,
    experience,
    projects,
    education,
  };
}

function buildLatexReviewProfile(review: LatexReviewState): ResumeProfile {
  const toBlocks = (value: string) =>
    value
      .split(/\n\s*\n/)
      .map((block) => block.trim())
      .filter(Boolean);

  return {
    basics: {
      summary: review.summary.trim() || undefined,
    },
    sections: {
      ...(review.summary.trim()
        ? {
            summary: {
              id: "summary",
              visible: true,
              name: "Summary",
              content: review.summary.trim(),
            },
          }
        : {}),
      skills: {
        id: "skills",
        visible: Boolean(review.skills.trim()),
        name: "Skills",
        items: review.skills
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line, index) => ({
            id: `skill-${index + 1}`,
            name: line.split(/[:,-]/)[0]?.trim() || line,
            description: line,
            level: 3,
            keywords: [],
            visible: true,
          })),
      },
      experience: {
        id: "experience",
        visible: Boolean(review.experience.trim()),
        name: "Experience",
        items: toBlocks(review.experience).map((block, index) => {
          const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
          return {
            id: `experience-${index + 1}`,
            company: lines[0] ?? "Unknown Company",
            position: lines[1] ?? "",
            location: "",
            date: lines[2] ?? "",
            summary: lines.slice(3).join("\n") || "",
            visible: true,
          };
        }),
      },
      projects: {
        id: "projects",
        visible: Boolean(review.projects.trim()),
        name: "Projects",
        items: toBlocks(review.projects).map((block, index) => {
          const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
          return {
            id: `project-${index + 1}`,
            name: lines[0] ?? "Untitled Project",
            description: lines[1] ?? "",
            date: lines[2] ?? "",
            summary: lines.slice(3).join("\n") || "",
            visible: true,
            keywords: [],
          };
        }),
      },
      education: {
        id: "education",
        visible: Boolean(review.education.trim()),
        name: "Education",
        items: toBlocks(review.education).map((block, index) => {
          const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
          return {
            id: `education-${index + 1}`,
            institution: lines[0] ?? "Unknown Institution",
            area: lines[1] ?? "",
            studyType: "",
            score: "",
            date: lines[2] ?? "",
            summary: lines.slice(3).join("\n") || "",
            visible: true,
          };
        }),
      },
    },
  };
}

const EMPTY_VALIDATION_STATE: ValidationState = {
  valid: false,
  message: null,
  checked: false,
};

function getStepPrimaryLabel(input: {
  currentStep: string | null;
  llmValidated: boolean;
  baseResumeValidated: boolean;
  latexPreviewReady?: boolean;
}): string {
  const toLabel = (isValidated: boolean): string =>
    isValidated ? "Revalidate" : "Validate";

  if (input.currentStep === "llm") return toLabel(input.llmValidated);
  if (input.currentStep === "resumesetup") {
    return input.latexPreviewReady ? "Save Profile" : "Preview Parse";
  }
  return "Validate";
}

export const OnboardingGate: React.FC = () => {
  const {
    settings,
    isLoading: settingsLoading,
    refreshSettings,
  } = useSettings();

  const [isSavingEnv, setIsSavingEnv] = useState(false);
  const [isValidatingLlm, setIsValidatingLlm] = useState(false);
  const [isValidatingBaseResume, setIsValidatingBaseResume] = useState(false);
  const [llmValidation, setLlmValidation] = useState<ValidationState>(
    EMPTY_VALIDATION_STATE,
  );
  const [baseResumeValidation, setBaseResumeValidation] =
    useState<ValidationState>(EMPTY_VALIDATION_STATE);
  const [latexReview, setLatexReview] =
    useState<LatexReviewState>(EMPTY_LATEX_REVIEW);
  const [latexPreviewReady, setLatexPreviewReady] = useState(false);
  const [isSavingLatexProfile, setIsSavingLatexProfile] = useState(false);
  const [currentStep, setCurrentStep] = useState<string | null>(null);
  const demoInfo = useDemoInfo();
  const demoMode = demoInfo?.demoMode ?? false;

  const { control, watch, getValues, reset, setValue } =
    useForm<OnboardingFormData>({
      defaultValues: {
        llmProvider: "",
        llmBaseUrl: "",
        llmApiKey: "",
        latexSource: "",
      },
    });

  const llmProvider = watch("llmProvider");

  const validateLlm = useCallback(async () => {
    const values = getValues();
    const selectedProvider = normalizeLlmProvider(
      values.llmProvider || settings?.llmProvider?.value || "openrouter",
    );
    const providerConfig = getLlmProviderConfig(selectedProvider);
    const { requiresApiKey, showBaseUrl } = providerConfig;

    setIsValidatingLlm(true);
    try {
      const result = await api.validateLlm({
        provider: selectedProvider,
        baseUrl: showBaseUrl
          ? values.llmBaseUrl.trim() || undefined
          : undefined,
        apiKey: requiresApiKey
          ? values.llmApiKey.trim() || undefined
          : undefined,
      });
      setLlmValidation({ ...result, checked: true });
      return result;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "LLM validation failed";
      const result = { valid: false, message };
      setLlmValidation({ ...result, checked: true });
      return result;
    } finally {
      setIsValidatingLlm(false);
    }
  }, [getValues, settings?.llmProvider]);

  const validateBaseResume = useCallback(async () => {
    setIsValidatingBaseResume(true);
    try {
      const result = await api.validateResumeConfig();
      setBaseResumeValidation({ ...result, checked: true });
      return result;
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Base resume validation failed";
      const result = { valid: false, message };
      setBaseResumeValidation({ ...result, checked: true });
      return result;
    } finally {
      setIsValidatingBaseResume(false);
    }
  }, []);

  const selectedProvider = normalizeLlmProvider(
    llmProvider || settings?.llmProvider?.value || "openrouter",
  );
  const providerConfig = getLlmProviderConfig(selectedProvider);
  const {
    normalizedProvider,
    showApiKey,
    showBaseUrl,
    requiresApiKey: requiresLlmKey,
  } = providerConfig;

  const llmKeyHint = settings?.llmApiKeyHint ?? null;
  const hasLlmKey = Boolean(llmKeyHint);
  const hasCheckedValidations =
    (requiresLlmKey ? llmValidation.checked : true) &&
    baseResumeValidation.checked;
  const llmValidated = requiresLlmKey ? llmValidation.valid : true;
  const shouldOpen =
    !demoMode &&
    Boolean(settings && !settingsLoading) &&
    hasCheckedValidations &&
    !(llmValidated && baseResumeValidation.valid);

  // Initialize form values from settings
  useEffect(() => {
    if (settings) {
      reset({
        llmProvider: settings.llmProvider?.value || "",
        llmBaseUrl: settings.llmBaseUrl?.value || "",
        llmApiKey: "",
        latexSource: "",
      });
    }
  }, [settings, reset]);

  // Clear base URL when provider doesn't require it
  useEffect(() => {
    if (!showBaseUrl) {
      setValue("llmBaseUrl", "");
    }
  }, [showBaseUrl, setValue]);

  // Reset LLM validation when provider changes
  useEffect(() => {
    if (!selectedProvider) return;
    setLlmValidation({ valid: false, message: null, checked: false });
  }, [selectedProvider]);

  const steps = useMemo(
    () => [
      {
        id: "llm",
        label: "LLM Provider",
        subtitle: "Provider + credentials",
        complete: llmValidated,
        disabled: false,
      },
      {
        id: "resumesetup",
        label: "Save LaTeX Profile",
        subtitle: "Parse and review extracted sections",
        complete: baseResumeValidation.valid,
        disabled: false,
      },
    ],
    [llmValidated, baseResumeValidation.valid],
  );

  const defaultStep = steps.find((step) => !step.complete)?.id ?? steps[0]?.id;

  useEffect(() => {
    if (!shouldOpen) return;
    if (!currentStep && defaultStep) {
      setCurrentStep(defaultStep);
    }
  }, [currentStep, defaultStep, shouldOpen]);

  const runAllValidations = useCallback(async () => {
    if (!settings) return;
    const validations: Promise<ValidationResult>[] = [];
    if (requiresLlmKey) {
      validations.push(validateLlm());
    } else {
      setLlmValidation({ valid: true, message: null, checked: true });
    }
    validations.push(validateBaseResume());

    const results = await Promise.allSettled(validations);

    const failed = results.find((result) => result.status === "rejected");
    if (failed) {
      const reason = failed.status === "rejected" ? failed.reason : null;
      const message =
        reason instanceof Error ? reason.message : "Validation checks failed";
      toast.error(message);
    }
  }, [settings, requiresLlmKey, validateLlm, validateBaseResume]);

  // Run validations on mount when needed
  useEffect(() => {
    if (demoMode) return;
    if (!settings || settingsLoading) return;
    const needsValidation =
      (requiresLlmKey ? !llmValidation.checked : false) ||
      !baseResumeValidation.checked;
    if (!needsValidation) return;
    void runAllValidations();
  }, [
    settings,
    settingsLoading,
    requiresLlmKey,
    llmValidation.checked,
    baseResumeValidation.checked,
    runAllValidations,
    demoMode,
  ]);

  const handleSaveLlm = async (): Promise<boolean> => {
    const values = getValues();
    const apiKeyValue = values.llmApiKey.trim();
    const baseUrlValue = values.llmBaseUrl.trim();

    if (requiresLlmKey && !apiKeyValue && !hasLlmKey) {
      toast.info("Add your LLM API key to continue");
      return false;
    }

    try {
      const validation = requiresLlmKey
        ? await validateLlm()
        : { valid: true, message: null };

      if (!validation.valid) {
        toast.error(validation.message || "LLM validation failed");
        return false;
      }

      const update: Partial<UpdateSettingsInput> = {
        llmProvider: normalizedProvider,
        llmBaseUrl: showBaseUrl ? baseUrlValue || null : null,
        model: null,
        modelScorer: null,
        modelTailoring: null,
        modelProjectSelection: null,
      };

      if (showApiKey && apiKeyValue) {
        update.llmApiKey = apiKeyValue;
      }

      setIsSavingEnv(true);
      await api.updateSettings(update);
      await refreshSettings();
      setValue("llmApiKey", "");
      const defaultModel = getDefaultModelForProvider(normalizedProvider);
      toast.success("LLM provider connected", {
        description:
          normalizedProvider === "openai" || normalizedProvider === "gemini"
            ? `Default for ${providerConfig.label}: ${defaultModel}.`
            : "Select the model manually in Settings > Model.",
      });
      return true;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to save LLM settings";
      toast.error(message);
      return false;
    } finally {
      setIsSavingEnv(false);
    }
  };

  const handleSaveBaseResume = async (): Promise<boolean> => {
    const values = getValues();

    if (!latexPreviewReady) {
      if (!values.latexSource.trim()) {
        toast.info("Paste your LaTeX resume to continue");
        return false;
      }
      try {
        const preview = await api.previewLatexProfile({
          latex: values.latexSource,
        });
        setLatexReview(serializeProfileForLatexReview(preview));
        setLatexPreviewReady(true);
        toast.success("LaTeX parsed. Review the extracted fields and save.");
        return false;
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "Failed to parse LaTeX",
        );
        return false;
      }
    }

    try {
      setIsSavingLatexProfile(true);
      await api.updateSettings({
        profileSource: "latex",
        pdfRenderer: "latex",
      });
      await api.saveLatexProfile({
        latex: values.latexSource,
        profile: buildLatexReviewProfile(latexReview),
      });
      const validation = await validateBaseResume();
      if (!validation.valid) {
        toast.error(validation.message || "LaTeX profile validation failed");
        return false;
      }
      await refreshSettings();
      toast.success("LaTeX profile saved");
      return true;
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Failed to save LaTeX profile",
      );
      return false;
    } finally {
      setIsSavingLatexProfile(false);
    }
  };

  const resolvedStepIndex = currentStep
    ? steps.findIndex((step) => step.id === currentStep)
    : 0;
  const stepIndex = resolvedStepIndex >= 0 ? resolvedStepIndex : 0;
  const completedSteps = steps.filter((step) => step.complete).length;
  const progressValue =
    steps.length > 0 ? Math.round((completedSteps / steps.length) * 100) : 0;
  const isBusy =
    isSavingEnv ||
    settingsLoading ||
    isValidatingLlm ||
    isValidatingBaseResume ||
    isSavingLatexProfile;
  const canGoBack = stepIndex > 0;

  const handlePrimaryAction = async () => {
    if (!currentStep) return;
    if (currentStep === "llm") {
      const saved = await handleSaveLlm();
      if (saved) {
        setCurrentStep("resumesetup");
      }
      return;
    }
    if (currentStep === "resumesetup") {
      await handleSaveBaseResume();
      return;
    }
  };

  const handleBack = () => {
    if (!canGoBack) return;
    setCurrentStep(steps[stepIndex - 1]?.id ?? currentStep);
  };

  if (!shouldOpen || !currentStep) return null;

  return (
    <AlertDialog open>
      <AlertDialogContent
        className="max-w-3xl max-h-[90vh] overflow-hidden p-0"
        onEscapeKeyDown={(event) => event.preventDefault()}
      >
        <div className="space-y-6 px-6 py-6 max-h-[calc(90vh-3.5rem)] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>Welcome to Job Ops</AlertDialogTitle>
            <AlertDialogDescription>
              Let's get your workspace ready. Add your keys and resume once,
              then the pipeline can run end-to-end.
            </AlertDialogDescription>
          </AlertDialogHeader>

          <Tabs value={currentStep} onValueChange={setCurrentStep}>
            <TabsList className="grid h-auto w-full grid-cols-1 gap-2 border-b border-border/60 bg-transparent p-0 text-left sm:grid-cols-2">
              {steps.map((step, index) => {
                const isActive = step.id === currentStep;
                const isComplete = step.complete;

                return (
                  <FieldLabel
                    key={step.id}
                    className={cn(
                      "w-full [&>[data-slot=field]]:border-0 [&>[data-slot=field]]:p-0 [&>[data-slot=field]]:rounded-none",
                      step.disabled && "opacity-50 cursor-not-allowed",
                    )}
                  >
                    <TabsTrigger
                      value={step.id}
                      disabled={step.disabled}
                      className={cn(
                        "w-full rounded-md hover:bg-muted/60 border-b-2 border-transparent px-3 py-4 text-left shadow-none",
                        isActive
                          ? "border-primary !bg-muted/60 text-foreground"
                          : "text-muted-foreground",
                      )}
                    >
                      <Field orientation="horizontal" className="items-start">
                        <FieldContent>
                          <FieldTitle>{step.label}</FieldTitle>
                          <FieldDescription>{step.subtitle}</FieldDescription>
                        </FieldContent>
                        <span
                          className={cn(
                            "mt-0.5 flex h-6 w-6 items-center justify-center rounded-md text-xs font-semibold",
                            isComplete
                              ? "bg-primary text-primary-foreground"
                              : "bg-muted text-muted-foreground",
                          )}
                        >
                          {isComplete ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            index + 1
                          )}
                        </span>
                      </Field>
                    </TabsTrigger>
                  </FieldLabel>
                );
              })}
            </TabsList>

            <TabsContent value="llm" className="space-y-4 pt-6">
              <div>
                <p className="text-sm font-semibold">Connect LLM provider</p>
                <p className="text-xs text-muted-foreground">
                  Used for job scoring, summaries, and tailoring.
                </p>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <label htmlFor="llmProvider" className="text-sm font-medium">
                    Provider
                  </label>
                  <Controller
                    name="llmProvider"
                    control={control}
                    render={({ field }) => (
                      <Select
                        value={selectedProvider}
                        onValueChange={(value) => {
                          field.onChange(value);
                        }}
                        disabled={isSavingEnv}
                      >
                        <SelectTrigger id="llmProvider">
                          <SelectValue placeholder="Select provider" />
                        </SelectTrigger>
                        <SelectContent>
                          {LLM_PROVIDERS.map((provider) => (
                            <SelectItem key={provider} value={provider}>
                              {LLM_PROVIDER_LABELS[provider]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                  <p className="text-xs text-muted-foreground">
                    {providerConfig.providerHint}
                  </p>
                </div>
                {showBaseUrl && (
                  <Controller
                    name="llmBaseUrl"
                    control={control}
                    render={({ field }) => (
                      <SettingsInput
                        label="LLM base URL"
                        inputProps={{
                          name: "llmBaseUrl",
                          value: field.value,
                          onChange: field.onChange,
                        }}
                        placeholder={providerConfig.baseUrlPlaceholder}
                        helper={providerConfig.baseUrlHelper}
                        disabled={isSavingEnv}
                      />
                    )}
                  />
                )}
                {showApiKey && (
                  <Controller
                    name="llmApiKey"
                    control={control}
                    render={({ field }) => (
                      <SettingsInput
                        label="LLM API key"
                        inputProps={{
                          name: "llmApiKey",
                          value: field.value,
                          onChange: field.onChange,
                        }}
                        type="password"
                        placeholder="Enter key"
                        helper={
                          llmKeyHint
                            ? `${providerConfig.keyHelper}. Leave blank to use the saved key.`
                            : providerConfig.keyHelper
                        }
                        disabled={isSavingEnv}
                      />
                    )}
                  />
                )}
              </div>
            </TabsContent>

            <TabsContent value="resumesetup" className="space-y-4 pt-6">
              <div className="space-y-4">
                <div>
                  <p className="text-sm font-semibold">Paste LaTeX resume</p>
                  <p className="text-xs text-muted-foreground">
                    Accepts LaTeX source text, extracts common sections,
                    and lets you review the parsed summary, skills, experience,
                    projects, and education before saving.
                  </p>
                </div>
                <Controller
                  name="latexSource"
                  control={control}
                  render={({ field }) => (
                    <Textarea
                      value={field.value}
                      onChange={field.onChange}
                      rows={12}
                      placeholder={"Paste your .tex content here"}
                    />
                  )}
                />
                {latexPreviewReady ? (
                  <div className="space-y-4">
                    <div>
                      <p className="text-sm font-semibold">Review extracted profile</p>
                      <p className="text-xs text-muted-foreground">
                        Summary is optional. Edit any extracted section before
                        saving the local profile.
                      </p>
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium" htmlFor="latex-summary">
                        Summary (optional)
                      </label>
                      <Textarea
                        id="latex-summary"
                        value={latexReview.summary}
                        onChange={(event) =>
                          setLatexReview((current) => ({
                            ...current,
                            summary: event.target.value,
                          }))
                        }
                        rows={4}
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium" htmlFor="latex-skills">
                        Skills
                      </label>
                      <Textarea
                        id="latex-skills"
                        value={latexReview.skills}
                        onChange={(event) =>
                          setLatexReview((current) => ({
                            ...current,
                            skills: event.target.value,
                          }))
                        }
                        rows={6}
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium" htmlFor="latex-experience">
                        Experience
                      </label>
                      <Textarea
                        id="latex-experience"
                        value={latexReview.experience}
                        onChange={(event) =>
                          setLatexReview((current) => ({
                            ...current,
                            experience: event.target.value,
                          }))
                        }
                        rows={8}
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium" htmlFor="latex-projects">
                        Projects
                      </label>
                      <Textarea
                        id="latex-projects"
                        value={latexReview.projects}
                        onChange={(event) =>
                          setLatexReview((current) => ({
                            ...current,
                            projects: event.target.value,
                          }))
                        }
                        rows={8}
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium" htmlFor="latex-education">
                        Education
                      </label>
                      <Textarea
                        id="latex-education"
                        value={latexReview.education}
                        onChange={(event) =>
                          setLatexReview((current) => ({
                            ...current,
                            education: event.target.value,
                          }))
                        }
                        rows={6}
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            </TabsContent>
          </Tabs>

          <div className="flex items-center justify-between">
            <Button
              variant="outline"
              onClick={handleBack}
              disabled={!canGoBack || isBusy}
            >
              Back
            </Button>
            <div className="flex items-center gap-2">
              <Button onClick={handlePrimaryAction} disabled={isBusy}>
                {isBusy
                  ? "Validating..."
                  : getStepPrimaryLabel({
                      currentStep,
                      llmValidated,
                      baseResumeValidated: baseResumeValidation.valid,
                      latexPreviewReady,
                    })}
              </Button>
            </div>
          </div>

          <Progress value={progressValue} className="h-2" />
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
};
