import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { createAuthApp } from "./auth-api.mjs";

function buildApp() {
  const keys = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" }
  });

  return createAuthApp({
    privateKeyPem: keys.privateKey,
    publicKeyPem: keys.publicKey
  });
}

async function startFlow(app, provider, options = {}) {
  const response = await app.inject({
    method: "GET",
    path: `/auth/${provider}/start`,
    query: options.query || {},
    headers: options.headers || {},
    cookies: options.cookies || {}
  });

  assert.equal(response.status, options.expectedStatus || 200);
  return response;
}

async function callbackFlow(app, provider, params, options = {}) {
  return app.inject({
    method: "GET",
    path: `/auth/${provider}/callback`,
    query: params,
    headers: options.headers || {},
    cookies: options.cookies || {}
  });
}

test("SR-01: linked identity takes precedence and signs in linked user", async () => {
  const app = buildApp();
  const linkedUser = app.debug.createUser({ email: "linked@example.com", emailVerified: true });
  app.debug.linkProvider("github", "gh-linked", linkedUser.id);
  app.debug.providers.github.registerCode("code-linked", {
    sub: "gh-linked",
    email: "other@example.com",
    emailVerified: true
  });

  const start = await startFlow(app, "github");
  const callback = await callbackFlow(app, "github", {
    code: "code-linked",
    state: start.body.state,
    nonce: start.body.nonce
  });

  assert.equal(callback.status, 200);
  assert.equal(callback.body.result, "SIGNED_IN");
  const claims = app.verifyAccessToken(callback.body.accessToken);
  assert.equal(claims.sub, linkedUser.id);
  assert.equal(app.debug.store.users.size, 1);
});

test("SR-02: unauthenticated callback does not auto-link existing verified-email local user", async () => {
  const app = buildApp();
  app.debug.createUser({ email: "same@example.com", emailVerified: true });
  app.debug.providers.google.registerCode("code-verified-match", {
    sub: "google-sub-1",
    email: "same@example.com",
    emailVerified: true
  });

  const start = await startFlow(app, "google");
  const callback = await callbackFlow(app, "google", {
    code: "code-verified-match",
    state: start.body.state,
    nonce: start.body.nonce
  });

  assert.equal(callback.status, 409);
  assert.equal(callback.body.error, "LINK_REQUIRED");
  assert.equal(app.debug.store.providerLinks.size, 0);
});

test("SR-03: explicit account linking requires authenticated user and succeeds when authenticated", async () => {
  const app = buildApp();
  const user = app.debug.createUser({ email: "owner@example.com", emailVerified: true });
  const accessToken = app.debug.issueAccessToken(user.id);

  const unauthenticatedStart = await app.inject({
    method: "GET",
    path: "/auth/github/start",
    query: { intent: "link" }
  });
  assert.equal(unauthenticatedStart.status, 401);

  app.debug.providers.github.registerCode("code-link", {
    sub: "github-link-sub",
    email: "owner@example.com",
    emailVerified: true
  });

  const linkStart = await startFlow(app, "github", {
    query: { intent: "link" },
    headers: { authorization: `Bearer ${accessToken}` }
  });

  const callback = await callbackFlow(app, "github", {
    code: "code-link",
    state: linkStart.body.state,
    nonce: linkStart.body.nonce
  });

  assert.equal(callback.status, 200);
  assert.equal(callback.body.result, "LINKED");
  assert.equal(app.debug.store.getProviderLink("github", "github-link-sub"), user.id);
});

test("SR-04: explicit linking fails on provider ownership conflict", async () => {
  const app = buildApp();
  const owner = app.debug.createUser({ email: "owner@example.com", emailVerified: true });
  const challenger = app.debug.createUser({ email: "other@example.com", emailVerified: true });
  app.debug.linkProvider("google", "google-sub-existing", owner.id);
  app.debug.providers.google.registerCode("code-conflict", {
    sub: "google-sub-existing",
    email: "owner@example.com",
    emailVerified: true
  });

  const challengerAccess = app.debug.issueAccessToken(challenger.id);
  const linkStart = await startFlow(app, "google", {
    query: { intent: "link" },
    headers: { authorization: `Bearer ${challengerAccess}` }
  });

  const callback = await callbackFlow(app, "google", {
    code: "code-conflict",
    state: linkStart.body.state,
    nonce: linkStart.body.nonce
  });

  assert.equal(callback.status, 409);
  assert.equal(callback.body.error, "LINK_CONFLICT");
  assert.equal(app.debug.store.getProviderLink("google", "google-sub-existing"), owner.id);
});

test("SR-05/06/07: refresh rotation allows one grace retry then detects replay and revokes family", async () => {
  const app = buildApp();
  const user = app.debug.createUser({ email: "refresh@example.com", emailVerified: true });
  const session = app.debug.createRefreshSession(user.id);

  const rotate1 = await app.inject({
    method: "POST",
    path: "/auth/refresh",
    cookies: {
      refresh_token: session.refreshToken
    }
  });
  assert.equal(rotate1.status, 200);
  const jar1 = app.debug.cookieJarFromSetCookies(rotate1.setCookies);
  const rotatedToken = jar1.refresh_token;
  assert.notEqual(rotatedToken, session.refreshToken);

  const retryGrace = await app.inject({
    method: "POST",
    path: "/auth/refresh",
    cookies: {
      refresh_token: session.refreshToken,
      csrf_token: jar1.csrf_token
    }
  });
  assert.equal(retryGrace.status, 200);
  const jarGrace = app.debug.cookieJarFromSetCookies(retryGrace.setCookies);
  assert.equal(jarGrace.refresh_token, rotatedToken);

  const replay = await app.inject({
    method: "POST",
    path: "/auth/refresh",
    cookies: {
      refresh_token: session.refreshToken,
      csrf_token: jar1.csrf_token
    }
  });
  assert.equal(replay.status, 401);
  assert.equal(replay.body.error, "REPLAY_DETECTED");

  const postRevoke = await app.inject({
    method: "POST",
    path: "/auth/refresh",
    cookies: {
      refresh_token: rotatedToken,
      csrf_token: jar1.csrf_token
    }
  });
  assert.equal(postRevoke.status, 401);
});

test("SR-08: replay-triggered family revocation propagates to sibling sessions", async () => {
  const app = buildApp();
  const user = app.debug.createUser({ email: "family@example.com", emailVerified: true });
  const familyId = "family-1";
  const firstSession = app.debug.createRefreshSession(user.id, familyId);
  const secondSession = app.debug.createRefreshSession(user.id, familyId);

  const rotate = await app.inject({
    method: "POST",
    path: "/auth/refresh",
    cookies: { refresh_token: firstSession.refreshToken }
  });
  assert.equal(rotate.status, 200);

  await app.inject({
    method: "POST",
    path: "/auth/refresh",
    cookies: { refresh_token: firstSession.refreshToken }
  });

  const replay = await app.inject({
    method: "POST",
    path: "/auth/refresh",
    cookies: { refresh_token: firstSession.refreshToken }
  });
  assert.equal(replay.status, 401);

  const siblingRefresh = await app.inject({
    method: "POST",
    path: "/auth/refresh",
    cookies: { refresh_token: secondSession.refreshToken }
  });
  assert.equal(siblingRefresh.status, 401);
});

test("SR-09: CSRF double-submit rejects missing/mismatched token and accepts valid pair", async () => {
  const app = buildApp();
  const user = app.debug.createUser({ email: "csrf@example.com", emailVerified: true });
  const accessToken = app.debug.issueAccessToken(user.id);

  const missing = await app.inject({
    method: "POST",
    path: "/account/profile",
    cookies: {
      access_token: accessToken
    },
    body: {
      displayName: "No CSRF"
    }
  });
  assert.equal(missing.status, 403);

  const mismatch = await app.inject({
    method: "POST",
    path: "/account/profile",
    cookies: {
      access_token: accessToken,
      csrf_token: "cookie-token"
    },
    headers: {
      "x-csrf-token": "other-token"
    },
    body: {
      displayName: "Mismatch"
    }
  });
  assert.equal(mismatch.status, 403);

  const accepted = await app.inject({
    method: "POST",
    path: "/account/profile",
    cookies: {
      access_token: accessToken,
      csrf_token: "token-123"
    },
    headers: {
      "x-csrf-token": "token-123"
    },
    body: {
      displayName: "Valid"
    }
  });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.user.displayName, "Valid");
});

test("SR-10: RS256-issued access token verifies and contains required claims", () => {
  const app = buildApp();
  const user = app.debug.createUser({ email: "jwt@example.com", emailVerified: true });
  const token = app.debug.issueAccessToken(user.id, true);
  const claims = app.verifyAccessToken(token);

  assert.equal(claims.sub, user.id);
  assert.equal(claims.restricted, true);
  assert.ok(claims.exp > claims.iat);
  assert.ok(claims.jti);
});

test("SR-11/SR-12: auth errors are non-enumerating and callback enforces state/nonce validation", async () => {
  const app = buildApp();
  app.debug.providers.github.registerCode("code-auth-fail", {
    sub: "subject-auth-fail",
    email: "fail@example.com",
    emailVerified: true
  });

  const start = await startFlow(app, "github");

  const invalidState = await callbackFlow(app, "github", {
    code: "code-auth-fail",
    state: "bad-state",
    nonce: start.body.nonce
  });
  assert.equal(invalidState.status, 401);
  assert.equal(invalidState.body.message, "Authentication failed");

  const invalidNonce = await callbackFlow(app, "github", {
    code: "code-auth-fail",
    state: start.body.state,
    nonce: "bad-nonce"
  });
  assert.equal(invalidNonce.status, 401);
  assert.equal(invalidNonce.body.message, "Authentication failed");
});
