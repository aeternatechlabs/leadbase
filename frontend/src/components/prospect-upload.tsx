"use client";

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
  controlClass,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Upload } from "lucide-react";
import { useState } from "react";
import { useMe } from "@/lib/auth";
import { toastError } from "@/lib/admin-api";
import {
  sourcingApi,
  useBusinessLines,
  useSourcingAgents,
  useSourcingSettings,
  useSourcingTeams,
  type ProspectUploadInput,
  type ProspectUploadResult,
} from "@/lib/sourcing-api";
import { WorkDateField } from "./work-date-field";

async function readFile(file: File) {
  if (!/\.xlsx$/i.test(file.name)) return file.text();
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function ProspectUpload() {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Upload aria-hidden /> Upload leads
      </Button>
      {open ? <UploadForm onClose={() => setOpen(false)} /> : null}
    </Dialog>
  );
}

function UploadForm({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const me = useMe();
  const settings = useSourcingSettings();
  const lines = useBusinessLines();
  const teams = useSourcingTeams();
  const agents = useSourcingAgents();
  const [file, setFile] = useState<File | null>(null);
  const [line, setLine] = useState("");
  const [team, setTeam] = useState<string | null>(null);
  const [mode, setMode] = useState<ProspectUploadInput["assignment"]>("pool");
  const [agent, setAgent] = useState("");
  const [workDay, setWorkDay] = useState("");
  const [preview, setPreview] = useState<{
    input: ProspectUploadInput;
    result: ProspectUploadResult;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const activeLines = (lines.data?.lines ?? []).filter((item) => item.active);
  const lineId =
    line ||
    activeLines.find((item) => item.id === settings.data?.sourcing.defaultLineId)?.id ||
    activeLines[0]?.id ||
    "";
  const ownTeam =
    me.data?.user.role.name === "Lead gen team lead" ? (me.data.user.teamId ?? "") : null;
  const teamId = ownTeam ?? team ?? "";
  const members = (agents.data?.agents ?? []).filter(
    (member) =>
      !member.sourcingPaused &&
      (!teamId || member.team?.id === teamId) &&
      member.effectiveLineIds.includes(lineId),
  );
  const selectedAgent = members.some((member) => member.id === agent) ? agent : "";
  const ready =
    !!file &&
    !!lineId &&
    (mode !== "single" || !!selectedAgent) &&
    (mode === "pool" || workDay !== "custom");

  async function runPreview() {
    if (!file || !ready) return;
    setBusy(true);
    setPreview(null);
    try {
      if (!/\.(csv|xlsx)$/i.test(file.name)) throw new Error("Choose a CSV or XLSX file.");
      const content = await readFile(file);
      if (content.length > 10_000_000)
        throw new Error("The file is too large. Split it into smaller files.");
      const input: ProspectUploadInput = {
        fileName: file.name,
        content,
        businessLineId: lineId,
        teamId: teamId || undefined,
        assignment: mode,
        agentId: mode === "single" ? selectedAgent : undefined,
        workDay: mode === "pool" ? undefined : workDay || undefined,
      };
      const result = await sourcingApi.uploadProspects(input);
      setPreview({ input: { ...input, requestKey: crypto.randomUUID() }, result });
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (!preview) return;
    setBusy(true);
    try {
      const result = await sourcingApi.uploadProspects(preview.input);
      toast.success(
        `${result.added} prospects added · ${result.assigned} assigned · ${result.unassigned} in Unassigned`,
      );
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
      await qc.invalidateQueries({
        predicate: (query) =>
          String(query.queryKey[0]).startsWith("unified-") ||
          query.queryKey[0] === "team-performance",
      });
      onClose();
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogContent className="max-w-xl">
      <DialogHeader>
        <DialogTitle>Upload leads</DialogTitle>
        <DialogDescription>
          Choose a CSV or Excel file with a phone, mobile or contact number column. Other columns
          are optional.
        </DialogDescription>
      </DialogHeader>
      <fieldset disabled={busy} className="space-y-4">
        <Field id="upload-file" label="File">
          <Input
            id="upload-file"
            type="file"
            accept=".csv,.xlsx"
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setPreview(null);
            }}
          />
        </Field>
        <Field id="upload-line" label="Business line">
          <select
            id="upload-line"
            className={controlClass}
            value={lineId}
            onChange={(event) => {
              setLine(event.target.value);
              setAgent("");
              setPreview(null);
            }}
          >
            <option value="">Choose a line</option>
            {activeLines.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </Field>
        <Field id="upload-team" label="Receiving team">
          <select
            id="upload-team"
            className={controlClass}
            disabled={ownTeam !== null}
            value={teamId}
            onChange={(event) => {
              setTeam(event.target.value);
              setAgent("");
              setPreview(null);
            }}
          >
            <option value="">All eligible teams</option>
            {(teams.data?.teams ?? []).map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </Field>
        <Field id="upload-assignment" label="Assignment">
          <select
            id="upload-assignment"
            className={controlClass}
            value={mode}
            onChange={(event) => {
              setMode(event.target.value as typeof mode);
              setPreview(null);
            }}
          >
            <option value="pool">Save to Unassigned</option>
            <option value="round_robin">Round robin</option>
            <option value="single">Assign to one member</option>
          </select>
        </Field>
        {mode === "single" ? (
          <Field id="upload-member" label="Team member">
            <select
              id="upload-member"
              className={controlClass}
              value={selectedAgent}
              onChange={(event) => {
                setAgent(event.target.value);
                setPreview(null);
              }}
            >
              <option value="">Choose a member</option>
              {members.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        {mode !== "pool" ? (
          <WorkDateField
            value={workDay}
            onChange={(value) => {
              setWorkDay(value);
              setPreview(null);
            }}
            ownerId={mode === "single" ? selectedAgent || undefined : undefined}
          />
        ) : null}
      </fieldset>
      {preview ? (
        <div role="status" className="rounded-card border border-border bg-subtle/60 p-4">
          <p className="font-semibold">
            {preview.result.added} of {preview.result.total} rows ready to add
          </p>
          <p className="mt-1 text-13 text-text-muted">
            Phone columns: {preview.result.phoneColumns.join(", ")}
          </p>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
            {[
              ["Will assign", preview.result.assigned],
              ["Will remain unassigned", preview.result.unassigned],
              ["Missing or invalid phone", preview.result.invalid],
              ["Duplicates / existing contacts", preview.result.duplicates],
              ["Suppressed numbers", preview.result.suppressed],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-text-muted">{label}</dt>
                <dd className="font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          {mode !== "pool" && preview.result.unassigned > 0 ? (
            <p className="mt-2 text-13 text-text-muted">
              Remaining leads will be saved for later assignment if eligible members have no
              available slots.
            </p>
          ) : null}
        </div>
      ) : null}
      <DialogFooter>
        <Button variant="secondary" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        {preview ? (
          <Button disabled={busy || preview.result.added === 0} onClick={() => void commit()}>
            {busy ? "Importing…" : `Import ${preview.result.added} prospects`}
          </Button>
        ) : (
          <Button disabled={busy || !ready} onClick={() => void runPreview()}>
            {busy ? "Checking…" : "Preview upload"}
          </Button>
        )}
      </DialogFooter>
    </DialogContent>
  );
}
