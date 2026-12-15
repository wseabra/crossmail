const MAX_MESSAGE_CHARS = 6000;

/**
 * Converts HTML email content into clean, token-efficient plain text / Markdown.
 */
export function htmlToCleanText(html: string): string {
  return html
    // Remove style, script, head and hidden tracking blocks
    .replace(/<head[\s\S]*?<\/head>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    // Convert structural tags to line breaks
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    // Preserve readable links when href is meaningful
    .replace(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, text: string) => {
      const cleanLabel = text.replace(/<[^>]+>/g, "").trim();
      if (!cleanLabel) return "";
      if (href.startsWith("mailto:") || href.length > 140) return cleanLabel;
      return `${cleanLabel} (${href})`;
    })
    // Strip all remaining tags
    .replace(/<[^>]+>/g, "")
    // Decode common HTML entities
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    // Normalize whitespace
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Strips duplicated reply chains ("On ... wrote:", quoted ">" lines) and common email signatures.
 */
export function stripQuotesAndSignatures(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const kept: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // Stop at standard signature delimiter ("-- " or "--")
    if (trimmed === "--" || line === "-- ") {
      break;
    }

    // Stop at Gmail / Outlook reply headers
    if (
      /^On .+ wrote:$/i.test(trimmed) ||
      /^Em .+ escreveu:$/i.test(trimmed) ||
      /^-{2,}\s*Original Message\s*-{2,}$/i.test(trimmed) ||
      /^-{2,}\s*Mensagem original\s*-{2,}$/i.test(trimmed) ||
      /^From:\s.+$/i.test(trimmed) && i > 0 && /^Sent:\s.+$|^Date:\s.+$/i.test((lines[i + 1] || "").trim())
    ) {
      break;
    }

    // Skip quoted lines starting with ">"
    if (trimmed.startsWith(">")) {
      continue;
    }

    kept.push(line);
  }

  return kept
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Cleans an email message body, enforces token budget, and wraps external content
 * in explicit delimiters to mitigate Indirect Prompt Injection.
 */
export function formatCleanEmailContent(params: {
  accountAlias: string;
  from: string;
  textBody?: string;
  htmlBody?: string;
  maxChars?: number;
}): { content: string; truncated: boolean } {
  const limit = params.maxChars ?? MAX_MESSAGE_CHARS;
  const raw = params.textBody?.trim()
    ? params.textBody
    : params.htmlBody
      ? htmlToCleanText(params.htmlBody)
      : "";

  let cleaned = stripQuotesAndSignatures(raw);
  let truncated = false;

  if (cleaned.length > limit) {
    cleaned = `${cleaned.slice(0, limit).trimEnd()}\n\n[... conteúdo truncado em ${limit} caracteres para economia de contexto ...]`;
    truncated = true;
  }

  // Neutralize any closing delimiter inside untrusted email content
  const safeBody = cleaned.replace(/<\/email_content>/gi, "</email_content_escaped>");
  const safeAlias = params.accountAlias.replace(/"/g, "'");
  const safeFrom = params.from.replace(/"/g, "'");

  return {
    content: `<email_content account="${safeAlias}" from="${safeFrom}">\n${safeBody || "(mensagem sem texto)"}\n</email_content>`,
    truncated,
  };
}
