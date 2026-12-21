import { esc, arrow } from "../components/escape.mjs";
import { breadcrumb, ctaBand, textLink } from "../components/layout.mjs";
import {
  badge,
  snapshotTable,
  timeline,
  voiceIllustration,
  tourScene,
} from "../components/exhibits.mjs";
import { FEATURES } from "../content/site.mjs";

const featureBySlug = new Map(FEATURES.map((f) => [f.slug, f]));

function caption(text) {
  return `<figcaption class="caption">${esc(text)}</figcaption>`;
}

function explain(title, body, level = "h2") {
  return `<div class="explain"><${level}>${esc(title)}</${level}><p>${esc(body)}</p></div>`;
}

function explainRow(items) {
  return `
    <div class="explanations">
      ${items.map(([title, body], i) => explain(title, body, i === 0 ? "h2" : "h2")).join("\n")}
    </div>`;
}

function nextFeature(f) {
  const next = featureBySlug.get(f.next);
  return `<p class="next-feature"><span class="next-k">Next feature</span> ${textLink(`/product/${next.slug}/`, next.name)}</p>`;
}

/* ---------- Exhibits per feature ---------- */

function leadsExhibits() {
  return `
    <div class="exhibit-block">
      ${snapshotTable()}
      ${caption("Sample data · Lead list at 2:12 pm")}
    </div>
    <div class="exhibit-split">
      <figure class="exhibit">
        <div class="app record-card">
          <div class="conv-head">
            <div class="conv-person">
              <span class="avatar" aria-hidden="true">KR</span>
              <div>
                <p class="conv-name">Kavya Rao</p>
                <p class="conv-sub">Luma Paper · Sample record</p>
              </div>
            </div>
            ${badge("Qualified", "teal")}
          </div>
          <dl class="detail-list">
            <div class="detail-row"><dt>Owner</dt><dd>Priya Shah</dd></div>
            <div class="detail-row"><dt>Stage</dt><dd>${badge("Qualified", "teal")}</dd></div>
            <div class="detail-row"><dt>Next task</dt><dd>Send proposal · Tomorrow at 10:00 am</dd></div>
          </dl>
          <div class="note-block">
            <p class="block-k">Note by Priya Shah · 4:24 pm</p>
            <p class="note-text">“Asked for a written proposal.”</p>
          </div>
        </div>
        ${caption("Sample data · Kavya Rao’s record after the 4:15 pm call")}
      </figure>
      <figure class="exhibit">
        <div class="app activity-card">
          <p class="app-title">Activity</p>
          ${timeline([
            { time: "2:08 pm", text: "Enquiry received on WhatsApp", state: "done" },
            { time: "2:09 pm", text: "Handoff to Priya Shah", state: "done" },
            {
              time: "2:12 pm",
              text: "Priya Shah replied: “I’ll call you at 4:15 pm.”",
              state: "done",
            },
            { time: "4:15 pm", text: "Team call started by Priya Shah", state: "done" },
            {
              time: "4:24 pm",
              text: "Call completed · note saved · stage set to Qualified",
              state: "done",
            },
            {
              time: "Tomorrow, 10:00 am",
              text: "Send proposal",
              note: "Owned by Priya Shah",
              state: "next",
            },
          ])}
        </div>
        ${caption("Sample data · Dated activity on the same record")}
      </figure>
    </div>`;
}

function tasksExhibits() {
  return `
    <div class="annotated">
      <div class="ann-row">
        <div class="ann-when"><span class="ann-time">2:30 pm</span><span class="ann-tag">Today</span></div>
        <div class="ann-body">
          <div class="app list-card">
            <p class="app-title">Today</p>
            <ul class="task-list" role="list">
              <li class="task-row is-picked"><span class="task-check" aria-hidden="true"></span><span class="task-text"><strong>Call Kavya Rao</strong><span class="task-sub">4:15 pm · Priya Shah</span></span></li>
              <li class="task-row"><span class="task-check" aria-hidden="true"></span><span class="task-text">Review enquiry<span class="task-sub">Elm Stationery · Asha Roy</span></span></li>
              <li class="task-row"><span class="task-check" aria-hidden="true"></span><span class="task-text">Follow up with Omar Das<span class="task-sub">Kite Paper · Asha Roy</span></span></li>
            </ul>
          </div>
          ${caption("Sample data · The day starts with tasks that have an owner and a time")}
        </div>
      </div>
      <div class="ann-row">
        <div class="ann-when"><span class="ann-time">4:15 pm</span><span class="ann-tag">Task due</span></div>
        <div class="ann-body">
          <div class="app task-card">
            <div class="conv-head">
              <div>
                <p class="conv-name">Call Kavya Rao</p>
                <p class="conv-sub">Due 4:15 pm · Priya Shah · Open</p>
              </div>
              ${badge("Due now", "warning")}
            </div>
            <div class="note-block">
              <p class="block-k">Linked to</p>
              <p class="note-text">Kavya Rao · Luma Paper · Stage Contacted</p>
              <p class="note-quote">“Could you call me after 4 today?”<span class="quote-src">Kavya Rao · WhatsApp · 2:09 pm</span></p>
            </div>
          </div>
          ${caption("Sample data · The agreed time sits on the task, with the request beside it")}
        </div>
      </div>
      <div class="ann-row">
        <div class="ann-when"><span class="ann-time">4:24 pm</span><span class="ann-tag">Call saved</span></div>
        <div class="ann-body">
          <div class="app task-card">
            <div class="conv-head">
              <div>
                <p class="conv-name">Send proposal</p>
                <p class="conv-sub">Tomorrow at 10:00 am · Priya Shah · Open</p>
              </div>
              ${badge("Next step", "teal")}
            </div>
            <div class="note-block">
              <p class="block-k">From the call that ended at 4:24 pm</p>
              <p class="note-text">“Asked for a written proposal.”</p>
            </div>
          </div>
          ${caption("Sample data · Saving the call closes one task and opens the next")}
        </div>
      </div>
    </div>`;
}

function sourcingExhibits() {
  return `
    <div class="exhibit-block">
      <div class="app sourcing-board">
        <div class="sourcing-col">
          <p class="block-k">1 · Business and location</p>
          <p class="sourcing-name">Kraft & Fold Studio</p>
          <p class="sourcing-sub">Printing · Bengaluru</p>
          <ul class="check-list" role="list">
            <li class="check-ok">${badge("Found", "neutral")} Business name and category</li>
            <li class="check-ok">${badge("Found", "neutral")} Area and phone number</li>
            <li class="check-miss">${badge("Missing", "warning")} Website not found</li>
          </ul>
          <p class="sourcing-status">${badge("Needs review", "warning")}</p>
        </div>
        <div class="sourcing-col">
          <p class="block-k">2 · Ready to assign</p>
          <p class="sourcing-name">Elm Stationery</p>
          <p class="sourcing-sub">Printing · Bengaluru · website on file</p>
          <ul class="check-list" role="list">
            <li class="check-ok">${badge("Checked", "teal")} Business details reviewed</li>
            <li class="check-ok">${badge("Checked", "teal")} Phone present, not on the do-not-contact list</li>
            <li class="check-ok">${badge("Checked", "teal")} Not already a prospect in this line</li>
          </ul>
          <p class="sourcing-status">${badge("Ready", "teal")}</p>
          <div class="assign-row">
            <span class="k">Assign to</span>
            <span class="owner-chip"><span class="avatar" aria-hidden="true">AR</span> Asha Roy · Lead generation</span>
          </div>
        </div>
        <div class="sourcing-col sourcing-perm">
          <p class="block-k">3 · Permission to call</p>
          <div class="perm-card">
            <p class="perm-title">Call blocked</p>
            <ul class="check-list" role="list">
              <li class="check-miss">${badge("Off", "neutral")} Prospect calls setting is off</li>
              <li class="check-miss">${badge("Not set", "neutral")} 140-series caller ID</li>
            </ul>
            <p class="perm-copy">Assignment alone doesn’t give permission to call. Calling needs its own checks.</p>
          </div>
        </div>
      </div>
      ${caption("Sample data · Review, assignment and calling are separate steps")}
    </div>`;
}

const PERF_PENDING = [
  { name: "Elm Stationery", state: "Untouched", owner: "Asha Roy" },
  { name: "Fieldstone Print", state: "Retry", owner: "Asha Roy" },
  { name: "Kite Paper", state: "Next step due", owner: "Priya Shah" },
  { name: "Luma Paper", state: "Next step due", owner: "Priya Shah" },
  { name: "Fern & Fold", state: "Next step later", owner: "Asha Roy" },
];
const PERF_CALLS = [
  { day: "Mon", name: "Elm Stationery", owner: "Asha Roy", status: "Connected" },
  { day: "Tue", name: "Kite Paper", owner: "Priya Shah", status: "No answer" },
  { day: "Wed", name: "Luma Paper", owner: "Priya Shah", status: "Connected" },
  { day: "Thu", name: "Fieldstone Print", owner: "Asha Roy", status: "Busy" },
];
const PERF_RESULTS = [
  { name: "Elm Stationery", owner: "Asha Roy", outcome: "Interested", next: "Callback booked" },
  { name: "Kite Paper", owner: "Priya Shah", outcome: "No answer", next: "Retry" },
  { name: "Luma Paper", owner: "Priya Shah", outcome: "Interested", next: "Send proposal" },
  { name: "Fieldstone Print", owner: "Asha Roy", outcome: "Not interested", next: "Closed" },
];

function performanceExhibits() {
  const pendingCount = (s) => PERF_PENDING.filter((p) => p.state === s).length;
  const callCount = PERF_CALLS.length;
  const connected = PERF_CALLS.filter((c) => c.status === "Connected").length;
  const noAnswer = PERF_CALLS.filter((c) => c.status === "No answer").length;
  const busy = PERF_CALLS.filter((c) => c.status === "Busy").length;
  const callbacks = PERF_RESULTS.filter((r) => r.next === "Callback booked").length;
  const closed = PERF_RESULTS.filter((r) => r.next === "Closed").length;
  return `
    <div class="perf-grid">
      <figure class="exhibit">
        <div class="app perf-card">
          <p class="app-title">Pending now · live</p>
          <dl class="stat-row">
            <div><dt>Untouched</dt><dd>${pendingCount("Untouched")}</dd></div>
            <div><dt>Retry</dt><dd>${pendingCount("Retry")}</dd></div>
            <div><dt>Next step due</dt><dd>${pendingCount("Next step due")}</dd></div>
            <div><dt>Next step later</dt><dd>${pendingCount("Next step later")}</dd></div>
            <div><dt>Total</dt><dd>${PERF_PENDING.length}</dd></div>
          </dl>
        </div>
        ${caption("Sample data · Every count comes from the five records below")}
      </figure>
    </div>
    <div class="table-wrap perf-table">
      <table class="snapshot">
        <caption class="table-caption">Records behind Pending now · Sample data</caption>
        <thead><tr><th scope="col">Business</th><th scope="col">Pending state</th><th scope="col">Owner</th></tr></thead>
        <tbody>
          ${PERF_PENDING.map(
            (p) =>
              `<tr><th scope="row" data-label="Business">${esc(p.name)}</th><td data-label="Pending state">${badge(p.state, p.state === "Next step due" ? "warning" : "neutral")}</td><td data-label="Owner">${esc(p.owner)}</td></tr>`,
          ).join("\n")}
        </tbody>
      </table>
    </div>
    <div class="perf-grid perf-results">
      <div>${table(
        "Results · 14–18 December 2026 · Sample data",
        ["Business", "Owner", "Outcome", "Next step"],
        PERF_RESULTS.map((r) => [r.name, r.owner, r.outcome, r.next]),
      )}
        <dl class="stat-row stat-row-inline" aria-label="Results counted from the four records above">
          <div><dt>Worked</dt><dd>${PERF_RESULTS.length}</dd></div>
          <div><dt>Interested</dt><dd>${PERF_RESULTS.filter((r) => r.outcome === "Interested").length}</dd></div>
          <div><dt>Callbacks</dt><dd>${callbacks}</dd></div>
          <div><dt>Closed</dt><dd>${closed}</dd></div>
        </dl>
      </div>
      <div>${table(
        "Calls · 14–18 December 2026 · Sample data",
        ["Day", "Business", "Owner", "Status"],
        PERF_CALLS.map((c) => [c.day, c.name, c.owner, c.status]),
      )}
        <dl class="stat-row stat-row-inline" aria-label="Calls counted from the four records above">
          <div><dt>Calls</dt><dd>${callCount}</dd></div>
          <div><dt>Connected</dt><dd>${connected}</dd></div>
          <div><dt>No answer</dt><dd>${noAnswer}</dd></div>
          <div><dt>Busy</dt><dd>${busy}</dd></div>
        </dl>
      </div>
    </div>`;
}

function table(captionText, headers, rows) {
  return `
    <div class="table-wrap">
      <table class="snapshot">
        <caption class="table-caption">${esc(captionText)}</caption>
        <thead><tr>${headers.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead>
        <tbody>
          ${rows
            .map(
              (r) =>
                `<tr>${r.map((cell, i) => (i === 0 ? `<th scope="row" data-label="${esc(headers[i])}">${esc(cell)}</th>` : `<td data-label="${esc(headers[i])}">${esc(cell)}</td>`)).join("")}</tr>`,
            )
            .join("\n")}
        </tbody>
      </table>
    </div>`;
}

function whatsappHero() {
  return `
    <figure class="exhibit feature-scene">
      <div class="app inbox-mini">
        <div class="mini-top">
          <span class="app-title">Inbox</span>
          <div class="app-tabs" aria-hidden="true"><span class="app-tab">Open</span><span class="app-tab is-on">Handoff</span></div>
        </div>
        <div class="mini-grid">
          <ul class="queue" role="list" aria-label="Conversations in Handoff">
            <li class="queue-item is-active">
              <span class="thread-name">Kavya Rao</span>
              <span class="thread-preview">Could you call me after 4…</span>
              ${badge("Handoff", "teal")}
            </li>
            <li class="queue-item">
              <span class="thread-name">Dev Malik</span>
              <span class="thread-preview">New enquiry</span>
              ${badge("Open", "neutral")}
            </li>
            <li class="queue-item">
              <span class="thread-name">Meera Sen</span>
              <span class="thread-preview">Proposal follow-up</span>
              ${badge("Open", "neutral")}
            </li>
          </ul>
          <div class="mini-thread">
            <div class="conv-head">
              <div>
                <p class="conv-name">Kavya Rao</p>
                <p class="conv-sub">Luma Paper · WhatsApp · Handoff</p>
              </div>
              <span class="owner-chip"><span class="avatar" aria-hidden="true">PS</span> Priya Shah</span>
            </div>
            <div class="chat chat-mini">
              <div class="msg msg-in"><div class="bubble bubble-in">Can someone walk me through the plans?</div></div>
              <div class="msg msg-out"><p class="msg-meta"><span class="msg-label">AI assistant</span><span class="msg-time">2:08 pm</span></p><div class="bubble bubble-out">I can help with general questions or bring in a sales rep.</div></div>
              <div class="msg msg-in"><p class="msg-meta"><span>Kavya Rao</span><span class="msg-time">2:09 pm</span></p><div class="bubble bubble-in">Could you call me after 4 today?</div></div>
            </div>
            <dl class="pref-list">
              <div><dt>Assigned to</dt><dd>Priya Shah</dd></div>
              <div><dt>Reply window</dt><dd>Open · 24-hour window</dd></div>
              <div><dt>Messaging preference</dt><dd>WhatsApp opt-in on this enquiry</dd></div>
              <div><dt>Template state</dt><dd>${badge("enquiry_follow_up · Approved", "teal")}</dd></div>
            </dl>
          </div>
        </div>
      </div>
      ${caption("Sample data · A Handoff conversation with the customer’s original question in view")}
    </figure>`;
}

function aiReceptionistExhibits() {
  return `
    <div class="annotated">
      <div class="ann-row">
        <div class="ann-when"><span class="ann-time">Source</span><span class="ann-tag">Knowledge base</span></div>
        <div class="ann-body">
          <div class="app task-card">
            <div class="conv-head">
              <div><p class="conv-name">What Leadbase does</p><p class="conv-sub">Knowledge entry · Version v3 · Live</p></div>
              ${badge("Approved", "teal")}
            </div>
            <p class="note-text">Leadbase brings WhatsApp conversations, calls and follow-up tasks into one workspace.</p>
          </div>
          ${caption("Sample data · Only the approved, live version is used for answers")}
        </div>
      </div>
      <div class="ann-row">
        <div class="ann-when"><span class="ann-time">2:08 pm</span><span class="ann-tag">Customer</span></div>
        <div class="ann-body">
          <div class="app scene-card">
            <div class="chat">
              <div class="msg msg-in"><p class="msg-meta"><span>Kavya Rao</span><span class="msg-time">2:08 pm</span></p><div class="bubble bubble-in">Can someone walk me through the plans?</div></div>
              <div class="msg msg-out"><p class="msg-meta"><span class="msg-label">AI assistant</span><span class="msg-time">2:08 pm</span></p><div class="bubble bubble-out">I can help with general questions or bring in a sales rep.</div></div>
            </div>
            <p class="scene-note">The assistant says it is an assistant and offers the route to a person.</p>
          </div>
          ${caption("Sample data · The first reply names the assistant’s role")}
        </div>
      </div>
      <div class="ann-row">
        <div class="ann-when"><span class="ann-time">2:09 pm</span><span class="ann-tag">Handoff</span></div>
        <div class="ann-body">
          <div class="app scene-card">
            <div class="chat">
              <div class="msg msg-in"><p class="msg-meta"><span>Kavya Rao</span><span class="msg-time">2:09 pm</span></p><div class="bubble bubble-in">Could you call me after 4 today?</div></div>
              <div class="handoff-strip">
                <span class="handoff-dot" aria-hidden="true"></span>
                <div><p class="handoff-title">Handoff to Priya Shah</p><p class="handoff-copy">The assistant stops replying in this thread.</p></div>
              </div>
              <div class="msg msg-out"><p class="msg-meta"><span class="msg-label">Priya Shah · Team member</span><span class="msg-time">2:12 pm</span></p><div class="bubble bubble-out">I’ll call you at 4:15 pm.</div></div>
            </div>
          </div>
          ${caption("Sample data · A request for a person moves the thread to Handoff")}
        </div>
      </div>
    </div>`;
}

function knowledgeExhibits() {
  return `
    <div class="annotated">
      <div class="ann-row">
        <div class="ann-when"><span class="ann-time">Entry</span><span class="ann-tag">Version v4</span></div>
        <div class="ann-body">
          <div class="app task-card">
            <div class="conv-head">
              <div><p class="conv-name">Support hours</p><p class="conv-sub">Draft → Approved → Live</p></div>
              ${badge("Live", "teal")}
            </div>
            <p class="note-text">Monday to Sunday, 9:30 am to 10:00 pm IST.</p>
          </div>
          ${caption("Sample data · An approved entry in the live knowledge version")}
        </div>
      </div>
      <div class="ann-row">
        <div class="ann-when"><span class="ann-time">7:40 pm</span><span class="ann-tag">Question</span></div>
        <div class="ann-body">
          <div class="app scene-card">
            <div class="chat">
              <div class="msg msg-in"><p class="msg-meta"><span>Customer</span><span class="msg-time">7:40 pm</span></p><div class="bubble bubble-in">Are you open now?</div></div>
              <div class="msg msg-out"><p class="msg-meta"><span class="msg-label">AI assistant</span><span class="msg-time">7:40 pm</span></p><div class="bubble bubble-out">Yes. Our team is available until 10 pm today. I can take your question now or bring in a person.</div></div>
            </div>
          </div>
          ${caption("Sample data · The answer stays inside the approved entry")}
        </div>
      </div>
      <div class="ann-row">
        <div class="ann-when"><span class="ann-time">7:41 pm</span><span class="ann-tag">Outside entry</span></div>
        <div class="ann-body">
          <div class="app scene-card">
            <div class="chat">
              <div class="msg msg-in"><p class="msg-meta"><span>Customer</span><span class="msg-time">7:41 pm</span></p><div class="bubble bubble-in">Can you match a competitor’s price?</div></div>
              <div class="handoff-strip">
                <span class="handoff-dot" aria-hidden="true"></span>
                <div><p class="handoff-title">Handed to a person</p><p class="handoff-copy">No approved entry covers pricing, so the thread moves to Handoff.</p></div>
              </div>
            </div>
          </div>
          ${caption("Sample data · A question outside the knowledge moves to a person")}
        </div>
      </div>
    </div>`;
}

function callingHero() {
  return `
    <figure class="exhibit feature-scene">
      <div class="app dialer-card">
        <div class="conv-head">
          <div class="conv-person">
            <span class="avatar" aria-hidden="true">KR</span>
            <div>
              <p class="conv-name">Kavya Rao</p>
              <p class="conv-sub">Luma Paper · Team call</p>
            </div>
          </div>
          ${badge("Team call", "teal")}
        </div>
        <div class="context-block">
          <p class="block-k">The request</p>
          <p class="context-quote">“Could you call me after 4 today?”</p>
          <p class="context-sub">Kavya Rao · WhatsApp · 2:09 pm</p>
        </div>
        <dl class="detail-list">
          <div class="detail-row"><dt>Owner</dt><dd>Priya Shah</dd></div>
          <div class="detail-row"><dt>Stage</dt><dd>${badge("Contacted", "teal")}</dd></div>
        </dl>
        <div class="context-block">
          <p class="block-k">Call history</p>
          <ul class="history" role="list">
            <li><span class="hist-time">4:15 pm</span><span class="hist-text">Team call · Priya Shah · Connected · 9 min</span>${badge("Completed", "teal")}</li>
            <li><span class="hist-time">2:12 pm</span><span class="hist-text">WhatsApp reply · Priya Shah</span>${badge("Done", "neutral")}</li>
          </ul>
        </div>
        <div class="context-block outcome-block">
          <p class="block-k">Outcome and follow-up</p>
          <dl class="detail-list">
            <div class="detail-row"><dt>Outcome</dt><dd>Interested · Call back</dd></div>
            <div class="detail-row"><dt>Note</dt><dd>“Asked for a written proposal.”</dd></div>
            <div class="detail-row"><dt>Stage</dt><dd>${badge("Qualified", "teal")}</dd></div>
            <div class="detail-row"><dt>Next task</dt><dd>Send proposal · Tomorrow at 10:00 am</dd></div>
          </dl>
        </div>
      </div>
      ${caption("Sample data · The dialer shows the request beside the call history and the saved outcome")}
    </figure>`;
}

function aiCallsExhibits() {
  return `
    <div class="exhibit-block">
      <div class="aicalls-grid">
        <figure class="exhibit">
          <div class="app aicall-card">
            <p class="app-title">The request</p>
            <p class="context-quote">“Could you call me after 4 today?”</p>
            <p class="context-sub">Kavya Rao · WhatsApp · 2:09 pm</p>
            <ul class="check-list" role="list">
              <li class="check-ok">${badge("Requested", "teal")} The customer asked for a phone call</li>
              <li class="check-ok">${badge("Active", "teal")} Phone consent with a valid basis</li>
              <li class="check-ok">${badge("Allowed", "teal")} Inside the outbound calling hours</li>
              <li class="check-ok">${badge("Enabled", "teal")} AI callbacks on for this team</li>
            </ul>
            <p class="perm-copy">Where enabled, an AI assistant can handle eligible callbacks. A prospect assignment alone does not authorise a call.</p>
          </div>
          ${caption("Sample data · Request and permission checked before any callback")}
        </figure>
        <figure class="exhibit">
          <div class="app transcript-card">
            <div class="conv-head">
              <div><p class="conv-name">Callback transcript</p><p class="conv-sub">4:15 pm · Sample data</p></div>
              ${badge("AI · Automated assistant", "teal")}
            </div>
            <ul class="transcript" role="list">
              <li><span class="tr-who tr-ai">AI assistant</span><p>Hello, this is the automated assistant for Aeterna Tech Labs. This call is recorded for quality and our records. Is now a good time?</p></li>
              <li><span class="tr-who">Kavya Rao</span><p>Yes. I asked for a call after 4.</p></li>
              <li><span class="tr-who tr-ai">AI assistant</span><p>Our team sends a written scope and quote after a discovery call. Would tomorrow at 11 am suit you?</p></li>
              <li><span class="tr-who">Kavya Rao</span><p>Tomorrow at 11 works.</p></li>
            </ul>
            <p class="scene-note">Illustrative transcript. The assistant never states a price.</p>
          </div>
          ${caption("Sample data · Labelled AI transcript, with no live connection or audio")}
        </figure>
        <figure class="exhibit">
          <div class="app task-card">
            <div class="conv-head">
              <div><p class="conv-name">Outcome reviewed by a person</p><p class="conv-sub">Reviewed by Priya Shah · 4:30 pm</p></div>
              ${badge("Callback", "teal")}
            </div>
            <dl class="detail-list">
              <div class="detail-row"><dt>Outcome</dt><dd>Callback · Tomorrow at 11:00 am</dd></div>
              <div class="detail-row"><dt>Summary</dt><dd>Asked about the plans. Discovery call offered.</dd></div>
              <div class="detail-row"><dt>Next task</dt><dd>Confirm discovery call · Tomorrow at 9:00 am</dd></div>
            </dl>
            <p class="scene-note">Settings decide whether AI call recordings are stored and shown. Transcripts and outcomes are stored either way.</p>
          </div>
          ${caption("Sample data · The team reviews the outcome and keeps the next step")}
        </figure>
      </div>
    </div>`;
}

/* ---------- Feature page bodies ---------- */

const BODIES = {
  leads: {
    layout: "left",
    exhibits: () => `<div class="feature-evidence">${leadsExhibits()}</div>`,
    explanations: [
      [
        "One record for the whole enquiry",
        "Contacts, companies, stage, owner, notes and next task sit on one lead record. When the conversation moves to a call, nobody needs to copy the story into another tool.",
      ],
      [
        "Activity stays in order",
        "Messages, calls, notes and tasks join a dated timeline, so a manager can see what happened before the next step was set.",
      ],
    ],
  },
  tasks: {
    layout: "vertical",
    exhibits: tasksExhibits,
    explanations: [
      [
        "A due time, not a vague note",
        "Every follow-up has an owner and a due time. The agreed time sits on the task, so the promise made on a call is visible on the day.",
      ],
      [
        "The next step follows the work",
        "Saving a call closes the task that was due and opens the next one, linked to the same lead.",
      ],
    ],
  },
  sourcing: {
    layout: "left",
    exhibits: sourcingExhibits,
    explanations: [
      [
        "Review keeps the pool clean",
        "Incomplete business details stay apart from ready prospects until someone reviews them. Current views also include Campaign History for sourcing runs.",
      ],
      [
        "Calling has its own checks",
        "Assignment to an owner does not switch on calling. The team needs the prospect calling setting, a 140-series caller ID, calling hours and the attempt limit.",
      ],
    ],
  },
  performance: {
    layout: "left",
    exhibits: performanceExhibits,
    explanations: [
      [
        "Every count opens its records",
        "The same filters drive the number and the list behind it, so a manager can check a figure by reading the records that make it.",
      ],
      [
        "Pending now is live, results follow dates",
        "Pending work shows the present state with no date range. Results and calls follow the period you pick, such as the labelled example week above.",
      ],
    ],
  },
  whatsapp: {
    layout: "split",
    scene: whatsappHero,
    exhibits: () => "",
    explanations: [
      [
        "Ownership and preferences are visible",
        "The assigned person, the 24-hour reply window and the customer’s messaging choice sit beside the thread. One conversation has one owner.",
      ],
      [
        "Templates show their state",
        "Outside the reply window, approved templates carry the message. The CRM shows the template’s approval state and blocks a free-form reply when the window is closed.",
      ],
    ],
  },
  "ai-receptionist": {
    layout: "vertical",
    exhibits: aiReceptionistExhibits,
    explanations: [
      [
        "Answers come from approved content",
        "The assistant draws on the live, approved knowledge version. It does not state prices; the team sends a written scope and quote after a discovery call.",
      ],
      [
        "A person is always within reach",
        "When a customer asks for a person, raises a topic the team owns or needs a human answer, the thread moves to Handoff for an on-duty team member.",
      ],
    ],
  },
  knowledge: {
    layout: "vertical",
    exhibits: knowledgeExhibits,
    explanations: [
      [
        "Draft, approved, live",
        "An entry moves through review before it can be used. The assistant answers from the live version your team has approved.",
      ],
      [
        "A gap becomes a handoff",
        "When no approved entry covers a question, the assistant brings in a person instead of guessing. To change an answer, the team approves a new version. The assistant does not learn on its own.",
      ],
    ],
  },
  calling: {
    layout: "split",
    scene: callingHero,
    exhibits: () => "",
    explanations: [
      [
        "The request stays beside the call",
        "The dialer opens with the customer’s record, the original request and the conversation history. The agent clicks Call and saves a mandatory outcome before moving on.",
      ],
      [
        "Recording and manual calls",
        "Recording follows the call type rule when it is configured, with a notice when recording starts. Manual prospect calls are separate: the agent calls from their own phone and Leadbase records the outcome, not the call.",
      ],
    ],
  },
  "ai-calls": {
    layout: "split",
    scene: () => `<figure class="exhibit feature-scene">${voiceIllustration()}</figure>`,
    exhibits: aiCallsExhibits,
    explanations: [
      [
        "Eligible callbacks only",
        "A callback starts with a request and a valid phone consent. Where AI callbacks are enabled, the assistant handles the call; real customers stay off until the team switches the setting on.",
      ],
      [
        "The team reviews the result",
        "The outcome, summary, transcript and next task appear in Leadbase for a person to check. Recording storage is a setting; transcripts and outcomes are stored either way.",
      ],
    ],
  },
};

function featureBody(f) {
  const b = BODIES[f.slug];
  const split = b.layout === "split";
  const vertical = b.layout === "vertical";
  return `
    <section class="section page-top feature feature-${b.layout}" aria-labelledby="page-title">
      <div class="wrap${vertical ? " wrap-narrow-intro" : ""}">
        ${breadcrumb([{ label: "Home", href: "/" }, { label: "Product", href: "/product/" }, { label: f.name }])}
        <div class="${split ? "feature-hero feature-hero-split" : vertical ? "feature-hero feature-hero-narrow" : "feature-hero feature-hero-left"}">
          <div class="feature-copy">
            <h1 id="page-title">${esc(f.h1)}</h1>
            <p class="lead">${esc(f.lead)}</p>
            <p class="feature-tour">${textLink("/tour/", "Take the product tour")}</p>
          </div>
          ${split ? b.scene() : ""}
        </div>
        ${b.exhibits ? b.exhibits() : ""}
        ${explainRow(b.explanations)}
        ${nextFeature(f)}
      </div>
    </section>
    ${ctaBand()}`;
}

export function featurePages() {
  return Object.fromEntries(FEATURES.map((f) => [f.slug, () => featureBody(f)]));
}
