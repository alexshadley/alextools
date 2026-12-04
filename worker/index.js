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
    const tracker = /^\/alcohol-tracker(?:\/session\/[^/]+(?:\/add)?)?$/.test(path);
    const title = tracker ? 'Alcohol Tracker' : games.get(path)?.title;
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
    return html.transform(shell);
  },
};
