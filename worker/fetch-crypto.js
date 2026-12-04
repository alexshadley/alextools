const encoder = new TextEncoder();

export const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (value) => Uint8Array.from(
  atob(value.replace(/-/g, '+').replace(/_/g, '/')), (character) => character.charCodeAt(0),
);

async function sessionKey(env) {
  const raw = await crypto.subtle.digest('SHA-256', encoder.encode(env.SESSION_SECRET));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function sealSession(env, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv }, await sessionKey(env), encoder.encode(JSON.stringify(data)),
  );
  return `${b64url(iv)}.${b64url(sealed)}`;
}

export async function openSession(env, raw) {
  const [iv, sealed] = raw.split('.');
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: unb64url(iv) }, await sessionKey(env), unb64url(sealed),
  );
  return JSON.parse(new TextDecoder().decode(plain));
}
