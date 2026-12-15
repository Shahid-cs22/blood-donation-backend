const nodemailer = require('nodemailer');
const { getAllowedOrigins } = require('../config/cors');

const RESEND_API_URL = 'https://api.resend.com/emails';
const BREVO_API_URL = 'https://api.brevo.com/v3/smtp/email';
const PUBLIC_SITE_FALLBACK = 'https://bloodhero-nagercoil.vercel.app';

const getResendApiKey = () => (process.env.RESEND_API_KEY || '').trim();
const getBrevoApiKey = () => (process.env.BREVO_API_KEY || '').trim();
const getWebhookUrl = () => (process.env.EMAIL_WEBHOOK_URL || '').trim();
const getWebhookSecret = () => (process.env.EMAIL_WEBHOOK_SECRET || '').trim();
const getFromAddress = () => (process.env.EMAIL_FROM || '').trim();

const isLocalhostOrigin = (hostname) => {
  const lower = String(hostname || '').toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '[::1]' || lower === '0.0.0.0';
};

const toPublicOrigin = (candidate) => {
  if (!candidate || typeof candidate !== 'string') return null;
  try {
    const parsed = new URL(candidate.trim());
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    if (isLocalhostOrigin(parsed.hostname)) return null;
    return parsed.origin;
  } catch {
    return null;
  }
};

/**
 * Resolve the hosted frontend origin for CTA links in outbound emails.
 * Ignores localhost origins so links clicked from external mail clients always open a live site.
 */
const resolvePublicClientUrl = (preferredOrigin = null, env = process.env) => {
  const explicit = toPublicOrigin(env.PUBLIC_APP_URL) || toPublicOrigin(env.FRONTEND_URL);
  if (explicit) return explicit;

  const allowedOrigins = getAllowedOrigins(env);
  const requestOrigin = toPublicOrigin(preferredOrigin);
  if (requestOrigin && allowedOrigins.has(requestOrigin)) {
    return requestOrigin;
  }

  const configuredNonLocal = String(env.CLIENT_URL || '')
    .split(',')
    .map((entry) => toPublicOrigin(entry))
    .find(Boolean);
  if (configuredNonLocal) return configuredNonLocal;

  return PUBLIC_SITE_FALLBACK;
};

const getSmtpConfig = () => {
  const rawPort = process.env.EMAIL_PORT;
  const port = rawPort === undefined || String(rawPort).trim() === '' ? 587 : Number(rawPort);
  const rawSecure = process.env.EMAIL_SECURE;
  const requestedSecure = rawSecure === undefined || String(rawSecure).trim() === ''
    ? null
    : String(rawSecure).trim().toLowerCase();
  const secure = port === 465;
  const validPort = Number.isInteger(port) && port > 0 && port <= 65535;
  const validSecure = requestedSecure === null || ['true', 'false'].includes(requestedSecure);
  const secureMatchesPort = requestedSecure === null || (requestedSecure === 'true') === secure;

  return {
    host: (process.env.EMAIL_HOST || '').trim(),
    port,
    secure,
    requireTLS: !secure,
    configError: !validPort
      ? 'EMAIL_PORT must be a valid TCP port.'
      : !validSecure
        ? 'EMAIL_SECURE must be true or false.'
        : !secureMatchesPort
          ? 'Use implicit TLS on port 465 and STARTTLS on other SMTP ports.'
          : null,
    user: (process.env.EMAIL_USER || '').trim(),
    pass: (process.env.EMAIL_HOST || '').trim().toLowerCase() === 'smtp.gmail.com'
      ? (process.env.EMAIL_PASS || '').replace(/\s+/g, '')
      : (process.env.EMAIL_PASS || '').trim()
  };
};

const createSmtpTransporter = (transportOverride = null) => {
  if (transportOverride) return transportOverride;
  const cfg = getSmtpConfig();
  if (cfg.configError) throw new Error(cfg.configError);
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
    requireTLS: cfg.requireTLS,
    tls: { minVersion: 'TLSv1.2' },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000
  });
};

const parseSenderIdentity = (rawSender) => {
  const value = String(rawSender || '').trim();
  if (!value) return null;

  const angleMatch = value.match(/^"?([^"<]+?)"?\s*<([^>]+)>$/);
  if (angleMatch && angleMatch[2].includes('@')) {
    return {
      name: angleMatch[1].trim() || 'Blood Hero',
      email: angleMatch[2].trim()
    };
  }

  if (value.includes('@')) {
    return { name: 'Blood Hero', email: value };
  }

  return null;
};

const getBrevoSender = () => {
  const fromSender = parseSenderIdentity(getFromAddress());
  if (fromSender) return fromSender;

  const smtpUser = getSmtpConfig().user;
  return smtpUser ? { name: 'Blood Hero', email: smtpUser } : null;
};

const isEmailApiConfigured = () => Boolean(getResendApiKey() && getFromAddress());
const isBrevoConfigured = () => Boolean(getBrevoApiKey() && getBrevoSender());
const isWebhookConfigured = () => Boolean(getWebhookUrl() && getWebhookSecret());

const isSmtpConfigured = () => {
  const cfg = getSmtpConfig();
  return Boolean(!cfg.configError && cfg.host && cfg.user && cfg.pass);
};

const getConfiguredTransports = () => {
  const transports = [];
  if (isEmailApiConfigured()) transports.push('resend');
  if (isBrevoConfigured()) transports.push('brevo');
  if (isWebhookConfigured()) transports.push('webhook');
  if (isSmtpConfigured()) transports.push('smtp');
  return transports;
};

const isAnyEmailConfigured = () => getConfiguredTransports().length > 0;

const getSmtpFromAddress = () => {
  const configuredFrom = getFromAddress();
  if (configuredFrom) return configuredFrom;
  const { user } = getSmtpConfig();
  return user ? `"Blood Hero" <${user}>` : '';
};

const isDevelopmentEmailFallbackEnabled = () =>
  process.env.NODE_ENV === 'development' && process.env.ALLOW_DEV_EMAIL_FALLBACK === 'true';

const sanitizeEmailError = (error) => {
  let message = String(error?.message || error || 'Email delivery failed.');
  const smtp = getSmtpConfig();
  const secrets = [
    getResendApiKey(), getBrevoApiKey(), getWebhookSecret(), getWebhookUrl(),
    smtp.user, smtp.pass, process.env.EMAIL_USER, process.env.EMAIL_PASS
  ]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  for (const secret of secrets) message = message.split(secret).join('[redacted]');
  return message;
};

const getEmailConfigurationError = () => {
  if (isAnyEmailConfigured()) return null;

  const smtpConfig = getSmtpConfig();
  const smtpNote = smtpConfig.configError ? ` SMTP configuration error: ${smtpConfig.configError}` : '';
  return `Email delivery is not configured. Set BREVO_API_KEY + EMAIL_FROM, EMAIL_WEBHOOK_URL + EMAIL_WEBHOOK_SECRET, or RESEND_API_KEY + EMAIL_FROM (or configure valid EMAIL_HOST, EMAIL_PORT, EMAIL_USER, and EMAIL_PASS for SMTP fallback).${smtpNote}`;
};

/** Report active email transport configuration without sending a message. */
const verifyEmailConfiguration = async () => {
  const transports = getConfiguredTransports();

  if (transports.length === 0) {
    const error = getEmailConfigurationError();
    console.warn(`ℹ️  [Email] ${error}`);
    return { configured: false, status: 'unconfigured', error };
  }

  const transportLabel =
    transports.length === 2 && transports[0] === 'resend' && transports[1] === 'smtp'
      ? 'resend+smtp-fallback'
      : transports.join('+');

  console.log(`✅ [Email] Configured transports (${transportLabel}).`);
  return { configured: true, status: 'configured', transport: transportLabel, transports };
};

/** Send one email through Resend's HTTPS API. */
const sendViaResend = async ({ to, subject, html }) => {
  try {
    const response = await fetch(RESEND_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${getResendApiKey()}`,
        'Content-Type': 'application/json'
      },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({ from: getFromAddress(), to, subject, html })
    });

    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = sanitizeEmailError(result.message || result.error || `Email API request failed (${response.status}).`);
      return { success: false, delivered: false, error: message };
    }

    return { success: true, delivered: true, messageId: result.id || null };
  } catch (err) {
    return { success: false, delivered: false, error: sanitizeEmailError(err) };
  }
};

/** Send one email through Brevo's HTTPS transactional API (supports verified single Gmail sender). */
const sendViaBrevo = async ({ to, subject, html }) => {
  const sender = getBrevoSender();
  if (!sender) {
    return { success: false, delivered: false, error: 'Brevo sender email is not configured.' };
  }

  try {
    const response = await fetch(BREVO_API_URL, {
      method: 'POST',
      headers: {
        'api-key': getBrevoApiKey(),
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        sender,
        to: [{ email: to }],
        subject,
        htmlContent: html
      })
    });

    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = sanitizeEmailError(result.message || result.error || `Brevo API request failed (${response.status}).`);
      return { success: false, delivered: false, error: message };
    }

    return { success: true, delivered: true, messageId: result.messageId || null };
  } catch (err) {
    return { success: false, delivered: false, error: sanitizeEmailError(err) };
  }
};

/** Send one email through a Google Apps Script / HTTPS mail webhook. */
const sendViaWebhook = async ({ to, subject, html }) => {
  try {
    const secret = getWebhookSecret();
    const payload = {
      to,
      subject,
      html,
      from: getSmtpFromAddress() || getFromAddress(),
      ...(secret ? { secret } : {})
    };

    const response = await fetch(getWebhookUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(12000),
      body: JSON.stringify(payload)
    });

    const text = await response.text().catch(() => '');
    let result = {};
    try {
      result = text ? JSON.parse(text) : {};
    } catch {
      result = {};
    }

    if (!response.ok || result.ok === false || result.success === false) {
      const message =
        sanitizeEmailError(result.error || result.message || `Email webhook request failed (${response.status}).`);
      return { success: false, delivered: false, error: message };
    }

    return { success: true, delivered: true, messageId: result.messageId || 'apps-script-webhook' };
  } catch (err) {
    return { success: false, delivered: false, error: sanitizeEmailError(err) };
  }
};

/** Verify live SMTP TCP/TLS handshake and authentication. */
const verifySmtpHandshake = async (transportOverride = null) => {
  if (!isSmtpConfigured()) {
    return {
      ok: false,
      error: getSmtpConfig().configError || 'SMTP settings (EMAIL_HOST, EMAIL_USER, EMAIL_PASS) are not configured or valid.'
    };
  }

  const cfg = getSmtpConfig();
  try {
    const transporter = createSmtpTransporter(transportOverride);
    await transporter.verify();
    return { ok: true, host: cfg.host, port: cfg.port, secure: cfg.secure };
  } catch (err) {
    return {
      ok: false,
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      error: sanitizeEmailError(err)
    };
  }
};

/** Send one email through Nodemailer SMTP fallback. */
const sendViaSmtp = async ({ to, subject, html }, transportOverride = null) => {
  try {
    const transporter = createSmtpTransporter(transportOverride);

    const info = await transporter.sendMail({
      from: getSmtpFromAddress(),
      to,
      subject,
      html
    });

    return { success: true, delivered: true, messageId: info?.messageId || null };
  } catch (err) {
    return { success: false, delivered: false, error: sanitizeEmailError(err) };
  }
};

/**
 * Send one email across configured HTTPS providers (Resend -> Brevo -> Webhook)
 * and fall back to Nodemailer SMTP when configured.
 */
const sendEmail = async ({ to, subject, html }, options = {}) => {
  if (process.env.SUPPRESS_OUTBOUND_EMAIL === 'true') {
    return {
      success: false,
      delivered: false,
      skipped: true,
      error: 'Outbound email suppressed for E2E testing.'
    };
  }

  subject = String(subject || '').replace(/[\r\n]+/g, ' ').trim();
  const webhookStep = isWebhookConfigured()
    ? { label: 'Webhook', send: () => sendViaWebhook({ to, subject, html }) }
    : null;
  const smtpStep = isSmtpConfigured()
    ? { label: 'SMTP', send: () => sendViaSmtp({ to, subject, html }, options.smtpTransporter) }
    : null;
  const resendStep = isEmailApiConfigured()
    ? { label: 'Resend', send: () => sendViaResend({ to, subject, html }) }
    : null;
  const brevoStep = isBrevoConfigured()
    ? { label: 'Brevo', send: () => sendViaBrevo({ to, subject, html }) }
    : null;

  const pipeline = (
    options.preferGmail
      ? [webhookStep, smtpStep, resendStep, brevoStep]
      : [resendStep, brevoStep, webhookStep, smtpStep]
  ).filter(Boolean);

  if (pipeline.length === 0) {
    return { success: false, delivered: false, error: getEmailConfigurationError() };
  }

  const failures = [];
  for (let i = 0; i < pipeline.length; i += 1) {
    const step = pipeline[i];
    const result = await step.send();
    if (result.delivered) {
      return result;
    }

    failures.push({ label: step.label, error: result.error });
    if (i < pipeline.length - 1) {
      console.warn(
        `⚠️ [Email] ${step.label} failed (${result.error}); attempting ${pipeline[i + 1].label} fallback...`
      );
    }
  }

  const errorMessage =
    failures.length === 1
      ? failures[0].error
      : failures.map((item) => `${item.label}: ${item.error}`).join('; ');

  return { success: false, delivered: false, error: errorMessage };
};

const logDevEmail = ({ to, subject, purpose }) => {
  console.log(`📧 [DEV EMAIL] ${purpose || subject} for ${to}`);
};

/**
 * Generate modern HTML email template matching the #BB2B29 / #530404 brand
 */
const getHtmlTemplate = ({ title, preheader, bodyHtml, ctaText, ctaUrl }) => {
  return `
  <!DOCTYPE html>
  <html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${escapeHtml(title)}</title>
    <style>
      body { margin: 0; padding: 0; background-color: #FFE8E8; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #2D3748; }
      .container { max-width: 580px; margin: 30px auto; background-color: #FFFFFF; border-radius: 20px; overflow: hidden; box-shadow: 0 10px 25px rgba(187, 43, 41, 0.08); border: 1px solid #FFE8E8; }
      .header { background: linear-gradient(135deg, #530404 0%, #BB2B29 100%); padding: 36px 30px; text-align: center; color: #FFFFFF; }
      .header h1 { margin: 0; font-size: 26px; font-weight: 800; letter-spacing: -0.5px; }
      .header p { margin: 8px 0 0 0; font-size: 14px; opacity: 0.9; }
      .content { padding: 36px 30px; line-height: 1.6; }
      .otp-box { background: #FFE8E8; border: 2px dashed #BB2B29; border-radius: 14px; text-align: center; padding: 20px; margin: 24px 0; }
      .otp-code { font-size: 36px; font-weight: 900; letter-spacing: 8px; color: #BB2B29; }
      .btn { display: inline-block; background-color: #BB2B29; color: #FFFFFF !important; font-weight: 700; text-decoration: none; padding: 14px 28px; border-radius: 50px; text-align: center; margin-top: 15px; }
      .footer { background-color: #FAF5F5; padding: 20px 30px; text-align: center; font-size: 12px; color: #718096; border-top: 1px solid #FFE8E8; }
    </style>
  </head>
  <body>
    <div class="container">
      <div class="header">
        <h1>🩸 Blood Hero</h1>
        <p>Saving Lives, Spreading Smiles</p>
      </div>
      <div class="content">
        <h2>${escapeHtml(title)}</h2>
        ${bodyHtml}
        ${ctaUrl && ctaText ? `<div style="text-align: center;"><a href="${escapeHtml(ctaUrl)}" class="btn">${escapeHtml(ctaText)}</a></div>` : ''}
      </div>
      <div class="footer">
        <p>You received this email because you are registered with Blood Hero Organization.</p>
        <p>&copy; ${new Date().getFullYear()} Blood Hero Organization. All rights reserved.</p>
      </div>
    </div>
  </body>
  </html>
  `;
};

/**
 * Send OTP Verification Email
 */
const sendOtpEmail = async (email, otp, purpose = 'VERIFY_EMAIL') => {
  const titles = {
    VERIFY_EMAIL: 'Verify Your Email Address',
    LOGIN_2FA: 'Login Verification Code',
    RESET_PASSWORD: 'Password Reset Code'
  };

  const title = titles[purpose] || 'Verification Code';
  const bodyHtml = `
    <p>Hello,</p>
    <p>Please use the following 6-digit verification code to complete your action on <strong>Blood Hero</strong>:</p>
    <div class="otp-box">
      <div class="otp-code">${escapeHtml(otp)}</div>
      <div style="font-size: 13px; color: #530404; margin-top: 6px;">Valid for 10 minutes</div>
    </div>
    <p style="font-size: 13px; color: #718096;">If you did not request this verification code, please ignore this email or contact our support team.</p>
  `;

  const html = getHtmlTemplate({ title, bodyHtml });

  const result = await sendEmail({
    to: email,
    subject: `[Blood Hero] ${title}`,
    html
  });

  if (result.delivered) {
    console.log(`📧 Email API accepted OTP email for ${email} (${result.messageId || 'no message ID'})`);
    return result;
  }

  console.error(`⚠️ Failed to deliver OTP email: ${result.error}`);
  if (isDevelopmentEmailFallbackEnabled()) {
    console.log('\n======================================================');
    console.log('✉️  [DEV EMAIL DISPATCH]');
    console.log(`   To: ${email}`);
    console.log(`   Purpose: ${purpose}`);
    console.log('   OTP code is available only in the local development verification screen.');
    console.log('   Expires in 10 minutes');
    console.log('======================================================\n');
    return { ...result, success: true, devMode: true };
  }

  return result;
};

/**
 * Send Urgent Blood Request Alert to Matching Donors
 */
const sendUrgentBloodAlert = async (donorEmail, donorName, requestDetails, options = {}) => {
  const rawRequest =
    requestDetails && typeof requestDetails.toObject === 'function'
      ? requestDetails.toObject()
      : (requestDetails || {});
  const safe = Object.fromEntries(Object.entries(rawRequest).map(([key, value]) => [key, escapeHtml(value)]));
  const formattedDate = rawRequest.requiredDate
    ? escapeHtml(new Date(rawRequest.requiredDate).toLocaleDateString())
    : 'Immediate';
  const requiredWhen = rawRequest.requiredTime
    ? `${formattedDate} (${safe.requiredTime})`
    : formattedDate;
  const locationParts = [safe.hospitalLocation, safe.city, safe.district].filter(Boolean).join(', ');
  const contactSummary = [safe.contactPerson, safe.contactNumber].filter(Boolean).join(' — ') || 'See Blood Hero dashboard';
  const title = `🚨 Blood Required: ${safe.bloodGroup} Blood Needed`;
  const bodyHtml = `
    <p>Dear <strong>${escapeHtml(donorName || 'Donor')}</strong>,</p>
    <p>An urgent blood request matching your exact blood group (<strong>${safe.bloodGroup}</strong>) has been posted on Blood Hero:</p>
    <ul>
      <li><strong>Patient:</strong> ${safe.patientName}</li>
      <li><strong>Required Blood Group:</strong> ${safe.bloodGroup}</li>
      <li><strong>Units Required:</strong> ${safe.unitsRequired} Unit(s)</li>
      <li><strong>Hospital &amp; Location:</strong> ${safe.hospitalName}${locationParts ? `, ${locationParts}` : ''}</li>
      <li><strong>Priority:</strong> <span style="color: #BB2B29; font-weight: bold;">${safe.priority || 'Urgent'}</span></li>
      <li><strong>Required By:</strong> ${requiredWhen}</li>
      <li><strong>Contact Information:</strong> ${contactSummary}</li>
      ${safe.emergencyDescription ? `<li><strong>Emergency Details:</strong> ${safe.emergencyDescription}</li>` : ''}
    </ul>
    <p>Because your registered blood group is <strong>${safe.bloodGroup}</strong>, please contact the attender or respond in Blood Hero if you are eligible and available to donate today.</p>
  `;

  const clientUrl = resolvePublicClientUrl(options.clientUrl);
  const html = getHtmlTemplate({
    title,
    bodyHtml,
    ctaText: 'View Request Details',
    ctaUrl: `${clientUrl}/requests`
  });

  const result = await sendEmail(
    {
      to: donorEmail,
      subject: `[Blood Required] ${rawRequest.bloodGroup || ''} Blood Needed at ${rawRequest.hospitalName || 'Hospital'}`,
      html
    },
    { ...options, preferGmail: true }
  );
  if (result.delivered) return result;

  console.error(`⚠️ Urgent blood alert email failed: ${result.error}`);
  if (isDevelopmentEmailFallbackEnabled()) {
    logDevEmail({ to: donorEmail, subject: 'Urgent blood alert' });
    return { ...result, success: true, devMode: true };
  }
  return result;
};

/**
 * Send Contact Inquiry notification to Organization Admin
 */
const sendContactInquiryEmail = async ({ name, email, phone, subject, message }) => {
  const plainSubject = String(subject || 'General Inquiry');
  const safe = {
    name: escapeHtml(name),
    email: escapeHtml(email),
    phone: escapeHtml(phone || 'Not provided'),
    subject: escapeHtml(plainSubject),
    message: escapeHtml(message).replace(/\n/g, '<br>')
  };
  const title = `📩 New Inquiry: ${plainSubject}`;
  const bodyHtml = `
    <p>A visitor has submitted a message via the Blood Hero contact form:</p>
    <ul>
      <li><strong>Name:</strong> ${safe.name}</li>
      <li><strong>Email:</strong> ${safe.email}</li>
      <li><strong>Phone:</strong> ${safe.phone}</li>
      <li><strong>Subject:</strong> ${safe.subject}</li>
    </ul>
    <p><strong>Message:</strong></p>
    <div style="background: #FFE8E8; padding: 15px; border-radius: 10px; border-left: 4px solid #BB2B29;">
      ${safe.message}
    </div>
  `;

  const html = getHtmlTemplate({ title, bodyHtml });

  const recipient =
    process.env.ADMIN_EMAIL ||
    process.env.ADMIN_INITIAL_EMAIL ||
    process.env.EMAIL_USER ||
    parseSenderIdentity(getFromAddress())?.email;
  if (!recipient) {
    return {
      success: false,
      delivered: false,
      error: 'Admin contact recipient email is not configured.'
    };
  }
  const result = await sendEmail({
    to: recipient,
    subject: `[Blood Hero Contact] ${plainSubject} from ${name}`,
    html
  });
  if (result.delivered) return result;

  console.error(`⚠️ Contact inquiry email failed: ${result.error}`);
  if (isDevelopmentEmailFallbackEnabled()) {
    logDevEmail({ to: recipient, subject: `Contact inquiry from ${name}` });
    return { ...result, success: true, devMode: true };
  }
  return result;
};

/**
 * Escape basic HTML characters for safe email rendering
 */
const escapeHtml = (value) =>
  String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/**
 * Send Donor Contact Request email to Donor or Admin Coordinator
 */
const sendDonorContactRequestEmail = async ({
  toEmail,
  recipientName,
  donorName,
  donorPhone,
  isDirectoryDonor = false,
  patientName,
  bloodGroupRequired,
  hospitalName,
  urgency,
  message,
  requesterName,
  requesterPhone
}, options = {}) => {
  if (!toEmail || !String(toEmail).includes('@')) {
    return { success: false, skipped: true };
  }

  const clientUrl = resolvePublicClientUrl(options.clientUrl);
  const title = isDirectoryDonor
    ? `Directory Donor Contact Request (${bloodGroupRequired})`
    : `Blood Contact Request (${bloodGroupRequired})`;

  const intro = isDirectoryDonor
    ? `<p>Hello <strong>${escapeHtml(recipientName || 'Admin Coordinator')}</strong>,</p>
       <p><strong>${escapeHtml(requesterName)}</strong> (${escapeHtml(requesterPhone || 'No phone')}) requested contact with directory donor <strong>${escapeHtml(donorName)}</strong> (Phone: <strong>${escapeHtml(donorPhone)}</strong>).</p>`
    : `<p>Dear <strong>${escapeHtml(donorName)}</strong>,</p>
       <p><strong>${escapeHtml(requesterName)}</strong> has sent you a verified blood contact request on Blood Hero.</p>`;

  const bodyHtml = `
    ${intro}
    <ul>
      <li><strong>Patient:</strong> ${escapeHtml(patientName)}</li>
      <li><strong>Blood Group Needed:</strong> ${escapeHtml(bloodGroupRequired)}</li>
      <li><strong>Hospital:</strong> ${escapeHtml(hospitalName)}</li>
      <li><strong>Urgency:</strong> <span style="color: #BB2B29; font-weight: bold;">${escapeHtml(urgency)}</span></li>
    </ul>
    <p><strong>Message:</strong></p>
    <div style="background: #FFE8E8; padding: 14px; border-radius: 10px; border-left: 4px solid #BB2B29;">
      ${escapeHtml(message).replace(/\n/g, '<br>')}
    </div>
  `;

  const html = getHtmlTemplate({
    title,
    bodyHtml,
    ctaText: isDirectoryDonor ? 'Review in Admin Console' : 'Respond in Dashboard',
    ctaUrl: isDirectoryDonor ? `${clientUrl}/admin` : `${clientUrl}/dashboard?tab=contact-requests`
  });

  const result = await sendEmail({
    to: toEmail,
    subject: `[Blood Hero] ${bloodGroupRequired} Contact Request for ${patientName}`,
    html
  });
  if (result.delivered) return result;

  console.error(`⚠️ Donor contact request email failed: ${result.error}`);
  if (isDevelopmentEmailFallbackEnabled()) {
    logDevEmail({ to: toEmail, subject: `${bloodGroupRequired} donor contact request` });
    return { ...result, success: true, devMode: true };
  }
  return result;
};

/**
 * Diagnostic test email method
 */
const sendTestEmail = async (targetEmail) => {
  if (!isAnyEmailConfigured()) {
    return {
      success: false,
      message: getEmailConfigurationError()
    };
  }

  const title = 'Test Email from Blood Hero System';
  const bodyHtml = `
    <p>Congratulations!</p>
    <p>Your Blood Hero email transport configuration is working properly.</p>
    <p>Your platform is now capable of dispatching verification OTPs and urgent emergency alerts.</p>
  `;

  const html = getHtmlTemplate({ title, bodyHtml });

  try {
    const result = await sendEmail({
      to: targetEmail,
      subject: '✅ [Blood Hero] Email API Diagnostic Test Email',
      html
    });
    if (!result.success) throw new Error(result.error || 'Email delivery failed.');
    return {
      success: true,
      message: `Test email accepted for ${targetEmail}`,
      messageId: result.messageId
    };
  } catch (err) {
    return {
      success: false,
      message: `Failed to deliver email: ${err.message}`,
      error: err.message
    };
  }
};

/**
 * Send Admin Announcement email through registered Gmail transports (Webhook -> SMTP)
 */
const sendDonorAnnouncementEmail = async (
  { toEmail, recipientName, title, message },
  options = {}
) => {
  if (!toEmail || !String(toEmail).includes('@')) {
    return { success: false, delivered: false, skipped: true, error: 'Invalid recipient email.' };
  }

  const clientUrl = resolvePublicClientUrl(options.clientUrl);
  const cleanTitle = String(title || '').replace(/[\r\n]+/g, ' ').trim();
  const safeName = escapeHtml(recipientName || 'Donor');
  const safeTitle = escapeHtml(cleanTitle);
  const safeMessage = escapeHtml(message).replace(/\n/g, '<br>');

  const bodyHtml = `
    <p>Dear <strong>${safeName}</strong>,</p>
    <p>An important update has been shared by the Blood Hero Admin team:</p>
    <div style="background: #FFE8E8; padding: 16px; border-radius: 12px; border-left: 4px solid #BB2B29; margin: 16px 0;">
      <p style="margin: 0 0 8px 0; font-weight: 800; color: #530404;">${safeTitle}</p>
      <p style="margin: 0; color: #2D3748;">${safeMessage}</p>
    </div>
    <p>Thank you for standing ready to help save lives in Nagercoil &amp; Kanyakumari.</p>
  `;

  const html = getHtmlTemplate({
    title: cleanTitle,
    bodyHtml,
    ctaText: 'Open Blood Hero Dashboard',
    ctaUrl: `${clientUrl}/dashboard`
  });

  return sendEmail(
    {
      to: toEmail,
      subject: `[Blood Hero Announcement] ${cleanTitle}`,
      html
    },
    { ...options, preferGmail: true }
  );
};

module.exports = {
  sendOtpEmail,
  sendUrgentBloodAlert,
  sendContactInquiryEmail,
  sendDonorContactRequestEmail,
  sendDonorAnnouncementEmail,
  sendTestEmail,
  resolvePublicClientUrl,
  verifyEmailConfiguration,
  verifySmtpHandshake,
  getSmtpConfig,
  createSmtpTransporter,
  sanitizeEmailError,
  getConfiguredTransports,
  isEmailApiConfigured,
  isBrevoConfigured,
  isWebhookConfigured,
  isSmtpConfigured,
  isAnyEmailConfigured,
  sendEmail
};

