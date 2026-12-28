"use client";

import { can, replyChoices, services, type ReplyChoice } from "@leadbase/shared";
import {
  Button,
  ChipToggle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Field,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Plus } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ConsentSourceFields } from "@/components/crm";
import { InlineAlert } from "@/components/inline-alert";
import { toastError } from "@/lib/admin-api";
import { ApiError } from "@/lib/api";
import { useBusinessLines } from "@/lib/sourcing-api";
import { useMe } from "@/lib/auth";
import { crmApi, useAgents, type ConsentSource } from "@/lib/crm-api";

const replyLabels: Record<ReplyChoice, string> = {
  phone: "Phone call",
  whatsapp: "WhatsApp",
  email: "Email",
};

type Errors = Partial<Record<"name" | "phone" | "email" | "evidence" | "line" | "form", string>>;

/** Manual entry (MASTER-PLAN §10). The person entering must give the consent source. */
export function NewLeadDialog() {
  const me = useMe().data;
  const agents = useAgents();
  const qc = useQueryClient();
  const router = useRouter();
  const params = useSearchParams();
  // The top bar's New menu links to /leads/?new=1; the dialog opens and the flag is removed. This
  // also works when Leads is already open, because the flag changes without a remount.
  const asked = params.get("new") === "1";
  const [open, setOpen] = useState(asked);
  const [seenAsk, setSeenAsk] = useState(asked);
  if (asked !== seenAsk) {
    setSeenAsk(asked);
    if (asked) setOpen(true);
  }
  useEffect(() => {
    if (params.get("new") !== "1") return;
    const rest = new URLSearchParams(params.toString());
    rest.delete("new");
    router.replace(rest.size ? `/leads/?${rest.toString()}` : "/leads/", { scroll: false });
  }, [params, router]);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!open || !Object.keys(errors).length) return;
    const target =
      form.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ??
      form.current?.querySelector<HTMLElement>("[data-form-error]");
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
  }, [errors, open]);

  const [picked, setPicked] = useState<string[]>([]);
  const [reply, setReply] = useState<string>("none");
  const [owner, setOwner] = useState<string>("auto");
  // Website, WhatsApp and manual enquiries default to Tech Labs services (owner decision, 2 Dec 2026).
  const [lineId, setLineId] = useState<string>("");
  const lines = useBusinessLines().data?.lines ?? [];
  const [consent, setConsent] = useState<ConsentSource>({ channels: [], evidence: "" });
  const canAssign = me ? can(me.permissions, "leads.assign") : false;

  function reset() {
    setErrors({});
    setPicked([]);
    setReply("none");
    setOwner("auto");
    setLineId("");
    setConsent({ channels: [], evidence: "" });
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    const phone = String(data.get("phone") ?? "").trim();
    const email = String(data.get("email") ?? "").trim();
    const next: Errors = {};
    if (me?.user.isGuest && !lineId) next.line = "Choose a business line.";
    if (!name) next.name = "Enter a name.";
    if (!phone && !email) next.phone = "Enter a phone number or an email address.";
    if (consent.evidence.trim().length < 10)
      next.evidence = "Say how and when the customer asked to be contacted.";
    setErrors(next);
    if (Object.keys(next).length) return;
    setPending(true);
    try {
      const res = await crmApi.createLead({
        name,
        phone: phone || null,
        email: email || null,
        companyName: String(data.get("company") ?? "").trim() || null,
        serviceInterest: picked,
        businessLineId: lineId || (me?.user.isGuest ? undefined : "bl_tech_services"),
        preferredChannel: reply === "none" ? null : (reply as ReplyChoice),
        ownerId: owner === "auto" ? undefined : owner === "none" ? null : owner,
        message: String(data.get("message") ?? "").trim() || null,
        consent: { channels: consent.channels, evidence: consent.evidence.trim() },
      });
      await qc.invalidateQueries({ queryKey: ["leads"] });
      toast.success(res.matchedExisting ? "Lead added to an existing contact" : "Lead added");
      setOpen(false);
      reset();
      router.push(`/leads/detail/?id=${res.id}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === "validation_failed") {
        setErrors({
          name: err.details?.name?.[0],
          phone: err.details?.phone?.[0],
          email: err.details?.email?.[0],
          evidence: err.details?.consent?.[0]
            ? "Say how and when they agreed, in at least 10 characters."
            : undefined,
          form: err.message,
        });
      } else if (err instanceof ApiError && err.code === "conflict") {
        setErrors({ form: err.message });
      } else {
        toastError(err);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (!v) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button className="max-sm:px-3">
          <Plus aria-hidden />
          New lead
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>New lead</DialogTitle>
          <DialogDescription>
            If the phone number or email is already in Leadbase, the lead is added to that contact.
          </DialogDescription>
        </DialogHeader>
        <form
          ref={form}
          onSubmit={(e) => void onSubmit(e)}
          noValidate
          className="flex flex-col gap-4"
        >
          {errors.form ? (
            <div data-form-error tabIndex={-1}>
              <InlineAlert>{errors.form}</InlineAlert>
            </div>
          ) : null}
          <Field id="lead-name" label="Name" error={errors.name}>
            <Input
              id="lead-name"
              name="name"
              autoComplete="off"
              maxLength={120}
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={errors.name ? "lead-name-error" : undefined}
              autoFocus
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              id="lead-phone"
              label="Phone"
              hint="Indian numbers can skip +91."
              error={errors.phone}
            >
              <Input
                id="lead-phone"
                name="phone"
                type="tel"
                className="font-mono"
                maxLength={30}
                aria-invalid={errors.phone ? true : undefined}
                aria-describedby={errors.phone ? "lead-phone-error" : "lead-phone-hint"}
              />
            </Field>
            <Field id="lead-email" label="Email" error={errors.email}>
              <Input
                id="lead-email"
                name="email"
                type="email"
                maxLength={254}
                aria-invalid={errors.email ? true : undefined}
                aria-describedby={errors.email ? "lead-email-error" : undefined}
              />
            </Field>
          </div>
          <Field id="lead-company" label="Company (optional)">
            <Input id="lead-company" name="company" maxLength={160} />
          </Field>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-13 font-medium text-text">Service interest</legend>
            <div className="flex flex-wrap gap-1.5">
              {services.map((s) => {
                const on = picked.includes(s.slug);
                return (
                  <ChipToggle
                    key={s.slug}
                    on={on}
                    aria-label={`${s.name}${on ? ", selected" : ""}`}
                    onClick={() =>
                      setPicked(on ? picked.filter((p) => p !== s.slug) : [...picked, s.slug])
                    }
                  >
                    {on ? <Check aria-hidden className="size-3.5" /> : null}
                    {s.name}
                  </ChipToggle>
                );
              })}
            </div>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="lead-reply">How should we reply?</Label>
              <Select value={reply} onValueChange={setReply}>
                <SelectTrigger id="lead-reply">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Not given</SelectItem>
                  {replyChoices.map((r) => (
                    <SelectItem key={r} value={r}>
                      {replyLabels[r]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {canAssign ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="lead-owner">Owner</Label>
                <Select value={owner} onValueChange={setOwner}>
                  <SelectTrigger id="lead-owner">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">Next on-duty agent</SelectItem>
                    <SelectItem value="none">Unassigned</SelectItem>
                    {agents.data?.agents.map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.name}
                        {a.onDuty ? "" : " (off duty)"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
          </div>
          <Field id="lead-line" label="Business line" error={errors.line}>
            <Select
              value={lineId || (me?.user.isGuest ? "" : "bl_tech_services")}
              onValueChange={setLineId}
            >
              <SelectTrigger
                id="lead-line"
                aria-invalid={errors.line ? true : undefined}
                aria-describedby={errors.line ? "lead-line-error" : undefined}
              >
                <SelectValue placeholder="Choose a business line" />
              </SelectTrigger>
              <SelectContent>
                {lines.map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field id="lead-message" label="What do they need? (optional)">
            <textarea
              id="lead-message"
              name="message"
              rows={3}
              maxLength={5000}
              className="w-full rounded-input border border-border-control bg-surface px-3 py-2 text-sm text-text"
            />
          </Field>
          <ConsentSourceFields
            idPrefix="lead-consent"
            value={consent}
            onChange={setConsent}
            error={errors.evidence}
          />
          <DialogFooter>
            <Button
              variant="secondary"
              onClick={() => {
                setOpen(false);
                reset();
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
              Add lead
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
