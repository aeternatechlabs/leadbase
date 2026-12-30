"use client";

import { aiCallLanguages, type AiCallLanguage, type AiProgrammeInput } from "@leadbase/shared";
import {
  Button,
  ChipToggle,
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsCard,
  Switch,
  toast,
} from "@leadbase/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { LineTargeting } from "@/components/line-targeting";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { callApi, callKeys, type AiProgramme, type AiProgrammeSettings } from "@/lib/ai-calls-api";

const languages = Object.keys(aiCallLanguages) as AiCallLanguage[];

function ProgrammeForm({
  id,
  initial,
  lines,
  onClose,
  onSaved,
}: {
  id: string | null;
  initial: AiProgrammeInput;
  lines: AiProgrammeSettings["lines"];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  return (
    <form
      className="grid gap-4 rounded-input border border-border p-4"
      onSubmit={async (event) => {
        event.preventDefault();
        setSaving(true);
        try {
          await callApi.saveProgramme(id, form);
          toast.success("AI programme saved");
          onSaved();
        } catch (error) {
          toastError(error);
        } finally {
          setSaving(false);
        }
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="programme-name" label="Programme name">
          <Input
            id="programme-name"
            required
            maxLength={100}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </Field>
        <Field id="programme-line" label="Business line">
          <Select
            value={form.lineId}
            onValueChange={(lineId) => setForm({ ...form, lineId, industryIds: [] })}
          >
            <SelectTrigger id="programme-line">
              <SelectValue placeholder="Choose a business line" />
            </SelectTrigger>
            <SelectContent>
              {lines.map((line) => (
                <SelectItem key={line.id} value={line.id}>
                  {line.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field id="programme-app" label="Sarvam app ID" optional>
          <Input
            id="programme-app"
            maxLength={100}
            placeholder="Dedicated cold-call agent ID"
            value={form.appId ?? ""}
            onChange={(e) => setForm({ ...form, appId: e.target.value || null })}
          />
        </Field>
        <Field id="programme-version" label="Sarvam app version" optional>
          <Input
            id="programme-version"
            type="number"
            min={1}
            placeholder="Committed version number"
            value={form.appVersion ?? ""}
            onChange={(e) =>
              setForm({ ...form, appVersion: e.target.value ? Number(e.target.value) : null })
            }
          />
        </Field>
        <Field id="programme-language" label="Starting language">
          <Select
            value={form.startingLanguage}
            onValueChange={(value) => {
              const startingLanguage = value as AiCallLanguage;
              setForm({
                ...form,
                startingLanguage,
                allowedLanguages: [...new Set([...form.allowedLanguages, startingLanguage])],
              });
            }}
          >
            <SelectTrigger id="programme-language">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {languages.map((language) => (
                <SelectItem key={language} value={language}>
                  {aiCallLanguages[language]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field id="programme-daily" label="Daily new numbers">
          <Input
            id="programme-daily"
            type="number"
            required
            min={0}
            max={1000}
            value={form.dailyNew}
            onChange={(e) => setForm({ ...form, dailyNew: Number(e.target.value) })}
          />
        </Field>
      </div>
      <fieldset className="grid gap-2">
        <legend className="text-sm font-medium">Allowed languages</legend>
        <div className="flex flex-wrap gap-1.5">
          {languages.map((language) => (
            <ChipToggle
              key={language}
              on={form.allowedLanguages.includes(language)}
              disabled={language === form.startingLanguage}
              onClick={() =>
                setForm({
                  ...form,
                  allowedLanguages: form.allowedLanguages.includes(language)
                    ? form.allowedLanguages.filter((item) => item !== language)
                    : [...form.allowedLanguages, language],
                })
              }
            >
              {aiCallLanguages[language]}
            </ChipToggle>
          ))}
        </div>
      </fieldset>
      {form.lineId ? (
        <LineTargeting
          key={form.lineId}
          share={{ ...form, share: 100, keywords: [] }}
          line={lines.find((line) => line.id === form.lineId)}
          onChange={({ states, industryIds, website }) =>
            setForm({ ...form, states, industryIds, website })
          }
          showKeywords={false}
        />
      ) : null}
      <label className="flex items-center gap-3 text-sm">
        <Switch checked={form.active} onCheckedChange={(active) => setForm({ ...form, active })} />
        Programme active
      </label>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving || !form.lineId}>
          Save programme
        </Button>
      </div>
    </form>
  );
}

export function AiProgrammes() {
  const data = useQuery({ queryKey: callKeys.programmes, queryFn: callApi.programmes });
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<AiProgramme | "new" | null>(null);
  if (data.isPending) return <ListSkeleton label="Loading AI programmes" rows={2} />;
  if (data.isError) return <ListError error={data.error} onRetry={() => void data.refetch()} />;
  const { programmes, lines, defaults } = data.data;
  const initial: AiProgrammeInput =
    editing && editing !== "new"
      ? { ...editing, lineId: editing.businessLineId, states: editing.targets }
      : {
          name: "",
          lineId: lines[0]?.id ?? "",
          states: [],
          industryIds: [],
          website: null,
          startingLanguage: "en",
          allowedLanguages: ["en"],
          appId: null,
          appVersion: null,
          dailyNew: 50,
          active: false,
        };
  return (
    <SettingsCard
      title="AI calling programmes"
      description="Cold calls run between 10:00 AM and 6:00 PM IST within your configured outbound hours."
    >
      <div className="grid gap-4 p-5">
        {programmes.length ? (
          <ul className="divide-y divide-border">
            {programmes.map((programme) => (
              <li key={programme.id} className="flex items-center justify-between gap-3 py-3">
                <div>
                  <p className="text-sm font-medium">{programme.name}</p>
                  <p className="text-13 text-text-muted">
                    {lines.find((line) => line.id === programme.businessLineId)?.name ??
                      "Inactive business line"}{" "}
                    · {programme.dailyNew} new numbers per day ·{" "}
                    {!programme.active
                      ? "Off"
                      : !programme.appId ||
                          !programme.appVersion ||
                          programme.appId === defaults.appId
                        ? "Needs a dedicated agent"
                        : "Active"}
                  </p>
                </div>
                <Button type="button" variant="secondary" onClick={() => setEditing(programme)}>
                  Edit<span className="sr-only"> {programme.name}</span>
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-13 text-text-muted">No programmes yet.</p>
        )}
        {editing ? (
          <ProgrammeForm
            key={editing === "new" ? "new" : editing.id}
            id={editing === "new" ? null : editing.id}
            initial={initial}
            lines={lines}
            onClose={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              void queryClient.invalidateQueries({ queryKey: callKeys.programmes });
            }}
          />
        ) : (
          <div>
            <Button
              type="button"
              variant="secondary"
              disabled={!lines.length}
              onClick={() => setEditing("new")}
            >
              New programme
            </Button>
          </div>
        )}
      </div>
    </SettingsCard>
  );
}
