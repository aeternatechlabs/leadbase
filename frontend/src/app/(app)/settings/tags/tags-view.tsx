"use client";

import { Button, EmptyState, Field, Input, toast } from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, Tags, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { PageHeader } from "@/components/app-shell";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { ApiError } from "@/lib/api";
import { crmApi, crmKeys, useTags } from "@/lib/crm-api";

/**
 * Tags are short labels that can apply together (MASTER-PLAN §10). Stage, source, owner, service
 * interest and existing client are fields, so they never become tags.
 */
export function TagsView() {
  const tags = useTags();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function add(e: FormEvent) {
    e.preventDefault();
    const value = name.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(value)) {
      setError("Use lowercase letters, numbers and hyphens, like priority.");
      return;
    }
    setPending(true);
    try {
      await crmApi.createTag(value);
      await qc.invalidateQueries({ queryKey: crmKeys.tags });
      setName("");
      setError(undefined);
      toast.success(`Added ${value}`);
    } catch (err) {
      if (err instanceof ApiError && err.details?.name) setError(err.details.name[0]);
      else toastError(err);
    } finally {
      setPending(false);
    }
  }

  async function remove(id: string, tag: string) {
    try {
      await crmApi.deleteTag(id);
      await qc.invalidateQueries({ queryKey: crmKeys.tags });
      toast.success(`Deleted ${tag}. It was removed from every contact.`);
    } catch (err) {
      toastError(err);
    }
  }

  return (
    <>
      <PageHeader
        title="Tags"
        description="Short labels for contacts. Stage, source, owner and service are fields, not tags."
      />
      <form
        onSubmit={(e) => void add(e)}
        noValidate
        className="mb-6 flex max-w-lg items-start gap-2"
      >
        <div className="flex-1">
          <Field id="tag-name" label="New tag" error={error}>
            <Input
              id="tag-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="For example: priority"
              maxLength={40}
              autoComplete="off"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "tag-name-error" : undefined}
            />
          </Field>
        </div>
        <Button type="submit" className="mt-[26px]" disabled={pending}>
          {pending ? <Loader2 aria-hidden className="animate-spin" /> : <Plus aria-hidden />}
          Add tag
        </Button>
      </form>
      {tags.isPending ? (
        <ListSkeleton label="Loading tags" />
      ) : tags.isError ? (
        <ListError error={tags.error} onRetry={() => void tags.refetch()} />
      ) : tags.data.tags.length === 0 ? (
        <EmptyState icon={Tags} title="No tags yet" description="Add the first one above." />
      ) : (
        <ul className="max-w-lg divide-y divide-border rounded-card border border-border bg-surface">
          {tags.data.tags.map((t) => (
            <li key={t.id} className="flex items-center justify-between px-4 py-2.5">
              <span className="font-mono text-13 text-text">{t.name}</span>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Delete tag ${t.name}`}
                onClick={() => void remove(t.id, t.name)}
                className="text-danger hover:bg-danger-tint"
              >
                <Trash2 aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
