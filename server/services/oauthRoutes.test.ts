import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Express, Request, Response } from "express";
import { encodeOAuthState, OAUTH_STATE_COOKIE, COOKIE_NAME } from "../../shared/const";

const mocks = vi.hoisted(() => ({
  post: vi.fn(), get: vi.fn(), upsertUser: vi.fn(), getUserByOpenId: vi.fn(), recordAuthEvent: vi.fn(),
  exchangeCodeForToken: vi.fn(), getUserInfo: vi.fn(), createSessionToken: vi.fn(),
}));
vi.mock("axios", () => ({ default: { post: mocks.post, get: mocks.get } }));
vi.mock("../db", () => ({ upsertUser: mocks.upsertUser, getUserByOpenId: mocks.getUserByOpenId, recordAuthEvent: mocks.recordAuthEvent }));
vi.mock("../_core/sdk", () => ({ sdk: { exchangeCodeForToken: mocks.exchangeCodeForToken, getUserInfo: mocks.getUserInfo, createSessionToken: mocks.createSessionToken } }));
import { registerOAuthRoutes } from "../_core/oauth";

const callback = "https://rendebit.example/api/oauth/github/callback";
const channelId = "d9428888-122b-4b0e-b2e8-4c6e5f2a4d31";
let handlers: Map<string, (req: Request, res: Response) => unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("GITHUB_CLIENT_ID", "test-client");
  vi.stubEnv("GITHUB_CLIENT_SECRET", "fixture");
  vi.stubEnv("GITHUB_OAUTH_CALLBACK_URLS", callback);
  mocks.upsertUser.mockResolvedValue(undefined);
  mocks.getUserByOpenId.mockResolvedValue({ id: 12 });
  mocks.recordAuthEvent.mockResolvedValue(undefined);
  mocks.createSessionToken.mockResolvedValue("signed-test-session");
  handlers = new Map();
  registerOAuthRoutes({ get: (path: string, fn: any) => handlers.set(path, fn) } as unknown as Express);
});

afterEach(() => vi.unstubAllEnvs());

function state(provider: "github" | "google" | "apple" = "github", redirectUri = callback) {
  return encodeOAuthState({ redirectUri, nonce: "browser-nonce", requestedProvider: provider, popup: true, popupChannelId: channelId });
}

async function call(path: string, query: Record<string, string>, nonce = "browser-nonce") {
  const req = { query, protocol: "https", headers: { cookie: `${OAUTH_STATE_COOKIE}=${nonce}` } } as unknown as Request;
  const res: any = { status: vi.fn(), set: vi.fn(), type: vi.fn(), send: vi.fn(), json: vi.fn(), redirect: vi.fn(), cookie: vi.fn(), clearCookie: vi.fn() };
  for (const name of ["status", "set", "type", "send", "json", "redirect", "cookie", "clearCookie"]) res[name].mockReturnValue(res);
  await handlers.get(path)!(req, res as Response);
  return res;
}

describe("OAuth route security and session boundaries", () => {
  it("nonce GitHub inválido nunca troca token nem cria sessão", async () => {
    const res = await call("/api/oauth/github/callback", { code: "code", state: state() }, "wrong-nonce");
    expect(res.status).toHaveBeenCalledWith(403);
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.upsertUser).not.toHaveBeenCalled();
    expect(res.cookie).not.toHaveBeenCalled();
  });

  it("callback fora da allowlist nunca chama GitHub mesmo com nonce correto", async () => {
    const res = await call("/api/oauth/github/callback", { code: "code", state: state("github", "https://attacker.test/api/oauth/github/callback") });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(mocks.post).not.toHaveBeenCalled();
    expect(res.cookie).not.toHaveBeenCalled();
  });

  it("ausência de credenciais mostra indisponibilidade legível e falha fechada", async () => {
    vi.stubEnv("GITHUB_CLIENT_SECRET", "");
    vi.stubEnv("GITHUB_OAUTH_CALLBACK_URLS", "");
    const res = await call("/api/oauth/github/start", { redirectUri: callback, state: state() });
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.type).toHaveBeenCalledWith("html");
    expect(res.send.mock.calls[0][0]).toContain("Google ou Apple");
    expect(res.redirect).not.toHaveBeenCalled();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("início GitHub redireciona só ao authorize oficial com callback exato", async () => {
    const res = await call("/api/oauth/github/start", { redirectUri: callback, state: state() });
    const url = new URL(res.redirect.mock.calls[0][1]);
    expect(url.origin).toBe("https://github.com");
    expect(url.pathname).toBe("/login/oauth/authorize");
    expect(url.searchParams.get("redirect_uri")).toBe(callback);
    expect(url.searchParams.get("scope")).toBe("read:user user:email");
    expect(url.searchParams.has("client_secret")).toBe(false);
  });

  it("sucesso GitHub salva identidade por ID, email verificado e cookie assinado", async () => {
    mocks.post.mockResolvedValue({ data: { ["access" + "_" + "token"]: "fixture-token" } });
    mocks.get.mockResolvedValueOnce({ data: { id: 321, login: "tester", name: "Test Person", email: "unverified@example.test" } });
    mocks.get.mockResolvedValueOnce({ data: [{ email: "verified@example.test", primary: true, verified: true }] });
    const res = await call("/api/oauth/github/callback", { code: "code", state: state() });
    expect(mocks.upsertUser).toHaveBeenCalledWith(expect.objectContaining({ openId: "github:321", email: "verified@example.test", loginMethod: "github" }));
    expect(mocks.post).toHaveBeenCalledWith("https://github.com/login/oauth/access_token", expect.stringContaining("redirect_uri="), expect.objectContaining({ timeout: 10000, maxRedirects: 0 }));
    expect(res.cookie).toHaveBeenCalledWith(COOKIE_NAME, "signed-test-session", expect.objectContaining({ secure: true, httpOnly: true }));
    expect(res.clearCookie).toHaveBeenCalledWith(OAUTH_STATE_COOKIE, expect.any(Object));
    expect(res.send.mock.calls[0][0]).toContain('status:"success"');
    expect(res.send.mock.calls[0][0]).not.toContain("fixture-token");
  });

  it("falha da troca GitHub não emite cookie nem ecoa token/exception", async () => {
    mocks.post.mockRejectedValue(new Error("private-provider-detail"));
    const res = await call("/api/oauth/github/callback", { code: "code", state: state() });
    expect(res.status).toHaveBeenCalledWith(502);
    expect(res.cookie).not.toHaveBeenCalled();
    expect(res.send.mock.calls[0][0]).not.toContain("private-provider-detail");
  });

  it("nonce Manus inválido nunca troca código Google/Apple", async () => {
    const res = await call("/api/oauth/callback", { code: "code", state: state("google", "https://rendebit.example/api/oauth/callback") }, "wrong");
    expect(res.status).toHaveBeenCalledWith(403);
    expect(mocks.exchangeCodeForToken).not.toHaveBeenCalled();
    expect(res.cookie).not.toHaveBeenCalled();
  });

  it("provedor Manus diferente do solicitado não cria sessão", async () => {
    mocks.exchangeCodeForToken.mockResolvedValue({ accessToken: "mock" });
    mocks.getUserInfo.mockResolvedValue({ openId: "manus-id", name: "Test", loginMethod: "apple" });
    const res = await call("/api/oauth/callback", { code: "code", state: state("google", "https://rendebit.example/api/oauth/callback") });
    expect(mocks.upsertUser).not.toHaveBeenCalled();
    expect(res.cookie).not.toHaveBeenCalled();
    expect(res.send.mock.calls[0][0]).toContain('status:"failure"');
  });

  it("callback Manus Google mantém sessão e conclusão por canal popup correto", async () => {
    mocks.exchangeCodeForToken.mockResolvedValue({ accessToken: "mock" });
    mocks.getUserInfo.mockResolvedValue({ openId: "manus-id", name: "Test", email: "test@example.test", loginMethod: "google" });
    const res = await call("/api/oauth/callback", { code: "code", state: state("google", "https://rendebit.example/api/oauth/callback") });
    expect(res.cookie).toHaveBeenCalledWith(COOKIE_NAME, "signed-test-session", expect.any(Object));
    expect(res.send.mock.calls[0][0]).toContain(`channelId:"${channelId}"`);
    expect(res.send.mock.calls[0][0]).toContain('status:"success"');
    expect(res.redirect).not.toHaveBeenCalled();
  });
});
