import { toast } from "sonner";
import {
  OAUTH_STATE_COOKIE,
  buildManagedOAuthUrl,
  encodeOAuthState,
  type SocialAuthProvider,
} from "@shared/const";

export { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";

// Start the Manus OAuth login. Call this from an event handler or effect at the
// moment you want to navigate, e.g. `onClick={() => startLogin()}`.
//
// It has SIDE EFFECTS — it mints a one-time nonce, writes the __Host- state
// cookie, and navigates immediately — so the cookie nonce always matches the
// `state` it sends. Do NOT call it during render (no `href={startLogin()}` /
// `loginUrl={...}`): each call overwrites the cookie, so a stray render-phase
// call would desync it from an in-flight login and the callback would reject it
// with "invalid oauth state". It returns void by design, so there is no URL to
// stash across renders.
export const startLogin = (requestedProvider?: SocialAuthProvider) => {
  if (requestedProvider) {
    startLoginPopup(requestedProvider);
    return;
  }
  const oauthPortalUrl = import.meta.env.VITE_OAUTH_PORTAL_URL;
  const appId = import.meta.env.VITE_APP_ID;
  const redirectUri = `${window.location.origin}/api/oauth/callback`;

  const nonce = crypto.randomUUID();
  document.cookie = `${OAUTH_STATE_COOKIE}=${nonce}; Path=/; Max-Age=600; SameSite=None; Secure`;
  const state = encodeOAuthState({ redirectUri, nonce, requestedProvider });

  // The managed portal owns the Google/Apple credentials and consent screens.
  // forceLogin skips a previously selected Manus account and shows the actual
  // provider choices so the customer can use the method requested in RendeBit.
  window.location.href = buildManagedOAuthUrl({
    portalUrl: oauthPortalUrl,
    appId,
    redirectUri,
    state,
    requestedProvider,
  });
};

type PopupAuthMessage = {
  type: "rendebit-auth";
  status: "success" | "failure";
  provider: SocialAuthProvider;
  channelId: string;
};

let disposeCurrentPopup: (() => void) | null = null;
let activePopup: Window | null = null;

/** Opens provider login in a user-initiated popup and keeps the CSRF nonce. */
export const startLoginPopup = (requestedProvider: SocialAuthProvider) => {
  const previousPopup = activePopup;
  disposeCurrentPopup?.();
  if (previousPopup && !previousPopup.closed) previousPopup.close();
  const channelId = crypto.randomUUID();
  const popup = window.open(
    "about:blank",
    `rendebit-login-${channelId}`,
    "popup,width=520,height=680,resizable=yes,scrollbars=yes"
  );
  if (!popup) {
    toast.error("O navegador bloqueou a janela de login. Permita pop-ups para continuar.");
    return;
  }
  activePopup = popup;

  const callbackPath = requestedProvider === "github"
    ? "/api/oauth/github/callback"
    : "/api/oauth/callback";
  const redirectUri = `${window.location.origin}${callbackPath}`;
  const nonce = crypto.randomUUID();
  document.cookie = `${OAUTH_STATE_COOKIE}=${nonce}; Path=/; Max-Age=600; SameSite=None; Secure`;
  const state = encodeOAuthState({
    redirectUri,
    nonce,
    requestedProvider,
    popup: true,
    popupChannelId: channelId,
  });

  let finished = false;
  let channel: BroadcastChannel | null = null;
  try {
    channel = new BroadcastChannel(`rendebit-oauth:${channelId}`);
  } catch {
    // postMessage remains available for same-origin callback pages.
  }

  let closePoll: number | undefined;
  let timeout: number | undefined;
  const cleanup = () => {
    window.removeEventListener("message", onWindowMessage);
    if (closePoll !== undefined) window.clearInterval(closePoll);
    if (timeout !== undefined) window.clearTimeout(timeout);
    channel?.close();
    if (disposeCurrentPopup === cleanup) disposeCurrentPopup = null;
    if (activePopup === popup) activePopup = null;
  };
  const finish = (message: PopupAuthMessage) => {
    if (
      finished ||
      !message ||
      typeof message !== "object" ||
      message.type !== "rendebit-auth" ||
      message.channelId !== channelId ||
      message.provider !== requestedProvider ||
      (message.status !== "success" && message.status !== "failure")
    ) return;
    finished = true;
    cleanup();
    if (!popup.closed) popup.close();
    if (message.status === "success") {
      window.location.reload();
    } else {
      toast.error("Não foi possível concluir o login. Confira o provedor e tente novamente.");
    }
  };
  const onWindowMessage = (event: MessageEvent<unknown>) => {
    if (event.origin !== window.location.origin || event.source !== popup) return;
    if (typeof event.data !== "object" || event.data === null) return;
    finish(event.data as PopupAuthMessage);
  };
  window.addEventListener("message", onWindowMessage);
  if (channel) channel.onmessage = event => finish(event.data as PopupAuthMessage);
  disposeCurrentPopup = cleanup;

  // Closing a provider window is not proof of authentication. Only a validated
  // success message reloads the app to read the backend's signed session cookie.
  closePoll = window.setInterval(() => {
    if (popup.closed && !finished) {
      finished = true;
      cleanup();
      toast.info("A janela de login foi fechada. Se você concluiu a entrada, atualize a página.");
    }
  }, 500);
  timeout = window.setTimeout(() => {
    if (finished) return;
    finished = true;
    cleanup();
    if (!popup.closed) popup.close();
    toast.error("O login demorou mais que o esperado. Tente abrir a janela novamente.");
  }, 5 * 60 * 1000);

  try {
    let loginUrl: string;
    if (requestedProvider === "github") {
      const url = new URL("/api/oauth/github/start", window.location.origin);
      url.searchParams.set("redirectUri", redirectUri);
      url.searchParams.set("state", state);
      loginUrl = url.toString();
    } else {
      loginUrl = buildManagedOAuthUrl({
        portalUrl: import.meta.env.VITE_OAUTH_PORTAL_URL,
        appId: import.meta.env.VITE_APP_ID,
        redirectUri,
        state,
        requestedProvider,
      });
    }
    popup.location.replace(loginUrl);
  } catch {
    finished = true;
    cleanup();
    popup.close();
    toast.error("Não foi possível abrir o login. Tente novamente.");
  }
};
