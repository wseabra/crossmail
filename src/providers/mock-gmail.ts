import type {
  ConnectedAccount,
  EmailLabel,
  EmailSummary,
  MailProviderAdapter,
  RawEmailMessage,
  SearchEmailsParams,
} from "../types.js";

interface MockThreadData {
  threadId: string;
  subject: string;
  unread: boolean;
  messages: RawEmailMessage[];
}

const MOCK_MAILBOXES: Record<string, { labels: EmailLabel[]; threads: MockThreadData[] }> = {
  "mock-pessoal": {
    labels: [
      { id: "INBOX", name: "INBOX", unreadCount: 2 },
      { id: "Viagens", name: "Viagens", unreadCount: 0 },
      { id: "Financeiro", name: "Financeiro", unreadCount: 1 },
      { id: "Confidencial", name: "Confidencial", unreadCount: 1 },
      { id: "Bancos", name: "Bancos", unreadCount: 1 },
    ],
    threads: [
      {
        threadId: "thr-pessoal-101",
        subject: "Fatura Cartão Corporativo / Pessoal - Vencimento 10/12",
        unread: true,
        messages: [
          {
            messageId: "msg-p-101",
            from: "Faturas CloudPay <faturas@cloudpay.com.br>",
            to: "fundador@gmail.com",
            date: "2026-12-03T14:20:00Z",
            subject: "Fatura Cartão Corporativo / Pessoal - Vencimento 10/12",
            labels: ["INBOX", "Financeiro"],
            htmlBody:
              "<html><head><style>body{color:#333}</style></head><body><p>Olá,</p><p>Sua fatura de dezembro fechou em <strong>R$ 4.280,50</strong> com vencimento em 10/12/2026.</p><p>Inclui cobrança AWS (US$ 112,00) e passagem LATAM.</p>-- <br/>Equipe CloudPay</body></html>",
            attachments: [{ filename: "fatura-dez-2026.pdf", mimeType: "application/pdf", sizeBytes: 184320 }],
          },
        ],
      },
      {
        threadId: "thr-pessoal-102",
        subject: "Contrato revisado - Projeto Acme (cópia pessoal)",
        unread: false,
        messages: [
          {
            messageId: "msg-p-102",
            from: "Marina Advocacia <marina@silvaadv.com.br>",
            to: "fundador@gmail.com",
            date: "2026-12-01T18:05:00Z",
            subject: "Contrato revisado - Projeto Acme (cópia pessoal)",
            labels: ["INBOX"],
            textBody:
              "Oi! Segue a versão revisada da cláusula 4.2 do contrato com a Acme: prazo de pagamento ajustado para 15 dias após emissão da NF e multa de 2% em caso de atraso.\n\n-- \nMarina Silva\nOAB/SP 000000",
            attachments: [{ filename: "contrato-acme-v3.pdf", mimeType: "application/pdf", sizeBytes: 412000 }],
          },
        ],
      },
      {
        threadId: "thr-pessoal-103",
        subject: "Extrato consolidado e senha provisória",
        unread: true,
        messages: [
          {
            messageId: "msg-p-103",
            from: "Segurança Banco <alerta@banco-privado.com.br>",
            to: "fundador@gmail.com",
            date: "2026-12-04T09:00:00Z",
            subject: "Extrato consolidado e senha provisória",
            labels: ["INBOX", "Confidencial", "Bancos"],
            textBody: "Este e-mail deve ser bloqueado pelo Privacy Guard por conter labels Confidencial e Bancos.",
            attachments: [],
          },
        ],
      },
    ],
  },
  "mock-agencia": {
    labels: [
      { id: "INBOX", name: "INBOX", unreadCount: 2 },
      { id: "Financeiro", name: "Financeiro", unreadCount: 1 },
      { id: "Clientes", name: "Clientes", unreadCount: 1 },
      { id: "RH", name: "RH", unreadCount: 1 },
    ],
    threads: [
      {
        threadId: "thr-agencia-201",
        subject: "Boleto Contabilidade + DAS Dezembro",
        unread: true,
        messages: [
          {
            messageId: "msg-a-201",
            from: "Financeiro Contábil <guias@contabilpro.com.br>",
            to: "contato@minhaagencia.com.br",
            date: "2026-12-04T11:30:00Z",
            subject: "Boleto Contabilidade + DAS Dezembro",
            labels: ["INBOX", "Financeiro"],
            textBody:
              "Bom dia!\n\nSeguem as guias da agência:\n- Honorários contábeis: R$ 650,00 (vencimento 08/12)\n- Guia DAS Simples Nacional: R$ 1.940,00 (vencimento 20/12)\n\nQualquer dúvida estamos à disposição.",
            attachments: [
              { filename: "boleto-contabilidade.pdf", mimeType: "application/pdf", sizeBytes: 92400 },
              { filename: "das-dez-2026.pdf", mimeType: "application/pdf", sizeBytes: 118200 },
            ],
          },
        ],
      },
      {
        threadId: "thr-agencia-202",
        subject: "Re: Proposta Escopo Fase 2 - Acme",
        unread: true,
        messages: [
          {
            messageId: "msg-a-202-1",
            from: "contato@minhaagencia.com.br",
            to: "roberto@acme.io",
            date: "2026-12-02T10:00:00Z",
            subject: "Proposta Escopo Fase 2 - Acme",
            labels: ["SENT", "Clientes"],
            textBody: "Olá Roberto, segue proposta da Fase 2 no valor de R$ 28.000,00 com entrega em 6 semanas.",
            attachments: [],
          },
          {
            messageId: "msg-a-202-2",
            from: "Roberto Diretor <roberto@acme.io>",
            to: "contato@minhaagencia.com.br",
            date: "2026-12-04T15:45:00Z",
            subject: "Re: Proposta Escopo Fase 2 - Acme",
            labels: ["INBOX", "Clientes"],
            textBody:
              "Aprovado o valor de R$ 28.000,00! Só precisamos alinhar o prazo de pagamento para 30 dias em vez de 15 dias.\n\nOn Tue, Dec 2, 2026 at 10:00 AM contato@minhaagencia.com.br wrote:\n> Olá Roberto, segue proposta da Fase 2...",
            attachments: [],
          },
        ],
      },
    ],
  },
  "mock-cliente-acme": {
    labels: [
      { id: "INBOX", name: "INBOX", unreadCount: 1 },
      { id: "Sprints", name: "Sprints", unreadCount: 1 },
    ],
    threads: [
      {
        threadId: "thr-acme-301",
        subject: "Urgente: Aprovação de deploy Sprint 14 + Cronograma Fase 2",
        unread: true,
        messages: [
          {
            messageId: "msg-c-301",
            from: "Ana PM <ana.pm@acme.io>",
            to: "consultor@acme.io",
            date: "2026-12-04T16:15:00Z",
            subject: "Urgente: Aprovação de deploy Sprint 14 + Cronograma Fase 2",
            labels: ["INBOX", "Sprints"],
            textBody:
              "Oi! O Roberto comentou que aprovou a Fase 2 com a sua agência. Conseguimos começar o kick-off na segunda-feira às 10h? Também preciso do seu ok no deploy da Sprint 14 hoje até 18h.",
            attachments: [],
          },
        ],
      },
    ],
  },
};

function matchesParams(thread: MockThreadData, params: SearchEmailsParams): boolean {
  const latest = thread.messages[thread.messages.length - 1];
  const fullText = thread.messages
    .map((m) => `${m.subject} ${m.from} ${m.to} ${m.textBody || ""} ${m.htmlBody || ""}`)
    .join(" ")
    .toLowerCase();

  if (params.unreadOnly && !thread.unread) return false;
  if (params.from && !latest.from.toLowerCase().includes(params.from.toLowerCase())) return false;
  if (params.to && !latest.to.toLowerCase().includes(params.to.toLowerCase())) return false;
  if (params.subject && !thread.subject.toLowerCase().includes(params.subject.toLowerCase())) return false;

  if (params.after) {
    const afterTs = Date.parse(params.after);
    if (!Number.isNaN(afterTs) && Date.parse(latest.date) < afterTs) return false;
  }
  if (params.before) {
    const beforeTs = Date.parse(params.before);
    if (!Number.isNaN(beforeTs) && Date.parse(latest.date) > beforeTs) return false;
  }

  if (params.query?.trim()) {
    const terms = params.query.trim().toLowerCase().split(/\s+/);
    for (const term of terms) {
      if (!fullText.includes(term)) return false;
    }
  }

  return true;
}

export class MockGmailAdapter implements MailProviderAdapter {
  async searchEmails(account: ConnectedAccount, params: SearchEmailsParams): Promise<EmailSummary[]> {
    const mailbox = MOCK_MAILBOXES[account.externalAccountId];
    if (!mailbox) return [];

    const maxResults = Math.min(Math.max(params.maxResults ?? 10, 1), 25);

    return mailbox.threads
      .filter((t) => matchesParams(t, params))
      .slice(0, maxResults)
      .map((t) => {
        const latest = t.messages[t.messages.length - 1];
        const rawSnippet = (latest.textBody || latest.htmlBody || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        return {
          accountAlias: account.alias,
          accountEmail: account.email,
          threadId: t.threadId,
          messageId: latest.messageId,
          from: latest.from,
          to: latest.to,
          subject: t.subject,
          date: latest.date,
          snippet: rawSnippet.slice(0, 160),
          labels: latest.labels,
          unread: t.unread,
        };
      });
  }

  async getThread(account: ConnectedAccount, threadId: string, maxMessages: number): Promise<RawEmailMessage[]> {
    const mailbox = MOCK_MAILBOXES[account.externalAccountId];
    if (!mailbox) return [];
    const thread = mailbox.threads.find((t) => t.threadId === threadId);
    if (!thread) return [];
    return thread.messages.slice(-maxMessages);
  }

  async listLabels(account: ConnectedAccount): Promise<EmailLabel[]> {
    const mailbox = MOCK_MAILBOXES[account.externalAccountId];
    return mailbox ? mailbox.labels : [];
  }
}
