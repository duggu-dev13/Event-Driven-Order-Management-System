const logger = require('./logger');

const API_VERSION = process.env.SF_API_VERSION || 'v68.0';
const TOKEN_MAX_AGE_MS = 25 * 60 * 1000; // refresh proactively; a 401 also triggers a refresh

let cached = null; // { token, instanceUrl, fetchedAt }
let inflight = null; // shared promise so parallel callers make ONE login request

class SalesforceError extends Error {
  constructor(status, message, body) {
    super(message);
    this.name = 'SalesforceError';
    this.status = status; // 0 = no response (network error, timeout)
    this.body = body;
    const errorCode = Array.isArray(body) ? body[0]?.errorCode : undefined;
    this.retryable =
      status === 0 ||
      status === 429 ||
      status >= 500 ||
      errorCode === 'REQUEST_LIMIT_EXCEEDED' ||
      errorCode === 'UNABLE_TO_LOCK_ROW';
  }
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function fetchToken() {
  let res;
  try {
    res = await fetch(`${process.env.SF_LOGIN_URL}/services/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: process.env.SF_CLIENT_ID,
        client_secret: process.env.SF_CLIENT_SECRET,
      }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (err) {
    throw new SalesforceError(0, `token request failed: ${err.message}`);
  }
  const text = await res.text();
  if (!res.ok) {
    const err = new SalesforceError(res.status, 'token request rejected', parseJson(text));
    err.retryable = true; // bad or rotated credentials get fixed, so orders wait instead of dying
    throw err;
  }
  const data = JSON.parse(text);
  logger.info('salesforce token refreshed'); // never log the token itself
  return { token: data.access_token, instanceUrl: data.instance_url, fetchedAt: Date.now() };
}

async function getToken(force = false) {
  if (!force && cached && Date.now() - cached.fetchedAt < TOKEN_MAX_AGE_MS) return cached;
  if (!inflight) {
    inflight = fetchToken()
      .then((t) => (cached = t))
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

async function request(method, path, body, canRetryAuth = true) {
  const { token, instanceUrl } = await getToken();
  let res;
  try {
    res = await fetch(`${instanceUrl}/services/data/${API_VERSION}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    throw new SalesforceError(0, `network error: ${err.message}`);
  }

  if (res.status === 401 && canRetryAuth) {
    await getToken(true);
    return request(method, path, body, false);
  }

  const text = await res.text();
  const data = text ? parseJson(text) : null;
  if (!res.ok) {
    const detail = Array.isArray(data) ? data[0]?.message : undefined;
    throw new SalesforceError(res.status, detail || `salesforce returned ${res.status}`, data);
  }
  return { status: res.status, data };
}

// Insert or update a record, keyed by an External ID field. Safe to repeat.
async function upsertByExternalId(sobject, field, externalId, fields) {
  const path = `/sobjects/${sobject}/${field}/${encodeURIComponent(externalId)}`;
  const { status, data } = await request('PATCH', path, fields);
  return { created: status === 201, id: data?.id ?? null };
}

async function createRecord(sobject, fields) {
  const { data } = await request('POST', `/sobjects/${sobject}`, fields);
  return data;
}

async function query(soql) {
  const { data } = await request('GET', `/query?q=${encodeURIComponent(soql)}`);
  return data;
}

// Test hook: makes the cached token invalid so we can watch the 401 retry work
function invalidateTokenForTest() {
  if (cached) cached.token = 'invalid-on-purpose';
}

module.exports = { upsertByExternalId, createRecord, query, SalesforceError, invalidateTokenForTest };