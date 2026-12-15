import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Request, Response } from "express";
import type { ModuleRegistry } from "../modules/registry.js";

/**
 * Creates a stateless Super MCP Server instance populated from ModuleRegistry.
 * - Without `onlyModuleId`: exposes all enabled modules together (`/mcp`).
 * - With `onlyModuleId`: exposes only that specific module (`/mcp/:moduleId`).
 */
export function createSuperMcpServer(
  registry: ModuleRegistry,
  onlyModuleId?: string
): { server: McpServer; ok: true } | { ok: false; reason: "not_found" | "disabled" } {
  const server = new McpServer({
    name: onlyModuleId ? `super-mcp-${onlyModuleId}` : "super-mcp",
    version: "0.2.0",
  });

  const regResult = registry.registerToolsOnServer(server, onlyModuleId);
  if (!regResult.ok) {
    return { ok: false, reason: regResult.reason ?? "not_found" };
  }

  return { server, ok: true };
}

/**
 * Express handler for Streamable HTTP MCP requests (stateless mode).
 * Supports both unified Super MCP (`/mcp`) and per-module endpoints (`/mcp/:moduleId`).
 */
export function createMcpHttpHandler(registry: ModuleRegistry, fixedModuleId?: string) {
  return async (req: Request, res: Response): Promise<void> => {
    const paramModuleId = typeof req.params?.moduleId === "string" ? req.params.moduleId : undefined;
    const targetModuleId = fixedModuleId ?? paramModuleId;

    const built = createSuperMcpServer(registry, targetModuleId);
    if (!built.ok) {
      const status = built.reason === "disabled" ? 403 : 404;
      res.status(status).json({
        jsonrpc: "2.0",
        error: {
          code: -32001,
          message:
            built.reason === "disabled"
              ? `MCP module '${targetModuleId}' is currently disabled in the dashboard.`
              : `MCP module '${targetModuleId}' not found.`,
        },
        id: null,
      });
      return;
    }

    const { server } = built;
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on("close", () => {
      void transport.close();
      void server.close();
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: {
            code: -32603,
            message: error instanceof Error ? error.message : "Internal MCP server error",
          },
          id: null,
        });
      }
    }
  };
}
