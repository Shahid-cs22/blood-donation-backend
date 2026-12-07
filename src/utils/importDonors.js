const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const { importDonorsFromPayload } = require('../services/donorImportService');

const DEFAULT_EXPORT_PATH = path.resolve(
  __dirname,
  '../../../blood-donar-32c63-default-rtdb-export.json'
);

const runImport = async () => {
  const targetPath = process.argv[2] ? path.resolve(process.cwd(), process.argv[2]) : DEFAULT_EXPORT_PATH;

  if (!fs.existsSync(targetPath)) {
    console.error(`❌ Import file not found: ${targetPath}`);
    process.exit(1);
  }

  if (!process.env.MONGODB_URI) {
    console.error('❌ MONGODB_URI is not configured in environment.');
    process.exit(1);
  }

  try {
    console.log(`📂 Reading donor export from: ${targetPath}`);
    const rawJson = fs.readFileSync(targetPath, 'utf8');
    const payload = JSON.parse(rawJson);

    console.log('🌱 Connecting to MongoDB...');
    await mongoose.connect(process.env.MONGODB_URI);
    console.log('✅ Connected to MongoDB');

    const summary = await importDonorsFromPayload(payload);

    console.log('\n======================================================');
    console.log('🩸 DONOR IMPORT COMPLETE');
    console.log('======================================================');
    console.log(`Total Processed: ${summary.totalProcessed}`);
    console.log(`Created:         ${summary.created}`);
    console.log(`Updated:         ${summary.updated}`);
    console.log(`Skipped:         ${summary.skipped}`);
    console.log(`Users Created:   ${summary.usersCreated}`);
    if (summary.errors.length > 0) {
      console.log('Errors:', summary.errors);
    }
    console.log('======================================================\n');

    await mongoose.disconnect();
    process.exit(summary.skipped > 0 && summary.created === 0 && summary.updated === 0 ? 1 : 0);
  } catch (error) {
    console.error('❌ Donor import failed:', error);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  }
};

runImport();
