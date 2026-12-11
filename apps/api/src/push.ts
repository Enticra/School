import webpush from 'web-push';
import type { Portal } from '@enticra/core';

/**
 * Phone alerts for the school bus (Web Push): "Bus 5 is about 5 minutes from Gandhi Park", and
 * changes of bus or driver. Works in Chrome on Android and on computers with no app to install.
 * On iPhone it works only after the parent adds the site to their home screen (iOS 16.4 or later).
 *
 * Settings (Render dashboard, never committed). Make the pair once with `npx web-push generate-vapid-keys`:
 *   PUSH_PUBLIC_KEY=...    the public key (safe to show in the browser)
 *   PUSH_PRIVATE_KEY=...   the private key (secret)
 *   PUSH_CONTACT=mailto:office@your-school.in   who push services can contact about problems
 * Without them, alerts are off and parents still see changes on the bus page.
 */
export interface PushConfig { publicKey: string; privateKey: string; contact: string }

export function pushConfigFromEnv(env: Record<string, string | undefined>): PushConfig | null {
  const publicKey = (env.PUSH_PUBLIC_KEY ?? '').trim();
  const privateKey = (env.PUSH_PRIVATE_KEY ?? '').trim();
  if (!publicKey || !privateKey) return null;
  const contact = (env.PUSH_CONTACT ?? '').trim() || 'mailto:support@enticra.com';
  return { publicKey, privateKey, contact };
}

type Send = (sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => Promise<unknown>;

/** Returns the function the portal calls to alert people, sending to each browser they saved. */
export function createPushSender(config: PushConfig, getPortal: () => Portal, send?: Send) {
  const deliver: Send = send ?? ((sub, payload) => webpush.sendNotification(sub, payload, {
    vapidDetails: { subject: config.contact, publicKey: config.publicKey, privateKey: config.privateKey },
    TTL: 15 * 60,
    urgency: 'high',
  }));
  return async (userIds: string[], msg: { title: string; body: string; tag: string; url: string }) => {
    const portal = getPortal();
    const payload = JSON.stringify(msg);
    await Promise.all(portal.pushTargets(userIds).map(async (sub) => {
      try { await deliver({ endpoint: sub.endpoint, keys: sub.keys }, payload); }
      catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        // 404 and 410: the browser unsubscribed or the address expired; forget it.
        if (status === 404 || status === 410) portal.dropPushEndpoint(sub.endpoint);
        else console.error('[push] could not send:', status ?? (e as Error).message);
      }
    }));
  };
}
