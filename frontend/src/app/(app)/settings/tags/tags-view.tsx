"use client";

import { Button, Input, SettingsCard, toast } from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, Tag, Trash2 } from "lucide-react";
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

  const count = tags.data?.tags.length ?? 0;

  return (
    <>
      <PageHeader
        title="Tags"
        description="Short labels for contacts. Stage, source, owner and service are fields, not tags."
      />
      <div className="flex max-w-2xl flex-col gap-3">
        <form onSubmit={(e) => void add(e)} noValidate className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <label htmlFor="tag-name" className="sr-only">
              New tag
            </label>
            <Input
              id="tag-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="New tag, for example priority"
              maxLength={40}
              autoComplete="off"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "tag-name-error" : undefined}
            />
          </div>
          <Button type="submit" disabled={pending}>
            {pending ? <Loader2 aria-hidden className="animate-spin" /> : <Plus aria-hidden />}
            Add tag
          </Button>
        </form>
        {error ? (
          <p id="tag-name-error" role="alert" className="text-13 text-danger">
            {error}
          </p>
        ) : null}

        <SettingsCard
          title="Contact tags"
          description={
            count ? `${String(count)} ${count === 1 ? "tag" : "tags"} in use` : "No tags yet"
          }
        >
          {tags.isPending ? (
            <div className="px-5 py-4">
              <ListSkeleton label="Loading tags" rows={2} />
            </div>
          ) : tags.isError ? (
            <div className="px-5 py-4">
              <ListError error={tags.error} onRetry={() => void tags.refetch()} />
            </div>
          ) : count === 0 ? (
            <div className="flex flex-col items-center gap-1 px-5 py-10 text-center">
              <Tag aria-hidden className="size-5 text-text-subtle" />
              <p className="text-sm font-medium text-text">No tags yet</p>
              <p className="text-13 text-text-muted">Add the first one above.</p>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {tags.data.tags.map((t) => (
                <li
                  key={t.id}
                  className="flex items-center justify-between gap-3 px-5 py-2.5 transition-colors hover:bg-subtle/60"
                >
                  <span className="inline-flex min-w-0 items-center gap-2.5">
                    <Tag aria-hidden className="size-3.5 shrink-0 text-text-subtle" />
                    <span className="truncate font-mono text-13 text-text">{t.name}</span>
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete tag ${t.name}`}
                    onClick={() => void remove(t.id, t.name)}
                    className="size-8 text-text-muted hover:bg-danger-tint hover:text-danger"
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </SettingsCard>
      </div>
    </>
  );
}
