/**
 * Blood Hero transactional email bridge for Google Apps Script.
 * Deploy as a Web App that executes as the deploying account.
 * Store EMAIL_WEBHOOK_SECRET in Project Settings > Script properties.
 */
function doPost(event) {
  try {
    const payload = JSON.parse(event && event.postData && event.postData.contents || '{}');
    const expectedSecret = PropertiesService.getScriptProperties().getProperty('EMAIL_WEBHOOK_SECRET') || '';

    if (!expectedSecret || !constantTimeEquals(String(payload.secret || ''), expectedSecret)) {
      return jsonResponse({ ok: false, error: 'Unauthorized' });
    }

    const recipient = String(payload.to || '').trim();
    const subject = String(payload.subject || '').replace(/[\r\n]+/g, ' ').trim();
    const html = String(payload.html || '');

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
      return jsonResponse({ ok: false, error: 'Invalid recipient' });
    }
    if (!subject || subject.length > 200 || !html || html.length > 100000) {
      return jsonResponse({ ok: false, error: 'Invalid email content' });
    }

    MailApp.sendEmail({
      to: recipient,
      subject: subject,
      htmlBody: html,
      name: 'Blood Hero'
    });

    return jsonResponse({ ok: true });
  } catch (_) {
    // Do not log recipient addresses, message content, or the shared secret.
    return jsonResponse({ ok: false, error: 'Email could not be sent' });
  }
}

function constantTimeEquals(left, right) {
  let difference = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (left.charCodeAt(index % Math.max(left.length, 1)) || 0)
      ^ (right.charCodeAt(index % Math.max(right.length, 1)) || 0);
  }
  return difference === 0;
}

function jsonResponse(value) {
  return ContentService
    .createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}
