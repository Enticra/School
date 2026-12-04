/**
 * Sign-in codes by SMS through 2Factor (https://2factor.in), an Indian SMS OTP provider.
 *
 * We make the 6-digit code ourselves (auth.ts keeps only its hash) and ask 2Factor to deliver it:
 *   POST https://2factor.in/API/V1/{api_key}/SMS/{phone}/{code}[/{template}]
 * 2Factor sends it with its own DLT-approved OTP template unless TWOFACTOR_TEMPLATE names one of yours.
 *
 * Settings (Render dashboard, never committed):
 *   SMS_PROVIDER=2factor
 *   TWOFACTOR_API_KEY=...       from the 2Factor dashboard
 *   TWOFACTOR_TEMPLATE=...      optional: your approved OTP template's name
 */

export interface SmsConfig { provider: '2factor'; apiKey: string; template?: string }

export function smsConfigFromEnv(env: Record<string, string | undefined>): SmsConfig | null {
  const provider = (env.SMS_PROVIDER ?? '').trim().toLowerCase();
  if (!provider) return null;
  if (provider !== '2factor') throw new Error(`SMS_PROVIDER=${provider} is not supported. Use 2factor.`);
  const apiKey = (env.TWOFACTOR_API_KEY ?? '').trim();
  if (!apiKey) throw new Error('SMS_PROVIDER=2factor needs TWOFACTOR_API_KEY.');
  const template = (env.TWOFACTOR_TEMPLATE ?? '').trim() || undefined;
  return { provider: '2factor', apiKey, template };
}

export class SmsError extends Error {}

/** Returns a function that texts a sign-in code to a 10-digit Indian mobile, or throws SmsError. */
export function createSmsSender(config: SmsConfig, fetchFn: typeof fetch = fetch) {
  return async (phone: string, code: string) => {
    const to = phone.replace(/\D/g, '').slice(-10);
    if (!/^\d{10}$/.test(to) || !/^\d{6}$/.test(code)) throw new SmsError('Bad phone number or code.');
    const path = ['API', 'V1', config.apiKey, 'SMS', to, code, ...(config.template ? [config.template] : [])].map(encodeURIComponent).join('/');
    let res: Response;
    try {
      res = await fetchFn(`https://2factor.in/${path}`, { method: 'POST', signal: AbortSignal.timeout(10_000) });
    } catch (e) {
      // Never log the URL: it holds the API key and the code.
      throw new SmsError(`SMS provider unreachable: ${(e as Error).name}`);
    }
    const body = (await res.json().catch(() => null)) as { Status?: string; Details?: string } | null;
    if (!res.ok || body?.Status !== 'Success') throw new SmsError(`SMS provider refused the message (HTTP ${res.status}${body?.Details ? `: ${String(body.Details).slice(0, 120)}` : ''}).`);
  };
}
