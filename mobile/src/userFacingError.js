// Only application-authored copy may cross the error-to-UI boundary. Never
// return an unknown exception, provider response, URL, stack, or error code.
const messages = {
  generic: 'Something went wrong. Please try again.',
  network: 'We could not connect. Check your internet connection and try again.',
  session: 'Your session expired. Please log in again.',
  login: 'Check your mobile number and password, then try again.',
  signIn: 'Please log in to continue.',
  verifyPhone: 'Verify your phone number first.',
  phone: 'Enter a valid mobile number.',
  otp: 'That verification code is invalid or has expired. Request a new one and try again.',
  password: 'Check your password and try again.',
  credits: 'You do not have enough credits. Add credits to continue.',
  forbidden: 'This action is unavailable for your account. Contact support if you need help.',
  unavailable: 'This feature is temporarily unavailable. Please try again later.',
  missing: 'This item is no longer available. Please choose another.',
  busy: 'Too many requests. Please wait a moment and try again.',
  invalid: 'Check the information you entered and try again.',
  conflict: 'This information has changed. Refresh and try again.',
  large: 'That photo is too large. Please choose a smaller image.',
  format: 'That photo format is not supported. Please use a JPG, PNG, or WebP image.',
  photo: 'Upload a profile photo before generating a try-on.',
  preparing: 'Your try-on profile is still being prepared. Please try again shortly.',
  unclear: 'We could not use that photo. Please choose a clearer image.',
  consent: 'Photo sharing was cancelled. No AI request was sent.',
  cancelled: 'The request was cancelled.',
  permission: 'Allow photo access in Settings, then try again.',
  safety: 'We could not use this image. Please choose a different photo.',
  processing: 'This is taking longer than expected. Please check again shortly.',
  unconfirmed: 'We could not confirm your result. Check Generation History before starting another generation.',
  imageMissing: 'Your try-on image is not ready yet. Check Generation History shortly.',
  videoMissing: 'Your video is not ready yet. Check Generation History shortly.',
  previous: 'Your previous result is still available. A new result has not been confirmed.',
  purchase: 'We could not confirm the purchase. Check your purchase history before trying again.',
  order: 'Order confirmation is pending. Check My Orders before trying again.',
  deletion: 'We could not confirm account deletion. Contact support before trying again.'
};
const approved = new Set(Object.values(messages));

export function userFacingError(error, fallback = messages.generic) {
  const message = typeof error === 'string' ? error : typeof error?.message === 'string' ? error.message : '';
  const detail = typeof error?.detail === 'string' ? error.detail : '';
  const text = `${message} ${detail}`;
  const code = String(error?.code || '');
  const status = Number(error?.status || error?.statusCode) || 0;
  const path = String(error?.path || '');

  if (code === 'generation_unconfirmed') return messages.unconfirmed;
  if (status === 401) return /\/auth\/login/.test(path) ? messages.login : messages.session;
  if (status === 403) return messages.forbidden;
  // Safe copy is stable if an API error passes through another UI boundary.
  if (approved.has(message)) return message;
  if (/not enough (?:tokens|credits)|insufficient (?:tokens|credits)/i.test(text) || status === 402) return messages.credits;
  if (/verify your phone number first/i.test(text)) return messages.verifyPhone;
  if (/session expired|session has ended|invalid or expired session|please log in again|sign in again/i.test(text)) return messages.session;
  if (/log in before|log in.*generate|authentication required/i.test(text)) return messages.signIn;
  if (/invalid (?:credentials|password)|incorrect password/i.test(text)) return messages.login;
  if (/\b(?:otp|verification code)\b.*(?:invalid|expired|incorrect)|(?:invalid|expired|incorrect).*\b(?:otp|verification code)\b/i.test(text)) return messages.otp;
  if (/phone|mobile number/i.test(text) && /invalid|required|valid|digits/i.test(text)) return messages.phone;
  if (/password/i.test(text) && /invalid|incorrect|required|match|characters|weak/i.test(text)) return messages.password;
  if (code === 'network_unreachable' || /network request failed|failed to fetch|fetch failed|load failed|networkerror|connection (?:was )?(?:lost|refused|reset)|cannot reach|could not connect|offline/i.test(text)) return messages.network;
  if (/photo sharing was cancelled/i.test(text)) return messages.consent;
  if (/cancel/i.test(code) || /request.*cancelled|generation.*cancelled/i.test(text)) return messages.cancelled;
  if (status === 429) return messages.busy;
  if (status === 413 || /too large|smaller image|under \d+\s*mb/i.test(text)) return messages.large;
  if (status === 415 || /unsupported.*(?:image|file)|(?:image|file).*not supported/i.test(text)) return messages.format;
  if (/profile.*(?:being prepared|still preparing)/i.test(text)) return messages.preparing;
  if (/upload.*profile photo|profile photo.*required/i.test(text)) return messages.photo;
  if (/clearer.*photo|could not prepare.*photo|(?:garment|clothing).*(?:unclear|invalid|detect)/i.test(text)) return messages.unclear;
  if (/photo.*(?:permission|access).*denied|permission.*(?:photo|camera)/i.test(text)) return messages.permission;
  if (/content.*(?:blocked|safety)|safety.*(?:check|filter)|moderation/i.test(text)) return messages.safety;
  if (/previous.*(?:returned|not confirmed)/i.test(text)) return messages.previous;
  if (/video.*not ready|image try-on needed for video/i.test(text)) return messages.videoMissing;
  if (/generated image.*(?:missing|not|empty)|try-on image.*(?:missing|not ready)/i.test(text)) return messages.imageMissing;
  if (/order confirmation.*pending/i.test(text)) return messages.order;
  if (/account deletion|deletion request/i.test(text)) return messages.deletion;
  if (['timeout', 'job_timeout', 'job_poll_timeout'].includes(code) || status === 408 || /timed out|still processing|taking longer/i.test(text)) return messages.processing;
  if (status === 404 && /product|item.*not found/i.test(text)) return messages.missing;
  if (status === 404 || status >= 500) return messages.unavailable;
  if (status === 409) return messages.conflict;
  if (/purchase|payment|storekit|billing|app store|google play/i.test(text)) return messages.purchase;
  if (status === 400 || status === 422) return messages.invalid;
  // `fallback` must be a local UI string, never an API/SDK response.
  return fallback;
}
