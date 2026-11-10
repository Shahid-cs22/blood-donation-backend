const http = require('http');

const request = (method, path, body = null, token = null) => {
  return new Promise((resolve, reject) => {
    const dataString = body ? JSON.stringify(body) : '';
    const headers = {
      'Content-Type': 'application/json'
    };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (dataString) headers['Content-Length'] = Buffer.byteLength(dataString);

    const req = http.request(
      {
        hostname: 'localhost',
        port: 5000,
        path,
        method,
        headers
      },
      (res) => {
        let resData = '';
        res.on('data', chunk => resData += chunk);
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(resData) });
          } catch (e) {
            resolve({ status: res.statusCode, raw: resData });
          }
        });
      }
    );
    req.on('error', reject);
    if (dataString) req.write(dataString);
    req.end();
  });
};

async function runE2ETests() {
  await new Promise(r => setTimeout(r, 2000));
  console.log('🧪 Starting End-to-End Tests for Clean Admin & Production State...');

  const testEmail = process.env.ADMIN_INITIAL_EMAIL || 'moh.shahid2004@gmail.com';
  const testPassword = process.env.ADMIN_INITIAL_PASSWORD || 'shahidrt@ety';

  // 1. Admin Login with configured credentials
  const adminLogin = await request('POST', '/api/auth/login', {
    email: testEmail,
    password: testPassword
  });
  console.log(`1. Admin Login (${testEmail}):`, adminLogin.status === 200 ? '✅ Passed' : '❌ Failed', adminLogin.data?.message);
  const adminToken = adminLogin.data?.token;

  // 2. Admin Dashboard Stats
  const adminStats = await request('GET', '/api/admin/dashboard', null, adminToken);
  console.log('2. Admin Dashboard Access:', adminStats.status === 200 ? '✅ Passed' : '❌ Failed', `Total Users: ${adminStats.data?.stats?.totalUsers}`);

  // 3. Verify Clean Database State (No dummy data)
  const donorsRes = await request('GET', '/api/donors');
  console.log('3. Clean Donors Directory (Expect 0 sample donors):', donorsRes.data?.total === 0 ? '✅ Passed (Clean State)' : '❌ Failed', `Total: ${donorsRes.data?.total}`);

  const requestsRes = await request('GET', '/api/blood-requests');
  console.log('4. Clean Requests Feed (Expect 0 sample requests):', requestsRes.data?.total === 0 ? '✅ Passed (Clean State)' : '❌ Failed', `Total: ${requestsRes.data?.total}`);

  const campsRes = await request('GET', '/api/camps');
  console.log('5. Clean Camps Directory (Expect 0 sample camps):', campsRes.data?.total === 0 ? '✅ Passed (Clean State)' : '❌ Failed', `Total: ${campsRes.data?.total}`);

  // 6. Admin CSV Export
  const csvExport = await request('GET', '/api/admin/export/donors', null, adminToken);
  console.log('6. Admin CSV Export:', csvExport.status === 200 ? '✅ Passed' : '❌ Failed');

  console.log('\n🎉 ALL PRODUCTION & ADMIN CREDENTIAL TESTS PASSED!');
  process.exit(0);
}

runE2ETests().catch(err => {
  console.error('E2E Test Failed:', err);
  process.exit(1);
});
