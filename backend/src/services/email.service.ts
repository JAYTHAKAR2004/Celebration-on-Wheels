import nodemailer from 'nodemailer';
import { getEnvConfig } from '../config/env';

export interface EmailSendResult {
  sent: boolean;
  messageId?: string;
  reason?: string;
}

export function isSmtpConfigured(): boolean {
  const config = getEnvConfig();
  return Boolean(config.SMTP_HOST && config.SMTP_USER && config.SMTP_PASS);
}

export async function sendEmail(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<EmailSendResult> {
  const config = getEnvConfig();

  if (!isSmtpConfigured()) {
    return {
      sent: false,
      reason: 'SMTP credentials are not configured',
    };
  }

  try {
    const transporter = nodemailer.createTransport({
      host: config.SMTP_HOST,
      port: config.SMTP_PORT,
      secure: config.SMTP_SECURE,
      auth: {
        user: config.SMTP_USER,
        pass: config.SMTP_PASS,
      },
    });

    const info = await transporter.sendMail({
      from: config.EMAIL_FROM,
      replyTo: config.EMAIL_REPLY_TO,
      to: params.to,
      subject: params.subject,
      text: params.text,
      html: params.html,
    });

    return {
      sent: true,
      messageId: info.messageId,
    };
  } catch (err) {
    return {
      sent: false,
      reason: err instanceof Error ? err.message : 'Failed to send email',
    };
  }
}

export async function sendVerificationEmail(
  email: string,
  fullName: string,
  token: string
): Promise<EmailSendResult> {
  const config = getEnvConfig();
  const verifyUrl = `${config.FRONTEND_URL.split(',')[0]}/verify-email?token=${encodeURIComponent(token)}`;

  return sendEmail({
    to: email,
    subject: `Verify your ${config.BRAND_NAME} account`,
    text: `Hello ${fullName},\n\nPlease verify your email by opening: ${verifyUrl}\n\nThis link expires in 24 hours.`,
    html: `<p>Hello ${fullName},</p><p>Please verify your email by clicking <a href="${verifyUrl}">Verify Email</a>.</p><p>This link expires in 24 hours.</p>`,
  });
}

export async function sendPasswordResetEmail(
  email: string,
  fullName: string,
  token: string
): Promise<EmailSendResult> {
  const config = getEnvConfig();
  const resetUrl = `${config.FRONTEND_URL.split(',')[0]}/reset-password?token=${encodeURIComponent(token)}`;

  return sendEmail({
    to: email,
    subject: `Reset your ${config.BRAND_NAME} password`,
    text: `Hello ${fullName},\n\nReset your password using this link: ${resetUrl}\n\nThis link expires in 1 hour.`,
    html: `<p>Hello ${fullName},</p><p>Reset your password by clicking <a href="${resetUrl}">Reset Password</a>.</p><p>This link expires in 1 hour.</p>`,
  });
}
