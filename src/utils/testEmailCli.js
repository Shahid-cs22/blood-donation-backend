#!/usr/bin/env node

/**
 * Send a diagnostic email through the configured Resend API.
 * Usage: npm run test:email -- recipient@example.com
 */

require('dotenv').config();
const {
  verifyEmailConfiguration,
  verifySmtpHandshake,
  isSmtpConfigured,
  sendTestEmail
} = require('../services/emailService');

async function runTest() {
  console.log('\n🔍 [Blood Hero] Testing email transport configuration');

  const config = await verifyEmailConfiguration();
  if (!config.configured) {
    console.error(`❌ ${config.error}`);
    console.error(
      'Set BREVO_API_KEY + EMAIL_FROM, EMAIL_WEBHOOK_URL, RESEND_API_KEY + EMAIL_FROM, or SMTP credentials in backend/.env.'
    );
    process.exitCode = 1;
    return;
  }

  if (isSmtpConfigured()) {
    const smtpCheck = await verifySmtpHandshake();
    if (smtpCheck.ok) {
      console.log(`✅ [SMTP Handshake] Connected to ${smtpCheck.host}:${smtpCheck.port} (secure=${smtpCheck.secure}).`);
    } else {
      console.error(`⚠️ [SMTP Handshake] Failed for ${smtpCheck.host}:${smtpCheck.port}: ${smtpCheck.error}`);
      if ((config.transports || []).length === 1) {
        process.exitCode = 1;
        return;
      }
    }
  }

  const targetEmail = process.argv[2];
  if (!targetEmail) {
    console.log('Configuration is present. To send a test message, provide a recipient:');
    console.log('  npm run test:email -- recipient@example.com\n');
    return;
  }

  console.log(`Sending a diagnostic email to ${targetEmail}...`);
  const result = await sendTestEmail(targetEmail);
  if (!result.success) {
    console.error(`❌ Delivery failed: ${result.message}`);
    if (result.error) console.error(`Details: ${result.error}`);
    process.exitCode = 1;
    return;
  }

  console.log(`✅ Email accepted for ${targetEmail}.`);
  if (result.messageId) console.log(`Message ID: ${result.messageId}`);
  console.log('Check the recipient inbox and Spam/Promotions folder.');
}

runTest().catch((err) => {
  console.error('Unexpected email diagnostic error:', err.message);
  process.exitCode = 1;
});
