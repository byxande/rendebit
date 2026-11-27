import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startLogin } from "../../client/src/const";
import { decodeOAuthState } from "../../shared/const";

const notices = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast: notices }));

const origin = "https://rendebit.example";
let popup: { closed: boolean; close: ReturnType<typeof vi.fn>; location: { replace: ReturnType<typeof vi.fn> } };
let listeners: Map<string, (event: any) => void>;
let browser: any;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  listeners = new Map();
  popup = { closed: false, close: vi.fn(() => { popup.closed = true; }), location: { replace: vi.fn() } };
  browser = {
    open: vi.fn(() => popup),
    location: { origin, reload: vi.fn(), href: "" },
    addEventListener: vi.fn((name, fn) => listeners.set(name, fn)),
    removeEventListener: vi.fn((name) => listeners.delete(name)),
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    setInterval: setInterval,
    clearInterval: clearInterval,
  };
  vi.stubGlobal("window", browser);
  vi.stubGlobal("document", { cookie: "" });
  vi.stubGlobal("BroadcastChannel", class { constructor() { throw new Error("unavailable"); } });
  vi.stubEnv("VITE_OAUTH_PORTAL_URL", "https://portal.example");
  vi.stubEnv("VITE_APP_ID", "test-app");
});

afterEach(() => {
  popup.closed = true;
  vi.advanceTimersByTime(600);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function startedState() {
  const url = new URL(popup.location.replace.mock.calls[0][0]);
  return { url, state: decodeOAuthState(url.searchParams.get("state")!) };
}

function send(status: string, eventOrigin = origin, source: unknown = popup) {
  const { state } = startedState();
  listeners.get("message")?.({
    origin: eventOrigin,
    source,
    data: { type: "rendebit-auth", status, provider: "github", channelId: state.popupChannelId },
  });
}

describe("OAuth client popup", () => {
  it("envia callback explícito e nonce-cookie no início GitHub", () => {
    startLogin("github");
    const { url, state } = startedState();
    expect(url.pathname).toBe("/api/oauth/github/start");
    expect(url.searchParams.get("redirectUri")).toBe(`${origin}/api/oauth/github/callback`);
    expect(state.redirectUri).toBe(`${origin}/api/oauth/github/callback`);
    expect(state.popup).toBe(true);
    expect(state.requestedProvider).toBe("github");
    expect(state.popupChannelId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(document.cookie).toContain(state.nonce);
    expect(browser.location.href).toBe("");
  });

  it("rejeita origem/source forjadas antes de aceitar sucesso do popup", () => {
    startLogin("github");
    send("success", "https://attacker.test");
    send("success", origin, {});
    expect(browser.location.reload).not.toHaveBeenCalled();
    send("success");
    expect(browser.location.reload).toHaveBeenCalledTimes(1);
    expect(popup.close).toHaveBeenCalledTimes(1);
  });

  it("mostra falha sem recarregar ou autenticar quando o provedor falha", () => {
    startLogin("github");
    send("failure");
    expect(notices.error).toHaveBeenCalled();
    expect(browser.location.reload).not.toHaveBeenCalled();
  });

  it("informa popup bloqueado sem criar cookie de state", () => {
    browser.open.mockReturnValue(null);
    startLogin("github");
    expect(notices.error).toHaveBeenCalled();
    expect(document.cookie).toBe("");
  });

  it("trata cancelamento manual sem disparar novo login", () => {
    startLogin("github");
    popup.closed = true;
    vi.advanceTimersByTime(600);
    expect(notices.info).toHaveBeenCalled();
    expect(browser.location.reload).not.toHaveBeenCalled();
  });

  it("abre Google pelo portal gerenciado com callback popup e nonce", () => {
    startLogin("google");
    const { url, state } = startedState();
    expect(url.origin).toBe("https://portal.example");
    expect(url.pathname).toBe("/app-auth");
    expect(state.redirectUri).toBe(`${origin}/api/oauth/callback`);
    expect(state.requestedProvider).toBe("google");
    expect(state.popup).toBe(true);
  });

  it("rejeita canal e provedor diferentes mesmo em mensagem da janela correta", () => {
    startLogin("github");
    const { state } = startedState();
    for (const data of [
      { type: "rendebit-auth", status: "success", provider: "google", channelId: state.popupChannelId },
      { type: "rendebit-auth", status: "success", provider: "github", channelId: "wrong" },
    ]) listeners.get("message")?.({ origin, source: popup, data });
    expect(browser.location.reload).not.toHaveBeenCalled();
    send("success");
    expect(browser.location.reload).toHaveBeenCalledTimes(1);
  });

  it("timeout fecha janela e limpa listener sem autenticar", () => {
    startLogin("github");
    vi.advanceTimersByTime(5 * 60 * 1000);
    expect(popup.close).toHaveBeenCalled();
    expect(listeners.has("message")).toBe(false);
    expect(notices.error).toHaveBeenCalled();
    expect(browser.location.reload).not.toHaveBeenCalled();
  });

  it("nova tentativa fecha o popup anterior antes de substituir suas referências", () => {
    startLogin("github");
    const previous = popup;
    const next = { closed: false, close: vi.fn(), location: { replace: vi.fn() } };
    browser.open.mockReturnValue(next);
    startLogin("apple");
    expect(previous.close).toHaveBeenCalledTimes(1);
    expect(next.location.replace).toHaveBeenCalled();
    next.closed = true;
    vi.advanceTimersByTime(600);
  });
});
