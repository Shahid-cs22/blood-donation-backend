#!/usr/bin/env node

/**
 * Send a diagnostic email through the configured Resend API.
 * Usage: npm run test:email -- recipient@example.com
 */

require('dotenv').config();
const { verifyEmailConfiguration, sendTestEmail } = require('../services/emailService');

async function runTest() {
  console.log('\n🔍 [Blood Hero] Testing Resend email configuration');

  const config = await verifyEmailConfiguration();
  if (!config.configured) {
    console.error(`❌ ${config.error}`);
    console.error('Set RESEND_API_KEY and EMAIL_FROM in backend/.env or the Render environment.');
    process.exitCode = 1;
    return;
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

  console.log(`✅ Resend accepted the message for ${targetEmail}.`);
  if (result.messageId) console.log(`Message ID: ${result.messageId}`);
  console.log('Check the recipient inbox and Spam/Promotions folder.');
}

runTest().catch((err) => {
  console.error('Unexpected email diagnostic error:', err.message);
  process.exitCode = 1;
});
