// Sarvam text-to-speech (Model API, Bulbul v3) for the recording notice clips (MASTER-PLAN §3.4).
// Vobiz's own voices have no Kannada, so the notice is synthesised once per wording and played
// from R2. This uses a Model API key (indus.sarvam.ai), not the Voice Agents key.

export type SpeechModel = {
  /** WAV audio at 8 kHz, the telephone rate. */
  synthesize(text: string, language: "en" | "hi" | "kn"): Promise<Buffer>;
};

const languageCodes = { en: "en-IN", hi: "hi-IN", kn: "kn-IN" } as const;

export function createSarvamTts(apiKey: string): SpeechModel {
  return {
    async synthesize(text, language) {
      const res = await fetch("https://api.sarvam.ai/text-to-speech", {
        method: "POST",
        headers: { "api-subscription-key": apiKey, "content-type": "application/json" },
        body: JSON.stringify({
          text,
          language_code: languageCodes[language],
          model: "bulbul:v3",
          speaker: "shubh",
          speech_sample_rate: 8000,
        }),
        signal: AbortSignal.timeout(30_000),
      });
      const body = (await res.json().catch(() => null)) as {
        audios?: string[];
        error?: { code?: string; message?: string };
      } | null;
      if (!res.ok || !body?.audios?.length)
        throw new Error(
          `Sarvam text-to-speech ${String(res.status)}: ${body?.error?.message ?? "no audio"}`,
        );
      const wav = Buffer.from(body.audios.join(""), "base64");
      if (wav.subarray(0, 4).toString("latin1") !== "RIFF")
        throw new Error("Sarvam text-to-speech did not return WAV audio.");
      return wav;
    },
  };
}
