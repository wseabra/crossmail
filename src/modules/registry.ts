import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Router } from "express";
import type { AppConfig } from "../config.js";
import type { AppDatabase } from "../db/database.js";
import type { McpModule, McpModuleStatus } from "./types.js";

/**
 * Central registry for all Super MCP modules.
 * Manages per-module enable/disable state in SQLite and mounts module tools on MCP servers.
 */
export class ModuleRegistry {
  private modules = new Map<string, McpModule>();

  constructor(
    private db: AppDatabase,
    private config: AppConfig
  ) {}

  register(module: McpModule): this {
    const id = module.meta.id.trim().toLowerCase();
    if (this.modules.has(id)) {
      throw new Error(`MCP module '${id}' is already registered`);
    }
    this.modules.set(id, module);
    return this;
  }

  getModule(id: string): McpModule | undefined {
    return this.modules.get(id.trim().toLowerCase());
  }

  isEnabled(id: string): boolean {
    const mod = this.getModule(id);
    if (!mod) return false;
    return this.db.getModuleEnabled(mod.meta.id, mod.meta.defaultEnabled);
  }

  setEnabled(id: string, enabled: boolean): McpModuleStatus | null {
    const mod = this.getModule(id);
    if (!mod) return null;
    this.db.setModuleEnabled(mod.meta.id, enabled);
    return this.toStatus(mod);
  }

  listModules(): McpModuleStatus[] {
    return Array.from(this.modules.values()).map((mod) => this.toStatus(mod));
  }

  private toStatus(mod: McpModule): McpModuleStatus {
    return {
      ...mod.meta,
      enabled: this.db.getModuleEnabled(mod.meta.id, mod.meta.defaultEnabled),
      endpoint: `${this.config.baseUrl}/mcp/${mod.meta.id}`,
    };
  }

  /**
   * Registers tools on an McpServer instance.
   * - If `onlyModuleId` is omitted: registers all currently enabled modules (Super MCP mode).
   * - If `onlyModuleId` is provided: registers only that module (returns false if missing or disabled).
   */
  registerToolsOnServer(server: McpServer, onlyModuleId?: string): { ok: boolean; reason?: "not_found" | "disabled" } {
    if (onlyModuleId) {
      const mod = this.getModule(onlyModuleId);
      if (!mod) return { ok: false, reason: "not_found" };
      if (!this.isEnabled(mod.meta.id)) return { ok: false, reason: "disabled" };
      mod.registerTools(server);
      return { ok: true };
    }

    for (const mod of this.modules.values()) {
      if (this.isEnabled(mod.meta.id)) {
        mod.registerTools(server);
      }
    }
    return { ok: true };
  }

  /**
   * Mounts optional per-module REST API routes under `/api/modules/<moduleId>/...`.
   */
  mountModuleRoutes(apiRouter: Router, expressFactory: () => Router): void {
    for (const mod of this.modules.values()) {
      if (mod.registerRoutes) {
        const subRouter = expressFactory();
        mod.registerRoutes(subRouter);
        apiRouter.use(`/modules/${mod.meta.id}`, subRouter);
      }
    }
  }
}
