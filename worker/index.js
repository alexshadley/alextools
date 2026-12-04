const games = new Map([
  ['/space-roguelike', { title: 'Rogue Space', port: 8080 }],
  ['/dungeon-game', { title: 'Dungeon Game', port: 8081 }],
]);
const origin = "http://releases.alextools.io";

async function proxy(request, upstream, filename) {
  const headers = new Headers();
  for (const name of ['accept', 'content-type', 'range', 'if-range', 'if-none-match', 'if-modified-since']) {
    if (request.headers.has(name)) headers.set(name, request.headers.get(name));
  }
  try {
    const response = await fetch(upstream, {
      // Both launcher origins implement GET only. Discard the stream for HEAD.
      method: filename ? 'GET' : request.method,
      headers, body: request.body, redirect: 'manual',
    });
    if (!filename) {
      const location = response.headers.get('location');
      if (location) {
        const target = new URL(location, upstream);
        if (target.origin === origin) {
          const redirected = new Response(response.body, response);
          redirected.headers.set('location', '/space-town' + target.pathname + target.search + target.hash);
          return redirected;
        }
      }
      return response;
    }
    if (!response.ok && response.status !== 304 && response.status !== 416) {
      return new Response('Download is temporarily unavailable.', { status: 502 });
    }
    if (request.method === 'HEAD') response.body?.cancel();
    const download = new Response(request.method === 'HEAD' ? null : response.body, response);
    download.headers.set('Content-Type', 'application/octet-stream');
    download.headers.set('Content-Disposition', `attachment; filename="${filename} Launcher.exe"`);
    download.headers.set('Cache-Control', 'no-store');
    return download;
  } catch {
    return new Response('Game server is temporarily unavailable.', { status: 502 });
  }
}

// Minimal Google sign-in for the single-user Fetch app.
// Secrets: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SESSION_SECRET, ALLOWED_EMAIL.
// The session cookie is AES-GCM encrypted JSON holding the email and the Google refresh token,
// so the app can call Gmail without a database.
const GOOGLE_SCOPES = 'openid email https://www.googleapis.com/auth/gmail.modify';
const COOKIE = 'fetch_session';
const STATE_COOKIE = 'fetch_oauth_state';
const SESSION_TTL = 30 * 24 * 60 * 60;

const encoder = new TextEncoder();
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function sessionKey(env) {
  const raw = await crypto.subtle.digest('SHA-256', encoder.encode(env.SESSION_SECRET));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function sealSession(env, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv }, await sessionKey(env), encoder.encode(JSON.stringify(data)),
  );
  return `${b64url(iv)}.${b64url(sealed)}`;
}

/** Returns { email, exp, refreshToken } for a valid session, or null. */
async function readSession(request, env) {
  const raw = cookie(request, COOKIE);
  if (!raw || !env.SESSION_SECRET) return null;
  try {
    const [iv, sealed] = raw.split('.');
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: unb64url(iv) }, await sessionKey(env), unb64url(sealed),
    );
    const session = JSON.parse(new TextDecoder().decode(plain));
    if (session.exp < Date.now() / 1000 || session.email !== env.ALLOWED_EMAIL) return null;
    return session;
  } catch {
    return null;
  }
}

function cookie(request, name) {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
}

function setCookie(name, value, maxAge) {
  return `${name}=${value}; Path=/fetch; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function redirect(location, cookies = []) {
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store' });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(null, { status: 302, headers });
}

/** Exchanges the session's refresh token for a short-lived Google access token, or null. */
async function googleAccessToken(env, session) {
  if (!session.refreshToken) return null;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: session.refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  return res.ok ? (await res.json()).access_token : null;
}

/** Handles /fetch/login, /fetch/callback, /fetch/logout and /fetch/api/*. */
async function handleAuth(request, env, path) {
  const url = new URL(request.url);
  const redirectUri = `${url.origin}/fetch/callback`;

  if (path === '/fetch/login') {
    const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
    const google = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    google.search = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: GOOGLE_SCOPES,
      state,
      access_type: 'offline',
      // Re-consenting makes Google return a fresh refresh token every sign-in.
      prompt: 'consent select_account',
    });
    return redirect(google, [setCookie(STATE_COOKIE, state, 600)]);
  }

  if (path === '/fetch/callback') {
    const state = url.searchParams.get('state');
    const code = url.searchParams.get('code');
    if (!code || !state || state !== cookie(request, STATE_COOKIE)) {
      return new Response('Invalid OAuth state', { status: 400 });
    }
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    if (!res.ok) return new Response('Google sign-in failed', { status: 502 });
    // The ID token came straight from Google over TLS, so its claims can be trusted without
    // checking the signature.
    const { id_token, refresh_token } = await res.json();
    const claims = JSON.parse(atob(id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (!claims.email_verified || claims.email !== env.ALLOWED_EMAIL) {
      return new Response('This account is not allowed.', { status: 403 });
    }
    const session = await sealSession(env, {
      email: claims.email,
      exp: Math.floor(Date.now() / 1000) + SESSION_TTL,
      refreshToken: refresh_token,
    });
    return redirect('/fetch', [setCookie(COOKIE, session, SESSION_TTL), setCookie(STATE_COOKIE, '', 0)]);
  }

  if (path === '/fetch/api/gmail') {
    const session = await readSession(request, env);
    if (!session) return Response.json({ error: 'Not signed in' }, { status: 401 });
    const token = await googleAccessToken(env, session);
    if (!token) return Response.json({ error: 'Gmail not connected' }, { status: 409 });
    const profile = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
      headers: { Authorization: `Bearer ${token}` },
    });
    return Response.json(await profile.json(), { status: profile.status });
  }

  if (path === '/fetch/logout') {
    return redirect('/', [setCookie(COOKIE, '', 0)]);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/$/, '');
    if (path === '/space-town' || path.startsWith('/space-town/')) {
      const upstream = new URL(origin);
      upstream.pathname = url.pathname.slice('/space-town'.length);
      upstream.search = url.search;
      return proxy(request, upstream);
    }
    if (path.startsWith('/fetch/')) {
      const response = await handleAuth(request, env, path);
      if (response) return response;
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    for (const [route, game] of games) {
      if (path === `${route}/download${route}-launcher.exe`) {
        return proxy(request, `${origin}:${game.port}${route}-launcher-windows-amd64.exe`, game.title);
      }
    }
    // A trailing slash puts the tracker landing page inside its service worker scope.
    if (url.pathname === '/alcohol-tracker') {
      url.pathname += '/';
      return Response.redirect(url, 308);
    }
    let fetchUser;
    if (path === '/fetch') {
      fetchUser = (await readSession(request, env))?.email;
      if (!fetchUser) return Response.redirect(new URL('/fetch/login', url), 302);
    }
    const tracker = /^\/alcohol-tracker(?:\/session\/[^/]+(?:\/add)?)?$/.test(path);
    const title = tracker ? 'Alcohol Tracker' : fetchUser ? 'Fetch' : games.get(path)?.title;
    if (path && !title) return new Response('Page not found', { status: 404 });
    url.pathname = '/index.html';
    const shell = await env.ASSETS.fetch(new Request(url, { method: request.method }));
    const html = new HTMLRewriter().on('title', {
      element(el) { el.setInnerContent(title ?? 'Alextools'); },
    });
    if (games.has(path)) html.on('head', {
      element(el) {
        el.append(`<meta name="description" content="Download ${title} for macOS and Windows">`, { html: true });
      },
    });
    if (tracker) html.on('head', {
      element(el) {
        el.append('<link rel="manifest" href="/alcohol-tracker/manifest.webmanifest"><link rel="apple-touch-icon" href="/alcohol-tracker/icon-180.png"><meta name="theme-color" content="#ffffff"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Drinks"><meta name="description" content="Log drinks and estimate blood alcohol content over time">', { html: true });
      },
    });
    if (fetchUser) html.on('head', {
      element(el) { el.append(`<meta name="fetch-user" content="${fetchUser}"><link rel="icon" href="/fetch/favicon.svg" type="image/svg+xml">`, { html: true }); },
    });
    const response = html.transform(shell);
    if (fetchUser) {
      const private_ = new Response(response.body, response);
      private_.headers.set('Cache-Control', 'private, no-store');
      return private_;
    }
    return response;
  },
};
