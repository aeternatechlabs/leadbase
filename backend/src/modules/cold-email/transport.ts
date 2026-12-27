import { randomUUID } from "node:crypto";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { createTransport } from "nodemailer";
import type { ColdMailbox } from "@leadbase/db";
import { classify } from "./rules.js";

export type Letter = {
  to: string;
  id: string;
  subject: string;
  text: string;
  references: string[];
};
export type Inbound = Awaited<ReturnType<typeof parseReply>>;
export type Transport = {
  send: (box: ColdMailbox, letter: Letter) => Promise<"sent" | "bounce" | "retry" | "unknown">;
  read: (
    box: ColdMailbox,
    receive: (validity: string, uid: number, input: Inbound) => Promise<void>,
  ) => Promise<void>;
};
export function messageId(box: ColdMailbox) {
  return "<" + randomUUID() + "@" + box.address.slice(box.address.indexOf("@") + 1) + ">";
}
export function configured(box: ColdMailbox) {
  return (
    /^COLD_EMAIL_PASSWORD_[1-9]\d*$/.test(box.passwordVariable) &&
    Boolean(process.env[box.passwordVariable]?.trim())
  );
}
export async function parseReply(raw: Buffer) {
  const parsed = await simpleParser(raw, {
    skipHtmlToText: false,
    skipTextToHtml: true,
    skipImageLinks: true,
  });
  const text = (parsed.text ?? "").trim().slice(0, 32000);
  const subject = parsed.subject ?? "";
  const report = [
    parsed.headerLines.find((h) => h.key === "content-type")?.line ?? "",
    ...parsed.attachments
      .filter((a) => a.contentType === "message/delivery-status")
      .map((a) => a.content.toString()),
    raw.toString("utf8", 0, 64000).split(/Content-Type: message\/rfc822/i)[0],
  ].join("\n");
  const type = classify({
    subject,
    text,
    auto:
      parsed.headerLines
        .find((h) => h.key === "auto-submitted")
        ?.line.split(":")
        .slice(1)
        .join(":")
        .trim() ?? "",
    report,
  });
  const refs = [
    parsed.inReplyTo,
    ...[parsed.references ?? []].flat(),
    ...(type === "bounce"
      ? [...raw.toString().matchAll(/^(?:Original-)?Message-ID:\s*(<[^>]+>)/gim)].map((m) => m[1])
      : []),
  ].filter((v): v is string => !!v);
  const sender = parsed.from?.value[0]?.address?.toLowerCase();
  const failed = /^Final-Recipient:\s*rfc822;\s*([^\s]+)/im.exec(report)?.[1]?.toLowerCase();
  return {
    id: parsed.messageId,
    refs,
    type,
    sender: type === "bounce" ? failed : sender,
    text: text || subject,
    received: parsed.date,
  };
}
const auth = (box: ColdMailbox) => ({
  user: box.address,
  pass: process.env[box.passwordVariable] ?? "",
});
export const transport: Transport = {
  async send(box, letter) {
    if (!configured(box)) return "retry";
    const client = createTransport({
      host: box.smtpHost,
      port: box.smtpPort,
      secure: box.smtpPort === 465,
      requireTLS: true,
      auth: auth(box),
      connectionTimeout: 12000,
      socketTimeout: 25000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    try {
      const sent = await client.sendMail({
        from: { address: box.address, name: box.senderName },
        to: letter.to,
        subject: letter.subject,
        text: letter.text,
        messageId: letter.id,
        headers: { "List-Unsubscribe": "<mailto:" + box.address + "?subject=unsubscribe>" },
        inReplyTo: letter.references.at(-1),
        references: letter.references,
      });
      return sent.accepted.length ? "sent" : "unknown";
    } catch (error) {
      const e = error as { responseCode?: number; code?: string };
      if (e.code === "EAUTH") return "retry";
      if (e.responseCode && e.responseCode >= 500 && e.responseCode < 600) return "bounce";
      if (e.responseCode && e.responseCode >= 400 && e.responseCode < 500) return "retry";
      return "unknown";
    } finally {
      client.close();
    }
  },
  async read(box, receive) {
    if (!configured(box)) return;
    const client = new ImapFlow({
      host: box.imapHost,
      port: box.imapPort,
      secure: box.imapPort === 993,
      ...(box.imapPort === 143 ? { doSTARTTLS: true } : {}),
      auth: auth(box),
      logger: false,
      emitLogs: false,
      socketTimeout: 45000,
    });
    client.on("error", () => {
      client.close();
    });
    try {
      await client.connect();
      const inbox = await client.mailboxOpen("INBOX", { readOnly: true });
      const validity = String(inbox.uidValidity);
      const first = box.uidValidity === validity ? box.lastUid + 1 : 1;
      if (first >= inbox.uidNext) return;
      for await (const msg of client.fetch(
        String(first) + ":" + String(inbox.uidNext - 1),
        { uid: true, source: true },
        { uid: true },
      )) {
        if (msg.uid < first || !msg.source) continue;
        await receive(validity, msg.uid, await parseReply(msg.source));
      }
    } finally {
      client.close();
    }
  },
};
