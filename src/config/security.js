const MIN_JWT_SECRET_LENGTH = 32;

const getJwtSecret = (env = process.env) => {
  const secret = String(env.JWT_SECRET || '').trim();
  if (secret.length < MIN_JWT_SECRET_LENGTH) {
    throw new Error(`JWT_SECRET must be configured with at least ${MIN_JWT_SECRET_LENGTH} characters.`);
  }
  if (secret.startsWith('REPLACE_WITH_') || secret === 'your_jwt_secret_key_here') {
    throw new Error('JWT_SECRET must be replaced with a randomly generated secret.');
  }
  return secret;
};

const assertRequiredSecrets = (env = process.env) => {
  getJwtSecret(env);
};

module.exports = { MIN_JWT_SECRET_LENGTH, getJwtSecret, assertRequiredSecrets };
