import type { AppConfig } from "../config.js";
import type {
  ConnectedAccount,
  EmailAttachment,
  EmailLabel,
  EmailSummary,
  MailProviderAdapter,
  RawEmailMessage,
  SearchEmailsParams,
} from "../types.js";

interface GmailHeader {
  name: string;
  value: string;
}

interface GmailMessagePart {
  mimeType?: string;
  filename?: string;
  body?: { data?: string; size?: number };
  parts?: GmailMessagePart[];
}

interface GmailMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: {
    headers?: GmailHeader[];
    mimeType?: string;
    body?: { data?: string; size?: number };
    parts?: GmailMessagePart[];
  };
}

/**
 * Translates structured cross-account search filters into Gmail search syntax.
 */
export function buildGmailQuery(params: SearchEmailsParams): string {
  const parts: string[] = [];
  if (params.from) parts.push(`from:${params.from}`);
  if (params.to) parts.push(`to:${params.to}`);
  if (params.subject) parts.push(`subject:(${params.subject})`);
  if (params.after) parts.push(`after:${params.after.replace(/-/g, "/")}`);
  if (params.before) parts.push(`before:${params.before.replace(/-/g, "/")}`);
  if (params.unreadOnly) parts.push("is:unread");
  if (params.query?.trim()) parts.push(params.query.trim());
  return parts.join(" ").trim();
}

function getHeader(headers: GmailHeader[] | undefined, name: string): string {
  if (!headers) return "";
  const found = headers.find((h) => h.name.toLowerCase() === name.toLowerCase());
  return found?.value || "";
}

function decodeBase64Url(encoded?: string): string {
  if (!encoded) return "";
  const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(normalized, "base64").toString("utf8");
}

function extractBodyAndAttachments(payload?: GmailMessage["payload"]): {
  textBody?: string;
  htmlBody?: string;
  attachments: EmailAttachment[];
} {
  let textBody: string | undefined;
  let htmlBody: string | undefined;
  const attachments: EmailAttachment[] = [];

  const walk = (part?: GmailMessagePart) => {
    if (!part) return;
    if (part.filename && part.filename.trim()) {
      attachments.push({
        filename: part.filename,
        mimeType: part.mimeType || "application/octet-stream",
        sizeBytes: part.body?.size || 0,
      });
    } else if (part.mimeType === "text/plain" && part.body?.data && !textBody) {
      textBody = decodeBase64Url(part.body.data);
    } else if (part.mimeType === "text/html" && part.body?.data && !htmlBody) {
      htmlBody = decodeBase64Url(part.body.data);
    }
    if (part.parts) {
      for (const child of part.parts) {
        walk(child);
      }
    }
  };

  walk(payload);
  return { textBody, htmlBody, attachments };
}

/**
 * Production Gmail Read-Only adapter using Truto's CASA Tier 2 verified Proxy API.
 * Keeps zero email data stored and can be swapped for a DirectGmailAdapter later.
 */
export class TrutoGmailAdapter implements MailProviderAdapter {
  constructor(private config: AppConfig) {}

  private async proxyFetch<T>(
    externalAccountId: string,
    gmailPath: string,
    query?: Record<string, string | number | undefined>
  ): Promise<T> {
    if (!this.config.trutoApiToken) {
      throw new Error("TRUTO_API_TOKEN is not configured");
    }

    const url = new URL(
      `${this.config.trutoApiBaseUrl}/proxy/${this.config.trutoGmailIntegrationName}${gmailPath}`
    );
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== "") {
          url.searchParams.set(k, String(v));
        }
      }
    }

    const response = await fetch(url.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${this.config.trutoApiToken}`,
        "integrated-account-id": externalAccountId,
        Accept: "application/json",
      },
    });

    if (response.status === 401) {
      throw new Error("Account authorization expired (needs_reauth)");
    }
    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Truto proxy error (${response.status}): ${errText.slice(0, 200)}`);
    }

    const json = (await response.json()) as { result?: T } & T;
    return (json.result !== undefined ? json.result : json) as T;
  }

  async createLinkToken(params: {
    tenantId: string;
    redirectUri?: string;
    integratedAccountId?: string;
  }): Promise<{ token: string; linkUrl: string }> {
    if (!this.config.trutoApiToken) {
      throw new Error("TRUTO_API_TOKEN is not configured");
    }

    const response = await fetch(`${this.config.trutoApiBaseUrl}/link-token`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.config.trutoApiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        tenant_id: params.tenantId,
        integration: this.config.trutoGmailIntegrationName,
        scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
        redirect_uri: params.redirectUri,
        integrated_account_id: params.integratedAccountId,
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Failed to create Truto link token (${response.status}): ${errText.slice(0, 200)}`);
    }

    const data = (await response.json()) as { token?: string; link_token?: string };
    const token = data.token || data.link_token || "";
    return {
      token,
      linkUrl: `https://link.truto.one/?token=${encodeURIComponent(token)}`,
    };
  }

  async searchEmails(account: ConnectedAccount, params: SearchEmailsParams): Promise<EmailSummary[]> {
    const q = buildGmailQuery(params);
    const maxResults = Math.min(Math.max(params.maxResults ?? 10, 1), 25);

    const listData = await this.proxyFetch<{ messages?: Array<{ id: string; threadId: string }> }>(
      account.externalAccountId,
      "/gmail/v1/users/me/messages",
      { q, maxResults }
    );

    const items = listData.messages || [];
    if (items.length === 0) return [];

    // Fetch lightweight metadata for each matching message in parallel
    const settled = await Promise.allSettled(
      items.map((item) =>
        this.proxyFetch<GmailMessage>(account.externalAccountId, `/gmail/v1/users/me/messages/${item.id}`, {
          format: "metadata",
        })
      )
    );

    const summaries: EmailSummary[] = [];
    for (const res of settled) {
      if (res.status !== "fulfilled") continue;
      const msg = res.value;
      const headers = msg.payload?.headers;
      const dateHeader = getHeader(headers, "Date");
      const isoDate = dateHeader
        ? new Date(dateHeader).toISOString()
        : msg.internalDate
          ? new Date(Number(msg.internalDate)).toISOString()
          : new Date().toISOString();
      const labels = msg.labelIds || [];

      summaries.push({
        accountAlias: account.alias,
        accountEmail: account.email,
        threadId: msg.threadId,
        messageId: msg.id,
        from: getHeader(headers, "From"),
        to: getHeader(headers, "To"),
        subject: getHeader(headers, "Subject") || "(sem assunto)",
        date: isoDate,
        snippet: msg.snippet || "",
        labels,
        unread: labels.includes("UNREAD"),
      });
    }

    return summaries;
  }

  async getThread(account: ConnectedAccount, threadId: string, maxMessages: number): Promise<RawEmailMessage[]> {
    const thread = await this.proxyFetch<{ id: string; messages?: GmailMessage[] }>(
      account.externalAccountId,
      `/gmail/v1/users/me/threads/${threadId}`,
      { format: "full" }
    );

    const messages = (thread.messages || []).slice(-maxMessages);
    return messages.map((msg) => {
      const headers = msg.payload?.headers;
      const dateHeader = getHeader(headers, "Date");
      const isoDate = dateHeader
        ? new Date(dateHeader).toISOString()
        : msg.internalDate
          ? new Date(Number(msg.internalDate)).toISOString()
          : new Date().toISOString();
      const { textBody, htmlBody, attachments } = extractBodyAndAttachments(msg.payload);

      return {
        messageId: msg.id,
        from: getHeader(headers, "From"),
        to: getHeader(headers, "To"),
        cc: getHeader(headers, "Cc") || undefined,
        date: isoDate,
        subject: getHeader(headers, "Subject") || "(sem assunto)",
        labels: msg.labelIds || [],
        textBody,
        htmlBody,
        attachments,
      };
    });
  }

  async listLabels(account: ConnectedAccount): Promise<EmailLabel[]> {
    const data = await this.proxyFetch<{
      labels?: Array<{ id: string; name: string; messagesUnread?: number }>;
    }>(account.externalAccountId, "/gmail/v1/users/me/labels");

    return (data.labels || []).map((l) => ({
      id: l.id,
      name: l.name,
      unreadCount: l.messagesUnread,
    }));
  }
}
