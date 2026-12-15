export type AccountProvider = "truto_gmail" | "mock_gmail" | "imap";
export type AccountStatus = "active" | "needs_reauth" | "stale";

export interface ImapConfigSummary {
  host: string;
  port: number;
  secure: boolean;
  username: string;
  mailbox: string;
  mailboxes: string[];
  hasPassword: boolean;
}

export interface ImapCredentials {
  host: string;
  port: number;
  secure: boolean;
  username: string;
  password: string;
  mailbox: string;
  mailboxes?: string[];
}

export interface ConnectedAccount {
  id: string;
  provider: AccountProvider;
  externalAccountId: string;
  email: string;
  alias: string;
  description: string;
  excludedLabels: string[];
  excludedSenders: string[];
  status: AccountStatus;
  createdAt: string;
  imap?: ImapConfigSummary;
}

export interface SearchEmailsParams {
  query?: string;
  from?: string;
  to?: string;
  subject?: string;
  after?: string;
  before?: string;
  unreadOnly?: boolean;
  accounts?: string[];
  maxResults?: number;
}

export interface EmailSummary {
  accountAlias: string;
  accountEmail: string;
  threadId: string;
  messageId: string;
  from: string;
  to: string;
  subject: string;
  date: string;
  snippet: string;
  labels: string[];
  unread: boolean;
}

export interface EmailAttachment {
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

export interface RawEmailMessage {
  messageId: string;
  from: string;
  to: string;
  cc?: string;
  date: string;
  subject: string;
  labels: string[];
  textBody?: string;
  htmlBody?: string;
  attachments: EmailAttachment[];
}

export interface CleanEmailMessage {
  messageId: string;
  from: string;
  to: string;
  cc?: string;
  date: string;
  subject: string;
  labels: string[];
  content: string;
  truncated: boolean;
  attachments: EmailAttachment[];
}

export interface EmailThread {
  accountAlias: string;
  accountEmail: string;
  threadId: string;
  subject: string;
  messages: CleanEmailMessage[];
  hiddenMessageCount: number;
}

export interface EmailLabel {
  id: string;
  name: string;
  unreadCount?: number;
}

export interface AccountWarning {
  accountAlias: string;
  reason: string;
}

export interface SearchEmailsResult {
  results: EmailSummary[];
  warnings: AccountWarning[];
  searchedAccounts: string[];
}

export interface AuditLogEntry {
  id: string;
  toolName: string;
  accounts: string[];
  querySummary: string;
  resultCount: number;
  status: "ok" | "error";
  latencyMs: number;
  createdAt: string;
}

export interface MailProviderAdapter {
  searchEmails(account: ConnectedAccount, params: SearchEmailsParams): Promise<EmailSummary[]>;
  getThread(account: ConnectedAccount, threadId: string, maxMessages: number): Promise<RawEmailMessage[]>;
  listLabels(account: ConnectedAccount): Promise<EmailLabel[]>;
}
