#!/usr/bin/env node

/**
 * Diagnostic CLI script to test Nodemailer Gmail SMTP connectivity and live email delivery.
 * Usage: npm run test:email [optional_recipient_email]
 */

require('dotenv').config();
const { verifySmtpConnection, sendTestEmail, isSmtpConfigured } = require('../services/emailService');

async function runTest() {
  console.log('\n======================================================');
  console.log('🔍 [Blood Hero] Testing Nodemailer SMTP Configuration');
  console.log('======================================================\n');

  const user = (process.env.EMAIL_USER || '').trim();
  const pass = (process.env.EMAIL_PASS || '').trim();

  console.log(`- EMAIL_HOST:    ${process.env.EMAIL_HOST || '(auto)'}`);
  console.log(`- EMAIL_PORT:    ${process.env.EMAIL_PORT || '587'}`);
  console.log(`- EMAIL_SECURE:  ${process.env.EMAIL_SECURE ?? 'false'}`);
  console.log(`- EMAIL_USER:    ${user || '(not configured - empty)'}`);
  console.log(`- EMAIL_PASS:    ${pass ? '•••••••••••••••• (' + pass.replace(/\s+/g, '').length + ' characters)' : '(not configured - empty)'}`);
  console.log(`- EMAIL_FROM:    ${process.env.EMAIL_FROM || 'Default'}\n`);

  if (!isSmtpConfigured()) {
    console.log('⚠️  [SMTP Status] EMAIL_USER or EMAIL_PASS is empty.');
    console.log('👉 To enable real email delivery:');
    console.log('   1. Get 16-character App Password from: https://myaccount.google.com/apppasswords');
    console.log('   2. Set EMAIL_USER=your_email@gmail.com');
    console.log('   3. Set EMAIL_PASS=your_16_char_password');
    console.log('   in backend/.env (and Render Dashboard -> Environment)\n');
    process.exit(0);
  }

  console.log('📡 Verifying SMTP connection to Google servers...');
  const conn = await verifySmtpConnection();

  if (conn.status !== 'connected') {
    console.error('\n❌ SMTP Verification Failed. Please verify your 16-character App Password.\n');
    process.exit(1);
  }

  const targetEmail = process.argv[2] || user;
  console.log(`\n✉️ Sending live test email to: ${targetEmail}...`);

  const res = await sendTestEmail(targetEmail);
  if (res.success) {
    console.log(`\n🎉 SUCCESS! A live test email has been sent to ${targetEmail}.`);
    console.log(`   Message ID: ${res.messageId}`);
    console.log('   Please check your Gmail inbox (and Spam/Promotions folder).\n');
  } else {
    console.error(`\n❌ Delivery Error: ${res.message}`);
    if (res.error) console.error(`   Details: ${res.error}\n`);
  }
}

runTest().catch(err => {
  console.error('Unexpected error:', err);
  process.exit(1);
});

