import crypto from "node:crypto";

const ACCESS_TTL_SEC = 15 * 60;
const REFRESH_IDLE_TTL_SEC = 7 * 24 * 60 * 60;
const REFRESH_ABSOLUTE_TTL_SEC = 30 * 24 * 60 * 60;
const OAUTH_STATE_TTL_SEC = 10 * 60;
const LINK_INTENT_TTL_SEC = 10 * 60;
const REFRESH_GRACE_SEC = 5;

function base64UrlEncode(value) {
  const buffer = Buffer.isBuffer(value) ? value : Buffer.from(String(value));
  return buffer
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function base64UrlDecode(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padding = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  return Buffer.from(`${normalized}${padding}`, "base64");
}

function randomToken(byteLength = 24) {
  return base64UrlEncode(crypto.randomBytes(byteLength));
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function pkceChallenge(verifier) {
  return base64UrlEncode(crypto.createHash("sha256").update(verifier).digest());
}

function normalizeEmail(email) {
  if (!email) {
    return "";
  }
  return email.trim().toLowerCase();
}

function parseCookieHeader(cookieHeader = "") {
  const parsed = {};
  for (const part of cookieHeader.split(";")) {
    const segment = part.trim();
    if (!segment) {
      continue;
    }
    const divider = segment.indexOf("=");
    if (divider < 0) {
      continue;
    }
    const key = segment.slice(0, divider).trim();
    const value = segment.slice(divider + 1).trim();
    parsed[key] = decodeURIComponent(value);
  }
  return parsed;
}

function createJwtService({ privateKeyPem, publicKeyPem, issuer = "orchestrator-auth", audience = "orchestrator-client" }) {
  function issueAccessToken({ sub, restricted = false, nowMs = Date.now() }) {
    const iat = Math.floor(nowMs / 1000);
    const exp = iat + ACCESS_TTL_SEC;
    const header = { alg: "RS256", typ: "JWT", kid: "main" };
    const payload = {
      iss: issuer,
      aud: audience,
      sub,
      iat,
      exp,
      jti: randomToken(16),
      restricted
    };

    const headerEncoded = base64UrlEncode(JSON.stringify(header));
    const payloadEncoded = base64UrlEncode(JSON.stringify(payload));
    const signingInput = `${headerEncoded}.${payloadEncoded}`;
    const signer = crypto.createSign("RSA-SHA256");
    signer.update(signingInput);
    signer.end();
    const signature = signer.sign(privateKeyPem);

    return `${signingInput}.${base64UrlEncode(signature)}`;
  }

  function verifyAccessToken(token, nowMs = Date.now()) {
    const parts = token.split(".");
    if (parts.length !== 3) {
      throw new Error("invalid_token");
    }

    const [headerEncoded, payloadEncoded, signatureEncoded] = parts;
    const signingInput = `${headerEncoded}.${payloadEncoded}`;
    const verifier = crypto.createVerify("RSA-SHA256");
    verifier.update(signingInput);
    verifier.end();
    const signature = base64UrlDecode(signatureEncoded);
    const valid = verifier.verify(publicKeyPem, signature);
    if (!valid) {
      throw new Error("invalid_signature");
    }

    const payload = JSON.parse(base64UrlDecode(payloadEncoded).toString("utf8"));
    const nowSec = Math.floor(nowMs / 1000);
    if (!payload.exp || payload.exp <= nowSec) {
      throw new Error("token_expired");
    }
    if (payload.iss !== issuer || payload.aud !== audience) {
      throw new Error("invalid_claims");
    }

    return payload;
  }

  return {
    issueAccessToken,
    verifyAccessToken
  };
}

function createMockProvider(name) {
  const codeMap = new Map();

  return {
    name,
    registerCode(code, profile) {
      codeMap.set(code, { ...profile });
    },
    getRegisteredCodeCount() {
      return codeMap.size;
    },
    buildAuthorizationUrl({ state, nonce, codeChallenge }) {
      const params = new URLSearchParams({
        client_id: `${name}-client-id`,
        response_type: "code",
        scope: "openid email profile",
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: "S256"
      });
      return `https://mock.${name}.local/oauth/authorize?${params.toString()}`;
    },
    exchangeCode(code) {
      const profile = codeMap.get(code);
      if (!profile) {
        throw new Error("invalid_grant");
      }
      return { ...profile };
    }
  };
}

function createStore() {
  const users = new Map();
  const emailToUserId = new Map();
  const providerLinks = new Map();
  const oauthState = new Map();
  const sessions = new Map();
  const familyToSessionIds = new Map();
  const sessionLocks = new Map();

  function createUser({ email = null, emailVerified = false }) {
    const id = randomToken(12);
    const user = {
      id,
      email,
      emailVerified,
      displayName: null,
      createdAt: Date.now()
    };
    users.set(id, user);
    const normalized = normalizeEmail(email);
    if (normalized) {
      emailToUserId.set(normalized, id);
    }
    return user;
  }

  function upsertProviderLink(provider, subject, userId) {
    providerLinks.set(`${provider}:${subject}`, userId);
  }

  function getProviderLink(provider, subject) {
    return providerLinks.get(`${provider}:${subject}`) || null;
  }

  function getUserById(userId) {
    return users.get(userId) || null;
  }

  function findUserByEmail(email) {
    const normalized = normalizeEmail(email);
    if (!normalized) {
      return null;
    }
    const userId = emailToUserId.get(normalized);
    return userId ? users.get(userId) || null : null;
  }

  function saveOauthState(stateKey, data) {
    oauthState.set(stateKey, data);
  }

  function consumeOauthState(stateKey) {
    const data = oauthState.get(stateKey) || null;
    if (data) {
      oauthState.delete(stateKey);
    }
    return data;
  }

  function putSession(session) {
    sessions.set(session.sessionId, session);
    if (!familyToSessionIds.has(session.familyId)) {
      familyToSessionIds.set(session.familyId, new Set());
    }
    familyToSessionIds.get(session.familyId).add(session.sessionId);
  }

  function getSession(sessionId) {
    return sessions.get(sessionId) || null;
  }

  function listFamilySessions(familyId) {
    const ids = familyToSessionIds.get(familyId);
    if (!ids) {
      return [];
    }
    return Array.from(ids).map((sessionId) => sessions.get(sessionId)).filter(Boolean);
  }

  function withSessionLock(sessionId, fn) {
    const prior = sessionLocks.get(sessionId) || Promise.resolve();
    const current = prior.then(fn, fn);
    sessionLocks.set(sessionId, current.catch(() => {}));
    return current;
  }

  return {
    createUser,
    upsertProviderLink,
    getProviderLink,
    getUserById,
    findUserByEmail,
    saveOauthState,
    consumeOauthState,
    putSession,
    getSession,
    listFamilySessions,
    withSessionLock,
    // debug helpers
    users,
    sessions,
    providerLinks
  };
}

function toHttpError(status, code, message = "Authentication failed") {
  return { ok: false, status, body: { error: code, message } };
}

function makeCookie(name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  if (options.path) {
    parts.push(`Path=${options.path}`);
  }
  if (options.httpOnly) {
    parts.push("HttpOnly");
  }
  if (options.secure) {
    parts.push("Secure");
  }
  if (options.sameSite) {
    parts.push(`SameSite=${options.sameSite}`);
  }
  if (typeof options.maxAge === "number") {
    parts.push(`Max-Age=${Math.floor(options.maxAge)}`);
  }
  return parts.join("; ");
}

export function createAuthApp({ providers = {}, privateKeyPem, publicKeyPem, now = () => Date.now() } = {}) {
  if (!privateKeyPem || !publicKeyPem) {
    const keys = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" }
    });
    privateKeyPem = keys.privateKey;
    publicKeyPem = keys.publicKey;
  }

  const jwt = createJwtService({ privateKeyPem, publicKeyPem });
  const store = createStore();
  const providerMap = {
    github: providers.github || createMockProvider("github"),
    google: providers.google || createMockProvider("google")
  };

  function setCookies(baseCookies, response) {
    if (!response.setCookies) {
      response.setCookies = [];
    }
    response.setCookies.push(...baseCookies);
    return response;
  }

  function parseAuthToken(headers, cookies) {
    const authorization = headers.authorization || "";
    if (authorization.startsWith("Bearer ")) {
      return authorization.slice("Bearer ".length);
    }
    return cookies.access_token || "";
  }

  function requireAuthenticatedUser(headers, cookies) {
    try {
      const token = parseAuthToken(headers, cookies);
      if (!token) {
        return null;
      }
      const claims = jwt.verifyAccessToken(token, now());
      return store.getUserById(claims.sub);
    } catch {
      return null;
    }
  }

  function createRefreshSession(userId, familyId = null) {
    const sessionId = randomToken(16);
    const secret = randomToken(24);
    const activeFamilyId = familyId || randomToken(12);
    const createdAt = now();
    const session = {
      sessionId,
      familyId: activeFamilyId,
      userId,
      currentHash: sha256(secret),
      previousHash: null,
      previousValidUntil: 0,
      previousRetryConsumed: false,
      lastIssuedRefreshToken: `${sessionId}.${secret}`,
      expiresAt: createdAt + REFRESH_IDLE_TTL_SEC * 1000,
      absoluteExpiresAt: createdAt + REFRESH_ABSOLUTE_TTL_SEC * 1000,
      revokedAt: null,
      version: 1
    };
    store.putSession(session);
    return { session, refreshToken: `${sessionId}.${secret}` };
  }

  function revokeFamily(familyId) {
    const revokedAt = now();
    for (const session of store.listFamilySessions(familyId)) {
      session.revokedAt = revokedAt;
    }
  }

  async function rotateRefreshToken(presentedToken) {
    const [sessionId, secret] = (presentedToken || "").split(".");
    if (!sessionId || !secret) {
      return toHttpError(401, "INVALID_REFRESH_TOKEN");
    }

    const tryRotate = async (attempt) => {
      return store.withSessionLock(sessionId, () => {
        const session = store.getSession(sessionId);
        const nowMs = now();
        if (!session || session.revokedAt || session.expiresAt <= nowMs || session.absoluteExpiresAt <= nowMs) {
          return toHttpError(401, "INVALID_REFRESH_TOKEN");
        }

        const presentedHash = sha256(secret);
        if (presentedHash === session.currentHash) {
          const loadedVersion = session.version;
          if (session.version !== loadedVersion) {
            if (attempt === 0) {
              return { retry: true };
            }
            return toHttpError(409, "REFRESH_RETRY", "Refresh conflict, retry once");
          }

          const newSecret = randomToken(24);
          session.previousHash = session.currentHash;
          session.previousValidUntil = nowMs + REFRESH_GRACE_SEC * 1000;
          session.previousRetryConsumed = false;
          session.currentHash = sha256(newSecret);
          session.lastIssuedRefreshToken = `${sessionId}.${newSecret}`;
          session.expiresAt = nowMs + REFRESH_IDLE_TTL_SEC * 1000;
          session.version += 1;

          return {
            ok: true,
            status: 200,
            session,
            refreshToken: session.lastIssuedRefreshToken,
            replayDetected: false
          };
        }

        if (presentedHash === session.previousHash && nowMs <= session.previousValidUntil && !session.previousRetryConsumed) {
          session.previousRetryConsumed = true;
          return {
            ok: true,
            status: 200,
            session,
            refreshToken: session.lastIssuedRefreshToken,
            replayDetected: false
          };
        }

        if (
          presentedHash === session.previousHash &&
          (nowMs > session.previousValidUntil || session.previousRetryConsumed)
        ) {
          revokeFamily(session.familyId);
          return toHttpError(401, "REPLAY_DETECTED");
        }

        return toHttpError(401, "INVALID_REFRESH_TOKEN");
      });
    };

    let response = await tryRotate(0);
    if (response && response.retry) {
      response = await tryRotate(1);
    }
    return response;
  }

  function makeAuthCookies({ accessToken, refreshToken, csrfToken }) {
    return [
      makeCookie("access_token", accessToken, {
        path: "/",
        httpOnly: true,
        secure: true,
        sameSite: "Lax",
        maxAge: ACCESS_TTL_SEC
      }),
      makeCookie("refresh_token", refreshToken, {
        path: "/auth",
        httpOnly: true,
        secure: true,
        sameSite: "Lax",
        maxAge: REFRESH_ABSOLUTE_TTL_SEC
      }),
      makeCookie("csrf_token", csrfToken, {
        path: "/",
        secure: true,
        sameSite: "Lax",
        maxAge: REFRESH_IDLE_TTL_SEC
      })
    ];
  }

  function issueUserTokens(user, { restricted = false, existingFamilyId = null } = {}) {
    const accessToken = jwt.issueAccessToken({ sub: user.id, restricted, nowMs: now() });
    const { session, refreshToken } = createRefreshSession(user.id, existingFamilyId);
    const csrfToken = randomToken(18);

    return {
      session,
      accessToken,
      refreshToken,
      csrfToken,
      restricted
    };
  }

  async function handle(request) {
    const method = (request.method || "GET").toUpperCase();
    const path = request.path || "/";
    const query = request.query || {};
    const headers = Object.fromEntries(
      Object.entries(request.headers || {}).map(([k, v]) => [k.toLowerCase(), v])
    );
    const body = request.body || {};
    const cookies = {
      ...parseCookieHeader(headers.cookie || ""),
      ...(request.cookies || {})
    };

    const segments = path.split("/").filter(Boolean);

    if (method === "GET" && segments.length === 3 && segments[0] === "auth" && segments[2] === "start") {
      const providerName = segments[1];
      const provider = providerMap[providerName];
      if (!provider) {
        return toHttpError(404, "PROVIDER_NOT_FOUND");
      }

      const intent = query.intent === "link" ? "link" : "login";
      let linkUser = null;
      if (intent === "link") {
        linkUser = requireAuthenticatedUser(headers, cookies);
        if (!linkUser) {
          return toHttpError(401, "AUTH_REQUIRED");
        }
      }

      const state = randomToken(18);
      const nonce = randomToken(18);
      const codeVerifier = randomToken(32);
      const codeChallenge = pkceChallenge(codeVerifier);
      const ttlSec = intent === "link" ? LINK_INTENT_TTL_SEC : OAUTH_STATE_TTL_SEC;

      store.saveOauthState(state, {
        provider: providerName,
        state,
        nonce,
        codeVerifier,
        expiresAt: now() + ttlSec * 1000,
        intent,
        userId: linkUser ? linkUser.id : null
      });

      return {
        ok: true,
        status: 200,
        body: {
          authorizationUrl: provider.buildAuthorizationUrl({ state, nonce, codeChallenge }),
          state,
          nonce,
          intent
        }
      };
    }

    if (method === "GET" && segments.length === 3 && segments[0] === "auth" && segments[2] === "callback") {
      const providerName = segments[1];
      const provider = providerMap[providerName];
      if (!provider) {
        return toHttpError(404, "PROVIDER_NOT_FOUND");
      }

      const stateRecord = store.consumeOauthState(query.state || "");
      if (!stateRecord || stateRecord.provider !== providerName || stateRecord.expiresAt <= now()) {
        return toHttpError(401, "AUTH_FAILED");
      }

      if (!query.nonce || query.nonce !== stateRecord.nonce) {
        return toHttpError(401, "AUTH_FAILED");
      }

      let profile;
      try {
        profile = provider.exchangeCode(query.code || "", stateRecord.codeVerifier);
      } catch {
        return toHttpError(401, "AUTH_FAILED");
      }

      const providerSubject = `${profile.sub || ""}`;
      if (!providerSubject) {
        return toHttpError(401, "AUTH_FAILED");
      }

      const linkedUserId = store.getProviderLink(providerName, providerSubject);
      const email = normalizeEmail(profile.email || "");
      const emailVerified = Boolean(profile.emailVerified);

      if (stateRecord.intent === "link") {
        const authUser = stateRecord.userId ? store.getUserById(stateRecord.userId) : null;
        if (!authUser) {
          return toHttpError(401, "AUTH_FAILED");
        }

        if (linkedUserId && linkedUserId === authUser.id) {
          return {
            ok: true,
            status: 200,
            body: {
              result: "LINK_ALREADY_PRESENT"
            }
          };
        }

        if (linkedUserId && linkedUserId !== authUser.id) {
          return toHttpError(409, "LINK_CONFLICT", "Authentication failed");
        }

        store.upsertProviderLink(providerName, providerSubject, authUser.id);
        return {
          ok: true,
          status: 200,
          body: {
            result: "LINKED"
          }
        };
      }

      if (linkedUserId) {
        const linkedUser = store.getUserById(linkedUserId);
        if (!linkedUser) {
          return toHttpError(401, "AUTH_FAILED");
        }

        const tokenBundle = issueUserTokens(linkedUser);
        return setCookies(makeAuthCookies(tokenBundle), {
          ok: true,
          status: 200,
          body: {
            result: "SIGNED_IN",
            accessToken: tokenBundle.accessToken,
            restricted: false
          }
        });
      }

      const existingUserByEmail = email ? store.findUserByEmail(email) : null;
      if (existingUserByEmail && emailVerified) {
        return toHttpError(409, "LINK_REQUIRED", "Authentication failed");
      }

      if (existingUserByEmail && !emailVerified) {
        return toHttpError(422, "CANNOT_RESOLVE_IDENTITY", "Authentication failed");
      }

      const user = store.createUser({ email: email || null, emailVerified });
      store.upsertProviderLink(providerName, providerSubject, user.id);
      const restricted = !email || !emailVerified;
      const tokenBundle = issueUserTokens(user, { restricted });

      return setCookies(makeAuthCookies(tokenBundle), {
        ok: true,
        status: 201,
        body: {
          result: "USER_CREATED",
          accessToken: tokenBundle.accessToken,
          restricted
        }
      });
    }

    if (method === "POST" && path === "/auth/refresh") {
      const presented = cookies.refresh_token || body.refreshToken || "";
      const refreshed = await rotateRefreshToken(presented);
      if (!refreshed.ok) {
        return refreshed;
      }

      const user = store.getUserById(refreshed.session.userId);
      if (!user) {
        return toHttpError(401, "AUTH_FAILED");
      }

      const accessToken = jwt.issueAccessToken({ sub: user.id, restricted: false, nowMs: now() });
      const csrfToken = cookies.csrf_token || randomToken(18);
      return setCookies(
        [
          makeCookie("access_token", accessToken, {
            path: "/",
            httpOnly: true,
            secure: true,
            sameSite: "Lax",
            maxAge: ACCESS_TTL_SEC
          }),
          makeCookie("refresh_token", refreshed.refreshToken, {
            path: "/auth",
            httpOnly: true,
            secure: true,
            sameSite: "Lax",
            maxAge: REFRESH_ABSOLUTE_TTL_SEC
          }),
          makeCookie("csrf_token", csrfToken, {
            path: "/",
            secure: true,
            sameSite: "Lax",
            maxAge: REFRESH_IDLE_TTL_SEC
          })
        ],
        {
          ok: true,
          status: 200,
          body: {
            result: "REFRESHED",
            accessToken
          }
        }
      );
    }

    if (method === "POST" && path === "/account/profile") {
      let claims;
      try {
        const token = parseAuthToken(headers, cookies);
        if (!token) {
          return toHttpError(401, "AUTH_REQUIRED");
        }
        claims = jwt.verifyAccessToken(token, now());
      } catch {
        return toHttpError(401, "AUTH_REQUIRED");
      }

      const csrfCookie = cookies.csrf_token || "";
      const csrfHeader = headers["x-csrf-token"] || "";
      if (!csrfCookie || !csrfHeader || csrfCookie !== csrfHeader) {
        return toHttpError(403, "CSRF_INVALID", "Request rejected");
      }

      const user = store.getUserById(claims.sub);
      if (!user) {
        return toHttpError(401, "AUTH_REQUIRED");
      }

      user.displayName = String(body.displayName || "").trim() || user.displayName;
      return {
        ok: true,
        status: 200,
        body: {
          result: "PROFILE_UPDATED",
          user: {
            id: user.id,
            displayName: user.displayName
          }
        }
      };
    }

    if (method === "POST" && path === "/auth/logout") {
      const refresh = cookies.refresh_token || "";
      const [sessionId] = refresh.split(".");
      const session = sessionId ? store.getSession(sessionId) : null;
      if (session) {
        revokeFamily(session.familyId);
      }
      return setCookies(
        [
          makeCookie("access_token", "", { path: "/", maxAge: 0, httpOnly: true, secure: true, sameSite: "Lax" }),
          makeCookie("refresh_token", "", {
            path: "/auth",
            maxAge: 0,
            httpOnly: true,
            secure: true,
            sameSite: "Lax"
          }),
          makeCookie("csrf_token", "", { path: "/", maxAge: 0, secure: true, sameSite: "Lax" })
        ],
        {
          ok: true,
          status: 200,
          body: {
            result: "LOGGED_OUT"
          }
        }
      );
    }

    return toHttpError(404, "NOT_FOUND", "Not found");
  }

  function cookieJarFromSetCookies(setCookies = []) {
    const jar = {};
    for (const cookie of setCookies) {
      const [pair] = cookie.split(";");
      const divider = pair.indexOf("=");
      jar[pair.slice(0, divider)] = decodeURIComponent(pair.slice(divider + 1));
    }
    return jar;
  }

  return {
    inject: handle,
    verifyAccessToken(token) {
      return jwt.verifyAccessToken(token, now());
    },
    debug: {
      store,
      providers: providerMap,
      createUser(input) {
        return store.createUser(input || {});
      },
      linkProvider(provider, subject, userId) {
        store.upsertProviderLink(provider, subject, userId);
      },
      createRefreshSession(userId, familyId = null) {
        return createRefreshSession(userId, familyId);
      },
      issueAccessToken(userId, restricted = false) {
        return jwt.issueAccessToken({ sub: userId, restricted, nowMs: now() });
      },
      cookieJarFromSetCookies
    }
  };
}
