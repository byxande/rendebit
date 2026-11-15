import { describe, expect, it } from "vitest";
import type { TrpcContext } from "../_core/context";
import { createSandboxSbtcRouter } from "./sandboxSbtc";
import { SandboxSbtcOrchestrator } from "../services/sbtcSaga/orchestrator";
import { DeterministicSandboxProviders } from "../services/sbtcSaga/sandboxProviders";
import { MemorySagaStore } from "../services/sbtcSaga/testing";

const input = {
  amountCents: "100000",
  recipient: "ST000000000000000000002AMW42H",
  idempotencyKey: "router-sandbox-001",
};
function context(id = 7, role: "user" | "admin" = "admin"): TrpcContext {
  return {
    user: {
      id,
      role,
      openId: `sandbox-test-${id}`,
      name: "Teste",
      email: null,
      loginMethod: null,
      createdAt: new Date(0),
      updatedAt: new Date(0),
      lastSignedIn: new Date(0),
    },
    req: {} as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}
function fixture(enabled = true) {
  const store = new MemorySagaStore();
  const secret = "router-test-secret-ficticio";
  const engine = new SandboxSbtcOrchestrator(
    store,
    new DeterministicSandboxProviders(),
    { webhookSecret: secret }
  );
  const router = createSandboxSbtcRouter({
    store,
    engine,
    webhookSecret: secret,
    enabled: () => enabled,
  });
  return { router, caller: router.createCaller(context()) };
}
describe("sandboxSbtc tRPC", () => {
  it("é desativado quando o gate de laboratório não permite", async () => {
    await expect(fixture(false).caller.create(input)).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
  });
  it("rejeita usuários não autenticados", async () => {
    const f = fixture();
    await expect(
      f.router.createCaller({ ...context(), user: null }).create(input)
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
  it("rejeita cliente comum mesmo no ambiente sandbox", async () => {
    await expect(
      fixture().router.createCaller(context(7, "user")).create(input)
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("não permite que outro admin consulte, notifique ou processe a saga", async () => {
    const f = fixture();
    const { saga } = await f.caller.create(input);
    const other = f.router.createCaller(context(8));
    for (const operation of [other.snapshot, other.simulatePix, other.drain])
      await expect(operation({ sagaId: saga.id })).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
  });
  it("executa create → simulatePix → drain e retorna só comprovantes simulados", async () => {
    const f = fixture();
    const created = await f.caller.create(input);
    expect(created.pixDemonstrative).toMatch(/^RENDEBIT_SANDBOX_NAO_PAGAVEL:/);
    expect(created.notice).toContain("fictícios");
    expect(await f.caller.simulatePix({ sagaId: created.saga.id })).toEqual({
      accepted: true,
      duplicate: false,
    });
    expect(await f.caller.simulatePix({ sagaId: created.saga.id })).toEqual({
      accepted: false,
      duplicate: true,
    });
    const result = await f.caller.drain({ sagaId: created.saga.id });
    expect(result.snapshot.saga.state).toBe("sbtc_mint_confirmed");
    expect(result.simulated).toBe(true);
  });
  it("rejeita limite de execução abusivo antes de acessar o worker", async () => {
    const f = fixture();
    const { saga } = await f.caller.create(input);
    await expect(
      f.caller.drain({ sagaId: saga.id, maxSteps: 1000 })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
