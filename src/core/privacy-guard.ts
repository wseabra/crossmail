import type { ConnectedAccount, EmailLabel } from "../types.js";

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Extracts the bare email address from headers like "Jane Doe <jane@acme.com>".
 */
export function extractEmailAddress(headerValue: string): string {
  const match = headerValue.match(/<([^>]+)>/);
  return normalize(match ? match[1] : headerValue);
}

/**
 * Returns true if a message should be hidden by the account's Privacy Guard rules.
 */
export function isBlockedByPrivacyGuard(
  account: ConnectedAccount,
  item: { from: string; labels: string[] }
): boolean {
  const blockedLabels = new Set(account.excludedLabels.map(normalize).filter(Boolean));
  if (blockedLabels.size > 0) {
    for (const label of item.labels) {
      if (blockedLabels.has(normalize(label))) {
        return true;
      }
    }
  }

  const blockedSenders = account.excludedSenders.map(normalize).filter(Boolean);
  if (blockedSenders.length > 0) {
    const senderEmail = extractEmailAddress(item.from);
    const senderDomain = senderEmail.includes("@") ? senderEmail.split("@")[1] : "";

    for (const rule of blockedSenders) {
      if (rule.startsWith("@")) {
        if (senderDomain === rule.slice(1)) return true;
      } else if (rule.includes("@")) {
        if (senderEmail === rule) return true;
      } else {
        // Bare domain match (e.g. "banco.com.br")
        if (senderDomain === rule || senderDomain.endsWith(`.${rule}`)) return true;
      }
    }
  }

  return false;
}

/**
 * Filters out labels that the user marked as hidden in the Privacy Guard.
 */
export function filterVisibleLabels(account: ConnectedAccount, labels: EmailLabel[]): EmailLabel[] {
  const blockedLabels = new Set(account.excludedLabels.map(normalize).filter(Boolean));
  if (blockedLabels.size === 0) return labels;

  return labels.filter(
    (label) => !blockedLabels.has(normalize(label.name)) && !blockedLabels.has(normalize(label.id))
  );
}
