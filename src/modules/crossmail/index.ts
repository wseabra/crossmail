import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { CrossMailService } from "../../core/fanout.js";
import type { McpModule, McpModuleMeta } from "../types.js";

/**
 * CrossMail Module — 100% Read-Only Multi-IMAP & Gmail cross-account email search.
 */
export class CrossMailModule implements McpModule {
  public readonly meta: McpModuleMeta = {
    id: "crossmail",
    name: "CrossMail (Multi-IMAP & Gmail)",
    description:
      "Busca cruzada 100% read-only em múltiplas contas IMAP/Gmail/Workspace com Privacy Guard e limpeza de threads.",
    version: "0.2.0",
    readOnly: true,
    tools: ["list_accounts", "search_emails", "get_thread", "list_labels"],
    defaultEnabled: true,
  };

  constructor(private service: CrossMailService) {}

  registerTools(server: McpServer): void {
    server.tool(
      "list_accounts",
      "Lista todas as contas IMAP/Gmail/Workspace conectadas, seus aliases amigáveis, descrições de contexto e status. Chame primeiro para saber quais contas existem antes de filtrar buscas.",
      {},
      async () => {
        const accounts = this.service.listAccounts();
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ mode: "read_only", accounts }, null, 2),
            },
          ],
        };
      }
    );

    server.tool(
      "search_emails",
      "Busca e-mails em paralelo em todas as contas conectadas (ou em aliases específicos) para referência cruzada. Respeita automaticamente o Privacy Guard.",
      {
        query: z.string().optional().describe("Termos de busca livre ou operadores (ex: fatura, boleto, contrato)"),
        from: z.string().optional().describe("Filtrar por remetente (nome, e-mail ou domínio)"),
        to: z.string().optional().describe("Filtrar por destinatário"),
        subject: z.string().optional().describe("Filtrar por palavras no assunto"),
        after: z.string().optional().describe("Data inicial no formato YYYY-MM-DD"),
        before: z.string().optional().describe("Data final no formato YYYY-MM-DD"),
        unread_only: z.boolean().optional().describe("Se true, retorna apenas e-mails não lidos"),
        accounts: z
          .array(z.string())
          .optional()
          .describe("Lista de aliases de conta para restringir a busca. Deixe vazio para buscar em todas."),
        max_results: z
          .number()
          .int()
          .min(1)
          .max(25)
          .optional()
          .describe("Máximo de resultados consolidados (padrão: 10, máx: 25)"),
      },
      async (args) => {
        const data = await this.service.searchEmails({
          query: args.query,
          from: args.from,
          to: args.to,
          subject: args.subject,
          after: args.after,
          before: args.before,
          unreadOnly: args.unread_only,
          accounts: args.accounts,
          maxResults: args.max_results,
        });

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(data, null, 2),
            },
          ],
        };
      }
    );

    server.tool(
      "get_thread",
      "Lê uma thread completa de e-mails de uma conta específica com conteúdo limpo (sem lixo de HTML, citações repetidas ou assinaturas) e metadados de anexos.",
      {
        account_alias: z.string().describe("Alias da conta retornado por list_accounts ou search_emails"),
        thread_id: z.string().describe("ID da thread retornado por search_emails"),
        max_messages: z
          .number()
          .int()
          .min(1)
          .max(25)
          .optional()
          .describe("Número máximo de mensagens recentes na thread (padrão: 10)"),
      },
      async (args) => {
        const thread = await this.service.getThread(args.account_alias, args.thread_id, args.max_messages ?? 10);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(thread, null, 2),
            },
          ],
        };
      }
    );

    server.tool(
      "list_labels",
      "Lista as labels/pastas disponíveis em uma conta de e-mail (ocultando labels bloqueadas pelo Privacy Guard).",
      {
        account_alias: z.string().describe("Alias da conta"),
      },
      async (args) => {
        const labels = await this.service.listLabels(args.account_alias);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ account_alias: args.account_alias, labels }, null, 2),
            },
          ],
        };
      }
    );
  }
}
