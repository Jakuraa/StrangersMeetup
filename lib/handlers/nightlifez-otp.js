// Private server-to-server OTP delivery for NIGHTLIFEZ.
import { HttpError, readJson, safeEqual, sendJson } from '../http.js';
import { getWhatsAppConfig, getWhatsAppProvider } from '../services/whatsapp-provider.js';
import { maskPhone, normalizePhoneNumber } from '../services/phone.js';
import { logger } from '../logger.js';

function authorize(req) {
  const expected = process.env.NIGHTLIFEZ_OTP_DELIVERY_SECRET || '';
  const header = String(req.headers?.authorization || '');
  const supplied = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!expected || !supplied || !safeEqual(supplied, expected)) {
    throw new HttpError(401, 'unauthorized', 'Unauthorized');
  }
}

function readiness() {
  const config = getWhatsAppConfig();
  const templateConfigured = Boolean(config.otpTemplateName?.trim() && config.otpTemplateLanguage?.trim());
  return {
    enabled: config.enabled,
    configured: config.isConfigured,
    live: config.isLive,
    templateConfigured,
    ready: config.isLive && config.isConfigured && templateConfigured
  };
}

export async function health({ req, res }) {
  authorize(req);
  const state = readiness();
  sendJson(res, state.ready ? 200 : 503, {
    ok: state.ready,
    provider: 'meta_whatsapp_cloud',
    enabled: state.enabled,
    configured: state.configured,
    live: state.live,
    templateConfigured: state.templateConfigured
  });
}

export async function sendOtp({ req, res }) {
  authorize(req);
  const body = await readJson(req, 8192);
  let phone;
  try {
    phone = normalizePhoneNumber(body.phone);
  } catch {
    throw new HttpError(400, 'invalid_phone', 'A valid international phone number is required.');
  }

  const otp = String(body.code ?? '');
  if (otp.length !== 6 || [...otp].some((digit) => digit < '0' || digit > '9')) {
    throw new HttpError(400, 'invalid_otp', 'The verification code must contain exactly six digits.');
  }
  const requestId = String(body.requestId ?? '');
  if (!/^[A-Za-z0-9:_-]{1,80}$/.test(requestId)) {
    throw new HttpError(400, 'invalid_request_id', 'A valid request ID is required.');
  }

  const config = getWhatsAppConfig();
  const state = readiness();
  if (!state.ready) {
    throw new HttpError(503, 'whatsapp_not_ready', 'The WhatsApp verification provider is not ready.');
  }

  const result = await getWhatsAppProvider().sendOtpTemplate({
    to: phone,
    otp,
    language: config.otpTemplateLanguage,
    templateName: config.otpTemplateName,
    buttonType: config.otpButtonType
  });
  if (!result?.ok || !result?.messageId) {
    throw new HttpError(502, 'whatsapp_delivery_failed', 'WhatsApp verification delivery failed.');
  }

  logger.info('private NIGHTLIFEZ OTP delivered via Meta WhatsApp', {
    recipient: maskPhone(phone),
    requestId
  });
  sendJson(res, 200, {
    ok: true,
    provider: 'meta_whatsapp_cloud',
    providerMessageId: result.messageId
  });
}
