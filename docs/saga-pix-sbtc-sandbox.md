# Saga Pix → sBTC: orquestrador TypeScript e outbox sandbox

Implementado na RendeBit em 15/11/2026. Este módulo é aditivo e isolado: não substitui o checkout existente, não chama Mercado Pago ou Binance, não envia transações Bitcoin/Stacks e não ativa stBTC/yield. O estado `sbtc_mint_confirmed` desta saga significa **recibo confirmado pelo simulador**, não prova on-chain. Todos os recibos finais têm `simulated: true` e `network: "sandbox"`.

## 1. Organização do código

| Arquivo                                        | Responsabilidade                                                           |
| ---------------------------------------------- | -------------------------------------------------------------------------- |
| `server/services/sbtcSaga/model.ts`            | Estados, comandos, invariantes, valores inteiros e contrato `SagaStore`    |
| `server/services/sbtcSaga/orchestrator.ts`     | Webhook, consulta de recibos, execução de uma etapa, retry e reconciliação |
| `server/services/sbtcSaga/drizzleStore.ts`     | Implementação MySQL/TiDB transacional da inbox/outbox e fencing            |
| `server/services/sbtcSaga/sandboxProviders.ts` | Provedores determinísticos sem HTTP/chaves, falhas e recibos estáveis      |
| `server/services/sbtcSaga/testing.ts`          | Double de banco atômico e fixture HMAC; não é persistência de produção     |
| `drizzle/sbtcSaga.ts`                          | Quatro tabelas novas, reexportadas pelo schema principal                   |
| `drizzle/0015_sandbox_sbtc_outbox.sql`         | Migração aditiva, aplicada ao banco sandbox do projeto                     |
| `server/routers/sandboxSbtc.ts`                | Laboratório tRPC com autenticação, admin, proprietário e gate explícito    |
| `scripts/demo-sbtc-saga.ts`                    | Demonstração finita e offline                                              |

Nenhuma tabela financeira existente foi alterada. Nenhuma credencial real foi necessária. Os testes SQL criam e removem apenas suas próprias fixtures nas quatro tabelas novas.

## 2. Máquina de estados

```text
pix_pending
    └─ verify_pix → pix_confirmed
                       └─ buy_btc → btc_liquidity_simulated
                                      └─ submit_deposit → sbtc_deposit_pending
                                                           └─ verify_mint → sbtc_mint_confirmed

Qualquer etapa: falha permanente, resposta incerta ou retries esgotados
    └─ needs_reconciliation (preserva fatos/recibos já conhecidos)
```

A criação termina em `pix_pending`, sem comprar BTC. Um webhook autenticado apenas acorda o worker: o status do pagamento é obtido do provedor, não do corpo recebido.

| Comando          | Verificações antes da transição                                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------------------------------- |
| `verify_pix`     | `id`, referência da saga, BRL, valor exato em centavos, método Pix, `liveMode=false` e aprovação                    |
| `buy_btc`        | Recibo simulado, valor BRL correspondente, quantidade positiva em sats e ID de ordem                                |
| `submit_deposit` | Destinatário congelado, quantidade correspondente, ID de depósito e txid explicitamente fictício                    |
| `verify_mint`    | Depósito correspondente, destinatário, ativo sBTC, contrato/network sandbox, quantidade líquida e status confirmado |

As constantes do simulador são R$ 400.000/BTC e 1.000 sats de taxa fictícia de bridge. Não representam cotação executável nem taxa do protocolo. A criação rejeita valores que não cubram essa taxa. BRL usa strings de centavos; BTC/sBTC usam strings de sats, com cálculos `BigInt`, sem ponto flutuante. Nesta implementação, o aporte mínimo matemático do simulador é 401 centavos. Não é um mínimo comercial aprovado para a RendeBit.

## 3. As quatro tabelas

- **`sandbox_sbtc_sagas`**: intent, dono, endereço congelado, estado/version, quantidades, referências e timestamps UTC em milissegundos. Chave única `(ownerUserId, idempotencyKey)`: repetir um intent com valor/destino divergente é erro.
- **`sandbox_sbtc_inbox`**: recepção autenticada, referência e hash mínimo, sem CPF, email, seed ou corpo bruto. Deduplica pelo payment ID, mesmo quando o provedor muda o ID de entrega. A notificação apenas desperta uma consulta; as posteriores não reabrem a etapa.
- **`sandbox_sbtc_outbox`**: uma mensagem por `(sagaId, command)`, tentativas, próximo horário elegível, lease/token e erro sanitizado. Estados `ready`, `leased`, `done`, `dead`.
- **`sandbox_sbtc_events`**: fatos de criação, notificação, transição, retry e reconciliação. É histórico de simulação, não um ledger contábil de partidas dobradas nem um saldo disponível para saque.

Inbox + primeiro comando + evento de recepção são gravados na mesma transação. Um evento de transição e seu resultado também são atômicos:

```ts
await db.transaction(async tx => {
  // 1. Lock da mensagem; conferir lease token e prazo.
  // 2. Lock da saga; validar estado de origem e destino.
  // 3. Atualizar estado/version e referências verificadas.
  // 4. Inserir evento com chave única.
  // 5. Marcar a mensagem atual como done.
  // 6. Inserir o próximo comando, quando existir.
});
```

O código completo e parametrizado está em `drizzleStore.ts`. A aquisição usa `SELECT ... FOR UPDATE`. Nenhuma transação SQL permanece aberta durante uma chamada ao provedor. Um snapshot é lido dentro de uma transação, para manter consistência entre saga e histórico.

Uma corrida de duplicatas foi reproduzida no TiDB e corrigida: além do lock, o índice único é a defesa final. Um erro de duplicata só é tratado como reentrega depois de consultar e confirmar que a inbox correta já foi persistida. Outros erros de banco continuam sendo propagados.

## 4. Webhook e resposta HTTP

`receiveWebhook()` valida o manifesto HMAC `id:{data.id};request-id:{request-id};ts:{ts};` usando o verificador existente do projeto. O laboratório acrescenta uma janela de 5 minutos contra replay. Essa política é local; não alteramos o webhook legado nem afirmamos que todas as entregas reais do Mercado Pago obedecem a essa janela sem validação posterior.

A assinatura protege os campos do manifesto, **não todos os campos do JSON**. Por isso a confirmação depende da consulta independente ao provedor. O banco não recebe valor/status alegados no webhook.

Para um futuro handler HTTP que utilize esta saga, a ordem é:

```ts
// Esquema de integração, não endpoint público habilitado nesta entrega.
const accepted = await engine.receiveWebhook(notification);
// Só depois de a inbox/outbox estarem duráveis:
response.status(200).json({ received: true, duplicate: accepted.duplicate });
// Não executar engine.drain() em fire-and-forget após responder.
```

Sem persistência, retornar erro e permitir reentrega. Assinatura inválida deve ser rejeitada antes de persistir/processar. O laboratório tRPC `simulatePix` gera uma fixture local autenticada; isso **não equivale** a receber uma notificação real do Mercado Pago.

## 5. Retry, crash e efeito externo incerto

O worker executa um comando por vez por chamada de `runOne()`. A `operationKey` é estável: `${sagaId}:${command}`. Retry seguro mantém a mesma chave e não repete etapas já concluídas.

- Falha conhecida sem efeito: retry com backoff determinístico de 1s, 2s e 4s, até 4 tentativas por comando.
- Pagamento/mint ainda pendente: também preserva o estado e agenda nova consulta. Ao esgotar o limite vai à reconciliação, não é creditado como confirmado.
- Resultado incerto/permanente: `needs_reconciliation`, mensagem `dead`, sem nova submissão automática.
- Crash entre o efeito e o commit SQL: lease de 60s; o próximo worker usa a mesma chave de operação e recupera o recibo estável. O simulador preserva recibos de efeitos em seu armazenamento independente do worker.
- Worker atrasado: após expiração/reaquisição, o token antigo perde autoridade de gravação. Ele não pode concluir nem reabrir a mensagem.
- Falha SQL: rollback de toda a transição; não é tratada como autorização para uma operação compensatória financeira.

Isso não fornece exactly-once universal para serviços externos. Um provedor real precisaria de consulta por chave/ID, recuperação de resposta ambígua e recibos duráveis. O simulador é memória local com IDs/cálculos determinísticos; não deve ser promovido a custódia ou gateway real.

Não há botão de reset/reenvio de operações incertas nesta entrega. A reconciliação deve primeiro verificar os fatos antes de qualquer eventual retomada.

## 6. Exemplo TypeScript executável sem rede

```ts
const store = new MemorySagaStore();
const providers = new DeterministicSandboxProviders();
const now = () => Date.now();
const engine = new SandboxSbtcOrchestrator(store, providers, {
  webhookSecret: "segredo-ficticio-da-fixture",
  now,
});
const saga = await engine.create({
  ownerUserId: 7,
  idempotencyKey: "teste-pix-sbtc-001",
  amountCents: "100000", // R$ 1.000,00 fictícios
  recipient: "ST000000000000000000002AMW42H", // principal de fixture; não enviar fundos
});
await engine.receiveWebhook(
  signedSandboxNotification(saga, "segredo-ficticio-da-fixture", now())
);
await engine.drain(saga.id);
const result = await store.snapshot(saga.id);
```

O arquivo `scripts/demo-sbtc-saga.ts` inclui os imports, clock fixo, proteção contra HTTP, duplicata de webhook e saída JSON. Execute:

```bash
pnpm run demo:sbtc:sandbox
pnpm run test:sbtc:sandbox
```

A demo termina. Não cria daemon, cron, polling permanente, wallet ou conector AIBTC.

## 7. Testes determinísticos

A suíte `orchestrator.test.ts` usa clock injetado, double de armazenamento atômico e provedores sem rede. O teste avança o relógio explicitamente; não espera segundos reais. `fetch` é bloqueado e a suíte garante que não foi chamado.

| Cenário                              | Injeção                                                          | Resultado exigido                                                             |
| ------------------------------------ | ---------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Fluxo feliz                          | Uma notificação válida e quatro passos                           | Estados em ordem, quatro mensagens done, recibo final simulado                |
| Webhooks duplicados                  | Oito entregas concorrentes com IDs distintos                     | Uma inbox e uma `verify_pix`; nenhuma nova ordem após conclusão               |
| Assinatura inválida                  | HMAC, data.id, request-id ou segredo adulterado                  | Rejeição antes de inbox/efeitos                                               |
| Replay                               | Timestamp fora da janela, no passado ou futuro                   | Rejeição antes de outbox                                                      |
| Body não confiável                   | Corpo diz approved, provedor diz pending                         | Continua `pix_pending`, sem compra BTC                                        |
| Valor/moeda/referência errados       | Recibo Pix divergente                                            | Reconciliação, sem compra                                                     |
| Pagamento rejeitado                  | Status rejeitado no provedor                                     | Sem liquidez/depósito                                                         |
| Falha por etapa                      | Parametrização sobre os quatro comandos                          | Retry, falha permanente e esgotamento de tentativas em cada etapa             |
| Crash SQL por etapa                  | Falha após preparar transição, antes de publicar commit          | Estado/histórico/next-job intactos; retomada após lease, sem duplicar efeitos |
| Resposta perdida após ordem/depósito | Recibo de efeito existe, resposta falha                          | Reconciliação sem submissão automática adicional                              |
| Mint pendente/divergente             | Status ou destinatário/depósito/rede/contrato/quantidade errados | Não confirma sBTC; mantém referências conhecidas                              |
| Dois workers                         | Disputa pelo mesmo job                                           | Um único lease válido                                                         |
| Fencing                              | Worker lento retorna após outro recuperar o lease                | Token antigo não escreve; só uma transição                                    |
| Falha inbox SQL                      | Erro antes do commit de recepção                                 | Nenhuma outbox órfã; reentrega funciona                                       |
| Limite do simulador                  | Abaixo, no limite e acima da taxa                                | Valores inviáveis rejeitados antes da criação                                 |
| Salto inválido                       | Commit direto de pix_pending para mint                           | Rejeição sem alteração                                                        |

`server/routers/sandboxSbtc.test.ts` cobre autenticação, admin, isolamento entre proprietários, gate, limite de drain e resultado explicitamente fictício.

## 8. Testes de persistência MySQL/TiDB

São opt-in, separados dos testes offline. Requerem o banco sandbox já migrado e acesso via `DATABASE_URL` em secret do ambiente. Não use um banco de produção.

```bash
RUN_SBTC_SAGA_DB_TESTS=1 pnpm exec vitest run \
  server/services/sbtcSaga/drizzleStore.integration.test.ts
```

A suíte valida fluxo persistido, inbox concorrente, aquisição concorrente de lease/token, idempotência da criação e rollback SQL real. No teste de rollback, a fixture provoca uma violação de unicidade **depois** do UPDATE de estado; verificamos que estado, histórico, ack e próxima mensagem não sofreram commit parcial.

Não usa credenciais de Mercado Pago/Binance e não toca os saldos/ledger de clientes. A limpeza usa IDs exatos gerados pela própria suíte; não faz truncates nem exclusões amplas. Os cinco testes SQL são pulados no `pnpm test` comum para manter o modo offline reproduzível.

## 9. Laboratório tRPC opcional

Registrado como `sandboxSbtc` no router principal, **desativado por padrão**. Exige login e `role=admin`, filtra por proprietário e só pode ser habilitado com `RENDEBIT_SANDBOX_SAGA_ENABLED=true` fora de `NODE_ENV=production`.

Chamadas disponíveis:

```ts
const { saga } = await caller.sandboxSbtc.create({
  idempotencyKey: "laboratorio-pix-sbtc-001",
  amountCents: "100000",
  recipient: testnetAddress,
});
await caller.sandboxSbtc.simulatePix({ sagaId: saga.id });
await caller.sandboxSbtc.drain({ sagaId: saga.id, maxSteps: 8 });
const snapshot = await caller.sandboxSbtc.snapshot({ sagaId: saga.id });
```

O comprovante demonstrativo começa com `RENDEBIT_SANDBOX_NAO_PAGAVEL`, não é QR Pix válido. O secret efêmero usado para fixtures internas nunca é enviado ao cliente e não é credencial do Mercado Pago. Sem frontend novo e sem acionar automaticamente este laboratório no checkout atual.

## 10. O que ainda falta para integração externa

Esta entrega testa lógica e persistência, não a cadeia financeira real. Não existe neste módulo depósito de BRL na Binance, ordem BTCBRL real, saque Binance, peg-in oficial sBTC, confirmação on-chain testnet ou ponte mainnet. O provider real de conversão do projeto continua bloqueado. O futuro teste de peg-in deve usar BTC de testnet independente do Pix de teste e verificar contrato, evento de emissão, depósito/outpoint, destinatário e saldo correlacionados. Um faucet/transferência de sBTC de teste não deve ser apresentado como prova do peg-in.

Os adaptadores reais, a seleção legada de provedores, a comunicação de rendimento em BTC, o teto variável de até 6% a.a. e o cenário-base de 3% do simulador de ganhos não foram modificados.

## 11. QA e revisão

A revisão independente não identificou falhas materiais de segurança sandbox, atomicidade ou idempotência. O comentário de melhoria sobre o aporte mínimo foi aplicado: as validações e cálculos usam as mesmas constantes e novos testes de fronteira impedem iniciar um fluxo inviável. Pontos positivos: gate fechado, admin/dono, outbox atômica, tokens de lease, erros sanitizados, retries limitados e testes SQL reais. Veredicto: aprovado para laboratório sandbox; não avaliado nem aprovado para operação financeira real.
