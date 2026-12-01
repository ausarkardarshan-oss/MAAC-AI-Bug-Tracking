/**
 * Credential vault for Testing Lab test-account passwords.
 *
 * AES-256-GCM with a key derived from LAB_CREDENTIALS_KEY (preferred) or JWT_ACCESS_SECRET.
 * Ciphertext format: enc:v1:<iv b64>:<tag b64>:<data b64>
 * Plaintext is only ever materialised inside the worker process right before login.
 */
const crypto = require('crypto');

const PREFIX = 'enc:v1:';

const getKey = () => {
  const secret = process.env.LAB_CREDENTIALS_KEY || process.env.JWT_ACCESS_SECRET;
  if (!secret) throw new Error('LAB_CREDENTIALS_KEY (or JWT_ACCESS_SECRET) must be set to store test credentials');
  return crypto.createHash('sha256').update(`maac-lab-credentials:${secret}`).digest();
};

const encrypt = (plain) => {
  if (plain == null || plain === '') return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${data.toString('base64')}`;
};

const decrypt = (value) => {
  if (!value) return '';
  if (!value.startsWith(PREFIX)) return value; // legacy plaintext records created before encryption
  const [ivB64, tagB64, dataB64] = value.slice(PREFIX.length).split(':');
  const decipher = crypto.createDecipheriv('aes-256-gcm', getKey(), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
};

/** Replace any occurrence of known secrets in free text (logs, AI prompts, reports). */
const redact = (text, secrets = []) => {
  if (!text) return text;
  let out = String(text);
  for (const s of secrets) {
    if (s && String(s).length >= 3) out = out.split(String(s)).join('[REDACTED]');
  }
  return out;
};

module.exports = { encrypt, decrypt, redact };
