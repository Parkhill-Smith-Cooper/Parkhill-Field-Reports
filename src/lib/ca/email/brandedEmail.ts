/**
 * Parkhill's branded email, as the CA application sends it (parkhill-ccr
 * `backend/services/notifications/transport.js`: `escapeHtml`, `BRAND`,
 * `renderEmailCard`, `renderEmailQuote`, `renderBrandedEmail`). Kept the
 * same so people get one look from both apps; only the sign-off names this
 * app. Inline styles only: mail clients drop style sheets.
 *
 * Every value is escaped here, so callers pass plain text. Only a section's
 * `html` is inserted as it is (built by the helpers below).
 */

/** Escapes a value for an HTML email body. */
export function escapeHtml(value: unknown): string {
  return String(value === null || value === undefined ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export const BRAND = {
  ink: "#2D2926",
  accent: "#C8102E",
  rule: "#7C2629",
  card: "#f9f9f9",
} as const;

export type EmailRow = { label: string; value: string | null | undefined };

/** A card of labelled rows (empty rows left out), with an optional link. */
export function renderEmailCard({
  heading,
  headingColor,
  rows = [],
  link,
  linkLabel = "Open",
}: {
  heading?: string;
  headingColor?: string;
  rows?: EmailRow[];
  link?: string;
  linkLabel?: string;
} = {}): string {
  const visibleRows = rows.filter((row) => row && row.value !== undefined && row.value !== null && String(row.value).trim() !== "");

  const headingHtml = heading
    ? `<p style="margin: 0 0 6px; font-size: 13px; color: ${headingColor || BRAND.ink}; font-weight: 600;">${escapeHtml(heading)}</p>`
    : "";

  const rowsHtml = visibleRows
    .map(
      (row, index) =>
        `<p style="margin: 0${index === visibleRows.length - 1 ? "" : " 0 6px"}; font-size: 13px; color: ${BRAND.ink};">` +
        `<span style="font-weight: 600;">${escapeHtml(row.label)}:</span> ${escapeHtml(String(row.value))}</p>`,
    )
    .join("");

  const linkHtml = link
    ? `<p style="margin: 6px 0 0; font-size: 13px;"><a href="${escapeHtml(link)}" style="color: ${BRAND.accent};">${escapeHtml(linkLabel)}</a></p>`
    : "";

  return `
      <div style="background-color: ${BRAND.card}; border-left: 4px solid ${BRAND.rule}; padding: 16px 20px; margin: 0 0 16px; border-radius: 0 4px 4px 0;">
        ${headingHtml}${rowsHtml}${linkHtml}
      </div>`;
}

/** Free text somebody typed (an observation's note). */
export function renderEmailQuote(text: string): string {
  return `<blockquote style="margin: 0 0 16px; padding: 8px 12px; border-left: 3px solid #cbd5e0; color: ${BRAND.ink}; font-size: 13px; white-space: pre-wrap;">${escapeHtml(
    String(text || ""),
  )}</blockquote>`;
}

export type EmailSection =
  | { html: string }
  | { label: string; value: string }
  | { text: string }
  | false
  | null
  | undefined
  | "";

/** The whole message: dark title bar, red rule, lead, sections, closing and sign-off. */
export function renderBrandedEmail({
  title,
  lead,
  sections = [],
  closing,
  signature = "Field Reports App",
}: {
  title?: string;
  lead?: string;
  sections?: EmailSection[];
  closing?: string;
  /** The app named above "Parkhill" in the sign-off. */
  signature?: string;
} = {}): string {
  const body = sections
    .filter((section): section is Exclude<EmailSection, false | null | undefined | ""> => Boolean(section))
    .map((section) => {
      if ("html" in section) return section.html;
      if ("label" in section) {
        return `<p style="color: ${BRAND.ink}; font-size: 14px; line-height: 1.6; margin: 0 0 8px;"><span style="font-weight: 600;">${escapeHtml(
          section.label,
        )}:</span> ${escapeHtml(String(section.value || ""))}</p>`;
      }
      return `<p style="color: ${BRAND.ink}; font-size: 14px; line-height: 1.6; margin: 0 0 16px;">${escapeHtml(
        String(section.text || ""),
      )}</p>`;
    })
    .join("\n");

  return `
<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #ffffff;">
  <div style="background-color: ${BRAND.ink}; padding: 24px 32px;">
    <h1 style="color: #ffffff; margin: 0; font-size: 20px; font-weight: 600; letter-spacing: 0.5px;">${escapeHtml(
      title || "Field Reports",
    )}</h1>
  </div>
  <div style="background-color: ${BRAND.accent}; height: 4px;"></div>
  <div style="padding: 32px;">
    <p style="color: ${BRAND.ink}; font-size: 15px; line-height: 1.6; margin: 0 0 24px;">
      ${escapeHtml(String(lead || ""))}
    </p>
    ${body}
    ${
      closing
        ? `<p style="color: ${BRAND.ink}; font-size: 14px; line-height: 1.6; margin: 24px 0 16px;">${escapeHtml(closing)}</p>`
        : ""
    }
    <p style="margin:0;">Thanks,<br>
      <strong style="font-size: 14.67px;">${escapeHtml(signature)}</strong><br>
      <strong style="font-size: 16px; color: ${BRAND.accent};">Parkhill</strong>
    </p>
  </div>
</div>`;
}
