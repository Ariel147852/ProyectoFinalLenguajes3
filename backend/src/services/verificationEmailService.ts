import nodemailer, { Transporter } from 'nodemailer';
import { ENV } from '../config/env';

let transporter: Transporter | undefined;

export const getMissingSmtpVariables = (): string[] => [
  ['SMTP_HOST', ENV.SMTP_HOST],
  ['SMTP_USER', ENV.SMTP_USER],
  ['SMTP_PASS', ENV.SMTP_PASS],
  ['SMTP_FROM', ENV.SMTP_FROM]
].filter(([, value]) => !value.trim()).map(([name]) => name);

export const isVerificationEmailConfigured = (): boolean => getMissingSmtpVariables().length === 0;

const getTransporter = (): Transporter => {
  if (getMissingSmtpVariables().length) throw new Error('SMTP_NOT_CONFIGURED');

  transporter ??= nodemailer.createTransport({
    host: ENV.SMTP_HOST,
    port: ENV.SMTP_PORT,
    secure: ENV.SMTP_PORT === 465,
    requireTLS: ENV.SMTP_PORT !== 465,
    tls: { minVersion: 'TLSv1.2' },
    auth: { user: ENV.SMTP_USER, pass: ENV.SMTP_PASS },
    connectionTimeout: 8_000,
    greetingTimeout: 8_000,
    socketTimeout: 12_000
  });
  return transporter;
};

export const verifySmtpConnection = async (): Promise<void> => {
  await getTransporter().verify();
};

export const getSafeSmtpErrorDetails = (error: unknown): { code: string; command?: string; responseCode?: number } => {
  if (!error || typeof error !== 'object') return { code: 'UNKNOWN' };
  const candidate = error as { code?: unknown; command?: unknown; responseCode?: unknown; message?: unknown };
  const code = typeof candidate.code === 'string' && /^[A-Z0-9_]+$/i.test(candidate.code)
    ? candidate.code
    : candidate.message === 'SMTP_RECIPIENT_REJECTED' ? 'SMTP_RECIPIENT_REJECTED' : 'UNKNOWN';
  const command = typeof candidate.command === 'string' && /^[A-Z0-9_ -]{1,32}$/i.test(candidate.command)
    ? candidate.command
    : undefined;
  const responseCode = typeof candidate.responseCode === 'number' ? candidate.responseCode : undefined;
  return { code, command, responseCode };
};

export const classifySmtpDeliveryError = (error: unknown): string => {
  if (error instanceof Error && error.message === 'SMTP_NOT_CONFIGURED') return 'SMTP_NOT_CONFIGURED';
  const details = getSafeSmtpErrorDetails(error);
  if (details.code === 'SMTP_RECIPIENT_REJECTED') return 'SMTP_RECIPIENT_REJECTED';
  if (details.code === 'EAUTH' || details.command?.toUpperCase().startsWith('AUTH')) return 'SMTP_AUTH_FAILED';
  if (details.responseCode && details.responseCode >= 400) return 'SMTP_PROVIDER_REJECTED';
  if (/^(ECONNECTION|ETIMEDOUT|ESOCKET|EDNS|ECONNRESET|ECONNREFUSED)$/i.test(details.code)) return 'SMTP_CONNECTION_FAILED';
  return 'DELIVERY_FAILED';
};

export const sendVerificationEmail = async (email: string, code: string): Promise<void> => {
  const info = await getTransporter().sendMail({
    from: `"ToolLibrary" <${ENV.SMTP_FROM}>`,
    to: email,
    subject: 'Tu codigo de verificacion - ToolLibrary',
    text: `Bienvenido a ToolLibrary. Tu codigo de verificacion es ${code}. Por seguridad, expira en 10 minutos y solo se puede utilizar una vez. Si no solicitaste esta cuenta, ignora este correo.`,
    html: `<div style="margin:0;background:#f3f6fa;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;color:#1c2d42"><div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #e1e8f0;border-radius:16px;overflow:hidden"><div style="background:#173b68;padding:24px 32px;color:#fff"><div style="font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#ffd166">ToolLibrary</div><h1 style="margin:8px 0 0;font-size:23px">Verifica tu correo</h1></div><div style="padding:28px 32px"><p style="margin-top:0">Hola,</p><p>Usa este codigo para completar tu registro en ToolLibrary:</p><div style="margin:24px 0;padding:18px;text-align:center;background:#f5f8fc;border:1px solid #e5ebf2;border-radius:12px;color:#173b68;font-size:32px;font-weight:700;letter-spacing:8px">${code}</div><p style="font-size:14px;color:#52657a">El codigo vence en <strong>10 minutos</strong> y solo puede utilizarse una vez.</p><p style="font-size:13px;color:#718096">Si no solicitaste esta cuenta, puedes ignorar este correo.</p></div></div></div>`
  });

  const accepted = (info.accepted ?? []).some(recipient =>
    recipient.toLowerCase() === email.toLowerCase()
  );
  if (!accepted) throw new Error('SMTP_RECIPIENT_REJECTED');
};
