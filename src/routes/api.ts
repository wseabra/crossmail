import express, { type Router } from "express";
import { z } from "zod";
import { getMcpEndpoint, type AppConfig } from "../config.js";
import type { CrossMailService } from "../core/fanout.js";
import type { AppDatabase } from "../db/database.js";
import type { ModuleRegistry } from "../modules/registry.js";
import { IMAP_PRESETS, normalizeImapMailboxes } from "../providers/imap.js";
import type { MailProviderRegistry } from "../providers/index.js";

const imapCreateSchema = z.object({
  host: z.string().min(1),
  port: z.coerce.number().int().min(1).max(65535).default(993),
  secure: z.boolean().default(true),
  username: z.string().min(1).optional(),
  password: z.string().min(1),
  mailbox: z.string().min(1).default("INBOX"),
  mailboxes: z.array(z.string().min(1)).optional(),
});

const imapUpdateSchema = z.object({
  host: z.string().min(1).optional(),
  port: z.coerce.number().int().min(1).max(65535).optional(),
  secure: z.boolean().optional(),
  username: z.string().min(1).optional(),
  password: z.string().optional(),
  mailbox: z.string().min(1).optional(),
  mailboxes: z.array(z.string().min(1)).optional(),
});

const createAccountSchema = z.object({
  provider: z.enum(["truto_gmail", "mock_gmail", "imap"]).optional(),
  externalAccountId: z.string().min(1).optional(),
  email: z.string().email(),
  alias: z.string().min(1).max(32),
  description: z.string().max(240).optional(),
  excludedLabels: z.array(z.string()).optional(),
  excludedSenders: z.array(z.string()).optional(),
  imap: imapCreateSchema.optional(),
});

const updateAccountSchema = z.object({
  alias: z.string().min(1).max(32).optional(),
  description: z.string().max(240).optional(),
  excludedLabels: z.array(z.string()).optional(),
  excludedSenders: z.array(z.string()).optional(),
  status: z.enum(["active", "needs_reauth", "stale"]).optional(),
  imap: imapUpdateSchema.optional(),
});

const testImapSchema = z.object({
  accountId: z.string().optional(),
  host: z.string().min(1).optional(),
  port: z.coerce.number().int().min(1).max(65535).optional(),
  secure: z.boolean().optional(),
  username: z.string().min(1).optional(),
  password: z.string().optional(),
  mailbox: z.string().min(1).optional(),
  mailboxes: z.array(z.string().min(1)).optional(),
});

const toggleModuleSchema = z.object({
  enabled: z.boolean(),
});

export function createApiRouter(
  db: AppDatabase,
  providers: MailProviderRegistry,
  service: CrossMailService,
  modules: ModuleRegistry,
  config: AppConfig
): Router {
  const router = express.Router();

  // Optional dashboard password guard when DASHBOARD_PASSWORD is set
  router.use((req, res, next) => {
    if (req.path.startsWith("/webhooks/")) {
      next();
      return;
    }
    if (!config.dashboardPassword) {
      next();
      return;
    }
    const provided = req.headers["x-dashboard-password"];
    if (provided !== config.dashboardPassword) {
      res.status(401).json({ error: "Dashboard password required" });
      return;
    }
    next();
  });

  router.get("/status", (_req, res) => {
    const oauthRestricted = Boolean(config.oauthClientId && config.oauthClientSecret);
    const allModules = modules.listModules();
    res.json({
      mode: "super_mcp",
      mailProvider: config.mailProvider,
      trutoConfigured: Boolean(config.trutoApiToken),
      imapSupported: true,
      oauthRestricted,
      oauthClientId: oauthRestricted ? config.oauthClientId : null,
      mcpEndpoint: getMcpEndpoint(config),
      oauthMetadataUrl: `${config.baseUrl}/.well-known/oauth-protected-resource`,
      accountsCount: db.listAccounts().length,
      modulesCount: allModules.length,
      enabledModulesCount: allModules.filter((m) => m.enabled).length,
    });
  });

  // --- Super MCP Modules Management ---
  router.get("/modules", (_req, res) => {
    res.json({ modules: modules.listModules() });
  });

  router.patch("/modules/:id", (req, res) => {
    const parsed = toggleModuleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid payload", details: parsed.error.flatten() });
      return;
    }
    const updated = modules.setEnabled(req.params.id, parsed.data.enabled);
    if (!updated) {
      res.status(404).json({ error: `Module '${req.params.id}' not found` });
      return;
    }
    res.json({ module: updated });
  });

  modules.mountModuleRoutes(router, () => express.Router());

  // --- IMAP Presets & Connection Test ---
  router.get("/imap/presets", (_req, res) => {
    res.json({ presets: IMAP_PRESETS });
  });

  router.post("/imap/test", async (req, res) => {
    const parsed = testImapSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Parâmetros IMAP inválidos", details: parsed.error.flatten() });
      return;
    }

    const saved = parsed.data.accountId ? db.getImapCredentials(parsed.data.accountId) : null;
    const host = parsed.data.host ?? saved?.host ?? "";
    const port = parsed.data.port ?? saved?.port ?? 993;
    const secure = parsed.data.secure ?? saved?.secure ?? true;
    const username = parsed.data.username ?? saved?.username ?? "";
    const password =
      parsed.data.password && parsed.data.password.length > 0 ? parsed.data.password : saved?.password ?? "";
    const mailboxes =
      parsed.data.mailboxes !== undefined || parsed.data.mailbox !== undefined
        ? normalizeImapMailboxes(parsed.data.mailbox, parsed.data.mailboxes)
        : normalizeImapMailboxes(saved?.mailbox, saved?.mailboxes);
    const mailbox = mailboxes[0];

    if (!host || !username || !password) {
      res.status(400).json({
        error: "Informe host, usuário/e-mail e senha de aplicativo para testar a conexão IMAP.",
      });
      return;
    }

    try {
      const result = await providers.imapAdapter.testConnection({
        host,
        port,
        secure,
        username,
        password,
        mailbox,
        mailboxes,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Falha ao conectar ao servidor IMAP",
      });
    }
  });

  // --- Accounts CRUD ---
  router.get("/accounts", (_req, res) => {
    res.json({ accounts: db.listAccounts() });
  });

  router.post("/accounts", (req, res) => {
    const parsed = createAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid payload", details: parsed.error.flatten() });
      return;
    }

    const defaultProvider =
      config.mailProvider === "truto"
        ? "truto_gmail"
        : config.mailProvider === "imap"
          ? "imap"
          : "mock_gmail";
    const provider = parsed.data.provider ?? (parsed.data.imap ? "imap" : defaultProvider);

    if (provider === "imap" && !parsed.data.imap) {
      res.status(400).json({
        error: "Configuração IMAP (host, porta e senha de aplicativo) é obrigatória para provider 'imap'.",
      });
      return;
    }

    if (provider !== "imap" && !parsed.data.externalAccountId) {
      res.status(400).json({ error: "externalAccountId is required for non-IMAP accounts" });
      return;
    }

    const imapCreds = parsed.data.imap
      ? (() => {
          const mailboxes = normalizeImapMailboxes(parsed.data.imap.mailbox, parsed.data.imap.mailboxes);
          return {
            host: parsed.data.imap.host,
            port: parsed.data.imap.port,
            secure: parsed.data.imap.secure,
            username: parsed.data.imap.username || parsed.data.email,
            password: parsed.data.imap.password,
            mailbox: mailboxes[0],
            mailboxes,
          };
        })()
      : undefined;

    const externalAccountId =
      parsed.data.externalAccountId ||
      (imapCreds ? `imap:${imapCreds.username}@${imapCreds.host}` : "");

    try {
      const account = db.createAccount({
        provider,
        externalAccountId,
        email: parsed.data.email,
        alias: parsed.data.alias,
        description: parsed.data.description,
        excludedLabels: parsed.data.excludedLabels,
        excludedSenders: parsed.data.excludedSenders,
        imap: imapCreds,
      });
      res.status(201).json({ account });
    } catch (err) {
      res.status(409).json({
        error: err instanceof Error ? err.message : "Could not create account (alias may already exist)",
      });
    }
  });

  router.patch("/accounts/:id", (req, res) => {
    const parsed = updateAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid payload", details: parsed.error.flatten() });
      return;
    }
    const updated = db.updateAccount(req.params.id, parsed.data);
    if (!updated) {
      res.status(404).json({ error: "Account not found" });
      return;
    }
    res.json({ account: updated });
  });

  router.delete("/accounts/:id", (req, res) => {
    const deleted = db.deleteAccount(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: "Account not found" });
      return;
    }
    res.json({ deleted: true });
  });

  // --- Truto OAuth Bridge ---
  router.post("/truto/link-token", async (req, res) => {
    if (!config.trutoApiToken) {
      res.status(400).json({
        error: "TRUTO_API_TOKEN não configurado. Defina MAIL_PROVIDER=truto e TRUTO_API_TOKEN no .env.",
      });
      return;
    }
    try {
      const body = req.body as { tenantId?: string; integratedAccountId?: string };
      const result = await providers.trutoAdapter.createLinkToken({
        tenantId: body.tenantId || "default-user",
        redirectUri: `${config.baseUrl}/?connected=1`,
        integratedAccountId: body.integratedAccountId,
      });
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : "Truto link-token error" });
    }
  });

  // Truto Webhook receiver (active / authentication_error / stale)
  router.post("/webhooks/truto", (req, res) => {
    if (config.trutoWebhookSecret) {
      const signature = req.headers["x-truto-webhook-secret"];
      if (signature !== config.trutoWebhookSecret) {
        res.status(401).json({ error: "Invalid webhook secret" });
        return;
      }
    }

    const event = req.body as {
      event?: string;
      data?: {
        id?: string;
        context?: { email?: string; alias?: string };
      };
    };

    const externalId = event.data?.id;
    if (!externalId) {
      res.status(400).json({ error: "Missing integrated account id" });
      return;
    }

    if (event.event === "integrated_account:active" || event.event === "integrated_account:reactivated") {
      const existing = db.getAccountByExternalId(externalId);
      if (existing) {
        db.updateAccountStatusByExternalId(externalId, "active");
      } else {
        const email = event.data?.context?.email || `gmail-${externalId.slice(0, 6)}@gmail.com`;
        const alias = event.data?.context?.alias || email.split("@")[0].slice(0, 20);
        db.createAccount({
          provider: "truto_gmail",
          externalAccountId: externalId,
          email,
          alias: `${alias}-${externalId.slice(0, 4)}`,
          description: "Conectado via Truto Gmail Read-Only",
        });
      }
    } else if (event.event === "integrated_account:authentication_error") {
      db.updateAccountStatusByExternalId(externalId, "needs_reauth");
    } else if (event.event === "integrated_account:stale") {
      db.updateAccountStatusByExternalId(externalId, "stale");
    }

    res.json({ received: true });
  });

  // --- API Tokens & Kill Switch ---
  router.get("/tokens", (_req, res) => {
    res.json({ tokens: db.listApiTokens() });
  });

  router.post("/tokens", (req, res) => {
    const label = String((req.body as { label?: string })?.label || "MCP Token");
    const created = db.createApiToken(label);
    res.status(201).json({
      id: created.record.id,
      label: created.record.label,
      tokenPrefix: created.record.tokenPrefix,
      token: created.rawToken,
      createdAt: created.record.createdAt,
    });
  });

  router.delete("/tokens/:id", (req, res) => {
    const ok = db.deleteApiToken(req.params.id);
    if (!ok) {
      res.status(404).json({ error: "Token not found" });
      return;
    }
    res.json({ deleted: true });
  });

  router.post("/sessions/revoke-all", (_req, res) => {
    const summary = db.revokeAllSessions();
    res.json({ ok: true, ...summary });
  });

  // --- Playground & Audit Log ---
  router.post("/playground/search", async (req, res) => {
    try {
      const body = req.body as { query?: string; accounts?: string[]; unreadOnly?: boolean };
      const data = await service.searchEmails({
        query: body.query,
        accounts: body.accounts,
        unreadOnly: body.unreadOnly,
        maxResults: 15,
      });
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Search failed" });
    }
  });

  router.get("/playground/thread/:alias/:threadId", async (req, res) => {
    try {
      const thread = await service.getThread(req.params.alias, req.params.threadId, 10);
      res.json(thread);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : "Thread not found" });
    }
  });

  router.get("/audit-logs", (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 200);
    res.json({ logs: db.listAuditLogs(limit) });
  });

  return router;
}
