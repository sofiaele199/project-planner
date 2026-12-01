import { createClient } from 'npm:@supabase/supabase-js@2.49.4';
// @deno-types="npm:@types/web-push@3.6.4"
import webpush from 'npm:web-push@3.6.7';

const url = Deno.env.get('SUPABASE_URL')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const secret = Deno.env.get('PUSH_WEBHOOK_SECRET') || '';
const publicKey = Deno.env.get('VAPID_PUBLIC_KEY') || '';
const privateKey = Deno.env.get('VAPID_PRIVATE_KEY') || '';
const subject = Deno.env.get('VAPID_SUBJECT') || '';
const db = createClient(url, serviceKey);

function sameSecret(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a), right = new TextEncoder().encode(b);
  let diff = left.length ^ right.length;
  for (let i = 0; i < Math.max(left.length, right.length); i++) diff |= (left[i] || 0) ^ (right[i] || 0);
  return diff === 0;
}

function allowedEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.username && !u.password && (!u.port || u.port === '443') &&
      (u.hostname === 'fcm.googleapis.com' || u.hostname === 'updates.push.services.mozilla.com' ||
       u.hostname === 'web.push.apple.com' || u.hostname.endsWith('.push.apple.com') ||
       u.hostname.endsWith('.notify.windows.com'));
  } catch { return false; }
}

async function validSubscription(value: unknown, endpoint: string): Promise<boolean> {
  if (!value || typeof value !== 'object' || !('endpoint' in value) || value.endpoint !== endpoint ||
      !('keys' in value) || !value.keys || typeof value.keys !== 'object' ||
      !('p256dh' in value.keys) || !('auth' in value.keys) ||
      typeof value.keys.p256dh !== 'string' || typeof value.keys.auth !== 'string' ||
      value.keys.p256dh.length > 100 || value.keys.auth.length > 40) return false;
  try {
    const decode = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    const publicKey = decode(value.keys.p256dh), auth = decode(value.keys.auth);
    if (publicKey.length !== 65 || auth.length !== 16) return false;
    await crypto.subtle.importKey('raw', publicKey, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    return true;
  } catch { return false; }
}

Deno.serve(async req => {
  if (!secret || !publicKey || !privateKey || !subject) return new Response('Push is not configured', { status: 503 });
  if (req.method !== 'POST' || !sameSecret(req.headers.get('authorization') || '', `Bearer ${secret}`))
    return new Response('Unauthorized', { status: 401 });

  let eventId: number;
  try { eventId = (await req.json()).event_id; } catch { return new Response('Invalid request', { status: 400 }); }
  if (!Number.isSafeInteger(eventId) || eventId < 1) return new Response('Invalid event', { status: 400 });
  try { webpush.setVapidDetails(subject, publicKey, privateKey); }
  catch { return new Response('Invalid push configuration', { status: 503 }); }
  const { data: event, error } = await db.rpc('claim_push_event', { event_id: eventId });
  if (error) { console.error('Could not claim push event:', error.message); return new Response('Database error', { status: 503 }); }
  if (!event) return new Response('Already handled');

  let success = true;
  for (const entry of event.subscriptions) {
    if (!allowedEndpoint(entry.endpoint) || !await validSubscription(entry.subscription, entry.endpoint)) {
      const { error: removeError } = await db.from('push_subscriptions').delete().eq('endpoint', entry.endpoint);
      if (removeError) { success = false; console.error('Could not remove invalid subscription:', removeError.message); }
      continue;
    }
    try {
      await webpush.sendNotification(entry.subscription, JSON.stringify({ kind: event.kind }), { TTL: 86400 });
    } catch (e) {
      const status = typeof e === 'object' && e !== null && 'statusCode' in e ? e.statusCode : null;
      if (status === 404 || status === 410) {
        const { error: removeError } = await db.from('push_subscriptions').delete().eq('endpoint', entry.endpoint);
        if (removeError) { success = false; console.error('Could not remove expired subscription:', removeError.message); }
      } else {
        success = false;
        console.error('Push delivery failed:', status || 'unknown error');
      }
    }
  }
  const { error: finishError } = await db.rpc('finish_push_event', { event_id: eventId, succeeded: success });
  if (finishError) { console.error('Could not finish push event:', finishError.message); return new Response('Database error', { status: 503 }); }
  return new Response(success ? 'Sent' : 'Delivery will be retried', { status: success ? 200 : 503 });
});
