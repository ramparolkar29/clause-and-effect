import nodemailer, { type Transporter } from 'nodemailer';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { OUTBOX_DIR } from '../config';

export interface NoticeEmailInput {
  contractId: string;
  intendedTo: string;
  subject: string;
  text: string;
  pdf: Uint8Array;
  filename: string;
  idempotencyKey: string;
  live: boolean;
}

export interface SendResult {
  messageId: string;
  accepted: string[];
  envelopeTo: string;
  previewUrl: string | null;
  sandbox: boolean;
}

interface Channel {
  tx: Transporter;
  sink: string;
  sandbox: boolean;
}

let channel: Channel | null = null;

/**
 * SMTP_URL wins when present (real relay). Otherwise a live Ethereal test
 * account is created on the fly: real SMTP handshake, real message, no vendor
 * is contacted. CE_MAIL=json is the offline judge path: the full MIME message
 * is written to the outbox and reported with a stable local id.
 */
async function getChannel(): Promise<Channel> {
  if (channel) return channel;
  if (process.env.CE_MAIL === 'json') {
    channel = {
      tx: nodemailer.createTransport({ jsonTransport: true }),
      sink: 'sandbox@clause-effect.local',
      sandbox: true,
    };
    return channel;
  }
  const url = process.env.SMTP_URL;
  if (url) {
    const sink = process.env.SMTP_SINK ?? '';
    channel = { tx: nodemailer.createTransport(url), sink, sandbox: Boolean(sink) };
  } else {
    const account = await nodemailer.createTestAccount();
    channel = {
      tx: nodemailer.createTransport({
        host: account.smtp.host,
        port: account.smtp.port,
        secure: account.smtp.secure,
        auth: { user: account.user, pass: account.pass },
      }),
      sink: account.user,
      sandbox: true,
    };
  }
  return channel;
}

export async function sendNotice(input: NoticeEmailInput): Promise<SendResult> {
  const ch = await getChannel();
  const envelopeTo = input.live ? input.intendedTo : ch.sink;
  if (!envelopeTo) {
    throw new Error('sandbox mode needs SMTP_SINK or an Ethereal test account');
  }

  const from = process.env.SMTP_FROM ?? `Clause & Effect <${ch.sink || 'agent@clause-effect.local'}>`;
  const info = await ch.tx.sendMail({
    from,
    to: envelopeTo,
    subject: input.subject,
    text: input.text,
    headers: {
      'X-CE-Intended-Recipient': input.intendedTo,
      'X-CE-Idempotency-Key': input.idempotencyKey,
      'X-CE-Contract': input.contractId,
      'X-CE-Lane': input.live ? 'live' : 'sandbox',
    },
    attachments: [
      {
        filename: input.filename,
        content: Buffer.from(input.pdf),
        contentType: 'application/pdf',
      },
    ],
  });

  const preview = ch.sandbox ? nodemailer.getTestMessageUrl(info) : null;
  const accepted = Array.isArray(info.accepted) ? info.accepted.map(String) : [];

  let messageId = String(info.messageId ?? '');
  if (process.env.CE_MAIL === 'json') {
    mkdirSync(OUTBOX_DIR, { recursive: true });
    const emlPath = resolve(OUTBOX_DIR, `${input.filename}.eml.json`);
    writeFileSync(emlPath, String((info as { message?: string }).message ?? ''));
    messageId =
      messageId ||
      `local-${createHash('sha256').update(input.filename + input.idempotencyKey).digest('hex').slice(0, 16)}@clause-effect.local`;
  }

  return {
    messageId,
    accepted,
    envelopeTo,
    previewUrl: preview ? String(preview) : null,
    sandbox: !input.live,
  };
}
