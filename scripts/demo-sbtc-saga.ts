import { SandboxSbtcOrchestrator } from "../server/services/sbtcSaga/orchestrator";
import { DeterministicSandboxProviders } from "../server/services/sbtcSaga/sandboxProviders";
import {
  MemorySagaStore,
  signedSandboxNotification,
} from "../server/services/sbtcSaga/testing";

async function main() {
  globalThis.fetch = async () => {
    throw new Error("A demonstração sandbox não pode acessar a rede.");
  };
  const now = Date.UTC(2026, 10, 15, 13, 0, 0);
  let sequence = 0;
  const secret = "demo-fixture-sem-valor-como-credencial";
  const store = new MemorySagaStore();
  const providers = new DeterministicSandboxProviders();
  const engine = new SandboxSbtcOrchestrator(store, providers, {
    webhookSecret: secret,
    now: () => now,
    id: () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`,
  });
  const saga = await engine.create({
    ownerUserId: 7,
    idempotencyKey: "demo-pix-sbtc-001",
    amountCents: "100000",
    recipient: "ST000000000000000000002AMW42H",
  });
  const notification = signedSandboxNotification(saga, secret, now);
  const first = await engine.receiveWebhook(notification);
  const duplicate = await engine.receiveWebhook(notification);
  const states = [saga.state];
  for (let i = 0; i < 4; i++) {
    await engine.runOne(saga.id);
    states.push((await store.snapshot(saga.id))!.saga.state);
  }
  const result = (await store.snapshot(saga.id))!;
  console.log(
    JSON.stringify(
      {
        notice:
          "Tudo é fictício: nenhum Pix, trade, BTC ou sBTC on-chain foi movimentado.",
        states,
        firstWebhook: first,
        duplicateWebhook: duplicate,
        saga: result.saga,
        outbox: result.outbox,
        events: result.events.map(event => ({
          ...event,
          payload: JSON.parse(event.payload),
        })),
        simulatedExternalEffects: providers.effects.size,
      },
      null,
      2
    )
  );
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
