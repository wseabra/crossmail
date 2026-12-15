import type { AppConfig } from "../config.js";
import type { AppDatabase } from "../db/database.js";
import type { ConnectedAccount, MailProviderAdapter } from "../types.js";
import { ImapAdapter } from "./imap.js";
import { MockGmailAdapter } from "./mock-gmail.js";
import { TrutoGmailAdapter } from "./truto-gmail.js";

export class MailProviderRegistry {
  public readonly mockAdapter: MockGmailAdapter;
  public readonly trutoAdapter: TrutoGmailAdapter;
  public readonly imapAdapter: ImapAdapter;

  constructor(config: AppConfig, db: AppDatabase) {
    this.mockAdapter = new MockGmailAdapter();
    this.trutoAdapter = new TrutoGmailAdapter(config);
    this.imapAdapter = new ImapAdapter(db, config.accountTimeoutMs);
  }

  getAdapter(account: ConnectedAccount): MailProviderAdapter {
    if (account.provider === "truto_gmail") {
      return this.trutoAdapter;
    }
    if (account.provider === "imap") {
      return this.imapAdapter;
    }
    return this.mockAdapter;
  }
}
