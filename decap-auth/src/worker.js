/**
 * Tiny GitHub OAuth proxy for Decap CMS, deployable to Cloudflare Workers.
 *
 * GitHub's OAuth token exchange needs a client secret, so it cannot happen in
 * the browser on a static GitHub Pages site. This worker handles:
 *   GET /auth      -> redirect to GitHub (keeps the `state` in an HttpOnly cookie)
 *   GET /callback  -> exchange the code, then hand the token to Decap's popup
 *
 * Required Worker secrets:
 *   GITHUB_CLIENT_ID
 *   GITHUB_CLIENT_SECRET
 *
 * Optional plaintext variables (wrangler.toml):
 *   ALLOWED_SITE_IDS  comma-separated hostnames allowed to use this proxy,
 *                     default "wibby-web.github.io"
 *   ALLOWED_ORIGINS   comma-separated browser origins allowed to receive the
 *                     token, default includes production and localhost:4321
 */

const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const OAUTH_COOKIE = 'decap_oauth';
const COOKIE_PATH = '/callback';

const getAllowedSiteIds = (env) =>
  (env.ALLOWED_SITE_IDS || 'wibby-web.github.io')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);

const getAllowedOrigins = (env) =>
  (env.ALLOWED_ORIGINS ||
    'https://wibby-web.github.io,http://localhost:4321,http://127.0.0.1:4321')
    .split(',')
    .map((value) => value.trim().replace(/\/$/, ''))
    .filter(Boolean);

const jsonForScript = (value) =>
  JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');

const htmlResponse = (body, status = 200, headers = {}) =>
  new Response(body, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      ...headers,
    },
  });

const clearCookieHeader = () =>
  `${OAUTH_COOKIE}=deleted; HttpOnly; Secure; SameSite=Lax; Path=${COOKIE_PATH}; Max-Age=0`;

/**
 * Popup page implementing Decap CMS's handshake:
 *   1. popup posts "authorizing:github" to the opener (the CMS page)
 *   2. CMS replies with the same message (event.origin identifies the opener)
 *   3. popup checks that opener origin is allowed, then posts
 *      "authorization:github:success:{...}" to it
 *
 * Supporting multiple allowed origins lets GitHub OAuth work both on the
 * deployed site and from `http://localhost:4321` in development.
 */
const authResultPage = ({ env, token, error }) => {
  const message = error
    ? `authorization:github:error:${JSON.stringify({ message: error })}`
    : `authorization:github:success:${JSON.stringify({ token })}`;

  const script = `
(() => {
  var handshake = 'authorizing:github';
  var allowedOrigins = ${jsonForScript(getAllowedOrigins(env))};
  var result = ${jsonForScript(message)};

  function receiveMessage(event) {
    if (event.data !== handshake) return;
    if (allowedOrigins.indexOf(event.origin) === -1) return;
    window.removeEventListener('message', receiveMessage, false);
    if (window.opener) window.opener.postMessage(result, event.origin);
  }

  window.addEventListener('message', receiveMessage, false);
  if (window.opener) window.opener.postMessage(handshake, '*');
})();
`;

  return htmlResponse(
    `<!doctype html><html><body><p>Authorizing Decap CMS...</p><script>${script}</script></body></html>`,
    200,
    { 'Set-Cookie': clearCookieHeader() },
  );
};

const handleAuth = (url, env) => {
  const provider = url.searchParams.get('provider');
  if (provider && provider !== 'github') {
    return new Response('Unsupported provider', { status: 400 });
  }

  const siteId = url.searchParams.get('site_id') || '';
  if (!getAllowedSiteIds(env).includes(siteId)) {
    return new Response('This site is not allowed to use this OAuth proxy.', { status: 403 });
  }

  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
    return new Response('OAuth proxy is not configured (missing GitHub credentials).', {
      status: 500,
    });
  }

  const state = crypto.randomUUID().replaceAll('-', '');
  const redirectUri = new URL('/callback', url).toString();

  const params = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID,
    redirect_uri: redirectUri,
    scope: 'public_repo,user',
    state,
    allow_signup: 'true',
  });

  const cookie =
    `${OAUTH_COOKIE}=${state}; HttpOnly; Secure; SameSite=Lax; ` +
    `Path=${COOKIE_PATH}; Max-Age=600`;

  return new Response(null, {
    status: 302,
    headers: {
      Location: `${GITHUB_AUTHORIZE_URL}?${params.toString()}`,
      'Set-Cookie': cookie,
      'Cache-Control': 'no-store',
    },
  });
};

const handleCallback = async (request, url, env) => {
  const cookieHeader = request.headers.get('Cookie') || '';
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${OAUTH_COOKIE}=([^;]+)`));
  const savedState = match ? decodeURIComponent(match[1]) : null;

  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');

  if (!savedState || !state || savedState !== state) {
    return htmlResponse('Invalid or expired OAuth state. Please close this window and try again.', 400, {
      'Set-Cookie': clearCookieHeader(),
    });
  }

  if (!code) {
    return authResultPage({ env, error: 'Missing authorization code' });
  }

  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
    return authResultPage({
      env,
      error: 'OAuth proxy is not configured (missing GitHub credentials)',
    });
  }

  let tokenResponse;
  try {
    tokenResponse = await fetch(GITHUB_TOKEN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': 'decap-oauth-worker',
      },
      body: JSON.stringify({
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: new URL('/callback', url).toString(),
      }),
    });
  } catch {
    return authResultPage({ env, error: 'Failed to contact GitHub' });
  }

  let data = null;
  try {
    data = await tokenResponse.json();
  } catch {
    data = null;
  }

  if (!tokenResponse.ok || !data || !data.access_token) {
    const detail = data?.error_description || data?.error || `GitHub token exchange failed (${tokenResponse.status})`;
    return authResultPage({ env, error: detail });
  }

  return authResultPage({ env, token: data.access_token });
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/auth') {
      return handleAuth(url, env);
    }

    if (request.method === 'GET' && url.pathname === '/callback') {
      return handleCallback(request, url, env);
    }

    if (request.method === 'GET' && url.pathname === '/') {
      return htmlResponse('<!doctype html><title>Decap OAuth proxy</title><p>Decap OAuth proxy is running.</p>');
    }

    return new Response('Not found', { status: 404 });
  },
};
