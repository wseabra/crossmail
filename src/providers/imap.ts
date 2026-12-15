import { ImapFlow, type SearchObject } from "imapflow";
import { simpleParser } from "mailparser";
import type { AppDatabase } from "../db/database.js";
import type {
  ConnectedAccount,
  EmailAttachment,
  EmailLabel,
  EmailSummary,
  ImapCredentials,
  MailProviderAdapter,
  RawEmailMessage,
  SearchEmailsParams,
} from "../types.js";

export interface ImapPreset {
  id: string;
  label: string;
  host: string;
  port: number;
  secure: boolean;
  defaultMailbox: string;
  appPasswordHint: string;
}

export const IMAP_PRESETS: ImapPreset[] = [
  {
    id: "gmail",
    label: "Gmail / Google Workspace",
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    defaultMailbox: "INBOX",
    appPasswordHint:
      "Ative a verificação em 2 etapas na Conta Google e gere uma Senha de App (16 letras) em myaccount.google.com/apppasswords. Espaços são removidos automaticamente.",
  },
  {
    id: "icloud",
    label: "iCloud Mail",
    host: "imap.mail.me.com",
    port: 993,
    secure: true,
    defaultMailbox: "INBOX",
    appPasswordHint:
      "Gere uma senha específica de app em account.apple.com (Início de Sessão e Segurança → Senhas Específicas de Apps).",
  },
  {
    id: "fastmail",
    label: "Fastmail",
    host: "imap.fastmail.com",
    port: 993,
    secure: true,
    defaultMailbox: "INBOX",
    appPasswordHint:
      "Crie uma App Password com acesso IMAP em Settings → Privacy & Security → Third-party apps.",
  },
  {
    id: "yahoo",
    label: "Yahoo Mail",
    host: "imap.mail.yahoo.com",
    port: 993,
    secure: true,
    defaultMailbox: "INBOX",
    appPasswordHint: "Gere uma senha de aplicativo nas configurações de Segurança da Conta Yahoo.",
  },
  {
    id: "zoho",
    label: "Zoho Mail",
    host: "imap.zoho.com",
    port: 993,
    secure: true,
    defaultMailbox: "INBOX",
    appPasswordHint: "Ative o acesso IMAP no Zoho Mail e gere uma Application-Specific Password.",
  },
  {
    id: "custom",
    label: "IMAP Personalizado",
    host: "",
    port: 993,
    secure: true,
    defaultMailbox: "INBOX",
    appPasswordHint: "Informe host, porta (993 para SSL/TLS ou 143 para STARTTLS), usuário e senha / senha de aplicativo.",
  },
];

/**
 * Normalizes Google's 16-letter App Password format ("abcd efgh ijkl mnop" -> "abcdefghijklmnop")
 * without altering arbitrary passwords on other servers.
 */
export function normalizeAppPassword(host: string, password: string): string {
  const normalizedHost = host.trim().toLowerCase();
  const trimmed = password.trim();
  if (
    (normalizedHost === "imap.gmail.com" || normalizedHost === "imap.googlemail.com") &&
    /^[a-z]{4}(?:\s+[a-z]{4}){3}$/i.test(trimmed)
  ) {
    return trimmed.replace(/\s+/g, "");
  }
  return password;
}

/**
 * Translates structured cross-account search filters into an ImapFlow SearchObject.
 */
export function buildImapSearchQuery(params: SearchEmailsParams, supportsGmailExt: boolean): SearchObject {
  const criteria: SearchObject = {};
  let hasFilter = false;

  if (params.from?.trim()) {
    criteria.from = params.from.trim();
    hasFilter = true;
  }
  if (params.to?.trim()) {
    criteria.to = params.to.trim();
    hasFilter = true;
  }
  if (params.subject?.trim()) {
    criteria.subject = params.subject.trim();
    hasFilter = true;
  }
  if (params.after?.trim()) {
    const parsed = new Date(params.after.trim());
    if (!Number.isNaN(parsed.getTime())) {
      criteria.since = parsed;
      hasFilter = true;
    }
  }
  if (params.before?.trim()) {
    const parsed = new Date(params.before.trim());
    if (!Number.isNaN(parsed.getTime())) {
      criteria.before = parsed;
      hasFilter = true;
    }
  }
  if (params.unreadOnly) {
    criteria.seen = false;
    hasFilter = true;
  }
  if (params.query?.trim()) {
    if (supportsGmailExt) {
      criteria.gmraw = params.query.trim();
    } else {
      criteria.text = params.query.trim();
    }
    hasFilter = true;
  }

  return hasFilter ? criteria : { all: true };
}

export function normalizeImapMailboxes(mailbox?: string, mailboxes?: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of [...(mailbox ? [mailbox] : []), ...(mailboxes ?? [])]) {
    const trimmed = raw.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result.length > 0 ? result : ["INBOX"];
}

export function encodeImapThreadId(kind: "gm" | "uid", mailbox: string, id: string | number): string {
  return `${kind}:${encodeURIComponent(mailbox)}:${id}`;
}

export function decodeImapThreadId(
  threadId: string,
  fallbackMailbox: string
): { kind: "gm" | "uid"; mailbox: string; id: string } {
  const parts = threadId.split(":");
  if (parts.length >= 3 && (parts[0] === "gm" || parts[0] === "uid")) {
    const kind = parts[0];
    const mailbox = decodeURIComponent(parts[1]) || fallbackMailbox;
    const id = parts.slice(2).join(":");
    return { kind, mailbox, id };
  }
  return { kind: "uid", mailbox: fallbackMailbox, id: threadId };
}

function formatAddressList(
  list?: Array<{ name?: string; address?: string }>
): string {
  if (!list || list.length === 0) return "";
  return list
    .map((item) => {
      if (item.name && item.address) return `${item.name} <${item.address}>`;
      return item.address || item.name || "";
    })
    .filter(Boolean)
    .join(", ");
}

function formatImapError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  if (
    lower.includes("authenticationfailed") ||
    lower.includes("invalid credentials") ||
    lower.includes("command failed") && lower.includes("login") ||
    lower.includes("application-specific password")
  ) {
    return new Error(
      "Falha de autenticação IMAP: verifique se o IMAP está ativado na conta e se você usou uma Senha de Aplicativo válida."
    );
  }
  return err instanceof Error ? err : new Error(raw);
}

/**
 * 100% Read-Only IMAP adapter (supports Gmail App Passwords, iCloud, Fastmail, and any IMAP4rev1 server).
 * Always opens mailboxes with `{ readOnly: true }` (IMAP EXAMINE), guaranteeing zero state mutation.
 */
export class ImapAdapter implements MailProviderAdapter {
  private readonly socketTimeoutMs: number;
  private readonly connectTimeoutMs: number;

  constructor(private db: AppDatabase, timeoutMs = 45000) {
    this.socketTimeoutMs = Math.max(15000, timeoutMs);
    this.connectTimeoutMs = Math.min(15000, this.socketTimeoutMs);
  }

  private getCredentials(account: ConnectedAccount): ImapCredentials {
    const creds = this.db.getImapCredentials(account.id);
    if (!creds || !creds.host || !creds.username || !creds.password) {
      throw new Error(`Credenciais IMAP não configuradas para @${account.alias}`);
    }
    return creds;
  }

  private async withClient<T>(creds: ImapCredentials, fn: (client: ImapFlow) => Promise<T>): Promise<T> {
    const client = new ImapFlow({
      host: creds.host.trim(),
      port: creds.port,
      secure: creds.secure,
      auth: {
        user: creds.username.trim(),
        pass: normalizeAppPassword(creds.host, creds.password),
      },
      logger: false,
      connectionTimeout: this.connectTimeoutMs,
      greetingTimeout: this.connectTimeoutMs,
      socketTimeout: this.socketTimeoutMs,
    });

    // Prevent unhandled 'error' events from crashing the process
    client.on("error", () => {});

    try {
      await client.connect();
      return await fn(client);
    } catch (err) {
      throw formatImapError(err);
    } finally {
      try {
        await client.logout();
      } catch {
        client.close();
      }
    }
  }

  async testConnection(creds: ImapCredentials): Promise<{
    ok: true;
    mailboxCount: number;
    gmailExtensions: boolean;
    selectedMailbox: string;
    selectedMailboxes: string[];
    availableMailboxes: string[];
  }> {
    const targetMailboxes = normalizeImapMailboxes(creds.mailbox, creds.mailboxes);
    return this.withClient(creds, async (client) => {
      const gmailExtensions = client.capabilities.has("X-GM-EXT-1");
      const mailboxes = await client.list();
      const availableMailboxes = mailboxes
        .filter((box) => !box.flags?.has("\\Noselect"))
        .map((box) => box.path);

      for (const targetMailbox of targetMailboxes) {
        const lock = await client.getMailboxLock(targetMailbox, { readOnly: true });
        lock.release();
      }

      return {
        ok: true as const,
        mailboxCount: mailboxes.length,
        gmailExtensions,
        selectedMailbox: targetMailboxes[0],
        selectedMailboxes: targetMailboxes,
        availableMailboxes,
      };
    });
  }

  async searchEmails(account: ConnectedAccount, params: SearchEmailsParams): Promise<EmailSummary[]> {
    const creds = this.getCredentials(account);
    const mailboxes = normalizeImapMailboxes(creds.mailbox, creds.mailboxes);
    const maxResults = Math.min(Math.max(params.maxResults ?? 10, 1), 25);

    return this.withClient(creds, async (client) => {
      const supportsGmailExt = client.capabilities.has("X-GM-EXT-1");
      const query = buildImapSearchQuery(params, supportsGmailExt);
      const summaries: EmailSummary[] = [];

      const fetchOptions: {
        uid: true;
        envelope: true;
        flags: true;
        internalDate: true;
        threadId?: true;
        labels?: true;
      } = {
        uid: true,
        envelope: true,
        flags: true,
        internalDate: true,
        ...(supportsGmailExt ? { threadId: true, labels: true } : {}),
      };

      for (const mailbox of mailboxes) {
        const lock = await client.getMailboxLock(mailbox, { readOnly: true });
        try {
          const uids = await client.search(query, { uid: true });
          if (!Array.isArray(uids) || uids.length === 0) {
            continue;
          }

          // Most recent UIDs first
          const targetUids = [...uids].sort((a, b) => b - a).slice(0, maxResults);

          for await (const msg of client.fetch(targetUids, fetchOptions, { uid: true })) {
            const env = msg.envelope;
            const flags = msg.flags ?? new Set<string>();
            const unread = !flags.has("\\Seen");

            const labelSet = new Set<string>([mailbox]);
            if (msg.labels) {
              for (const l of msg.labels) {
                labelSet.add(l.replace(/^\\/, ""));
              }
            }
            if (unread) {
              labelSet.add("UNREAD");
            }

            const dateObj = env?.date || msg.internalDate || new Date();
            const isoDate =
              dateObj instanceof Date && !Number.isNaN(dateObj.getTime())
                ? dateObj.toISOString()
                : new Date(String(dateObj)).toISOString();

            const threadId =
              supportsGmailExt && msg.threadId
                ? encodeImapThreadId("gm", mailbox, msg.threadId)
                : encodeImapThreadId("uid", mailbox, msg.uid);

            summaries.push({
              accountAlias: account.alias,
              accountEmail: account.email,
              threadId,
              messageId: env?.messageId || String(msg.uid),
              from: formatAddressList(env?.from),
              to: formatAddressList(env?.to),
              subject: env?.subject || "(sem assunto)",
              date: isoDate,
              snippet: "",
              labels: Array.from(labelSet),
              unread,
            });
          }
        } finally {
          lock.release();
        }
      }

      summaries.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
      return summaries.slice(0, maxResults);
    });
  }

  async getThread(account: ConnectedAccount, threadId: string, maxMessages: number): Promise<RawEmailMessage[]> {
    const creds = this.getCredentials(account);
    const defaultMailbox = (creds.mailbox || "INBOX").trim() || "INBOX";
    const parsedRef = decodeImapThreadId(threadId, defaultMailbox);

    return this.withClient(creds, async (client) => {
      const supportsGmailExt = client.capabilities.has("X-GM-EXT-1");
      const lock = await client.getMailboxLock(parsedRef.mailbox, { readOnly: true });

      try {
        let targetUids: number[] = [];

        if (parsedRef.kind === "gm" && supportsGmailExt) {
          const found = await client.search({ threadId: parsedRef.id }, { uid: true });
          if (Array.isArray(found) && found.length > 0) {
            targetUids = [...found].sort((a, b) => a - b).slice(-maxMessages);
          }
        } else {
          const uidNum = Number(parsedRef.id);
          if (!Number.isNaN(uidNum) && uidNum > 0) {
            targetUids = [uidNum];
          }
        }

        if (targetUids.length === 0) {
          return [];
        }

        const rawMessages: RawEmailMessage[] = [];
        for await (const msg of client.fetch(
          targetUids,
          {
            uid: true,
            source: true,
            flags: true,
            internalDate: true,
            ...(supportsGmailExt ? { labels: true } : {}),
          },
          { uid: true }
        )) {
          if (!msg.source) continue;
          const parsed = await simpleParser(msg.source);

          const labelSet = new Set<string>([parsedRef.mailbox]);
          if (msg.labels) {
            for (const l of msg.labels) {
              labelSet.add(l.replace(/^\\/, ""));
            }
          }
          if (!msg.flags?.has("\\Seen")) {
            labelSet.add("UNREAD");
          }

          const attachments: EmailAttachment[] = (parsed.attachments || []).map((att) => ({
            filename: att.filename || "attachment",
            mimeType: att.contentType || "application/octet-stream",
            sizeBytes: att.size || att.content?.length || 0,
          }));

          const toText = Array.isArray(parsed.to)
            ? parsed.to.map((t) => t.text).join(", ")
            : parsed.to?.text || "";
          const ccText = Array.isArray(parsed.cc)
            ? parsed.cc.map((c) => c.text).join(", ")
            : parsed.cc?.text || undefined;

          const dateIso =
            parsed.date && !Number.isNaN(parsed.date.getTime())
              ? parsed.date.toISOString()
              : msg.internalDate instanceof Date
                ? msg.internalDate.toISOString()
                : new Date().toISOString();

          rawMessages.push({
            messageId: parsed.messageId || String(msg.uid),
            from: parsed.from?.text || "",
            to: toText,
            cc: ccText || undefined,
            date: dateIso,
            subject: parsed.subject || "(sem assunto)",
            labels: Array.from(labelSet),
            textBody: parsed.text || undefined,
            htmlBody: typeof parsed.html === "string" ? parsed.html : undefined,
            attachments,
          });
        }

        rawMessages.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
        return rawMessages;
      } finally {
        lock.release();
      }
    });
  }

  async listLabels(account: ConnectedAccount): Promise<EmailLabel[]> {
    const creds = this.getCredentials(account);

    return this.withClient(creds, async (client) => {
      const mailboxes = await client.list({ statusQuery: { unseen: true } });
      return mailboxes
        .filter((box) => !box.flags?.has("\\Noselect"))
        .map((box) => ({
          id: box.path,
          name: box.path,
          unreadCount: typeof box.status?.unseen === "number" ? box.status.unseen : undefined,
        }));
    });
  }
}
