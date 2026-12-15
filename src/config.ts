import dotenv from "dotenv";
import path from "node:path";

dotenv.config();

export interface AppConfig {
  port: number;
  baseUrl: string;
  databasePath: string;
  mailProvider: "mock" | "truto" | "imap";
  encryptionKey: string;
  oauthClientId: string;
  oauthClientSecret: string;
  internalApiToken: string;
  trutoApiToken: string;
  trutoApiBaseUrl: string;
  trutoGmailIntegrationName: string;
  trutoWebhookSecret: string;
  dashboardPassword: string;
  accountTimeoutMs: number;
}

export function loadConfig(): AppConfig {
  const port = Number(process.env.PORT || 3000);
  const baseUrl = (process.env.BASE_URL || `http://localhost:${port}`).replace(/\/+$/, "");
  const rawProvider = (process.env.MAIL_PROVIDER || "mock").toLowerCase();
  const mailProvider: AppConfig["mailProvider"] =
    rawProvider === "truto" ? "truto" : rawProvider === "imap" ? "imap" : "mock";

  return {
    port,
    baseUrl,
    databasePath: path.resolve(process.env.DATABASE_PATH || "./data/crossmail.db"),
    mailProvider,
    encryptionKey: process.env.ENCRYPTION_KEY || "",
    oauthClientId: (process.env.OAUTH_CLIENT_ID || "").trim(),
    oauthClientSecret: (process.env.OAUTH_CLIENT_SECRET || "").trim(),
    internalApiToken: (process.env.INTERNAL_API_TOKEN || "").trim(),
    trutoApiToken: process.env.TRUTO_API_TOKEN || "",
    trutoApiBaseUrl: (process.env.TRUTO_API_BASE_URL || "https://api.truto.one").replace(/\/+$/, ""),
    trutoGmailIntegrationName: process.env.TRUTO_GMAIL_INTEGRATION_NAME || "gmail",
    trutoWebhookSecret: process.env.TRUTO_WEBHOOK_SECRET || "",
    dashboardPassword: process.env.DASHBOARD_PASSWORD || "",
    accountTimeoutMs: Number(process.env.ACCOUNT_TIMEOUT_MS || 45000),
  };
}

/**
 * Returns the public MCP endpoint URL.
 * - Root BASE_URL (e.g. https://host) -> https://host/mcp
 * - Sub-path BASE_URL (e.g. https://host/mcp/crossmail) -> https://host/mcp/crossmail
 */
export function getMcpEndpoint(config: AppConfig): string {
  try {
    const pathname = new URL(config.baseUrl).pathname.replace(/\/+$/, "");
    if (pathname && pathname !== "/") {
      return config.baseUrl;
    }
  } catch {
    // Fallback to /mcp suffix
  }
  return `${config.baseUrl}/mcp`;
}
