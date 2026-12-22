import { esc, icon } from "./escape.mjs";
import { TABLE_ROWS } from "../content/site.mjs";

/* Shared product-surface primitives (HTML + text, no fake controls). */

export function badge(text, tone = "neutral") {
  return `<span class="badge badge-${tone}">${esc(text)}</span>`;
}

function avatar(name) {
  const initials = name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("");
  return `<span class="avatar avatar-${esc(initials)}" aria-hidden="true">${esc(initials)}</span>`;
}

function bubble({ side, text, who, time, label, big = false, tone = "" }) {
  return `
    <div class="msg msg-${side}${tone ? ` msg-${tone}` : ""}">
      ${who || time || label ? `<p class="msg-meta">${label ? `<span class="msg-label">${esc(label)}</span>` : ""}${who ? `<span>${esc(who)}</span>` : ""}${time ? `<span class="msg-time">${esc(time)}</span>` : ""}</p>` : ""}
      <div class="bubble bubble-${side}${big ? " bubble-big" : ""}">${esc(text)}</div>
    </div>`;
}

function threadHead({ name, sub, right = "" }) {
  return `
    <div class="conv-head">
      <div>
        <p class="conv-name">${esc(name)}</p>
        <p class="conv-sub">${esc(sub)}</p>
      </div>
      ${right}
    </div>`;
}

/** Fine timeline: solid dot at completed actions, hollow teal ring at the next one. */
export function timeline(steps) {
  return `
    <ol class="timeline" role="list">
      ${steps
        .map(
          (s) => `
        <li class="tl-item ${s.state === "next" ? "tl-next" : "tl-done"}">
          <span class="tl-mark" aria-hidden="true"></span>
          <span class="tl-body">
            <span class="tl-time">${esc(s.time)}</span>
            <span class="tl-text">${esc(s.text)}</span>
            ${s.note ? `<span class="tl-note">${esc(s.note)}</span>` : ""}
          </span>
        </li>`,
        )
        .join("\n")}
    </ol>`;
}

/* ---------- Hero exhibit (§5.1) ---------- */

export function heroExhibit() {
  return `
    <figure class="hero-figure">
      <div class="app hero-app" role="group" aria-label="Example Leadbase inbox: one WhatsApp conversation with Kavya Rao, owned by Priya Shah, next action 4:15 pm">
        <div class="hero-col hero-list">
          <p class="app-title">${icon("inbox")} Inbox</p>
          <div class="app-tabs" aria-hidden="true">
            <span class="app-tab is-on">Open</span>
            <span class="app-tab">Handoff</span>
          </div>
          <ul class="thread-list" role="list" aria-label="Open conversations">
            <li class="thread is-active">
              ${avatar("Kavya Rao")}
              <span class="thread-text">
                <span class="thread-name">Kavya Rao</span>
                <span class="thread-preview">Could you call me after 4…</span>
              </span>
            </li>
            <li class="thread">
              ${avatar("Dev Malik")}
              <span class="thread-text">
                <span class="thread-name">Dev Malik</span>
                <span class="thread-preview">New enquiry</span>
              </span>
            </li>
            <li class="thread">
              ${avatar("Meera Sen")}
              <span class="thread-text">
                <span class="thread-name">Meera Sen</span>
                <span class="thread-preview">Proposal follow-up</span>
              </span>
            </li>
          </ul>
        </div>
        <div class="hero-col hero-conv">
          <div class="conv-head">
            <div class="conv-person">
              ${avatar("Kavya Rao")}
              <div>
                <p class="conv-name">Kavya Rao</p>
                <p class="conv-sub">Luma Paper · WhatsApp · Today</p>
              </div>
            </div>
            ${badge("Handoff", "teal")}
          </div>
          <div class="chat chat-hero">
            ${bubble({ side: "in", text: "Could you call me after 4 today?", big: true, label: "Kavya Rao", time: "2:09 pm" })}
            ${bubble({ side: "out", text: "I’ll call you at 4:15 pm.", label: "Priya Shah", time: "2:12 pm" })}
          </div>
          <div class="hero-inline">
            <div class="hero-inline-item">
              <span class="k">Owner</span>
              <span class="v">Priya Shah</span>
            </div>
            <div class="hero-inline-item">
              <span class="k">Next action</span>
              <span class="v v-ring"><span class="ring" aria-hidden="true"></span>4:15 pm</span>
            </div>
          </div>
        </div>
        <div class="hero-col hero-detail">
          <p class="app-title">${icon("record")} Lead details</p>
          <dl class="detail-list">
            <div class="detail-row">
              <dt>Owner</dt>
              <dd><span class="owner-chip">${avatar("Priya Shah")} Priya Shah</span></dd>
            </div>
            <div class="detail-row">
              <dt>Stage</dt>
              <dd>${badge("Contacted", "teal")}</dd>
            </div>
            <div class="detail-row">
              <dt>Next action</dt>
              <dd><span class="v-ring"><span class="ring" aria-hidden="true"></span><span class="ring-time">4:15 pm</span></span><span class="detail-sub">${icon("phone", 16)} Call Kavya Rao</span></dd>
            </div>
          </dl>
        </div>
      </div>
      <figcaption class="caption">Example conversation in Leadbase · Sample data</figcaption>
    </figure>`;
}

/* ---------- Tour scenes (steps 1–5, §6) ---------- */

export function tourScene(step) {
  switch (step) {
    case 1:
      return `
        <div class="app scene-card">
          ${threadHead({ name: "Kavya Rao", sub: "Luma Paper · WhatsApp · 2:08 pm", right: badge("Open", "neutral") })}
          <div class="chat">
            ${bubble({ side: "in", text: "Can someone walk me through the plans?", label: "Kavya Rao", time: "2:08 pm" })}
            ${bubble({ side: "out", tone: "ai", text: "I can help with general questions or bring in a sales rep.", label: "AI assistant", time: "2:08 pm" })}
          </div>
          <div class="scene-foot">
            ${timeline([
              { time: "2:08 pm", text: "Enquiry received", state: "done" },
              { time: "Next", text: "Answer or hand off", state: "next" },
            ])}
          </div>
        </div>`;
    case 2:
      return `
        <div class="app scene-card">
          ${threadHead({ name: "Kavya Rao", sub: "Luma Paper · WhatsApp · 2:09 pm", right: badge("Handoff", "teal") })}
          <div class="chat">
            ${bubble({ side: "in", text: "Could you call me after 4 today?", label: "Kavya Rao", time: "2:09 pm" })}
          </div>
          <div class="handoff-strip">
            <span class="handoff-dot" aria-hidden="true"></span>
            <div>
              <p class="handoff-title">Thread moved to Handoff</p>
              <p class="handoff-copy">Priya Shah took over at 2:09 pm. The original message stays in view.</p>
            </div>
            <span class="owner-chip">${avatar("Priya Shah")} Priya Shah</span>
          </div>
          <div class="scene-foot">
            ${timeline([
              { time: "2:08 pm", text: "Enquiry answered by the AI assistant", state: "done" },
              { time: "2:09 pm", text: "Handoff to Priya Shah", state: "done" },
              { time: "Next", text: "Priya replies with a time", state: "next" },
            ])}
          </div>
        </div>`;
    case 3:
      return `
        <div class="app scene-card">
          ${threadHead({ name: "Kavya Rao", sub: "Luma Paper · WhatsApp · 2:12 pm", right: badge("Contacted", "teal") })}
          <div class="chat">
            ${bubble({ side: "in", text: "Could you call me after 4 today?", label: "Kavya Rao", time: "2:09 pm" })}
            ${bubble({ side: "out", text: "I’ll call you at 4:15 pm.", label: "Priya Shah", time: "2:12 pm" })}
          </div>
          <div class="record-strip">
            <div class="record-item"><span class="k">Owner</span><span class="v">Priya Shah</span></div>
            <div class="record-item"><span class="k">Stage</span><span class="v">${badge("Contacted", "teal")}</span></div>
            <div class="record-item record-wide"><span class="k">Next task</span><span class="v">Call Kavya at 4:15 pm</span></div>
          </div>
          <div class="scene-foot">
            ${timeline([
              { time: "2:12 pm", text: "Priya Shah replied on WhatsApp", state: "done" },
              {
                time: "4:15 pm",
                text: "Call Kavya Rao",
                note: "Owned by Priya Shah",
                state: "next",
              },
            ])}
          </div>
        </div>`;
    case 4:
      return `
        <div class="app scene-card">
          ${threadHead({ name: "Kavya Rao", sub: "Luma Paper · Team call · 4:15 pm", right: badge("Team call", "teal") })}
          <div class="call-context">
            <div class="context-block">
              <p class="block-k">The request</p>
              <p class="context-quote">“Could you call me after 4 today?”</p>
              <p class="context-sub">Kavya Rao · WhatsApp · 2:09 pm</p>
            </div>
            <div class="context-block">
              <p class="block-k">Call history</p>
              <ul class="history" role="list">
                <li><span class="hist-time">4:15 pm</span><span class="hist-text">Team call started by Priya Shah</span>${badge("In progress", "warning")}</li>
                <li><span class="hist-time">2:12 pm</span><span class="hist-text">Priya Shah replied on WhatsApp</span>${badge("Done", "neutral")}</li>
              </ul>
            </div>
          </div>
          <div class="call-live">
            <span class="call-avatar" aria-hidden="true">${avatar("Kavya Rao")}</span>
            <div>
              <p class="call-name">Kavya Rao</p>
              <p class="call-sub">Priya Shah opened the lead, checked the request and started a team call. A person makes this call.</p>
            </div>
          </div>
          <div class="scene-foot">
            ${timeline([
              { time: "4:15 pm", text: "Priya Shah placed a team call", state: "done" },
              { time: "Next", text: "Save the outcome", state: "next" },
            ])}
          </div>
        </div>`;
    case 5:
      return `
        <div class="app scene-card">
          ${threadHead({ name: "Kavya Rao", sub: "Luma Paper · Call completed · 4:24 pm", right: badge("Qualified", "teal") })}
          <div class="call-result">
            <div class="result-row">
              <div class="result-item"><span class="k">Call</span><span class="v">Team call · 4:15–4:24 pm</span></div>
              <div class="result-item"><span class="k">Outcome</span><span class="v">Call completed</span></div>
              <div class="result-item"><span class="k">Stage</span><span class="v">${badge("Qualified", "teal")}</span></div>
            </div>
            <div class="note-block">
              <p class="block-k">Note by Priya Shah</p>
              <p class="note-text">“Asked for a written proposal.”</p>
            </div>
          </div>
          <div class="record-strip">
            <div class="record-item"><span class="k">Owner</span><span class="v">Priya Shah</span></div>
            <div class="record-item record-wide"><span class="k">Next task</span><span class="v">Send proposal · Tomorrow at 10:00 am</span></div>
          </div>
          <div class="scene-foot">
            ${timeline([
              { time: "4:24 pm", text: "Call completed · note and stage saved", state: "done" },
              {
                time: "10:00 am",
                text: "Send proposal",
                note: "Tomorrow · Priya Shah",
                state: "next",
              },
            ])}
          </div>
        </div>`;
    default:
      return "";
  }
}

/* ---------- Home section 2: three switchable scenes (steps 1, 3, 5) ---------- */

export function homeStepPanels() {
  const items = [
    { n: "01", id: "read", label: "Read the request", step: 1 },
    { n: "02", id: "assign", label: "Assign the follow-up", step: 3 },
    { n: "03", id: "record", label: "Record the outcome", step: 5 },
  ];
  return items
    .map(
      (it) => `
      <div class="whos-step" data-step="${it.step}">
        <a class="step-btn" id="step-${esc(it.id)}" href="#step-panel-${esc(it.id)}" data-step-link="${it.step}" aria-controls="step-panel-${esc(it.id)}">
          <span class="step-num">${esc(it.n)}</span>
          <span class="step-label">${esc(it.label)}</span>
        </a>
        <div class="whos-scene" role="region" aria-labelledby="step-${esc(it.id)}" id="step-panel-${esc(it.id)}" data-step-panel="${it.step}">
          ${tourScene(it.step)}
        </div>
      </div>`,
    )
    .join("\n");
}

/* ---------- Home section 3: the handoff exchange ---------- */

export function handoffExchange() {
  return `
    <figure class="handoff-figure">
      <div class="app handoff-card">
        ${threadHead({ name: "Kavya Rao", sub: "Luma Paper · WhatsApp · 2:09 pm", right: badge("Handoff", "teal") })}
        <div class="chat">
          ${bubble({ side: "in", text: "Do you offer a monthly plan for a small print shop?", label: "Kavya Rao", time: "2:07 pm" })}
          ${bubble({ side: "out", tone: "ai", text: "I can help with general questions. Our team confirms the right plan for your business.", label: "AI assistant · Approved knowledge", time: "2:08 pm" })}
          ${bubble({ side: "in", text: "Could you call me after 4 today?", label: "Kavya Rao", time: "2:09 pm" })}
          <div class="handoff-strip">
            <span class="handoff-dot" aria-hidden="true"></span>
            <div>
              <p class="handoff-title">Handed to a person</p>
              <p class="handoff-copy">Priya Shah took over. The assistant stops replying in this thread.</p>
            </div>
          </div>
          ${bubble({ side: "out", text: "I’ll call you at 4:15 pm.", label: "Priya Shah · Team member", time: "2:12 pm" })}
        </div>
      </div>
      <figcaption class="caption">Sample data · The exchange stays in one thread when a person takes over.</figcaption>
    </figure>
    <aside class="annotation" aria-label="What happens in the handoff">
      <dl class="annotation-list">
        <div><dt>Knowledge base</dt><dd>The assistant answers general questions from the live, approved version.</dd></div>
        <div><dt>Handoff</dt><dd>A request for a person or a topic the team owns moves the thread to Handoff.</dd></div>
        <div><dt>Assigned to</dt><dd>An on-duty team member picks up the thread and can read the full exchange.</dd></div>
      </dl>
    </aside>`;
}

/* ---------- Snapshot table (§6) ---------- */

export function snapshotTable() {
  return `
    <div class="table-wrap">
      <table class="snapshot">
        <caption class="sr-only">Sample lead list at 2:12 pm</caption>
        <thead>
          <tr><th scope="col">Name</th><th scope="col">Company</th><th scope="col">Stage</th><th scope="col">Owner</th><th scope="col">Next task</th></tr>
        </thead>
        <tbody>
          ${TABLE_ROWS.map(
            (r) => `
            <tr>
              <th scope="row" data-label="Name"><span class="lead-name">${avatar(r.name)} ${esc(r.name)}</span></th>
              <td data-label="Company">${esc(r.company)}</td>
              <td data-label="Stage">${badge(r.stage, r.stage === "New" ? "neutral" : "teal")}</td>
              <td data-label="Owner">${esc(r.owner)}</td>
              <td data-label="Next task">${esc(r.task)}</td>
            </tr>`,
          ).join("\n")}
        </tbody>
      </table>
    </div>`;
}

/* ---------- Original AI voice illustration (§5.2 item 3) ---------- */

const BARS = [
  // [x, height] pairs: two irregular clusters, tapered at both ends, centred on y = 218.
  [38, 4],
  [47, 7],
  [56, 10],
  [65, 8],
  [74, 14],
  [83, 22],
  [92, 16],
  [101, 30],
  [110, 24],
  [119, 44],
  [128, 34],
  [137, 58],
  [146, 40],
  [155, 66],
  [164, 50],
  [173, 36],
  [182, 60],
  [191, 46],
  [200, 70],
  [209, 52],
  [218, 76],
  [227, 58],
  [236, 42],
  [245, 54],
  [254, 34],
  [263, 26],
  [272, 14],
  [328, 18],
  [337, 30],
  [346, 22],
  [355, 44],
  [364, 34],
  [373, 58],
  [382, 48],
  [391, 70],
  [400, 54],
  [409, 82],
  [418, 60],
  [427, 72],
  [436, 48],
  [445, 62],
  [454, 44],
  [463, 30],
  [472, 36],
  [481, 20],
  [490, 26],
  [499, 14],
  [508, 18],
  [517, 10],
  [526, 12],
  [535, 7],
  [544, 5],
];
const OPACITY = [0.5, 0.62, 0.72, 0.8, 0.9, 0.96, 1];

export function voiceIllustration() {
  const bars = BARS.map(([x, h], i) => {
    const op = OPACITY[Math.min(OPACITY.length - 1, Math.floor(i % 7))] * 0.95;
    return `<rect style="--delay:${Math.abs(x - 300) * 3}ms" x="${x}" y="${(218 - h / 2).toFixed(1)}" width="3.4" height="${h}" rx="1.7" opacity="${op.toFixed(2)}"/>`;
  }).join("");
  return `
    <figure class="voice-figure">
      <svg class="voice-art" viewBox="0 0 600 440" width="600" height="440" role="img" aria-label="Illustration of a phone showing an AI callback requested for 4:15 pm, with a voice waveform behind it">
        <title>AI callback illustration</title>
        <rect width="600" height="440" rx="20" fill="#F0FBF8"/>
        <g class="voice-wave" fill="#0F766E" aria-hidden="true">${bars}</g>
        <g transform="translate(312 216) rotate(9)" aria-hidden="true">
          <defs>
            <filter id="phoneShadow" x="-40%" y="-30%" width="180%" height="170%">
              <feGaussianBlur stdDeviation="14"/>
            </filter>
            <linearGradient id="phoneBody" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#1B302C"/>
              <stop offset="0.55" stop-color="#10211E"/>
              <stop offset="1" stop-color="#0B1816"/>
            </linearGradient>
          </defs>
          <rect x="-74" y="-146" width="174" height="330" rx="26" fill="#0B2825" opacity="0.28" filter="url(#phoneShadow)"/>
          <rect x="-83" y="-162" width="174" height="330" rx="24" fill="#0A1F1C"/>
          <rect x="-87" y="-165" width="174" height="330" rx="24" fill="url(#phoneBody)"/>
          <rect x="-79" y="-157" width="158" height="314" rx="18" fill="#0E201D"/>
          <rect x="-16" y="-153" width="32" height="6" rx="3" fill="#0A1715"/>
          <circle class="voice-ring" cx="0" cy="-42" r="53" fill="none" stroke="#49beae" stroke-opacity=".4"/>
          <circle cx="0" cy="-42" r="42" fill="#0F766E"/>
          <circle cx="0" cy="-42" r="42" fill="none" stroke="#2A9C92" stroke-width="1.5"/>
          <g fill="none" stroke="#FFFFFF" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" transform="translate(0 -42)">
            <rect x="-8" y="-19" width="16" height="25" rx="8" fill="#FFFFFF" stroke="none"/>
            <path d="M-15 -2a15 15 0 0 0 30 0"/>
            <path d="M0 13v9"/>
            <path d="M-7 22h14"/>
          </g>
          <text x="0" y="46" text-anchor="middle" fill="#FFFFFF" font-family="Inter, Arial, sans-serif" font-size="21" font-weight="560" letter-spacing="-0.01em">AI callback</text>
          <text x="0" y="74" text-anchor="middle" fill="#D6EAE4" font-family="Inter, Arial, sans-serif" font-size="16" font-weight="500" letter-spacing="0.01em">4:15 pm</text>
          <rect x="-44" y="112" width="88" height="4" rx="2" fill="#22403B"/>
          <circle cx="-56" cy="114" r="2.4" fill="#2C4B46"/>
        </g>
      </svg>
      <figcaption class="voice-caption">
        <span class="voice-meta"><span class="k">Illustration</span> <span class="v">AI callback</span></span>
        <span class="voice-meta"><span class="k">Requested time</span> <span class="v">4:15 pm</span></span>
      </figcaption>
    </figure>`;
}
