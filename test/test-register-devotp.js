const http = require('http');

// Helper to make HTTP POST requests
function postJson(path, payload) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(payload);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: 5000,
        path,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(data)
        }
      },
      (res) => {
        let body = '';
        res.on('data', chunk => body += chunk);
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(body) });
          } catch (e) {
            resolve({ status: res.statusCode, raw: body });
          }
        });
      }
    );
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

async function verifyDevOtp() {
  console.log('Testing devOtp response on /api/auth/forgot-password...');
  try {
    const res = await postJson('/api/auth/forgot-password', {
      email: 'moh.shahid2004@gmail.com'
    });
    console.log('Response Status:', res.status);
    console.log('Response Payload:', res.data);
    if (res.data?.devOtp && res.data?.emailDelivered === false) {
      console.log('✅ PASS: devOtp successfully returned for testing mode:', res.data.devOtp);
    } else {
      console.log('⚠️ Response received without expected devOtp:', res.data);
    }
  } catch (err) {
    console.error('Request failed:', err.message);
  }
}

verifyDevOtp();

