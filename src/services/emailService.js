const RESEND_API_URL = 'https://api.resend.com/emails';

const getResendApiKey = () => (process.env.RESEND_API_KEY || '').trim();
const getFromAddress = () => (process.env.EMAIL_FROM || '').trim();
const isEmailApiConfigured = () => Boolean(getResendApiKey() && getFromAddress());
const isDevelopmentEmailFallbackEnabled = () =>
  process.env.NODE_ENV === 'development' && process.env.ALLOW_DEV_EMAIL_FALLBACK === 'true';

const getEmailConfigurationError = () => {
  const missing = [];
  if (!getResendApiKey()) missing.push('RESEND_API_KEY');
  if (!getFromAddress()) missing.push('EMAIL_FROM');
  return missing.length ? `Email delivery is not configured. Set ${missing.join(' and ')}.` : null;
};

/** Report email API configuration without sending a message. */
const verifyEmailConfiguration = async () => {
  const error = getEmailConfigurationError();
  if (error) {
    console.warn(`ℹ️  [Email API] ${error}`);
    return { configured: false, status: 'unconfigured', error };
  }

  console.log('✅ [Email API] Resend credentials and sender address are configured.');
  return { configured: true, status: 'configured' };
};

/** Send one email through Resend's HTTPS API. */
const sendEmail = async ({ to, subject, html }) => {
  const configError = getEmailConfigurationError();
  if (configError) return { success: false, delivered: false, error: configError };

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
  if (!isEmailApiConfigured()) {
    return {
      success: false,
      message: getEmailConfigurationError()
    };
  }

  const title = 'Test Email from Blood Hero System';
  const bodyHtml = `
    <p>Congratulations!</p>
    <p>Your Resend email API configuration is working properly.</p>
    <p>Your platform is now fully capable of dispatching verification OTPs and urgent emergency alerts.</p>
  `;

  const html = getHtmlTemplate({ title, bodyHtml });

  try {
    const result = await sendEmail({
      to: targetEmail,
      subject: '✅ [Blood Hero] Email API Diagnostic Test Email',
      html
    });
    if (!result.success) throw new Error(result.error || 'Email API request failed.');
    return {
      success: true,
      message: `Test email accepted by Resend for ${targetEmail}`,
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
  isEmailApiConfigured,
  sendEmail
};

