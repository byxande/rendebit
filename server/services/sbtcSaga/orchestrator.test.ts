import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  expectedStates,
  sagaCommands,
  type SagaCommand,
  type SagaState,
} from "./model";
import { SandboxSbtcOrchestrator } from "./orchestrator";
import { DeterministicSandboxProviders } from "./sandboxProviders";
import { MemorySagaStore, signedSandboxNotification } from "./testing";

const TEST_SECRET = "segredo-ficticio-apenas-para-testes";
// Principal válido usado SÓ em simulação. Nenhuma transferência/assinatura é feita.
const TEST_RECIPIENT = "ST000000000000000000002AMW42H";
const initial = {
  ownerUserId: 7,
  idempotencyKey: "sandbox-purchase-001",
  amountCents: "100000",
  recipient: TEST_RECIPIENT,
};
function fixture() {
  let now = 1_794_748_230_000;
  let sequence = 0;
  const store = new MemorySagaStore();
  const providers = new DeterministicSandboxProviders();
  const options = {
    now: () => now,
    webhookSecret: TEST_SECRET,
    id: () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`,
  };
  const engine = new SandboxSbtcOrchestrator(store, providers, options);
  return {
    store,
    providers,
    engine,
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
    restart: () => new SandboxSbtcOrchestrator(store, providers, options),
    notify: async (id: string, notificationId?: string) =>
      engine.receiveWebhook(
        signedSandboxNotification(
          (await store.snapshot(id))!.saga,
          TEST_SECRET,
          now,
          notificationId
        )
      ),
  };
}
async function atStage(f: ReturnType<typeof fixture>, command: SagaCommand) {
  const saga = await f.engine.create(initial);
  await f.notify(saga.id);
  for (const step of sagaCommands) {
    if (step === command) break;
    await f.engine.runOne(saga.id);
  }
  expect((await f.store.snapshot(saga.id))!.saga.state).toBe(
    expectedStates[command]
  );
  return saga.id;
}
beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    throw new Error("REDE_PROIBIDA_NESTE_TESTE");
  });
});
afterEach(() => {
  expect(globalThis.fetch).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

describe("Saga Pix → sBTC sandbox", () => {
  it("percorre todos os estados, guarda evidências simuladas e não ativa yield", async () => {
    const f = fixture();
    const saga = await f.engine.create(initial);
    expect(saga.state).toBe("pix_pending");
    expect(await f.engine.runOne(saga.id)).toBe("idle");
    await f.notify(saga.id);
    const states: SagaState[] = [
      "pix_confirmed",
      "btc_liquidity_simulated",
      "sbtc_deposit_pending",
      "sbtc_mint_confirmed",
    ];
    for (const state of states) {
      expect(await f.engine.runOne(saga.id)).toBe("processed");
      expect((await f.store.snapshot(saga.id))!.saga.state).toBe(state);
    }
    const result = (await f.store.snapshot(saga.id))!;
    expect(result.saga.btcSats).toBe("250000");
    expect(result.saga.sbtcSats).toBe("249000");
    expect(result.saga.mintTxId).toMatch(/^sandbox:/);
    expect(result.saga.version).toBe(4);
    expect(result.outbox).toHaveLength(4);
    expect(result.outbox.every(job => job.status === "done")).toBe(true);
    expect(
      result.events.filter(event => event.type.includes("yield"))
    ).toHaveLength(0);
    expect(
      JSON.parse(
        result.events.find(
          event => event.type === "sbtc.mint.simulated_confirmed"
        )!.payload
      )
    ).toMatchObject({
      simulated: true,
      network: "sandbox",
      recipient: TEST_RECIPIENT,
    });
    expect(await f.engine.drain(saga.id)).toEqual(["idle"]);
    expect(f.providers.calls).toEqual(sagaCommands);
  });
  it("reutiliza a criação com mesmo dono/intent e rejeita valor ou carteira divergentes", async () => {
    const f = fixture();
    const saga = await f.engine.create(initial);
    expect((await f.engine.create(initial)).id).toBe(saga.id);
    await expect(
      f.engine.create({ ...initial, amountCents: "100001" })
    ).rejects.toThrow("IDEMPOTENCIA_DIVERGENTE");
    await expect(
      f.engine.create({
        ...initial,
        recipient: "SN3VMHXEN64ZZF71JQ5VESXDWTR301XTTXGF4J8F1",
      })
    ).rejects.toThrow("IDEMPOTENCIA_DIVERGENTE");
    const other = await f.engine.create({ ...initial, ownerUserId: 8 });
    expect(other.id).not.toBe(saga.id);
  });
  it.each(["-1", "0", "1.00", "1e5", "001", "1000000000"])(
    "rejeita valor inválido %s sem float",
    async amountCents => {
      await expect(
        fixture().engine.create({ ...initial, amountCents })
      ).rejects.toThrow("VALOR_EM_CENTAVOS_INVALIDO");
    }
  );
  it.each(["1", "400"])(
    "rejeita valor %s centavos que não cobre a taxa fictícia",
    async amountCents => {
      await expect(
        fixture().engine.create({ ...initial, amountCents })
      ).rejects.toThrow("VALOR_INSUFICIENTE_PARA_TAXA_SIMULADA");
    }
  );
  it("aceita o primeiro centavo acima do limite simulado e completa o mint", async () => {
    const f = fixture();
    const saga = await f.engine.create({ ...initial, amountCents: "401" });
    await f.notify(saga.id);
    await f.engine.drain(saga.id);
    expect((await f.store.snapshot(saga.id))!.saga.state).toBe(
      "sbtc_mint_confirmed"
    );
  });
  it("bloqueia endereços mainnet e provedores production", async () => {
    const f = fixture();
    await expect(
      f.engine.create({
        ...initial,
        recipient: "SP000000000000000000002Q6VF78",
      })
    ).rejects.toThrow("MAINNET_BLOQUEADA");
    expect(
      () =>
        new SandboxSbtcOrchestrator(
          f.store,
          { ...f.providers, mode: "production" } as never,
          { webhookSecret: TEST_SECRET }
        )
    ).toThrow("PRODUCAO_BLOQUEADA");
  });
  it("webhooks idênticos e com IDs de entrega diferentes criam só um comando", async () => {
    const f = fixture();
    const saga = await f.engine.create(initial);
    const receipts = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        f.notify(saga.id, `notification-${i}`)
      )
    );
    expect(receipts.filter(result => result.accepted)).toHaveLength(1);
    expect((await f.store.snapshot(saga.id))!.inbox).toHaveLength(1);
    expect((await f.store.snapshot(saga.id))!.outbox).toHaveLength(1);
    await f.engine.drain(saga.id);
    const completed = await f.store.snapshot(saga.id);
    expect(await f.notify(saga.id, "late-delivery")).toEqual({
      accepted: false,
      duplicate: true,
    });
    expect(await f.store.snapshot(saga.id)).toEqual(completed);
    expect(f.providers.effects.size).toBe(2);
  });
  it.each(["signature", "dataId", "requestId"] as const)(
    "não persiste nem processa webhook com %s adulterado",
    async field => {
      const f = fixture();
      const saga = await f.engine.create(initial);
      const before = await f.store.snapshot(saga.id);
      const notification = signedSandboxNotification(
        saga,
        TEST_SECRET,
        f.now()
      );
      notification[field] =
        field === "signature"
          ? notification.signature.replace(/v1=./, "v1=z")
          : "adulterado";
      await expect(f.engine.receiveWebhook(notification)).rejects.toThrow(
        "ASSINATURA_WEBHOOK_INVALIDA"
      );
      expect(await f.store.snapshot(saga.id)).toEqual(before);
      expect(f.providers.calls).toHaveLength(0);
    }
  );
  it("rejeita assinatura correta para outro segredo", async () => {
    const f = fixture();
    const saga = await f.engine.create(initial);
    await expect(
      f.engine.receiveWebhook(
        signedSandboxNotification(saga, "outro-segredo", f.now())
      )
    ).rejects.toThrow("ASSINATURA_WEBHOOK_INVALIDA");
  });
  it.each([-301_000, 301_000])(
    "rejeita webhook fora da janela: %s ms",
    async delta => {
      const f = fixture();
      const saga = await f.engine.create(initial);
      await expect(
        f.engine.receiveWebhook(
          signedSandboxNotification(saga, TEST_SECRET, f.now() + delta)
        )
      ).rejects.toThrow("WEBHOOK_FORA_DA_JANELA");
      expect((await f.store.snapshot(saga.id))!.outbox).toHaveLength(0);
    }
  );
  it("bloqueia pagamento autenticado que pertence a outra saga", async () => {
    const f = fixture();
    const a = await f.engine.create(initial);
    const b = await f.engine.create({
      ...initial,
      idempotencyKey: "sandbox-other-001",
    });
    const notification = signedSandboxNotification(a, TEST_SECRET, f.now());
    notification.sagaId = b.id;
    await expect(f.engine.receiveWebhook(notification)).rejects.toThrow(
      "PAGAMENTO_NAO_PERTENCE_A_SAGA"
    );
  });
  it("status/valor alegados no corpo não aprovam pagamento pendente no provider", async () => {
    const f = fixture();
    const saga = await f.engine.create(initial);
    f.providers.pendingFor("verify_pix", 1);
    const body = Object.assign(
      signedSandboxNotification(saga, TEST_SECRET, f.now()),
      { status: "approved", amountCents: "1" }
    );
    await f.engine.receiveWebhook(body);
    expect(await f.engine.runOne(saga.id)).toBe("retry_scheduled");
    expect((await f.store.snapshot(saga.id))!.saga.state).toBe("pix_pending");
    expect(f.providers.calls).toEqual(["verify_pix"]);
  });
  it("falha de banco no inbox não deixa mensagem órfã e permite reentrega", async () => {
    const f = fixture();
    const saga = await f.engine.create(initial);
    const before = await f.store.snapshot(saga.id);
    f.store.failNextInbox = true;
    await expect(f.notify(saga.id)).rejects.toThrow("Falha de banco");
    expect(await f.store.snapshot(saga.id)).toEqual(before);
    expect((await f.notify(saga.id)).accepted).toBe(true);
  });
  it.each([
    "amountCents",
    "currency",
    "liveMode",
    "externalReference",
    "method",
  ])("recibo Pix divergente em %s bloqueia a compra", async field => {
    const f = fixture();
    const saga = await f.engine.create(initial);
    const original = f.providers.verifyPix.bind(f.providers);
    vi.spyOn(f.providers, "verifyPix").mockImplementation(async (...args) =>
      Object.assign(await original(...args), {
        [field]: field === "liveMode" ? true : "divergente",
      })
    );
    await f.notify(saga.id);
    expect(await f.engine.runOne(saga.id)).toBe("needs_reconciliation");
    expect(f.providers.effects.size).toBe(0);
  });
  it("pagamento rejeitado nunca compra BTC", async () => {
    const f = fixture();
    const saga = await f.engine.create(initial);
    f.providers.rejectPayment(saga.id);
    await f.notify(saga.id);
    expect(await f.engine.runOne(saga.id)).toBe("needs_reconciliation");
    expect(f.providers.calls).toEqual(["verify_pix"]);
  });
  it("mint pendente preserva depósito e só confirma quando o provider confirma", async () => {
    const f = fixture();
    const id = await atStage(f, "verify_mint");
    f.providers.pendingFor("verify_mint", 1);
    expect(await f.engine.runOne(id)).toBe("retry_scheduled");
    expect(await f.engine.runOne(id)).toBe("idle");
    expect((await f.store.snapshot(id))!.saga.sbtcSats).toBeNull();
    f.advance(1000);
    expect(await f.engine.runOne(id)).toBe("processed");
    expect(f.providers.effects.size).toBe(2);
  });
  it.each([
    "recipient",
    "depositId",
    "network",
    "contract",
    "asset",
    "sbtcSats",
    "mintTxId",
  ])("mint divergente em %s não credita posição", async field => {
    const f = fixture();
    const id = await atStage(f, "verify_mint");
    const original = f.providers.verifyMint.bind(f.providers);
    vi.spyOn(f.providers, "verifyMint").mockImplementation(async (...args) =>
      Object.assign(await original(...args), { [field]: "divergente" })
    );
    expect(await f.engine.runOne(id)).toBe("needs_reconciliation");
    const result = (await f.store.snapshot(id))!;
    expect(result.saga.sbtcSats).toBeNull();
    expect(result.saga.depositId).not.toBeNull();
  });
  it("dois workers concorrentes não processam a mesma mensagem", async () => {
    const f = fixture();
    const saga = await f.engine.create(initial);
    await f.notify(saga.id);
    const results = await Promise.all([
      f.engine.runOne(saga.id),
      f.restart().runOne(saga.id),
    ]);
    expect(results.sort()).toEqual(["idle", "processed"]);
    expect(f.providers.calls).toEqual(["verify_pix"]);
    expect(
      (await f.store.snapshot(saga.id))!.outbox.filter(
        job => job.command === "buy_btc"
      )
    ).toHaveLength(1);
  });
  it("worker atrasado perde seu fencing token e não escreve após outro worker", async () => {
    const f = fixture();
    const saga = await f.engine.create(initial);
    await f.notify(saga.id);
    let release!: () => void;
    const wait = new Promise<void>(resolve => {
      release = resolve;
    });
    const original = f.providers.verifyPix.bind(f.providers);
    vi.spyOn(f.providers, "verifyPix").mockImplementationOnce(
      async (...args) => {
        await wait;
        return original(...args);
      }
    );
    const slowWorker = f.engine.runOne(saga.id);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    f.advance(60_001);
    expect(await f.restart().runOne(saga.id)).toBe("processed");
    release();
    expect(await slowWorker).toBe("lease_lost");
    expect((await f.store.snapshot(saga.id))!.saga.version).toBe(1);
  });
  it("não aceita salto de pix_pending direto ao mint", async () => {
    const f = fixture();
    const saga = await f.engine.create(initial);
    await f.notify(saga.id);
    const job = (await f.store.claim(saga.id, "test-token", f.now(), 60000))!;
    const before = await f.store.snapshot(saga.id);
    await expect(
      f.store.commit(
        job,
        {
          state: "sbtc_mint_confirmed",
          event: { type: "invalid", payload: "{}" },
        },
        f.now()
      )
    ).rejects.toThrow("TRANSICAO_INVALIDA");
    expect(await f.store.snapshot(saga.id)).toEqual(before);
  });
});

describe.each(sagaCommands)("Falhas determinísticas na etapa %s", command => {
  it("retry seguro usa backoff, preserva estado e não duplica etapas concluídas", async () => {
    const f = fixture();
    const id = await atStage(f, command);
    const before = (await f.store.snapshot(id))!;
    f.providers.failNext(command, "retryable");
    expect(await f.engine.runOne(id)).toBe("retry_scheduled");
    expect((await f.store.snapshot(id))!.saga.state).toBe(before.saga.state);
    const calls = f.providers.calls.length;
    expect(await f.engine.runOne(id)).toBe("idle");
    expect(f.providers.calls).toHaveLength(calls);
    f.advance(1000);
    expect(await f.restart().runOne(id)).toBe("processed");
    await f.engine.drain(id);
    expect((await f.store.snapshot(id))!.saga.state).toBe(
      "sbtc_mint_confirmed"
    );
    for (const step of sagaCommands)
      expect(f.providers.calls.filter(value => value === step)).toHaveLength(
        step === command ? 2 : 1
      );
    expect(f.providers.effects.size).toBe(2);
  });
  it("erro permanente bloqueia o restante e mantém os efeitos já realizados", async () => {
    const f = fixture();
    const id = await atStage(f, command);
    const before = (await f.store.snapshot(id))!.saga;
    f.providers.failNext(command, "permanent");
    expect(await f.engine.runOne(id)).toBe("needs_reconciliation");
    const result = (await f.store.snapshot(id))!;
    expect(result.saga.state).toBe("needs_reconciliation");
    expect(result.saga.btcSats).toBe(before.btcSats);
    expect(result.saga.depositId).toBe(before.depositId);
    expect(await f.engine.drain(id)).toEqual(["idle"]);
    expect(result.outbox.find(job => job.command === command)!.status).toBe(
      "dead"
    );
  });
  it("esgota retries de forma limitada sem zerar o estado financeiro", async () => {
    const f = fixture();
    const id = await atStage(f, command);
    for (let i = 0; i < 4; i++) f.providers.failNext(command, "retryable");
    for (let i = 0; i < 4; i++) {
      expect(await f.engine.runOne(id)).toBe(
        i === 3 ? "needs_reconciliation" : "retry_scheduled"
      );
      f.advance(1000 * 2 ** i);
    }
    expect(
      (await f.store.snapshot(id))!.outbox.find(job => job.command === command)!
        .attempts
    ).toBe(4);
    expect(await f.engine.runOne(id)).toBe("idle");
  });
  it("crash antes do commit preserva atomicidade e retoma via lease/operationKey", async () => {
    const f = fixture();
    const id = await atStage(f, command);
    const before = (await f.store.snapshot(id))!;
    f.store.failNextCommit = true;
    await expect(f.engine.runOne(id)).rejects.toThrow("Falha de banco");
    const after = (await f.store.snapshot(id))!;
    expect(after.saga).toEqual(before.saga);
    expect(after.events).toEqual(before.events);
    expect(after.outbox).toHaveLength(before.outbox.length);
    expect(await f.restart().runOne(id)).toBe("idle");
    f.advance(60_001);
    expect(await f.restart().runOne(id)).toBe("processed");
    await f.engine.drain(id);
    const completed = (await f.store.snapshot(id))!;
    expect(completed.saga.state).toBe("sbtc_mint_confirmed");
    expect(
      completed.events.filter(event =>
        event.type.includes("simulated_confirmed")
      )
    ).toHaveLength(1);
    expect(f.providers.effects.size).toBe(2);
  });
});

describe.each(["buy_btc", "submit_deposit"] as const)(
  "Resposta incerta após efeito em %s",
  command => {
    it("não submete novamente e registra reconciliação com referência estável", async () => {
      const f = fixture();
      const id = await atStage(f, command);
      f.providers.failNext(command, "uncertain", true);
      expect(await f.engine.runOne(id)).toBe("needs_reconciliation");
      expect(f.providers.effects.has(`${id}:${command}`)).toBe(true);
      expect(await f.engine.drain(id)).toEqual(["idle"]);
      expect(f.providers.calls.filter(step => step === command)).toHaveLength(
        1
      );
      const result = (await f.store.snapshot(id))!;
      expect(result.saga.lastError).toContain("RESPOSTA_PERDIDA");
      expect(result.events.at(-1)!.payload).toContain(command);
    });
  }
);
