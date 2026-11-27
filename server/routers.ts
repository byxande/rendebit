import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, router } from "./_core/trpc";
import { onboardingRouter } from "./routers/onboarding";
import { integrationsRouter } from "./routers/integrations";
import { customerWalletsRouter } from "./routers/customerWallets";
import { marketRouter } from "./routers/market";
import { notificationsRouter } from "./routers/notifications";
import { pixDepositsRouter } from "./routers/pixDeposits";
import { purchasesRouter } from "./routers/purchases";
import { sandboxSbtcRouter } from "./routers/sandboxSbtc";
import { redemptionsRouter } from "./routers/redemptions";
import { treasuryRouter } from "./routers/treasury";
import { recordAuthEvent } from "./db";
import {
  normalizeSocialProvider,
  SOCIAL_AUTH_PROVIDERS,
} from "./services/socialAuth";

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    providers: publicProcedure.query(() => ({
      mode: "hybrid_oauth" as const,
      providers: SOCIAL_AUTH_PROVIDERS,
      githubConfigured: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET && process.env.GITHUB_OAUTH_CALLBACK_URLS),
      passwordStoredByRendeBit: false,
    })),
    logout: publicProcedure.mutation(async ({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      const provider = normalizeSocialProvider(ctx.user?.loginMethod);
      if (ctx.user && provider) {
        try {
          await recordAuthEvent({
            userId: ctx.user.id,
            provider,
            eventType: "sign_out",
          });
        } catch (error) {
          console.error("[Auth] Failed to record sign-out audit event", error);
        }
      }
      return { success: true } as const;
    }),
  }),
  integrations: integrationsRouter,
  wallets: customerWalletsRouter,
  market: marketRouter,
  notifications: notificationsRouter,
  onboarding: onboardingRouter,
  pixDeposits: pixDepositsRouter,
  purchases: purchasesRouter,
  redemptions: redemptionsRouter,
  sandboxSbtc: sandboxSbtcRouter,
  treasury: treasuryRouter,
});

export type AppRouter = typeof appRouter;
