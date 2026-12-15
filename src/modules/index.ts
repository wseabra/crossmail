import type { AppConfig } from "../config.js";
import type { CrossMailService } from "../core/fanout.js";
import type { AppDatabase } from "../db/database.js";
import { CrossMailModule } from "./crossmail/index.js";
import { ModuleRegistry } from "./registry.js";

/**
 * Instantiates and registers all Super MCP modules.
 * To add a new module to the Super MCP, create `src/modules/<slug>/index.ts`
 * implementing `McpModule` and register it here.
 */
export function createModuleRegistry(deps: {
  db: AppDatabase;
  config: AppConfig;
  crossMailService: CrossMailService;
}): ModuleRegistry {
  const registry = new ModuleRegistry(deps.db, deps.config);

  registry.register(new CrossMailModule(deps.crossMailService));

  return registry;
}
