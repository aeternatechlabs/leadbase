import { xmlEscape } from "./rules.js";

const declaration = `<?xml version="1.0" encoding="UTF-8"?>`;

export function plivoHangupXml() {
  return `${declaration}<Response><Hangup/></Response>`;
}

export function plivoDialXml(input: {
  callerId: string;
  numbers: string[];
  actionUrl: string;
  callbackUrl: string;
  timeoutSec: number;
  timeLimitSec: number;
  confirmSoundUrl?: string;
  noticeBeforeDial?:
    { kind: "play"; url: string } | { kind: "speak"; text: string; language: string };
}) {
  const numbers = input.numbers
    .filter(Boolean)
    .map((number) => `<Number>${xmlEscape(number)}</Number>`)
    .join("");
  if (!numbers) return plivoHangupXml();
  const attrs = [
    `callerId="${xmlEscape(input.callerId)}"`,
    `timeout="${Math.max(1, Math.floor(input.timeoutSec))}"`,
    `timeLimit="${Math.max(1, Math.floor(input.timeLimitSec))}"`,
    `action="${xmlEscape(input.actionUrl)}"`,
    `method="POST"`,
    `callbackUrl="${xmlEscape(input.callbackUrl)}"`,
    `callbackMethod="POST"`,
    ...(input.confirmSoundUrl
      ? [
          `confirmSound="${xmlEscape(input.confirmSoundUrl)}"`,
          `confirmKey="1"`,
          `confirmTimeout="30"`,
        ]
      : []),
  ].join(" ");
  const notice = input.noticeBeforeDial
    ? input.noticeBeforeDial.kind === "play"
      ? `<Play>${xmlEscape(input.noticeBeforeDial.url)}</Play>`
      : `<Speak language="${xmlEscape(input.noticeBeforeDial.language)}" voice="WOMAN">${xmlEscape(input.noticeBeforeDial.text)}</Speak>`
    : "";
  return `${declaration}<Response>${notice}<Dial ${attrs}>${numbers}</Dial></Response>`;
}

export function plivoConfirmNoticeXml(input: {
  kind: "play" | "speak";
  url?: string;
  text: string;
  language: string;
}) {
  const lang = ["en-IN", "hi", "kn"].includes(input.language) ? input.language : "en-IN";
  const instruction = `<Speak language="${lang}" voice="WOMAN">Please listen to the recording notice, then press 1 to continue.</Speak>`;
  const body =
    input.kind === "play" && input.url
      ? `<Play>${xmlEscape(input.url)}</Play>`
      : `<Speak language="${lang}" voice="WOMAN">${xmlEscape(input.text)}</Speak>`;
  return `${declaration}<Response>${instruction}${body}</Response>`;
}

export function plivoSpeakXml(text: string, lang = "en-IN") {
  const safeLang = ["en-IN", "hi-IN", "kn-IN"].includes(lang) ? lang : "en-IN";
  return `${declaration}<Response><Speak language="${safeLang}" voice="WOMAN">${xmlEscape(text)}</Speak></Response>`;
}
