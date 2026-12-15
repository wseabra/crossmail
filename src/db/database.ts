import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { decryptSecret, encryptSecret, resolveEncryptionKey } from "../core/crypto.js";
import { normalizeImapMailboxes } from "../providers/imap.js";
import type {
  AccountProvider,
  AccountStatus,
  AuditLogEntry,
  ConnectedAccount,
  ImapConfigSummary,
  ImapCredentials,
} from "../types.js";

export interface ApiTokenRecord {
  id: string;
  label: string;
  tokenPrefix: string;
  tokenHash: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface OAuthClientRecord {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  createdAt: string;
}

export interface OAuthCodeRecord {
  code: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope: string;
  expiresAt: number;
}

export interface OAuthTokenRecord {
  accessTokenHash: string;
  refreshTokenHash: string;
  clientId: string;
  scope: string;
  expiresAt: number;
  createdAt: string;
}

export function hashSecret(secret: string): string {
  return crypto.createHash("sha256").update(secret).digest("hex");
}

export class AppDatabase {
  private db: DatabaseSync;
  private encryptionKey: Buffer;

  constructor(databasePath: string, encryptionKey = "") {
    if (databasePath !== ":memory:") {
      fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    }
    this.encryptionKey = resolveEncryptionKey(encryptionKey, databasePath);
    this.db = new DatabaseSync(databasePath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS connected_accounts (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        external_account_id TEXT NOT NULL,
        email TEXT NOT NULL,
        alias TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        excluded_labels TEXT NOT NULL DEFAULT '[]',
        excluded_senders TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'active',
        provider_config_encrypted TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS api_tokens (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        token_prefix TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        last_used_at TEXT
      );

      CREATE TABLE IF NOT EXISTS oauth_clients (
        client_id TEXT PRIMARY KEY,
        client_name TEXT NOT NULL,
        redirect_uris TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS oauth_codes (
        code TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        redirect_uri TEXT NOT NULL,
        code_challenge TEXT NOT NULL,
        code_challenge_method TEXT NOT NULL,
        scope TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS oauth_tokens (
        access_token_hash TEXT PRIMARY KEY,
        refresh_token_hash TEXT NOT NULL UNIQUE,
        client_id TEXT NOT NULL,
        scope TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        tool_name TEXT NOT NULL,
        accounts TEXT NOT NULL,
        query_summary TEXT NOT NULL,
        result_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS module_settings (
        module_id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );
    `);

    const cols = this.db.prepare("PRAGMA table_info(connected_accounts)").all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === "provider_config_encrypted")) {
      this.db.exec("ALTER TABLE connected_accounts ADD COLUMN provider_config_encrypted TEXT;");
    }
  }

  seedDemoAccountsIfEmpty(): void {
    const countRow = this.db
      .prepare("SELECT COUNT(*) as total FROM connected_accounts")
      .get() as { total: number };
    if (countRow.total > 0) return;

    const demoAccounts: Array<Omit<ConnectedAccount, "id" | "createdAt" | "imap">> = [
      {
        provider: "mock_gmail",
        externalAccountId: "mock-pessoal",
        email: "fundador@gmail.com",
        alias: "pessoal",
        description: "Conta pessoal: recibos, viagens, bancos e contatos pessoais.",
        excludedLabels: ["Confidencial", "Bancos"],
        excludedSenders: [],
        status: "active",
      },
      {
        provider: "mock_gmail",
        externalAccountId: "mock-agencia",
        email: "contato@minhaagencia.com.br",
        alias: "agencia",
        description: "Google Workspace da empresa: contratos, notas fiscais e propostas.",
        excludedLabels: ["RH"],
        excludedSenders: [],
        status: "active",
      },
      {
        provider: "mock_gmail",
        externalAccountId: "mock-cliente-acme",
        email: "consultor@acme.io",
        alias: "cliente-acme",
        description: "Conta alocada no cliente Acme: entregas, sprints e aprovações.",
        excludedLabels: [],
        excludedSenders: ["noreply@spam-promo.example"],
        status: "active",
      },
    ];

    for (const acc of demoAccounts) {
      this.createAccount(acc);
    }
  }

  private decodeImapCredentials(encrypted: unknown): ImapCredentials | null {
    if (!encrypted || typeof encrypted !== "string") return null;
    try {
      const json = decryptSecret(encrypted, this.encryptionKey);
      return JSON.parse(json) as ImapCredentials;
    } catch {
      return null;
    }
  }

  private mapAccount(row: Record<string, unknown>): ConnectedAccount {
    const provider = row.provider as AccountProvider;
    let imap: ImapConfigSummary | undefined;
    if (provider === "imap") {
      const creds = this.decodeImapCredentials(row.provider_config_encrypted);
      if (creds) {
        const mailboxes = normalizeImapMailboxes(creds.mailbox, creds.mailboxes);
        imap = {
          host: creds.host,
          port: creds.port,
          secure: creds.secure,
          username: creds.username,
          mailbox: mailboxes[0],
          mailboxes,
          hasPassword: Boolean(creds.password),
        };
      }
    }

    return {
      id: String(row.id),
      provider,
      externalAccountId: String(row.external_account_id),
      email: String(row.email),
      alias: String(row.alias),
      description: String(row.description || ""),
      excludedLabels: JSON.parse(String(row.excluded_labels || "[]")) as string[],
      excludedSenders: JSON.parse(String(row.excluded_senders || "[]")) as string[],
      status: row.status as AccountStatus,
      createdAt: String(row.created_at),
      ...(imap ? { imap } : {}),
    };
  }

  getImapCredentials(accountId: string): ImapCredentials | null {
    const row = this.db
      .prepare("SELECT provider, provider_config_encrypted FROM connected_accounts WHERE id = ?")
      .get(accountId) as { provider?: string; provider_config_encrypted?: string | null } | undefined;
    if (!row || row.provider !== "imap") return null;
    return this.decodeImapCredentials(row.provider_config_encrypted);
  }

  listAccounts(): ConnectedAccount[] {
    const rows = this.db
      .prepare("SELECT * FROM connected_accounts ORDER BY created_at ASC")
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapAccount(r));
  }

  getAccountById(id: string): ConnectedAccount | null {
    const row = this.db
      .prepare("SELECT * FROM connected_accounts WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapAccount(row) : null;
  }

  getAccountByAlias(alias: string): ConnectedAccount | null {
    const row = this.db
      .prepare("SELECT * FROM connected_accounts WHERE lower(alias) = lower(?)")
      .get(alias) as Record<string, unknown> | undefined;
    return row ? this.mapAccount(row) : null;
  }

  getAccountByExternalId(externalAccountId: string): ConnectedAccount | null {
    const row = this.db
      .prepare("SELECT * FROM connected_accounts WHERE external_account_id = ?")
      .get(externalAccountId) as Record<string, unknown> | undefined;
    return row ? this.mapAccount(row) : null;
  }

  createAccount(input: {
    provider: AccountProvider;
    externalAccountId: string;
    email: string;
    alias: string;
    description?: string;
    excludedLabels?: string[];
    excludedSenders?: string[];
    status?: AccountStatus;
    imap?: ImapCredentials;
  }): ConnectedAccount {
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const cleanAlias = input.alias.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-");
    const encryptedConfig =
      input.provider === "imap" && input.imap
        ? (() => {
            const mailboxes = normalizeImapMailboxes(input.imap.mailbox, input.imap.mailboxes);
            return encryptSecret(
              JSON.stringify({
                host: input.imap.host.trim(),
                port: input.imap.port,
                secure: input.imap.secure,
                username: input.imap.username.trim(),
                password: input.imap.password,
                mailbox: mailboxes[0],
                mailboxes,
              }),
              this.encryptionKey
            );
          })()
        : null;

    this.db
      .prepare(
        `INSERT INTO connected_accounts
        (id, provider, external_account_id, email, alias, description, excluded_labels, excluded_senders, status, provider_config_encrypted, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.provider,
        input.externalAccountId,
        input.email.trim(),
        cleanAlias,
        (input.description || "").trim(),
        JSON.stringify(input.excludedLabels || []),
        JSON.stringify(input.excludedSenders || []),
        input.status || "active",
        encryptedConfig,
        createdAt
      );

    return this.getAccountById(id)!;
  }

  updateAccount(
    id: string,
    patch: {
      alias?: string;
      description?: string;
      excludedLabels?: string[];
      excludedSenders?: string[];
      status?: AccountStatus;
      imap?: Partial<ImapCredentials>;
    }
  ): ConnectedAccount | null {
    const existing = this.getAccountById(id);
    if (!existing) return null;

    const alias = patch.alias
      ? patch.alias.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-")
      : existing.alias;
    const description = patch.description !== undefined ? patch.description.trim() : existing.description;
    const excludedLabels = patch.excludedLabels ?? existing.excludedLabels;
    const excludedSenders = patch.excludedSenders ?? existing.excludedSenders;
    const status = patch.status ?? existing.status;

    if (existing.provider === "imap" && patch.imap) {
      const currentCreds = this.getImapCredentials(id);
      const mailboxes =
        patch.imap.mailboxes !== undefined || patch.imap.mailbox !== undefined
          ? normalizeImapMailboxes(patch.imap.mailbox, patch.imap.mailboxes)
          : normalizeImapMailboxes(currentCreds?.mailbox, currentCreds?.mailboxes);
      const merged: ImapCredentials = {
        host: (patch.imap.host ?? currentCreds?.host ?? "").trim(),
        port: patch.imap.port ?? currentCreds?.port ?? 993,
        secure: patch.imap.secure ?? currentCreds?.secure ?? true,
        username: (patch.imap.username ?? currentCreds?.username ?? existing.email).trim(),
        password:
          patch.imap.password !== undefined && patch.imap.password !== ""
            ? patch.imap.password
            : currentCreds?.password ?? "",
        mailbox: mailboxes[0],
        mailboxes,
      };
      const encryptedConfig = encryptSecret(JSON.stringify(merged), this.encryptionKey);
      this.db
        .prepare(
          `UPDATE connected_accounts
           SET alias = ?, description = ?, excluded_labels = ?, excluded_senders = ?, status = ?, provider_config_encrypted = ?
           WHERE id = ?`
        )
        .run(
          alias,
          description,
          JSON.stringify(excludedLabels),
          JSON.stringify(excludedSenders),
          status,
          encryptedConfig,
          id
        );
    } else {
      this.db
        .prepare(
          `UPDATE connected_accounts
           SET alias = ?, description = ?, excluded_labels = ?, excluded_senders = ?, status = ?
           WHERE id = ?`
        )
        .run(
          alias,
          description,
          JSON.stringify(excludedLabels),
          JSON.stringify(excludedSenders),
          status,
          id
        );
    }

    return this.getAccountById(id);
  }

  updateAccountStatusByExternalId(externalAccountId: string, status: AccountStatus): boolean {
    const result = this.db
      .prepare("UPDATE connected_accounts SET status = ? WHERE external_account_id = ?")
      .run(status, externalAccountId);
    return Number(result.changes) > 0;
  }

  deleteAccount(id: string): boolean {
    const result = this.db.prepare("DELETE FROM connected_accounts WHERE id = ?").run(id);
    return Number(result.changes) > 0;
  }

  // --- API Tokens (for CLI / direct Bearer auth) ---

  createApiToken(label: string): { record: ApiTokenRecord; rawToken: string } {
    const id = crypto.randomUUID();
    const rawToken = `cm_live_${crypto.randomBytes(24).toString("hex")}`;
    const tokenPrefix = rawToken.slice(0, 14);
    const tokenHash = hashSecret(rawToken);
    const createdAt = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO api_tokens (id, label, token_prefix, token_hash, created_at, last_used_at)
         VALUES (?, ?, ?, ?, ?, NULL)`
      )
      .run(id, label.trim() || "Default MCP Token", tokenPrefix, tokenHash, createdAt);

    return {
      rawToken,
      record: { id, label: label.trim() || "Default MCP Token", tokenPrefix, tokenHash, createdAt, lastUsedAt: null },
    };
  }

  listApiTokens(): Array<Omit<ApiTokenRecord, "tokenHash">> {
    const rows = this.db
      .prepare("SELECT id, label, token_prefix, created_at, last_used_at FROM api_tokens ORDER BY created_at DESC")
      .all() as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      label: String(r.label),
      tokenPrefix: String(r.token_prefix),
      createdAt: String(r.created_at),
      lastUsedAt: r.last_used_at ? String(r.last_used_at) : null,
    }));
  }

  verifyApiToken(rawToken: string): boolean {
    const tokenHash = hashSecret(rawToken);
    const row = this.db
      .prepare("SELECT id FROM api_tokens WHERE token_hash = ?")
      .get(tokenHash) as { id: string } | undefined;
    if (!row) return false;

    this.db
      .prepare("UPDATE api_tokens SET last_used_at = ? WHERE id = ?")
      .run(new Date().toISOString(), row.id);
    return true;
  }

  deleteApiToken(id: string): boolean {
    const result = this.db.prepare("DELETE FROM api_tokens WHERE id = ?").run(id);
    return Number(result.changes) > 0;
  }

  revokeAllSessions(): { revokedApiTokens: number; revokedOAuthTokens: number } {
    const apiRes = this.db.prepare("DELETE FROM api_tokens").run();
    const oauthRes = this.db.prepare("DELETE FROM oauth_tokens").run();
    this.db.prepare("DELETE FROM oauth_codes").run();
    return {
      revokedApiTokens: Number(apiRes.changes),
      revokedOAuthTokens: Number(oauthRes.changes),
    };
  }

  // --- OAuth 2.1 Storage (Remote MCP Auth) ---

  registerOAuthClient(clientName: string, redirectUris: string[]): OAuthClientRecord {
    const clientId = `mcp_${crypto.randomBytes(16).toString("hex")}`;
    const createdAt = new Date().toISOString();
    this.db
      .prepare("INSERT INTO oauth_clients (client_id, client_name, redirect_uris, created_at) VALUES (?, ?, ?, ?)")
      .run(clientId, clientName || "MCP Client", JSON.stringify(redirectUris), createdAt);

    return { clientId, clientName: clientName || "MCP Client", redirectUris, createdAt };
  }

  getOAuthClient(clientId: string): OAuthClientRecord | null {
    const row = this.db
      .prepare("SELECT * FROM oauth_clients WHERE client_id = ?")
      .get(clientId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      clientId: String(row.client_id),
      clientName: String(row.client_name),
      redirectUris: JSON.parse(String(row.redirect_uris)) as string[],
      createdAt: String(row.created_at),
    };
  }

  saveOAuthCode(record: OAuthCodeRecord): void {
    this.db
      .prepare(
        `INSERT INTO oauth_codes (code, client_id, redirect_uri, code_challenge, code_challenge_method, scope, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.code,
        record.clientId,
        record.redirectUri,
        record.codeChallenge,
        record.codeChallengeMethod,
        record.scope,
        record.expiresAt
      );
  }

  consumeOAuthCode(code: string): OAuthCodeRecord | null {
    const row = this.db
      .prepare("SELECT * FROM oauth_codes WHERE code = ?")
      .get(code) as Record<string, unknown> | undefined;
    if (!row) return null;

    this.db.prepare("DELETE FROM oauth_codes WHERE code = ?").run(code);

    const record: OAuthCodeRecord = {
      code: String(row.code),
      clientId: String(row.client_id),
      redirectUri: String(row.redirect_uri),
      codeChallenge: String(row.code_challenge),
      codeChallengeMethod: String(row.code_challenge_method),
      scope: String(row.scope),
      expiresAt: Number(row.expires_at),
    };

    if (Date.now() > record.expiresAt) return null;
    return record;
  }

  issueOAuthToken(clientId: string, scope: string): {
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
  } {
    const accessToken = `cmo_${crypto.randomBytes(32).toString("hex")}`;
    const refreshToken = `cmr_${crypto.randomBytes(32).toString("hex")}`;
    const expiresIn = 3600;
    const expiresAt = Date.now() + expiresIn * 1000;

    this.db
      .prepare(
        `INSERT INTO oauth_tokens (access_token_hash, refresh_token_hash, client_id, scope, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        hashSecret(accessToken),
        hashSecret(refreshToken),
        clientId,
        scope,
        expiresAt,
        new Date().toISOString()
      );

    return { accessToken, refreshToken, expiresIn };
  }

  verifyOAuthAccessToken(rawToken: string): boolean {
    const row = this.db
      .prepare("SELECT expires_at FROM oauth_tokens WHERE access_token_hash = ?")
      .get(hashSecret(rawToken)) as { expires_at: number } | undefined;
    if (!row) return false;
    return Date.now() <= row.expires_at;
  }

  rotateOAuthRefreshToken(rawRefreshToken: string, clientId: string): {
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    scope: string;
  } | null {
    const hash = hashSecret(rawRefreshToken);
    const row = this.db
      .prepare("SELECT client_id, scope FROM oauth_tokens WHERE refresh_token_hash = ?")
      .get(hash) as { client_id: string; scope: string } | undefined;
    if (!row || row.client_id !== clientId) return null;

    this.db.prepare("DELETE FROM oauth_tokens WHERE refresh_token_hash = ?").run(hash);
    const issued = this.issueOAuthToken(clientId, row.scope);
    return { ...issued, scope: row.scope };
  }

  // --- Audit Logs ---

  logAudit(entry: Omit<AuditLogEntry, "id" | "createdAt">): void {
    this.db
      .prepare(
        `INSERT INTO audit_logs (id, tool_name, accounts, query_summary, result_count, status, latency_ms, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        crypto.randomUUID(),
        entry.toolName,
        JSON.stringify(entry.accounts),
        entry.querySummary,
        entry.resultCount,
        entry.status,
        entry.latencyMs,
        new Date().toISOString()
      );
  }

  listAuditLogs(limit = 50): AuditLogEntry[] {
    const rows = this.db
      .prepare("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?")
      .all(limit) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      toolName: String(r.tool_name),
      accounts: JSON.parse(String(r.accounts || "[]")) as string[],
      querySummary: String(r.query_summary),
      resultCount: Number(r.result_count),
      status: r.status === "error" ? "error" : "ok",
      latencyMs: Number(r.latency_ms),
      createdAt: String(r.created_at),
    }));
  }

  // --- Super MCP Module Settings ---

  getModuleEnabled(moduleId: string, defaultEnabled = true): boolean {
    const row = this.db
      .prepare("SELECT enabled FROM module_settings WHERE module_id = ?")
      .get(moduleId) as { enabled: number } | undefined;
    if (!row) return defaultEnabled;
    return row.enabled === 1;
  }

  setModuleEnabled(moduleId: string, enabled: boolean): void {
    this.db
      .prepare(
        `INSERT INTO module_settings (module_id, enabled, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(module_id) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`
      )
      .run(moduleId, enabled ? 1 : 0, new Date().toISOString());
  }

  close(): void {
    this.db.close();
  }
}
