# CrossMail MCP (`crossmail-mcp`)

A **100% read-only multi-account email Remote MCP server** that lets AI assistants (**Claude**, **ChatGPT**, **Gemini**, **Claude Code**, **Cursor**) search and cross-reference multiple Gmail, Google Workspace, iCloud, Fastmail, Yahoo, Zoho, or generic IMAP accounts in a single prompt — without storing email bodies and without any send/delete/modify capability.

## Key Features

- **100% Read-Only by Design**: Exposes only 4 read-only tools (`list_accounts`, `search_emails`, `get_thread`, `list_labels`), eliminating accidental sends or destructive indirect prompt injection.
- **Direct Read-Only IMAP (`IMAP EXAMINE`)**: Connects to Gmail/Workspace, iCloud, Fastmail, Yahoo, Zoho, or any IMAP server using an App Password. Mailboxes are always opened in read-only `EXAMINE` mode (never altering read/unread flags), and credentials are encrypted at rest with **AES-256-GCM**. Supports Gmail `X-GM-EXT-1` native search and thread IDs.
- **Optional OAuth Bridge (Truto)**: Decoupled `MailProviderAdapter` interface also supports `gmail.readonly` OAuth onboarding via Truto.
- **Ready-to-Run Demo Mode (`MAIL_PROVIDER=mock`)**: Ships with 3 synthetic accounts (`@pessoal`, `@agencia`, `@cliente-acme`) for testing parallel fan-out search, HTML cleaning, and Privacy Guard immediately.
- **Privacy Guard**: Blocks configured labels (e.g., `Confidencial`, `Bancos`, `RH`) and sensitive senders/domains before any data reaches the LLM.
- **Content Optimizer**: Strips HTML tags, quoted reply chains, and signatures, applies length limits, and wraps email bodies in `<email_content>` delimiters.
- **Audit Log & Kill Switch**: Logs query metadata (never email bodies) and allows revoking all active MCP sessions in one click.
- **Dual Mode**: Runs standalone (Streamable HTTP + OAuth 2.1 PKCE / Bearer tokens) or as a **Dino Service Contract v1** microservice (`/internal/manifest`, `/internal/tools/:toolName`) behind [`dino-mcp`](https://github.com/wseabra/dino-super-mcp).

## Quickstart (Demo Mode, Node.js >= 22.5)

```bash
cp .env.example .env
npm ci
npm run build
npm start
```

Open **http://localhost:3000**:
1. Under **Accounts & Privacy Guard**, inspect the 3 demo accounts or add real accounts via **IMAP + App Password**.
2. Under **Cross-Search Playground**, search for `Acme` or `fatura` to test parallel fan-out and Privacy Guard filtering.
3. Under **Connect to AI (MCP)**, generate an API token or connect via OAuth 2.1 at `/mcp`.

## Connecting to AI Clients (Standalone)

- **Remote MCP (Claude / ChatGPT / Gemini Web)**: Point your connector to `https://mcp.example.com/mcp` and authorize via OAuth 2.1.
- **Claude Code / Cursor**: Generate an API token in the dashboard and configure:

```json
{
  "mcpServers": {
    "crossmail": {
      "url": "https://mcp.example.com/mcp",
      "headers": {
        "Authorization": "Bearer cm_live_..."
      }
    }
  }
}
```

## Docker Compose & Dino Gateway Integration

```bash
cp .env.example .env
# Set MAIL_PROVIDER=imap, ENCRYPTION_KEY, INTERNAL_API_TOKEN, and BASE_URL
docker compose up -d --build
```

When running behind `dino-mcp` on `dino-net`, register `http://crossmail-mcp:3000` with slug `crossmail` and `hasDashboard: true` to expose `/mcp/crossmail` and `/apps/crossmail/`.

## Verification

```bash
npm run typecheck
npm run build
npm test
```

## License

[MIT](LICENSE)
