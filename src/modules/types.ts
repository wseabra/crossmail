import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Router } from "express";

export interface McpModuleMeta {
  /** URL-safe module identifier, e.g. "crossmail", "calendar", "finance" */
  id: string;
  /** Human-readable display name shown in the dashboard */
  name: string;
  /** Short description of what this module provides */
  description: string;
  /** Semantic version of the module */
  version: string;
  /** True when the module exposes strictly read-only tools */
  readOnly: boolean;
  /** Names of MCP tools registered by this module */
  tools: string[];
  /** Whether the module starts enabled when not yet configured in SQLite */
  defaultEnabled: boolean;
}

export interface McpModuleStatus extends McpModuleMeta {
  enabled: boolean;
  endpoint: string;
}

export interface McpModule {
  readonly meta: McpModuleMeta;
  registerTools(server: McpServer): void;
  registerRoutes?(router: Router): void;
}
