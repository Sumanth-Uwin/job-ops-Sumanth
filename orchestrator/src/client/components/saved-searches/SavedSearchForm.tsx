import type { SavedSearch, SavedSearchInput } from "@shared/types";
import type React from "react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  EMPTY_SAVED_SEARCH_FORM,
  formValuesToInput,
  PROVINCE_OPTIONS,
  type SavedSearchFormValues,
  searchToFormValues,
  validateSavedSearchForm,
} from "./saved-search-form";

interface SavedSearchFormProps {
  initial?: SavedSearch | null;
  saving?: boolean;
  onSubmit: (input: SavedSearchInput) => void;
  onCancel: () => void;
}

export const SavedSearchForm: React.FC<SavedSearchFormProps> = ({
  initial,
  saving = false,
  onSubmit,
  onCancel,
}) => {
  const [values, setValues] = useState<SavedSearchFormValues>(() =>
    initial ? searchToFormValues(initial) : EMPTY_SAVED_SEARCH_FORM,
  );
  const [error, setError] = useState<string | null>(null);

  const update = <K extends keyof SavedSearchFormValues>(
    key: K,
    value: SavedSearchFormValues[K],
  ) => setValues((prev) => ({ ...prev, [key]: value }));

  const toggleProvince = (code: string, checked: boolean) =>
    update(
      "provinces",
      checked
        ? [...values.provinces, code]
        : values.provinces.filter((item) => item !== code),
    );

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const problem = validateSavedSearchForm(values);
    setError(problem);
    if (problem) return;
    onSubmit(formValuesToInput(values));
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          {initial ? "Edit saved search" : "New saved search"}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form className="grid gap-5" onSubmit={submit} noValidate>
          <div className="space-y-2">
            <Label htmlFor="saved-search-name">Name</Label>
            <Input
              id="saved-search-name"
              value={values.name}
              onChange={(event) => update("name", event.target.value)}
              placeholder="Ontario software roles"
            />
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Provinces</legend>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              {PROVINCE_OPTIONS.map((option) => (
                <div
                  key={option.code}
                  className="flex items-center gap-2 text-sm"
                >
                  <Checkbox
                    id={`province-${option.code}`}
                    checked={values.provinces.includes(option.code)}
                    onCheckedChange={(checked) =>
                      toggleProvince(option.code, checked === true)
                    }
                  />
                  <Label htmlFor={`province-${option.code}`}>
                    {option.name}
                  </Label>
                </div>
              ))}
            </div>
          </fieldset>

          <div className="space-y-2">
            <Label htmlFor="saved-search-cities">Cities</Label>
            <Input
              id="saved-search-cities"
              value={values.cities}
              onChange={(event) => update("cities", event.target.value)}
              placeholder="Toronto, Waterloo"
            />
            <p className="text-xs text-muted-foreground">
              Separate with commas.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <Switch
              id="saved-search-remote"
              checked={values.remoteOk}
              onCheckedChange={(checked) => update("remoteOk", checked)}
            />
            <Label htmlFor="saved-search-remote">Accept remote jobs</Label>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="saved-search-categories">Categories</Label>
              <Input
                id="saved-search-categories"
                value={values.categories}
                onChange={(event) => update("categories", event.target.value)}
                placeholder="Software, Data"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="saved-search-keywords">Keywords</Label>
              <Input
                id="saved-search-keywords"
                value={values.keywords}
                onChange={(event) => update("keywords", event.target.value)}
                placeholder="typescript, react"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="saved-search-exclude">Exclude words</Label>
              <Input
                id="saved-search-exclude"
                value={values.excludeWords}
                onChange={(event) => update("excludeWords", event.target.value)}
                placeholder="intern, senior"
              />
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Switch
              id="saved-search-enabled"
              checked={values.enabled}
              onCheckedChange={(checked) => update("enabled", checked)}
            />
            <Label htmlFor="saved-search-enabled">Enabled</Label>
          </div>

          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}

          <div className="flex gap-2">
            <Button type="submit" disabled={saving}>
              {saving ? "Saving..." : "Save search"}
            </Button>
            <Button type="button" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
};
