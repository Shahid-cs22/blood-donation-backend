const test = require('node:test');
const assert = require('node:assert');
const { getCompatibleDonorGroups, isCompatible } = require('../src/services/matchingService');

test('Blood Compatibility Logic - Universal Donor O-', () => {
  const compatibleForOminus = getCompatibleDonorGroups('O-');
  assert.deepStrictEqual(compatibleForOminus, ['O-'], 'O- can only receive from O-');

  assert.strictEqual(isCompatible('O-', 'AB+'), true, 'O- can donate to AB+');
  assert.strictEqual(isCompatible('O-', 'A+'), true, 'O- can donate to A+');
  assert.strictEqual(isCompatible('O-', 'B-'), true, 'O- can donate to B-');
});

test('Blood Compatibility Logic - Universal Recipient AB+', () => {
  const compatibleForABplus = getCompatibleDonorGroups('AB+');
  assert.strictEqual(compatibleForABplus.length, 8, 'AB+ can receive from all 8 blood groups');
  assert.strictEqual(isCompatible('A+', 'AB+'), true);
  assert.strictEqual(isCompatible('B+', 'AB+'), true);
  assert.strictEqual(isCompatible('O+', 'AB+'), true);
});

test('Blood Compatibility Logic - Incompatible Combinations', () => {
  assert.strictEqual(isCompatible('A+', 'B+'), false, 'A+ cannot donate to B+');
  assert.strictEqual(isCompatible('B+', 'A-'), false, 'B+ cannot donate to A-');
  assert.strictEqual(isCompatible('AB+', 'O+'), false, 'AB+ cannot donate to O+');
});

