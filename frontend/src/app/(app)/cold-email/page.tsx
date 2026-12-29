"use client";
import { useQuery } from "@tanstack/react-query";
import { Button, SettingsCard } from "@leadbase/ui";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { api } from "@/lib/api";

type Reply = {
  id: string;
  text: string;
  senderMatchesAddress: boolean;
  action: string | null;
  receivedAt: string;
  channels: string[];
  sequence: {
    address: string;
    prospect: { name: string; convertedLeadId: string | null; status: string };
  };
};
const path = "/api/cold-email/replies";
function Replies() {
  const id = useSearchParams().get("reply");
  const [busy, setBusy] = useState(false);
  const query = useQuery({
    queryKey: ["cold-replies", id],
    queryFn: () => api<{ replies: Reply[] }>(path + (id ? "?id=" + encodeURIComponent(id) : "")),
  });
  async function act(id: string, action: string, channels: string[] = []) {
    setBusy(true);
    try {
      await api(path, { method: "POST", body: { id, action, channels } });
      await query.refetch();
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(false);
    }
  }
  if (query.isPending) return <ListSkeleton label="Loading replies" />;
  if (query.isError) return <ListError error={query.error} onRetry={() => void query.refetch()} />;
  return (
    <div className="flex max-w-3xl flex-col gap-5">
      {!query.data.replies.length && <p>No assigned replies.</p>}
      {query.data.replies.map((r) => (
        <SettingsCard
          key={r.id}
          title={r.sequence.prospect.name}
          bodyClassName="p-4 sm:p-5"
          description={r.sequence.address + " · " + new Date(r.receivedAt).toLocaleString("en-IN")}
        >
          <p className="mb-4 whitespace-pre-wrap break-words">{r.text}</p>
          {r.action === "stop" || r.sequence.prospect.status === "closed" ? (
            <p>Do not contact</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-3">
                <Button asChild>
                  <a href={"mailto:" + r.sequence.address}>Reply from work mailbox</a>
                </Button>
                {r.sequence.prospect.convertedLeadId ? (
                  <span>Converted to a lead</span>
                ) : (
                  <Button disabled={busy} onClick={() => void act(r.id, "interested")}>
                    Interested
                  </Button>
                )}
                <Button variant="secondary" disabled={busy} onClick={() => void act(r.id, "stop")}>
                  Stop contacting us
                </Button>
              </div>
              {r.senderMatchesAddress ? (
                <form
                  className="mt-5 space-y-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act(
                      r.id,
                      "consent",
                      new FormData(e.currentTarget).getAll("channels").map(String),
                    );
                  }}
                >
                  <fieldset>
                    <legend className="text-14 font-medium">
                      Select only the channels requested in this reply · 7 days from receipt
                    </legend>
                    <div className="flex flex-wrap gap-4">
                      {["email", "call", "whatsapp", "ai_call"].map((c) => (
                        <label key={c}>
                          <input
                            type="checkbox"
                            name="channels"
                            value={c}
                            defaultChecked={r.channels.includes(c)}
                            disabled={r.channels.includes(c)}
                          />{" "}
                          {c}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <Button type="submit" variant="secondary" disabled={busy}>
                    Record consent from this reply
                  </Button>
                </form>
              ) : (
                <p className="mt-5">
                  Consent requires a reply from the original recipient address.
                </p>
              )}
            </>
          )}
        </SettingsCard>
      ))}
    </div>
  );
}
export default function Page() {
  return (
    <>
      <PageHeader title="Cold email replies" description="Follow up on replies assigned to you." />
      <Suspense fallback={<ListSkeleton label="Loading replies" />}>
        <Replies />
      </Suspense>
    </>
  );
}
