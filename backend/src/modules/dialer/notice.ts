import { createHash } from "node:crypto";
import type { ObjectStore } from "../../integrations/r2.js";
import type { SpeechModel } from "../../integrations/sarvam-tts.js";
import type { Logger } from "../../lib/logger.js";
import type { SettingsService } from "../settings/service.js";
import { xmlEscape } from "./rules.js";

// The recording notice (MASTER-PLAN §3.4): "This call is recorded for quality and our records.",
// in the contact's language. Each wording is synthesised once with Sarvam (Vobiz has no Kannada
// voice), stored in R2 and played to the customer from a short-lived presigned URL. Without a
// clip the notice falls back to Vobiz's own voice: Hindi in Hindi, Kannada in English, so a
// recorded call never runs without a notice.

type Lang = "en" | "hi" | "kn";

/** Vobiz Speak voices (docs: Speak supported languages). Kannada has none, so English is used. */
const vobizSpeak: Record<Lang, { language: string; textLang: Lang }> = {
  en: { language: "en-IN", textLang: "en" },
  hi: { language: "hi-IN", textLang: "hi" },
  kn: { language: "en-IN", textLang: "en" },
};

const clipKey = (lang: Lang, text: string) =>
  `notices/${lang}-${createHash("sha256").update(`${lang}:${text}`).digest("hex").slice(0, 24)}.wav`;

export function createNoticeService(deps: {
  settings: SettingsService;
  store: ObjectStore;
  tts: SpeechModel | null;
  logger: Logger;
}) {
  /** The clip's key, synthesising and storing it the first time a wording is used. */
  async function ensureClip(lang: Lang): Promise<string | null> {
    if (!deps.tts) return null;
    const text = (await deps.settings.recording()).notice[lang];
    const key = clipKey(lang, text);
    if (await deps.store.exists(key)) return key;
    const wav = await deps.tts.synthesize(text, lang);
    await deps.store.put(key, wav, "audio/wav");
    return key;
  }

  return {
    ensureClip,

    /** Builds the three clips, after the wording changes in Settings. Failures are logged. */
    async prepareAll(): Promise<Record<Lang, boolean>> {
      const out = { en: false, hi: false, kn: false };
      for (const lang of ["en", "hi", "kn"] as const) {
        try {
          out[lang] = (await ensureClip(lang)) !== null;
        } catch (err) {
          deps.logger.warn({ err, lang }, "recording notice clip not built");
        }
      }
      return out;
    },

    /**
     * How to play the notice: a presigned clip URL (valid 1 hour, long enough for a ringing
     * call), or the text for Vobiz's own voice.
     */
    async playback(
      lang: Lang,
    ): Promise<{ kind: "play"; url: string } | { kind: "speak"; text: string; language: string }> {
      try {
        const key = await ensureClip(lang);
        const url = key ? await deps.store.presign(key, 60 * 60) : null;
        if (url) return { kind: "play", url };
      } catch (err) {
        deps.logger.warn({ err, lang }, "recording notice clip unavailable; using Vobiz voice");
      }
      const speak = vobizSpeak[lang];
      const text = (await deps.settings.recording()).notice[speak.textLang];
      return { kind: "speak", text, language: speak.language };
    },

    /** The notice as VobizXML elements, for an answer or confirmSound document. */
    async xml(lang: Lang): Promise<string> {
      const p = await this.playback(lang);
      return p.kind === "play"
        ? `<Play>${xmlEscape(p.url)}</Play>`
        : `<Speak voice="WOMAN" language="${p.language}">${xmlEscape(p.text)}</Speak>`;
    },
  };
}

export type NoticeService = ReturnType<typeof createNoticeService>;
