import { describe, expect, it } from "vitest";
import {
  buildManagedOAuthUrl,
  decodeOAuthState,
  encodeOAuthState,
} from "@shared/const";
import {
  authRedirect,
  buildGithubRedirectUri,
  getSafeOAuthPopupOrigin,
  getVerifiedGithubEmail,
  normalizeGithubIdentity,
  normalizeSocialProvider,
  parseGithubOAuthCallbackUrls,
  resolveSocialProvider,
  socialPopupHtml,
  validatePopupChannelId,
  validatePopupChannelId,
  validateGithubOAuthState,
  validateSocialProvider,
} from "./socialAuth";

describe("autenticação social", () => {
  it("normaliza as plataformas Google e Apple do provedor gerenciado", () => {
    expect(normalizeSocialProvider("REGISTERED_PLATFORM_GOOGLE")).toBe("google");
    expect(normalizeSocialProvider("apple")).toBe("apple");
    expect(normalizeSocialProvider("REGISTERED_PLATFORM_GITHUB")).toBe("github");
    expect(normalizeSocialProvider("microsoft")).toBeNull();
  });

  it("resolve a plataforma pela lista retornada no user info", () => {
    expect(resolveSocialProvider(["REGISTERED_PLATFORM_EMAIL", "REGISTERED_PLATFORM_APPLE"], null)).toBe("apple");
  });

  it("aceita quando o provedor usado corresponde ao solicitado", () => {
    expect(validateSocialProvider({ requested: "google", resolved: "google" })).toEqual({ ok: true, provider: "google" });
  });

  it("bloqueia troca de provedor e métodos não permitidos", () => {
    expect(validateSocialProvider({ requested: "apple", resolved: "google" })).toEqual({ ok: false, reason: "provider_mismatch" });
    expect(validateSocialProvider({ requested: undefined, resolved: "microsoft" })).toEqual({ ok: false, reason: "unsupported_provider" });
    expect(validateSocialProvider({ requested: "github", resolved: "github" })).toEqual({ ok: true, provider: "github" });
  });

  it("normaliza ID GitHub numérico e só aproveita e-mail confirmado", () => {
    const identity = normalizeGithubIdentity(
      { id: 123456, login: "octocat", name: "The Octocat", email: "unverified@example.com" },
      [
        { email: "unverified@example.com", verified: false, primary: true },
        { email: "secondary@example.com", verified: true, primary: false },
        { email: "primary@example.com", verified: true, primary: true },
      ]
    );
    expect(identity).toEqual({
      openId: "github:123456",
      name: "The Octocat",
      email: "primary@example.com",
    });
    expect(normalizeGithubIdentity({ id: "123456", login: "octocat" }, [])).toBeNull();
    expect(getVerifiedGithubEmail([{ email: "x@example.com", verified: false }])).toBeNull();
  });

  it("valida callback same-origin e reconstrói o URI GitHub sem URL externa", () => {
    const callback = "https://rendebit.example/api/oauth/github/callback";
    const allowed = `${callback}, http://localhost:5173/api/oauth/github/callback`;
    expect(buildGithubRedirectUri(callback, allowed)).toBe(callback);
    expect(getSafeOAuthPopupOrigin(callback, "/api/oauth/github/callback")).toBe("https://rendebit.example");
    expect(buildGithubRedirectUri("https://rendebit.example.attacker.test/api/oauth/github/callback", allowed)).toBeNull();
    expect(buildGithubRedirectUri("https://user@rendebit.example/api/oauth/github/callback", allowed)).toBeNull();
    expect(buildGithubRedirectUri("https://rendebit.example/redirect?to=https://evil.test", allowed)).toBeNull();
    expect(buildGithubRedirectUri("http://rendebit.example/api/oauth/github/callback", allowed)).toBeNull();
    expect(buildGithubRedirectUri("http://localhost:5173/api/oauth/github/callback", allowed)).toBe("http://localhost:5173/api/oauth/github/callback");
    expect(buildGithubRedirectUri(callback, undefined)).toBeNull();
    expect(parseGithubOAuthCallbackUrls(`${callback},https://evil.test/not-callback`)).toEqual([]);
  });

  it("emite somente popup HTML fixo com UUID, origem exata e canal de fallback", () => {
    const channelId = "d9428888-122b-4b0e-b2e8-4c6e5f2a4d31";
    expect(validatePopupChannelId(channelId)).toBe(true);
    expect(validatePopupChannelId("bad\"><script>alert(1)</script>")).toBe(false);
    const html = socialPopupHtml("failure", "github", "https://rendebit.example", channelId);
    expect(html).toContain('window.opener.postMessage(message,safeOrigin)');
    expect(html).toContain('new BroadcastChannel("rendebit-oauth:"+"d9428888-122b-4b0e-b2e8-4c6e5f2a4d31")');
    expect(html).toContain('status:"failure"');
    expect(html).toContain('provider:"github"');
    expect(html).toContain('channelId:"d9428888-122b-4b0e-b2e8-4c6e5f2a4d31"');
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("window.location.origin);");
  });

  it("vincula state GitHub ao callback exato, provider, popup, canal e nonce", () => {
    const redirectUri = "https://rendebit.example/api/oauth/github/callback";
    const valid = {
      redirectUri,
      callbackUri: redirectUri,
      allowedCallbackUrls: redirectUri,
      requestedProvider: "github",
      popup: true,
      channelId: "d9428888-122b-4b0e-b2e8-4c6e5f2a4d31",
      nonce: "nonce-cookie-bound",
      expectedNonce: "nonce-cookie-bound",
    };
    expect(validateGithubOAuthState(valid)).toEqual({
      redirectUri,
      safeOrigin: "https://rendebit.example",
      channelId: "d9428888-122b-4b0e-b2e8-4c6e5f2a4d31",
      nonceValid: true,
      providerValid: true,
      popupValid: true,
    });
    expect(validateGithubOAuthState({ ...valid, expectedNonce: "other" }).nonceValid).toBe(false);
    expect(validateGithubOAuthState({ ...valid, callbackUri: "https://evil.test/api/oauth/github/callback" }).redirectUri).toBeNull();
    expect(validateGithubOAuthState({ ...valid, requestedProvider: "google" }).providerValid).toBe(false);
    expect(validateGithubOAuthState({ ...valid, channelId: "not-a-uuid" }).channelId).toBeNull();
  });

  it("gera somente redirecionamentos internos controlados", () => {
    expect(authRedirect("success", "apple")).toBe("/?auth=success&provider=apple");
    expect(authRedirect("failed")).toBe("/?auth=failed");
  });

  it("leva Google e Apple ao portal gerenciado com escolha explícita", () => {
    const redirectUri = "https://rendebit.example/api/oauth/callback";
    const state = encodeOAuthState({
      redirectUri,
      nonce: "nonce-seguro",
      requestedProvider: "apple",
    });
    const url = new URL(buildManagedOAuthUrl({
      portalUrl: "https://manus.im/",
      appId: "public-app-id",
      redirectUri,
      state,
      requestedProvider: "apple",
    }));

    expect(url.origin + url.pathname).toBe("https://manus.im/app-auth");
    expect(url.searchParams.get("forceLogin")).toBe("true");
    expect(url.searchParams.get("redirectUri")).toBe(redirectUri);
    expect(decodeOAuthState(url.searchParams.get("state")!)).toEqual({
      redirectUri,
      nonce: "nonce-seguro",
      requestedProvider: "apple",
    });
  });
});
