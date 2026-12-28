"use client";

import { languageLabels, type Language } from "@leadbase/shared";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { useState, type FormEvent } from "react";
import { InlineAlert } from "@/components/inline-alert";
import { ApiError } from "@/lib/api";
import { waApi, type Template } from "@/lib/whatsapp-api";

const fill = (body: string, params: Record<string, string>) =>
  body.replace(/\{\{([a-z_][a-z0-9_]*)\}\}/g, (all, n: string) => params[n]?.trim() || all);

type Props = {
  conversationId: string;
  contactName: string;
  language: string;
  templates: Template[];
  onDone: () => void;
};

/** Mounted only while the dialog is open, so each opening starts from fresh values. */
function TemplateForm({ conversationId, contactName, language, templates, onDone }: Props) {
  const qc = useQueryClient();
  const [templateId, setTemplateId] = useState(() => {
    const own = templates.find((t) => t.language === language);
    return (own ?? templates.find((t) => t.language === "en") ?? templates[0])?.id ?? "";
  });
  const [params, setParams] = useState<Record<string, string>>(() => ({
    customer_name: contactName.split(" ")[0] ?? contactName,
  }));
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const template = templates.find((t) => t.id === templateId);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!template) return;
    setPending(true);
    try {
      await waApi.sendTemplate(conversationId, template.id, params);
      await qc.invalidateQueries({ queryKey: ["inbox"] });
      toast.success("Template sent");
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "The template could not be sent.");
    } finally {
      setPending(false);
    }
  }

  if (templates.length === 0)
    return (
      <>
        <InlineAlert tone="info">
          No approved templates yet. An admin submits them from Templates; Meta usually decides
          within 24 hours.
        </InlineAlert>
        <DialogFooter>
          <Button variant="secondary" onClick={onDone}>
            Close
          </Button>
        </DialogFooter>
      </>
    );

  return (
    <form onSubmit={(e) => void onSubmit(e)} noValidate className="flex flex-col gap-4">
      {error ? <InlineAlert>{error}</InlineAlert> : null}
      <Field id="template-pick" label="Template">
        <Select value={templateId} onValueChange={setTemplateId}>
          <SelectTrigger id="template-pick">
            <SelectValue placeholder="Choose a template" />
          </SelectTrigger>
          <SelectContent>
            {templates.map((t) => (
              <SelectItem key={t.id} value={t.id}>
                {t.name} · {languageLabels[t.language as Language] ?? t.language} · {t.purpose}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {template?.variables.map((v) => (
        <Field
          key={v.name}
          id={`tpl-${v.name}`}
          label={v.name.replace(/_/g, " ")}
          hint={`For example: ${v.example}`}
        >
          <Input
            id={`tpl-${v.name}`}
            value={params[v.name] ?? ""}
            maxLength={200}
            onChange={(e) => setParams({ ...params, [v.name]: e.target.value })}
            aria-describedby={`tpl-${v.name}-hint`}
          />
        </Field>
      ))}
      {template ? (
        <div className="rounded-card border border-border bg-subtle p-3 text-sm">
          <p className="mb-1 text-xs font-medium text-text-muted">Preview</p>
          <p className="whitespace-pre-wrap text-text">{fill(template.body, params)}</p>
          {template.footer ? (
            <p className="mt-2 text-xs text-text-muted">{template.footer}</p>
          ) : null}
        </div>
      ) : null}
      <DialogFooter>
        <Button variant="secondary" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || !template}>
          <Send aria-hidden />
          Send
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Sends an approved template (§3.3). The customer's language is picked first when it exists. */
export function TemplateDialog({
  open,
  onOpenChange,
  ...props
}: Omit<Props, "onDone"> & { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Send a template</DialogTitle>
          <DialogDescription>
            Only templates Meta has approved can be sent. They work outside the 24-hour window, to
            contacts who chose WhatsApp.
          </DialogDescription>
        </DialogHeader>
        {open ? <TemplateForm {...props} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}
