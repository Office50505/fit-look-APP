import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules, Platform } from 'react-native';
import { userFacingError } from './userFacingError';

const defaultProductionApi = 'https://api.lookmefy.in/api';
const isDevelopmentRuntime = typeof __DEV__ !== 'undefined' && __DEV__;
function normalizeApiUrl(url) {
  return String(url || '').trim().replace(/\/$/, '');
}

function runtimeHost() {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.hostname) {
    return window.location.hostname;
  }
  const scriptURL = NativeModules?.SourceCode?.scriptURL || '';
  const match = scriptURL.match(/^[a-z]+:\/\/([^/:]+)/i);
  return match?.[1] || '';
}

function normalizeLocalHost(host) {
  if (!host) return '';
  if (Platform.OS === 'android' && (host === 'localhost' || host === '127.0.0.1')) return '10.0.2.2';
  if ((Platform.OS === 'ios' || Platform.OS === 'web') && host === '10.0.2.2') return 'localhost';
  return host;
}

function localRuntimeApiUrl(url) {
  const normalized = normalizeApiUrl(url);
  if (!normalized) return '';
  try {
    const parsed = new URL(normalized);
    const localHostnames = new Set(['localhost', '127.0.0.1', '10.0.2.2', '0.0.0.0']);
    if (!localHostnames.has(parsed.hostname)) return '';
    const host = normalizeLocalHost(runtimeHost() || parsed.hostname);
    if (!host) return '';
    parsed.hostname = host;
    return normalizeApiUrl(parsed.toString());
  } catch {
    return '';
  }
}

function platformApiUrl(url) {
  const normalized = normalizeApiUrl(url);
  if (!normalized) return '';
  if (Platform.OS === 'android') {
    return normalized.replace('://localhost:', '://10.0.2.2:').replace('://127.0.0.1:', '://10.0.2.2:');
  }
  if (Platform.OS === 'web' || Platform.OS === 'ios') {
    return normalized.replace('://10.0.2.2:', '://localhost:');
  }
  return normalized;
}

function isLocalApiUrl(url) {
  const normalized = normalizeApiUrl(url);
  if (!normalized) return false;
  try {
    const { hostname } = new URL(normalized);
    return (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '10.0.2.2' ||
      hostname === '0.0.0.0'
    );
  } catch {
    return false;
  }
}

function requireSecureProductionApiUrl(url) {
  const normalized = normalizeApiUrl(url);
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol === 'https:') return normalized;
  } catch {
    // Fall through to the production error below.
  }
  throw new Error('Production API URL must be an HTTPS URL. Set EXPO_PUBLIC_API_URL before building.');
}

const configuredApiUrl = process.env.EXPO_PUBLIC_API_URL || '';
const configuredFallbackApiUrls = String(process.env.EXPO_PUBLIC_API_FALLBACK_URLS || '')
  .split(',')
  .map((url) => url.trim())
  .filter(Boolean);
const productionConfiguredApiUrl = configuredApiUrl && !isLocalApiUrl(configuredApiUrl) ? configuredApiUrl : '';
const productionConfiguredFallbackApiUrls = configuredFallbackApiUrls.filter((url) => !isLocalApiUrl(url));

export const API_URL = isDevelopmentRuntime
  ? platformApiUrl(productionConfiguredApiUrl || localRuntimeApiUrl(configuredApiUrl) || defaultProductionApi)
  : platformApiUrl(requireSecureProductionApiUrl(productionConfiguredApiUrl || defaultProductionApi));
const runtimeApiUrl = isDevelopmentRuntime
  ? (productionConfiguredApiUrl ? '' : localRuntimeApiUrl(configuredApiUrl))
  : '';
const fallbackApiUrls = isDevelopmentRuntime
  ? configuredFallbackApiUrls.map((url) => (isLocalApiUrl(url) ? localRuntimeApiUrl(url) : platformApiUrl(url))).filter(Boolean)
  : productionConfiguredFallbackApiUrls.map(requireSecureProductionApiUrl).map(platformApiUrl).filter(Boolean);
const preferredApiUrl = runtimeApiUrl || API_URL;
const apiUrls = [...new Set([preferredApiUrl, API_URL, runtimeApiUrl, ...fallbackApiUrls].map(normalizeApiUrl).filter(Boolean))];
let activeApiUrl = preferredApiUrl;

export const API_ORIGIN = preferredApiUrl.replace(/\/api\/?$/, '');
const TOKEN_KEY = 'lookmefy_token';
const DEFAULT_TIMEOUT_MS = 15000;
const FORM_TIMEOUT_MS = 60000;
const JOB_TIMEOUT_MS = 420000;
const JOB_POLL_INTERVAL_MS = 1400;

function shouldBypassCache(path, explicitNoCache) {
  return Boolean(explicitNoCache) || /^\/(?:auth\/me|products|tryons)(?:[/?]|$)/i.test(String(path || ''));
}

function cacheBustedPath(path) {
  const separator = String(path || '').includes('?') ? '&' : '?';
  return `${path}${separator}_=${Date.now()}`;
}

export class ApiError extends Error {
  constructor(message, details = {}) {
    super(userFacingError({ message, ...details }));
    this.name = 'ApiError';
    this.status = details.status || 0;
    this.code = details.code || '';
    this.path = details.path || '';
    this.detail = details.detail || message || '';
    this.baseUrl = details.baseUrl || '';
    this.jobFinishedAt = details.jobFinishedAt || '';
  }
}

export async function getToken() {
  return AsyncStorage.getItem(TOKEN_KEY);
}

export async function saveToken(token) {
  if (!token) return AsyncStorage.removeItem(TOKEN_KEY);
  return AsyncStorage.setItem(TOKEN_KEY, token);
}

export async function clearToken() {
  return AsyncStorage.removeItem(TOKEN_KEY);
}

export function imageUrl(url) {
  if (!url) return '';
  if (/^(?:https?:|data:(?:image|video))/i.test(url)) return url;
  const activeOrigin = activeApiUrl.replace(/\/api\/?$/, '');
  return `${activeOrigin}${url.startsWith('/') ? url : `/${url}`}`;
}

export function formatMoney(value, currency = 'INR') {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return 'Price unavailable';
  const formatOptions = {
    style: 'currency',
    currency: currency || 'INR',
    maximumFractionDigits: Number.isInteger(amount) ? 0 : 2
  };
  try {
    return new Intl.NumberFormat('en-IN', formatOptions).format(amount);
  } catch {
    return `${formatOptions.currency} ${amount.toLocaleString('en-IN', { maximumFractionDigits: formatOptions.maximumFractionDigits })}`;
  }
}

function readableError(value, fallback = 'Request failed') {
  if (!value) return fallback;
  if (typeof value === 'string') return value;
  if (value instanceof Error) return readableError(value.message, fallback);
  if (typeof value === 'object') {
    const nested = value.message || value.detail || value.error || value.errors;
    if (nested && nested !== value) return readableError(nested, fallback);
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return fallback;
    }
  }
  return String(value);
}

function featureNameForPath(path = '') {
  if (/\/auth\/otp/i.test(path)) return 'OTP';
  if (/\/auth\/login/i.test(path)) return 'login';
  if (/\/auth\/password\/reset/i.test(path)) return 'password reset';
  if (/\/auth\/(?:profile|body-photo|avatar-crop|me)/i.test(path)) return 'profile';
  if (/\/recommendations\/(?:studio-chat|stylist-chat)/i.test(path)) return 'AI Studio';
  if (/\/products\/amazon-search/i.test(path)) return 'AI product search';
  if (/\/tryons/i.test(path)) return 'AI try-on';
  if (/\/closet/i.test(path)) return 'wardrobe';
  if (/\/products/i.test(path)) return 'catalog';
  if (/\/payments/i.test(path)) return 'checkout';
  return 'Lookmefy';
}

function networkHelpSuffix() {
  return ' Please check your connection and try again.';
}

function friendlyHttpError({ status, path, detail }) {
  return userFacingError({ status, path, detail });
}

function networkErrorMessage(path, timeoutMs, aborted = false) {
  const feature = featureNameForPath(path);
  if (aborted) return `${feature} is still processing. Please try again in a moment.`;
  return `Cannot reach the ${feature} service.${networkHelpSuffix()}`;
}

function isNetworkErrorMessage(message = '') {
  return /network request failed|failed to fetch|fetch failed|load failed|networkerror|network connection (?:was )?lost|internet connection.*offline|connection (?:refused|reset|lost)|timed out|unable to connect|abort/i.test(String(message || ''));
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function readJson(response) {
  try {
    return await response.json();
  } catch (error) {
    // A disconnected response body is a transport failure, not an empty result.
    if (error?.name === 'SyntaxError') return null;
    throw error;
  }
}

async function fetchJson(url, options, timeoutMs) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timer;
  const request = (async () => {
    const response = await fetch(url, { ...options, signal: controller?.signal || options.signal });
    return { response, data: await readJson(response) };
  })();
  try {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return await request;
    return await Promise.race([request, new Promise((_, reject) => {
      timer = setTimeout(() => {
        const error = new Error('Request timed out');
        error.name = 'AbortError';
        reject(error);
        controller?.abort();
      }, timeoutMs);
    })]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function requestJson(url, options, timeoutMs, retryRead) {
  const deadline = Date.now() + (Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS);
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fetchJson(url, options, Math.max(1, deadline - Date.now()));
    } catch (error) {
      if (!retryRead || attempt >= 2 || error?.name === 'AbortError'
        || !isNetworkErrorMessage(error?.message) || Date.now() >= deadline) throw error;
      await sleep(Math.min(500 * (attempt + 1), deadline - Date.now()));
    }
  }
}

async function recoverProductResult(path, startedAt, timeoutMs) {
  const match = /^\/tryons\/([a-f\d]{24})(\/video)?$/i.exec(path);
  const video = Boolean(match[2]);
  // Even if the POST itself used its entire timeout, check for a saved result
  // once before reporting an unconfirmed outcome.
  const deadline = Math.max(Date.now() + DEFAULT_TIMEOUT_MS,
    startedAt + Math.max(JOB_TIMEOUT_MS, Number(timeoutMs) || 0));
  while (Date.now() < deadline) {
    try {
      const saved = await api(`/tryons?productIds=${encodeURIComponent(match[1])}`, {
        noCache: true, timeoutMs: Math.min(DEFAULT_TIMEOUT_MS, deadline - Date.now())
      });
      const result = saved?.tryOns?.find((item) => {
        if (String(item.productId).toLowerCase() !== match[1].toLowerCase()) return false;
        if (video) return item.videoUrl && Date.parse(item.videoGeneratedAt || '') >= startedAt;
        // A later video update alone must not count as a new image.
        return item.imageUrl && Date.parse(item.updatedAt || item.createdAt || '') >= startedAt
          && !(Date.parse(item.videoGeneratedAt || '') >= startedAt
            && Date.parse(item.createdAt || '') < startedAt);
      });
      if (result) {
        let user;
        try {
          const account = await api('/auth/me', { noCache: true, timeoutMs: 3000 });
          user = account?.user;
        } catch (error) {
          if (error?.status === 401 || error?.status === 403) throw error;
        }
        return { tryOn: result, ...(user ? { user } : {}) };
      }
    } catch (error) {
      if (!(error instanceof ApiError) || !['network_unreachable', 'timeout'].includes(error.code)) throw error;
    }
    const remaining = deadline - Date.now();
    if (remaining > 0) await sleep(Math.min(2000, remaining));
  }
  throw new ApiError('The connection dropped before your result could be confirmed. Check Generation History before starting another generation.', {
    code: 'generation_unconfirmed', path
  });
}

function jobStatusPath(baseUrl, queued) {
  const jobId = String(queued.jobId);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,511}$/.test(jobId)) {
    throw new ApiError('The generation service returned an invalid job ID.', {
      code: 'invalid_job_response', path: '/jobs', baseUrl
    });
  }
  const encodedId = encodeURIComponent(jobId);
  const knownQueue = (queue) => ['tryon', 'profile'].includes(queue);
  const apiBase = new URL(`${baseUrl}/`);
  const apiPath = apiBase.pathname.replace(/\/$/, '');
  for (const hint of [queued.statusPath, queued.statusUrl]) {
    if (typeof hint !== 'string' || !hint.trim() || /[\\\u0000-\u0020]/.test(hint)) continue;
    try {
      let path;
      if (/^\/?jobs\//.test(hint)) {
        path = hint.startsWith('/') ? hint : `/${hint}`;
      } else {
        const url = new URL(hint, apiBase);
        if (url.origin !== apiBase.origin || url.username || url.password || url.search || url.hash
          || !url.pathname.startsWith(`${apiPath}/jobs/`)) continue;
        path = url.pathname.slice(apiPath.length);
      }
      const match = /^\/jobs\/(?:([a-z]+)\/)?([^/?#]+)$/.exec(path);
      if (!match || (match[1] && !knownQueue(match[1])) || decodeURIComponent(match[2]) !== jobId) continue;
      // Reconstruct the route rather than attaching auth to an arbitrary URL.
      return `/jobs/${match[1] ? `${match[1]}/` : ''}${encodedId}`;
    } catch {
      // Invalid or foreign status hints fall back to the known API job route.
    }
  }
  return `/jobs/${knownQueue(queued.queue) ? `${queued.queue}/` : ''}${encodedId}`;
}

async function pollJob(baseUrl, queued, headers, timeoutMs, originalPath = '', requestTimeoutMs = DEFAULT_TIMEOUT_MS) {
  const limitMs = Math.max(JOB_TIMEOUT_MS, Number(timeoutMs) || 0);
  const deadline = Date.now() + limitMs;
  const pollPath = jobStatusPath(baseUrl, queued);
  const featurePath = originalPath || pollPath;
  const pollTimeoutMs = Math.min(DEFAULT_TIMEOUT_MS,
    Number.isFinite(requestTimeoutMs) && requestTimeoutMs > 0 ? requestTimeoutMs : DEFAULT_TIMEOUT_MS);
  let lastError = null;

  while (Date.now() < deadline) {
    await sleep(Math.min(JOB_POLL_INTERVAL_MS, deadline - Date.now()));
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timer;
    let data;
    try {
      // Bound both fetch and body reading. Some native network failures do not
      // reject promptly when aborted, so the deadline must also reject itself.
      const result = await Promise.race([
        (async () => {
          const response = await fetch(`${baseUrl}${pollPath}`, { headers, signal: controller?.signal });
          return { response, data: await readJson(response) };
        })(),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            reject(new ApiError('Job status request timed out.', {
              code: 'job_poll_timeout', path: featurePath, baseUrl
            }));
            controller?.abort();
          }, Math.min(pollTimeoutMs, remainingMs));
        })
      ]);
      data = result.data;
      if (!result.response.ok) {
        const status = result.response.status;
        const detail = readableError(data, `Job status failed (${status})`);
        throw new ApiError(friendlyHttpError({ status, path: featurePath, detail }), {
          status, path: pollPath, detail, baseUrl
        });
      }
    } catch (error) {
      const networkFailure = error?.name === 'AbortError' || isNetworkErrorMessage(error?.message);
      lastError = error instanceof ApiError ? error : new ApiError(
        networkFailure ? networkErrorMessage(featurePath, pollTimeoutMs) : 'Could not check the generation status.',
        { code: networkFailure ? 'network_unreachable' : 'job_poll_failed', path: featurePath, detail: error?.message || '', baseUrl }
      );
      const retryable = ['job_poll_timeout', 'network_unreachable'].includes(lastError.code)
        || [408, 425, 429, 500, 502, 503, 504].includes(lastError.status);
      if (!retryable) throw lastError;
      // Retry only this status GET, never the generation POST which owns it.
      continue;
    } finally {
      if (timer) clearTimeout(timer);
    }
    const status = String(data?.job?.status || data?.job?.state || '').toLowerCase();
    if (status === 'succeeded' || status === 'completed') {
      const result = data.result ?? data?.job?.result;
      const resultStatus = Number(result?.status || result?.statusCode || 0);
      // BullMQ can finish successfully while the worker returns an HTTP error.
      if (resultStatus && (resultStatus < 200 || resultStatus >= 300)) {
        const detail = readableError(result?.body ?? result, 'Generation failed');
        throw new ApiError(friendlyHttpError({ status: resultStatus, path: featurePath, detail }), {
          status: resultStatus, code: result?.body?.code || 'job_failed', path: featurePath, detail, baseUrl,
          jobFinishedAt: data?.job?.finishedAt
        });
      }
      return result && typeof result === 'object' && 'body' in result ? result.body : result;
    }
    if (status === 'failed') {
      const detail = readableError(data?.job?.error || data?.job?.failedReason, 'Background task failed');
      throw new ApiError(friendlyHttpError({ status: 500, path: featurePath, detail }), {
        status: 500,
        code: 'job_failed',
        path: featurePath,
        detail,
        baseUrl
      });
    }
    if (status === 'cancelled' || status === 'canceled') {
      throw new ApiError(`${featureNameForPath(featurePath)} was cancelled.`, {
        code: 'job_cancelled', path: featurePath, baseUrl
      });
    }
  }

  throw new ApiError(`${featureNameForPath(featurePath)} is still processing. Please try again in a moment.`, {
    code: 'job_timeout',
    path: featurePath,
    detail: lastError?.detail || lastError?.message || '',
    baseUrl
  });
}

export async function api(path, options = {}) {
  const { timeoutMs, pollJob: shouldPollJob = true, jobTimeoutMs, noCache = false, recoverStaleTryOn = true, ...fetchOptions } = options;
  const token = await getToken();
  const isForm = typeof FormData !== 'undefined' && fetchOptions.body instanceof FormData;
  const headers = isForm ? {} : { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  // Inline generation is useful while exercising a local backend, but it must
  // never be forced against production. Production try-ons are intentionally
  // queued so the request can survive long provider runtimes and the client
  // can poll the job instead of holding one fragile HTTP connection open.
  if (isDevelopmentRuntime && isLocalApiUrl(activeApiUrl) && /^\/tryons(?:\/|$)/i.test(path)) {
    headers['x-fitlook-sync'] = '1';
  }
  const bypassCache = shouldBypassCache(path, noCache);
  const requestPath = bypassCache ? cacheBustedPath(path) : path;
  if (bypassCache) {
    headers['Cache-Control'] = 'no-cache';
    headers.Pragma = 'no-cache';
  }
  const requestTimeout = Number(timeoutMs || (isForm ? FORM_TIMEOUT_MS : DEFAULT_TIMEOUT_MS));

  const method = String(fetchOptions.method || 'GET').toUpperCase();
  const canRetryAcrossHosts = ['GET', 'HEAD', 'OPTIONS'].includes(method);
  const orderedUrls = canRetryAcrossHosts
    ? [...new Set([activeApiUrl, ...apiUrls])]
    : [activeApiUrl];
  let networkError = null;
  for (const baseUrl of orderedUrls) {
    const requestStartedAt = Date.now();
    try {
      const requestOptions = {
        ...fetchOptions,
        headers: { ...headers, ...fetchOptions.headers }
      };
      if (bypassCache) requestOptions.cache = 'no-store';
      const { response, data } = await requestJson(`${baseUrl}${requestPath}`, requestOptions, requestTimeout, canRetryAcrossHosts);
      if (!response.ok) {
        const detail = readableError(data, '');
        throw new ApiError(friendlyHttpError({ status: response.status, path, detail }), {
          status: response.status,
          code: data?.code || '',
          path,
          detail,
          baseUrl
        });
      }
      activeApiUrl = baseUrl;
      if (response.status === 202 && data?.jobId && shouldPollJob) {
        return await pollJob(baseUrl, data, headers, jobTimeoutMs || requestTimeout, path, requestTimeout);
      }
      return data;
    } catch (error) {
      // Older BullMQ backends retain a rejected credit check as a completed job
      // under the product's reusable ID. A top-up then keeps returning that old
      // 402. Recover only a proven old, unpaid rejection, never a timeout or a
      // provider failure whose billing/outcome could be ambiguous.
      const rejectedAt = Date.parse(error?.jobFinishedAt || '');
      const productMatch = /^\/tryons\/([a-f\d]{24})$/i.exec(path);
      if (recoverStaleTryOn && method === 'POST' && productMatch
        && error instanceof ApiError && error.status === 402
        && /not enough tokens|insufficient tokens/i.test(error.detail)
        && Number.isFinite(rejectedAt) && rejectedAt < requestStartedAt - 60_000) {
        let body = null;
        try { body = fetchOptions.body == null ? {} : JSON.parse(fetchOptions.body); } catch {}
        if (body && typeof body === 'object' && !Array.isArray(body) && !body.force && !body.refresh) {
          const account = await api('/auth/me', { noCache: true });
          if (Number(account?.user?.tokens) > 0) {
            // Another request may already have finished. Reuse its image before
            // creating any fresh job, so recovery cannot charge for that result.
            const saved = await api(`/tryons?productIds=${encodeURIComponent(productMatch[1])}`, { noCache: true });
            const existing = saved?.tryOns?.find((item) => String(item.productId) === productMatch[1] && item.imageUrl);
            if (existing) return { tryOn: existing, user: account.user, reused: true };
            return await api(path, {
              ...options,
              body: JSON.stringify({ ...body, force: true }),
              recoverStaleTryOn: false
            });
          }
        }
      }
      if (error instanceof ApiError) throw error;
      const aborted = error?.name === 'AbortError';
      const message = aborted ? networkErrorMessage(path, requestTimeout, true) : error?.message || '';
      if (!aborted && !isNetworkErrorMessage(message)) throw error;
      if (method === 'POST' && /^\/tryons\/[a-f\d]{24}(?:\/video)?$/i.test(path)) {
        // The server may have accepted this paid request before the connection
        // broke. Read its saved result; never blindly repeat the generation.
        return await recoverProductResult(path, requestStartedAt, jobTimeoutMs || requestTimeout);
      }
      networkError = new ApiError(aborted ? message : networkErrorMessage(path, requestTimeout), {
        code: aborted ? 'timeout' : 'network_unreachable',
        path,
        detail: error?.message || '',
        baseUrl
      });
    }
  }
  throw networkError || new ApiError(networkErrorMessage(path, requestTimeout), { code: 'network_unreachable', path });
}

const IMAGE_MIME_TYPES = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
  gif: 'image/gif',
  avif: 'image/avif',
};

function filenameFromUri(uri) {
  const value = String(uri || '').split(/[?#]/)[0];
  const filename = value.split('/').pop() || '';

  try {
    return decodeURIComponent(filename);
  } catch {
    return filename;
  }
}

export function filePart(asset, fallbackName = 'upload.jpg') {
  if (!asset?.uri) return null;

  const candidateName = asset.fileName || filenameFromUri(asset.uri);
  const name = candidateName && /\.[a-z0-9]+$/i.test(candidateName)
    ? candidateName
    : fallbackName;
  const extension = name.split('.').pop()?.toLowerCase() || 'jpg';
  const mimeType = String(asset.mimeType || '').toLowerCase();
  const type = mimeType === 'image/jpg'
    ? 'image/jpeg'
    : mimeType || IMAGE_MIME_TYPES[extension] || 'image/jpeg';

  return { uri: asset.uri, name, type };
}
