'use strict';
const { webcrypto } = require('node:crypto');

(async () => {
  const keys = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const privateKey = await webcrypto.subtle.exportKey('jwk', keys.privateKey);
  const raw = await webcrypto.subtle.exportKey('raw', keys.publicKey);
  console.log('VAPID_PUBLIC_KEY=' + Buffer.from(raw).toString('base64url'));
  console.log('VAPID_PRIVATE_KEY=' + privateKey.d);
})();
