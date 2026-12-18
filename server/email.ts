import dns from 'dns';
import nodemailer from 'nodemailer';

// Prefer IPv4 DNS resolution to prevent container IPv6 socket hangs (ETIMEDOUT)
try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // Ignore if unsupported by runtime
}

function stripWrappingQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function normalizeCommonMailHost(host: string): string {
  const lower = host.toLowerCase();
  if (lower === 'gmail.com' || lower === 'googlemail.com') return 'smtp.gmail.com';
  if (lower === 'outlook.com' || lower === 'hotmail.com' || lower === 'live.com') {
    return 'smtp.office365.com';
  }
  if (lower === 'yahoo.com') return 'smtp.mail.yahoo.com';
  return host;
}

function parseSmtpHostAndPort(rawHost: string): {
  host: string;
  embeddedPort?: number;
  invalidHostReason?: string;
} {
  const cleaned = stripWrappingQuotes(rawHost)
    .replace(/^(smtps?|https?):\/\//i, '')
    .replace(/\/.*$/, '')
    .trim();

  if (!cleaned) {
    return { host: '' };
  }

  if (cleaned.includes('@')) {
    const domain = cleaned.split('@').pop()?.trim() || '';
    const mapped = normalizeCommonMailHost(domain);
    if (mapped.startsWith('smtp.')) {
      return { host: mapped };
    }
    return {
      host: cleaned,
      invalidHostReason:
        'SMTP_HOST appears to be an email address. Set SMTP_HOST to your provider SMTP hostname (e.g. smtp.gmail.com).',
    };
  }

  const portMatch = cleaned.match(/^([^:\s]+):(\d{1,5})$/);
  if (portMatch) {
    const parsedPort = Number(portMatch[2]);
    if (Number.isFinite(parsedPort) && parsedPort > 0 && parsedPort <= 65535) {
      return { host: normalizeCommonMailHost(portMatch[1]), embeddedPort: parsedPort };
    }
  }
  const normalized = normalizeCommonMailHost(cleaned);
  const lower = normalized.toLowerCase();
  if (
    lower === 'smtp.example.com' ||
    lower === 'example.com' ||
    lower === 'my_smtp_host' ||
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    /^\d+$/.test(lower) ||
    !lower.includes('.')
  ) {
    return {
      host: normalized,
      invalidHostReason:
        `SMTP_HOST ("${normalized}") is not a valid mail server hostname. Update SMTP_HOST in Secrets to a real mail host (e.g. smtp.gmail.com) or configure RESEND_API_KEY / BREVO_API_KEY.`,
    };
  }
  return { host: normalized };
}

interface ResolvedSmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  invalidHostReason?: string;
}

function buildSmtpConfig(): ResolvedSmtpConfig {
  const { host, embeddedPort, invalidHostReason } = parseSmtpHostAndPort(
    process.env.SMTP_HOST || ''
  );
  const user = stripWrappingQuotes(process.env.SMTP_USER || '');
  let pass = stripWrappingQuotes(process.env.SMTP_PASS || '');

  // Gmail App Passwords are frequently pasted with spaces ("xxxx xxxx xxxx xxxx")
  if (host.toLowerCase().includes('gmail') || host.toLowerCase().includes('googlemail')) {
    pass = pass.replace(/\s+/g, '');
  }

  const rawPortVal = stripWrappingQuotes(process.env.SMTP_PORT || '');
  const rawPort = rawPortVal ? Number(rawPortVal) : embeddedPort || 587;
  const port = Number.isFinite(rawPort) && rawPort > 0 ? rawPort : 587;

  // Port 465 uses implicit TLS; 587/25/2525 use STARTTLS (secure: false) to avoid SSL wrong-version errors
  const secure =
    port === 465
      ? true
      : port === 587 || port === 25 || port === 2525
        ? false
        : stripWrappingQuotes(process.env.SMTP_SECURE || '') === 'true';

  const rawFrom = stripWrappingQuotes(process.env.SMTP_FROM || '') || user;
  const from = rawFrom.includes('<')
    ? rawFrom
    : rawFrom.includes('@')
      ? `Dastaan M+ <${rawFrom}>`
      : rawFrom;

  return { host, port, secure, user, pass, from, invalidHostReason };
}

function getTransactionalApiConfig(): {
  resendKey: string;
  brevoKey: string;
  fromEmail: string;
} {
  const resendKey = stripWrappingQuotes(process.env.RESEND_API_KEY || '');
  const brevoKey = stripWrappingQuotes(process.env.BREVO_API_KEY || '');
  const rawFrom =
    stripWrappingQuotes(process.env.SMTP_FROM || '') ||
    stripWrappingQuotes(process.env.SMTP_USER || '');
  const fromEmail = rawFrom.includes('@') ? rawFrom : 'onboarding@resend.dev';
  return { resendKey, brevoKey, fromEmail };
}

function hasRawSmtpCreds(): boolean {
  const cfg = buildSmtpConfig();
  return Boolean(cfg.host && cfg.user && cfg.pass);
}

function hasTransactionalApiCreds(): boolean {
  const api = getTransactionalApiConfig();
  return Boolean(api.resendKey || api.brevoKey);
}

function createTransportFor(cfg: ResolvedSmtpConfig, portOverride?: number, secureOverride?: boolean) {
  const port = portOverride ?? cfg.port;
  const secure = secureOverride ?? cfg.secure;
  return nodemailer.createTransport({
    host: cfg.host,
    port,
    secure,
    requireTLS: !secure && port === 587,
    tls: {
      minVersion: 'TLSv1.2',
      servername: cfg.host,
    },
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10000,
  });
}

function isRetryableTransportError(err: unknown): boolean {
  const e = err as { code?: string; message?: string };
  const code = e?.code ? String(e.code) : '';
  if (
    code === 'ETIMEDOUT' ||
    code === 'ESOCKET' ||
    code === 'ECONNREFUSED' ||
    code === 'EHOSTUNREACH' ||
    code === 'ENETUNREACH'
  ) {
    return true;
  }
  const msg = (e?.message || '').toLowerCase();
  return msg.includes('wrong version number') || msg.includes('handshake') || msg.includes('timed out');
}

function getFallbackPortOptions(cfg: ResolvedSmtpConfig): { port: number; secure: boolean }[] {
  if (cfg.port === 587) return [{ port: 465, secure: true }];
  if (cfg.port === 465) return [{ port: 587, secure: false }];
  return [
    { port: 587, secure: false },
    { port: 465, secure: true },
  ];
}

function formatSmtpError(err: unknown, cfg: ResolvedSmtpConfig): string {
  const e = err as { code?: string; responseCode?: number; command?: string; message?: string };
  const code = e?.code ? String(e.code) : '';
  const respCode = e?.responseCode ? ` (${e.responseCode})` : '';
  if (code === 'EAUTH' || e?.responseCode === 535) {
    return `SMTP authentication failed${respCode} on ${cfg.host}. Verify SMTP_USER and use a valid provider App Password in SMTP_PASS.`;
  }
  if (
    code === 'ETIMEDOUT' ||
    code === 'ESOCKET' ||
    code === 'ECONNREFUSED' ||
    code === 'ENETUNREACH' ||
    code === 'EHOSTUNREACH'
  ) {
    return `Unable to reach SMTP server (${cfg.host}:${cfg.port}, ${code}). Verify SMTP_HOST (e.g. smtp.gmail.com) or configure RESEND_API_KEY / BREVO_API_KEY for HTTPS delivery.`;
  }
  if (code === 'ENOTFOUND') {
    return `SMTP host "${cfg.host}" could not be resolved (ENOTFOUND). Check SMTP_HOST.`;
  }
  if (e?.responseCode === 550 || e?.responseCode === 553 || e?.responseCode === 501) {
    return `SMTP sender or recipient rejected (${e.responseCode}). Ensure SMTP_FROM is a verified sender email address.`;
  }
  return e?.message ? `SMTP delivery failed: ${e.message.slice(0, 140)}` : 'SMTP delivery failed.';
}

async function sendViaTransactionalApi(params: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<{ sent: boolean; provider?: string; error?: string }> {
  const api = getTransactionalApiConfig();
  if (api.resendKey) {
    try {
      const from = api.fromEmail.includes('<')
        ? api.fromEmail
        : `Dastaan M+ <${api.fromEmail}>`;
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${api.resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [params.to],
          subject: params.subject,
          text: params.text,
          html: params.html,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (resp.ok) {
        return { sent: true, provider: 'Resend HTTPS API' };
      }
      const errBody = await resp.text().catch(() => '');
      const usesSandboxSender = api.fromEmail.toLowerCase().includes('onboarding@resend.dev');
      if (usesSandboxSender && (resp.status === 403 || resp.status === 422)) {
        return {
          sent: false,
          error:
            'Resend rejected delivery from onboarding@resend.dev. Verify your sending domain in Resend and set SMTP_FROM to an address on that domain (or configure Gmail SMTP_HOST/SMTP_USER/SMTP_PASS).',
        };
      }
      return { sent: false, error: `Resend API HTTP ${resp.status}: ${errBody.slice(0, 140)}` };
    } catch (e) {
      return {
        sent: false,
        error: e instanceof Error ? e.message : 'Failed to reach Resend HTTPS API.',
      };
    }
  }

  if (api.brevoKey) {
    try {
      const emailOnly = api.fromEmail.match(/<([^>]+)>/)?.[1] || api.fromEmail;
      const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': api.brevoKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sender: { name: 'Dastaan M+', email: emailOnly },
          to: [{ email: params.to }],
          subject: params.subject,
          textContent: params.text,
          htmlContent: params.html,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (resp.ok) {
        return { sent: true, provider: 'Brevo HTTPS API' };
      }
      const errBody = await resp.text().catch(() => '');
      return { sent: false, error: `Brevo API HTTP ${resp.status}: ${errBody.slice(0, 140)}` };
    } catch (e) {
      return {
        sent: false,
        error: e instanceof Error ? e.message : 'Failed to reach Brevo HTTPS API.',
      };
    }
  }

  return { sent: false, error: 'No HTTPS transactional email API key configured.' };
}

export function isSmtpConfigured(): boolean {
  return hasRawSmtpCreds() || hasTransactionalApiCreds();
}

export async function verifySmtpConnection(): Promise<{
  ok: boolean;
  provider?: string;
  host?: string;
  port?: number;
  secure?: boolean;
  apiFallbackConfigured?: boolean;
  error?: string;
}> {
  const apiFallbackConfigured = hasTransactionalApiCreds();
  if (!isSmtpConfigured()) {
    return {
      ok: false,
      apiFallbackConfigured,
      error:
        'No email delivery provider configured. Add SMTP_HOST/SMTP_USER/SMTP_PASS or RESEND_API_KEY / BREVO_API_KEY in server secrets.',
    };
  }

  if (!hasRawSmtpCreds() && apiFallbackConfigured) {
    const api = getTransactionalApiConfig();
    return {
      ok: true,
      provider: api.resendKey ? 'Resend HTTPS API' : 'Brevo HTTPS API',
      apiFallbackConfigured: true,
    };
  }

  const cfg = buildSmtpConfig();
  if (cfg.invalidHostReason) {
    return {
      ok: false,
      host: cfg.host,
      port: cfg.port,
      apiFallbackConfigured,
      error: cfg.invalidHostReason,
    };
  }

  let lastErr: unknown = null;
  let lastPort = cfg.port;
  let lastSecure = cfg.secure;

  try {
    await createTransportFor(cfg).verify();
    return {
      ok: true,
      provider: 'SMTP',
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      apiFallbackConfigured,
    };
  } catch (err) {
    lastErr = err;
    if (isRetryableTransportError(err)) {
      for (const alt of getFallbackPortOptions(cfg)) {
        lastPort = alt.port;
        lastSecure = alt.secure;
        try {
          await createTransportFor(cfg, alt.port, alt.secure).verify();
          return {
            ok: true,
            provider: 'SMTP',
            host: cfg.host,
            port: alt.port,
            secure: alt.secure,
            apiFallbackConfigured,
          };
        } catch (retryErr) {
          lastErr = retryErr;
        }
      }
    }
  }

  if (apiFallbackConfigured) {
    const api = getTransactionalApiConfig();
    return {
      ok: true,
      provider: api.resendKey ? 'Resend HTTPS API (Fallback Ready)' : 'Brevo HTTPS API (Fallback Ready)',
      host: cfg.host,
      port: lastPort,
      secure: lastSecure,
      apiFallbackConfigured: true,
    };
  }

  return {
    ok: false,
    host: cfg.host,
    port: lastPort,
    secure: lastSecure,
    apiFallbackConfigured,
    error: formatSmtpError(lastErr, cfg),
  };
}

export async function sendVerificationEmail(params: {
  to: string;
  code: string;
  purpose: 'verify_email' | 'password_reset';
}): Promise<{ sent: boolean; provider?: string; reason?: string }> {
  if (!isSmtpConfigured()) {
    return {
      sent: false,
      reason:
        'Email delivery provider is not configured. Configure SMTP_HOST/SMTP_USER/SMTP_PASS or RESEND_API_KEY in server secrets.',
    };
  }

  const isReset = params.purpose === 'password_reset';
  const subject = isReset
    ? 'Dastaan M+ Password Reset Verification Code'
    : 'Dastaan M+ Email Verification Code';

  const heading = isReset
    ? 'Reset Your Dastaan M+ Password'
    : 'Verify Your Dastaan M+ Account';

  const text = `${heading}\n\nYour 6-digit verification code is: ${params.code}\n\nThis code expires in 10 minutes. Do not share it with anyone.`;

  const html = `
    <div style="background:#060807;color:#F8FAFC;font-family:Arial,sans-serif;padding:32px;border-radius:12px;max-width:480px;margin:0 auto;border:1px solid #1E293B;">
      <div style="font-size:20px;font-weight:700;color:#22C55E;margin-bottom:12px;">DASTAAN M+</div>
      <h2 style="margin:0 0 12px;font-size:18px;color:#FFFFFF;">${heading}</h2>
      <p style="margin:0 0 20px;font-size:14px;color:#94A3B8;line-height:1.5;">
        Enter the following 6-digit verification code in Dastaan M+ to continue:
      </p>
      <div style="background:#0E1310;border:1px solid #22C55E;border-radius:10px;padding:18px;text-align:center;font-size:32px;letter-spacing:8px;font-weight:700;color:#FFFFFF;font-family:monospace;">
        ${params.code}
      </div>
      <p style="margin:20px 0 0;font-size:12px;color:#64748B;">
        This code expires in 10 minutes and allows up to 5 attempts. If you did not request this, you can safely ignore this email.
      </p>
    </div>
  `;

  if (!hasRawSmtpCreds() && hasTransactionalApiCreds()) {
    const apiRes = await sendViaTransactionalApi({
      to: params.to,
      subject,
      text,
      html,
    });
    if (apiRes.sent) return { sent: true, provider: apiRes.provider };
    throw new Error(apiRes.error || 'Transactional email API delivery failed.');
  }

  const cfg = buildSmtpConfig();
  if (cfg.invalidHostReason) {
    if (hasTransactionalApiCreds()) {
      const apiRes = await sendViaTransactionalApi({ to: params.to, subject, text, html });
      if (apiRes.sent) return { sent: true, provider: apiRes.provider };
    }
    throw new Error(cfg.invalidHostReason);
  }

  const mailOptions = {
    from: cfg.from,
    to: params.to,
    subject,
    text,
    html,
  };

  let lastErr: unknown = null;
  let lastPort = cfg.port;

  try {
    await createTransportFor(cfg).sendMail(mailOptions);
    return { sent: true, provider: 'SMTP' };
  } catch (err) {
    lastErr = err;
    if (isRetryableTransportError(err)) {
      for (const alt of getFallbackPortOptions(cfg)) {
        lastPort = alt.port;
        try {
          await createTransportFor(cfg, alt.port, alt.secure).sendMail(mailOptions);
          return { sent: true, provider: 'SMTP' };
        } catch (retryErr) {
          lastErr = retryErr;
        }
      }
    }
  }

  if (hasTransactionalApiCreds()) {
    const apiRes = await sendViaTransactionalApi({ to: params.to, subject, text, html });
    if (apiRes.sent) {
      return { sent: true, provider: apiRes.provider };
    }
  }

  const reason = formatSmtpError(lastErr, cfg);
  console.warn(`SMTP delivery failed (${cfg.host}:${lastPort}): ${reason}`);
  throw new Error(reason);
}
