"use client";

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toastError } from "@/lib/admin-api";
import { sourcingApi, useBusinessLines } from "@/lib/sourcing-api";

// Refer to another line (MASTER-PLAN §11.5 step 13, owner decision 5 Dec 2026): the business
// becomes a prospect in another line's pool. When it is a prospect there already, that one gets
// a note and opens instead. The API refuses businesses closed as Wrong number, DND blocked or Do
// not contact, so the button is not offered for them.

export function ReferButton({
  prospectId,
  lineId,
  size = "md",
}: {
  prospectId: string;
  /** The prospect's own line, left out of the choices */
  lineId: string;
  size?: "md" | "sm";
}) {
  const lines = (useBusinessLines().data?.lines ?? []).filter((l) => l.id !== lineId && l.active);
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const qc = useQueryClient();
  const router = useRouter();
  if (!lines.length) return null;

  async function refer() {
    setPending(true);
    try {
      const res = await sourcingApi.refer(prospectId, {
        toLineId: to,
        note: note.trim() || undefined,
      });
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
      const name = lines.find((l) => l.id === to)?.name ?? "the other line";
      toast.success(
        res.created
          ? `Referred to ${name}. It waits in that line's pool.`
          : `Already a prospect in ${name}. A note was added there.`,
      );
      setOpen(false);
      if (!res.created) router.push(`/sourcing/prospects/detail/?id=${res.prospectId}`);
    } catch (err) {
      toastError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Button variant="secondary" size={size} onClick={() => setOpen(true)}>
        <ArrowRightLeft aria-hidden />
        Refer to another line
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Refer to another line</DialogTitle>
            <DialogDescription>
              The business becomes a prospect in that line&apos;s pool. This prospect keeps its
              status.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <Select value={to} onValueChange={setTo}>
              <SelectTrigger aria-label="Business line">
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
            <label className="flex flex-col gap-1.5 text-sm font-medium text-text">
              Note for that line (optional)
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                maxLength={500}
                placeholder="For example: they asked about study abroad for their son"
                className="w-full rounded-input border border-border-control bg-surface px-3 py-2 text-sm font-normal text-text"
              />
            </label>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={!to || pending} onClick={() => void refer()}>
              {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
              Refer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
