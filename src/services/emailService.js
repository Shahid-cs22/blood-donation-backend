const nodemailer = require('nodemailer');

const RESEND_API_URL = 'https://api.resend.com/emails';
const BREVO_API_URL = 'https://api.brevo.com/v3/smtp/email';

const getResendApiKey = () => (process.env.RESEND_API_KEY || '').trim();
const getBrevoApiKey = () => (process.env.BREVO_API_KEY || '').trim();
const getWebhookUrl = () => (process.env.EMAIL_WEBHOOK_URL || '').trim();
const getWebhookSecret = () => (process.env.EMAIL_WEBHOOK_SECRET || '').trim();
const getFromAddress = () => (process.env.EMAIL_FROM || '').trim();

const getSmtpConfig = () => {
  const port = Number(process.env.EMAIL_PORT) || 587;
  const rawSecure = process.env.EMAIL_SECURE;
  const secure =
    rawSecure !== undefined && String(rawSecure).trim() !== ''
      ? String(rawSecure).trim().toLowerCase() === 'true'
      : port === 465;

  return {
    host: (process.env.EMAIL_HOST || '').trim(),
    port,
    secure,
    user: (process.env.EMAIL_USER || '').trim(),
    pass: (process.env.EMAIL_PASS || '').replace(/\s+/g, '')
  };
};

const createSmtpTransporter = (transportOverride = null) => {
  if (transportOverride) return transportOverride;
  const cfg = getSmtpConfig();
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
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
const isWebhookConfigured = () => Boolean(getWebhookUrl());

const isSmtpConfigured = () => {
  const cfg = getSmtpConfig();
  return Boolean(cfg.host && cfg.user && cfg.pass);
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

const getEmailConfigurationError = () => {
  if (isAnyEmailConfigured()) return null;

  const missing = [];
  if (!getResendApiKey()) missing.push('RESEND_API_KEY');
  if (!getFromAddress()) missing.push('EMAIL_FROM');
  return `Email delivery is not configured. Set BREVO_API_KEY + EMAIL_FROM, EMAIL_WEBHOOK_URL, or ${missing.join(' and ')} (or configure EMAIL_HOST, EMAIL_USER, and EMAIL_PASS for SMTP fallback).`;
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
      const message = result.message || result.error || `Email API request failed (${response.status}).`;
      return { success: false, delivered: false, error: message };
    }

    return { success: true, delivered: true, messageId: result.id || null };
  } catch (err) {
    return { success: false, delivered: false, error: err.message || 'Email API request failed.' };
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
      const message = result.message || result.error || `Brevo API request failed (${response.status}).`;
      return { success: false, delivered: false, error: message };
    }

    return { success: true, delivered: true, messageId: result.messageId || null };
  } catch (err) {
    return { success: false, delivered: false, error: err.message || 'Brevo API request failed.' };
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
        result.error || result.message || `Email webhook request failed (${response.status}).`;
      return { success: false, delivered: false, error: message };
    }

    return { success: true, delivered: true, messageId: result.messageId || 'apps-script-webhook' };
  } catch (err) {
    return { success: false, delivered: false, error: err.message || 'Email webhook request failed.' };
  }
};

/** Verify live SMTP TCP/TLS handshake and authentication. */
const verifySmtpHandshake = async (transportOverride = null) => {
  if (!isSmtpConfigured()) {
    return {
      ok: false,
      error: 'SMTP credentials (EMAIL_HOST, EMAIL_USER, EMAIL_PASS) are not configured.'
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
      error: err.message || 'SMTP handshake failed.'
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
    return { success: false, delivered: false, error: err.message || 'SMTP delivery failed.' };
  }
};

/**
 * Send one email across configured HTTPS providers (Resend -> Brevo -> Webhook)
 * and fall back to Nodemailer SMTP when configured.
 */
const sendEmail = async ({ to, subject, html }, options = {}) => {
  const pipeline = [];
  if (isEmailApiConfigured()) {
    pipeline.push({ label: 'Resend', send: () => sendViaResend({ to, subject, html }) });
  }
  if (isBrevoConfigured()) {
    pipeline.push({ label: 'Brevo', send: () => sendViaBrevo({ to, subject, html }) });
  }
  if (isWebhookConfigured()) {
    pipeline.push({ label: 'Webhook', send: () => sendViaWebhook({ to, subject, html }) });
  }
  if (isSmtpConfigured()) {
    pipeline.push({
      label: 'SMTP',
      send: () => sendViaSmtp({ to, subject, html }, options.smtpTransporter)
    });
  }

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
    <title>${title}</title>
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
        <h2>${title}</h2>
        ${bodyHtml}
        ${ctaUrl && ctaText ? `<div style="text-align: center;"><a href="${ctaUrl}" class="btn">${ctaText}</a></div>` : ''}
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
      <div class="otp-code">${otp}</div>
      <div style="font-size: 13px; color: #530404; margin-top: 6px;">Valid for 10 minutes</div>
    </div>
    <p style="font-size: 13px; color: #718096;">If you did not request this verification code, please ignore this email or contact our support team.</p>
  `;

  const html = getHtmlTemplate({ title, bodyHtml });

  const result = await sendEmail({
    to: email,
    subject: `[Blood Hero] ${title}: ${otp}`,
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
    console.log(`   👉 OTP CODE: >>> ${otp} <<<`);
    console.log('   Expires in 10 minutes');
    console.log('======================================================\n');
    return { ...result, success: true, devMode: true };
  }

  return result;
};

/**
 * Send Urgent Blood Request Alert to Matching Donors
 */
const sendUrgentBloodAlert = async (donorEmail, donorName, requestDetails) => {
  const title = `🚨 URGENT: Blood Needed for Patient (${requestDetails.bloodGroup})`;
  const bodyHtml = `
    <p>Dear <strong>${donorName}</strong>,</p>
    <p>An urgent blood request matching your blood group (<strong>${requestDetails.bloodGroup}</strong>) has been posted near you:</p>
    <ul>
      <li><strong>Patient:</strong> ${requestDetails.patientName}</li>
      <li><strong>Blood Group:</strong> ${requestDetails.bloodGroup} (${requestDetails.unitsRequired} Unit(s))</li>
      <li><strong>Hospital:</strong> ${requestDetails.hospitalName}, ${requestDetails.city}</li>
      <li><strong>Priority:</strong> <span style="color: #BB2B29; font-weight: bold;">${requestDetails.priority}</span></li>
      <li><strong>Required By:</strong> ${new Date(requestDetails.requiredDate).toLocaleDateString()}</li>
    </ul>
    <p>If you are able and eligible to donate, you could save a life today!</p>
  `;

  const html = getHtmlTemplate({
    title,
    bodyHtml,
    ctaText: 'View Request Details',
    ctaUrl: `${process.env.CLIENT_URL || 'http://localhost:5173'}/requests`
  });

  const result = await sendEmail({
    to: donorEmail,
    subject: `[Urgent Need] ${requestDetails.bloodGroup} Blood Required at ${requestDetails.hospitalName}`,
    html
  });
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
  const title = `📩 New Inquiry: ${subject || 'General Inquiry'}`;
  const bodyHtml = `
    <p>A visitor has submitted a message via the Blood Hero contact form:</p>
    <ul>
      <li><strong>Name:</strong> ${name}</li>
      <li><strong>Email:</strong> ${email}</li>
      <li><strong>Phone:</strong> ${phone || 'Not provided'}</li>
      <li><strong>Subject:</strong> ${subject || 'General Inquiry'}</li>
    </ul>
    <p><strong>Message:</strong></p>
    <div style="background: #FFE8E8; padding: 15px; border-radius: 10px; border-left: 4px solid #BB2B29;">
      ${message.replace(/\n/g, '<br>')}
    </div>
  `;

  const html = getHtmlTemplate({ title, bodyHtml });

  const recipient = process.env.ADMIN_EMAIL || 'moh.shahid2004@gmail.com';
  const result = await sendEmail({
    to: recipient,
    subject: `[Blood Hero Contact] ${subject || 'New Visitor Message'} from ${name}`,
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
  String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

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
}) => {
  if (!toEmail || !String(toEmail).includes('@')) {
    return { success: false, skipped: true };
  }

  const clientUrl = process.env.CLIENT_URL ? process.env.CLIENT_URL.split(',')[0].trim() : 'http://localhost:5173';
  const title = isDirectoryDonor
    ? `Directory Donor Contact Request (${escapeHtml(bloodGroupRequired)})`
    : `Blood Contact Request (${escapeHtml(bloodGroupRequired)})`;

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

module.exports = {
  sendOtpEmail,
  sendUrgentBloodAlert,
  sendContactInquiryEmail,
  sendDonorContactRequestEmail,
  sendTestEmail,
  verifyEmailConfiguration,
  verifySmtpHandshake,
  getSmtpConfig,
  getConfiguredTransports,
  isEmailApiConfigured,
  isBrevoConfigured,
  isWebhookConfigured,
  isSmtpConfigured,
  isAnyEmailConfigured,
  sendEmail
};

