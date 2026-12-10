import "server-only";

import nodemailer from "nodemailer";

/**
 * Sends email for CA Field Reports. Chosen only in
 * `src/repositories/ca/index.ts` (`getCaMailer`, by `CA_EMAIL_MODE`):
 * SMTP, the console (development and tests: nothing leaves the machine), or
 * nothing.
 */
export type CaEmail = { to: string[]; subject: string; text: string; html: string };

export type CaMailer = {
  kind: "smtp" | "log";
  send(email: CaEmail): Promise<void>;
};

export type SmtpSettings = {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
};

/** The same transport as the CA application's: STARTTLS on 587, TLS from the start on 465. */
export function createSmtpMailer(settings: SmtpSettings): CaMailer {
  const transporter = nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.port === 465,
    ...(settings.user ? { auth: { user: settings.user, pass: settings.pass } } : {}),
  });
  return {
    kind: "smtp",
    async send(email) {
      await transporter.sendMail({ from: settings.from, ...email });
    },
  };
}

/** Says what would have been sent (who and what about; never the body). */
export const logMailer: CaMailer = {
  kind: "log",
  async send(email) {
    console.info(`[CA] Email not sent (CA_EMAIL_MODE=log): "${email.subject}" to ${email.to.join(", ")}`);
  },
};
