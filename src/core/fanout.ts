import type { AppConfig } from "../config.js";
import type { AppDatabase } from "../db/database.js";
import type { MailProviderRegistry } from "../providers/index.js";
import type {
  AccountWarning,
  ConnectedAccount,
  EmailLabel,
  EmailSummary,
  EmailThread,
  SearchEmailsParams,
  SearchEmailsResult,
} from "../types.js";
import { formatCleanEmailContent } from "./cleaner.js";
import { filterVisibleLabels, isBlockedByPrivacyGuard } from "./privacy-guard.js";

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout após ${ms}ms em ${label}`)), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

function summarizeSearchQuery(params: SearchEmailsParams): string {
  const parts: string[] = [];
  if (params.query) parts.push(`q="${params.query}"`);
  if (params.from) parts.push(`from=${params.from}`);
  if (params.to) parts.push(`to=${params.to}`);
  if (params.subject) parts.push(`subject="${params.subject}"`);
  if (params.after) parts.push(`after=${params.after}`);
  if (params.before) parts.push(`before=${params.before}`);
  if (params.unreadOnly) parts.push("unread=true");
  return parts.length > 0 ? parts.join(" ") : "(todos os recentes)";
}

export class CrossMailService {
  constructor(
    private db: AppDatabase,
    private providers: MailProviderRegistry,
    private config: AppConfig
  ) {}

  listAccounts(): Array<{
    alias: string;
    email: string;
    description: string;
    provider: string;
    status: string;
    excludedLabelsCount: number;
    excludedSendersCount: number;
  }> {
    const start = Date.now();
    const accounts = this.db.listAccounts();
    this.db.logAudit({
      toolName: "list_accounts",
      accounts: accounts.map((a) => a.alias),
      querySummary: "list all connected accounts",
      resultCount: accounts.length,
      status: "ok",
      latencyMs: Date.now() - start,
    });

    return accounts.map((a) => ({
      alias: a.alias,
      email: a.email,
      description: a.description,
      provider: a.provider,
      status: a.status,
      excludedLabelsCount: a.excludedLabels.length,
      excludedSendersCount: a.excludedSenders.length,
    }));
  }

  async searchEmails(params: SearchEmailsParams): Promise<SearchEmailsResult> {
    const start = Date.now();
    const allAccounts = this.db.listAccounts();
    const warnings: AccountWarning[] = [];

    let targetAccounts: ConnectedAccount[] = allAccounts;
    if (params.accounts && params.accounts.length > 0) {
      const requested = new Set(params.accounts.map((a) => a.trim().toLowerCase()));
      targetAccounts = allAccounts.filter((a) => requested.has(a.alias.toLowerCase()));
      for (const req of requested) {
        if (!targetAccounts.some((a) => a.alias.toLowerCase() === req)) {
          warnings.push({ accountAlias: req, reason: "Alias de conta não encontrado" });
        }
      }
    }

    const activeAccounts: ConnectedAccount[] = [];
    for (const acc of targetAccounts) {
      if (acc.status !== "active") {
        warnings.push({
          accountAlias: acc.alias,
          reason: `Conta com status '${acc.status}' — reconecte no dashboard`,
        });
        continue;
      }
      activeAccounts.push(acc);
    }

    const maxResults = Math.min(Math.max(params.maxResults ?? 10, 1), 25);

    const settled = await Promise.allSettled(
      activeAccounts.map(async (account) => {
        const adapter = this.providers.getAdapter(account);
        const items = await withTimeout(
          adapter.searchEmails(account, { ...params, maxResults }),
          this.config.accountTimeoutMs,
          account.alias
        );
        return { account, items };
      })
    );

    const merged: EmailSummary[] = [];
    for (let i = 0; i < settled.length; i++) {
      const res = settled[i];
      const account = activeAccounts[i];
      if (res.status === "rejected") {
        warnings.push({
          accountAlias: account.alias,
          reason: res.reason instanceof Error ? res.reason.message : String(res.reason),
        });
        continue;
      }

      for (const item of res.value.items) {
        if (!isBlockedByPrivacyGuard(account, item)) {
          merged.push(item);
        }
      }
    }

    merged.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
    const finalResults = merged.slice(0, maxResults);

    this.db.logAudit({
      toolName: "search_emails",
      accounts: activeAccounts.map((a) => a.alias),
      querySummary: summarizeSearchQuery(params),
      resultCount: finalResults.length,
      status: "ok",
      latencyMs: Date.now() - start,
    });

    return {
      results: finalResults,
      warnings,
      searchedAccounts: activeAccounts.map((a) => a.alias),
    };
  }

  async getThread(accountAlias: string, threadId: string, maxMessages = 10): Promise<EmailThread> {
    const start = Date.now();
    const account = this.db.getAccountByAlias(accountAlias);
    if (!account) {
      this.db.logAudit({
        toolName: "get_thread",
        accounts: [accountAlias],
        querySummary: `thread=${threadId} (account not found)`,
        resultCount: 0,
        status: "error",
        latencyMs: Date.now() - start,
      });
      throw new Error(`Conta '${accountAlias}' não encontrada.`);
    }

    if (account.status !== "active") {
      throw new Error(`Conta '${account.alias}' está '${account.status}'. Reconecte no dashboard.`);
    }

    const safeMax = Math.min(Math.max(maxMessages, 1), 25);
    const adapter = this.providers.getAdapter(account);

    try {
      const rawMessages = await withTimeout(
        adapter.getThread(account, threadId, safeMax),
        this.config.accountTimeoutMs,
        account.alias
      );

      let hiddenMessageCount = 0;
      const visibleMessages = rawMessages.filter((msg) => {
        if (isBlockedByPrivacyGuard(account, msg)) {
          hiddenMessageCount++;
          return false;
        }
        return true;
      });

      const cleanMessages = visibleMessages.map((msg) => {
        const { content, truncated } = formatCleanEmailContent({
          accountAlias: account.alias,
          from: msg.from,
          textBody: msg.textBody,
          htmlBody: msg.htmlBody,
        });

        return {
          messageId: msg.messageId,
          from: msg.from,
          to: msg.to,
          cc: msg.cc,
          date: msg.date,
          subject: msg.subject,
          labels: msg.labels,
          content,
          truncated,
          attachments: msg.attachments,
        };
      });

      this.db.logAudit({
        toolName: "get_thread",
        accounts: [account.alias],
        querySummary: `thread=${threadId}`,
        resultCount: cleanMessages.length,
        status: "ok",
        latencyMs: Date.now() - start,
      });

      return {
        accountAlias: account.alias,
        accountEmail: account.email,
        threadId,
        subject: cleanMessages[0]?.subject || "(thread vazia ou oculta pelo Privacy Guard)",
        messages: cleanMessages,
        hiddenMessageCount,
      };
    } catch (error) {
      this.db.logAudit({
        toolName: "get_thread",
        accounts: [account.alias],
        querySummary: `thread=${threadId}`,
        resultCount: 0,
        status: "error",
        latencyMs: Date.now() - start,
      });
      throw error;
    }
  }

  async listLabels(accountAlias: string): Promise<EmailLabel[]> {
    const start = Date.now();
    const account = this.db.getAccountByAlias(accountAlias);
    if (!account) {
      throw new Error(`Conta '${accountAlias}' não encontrada.`);
    }
    if (account.status !== "active") {
      throw new Error(`Conta '${account.alias}' está '${account.status}'.`);
    }

    const adapter = this.providers.getAdapter(account);
    const labels = await withTimeout(
      adapter.listLabels(account),
      this.config.accountTimeoutMs,
      account.alias
    );
    const visible = filterVisibleLabels(account, labels);

    this.db.logAudit({
      toolName: "list_labels",
      accounts: [account.alias],
      querySummary: `labels for ${account.alias}`,
      resultCount: visible.length,
      status: "ok",
      latencyMs: Date.now() - start,
    });

    return visible;
  }
}
