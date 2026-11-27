import {
  COOKIE_NAME,
  OAUTH_STATE_COOKIE,
  SOCIAL_SESSION_MS,
  decodeOAuthState,
} from "@shared/const";
import axios from "axios";
import { parse as parseCookieHeader } from "cookie";
import type { Express, Request, Response } from "express";
import * as db from "../db";
import { getSessionCookieOptions } from "./cookies";
import { sdk } from "./sdk";
import {
  authRedirect,
  buildGithubRedirectUri,
  getSafeOAuthPopupOrigin,
  normalizeGithubIdentity,
  normalizeSocialProvider,
  parseGithubOAuthCallbackUrls,
  resolveSocialProvider,
  socialPopupHtml,
  validatePopupChannelId,
  validateGithubOAuthState,
  validateSocialProvider,
} from "../services/socialAuth";
import type { SocialAuthProvider } from "../services/socialAuth";

const GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
const GITHUB_USER_URL = "https://api.github.com/user";
const GITHUB_EMAILS_URL = "https://api.github.com/user/emails";
const OAUTH_HTTP_TIMEOUT_MS = 10_000;

type OAuthStateWithPopup = ReturnType<typeof decodeOAuthState> & {
  popup?: unknown;
  popupChannelId?: unknown;
};

function getQueryParam(req: Request, key: string): string | undefined {
  const value = req.query[key];
  return typeof value === "string" ? value : undefined;
}

function readState(state: string): OAuthStateWithPopup {
  return decodeOAuthState(state) as OAuthStateWithPopup;
}

function isPopup(state: OAuthStateWithPopup): boolean {
  return state.popup === true;
}

function getPopupChannelId(state: OAuthStateWithPopup): string | null {
  return validatePopupChannelId(state.popupChannelId) ? state.popupChannelId : null;
}

function sendPopup(
  res: Response,
  status: "success" | "failure",
  provider: SocialAuthProvider,
  safeOrigin: string,
  channelId: string,
  httpStatus = 200
) {
  res
    .status(httpStatus)
    .set({
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    })
    .type("html")
    .send(socialPopupHtml(status, provider, safeOrigin, channelId));
}

function safeFailureMessage(res: Response, status: number, message: string) {
  res.status(status).json({ error: message });
}

function sendGithubUnavailable(res: Response) {
  res.status(503).set({
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  }).type("html").send('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Login GitHub indisponível</title><body><h1>O login com GitHub ainda não está disponível</h1><p>Estamos concluindo a configuração. Você pode entrar com Google ou Apple.</p><button id="close" type="button">Fechar esta janela</button><script>document.getElementById("close").addEventListener("click",function(){window.close();});</script></body></html>');
}

async function saveSession(
  req: Request,
  res: Response,
  user: { openId: string; name: string; email: string | null },
  provider: SocialAuthProvider
) {
  await db.upsertUser({
    openId: user.openId,
    name: user.name || null,
    email: user.email,
    loginMethod: provider,
    lastSignedIn: new Date(),
  });

  const storedUser = await db.getUserByOpenId(user.openId);
  if (storedUser) {
    await db.recordAuthEvent({
      userId: storedUser.id,
      provider,
      eventType: "sign_in",
    });
  }

  const sessionToken = await sdk.createSessionToken(user.openId, {
    name: user.name || "",
    expiresInMs: SOCIAL_SESSION_MS,
  });
  const cookieOptions = getSessionCookieOptions(req);
  res.cookie(COOKIE_NAME, sessionToken, {
    ...cookieOptions,
    maxAge: SOCIAL_SESSION_MS,
  });
}

async function completeGithubLogin(
  req: Request,
  res: Response,
  code: string,
  redirectUri: string,
  safeOrigin: string,
  channelId: string
) {
  const clientId = process.env.GITHUB_CLIENT_ID;
  const clientSecret = process.env.GITHUB_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    sendPopup(res, "failure", "github", safeOrigin, channelId, 503);
    return;
  }

  try {
    const tokenResponse = await axios.post<{
      access_token?: unknown;
    }>(
      GITHUB_TOKEN_URL,
      new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
      }).toString(),
      {
        timeout: OAUTH_HTTP_TIMEOUT_MS,
        maxRedirects: 0,
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
      }
    );
    const accessToken = tokenResponse.data?.access_token;
    if (typeof accessToken !== "string" || accessToken.length === 0) {
      sendPopup(res, "failure", "github", safeOrigin, channelId, 502);
      return;
    }

    const authorization = { Authorization: `Bearer ${accessToken}` };
    const apiHeaders = {
      ...authorization,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    };
    const userResponse = await axios.get<unknown>(GITHUB_USER_URL, {
      timeout: OAUTH_HTTP_TIMEOUT_MS,
      maxRedirects: 0,
      headers: apiHeaders,
    });
    let verifiedEmails: unknown = [];
    try {
      const emailsResponse = await axios.get<unknown>(GITHUB_EMAILS_URL, {
        timeout: OAUTH_HTTP_TIMEOUT_MS,
        maxRedirects: 0,
        headers: apiHeaders,
      });
      verifiedEmails = emailsResponse.data;
    } catch {
      // Email is optional. Never fall back to an unverified `email` on /user.
      verifiedEmails = [];
    }

    const identity = normalizeGithubIdentity(userResponse.data, verifiedEmails);
    if (!identity) {
      sendPopup(res, "failure", "github", safeOrigin, channelId, 502);
      return;
    }
    await saveSession(req, res, identity, "github");
    sendPopup(res, "success", "github", safeOrigin, channelId);
  } catch {
    // HTTP/provider exceptions may include credentials; do not log or echo them.
    sendPopup(res, "failure", "github", safeOrigin, channelId, 502);
  }
}

export function registerOAuthRoutes(app: Express) {
  app.get("/api/oauth/github/start", (req: Request, res: Response) => {
    const redirectUriQuery = getQueryParam(req, "redirectUri");
    const stateToken = getQueryParam(req, "state");
    if (!stateToken || stateToken.length > 8_192) {
      safeFailureMessage(res, 400, "Não foi possível validar o login.");
      return;
    }

    const oauthState = readState(stateToken);
    const allowedCallbackUrls = process.env.GITHUB_OAUTH_CALLBACK_URLS;
    const validation = validateGithubOAuthState({
      redirectUri: oauthState.redirectUri,
      callbackUri: redirectUriQuery,
      allowedCallbackUrls,
      requestedProvider: oauthState.requestedProvider,
      popup: oauthState.popup,
      channelId: oauthState.popupChannelId,
      nonce: oauthState.nonce,
      expectedNonce: parseCookieHeader(req.headers.cookie ?? "")[
        OAUTH_STATE_COOKIE
      ],
    });
    if (!validation.nonceValid) {
      safeFailureMessage(res, 403, "Não foi possível validar o login.");
      return;
    }
    const clientId = process.env.GITHUB_CLIENT_ID;
    const clientSecret = process.env.GITHUB_CLIENT_SECRET;
    const callbackAllowlist = parseGithubOAuthCallbackUrls(allowedCallbackUrls);
    if (!clientId || !clientSecret || callbackAllowlist.length === 0) {
      sendGithubUnavailable(res);
      return;
    }
    if (
      !validation.redirectUri ||
      !validation.safeOrigin ||
      !validation.channelId ||
      !validation.providerValid ||
      !validation.popupValid
    ) {
      safeFailureMessage(res, 400, "Não foi possível validar o login.");
      return;
    }

    const authorizeUrl = new URL(GITHUB_AUTHORIZE_URL);
    authorizeUrl.searchParams.set("client_id", clientId);
    authorizeUrl.searchParams.set("redirect_uri", validation.redirectUri);
    authorizeUrl.searchParams.set("scope", "read:user user:email");
    authorizeUrl.searchParams.set("state", stateToken);
    res.redirect(302, authorizeUrl.toString());
  });

  app.get("/api/oauth/github/callback", async (req: Request, res: Response) => {
    const stateToken = getQueryParam(req, "state");
    if (!stateToken || stateToken.length > 8_192) {
      safeFailureMessage(res, 400, "code and state are required");
      return;
    }

    const oauthState = readState(stateToken);
    const allowedCallbackUrls = process.env.GITHUB_OAUTH_CALLBACK_URLS;
    const validation = validateGithubOAuthState({
      redirectUri: oauthState.redirectUri,
      callbackUri: oauthState.redirectUri,
      allowedCallbackUrls,
      requestedProvider: oauthState.requestedProvider,
      popup: oauthState.popup,
      channelId: oauthState.popupChannelId,
      nonce: oauthState.nonce,
      expectedNonce: parseCookieHeader(req.headers.cookie ?? "")[
        OAUTH_STATE_COOKIE
      ],
    });
    // Bind this callback to the browser that initiated it BEFORE exchanging a
    // one-time GitHub code. A mismatched/missing nonce never reaches GitHub.
    if (!validation.nonceValid) {
      safeFailureMessage(res, 403, "Não foi possível validar o login.");
      return;
    }
    res.clearCookie(OAUTH_STATE_COOKIE, {
      path: "/",
      secure: true,
      sameSite: "none",
    });

    const clientId = process.env.GITHUB_CLIENT_ID;
    const clientSecret = process.env.GITHUB_CLIENT_SECRET;
    if (
      !clientId ||
      !clientSecret ||
      parseGithubOAuthCallbackUrls(allowedCallbackUrls).length === 0
    ) {
      sendGithubUnavailable(res);
      return;
    }

    if (
      !validation.redirectUri ||
      !validation.safeOrigin ||
      !validation.channelId ||
      !validation.providerValid ||
      !validation.popupValid
    ) {
      safeFailureMessage(res, 400, "Não foi possível concluir o login.");
      return;
    }

    const code = getQueryParam(req, "code");
    if (!code) {
      sendPopup(
        res,
        "failure",
        "github",
        validation.safeOrigin,
        validation.channelId,
        400
      );
      return;
    }

    const redirectUri = buildGithubRedirectUri(
      oauthState.redirectUri,
      process.env.GITHUB_OAUTH_CALLBACK_URLS
    );
    if (!redirectUri || redirectUri !== validation.redirectUri) {
      sendPopup(
        res,
        "failure",
        "github",
        validation.safeOrigin,
        validation.channelId,
        400
      );
      return;
    }
    await completeGithubLogin(
      req,
      res,
      code,
      redirectUri,
      validation.safeOrigin,
      validation.channelId
    );
  });

  // The managed Manus route remains the only callback for its Google/Apple flow.
  app.get("/api/oauth/callback", async (req: Request, res: Response) => {
    const stateToken = getQueryParam(req, "state");
    if (!stateToken || stateToken.length > 8_192) {
      res.status(400).json({ error: "state is required" });
      return;
    }

    const oauthState = readState(stateToken);
    const expectedNonce = parseCookieHeader(req.headers.cookie ?? "")[
      OAUTH_STATE_COOKIE
    ];
    if (!oauthState.nonce || oauthState.nonce !== expectedNonce) {
      res.status(403).json({ error: "invalid oauth state" });
      return;
    }
    res.clearCookie(OAUTH_STATE_COOKIE, {
      path: "/",
      secure: true,
      sameSite: "none",
    });

    const popup = isPopup(oauthState);
    const safeOrigin = popup
      ? getSafeOAuthPopupOrigin(oauthState.redirectUri, "/api/oauth/callback")
      : null;
    const channelId = popup ? getPopupChannelId(oauthState) : null;
    if (popup && (!safeOrigin || !channelId)) {
      safeFailureMessage(res, 400, "Não foi possível validar o login.");
      return;
    }

    const requestedProvider = normalizeSocialProvider(
      oauthState.requestedProvider
    );
    const respond = (
      status: "success" | "failure",
      provider?: SocialAuthProvider,
      fallbackStatus: Parameters<typeof authRedirect>[0] = "failed"
    ) => {
      if (popup && safeOrigin && channelId) {
        sendPopup(
          res,
          status,
          provider ?? requestedProvider ?? "google",
          safeOrigin,
          channelId
        );
        return;
      }
      res.redirect(302, authRedirect(fallbackStatus, provider));
    };

    const code = getQueryParam(req, "code");
    if (!code) {
      if (popup) respond("failure");
      else res.status(400).json({ error: "code and state are required" });
      return;
    }

    try {
      const tokenResponse = await sdk.exchangeCodeForToken(code, stateToken);
      const userInfo = await sdk.getUserInfo(tokenResponse.accessToken);

      if (!userInfo.openId) {
        respond("failure");
        return;
      }

      const resolvedProvider = resolveSocialProvider(
        (userInfo as { platforms?: unknown }).platforms,
        userInfo.loginMethod ?? userInfo.platform
      );
      // Manus OAuth authenticates Google/Apple only. GitHub is handled solely
      // by the official GitHub start and callback above.
      const providerCheck = validateSocialProvider({
        requested: oauthState.requestedProvider,
        resolved:
          resolvedProvider === "github" ? "unsupported_manus_provider" : resolvedProvider,
      });
      if (!providerCheck.ok) {
        respond(
          "failure",
          requestedProvider === "google" || requestedProvider === "apple"
            ? requestedProvider
            : "google",
          providerCheck.reason === "provider_mismatch"
            ? "provider-mismatch"
            : "provider-unsupported"
        );
        return;
      }

      if (providerCheck.provider === "github") {
        respond("failure", "google", "provider-unsupported");
        return;
      }

      await saveSession(
        req,
        res,
        {
          openId: userInfo.openId,
          name: userInfo.name || "",
          email: userInfo.email ?? null,
        },
        providerCheck.provider
      );

      if (popup && safeOrigin && channelId) {
        sendPopup(res, "success", providerCheck.provider, safeOrigin, channelId);
      } else {
        res.redirect(302, authRedirect("success", providerCheck.provider));
      }
    } catch {
      // Provider errors can contain code or token material; never log/echo them.
      respond("failure");
    }
  });
}
