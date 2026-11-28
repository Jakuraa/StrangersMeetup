import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { sendOtp } from '../lib/handlers/nightlifez-otp.js';
import { resetWhatsAppProvider, setWhatsAppProvider } from '../lib/services/whatsapp-provider.js';
import { isNightlifezOtpBridgeHostPathAllowed } from '../lib/router.js';

function req(body, token = 'test-secret') {
  const r = Readable.from([Buffer.from(JSON.stringify(body))]);
  r.headers = token ? { authorization: 'Bearer ' + token } : {};
  return r;
}
function res() {
  return {
    headersSent: false, headers: {}, statusCode: 200,
    setHeader(k,v) { this.headers[k]=v; },
    getHeader(k) { return this.headers[k]; },
    end(body) { this.body=body; this.headersSent=true; }
  };
}
function envSetup() {
  const keys = ['NIGHTLIFEZ_OTP_DELIVERY_SECRET','WHATSAPP_ENABLED','WHATSAPP_PHONE_NUMBER_ID','WHATSAPP_ACCESS_TOKEN','WHATSAPP_OTP_TEMPLATE_NAME','WHATSAPP_OTP_TEMPLATE_LANGUAGE'];
  const old = Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  Object.assign(process.env, {
    NIGHTLIFEZ_OTP_DELIVERY_SECRET:'test-secret',
    WHATSAPP_ENABLED:'true',
    WHATSAPP_PHONE_NUMBER_ID:'id',
    WHATSAPP_ACCESS_TOKEN:'token',
    WHATSAPP_OTP_TEMPLATE_NAME:'approved_template',
    WHATSAPP_OTP_TEMPLATE_LANGUAGE:'en'
  });
  return () => { for (const k of keys) old[k]===undefined ? delete process.env[k] : process.env[k]=old[k]; resetWhatsAppProvider(); };
}
test('rejects missing or incorrect internal delivery authorization', async () => {
  const restore=envSetup();
  try {
    await assert.rejects(sendOtp({req:req({phone:'+919111222333',code:'12'+'34'+'56',requestId:'test'},'wrong'),res:res()}), e=>e.status===401);
  } finally { restore(); }
});
test('validates and forwards OTP to the configured WhatsApp template sender', async () => {
  const restore=envSetup(); const calls=[];
  setWhatsAppProvider({async sendOtpTemplate(p){calls.push(p);return {ok:true,messageId:'wamid.test'};}});
  try {
    const response=res();
    await sendOtp({req:req({phone:'+91 91112 22333',code:'12'+'34'+'56',requestId:'otp_test'}),res:response});
    assert.equal(response.statusCode,200);
    assert.deepEqual(JSON.parse(response.body),{ok:true,provider:'meta_whatsapp_cloud',providerMessageId:'wamid.test'});
    assert.equal(calls[0].to,'+919111222333');
    assert.equal(calls[0].otp,'12'+'34'+'56');
  } finally { restore(); }
});

test('public bridge hostname exposes only the private OTP endpoints', () => {
  const host = 'strangersmeetup-virid.vercel.app';
  assert.equal(isNightlifezOtpBridgeHostPathAllowed(host, '/api/internal/nightlifez-otp'), true);
  assert.equal(isNightlifezOtpBridgeHostPathAllowed(host, '/api/internal/nightlifez-otp/health'), true);
  assert.equal(isNightlifezOtpBridgeHostPathAllowed(host, '/'), false);
  assert.equal(isNightlifezOtpBridgeHostPathAllowed(host, '/signin'), false);
  assert.equal(isNightlifezOtpBridgeHostPathAllowed(host, '/api/auth/signin'), false);
  assert.equal(isNightlifezOtpBridgeHostPathAllowed('strangersmeetup.example.com', '/signin'), true);
});
