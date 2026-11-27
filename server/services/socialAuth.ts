export type SocialAuthProvider = "google" | "apple" | "github";

export const SOCIAL_AUTH_PROVIDERS: readonly SocialAuthProvider[] = [
  "google",
  "apple",
  "github",
] as const;

export function normalizeSocialProvider(
  value: unknown
): SocialAuthProvider | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  if (normalized === "google" || normalized === "registeredplatformgoogle")
    return "google";
  if (
    normalized === "apple" ||
    normalized === "appleid" ||
    normalized === "registeredplatformapple"
  )
    return "apple";
  if (normalized === "github" || normalized === "registeredplatformgithub")
    return "github";
  return null;
}

export function resolveSocialProvider(
  platforms: unknown,
  fallback: unknown
): SocialAuthProvider | null {
  const direct = normalizeSocialProvider(fallback);
  if (direct) return direct;
  if (!Array.isArray(platforms)) return null;

  for (const platform of platforms) {
    const resolved = normalizeSocialProvider(platform);
    if (resolved) return resolved;
  }
  return null;
}

export function validateSocialProvider(input: {
  requested: unknown;
  resolved: unknown;
}) {
  const requested = normalizeSocialProvider(input.requested);
  const resolved = normalizeSocialProvider(input.resolved);

  if (!resolved) {
    return { ok: false as const, reason: "unsupported_provider" as const };
  }
  if (requested && requested !== resolved) {
    return { ok: false as const, reason: "provider_mismatch" as const };
  }
  return { ok: true as const, provider: resolved };
}

export function authRedirect(
  status: "success" | "provider-mismatch" | "provider-unsupported" | "failed",
  provider?: SocialAuthProvider
) {
  const params = new URLSearchParams({ auth: status });
  if (provider) params.set("provider", provider);
  return `/?${params.toString()}`;
}

const GITHUB_CALLBACK_PATH = "/api/oauth/github/callback";
const LOCAL_CALLBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function canonicalCallbackUrl(value: unknown, path: string): string | null {
  if (typeof value !== "string" || value.length > 2_048) return null;
  try {
    const url = new URL(value);
    const isHttps = url.protocol === "https:";
    const isLocalHttp =
      url.protocol === "http:" && LOCAL_CALLBACK_HOSTS.has(url.hostname);
    if (
      (!isHttps && !isLocalHttp) ||
      url.username ||
      url.password ||
      url.pathname !== path ||
      url.search ||
      url.hash
    ) {
      return null;
    }
    const canonical = `${url.origin}${path}`;
    return value === canonical ? canonical : null;
  } catch {
    return null;
  }
}

/** Validate an explicit callback URI and return its canonical, safe origin. */
export function getSafeOAuthPopupOrigin(
  redirectUri: unknown,
  expectedPath: "/api/oauth/callback" | typeof GITHUB_CALLBACK_PATH
): string | null {
  const canonical = canonicalCallbackUrl(redirectUri, expectedPath);
  if (!canonical) return null;
  return new URL(canonical).origin;
}

/**
 * Parse the exact, comma-separated full callback URLs registered with the
 * GitHub OAuth App for this server environment. There are no host wildcards.
 * A malformed entry invalidates the allowlist to fail closed.
 */
export function parseGithubOAuthCallbackUrls(value: unknown): string[] {
  if (typeof value !== "string" || !value.trim() || value.length > 8_192)
    return [];
  const entries = value.split(",").map(entry => entry.trim());
  if (entries.some(entry => !entry)) return [];
  const canonical = entries.map(entry =>
    canonicalCallbackUrl(entry, GITHUB_CALLBACK_PATH)
  );
  if (canonical.some(entry => entry === null)) return [];
  return (canonical as string[]).filter(
    (entry, index, entries) => entries.indexOf(entry) === index
  );
}

/** Rebuild the GitHub redirect URI only if it is exactly allowlisted. */
export function buildGithubRedirectUri(
  redirectUri: unknown,
  allowedCallbackUrls: unknown
): string | null {
  const canonical = canonicalCallbackUrl(redirectUri, GITHUB_CALLBACK_PATH);
  if (!canonical) return null;
  const allowlist = parseGithubOAuthCallbackUrls(allowedCallbackUrls);
  return allowlist.includes(canonical) ? canonical : null;
}

const POPUP_CHANNEL_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validatePopupChannelId(value: unknown): value is string {
  return typeof value === "string" && POPUP_CHANNEL_ID_PATTERN.test(value);
}

export function validateGithubOAuthState(input: {
  redirectUri: unknown;
  callbackUri: unknown;
  allowedCallbackUrls: unknown;
  requestedProvider: unknown;
  popup: unknown;
  channelId: unknown;
  nonce: unknown;
  expectedNonce: unknown;
}) {
  const redirectUri = buildGithubRedirectUri(
    input.redirectUri,
    input.allowedCallbackUrls
  );
  // Derive the message origin only after the URI has passed the exact server
  // allowlist; never use an attacker-selected URL as postMessage targetOrigin.
  const safeOrigin = redirectUri ? new URL(redirectUri).origin : null;
  const channelId = validatePopupChannelId(input.channelId)
    ? input.channelId
    : null;
  return {
    redirectUri:
      redirectUri && input.callbackUri === input.redirectUri ? redirectUri : null,
    safeOrigin,
    channelId,
    nonceValid:
      typeof input.nonce === "string" &&
      input.nonce.length > 0 &&
      input.nonce === input.expectedNonce,
    providerValid: input.requestedProvider === "github",
    popupValid: input.popup === true,
  };
}

export type GithubIdentity = {
  openId: string;
  name: string;
  email: string | null;
};

export function getVerifiedGithubEmail(emails: unknown): string | null {
  if (!Array.isArray(emails)) return null;
  const verified = emails.filter(
    (entry): entry is Record<string, unknown> =>
      typeof entry === "object" &&
      entry !== null &&
      !Array.isArray(entry) &&
      entry.verified === true &&
      typeof entry.email === "string" &&
      entry.email.trim().length > 0 &&
      entry.email.trim().length <= 320
  );
  const selected = verified.find(entry => entry.primary === true) ?? verified[0];
  return typeof selected?.email === "string" ? selected.email.trim() : null;
}

export function normalizeGithubIdentity(
  user: unknown,
  emails: unknown
): GithubIdentity | null {
  if (typeof user !== "object" || user === null || Array.isArray(user))
    return null;
  const record = user as Record<string, unknown>;
  const id = record.id;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) return null;

  const login = typeof record.login === "string" ? record.login.trim() : "";
  const displayName = typeof record.name === "string" ? record.name.trim() : "";
  const openId = `github:${id}`;
  if (openId.length > 64) return null;

  return {
    openId,
    name: (displayName || login || "GitHub user").slice(0, 200),
    email: getVerifiedGithubEmail(emails),
  };
}

/**
 * Fixed callback document. The origin is allowlisted or nonce-bound state
 * validated before calling; closed unions and validated UUID prevent injection.
 */
export function socialPopupHtml(
  status: "success" | "failure",
  provider: SocialAuthProvider,
  safeOrigin: string,
  channelId: string
): string {
  if (!validatePopupChannelId(channelId)) {
    throw new Error("Invalid OAuth popup channel id");
  }
  if (!SOCIAL_AUTH_PROVIDERS.includes(provider)) {
    throw new Error("Invalid OAuth popup provider");
  }
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(safeOrigin);
  } catch {
    throw new Error("Invalid OAuth popup origin");
  }
  const isHttps = parsedOrigin.protocol === "https:";
  const isLocalHttp =
    parsedOrigin.protocol === "http:" &&
    LOCAL_CALLBACK_HOSTS.has(parsedOrigin.hostname);
  if (
    (!isHttps && !isLocalHttp) ||
    parsedOrigin.origin !== safeOrigin ||
    parsedOrigin.username ||
    parsedOrigin.password
  ) {
    throw new Error("Invalid OAuth popup origin");
  }
  const originLiteral = JSON.stringify(safeOrigin)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  const providerLiteral = JSON.stringify(provider);
  const channelLiteral = JSON.stringify(channelId);
  const message =
    status === "success"
      ? `{type:"rendebit-auth",status:"success",provider:${providerLiteral},channelId:${channelLiteral}}`
      : `{type:"rendebit-auth",status:"failure",provider:${providerLiteral},channelId:${channelLiteral},message:"Não foi possível concluir o login. Tente novamente."}`;
  const copy =
    status === "success"
      ? "Login concluído. Esta janela será fechada."
      : "Não foi possível concluir o login. Tente novamente.";
  if (status === "success") {
    return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Login concluído</title><body><p>${copy}</p><script>(function(){var safeOrigin=${originLiteral};var message=${message};if(window.location.origin===safeOrigin){if(window.opener){window.opener.postMessage(message,safeOrigin);}try{var channel=new BroadcastChannel("rendebit-oauth:"+${channelLiteral});channel.postMessage(message);setTimeout(function(){channel.close();},0);}catch(_){}}window.close();})();</script></body></html>`;
  }
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Falha no login</title><body><p>${copy}</p><script>(function(){var safeOrigin=${originLiteral};var message=${message};if(window.location.origin===safeOrigin){if(window.opener){window.opener.postMessage(message,safeOrigin);}try{var channel=new BroadcastChannel("rendebit-oauth:"+${channelLiteral});channel.postMessage(message);setTimeout(function(){channel.close();},0);}catch(_){}}window.close();})();</script></body></html>`;
}
