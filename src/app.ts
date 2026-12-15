import cors from "cors";
import express, { type Express } from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createMcpAuthMiddleware, createOAuthRouter } from "./auth/oauth.js";
import type { AppConfig } from "./config.js";
import { CrossMailService } from "./core/fanout.js";
import { AppDatabase } from "./db/database.js";
import { createMcpHttpHandler } from "./mcp/server.js";
import { createModuleRegistry } from "./modules/index.js";
import type { ModuleRegistry } from "./modules/registry.js";
import { MailProviderRegistry } from "./providers/index.js";
import { createApiRouter } from "./routes/api.js";
import { createInternalRouter } from "./routes/internal.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface AppContext {
  app: Express;
  db: AppDatabase;
  service: CrossMailService;
  modules: ModuleRegistry;
}

export function createApp(config: AppConfig): AppContext {
  const db = new AppDatabase(config.databasePath, config.encryptionKey);
  if (config.mailProvider === "mock") {
    db.seedDemoAccountsIfEmpty();
  }

  const providers = new MailProviderRegistry(config, db);
  const service = new CrossMailService(db, providers, config);
  const modules = createModuleRegistry({ db, config, crossMailService: service });

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "2mb" }));

  // Healthcheck
  app.get("/health", (_req, res) => {
    const allModules = modules.listModules();
    res.json({
      status: "ok",
      mode: "super_mcp",
      provider: config.mailProvider,
      modules: allModules.map((m) => ({ id: m.id, enabled: m.enabled })),
    });
  });

  // OAuth 2.1 Discovery, DCR, Authorize & Token endpoints
  app.use(createOAuthRouter(db, config));

  // Protected Remote MCP Endpoints (Streamable HTTP)
  // - /mcp           -> Unified Super MCP (all enabled modules)
  // - /mcp/:moduleId -> Scoped MCP (e.g. /mcp/crossmail)
  // - /              -> Optional sub-path compatibility (Tailscale --set-path)
  const mcpAuth = createMcpAuthMiddleware(db, config);
  const mcpHandler = createMcpHttpHandler(modules);
  app.post("/mcp", mcpAuth, mcpHandler);
  app.get("/mcp", mcpAuth, mcpHandler);
  app.delete("/mcp", mcpAuth, mcpHandler);
  app.post("/mcp/:moduleId", mcpAuth, mcpHandler);
  app.get("/mcp/:moduleId", mcpAuth, mcpHandler);
  app.delete("/mcp/:moduleId", mcpAuth, mcpHandler);
  app.post("/", mcpAuth, mcpHandler);
  app.delete("/", mcpAuth, mcpHandler);
  app.get("/", (req, res, next) => {
    const accept = req.headers.accept || "";
    if (accept.includes("text/event-stream") && !accept.includes("text/html")) {
      mcpAuth(req, res, () => {
        void mcpHandler(req, res);
      });
      return;
    }
    next();
  });

  // Dino Service Contract v1 (internal REST API for dino-mcp gateway)
  app.use("/internal", createInternalRouter(service, config));

  // Dashboard REST API
  app.use("/api", createApiRouter(db, providers, service, modules, config));

  // Static Web Dashboard
  const publicDir = path.resolve(__dirname, "../public");
  app.use(express.static(publicDir));

  return { app, db, service, modules };
}
