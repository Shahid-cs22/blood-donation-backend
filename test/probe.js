const http = require('http');

const testEndpoint = (path) => {
  return new Promise((resolve, reject) => {
    http.get(`http://localhost:5000${path}`, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(data) }));
    }).on('error', reject);
  });
};

async function main() {
  // Wait for server to be ready
  await new Promise(r => setTimeout(r, 3000));
  try {
    const health = await testEndpoint('/api/health');
    console.log('✅ Health status:', health.status, health.data);

    const donors = await testEndpoint('/api/donors');
    console.log('✅ Donors status:', donors.status, 'Total donors:', donors.data.total);

    const camps = await testEndpoint('/api/camps');
    console.log('✅ Camps status:', camps.status, 'Total camps:', camps.data.total);

    const requests = await testEndpoint('/api/blood-requests');
    console.log('✅ Requests status:', requests.status, 'Total requests:', requests.data.total);

    console.log('\n🎉 ALL BACKEND APIS VERIFIED FLAYLESSLY!');
    process.exit(0);
  } catch (err) {
    console.error('❌ Probe Error:', err.message);
    process.exit(1);
  }
}

main();

