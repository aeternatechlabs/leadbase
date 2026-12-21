// Single local discovery receipt. No CRM or worker, no scheduled re-runs.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { setTimeout as wait } from "node:timers/promises";
import { GOOGLE_MAPS_ACTOR, companySearchDraftSchema } from "@leadbase/shared";
import { createApifyClient } from "./src/integrations/apify.ts";
import { actorInput } from "./src/modules/sourcing/rules.ts";
import { asMapsPlace, qualify, mapsRunCapUsd } from "./src/modules/sourcing/company.ts";
import { phoneType, toE164 } from "./src/lib/phone.ts";

const receipt = new URL("../.env.apify-pilot-receipt", import.meta.url);
const draft = companySearchDraftSchema.parse({
  terms: ["machinery manufacturers"],
  locations: [{ city: "Bengaluru", state: "Karnataka", country: "IN" }],
  companyLimit: 5,
  rawLimit: 5,
});
const input = actorInput(
  {
    searchTerms: draft.terms,
    categories: [],
    website: "without",
    skipClosed: false,
    minRating: null,
    maxPlaces: 5,
    enrichmentRecords: 0,
  },
  "Bengaluru, Karnataka, India",
  false,
);
const cap = mapsRunCapUsd(5, 5);
const mode = process.argv[2] ?? "preview";
function requireCheck(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error(message);
}
function summary(items: unknown[]) {
  const seen = new Set<string>();
  const counts = {
    received: items.length,
    invalid: 0,
    duplicate: 0,
    excluded: 0,
    noUsablePhone: 0,
    review: 0,
    matchingWithPhone: 0,
  };
  for (const item of items) {
    const p = asMapsPlace(item);
    if (!p) {
      counts.invalid++;
      continue;
    }
    if (p.placeId && seen.has(p.placeId)) {
      counts.duplicate++;
      continue;
    }
    if (p.placeId) seen.add(p.placeId);
    const decision = qualify(p, draft, "without");
    if (decision.excluded) {
      counts.excluded++;
      continue;
    }
    const number = toE164(p.phoneUnformatted || p.phone || "");
    if (!number || p.forwarding || !["mobile", "landline"].includes(phoneType(number) ?? "")) {
      counts.noUsablePhone++;
      continue;
    }
    if (decision.reasons.length) counts.review++;
    else counts.matchingWithPhone++;
  }
  console.log(counts);
}
async function main() {
  requireCheck(
    cap === 0.5 && GOOGLE_MAPS_ACTOR === "compass/crawler-google-places",
    "Pilot settings changed.",
  );
  console.log(
    "One Bengaluru machinery manufacturers search, no website listed, 5 raw places, USD 0.50 cap. No enrichment or outreach.",
  );
  if (mode === "preview") {
    console.log(input);
    return;
  }
  requireCheck(["check", "status", "approve-5-usd0.50"].includes(mode), "Invalid mode.");
  const token = parseEnv(readFileSync(new URL(".env", import.meta.url), "utf8")).APIFY_TOKEN;
  requireCheck(token, "Missing APIFY_TOKEN.");
  const client = createApifyClient(token);
  async function request(path: string, body?: object) {
    const response = await fetch(
      "https://api.apify.com/v2/acts/compass~crawler-google-places" + path,
      {
        method: body ? "POST" : "GET",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(30000),
      },
    );
    requireCheck(response.ok, "Apify HTTP " + response.status);
    return (await response.json()).data;
  }
  let id = "";
  if (existsSync(receipt)) {
    const saved = JSON.parse(readFileSync(receipt, "utf8"));
    requireCheck(
      saved.id,
      "Previous submission uncertain. Inspect Apify Runs. Never retry automatically.",
    );
    id = saved.id;
  } else {
    requireCheck(mode !== "status", "No previous submission.");
    const { plan } = await client.me();
    const usage = await client.limits();
    requireCheck(
      plan === "FREE" &&
        Number.isFinite(usage.usedUsd) &&
        usage.usedUsd >= 0 &&
        usage.usedUsd + cap <= Math.min(5, usage.maxUsd) &&
        Date.parse(usage.cycleStart) <= Date.now() &&
        Date.now() < Date.parse(usage.cycleEnd),
      "Account or budget check failed.",
    );
    const pricing = (await request("")).pricingInfos.at(-1);
    const events = pricing.pricingPerEvent.actorChargeEvents;
    requireCheck(
      pricing.pricingModel === "PAY_PER_EVENT" &&
        events["place-scraped"].eventTieredPricingUsd.FREE.tieredEventPriceUsd === 0.004 &&
        events["filter-applied"].eventTieredPricingUsd.FREE.tieredEventPriceUsd === 0.001 &&
        events["apify-actor-start"].eventPriceUsd === 0.00005,
      "Review changed pricing.",
    );
    await client.validateInput!(GOOGLE_MAPS_ACTOR, input);
    console.log("Validated input and plan. Current usage USD", usage.usedUsd.toFixed(4));
    if (mode === "check") return;
    const time = new Date().toISOString();
    writeFileSync(receipt, JSON.stringify({ time, cap }), { flag: "wx", mode: 0o600 });
    const run = await request("/runs?maxTotalChargeUsd=0.50", input);
    requireCheck(
      typeof run.id === "string" && /^[a-zA-Z0-9]+$/.test(run.id),
      "No confirmed run ID.",
    );
    id = run.id;
    writeFileSync(receipt, JSON.stringify({ time, cap, id }));
  }
  requireCheck(/^[a-zA-Z0-9]+$/.test(id), "Invalid receipt.");
  console.log("Existing run https://console.apify.com/actors/runs/" + id);
  for (let i = 0; i < 36; i++) {
    const r = await client.getRun(id);
    requireCheck(r.id === id, "Remote ID mismatch.");
    if (["SUCCEEDED", "FAILED", "TIMED-OUT", "ABORTED"].includes(r.status)) {
      console.log("Status", r.status, "Reported USD", r.usageTotalUsd ?? "pending");
      requireCheck(
        r.status === "SUCCEEDED" &&
          r.datasetId &&
          r.usageTotalUsd !== null &&
          r.usageTotalUsd >= 0 &&
          r.usageTotalUsd <= cap,
        "Check provider status or charge before proceeding.",
      );
      summary(await client.datasetItems(r.datasetId, 5));
      return;
    }
    await wait(5000);
  }
  console.log("Pending. Use status to read the same run.");
}
main().catch((e) => {
  console.error(
    "Stopped.",
    e instanceof Error && e.name === "Error" && !e.message.includes("http")
      ? e.message
      : "Review the account and local receipt. No automatic retry.",
  );
  process.exitCode = 1;
});
