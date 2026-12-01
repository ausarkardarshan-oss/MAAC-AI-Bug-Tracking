/**
 * SSRF Protection helper for URL-based testing.
 * Validates that a given URL does not point to private/internal networks.
 *
 * validateUrl()      — request-time validation of the user-supplied target (throws AppError)
 * checkHost()        — cached host check used by the browser request interceptor, so every
 *                      sub-request and redirect destination is revalidated during the run
 * LAB_ALLOW_PRIVATE_TARGETS=true lets a self-hosted install test its own localhost/LAN apps.
 * It defaults to off and should stay off on any multi-tenant deployment.
 */

const dns = require('dns').promises;
const net = require('net');
const { URL } = require('url');
const { AppError } = require('../utils/response');
const logger = require('../utils/logger');

// Private/reserved CIDR ranges
const PRIVATE_RANGES = [
  /^127\./,                     // loopback
  /^10\./,                      // RFC1918
  /^192\.168\./,                // RFC1918
  /^172\.(1[6-9]|2\d|3[01])\./, // RFC1918 172.16-31
  /^169\.254\./,                // link-local
  /^::1$/,                      // IPv6 loopback
  /^::$/,                       // IPv6 unspecified
  /^fc00:/,                     // IPv6 unique local
  /^fd[0-9a-f]{2}:/,            // IPv6 unique local
  /^fe80:/,                     // IPv6 link-local
  /^0\./,                       // This network
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, // Shared address space 100.64/10
  /^198\.18\./,                 // Benchmark
  /^198\.19\./,
  /^203\.0\.113\./,             // TEST-NET
  /^192\.0\.2\./,               // TEST-NET-1
  /^198\.51\.100\./,            // TEST-NET-2
  /^22[4-9]\.|^23\d\./,         // multicast
  /^24\d\.|^25[0-5]\./,         // reserved + broadcast
];

// Cloud metadata endpoints that must be blocked
const BLOCKED_HOSTS = [
  '169.254.169.254',            // AWS/GCP/Azure instance metadata
  'metadata.google.internal',
  'metadata.internal',
  'instance-data',
];

const allowPrivate = () => process.env.LAB_ALLOW_PRIVATE_TARGETS === 'true';

const normaliseIp = (addr) => {
  const a = String(addr).toLowerCase();
  const mapped = a.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); // IPv4-mapped IPv6
  return mapped ? mapped[1] : a;
};

const isPrivateAddress = (addr) => {
  const a = normaliseIp(addr);
  return PRIVATE_RANGES.some((p) => p.test(a));
};

/**
 * Pure host check. Returns { ok, reason, addresses }.
 * Metadata endpoints are blocked even when LAB_ALLOW_PRIVATE_TARGETS is on.
 */
const hostCache = new Map(); // hostname -> { at, result }
const HOST_CACHE_TTL = 60 * 1000;

const checkHost = async (hostnameRaw) => {
  const hostname = String(hostnameRaw || '').toLowerCase().replace(/^\[|\]$/g, '');
  const cached = hostCache.get(hostname);
  if (cached && Date.now() - cached.at < HOST_CACHE_TTL) return cached.result;

  let result;
  if (!hostname) {
    result = { ok: false, reason: 'Empty hostname' };
  } else if (BLOCKED_HOSTS.some((b) => hostname === b || hostname.endsWith('.' + b))) {
    result = { ok: false, reason: 'Restricted metadata host' };
  } else if (!allowPrivate() && ['localhost', '0.0.0.0'].includes(hostname)) {
    result = { ok: false, reason: 'localhost is not allowed' };
  } else {
    let addresses = [];
    try {
      addresses = net.isIP(hostname) ? [hostname] : (await dns.lookup(hostname, { all: true })).map((r) => r.address);
    } catch {
      result = { ok: false, reason: `Cannot resolve hostname: ${hostname}`, dnsFailed: true };
    }
    if (!result) {
      const meta = addresses.find((a) => normaliseIp(a) === '169.254.169.254');
      const priv = addresses.find((a) => isPrivateAddress(a));
      if (meta) result = { ok: false, reason: 'Resolves to cloud metadata address' };
      else if (priv && !allowPrivate()) result = { ok: false, reason: `Resolves to private/internal IP ${priv}`, addresses };
      else result = { ok: true, addresses };
    }
  }
  hostCache.set(hostname, { at: Date.now(), result });
  return result;
};

/**
 * Validate a URL for safety before making HTTP requests.
 * Throws AppError if the URL is disallowed.
 */
const validateUrl = async (rawUrl) => {
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new AppError('URL is required', 400, 'VALIDATION_ERROR');
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new AppError('Invalid URL format', 400, 'INVALID_URL');
  }

  // Only allow HTTP and HTTPS
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new AppError('Only HTTP and HTTPS protocols are allowed', 400, 'INVALID_URL_PROTOCOL');
  }
  if (parsed.username || parsed.password) {
    throw new AppError('URLs with embedded credentials are not allowed', 400, 'INVALID_URL');
  }

  const hostname = parsed.hostname.toLowerCase();

  // Block localhost variants
  if (!allowPrivate() && ['localhost', '0.0.0.0', '::1', '[::1]', '0000:0000:0000:0000:0000:0000:0000:0001'].includes(hostname)) {
    throw new AppError('Testing localhost addresses is not allowed', 400, 'URL_SSRF_BLOCKED');
  }

  const res = await checkHost(hostname);
  if (!res.ok) {
    if (res.dnsFailed) throw new AppError(res.reason, 400, 'URL_DNS_FAILED');
    logger.warn(`SSRF blocked: ${rawUrl} — ${res.reason}`);
    throw new AppError(
      res.reason.startsWith('Resolves to private')
        ? `URL resolves to a private/internal IP address (${res.reason.split(' ').pop()}). Only public URLs are allowed.`
        : `URL targets a restricted host (${res.reason})`,
      400,
      'URL_SSRF_BLOCKED'
    );
  }

  return parsed;
};

module.exports = { validateUrl, checkHost, isPrivateAddress, _clearCache: () => hostCache.clear() };
