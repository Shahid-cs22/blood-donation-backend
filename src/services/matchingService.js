/**
 * Blood Compatibility Logic
 */
const COMPATIBLE_DONORS_FOR_RECIPIENT = {
  'A+': ['A+', 'A1+', 'A-', 'O+', 'O-'],
  'A1+': ['A1+', 'A+', 'A-', 'O+', 'O-'],
  'A-': ['A-', 'O-'],
  'B+': ['B+', 'B-', 'O+', 'O-'],
  'B-': ['B-', 'O-'],
  'AB+': ['A+', 'A1+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'], // Universal Recipient
  'AB-': ['AB-', 'A-', 'B-', 'O-'],
  'O+': ['O+', 'O-'],
  'O-': ['O-'] // Universal Donor
};

const CAN_DONATE_TO = {
  'O-': ['O-', 'O+', 'A-', 'A+', 'A1+', 'B-', 'B+', 'AB-', 'AB+'],
  'O+': ['O+', 'A+', 'A1+', 'B+', 'AB+'],
  'A-': ['A-', 'A+', 'A1+', 'AB-', 'AB+'],
  'A+': ['A+', 'A1+', 'AB+'],
  'A1+': ['A1+', 'A+', 'AB+'],
  'B-': ['B-', 'B+', 'AB-', 'AB+'],
  'B+': ['B+', 'AB+'],
  'AB-': ['AB-', 'AB+'],
  'AB+': ['AB+']
};

/**
 * Get list of compatible donor blood groups for a given required blood group
 */
const getCompatibleDonorGroups = (recipientBloodGroup) => {
  return COMPATIBLE_DONORS_FOR_RECIPIENT[recipientBloodGroup] || [recipientBloodGroup];
};

/**
 * Check if donor can donate to recipient
 */
const isCompatible = (donorGroup, recipientGroup) => {
  const allowed = COMPATIBLE_DONORS_FOR_RECIPIENT[recipientGroup] || [];
  return allowed.includes(donorGroup);
};

module.exports = {
  COMPATIBLE_DONORS_FOR_RECIPIENT,
  CAN_DONATE_TO,
  getCompatibleDonorGroups,
  isCompatible
};

