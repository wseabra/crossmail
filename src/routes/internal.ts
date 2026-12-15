import crypto from "node:crypto";
import express, { type Router } from "express";
import type { AppConfig } from "../config.js";
import type { CrossMailService } from "../core/fanout.js";

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export const CROSSMAIL_INTERNAL_MANIFEST = {
  id: "crossmail",
  name: "CrossMail (Multi-IMAP & Gmail)",
  description:
    "Busca cruzada 100% read-only em múltiplas contas IMAP/Gmail/Workspace com Privacy Guard e limpeza de threads.",
  version: "0.2.0",
  readOnly: true,
  hasDashboard: true,
  tools: [
    {
      name: "list_accounts",
      description:
        "Lista todas as contas IMAP/Gmail/Workspace conectadas, seus aliases amigáveis, descrições de contexto e status. Chame primeiro para saber quais contas existem antes de filtrar buscas.",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
    {
      name: "search_emails",
      description:
        "Busca e-mails em paralelo em todas as contas conectadas (ou em aliases específicos) para referência cruzada. Respeita automaticamente o Privacy Guard.",
      inputSchema: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Termos de busca livre ou operadores (ex: fatura, boleto, contrato)",
          },
          from: { type: "string", description: "Filtrar por remetente (nome, e-mail ou domínio)" },
          to: { type: "string", description: "Filtrar por destinatário" },
          subject: { type: "string", description: "Filtrar por palavras no assunto" },
          after: { type: "string", description: "Data inicial no formato YYYY-MM-DD" },
          before: { type: "string", description: "Data final no formato YYYY-MM-DD" },
          unread_only: { type: "boolean", description: "Se true, retorna apenas e-mails não lidos" },
          accounts: {
            type: "array",
            items: { type: "string" },
            description: "Lista de aliases de conta para restringir a busca. Deixe vazio para buscar em todas.",
          },
          max_results: {
            type: "integer",
            minimum: 1,
            maximum: 25,
            description: "Máximo de resultados consolidados (padrão: 10, máx: 25)",
          },
        },
        additionalProperties: false,
      },
    },
    {
      name: "get_thread",
      description:
        "Lê uma thread completa de e-mails de uma conta específica com conteúdo limpo (sem lixo de HTML, citações repetidas ou assinaturas) e metadados de anexos.",
      inputSchema: {
        type: "object",
        properties: {
          account_alias: {
            type: "string",
            description: "Alias da conta retornado por list_accounts ou search_emails",
          },
          thread_id: {
            type: "string",
            description: "ID da thread retornado por search_emails",
          },
          max_messages: {
            type: "integer",
            minimum: 1,
            maximum: 25,
            description: "Número máximo de mensagens recentes na thread (padrão: 10)",
          },
        },
        required: ["account_alias", "thread_id"],
        additionalProperties: false,
      },
    },
    {
      name: "list_labels",
      description:
        "Lista as labels/pastas disponíveis em uma conta de e-mail (ocultando labels bloqueadas pelo Privacy Guard).",
      inputSchema: {
        type: "object",
        properties: {
          account_alias: { type: "string", description: "Alias da conta" },
        },
        required: ["account_alias"],
        additionalProperties: false,
      },
    },
  ],
} as const;

/**
 * Dino Service Contract v1 internal REST router.
 * Allows `dino-mcp` gateway to discover and invoke CrossMail tools over the internal Docker network.
 */
export function createInternalRouter(service: CrossMailService, config: AppConfig): Router {
  const router = express.Router();

  router.use((req, res, next) => {
    if (!config.internalApiToken) {
      next();
      return;
    }
    const provided = String(req.headers["x-internal-token"] || "");
    if (!timingSafeEqualStr(provided, config.internalApiToken)) {
      res.status(401).json({ error: "Invalid or missing X-Internal-Token" });
      return;
    }
    next();
  });

  router.get("/manifest", (_req, res) => {
    res.json(CROSSMAIL_INTERNAL_MANIFEST);
  });

  router.post("/tools/:toolName", async (req, res) => {
    const toolName = req.params.toolName;
    const args = ((req.body as { args?: Record<string, unknown> })?.args ?? {}) as Record<string, unknown>;

    try {
      if (toolName === "list_accounts") {
        const accounts = service.listAccounts();
        res.json({
          content: [{ type: "text", text: JSON.stringify({ mode: "read_only", accounts }, null, 2) }],
          isError: false,
        });
        return;
      }

      if (toolName === "search_emails") {
        const data = await service.searchEmails({
          query: typeof args.query === "string" ? args.query : undefined,
          from: typeof args.from === "string" ? args.from : undefined,
          to: typeof args.to === "string" ? args.to : undefined,
          subject: typeof args.subject === "string" ? args.subject : undefined,
          after: typeof args.after === "string" ? args.after : undefined,
          before: typeof args.before === "string" ? args.before : undefined,
          unreadOnly: typeof args.unread_only === "boolean" ? args.unread_only : undefined,
          accounts: Array.isArray(args.accounts) ? args.accounts.map(String) : undefined,
          maxResults: typeof args.max_results === "number" ? args.max_results : undefined,
        });
        res.json({
          content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
          isError: false,
        });
        return;
      }

      if (toolName === "get_thread") {
        const accountAlias = String(args.account_alias || "");
        const threadId = String(args.thread_id || "");
        if (!accountAlias || !threadId) {
          res.status(400).json({
            content: [{ type: "text", text: "account_alias e thread_id são obrigatórios." }],
            isError: true,
          });
          return;
        }
        const maxMessages = typeof args.max_messages === "number" ? args.max_messages : 10;
        const thread = await service.getThread(accountAlias, threadId, maxMessages);
        res.json({
          content: [{ type: "text", text: JSON.stringify(thread, null, 2) }],
          isError: false,
        });
        return;
      }

      if (toolName === "list_labels") {
        const accountAlias = String(args.account_alias || "");
        if (!accountAlias) {
          res.status(400).json({
            content: [{ type: "text", text: "account_alias é obrigatório." }],
            isError: true,
          });
          return;
        }
        const labels = await service.listLabels(accountAlias);
        res.json({
          content: [{ type: "text", text: JSON.stringify({ account_alias: accountAlias, labels }, null, 2) }],
          isError: false,
        });
        return;
      }

      res.status(404).json({
        content: [{ type: "text", text: `Tool '${toolName}' não encontrada no serviço crossmail.` }],
        isError: true,
      });
    } catch (err) {
      res.status(200).json({
        content: [{ type: "text", text: err instanceof Error ? err.message : "Erro ao executar tool" }],
        isError: true,
      });
    }
  });

  return router;
}
