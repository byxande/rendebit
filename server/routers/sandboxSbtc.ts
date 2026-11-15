import { randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { DrizzleSagaStore } from "../services/sbtcSaga/drizzleStore";
import type { SagaStore } from "../services/sbtcSaga/model";
import { SandboxSbtcOrchestrator } from "../services/sbtcSaga/orchestrator";
import { DeterministicSandboxProviders } from "../services/sbtcSaga/sandboxProviders";
import { signedSandboxNotification } from "../services/sbtcSaga/testing";

export function createSandboxSbtcRouter(options: {
  store: SagaStore;
  engine: SandboxSbtcOrchestrator;
  webhookSecret: string;
  enabled: () => boolean;
  now?: () => number;
}) {
  const laboratory = protectedProcedure.use(({ ctx, next }) => {
    if (ctx.user.role !== "admin")
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Este laboratório é exclusivo da equipe autorizada.",
      });
    if (!options.enabled())
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message:
          "O laboratório sandbox está desativado. Nenhuma operação foi realizada.",
      });
    return next({ ctx });
  });
  async function owned(sagaId: string, ownerUserId: number) {
    const snapshot = await options.store.snapshot(sagaId);
    if (!snapshot || snapshot.saga.ownerUserId !== ownerUserId)
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Não encontramos esse teste na sua conta.",
      });
    return snapshot;
  }
  const sagaId = z.object({ sagaId: z.string().uuid() });
  return router({
    create: laboratory
      .input(
        z.object({
          idempotencyKey: z.string().regex(/^[A-Za-z0-9_.:-]{8,100}$/),
          amountCents: z.string().regex(/^[1-9]\d{0,8}$/),
          recipient: z.string().min(20).max(80),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const saga = await options.engine.create({
          ...input,
          ownerUserId: ctx.user.id,
        });
        return {
          saga,
          simulated: true,
          notice:
            "Pix, compra e sBTC fictícios. Não pague nem envie BTC para este teste.",
          pixDemonstrative: `RENDEBIT_SANDBOX_NAO_PAGAVEL:${saga.paymentId}`,
        };
      }),
    snapshot: laboratory
      .input(sagaId)
      .query(({ ctx, input }) => owned(input.sagaId, ctx.user.id)),
    simulatePix: laboratory.input(sagaId).mutation(async ({ ctx, input }) => {
      const { saga } = await owned(input.sagaId, ctx.user.id);
      // HMAC de fixture local; NÃO é uma notificação real do Mercado Pago.
      return options.engine.receiveWebhook(
        signedSandboxNotification(
          saga,
          options.webhookSecret,
          (options.now ?? Date.now)()
        )
      );
    }),
    drain: laboratory
      .input(
        sagaId.extend({ maxSteps: z.number().int().min(1).max(20).default(8) })
      )
      .mutation(async ({ ctx, input }) => {
        await owned(input.sagaId, ctx.user.id);
        const results = await options.engine.drain(
          input.sagaId,
          input.maxSteps
        );
        return {
          results,
          snapshot: await owned(input.sagaId, ctx.user.id),
          simulated: true,
        };
      }),
  });
}

// Chave efêmera APENAS para assinar fixtures internas. Não é credencial do Mercado Pago.
const secret = randomBytes(32).toString("hex");
const store = new DrizzleSagaStore();
const engine = new SandboxSbtcOrchestrator(
  store,
  new DeterministicSandboxProviders(),
  { webhookSecret: secret }
);
export const sandboxSbtcRouter = createSandboxSbtcRouter({
  store,
  engine,
  webhookSecret: secret,
  enabled: () =>
    process.env.RENDEBIT_SANDBOX_SAGA_ENABLED === "true" &&
    process.env.NODE_ENV !== "production",
});
