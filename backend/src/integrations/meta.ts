import { createHmac } from "node:crypto";
import { safeEqual } from "../lib/crypto.js";

// Meta WhatsApp Cloud API over plain HTTPS (MASTER-PLAN §5). Every call uses the system-user
// token from META_ACCESS_TOKEN; the token never appears in logs or errors.

const GRAPH = "https://graph.facebook.com";

/** X-Hub-Signature-256 check (§4.3): HMAC-SHA256 of the raw body with the app secret. */
export function verifyMetaSignature(
  appSecret: string,
  header: string | undefined,
  rawBody: Buffer,
): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest("hex");
  return safeEqual(`sha256=${expected}`, header.toLowerCase());
}

export class MetaApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: number | undefined,
    message: string,
  ) {
    super(message);
    this.name = "MetaApiError";
  }
}

export type TemplateComponent = {
  type: "BODY" | "FOOTER";
  text: string;
  example?: { body_text_named_params: { param_name: string; example: string }[] };
};

export type MetaTemplate = {
  id: string;
  name: string;
  language: string;
  status: string;
  category: string;
  rejected_reason?: string;
};

export type MetaClient = {
  sendText(to: string, body: string): Promise<{ waMessageId: string }>;
  sendTemplate(
    to: string,
    template: { name: string; language: string; params: { name: string; value: string }[] },
  ): Promise<{ waMessageId: string }>;
  markRead(waMessageId: string): Promise<void>;
  /** Fetches a media file. Meta's download URLs expire after about 5 minutes, so call at once. */
  downloadMedia(mediaId: string): Promise<{ bytes: Buffer; mime: string }>;
  createTemplate(input: {
    name: string;
    language: string;
    category: string;
    components: TemplateComponent[];
  }): Promise<{ id: string; status: string; category: string }>;
  listTemplates(): Promise<MetaTemplate[]>;
  /** Cheap authenticated read, for Settings → Integrations "Test". */
  health(): Promise<{
    phone: string;
    name: string;
    qualityRating: string | null;
    messagingLimit: string | null;
  }>;
};

export type MetaConfig = {
  accessToken: string;
  phoneNumberId: string;
  wabaId: string;
  graphVersion: string;
};

/** The Cloud API accepts a phone in "to" or an intact business-scoped ID in "recipient". */
function recipientFields(address: string): { to: string } | { recipient: string } {
  if (/^\+?[1-9]\d{7,14}$/.test(address)) return { to: address.replace(/^\+/, "") };
  const scopedId = address.replace(/^bsuid:/, "");
  if (/^[A-Z]{2}\.\d+$/.test(scopedId)) return { recipient: scopedId };
  throw new MetaApiError(400, undefined, "Invalid WhatsApp recipient address.");
}

export function createMetaClient(cfg: MetaConfig, fetchImpl: typeof fetch = fetch): MetaClient {
  const base = `${GRAPH}/${cfg.graphVersion}`;

  async function call<T>(path: string, init: { method?: string; body?: string } = {}): Promise<T> {
    const headers: Record<string, string> = { authorization: `Bearer ${cfg.accessToken}` };
    if (init.body) headers["content-type"] = "application/json";
    const res = await fetchImpl(path.startsWith("http") ? path : `${base}/${path}`, {
      method: init.method ?? "GET",
      body: init.body,
      headers,
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as {
      error?: { code?: number; message?: string };
    };
    if (!res.ok) {
      const msg = (json.error?.message ?? `HTTP ${res.status}`).replaceAll(cfg.accessToken, "");
      throw new MetaApiError(res.status, json.error?.code, msg.slice(0, 300));
    }
    return json as T;
  }

  async function send(payload: Record<string, unknown>) {
    const res = await call<{ messages?: { id: string }[] }>(`${cfg.phoneNumberId}/messages`, {
      method: "POST",
      body: JSON.stringify({ messaging_product: "whatsapp", ...payload }),
    });
    const id = res.messages?.[0]?.id;
    if (!id) throw new MetaApiError(502, undefined, "Meta returned no message id");
    return { waMessageId: id };
  }

  return {
    sendText: async (to, body) =>
      send({ ...recipientFields(to), type: "text", text: { body, preview_url: false } }),
    sendTemplate: async (to, t) =>
      send({
        ...recipientFields(to),
        type: "template",
        template: {
          name: t.name,
          language: { code: t.language },
          ...(t.params.length
            ? {
                components: [
                  {
                    type: "body",
                    parameters: t.params.map((p) => ({
                      type: "text",
                      parameter_name: p.name,
                      text: p.value,
                    })),
                  },
                ],
              }
            : {}),
        },
      }),
    async markRead(waMessageId) {
      await call(`${cfg.phoneNumberId}/messages`, {
        method: "POST",
        body: JSON.stringify({
          messaging_product: "whatsapp",
          status: "read",
          message_id: waMessageId,
        }),
      });
    },
    async downloadMedia(mediaId) {
      const meta = await call<{ url: string; mime_type: string }>(mediaId);
      const res = await fetchImpl(meta.url, {
        headers: { authorization: `Bearer ${cfg.accessToken}` },
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new MetaApiError(res.status, undefined, "Media download failed");
      return { bytes: Buffer.from(await res.arrayBuffer()), mime: meta.mime_type };
    },
    async createTemplate(input) {
      return call(`${cfg.wabaId}/message_templates`, {
        method: "POST",
        body: JSON.stringify({ ...input, parameter_format: "named" }),
      });
    },
    async listTemplates() {
      const out: MetaTemplate[] = [];
      let next: string | undefined =
        `${cfg.wabaId}/message_templates?fields=id,name,language,status,category,rejected_reason&limit=100`;
      while (next) {
        const page: { data: MetaTemplate[]; paging?: { next?: string } } = await call(next);
        out.push(...page.data);
        next = page.paging?.next;
      }
      return out;
    },
    async health() {
      const p = await call<{
        display_phone_number: string;
        verified_name: string;
        quality_rating?: string;
        messaging_limit_tier?: string;
      }>(
        `${cfg.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,messaging_limit_tier`,
      );
      return {
        phone: p.display_phone_number,
        name: p.verified_name,
        qualityRating: p.quality_rating ?? null,
        messagingLimit: p.messaging_limit_tier ?? null,
      };
    },
  };
}

// ---------- Webhook payloads ----------

export type MetaInboundMessage = {
  from?: string;
  user_id?: string;
  from_user_id?: string;
  id: string;
  timestamp: string;
  type: string;
  text?: { body: string };
  button?: { text: string };
  interactive?: { button_reply?: { title: string }; list_reply?: { title: string } };
  image?: { id: string; caption?: string; mime_type?: string };
  document?: { id: string; caption?: string; filename?: string; mime_type?: string };
  audio?: { id: string; mime_type?: string };
  video?: { id: string; caption?: string; mime_type?: string };
  sticker?: { id: string; mime_type?: string };
};

export type MetaStatus = {
  id: string;
  status: "sent" | "delivered" | "read" | "failed";
  timestamp: string;
  recipient_id?: string;
  recipient_user_id?: string;
  errors?: { code: number; title: string; message?: string }[];
};

export type MetaWebhookChange = {
  field: string;
  value: {
    messaging_product?: string;
    metadata?: { phone_number_id: string; display_phone_number: string };
    contacts?: { wa_id?: string; profile?: { name?: string } }[];
    messages?: MetaInboundMessage[];
    statuses?: MetaStatus[];
    // message_template_status_update
    event?: string;
    message_template_id?: number | string;
    message_template_name?: string;
    message_template_language?: string;
    reason?: string | null;
    // template_category_update
    new_category?: string;
    quality_score?: { score?: string } | string;
    quality_rating?: string;
    messaging_limit_tier?: string;
    status?: string;
    restriction_info?: Record<string, string | number | boolean | null>;
  };
};

export type MetaWebhook = {
  object: string;
  entry?: { id: string; changes?: MetaWebhookChange[] }[];
};

/** The media part of an inbound message, if any. */
export function mediaOf(m: MetaInboundMessage): { id: string; caption?: string } | null {
  const captioned = m.image ?? m.document ?? m.video;
  if (captioned) return { id: captioned.id, caption: captioned.caption };
  const plain = m.audio ?? m.sticker;
  return plain ? { id: plain.id } : null;
}

/** The customer's text, whatever kind of message carried it. */
export function textOf(m: MetaInboundMessage): string | null {
  return (
    m.text?.body ??
    m.button?.text ??
    m.interactive?.button_reply?.title ??
    m.interactive?.list_reply?.title ??
    mediaOf(m)?.caption ??
    null
  );
}
