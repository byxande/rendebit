# RendeBit: estratégias de rendimento em BTC e viabilidade da meta de 6% a.a.

**Data de referência:** 26 de novembro de 2026  
**Autoria:** Manus AI  
**Natureza:** relatório informativo de pesquisa e análise de cenários. Não constitui recomendação de investimento, oferta de produto, parecer jurídico, regulatório, contábil ou tributário. Nenhuma operação, consulta on-chain, conexão de carteira, assinatura ou movimentação de ativos foi executada para este relatório.

## A alavancagem entrega 6% a.a. com consistência?

**A alavancagem de sBTC/stBTC pode produzir matematicamente 6% a.a. líquido em alguns cenários, mas a pesquisa não sustenta que isso possa ser entregue com consistência, nem que seja uma taxa atual verificável. A meta deve permanecer condicional, nunca ser apresentada como promessa.** O resultado depende do spread entre o retorno subjacente e o custo variável do empréstimo, além de taxas, liquidez, basis entre tokens, perdas e risco de liquidação. Mesmo o cenário favorável pode deixar de atingir 6% se as taxas se moverem ou se incidirem custos e perdas.

Na data de referência, não havia APY corrente de supply Zest verificável nas interfaces consultadas. A Zest publica **6–8% APY como alvo** para zvstBTC, enquanto uma comparação oficial da Stacks, de 5 de novembro, estimava cerca de **3% “atual”** e potencial de até 8%; são referências diferentes, não uma medição reconciliada de retorno realizado. Para stBTC, a estimativa-alvo divulgada era aproximadamente 2,6%, também sem verificação de rendimento líquido realizado para um usuário na data. A leitura momentânea do app Zest mostrava 1,32% APR de borrow de sBTC e 0,97% APY de supply; esses números são dinâmicos e não devem ser projetados como constantes anuais. [3] [9] [11] [13]

O cenário-base comunicado anteriormente pela RendeBit, de aproximadamente 3% a.a., também era uma estimativa, não uma cotação ou taxa atual. Não o transporto para 26/11 como rendimento vigente.

Usando apenas como aproximação o yield-base de 2,6% citado como alvo e o APR de borrow de 1,32% exibido no retrato de 26/11, alavancagem equivalente ao LTV máximo de 30% publicado para o grupo de risco consultado daria cerca de **3,15% bruto anualizado** antes de custos e cerca de **2,83% após uma taxa de performance ilustrativa de 10%**, se acionada. O cálculo não é previsão, não normaliza por completo as diferenças entre APR e APY e não prova o estado corrente dos contratos. Sob essas premissas, não alcança 6%. [3] [5] [7] [12]

A recomendação para o estado atual do produto é **manter a RendeBit em sandbox/testnet e NO-GO para dinheiro real, custódia real, mainnet e oferta comercial de rendimento**. O piloto conceitual, se algum dia aprovado após todos os gates, deve começar apenas com capital próprio livre e segregado da organização. Depósitos, posições e reservas de resgate de clientes — inclusive caixa Pix — não podem financiar tesouraria nem servir de garantia cruzada. Esse limite preserva a decisão registrada nos documentos locais fornecidos — `documentacao-produto-e-engenharia-rendebit-2026-09.md` e `metodologia-fluxo-capitais-lucros-stbtc.md` — que estabelecem sandbox e separam receita realizada, custos, reservas e lucro distribuível.

## Fontes de rendimento: o que se acumula e em qual ativo

### Supply de sBTC ou stBTC no mercado Zest

No supply de sBTC, o rendimento econômico vem dos **juros pagos pelos tomadores**, não do simples depósito de BTC ou de manter sBTC parado. A taxa do mercado varia com utilização e demanda. O fornecedor recebe uma posição de vault-share denominada no ativo fornecido; juros acumulados alteram o valor resgatável em sBTC. A opção “Enable Yield” desligada deixa o depósito segregado como colateral, sem supply yield. O contrato pode cobrar uma reserva sobre juros, mas sua taxa efetiva atual não foi confirmada nesta pesquisa. O APY corrente não carregou nos campos públicos consultados em 26/11. Assim, a taxa aplicável precisa ser lida e registrada no momento de uma eventual cotação; na ausência de valor confiável, deve ser comunicada como não disponível/não verificada. [1] [2]

A Stacks anunciou que sBTC e stBTC podem ser fornecidos no Zest. O stBTC fornecido ao lending pode somar uma segunda fonte de retorno — juros de tomadores denominados em stBTC — ao retorno já incorporado pelo staking líquido. Isso não é equivalente a manter stBTC diretamente e não autoriza somar APYs sem compatibilizar período, denominador, composição, fees e mudanças na relação stBTC/sBTC. Nenhum APY corrente específico para supply de sBTC ou stBTC foi verificado em 26/11. [2] [9]

### Staking líquido stBTC e Bitcoin Stacking

Ao depositar BTC por uma rota compatível ou sBTC na Stacking DAO, o usuário recebe stBTC à taxa de conversão vigente. A economia de Bitcoin Stacking em PoX-5 gera recompensas em sBTC; no stBTC, elas aumentam a relação stBTC/sBTC e se acumulam no valor do token. O titular não recebe necessariamente um pagamento periódico de BTC ou sBTC na carteira. A recompensa direta de Bitcoin Stacking é em sBTC por padrão, e manter sBTC sem staking, lending ou outro mecanismo não cria por si só esse rendimento. O alvo aproximado de 3% anualizado para bonds e a cifra de ~2,6% líquido-alvo citada para stBTC são referências, não retorno garantido ou realizado para cada usuário. [5] [8] [9] [10]

O resgate padrão do stBTC devolve **sBTC**, após cooldown documentado de 4.200 blocos Bitcoin — aproximadamente quatro semanas — e exige etapas separadas de solicitação e claim. Uma retirada instantânea só existe se houver reservas suficientes; a documentação contratual consultada especifica fee de 1% para a função correspondente. Para obter BTC nativo, é necessário um peg-out de sBTC separado. Capacidade, relação de conversão, fees e liquidez devem ser lidos na interface/contrato aplicável, não presumidos. A indicação “0 stBTC restante” no app foi apenas um snapshot da interface e não uma confirmação independente on-chain de capacidade esgotada. [6] [7]

### zvstBTC: vault alavancado

O zvstBTC deposita stBTC como colateral no mercado Zest, toma sBTC emprestado, converte/emprega o empréstimo em mais stBTC via Stacking DAO e repete o ciclo dentro dos limites de risco. O usuário recebe shares zvstBTC: a posição acumula no NAV/preço por share, que pode subir ou cair, sem cupom periódico necessário. O retorno bruto pretende ampliar a exposição às recompensas de PoX-5; juros de dívida, fees, desempenho da estratégia, basis e eventuais perdas reduzem ou podem inverter o retorno do equity. O resgate tem fila, cooldown, funding e claim, com pagamento em stBTC; a rota para BTC nativo envolve conversões e tempo adicionais. [3] [4] [5] [6]

A documentação Zest apresenta **6–8% APY como alvo condicionado**, não taxa observada. O artigo comparativo da Stacks, de 05/11, atribui ao zvstBTC cerca de 3% “atual” e potencial de até 8%, sem metodologia/período que permita conciliá-lo com o alvo do protocolo. Para uma decisão financeira, essas referências devem permanecer lado a lado e explicitamente classificadas como alvo/estimativa datada, não como APY realizado. A posição de depósito é limitada por cap governável. A Zest descreve performance fee somente sobre valorização acima do high-water mark, mas a percentagem ativa não foi confirmada por leitura de storage. [3] [4] [9]

No grupo “Borrow Mixed Assets” que inclui sBTC como dívida, a tela de risco consultada mostrava LTV máximo de 30%, liquidação parcial a 45%, liquidação total a 50% e penalidades de liquidação de 7,5–10%. Esses valores são limites publicados para o grupo observado, não prova de que o vault opere no máximo nem parâmetro garantido para qualquer configuração futura. A taxa de borrow varia com utilização; o retrato de 1,32% APR não é taxa fixa. [11] [12] [13]

## Aritmética da alavancagem e cenários

Defina equity (capital próprio) como **E**, ativos em staking como **A**, dívida como **D = A − E**, múltiplo de ativos sobre equity como **L = A/E**, yield subjacente sobre ativos como **y**, custo médio anual de borrow como **r** e custos recorrentes como fração do equity como **c**. A aproximação anual simples, antes de eventos discretos e perdas, é:

> **R ≈ L × y − (L − 1) × r − c**

Sem alavancagem, L = 1 e R ≈ y − c. O retorno incremental da alavancagem sobre a mesma base é **(L − 1) × (y − r)**. Logo, o spread de equilíbrio é **y = r**: se o rendimento for igual ao borrow, a alavancagem não acrescenta retorno antes de custos adicionais; se y < r, ela amplifica o resultado negativo. Com taxa variável, o custo de dívida deve ser calculado por saldo e taxa em cada intervalo — não extrapolando um APR pontual por doze meses.

**Cenários abaixo são aritmética ilustrativa, não taxas de protocolo, cotações ou previsões.** As premissas são hipóteses redondas para demonstrar relações; R é antes de eventos de mercado e não inclui fee de performance, tributos, conversão ou perda por liquidação, salvo quando indicado. A variável c representa custos recorrentes estimados em pontos percentuais do equity.

1. **Sem alavancagem:** com L=1, y=3% e c=0,5%, o retorno aproximado é **2,5%**. É a referência simples: o resultado acompanha o yield-base menos custos.

2. **Spread positivo e alavancagem moderada:** com L=1,5, y=5%, r=2% e c=0,5%, o retorno é **6,0% bruto**. O spread de 3 p.p. acrescenta 1,5 p.p. ao retorno sem alavancagem, que seria 4,5%. Com uma fee de performance hipotética de 10% sobre ganho acima do high-water mark, o resultado cairia para cerca de **5,4%**, antes dos demais itens não modelados.

3. **Spread neutro:** com L=2, y=3%, r=3% e c=0,4%, o retorno aproximado é **2,6%**, igual ao retorno sem alavancagem (3% − 0,4%). A dívida não agrega retorno e aumenta risco e complexidade.

4. **Spread negativo:** com L=2, y=2,5%, r=4% e c=0,4%, o retorno aproximado é **0,6%**. Sem alavancagem seriam 2,1%; neste modelo, a dívida destrói 1,5 p.p. do equity.

5. **Buscar 6% bruto com yield-base de 3% requer alavancagem elevada:** com r=2%, c=0,5% e L=4,5, o retorno calculado é **6,0% bruto**. Esse múltiplo equivale a dívida/equity de 3,5 e LTV de cerca de 77,8%. Após uma fee de performance hipotética de 10%, o resultado seria ~5,4%; para chegar a 6% líquido depois dessa fee, mantendo as mesmas premissas, seria necessário L≈5,17 (LTV≈80,6%). **Isto não é sugestão operacional.**

O último exemplo evidencia a distância entre “possível na fórmula” e “viável com segurança”. A 30% de LTV, L = 1/(1−0,30) ≈ 1,4286. Mantendo y=3%, r=2% e c=0,5%, o retorno seria só **2,93%** antes da fee de performance. Os múltiplos necessários para fazer 6% após fee nos exemplos implicam LTV muito acima do limite de 30% publicado para o grupo de risco observado; não são compatíveis com esse parâmetro e não devem ser tratados como configurações disponíveis. O risco real pode aumentar antes dos limiares estáticos por juros acumulados, preço relativo stBTC/sBTC, haircut, oráculo, slippage ou liquidez. [12]

Uma outra forma de visualizar o obstáculo usa o retrato fornecido pela pesquisa: a 30% LTV, a alavancagem sobre equity é λ=D/E=0,4286. Se y=2,6% (alvo-base citado para stBTC), borrow r=1,32% APR (snapshot), c=0 e fee de performance p=10% apenas como hipótese, a fórmula dá aproximadamente **3,15% bruto anualizado** e **2,83% após fee** quando há ganho acima do HWM. Para alcançar 6% após p=10%, no mesmo LTV, r=1,32%, sem margem adicional e sem outros custos, o yield-base teria de ser cerca de **5,06%**. Se ainda houver margem adicional hipotética de 0,5 p.p. do equity, exigiria aproximadamente **5,45%**. A fee de 10% deriva de um default publicado no código, não confirmado como estado corrente; esses pontos de equilíbrio são sensibilidade, não taxa esperada. [3] [4] [11] [12]

A cada aumento de 1 p.p. em r, o retorno simples sobre equity cai aproximadamente **(L−1) p.p.**: por exemplo, L=1,4286 reduz ~0,43 p.p.; L=4,5 reduz 3,5 p.p., mantendo tudo o mais igual. Queda de recompensas, aumento de borrow, fee variável, depeg, dificuldade de resgate ou liquidação podem retirar todo o carry acumulado e mais. A fórmula não estima perdas extremas, risco de insolvência, mudanças de governança, tributos nem custos de conversão/peg-out.

## Rotas para estudar, ordenadas por estrutura e complexidade

Esta ordem avalia simplicidade e transparência de mecanismo, **não o maior APY**, e não é recomendação de alocação.

1. **Supply simples de sBTC, sem empréstimo próprio alavancado.** É a rota mais direta para observar juros pagos por tomadores e sua acumulação na posição de vault. O principal é variável: demanda/utilização, fee de reserva, liquidez de resgate e risco de dívida ruim. Em 26/11, APY corrente não estava disponível nos campos da interface; taxa antiga não deve substituir essa lacuna. sBTC acrescenta risco de peg e não equivale a BTC nativo imediatamente resgatável. [1] [2]

2. **stBTC sem alavancagem.** Expõe ao mecanismo de Bitcoin Stacking por meio de taxa stBTC/sBTC crescente quando recompensas são incorporadas, sem dívida de sBTC no usuário/vault. Em contrapartida, o retorno é variável e não necessariamente pago em BTC líquido na carteira; há risco de contrato/DAO, capacidade, resgate padrão de semanas e rota de peg separada para BTC nativo. O ~2,6% é alvo/estimativa publicada, não realização verificada em 26/11. [5] [6] [7] [8] [9]

3. **Vault alavancado zvstBTC, apenas como piloto segregado e sem clientes.** Pode capturar spread positivo com exposição ampliada; adiciona debt APR variável, LTV e liquidação, NAV/shares, fee de performance, risco de cap, fila de resgate e várias dependências contratuais. Os alvos de 6–8% e as estimativas de ~3% atual/potencial 8% não comprovam rendimento realizado. O risco/custo não é compensado por um alvo publicitário. [3] [4] [9] [12] [13]

4. **Alternativas externas ou estruturadas, como rotas de comparação, não como substitutos equivalentes.** O supply de WBTC em Aave tinha snapshot inferior a 0,01% APY, sem timestamp/bloco, e depende de taxa flutuante, protocolo e wrapper custodiado. Babylon documenta lock de BTC por 64.000 blocos, slashing e recompensa em BABY (não BTC); não foi confirmada entrada de novos stakes na data. LBTC descreve uma estratégia de calls cobertas: prêmio/reflexo no câmbio do token, risco de limitar ganhos em alta e riscos de contraparte/custódia; o dashboard aberto indicava ausência de contas de custódia na sleeve e não permitiu confirmar implantação ou rendimento realizado. AMMs variam com taxas e inventário/perda impermanente; carry de futuros agrega basis, margem, rolagem, resultado em USD e contraparte; CeFi institucional exige contrato e diligência de crédito, sem taxa BTC pública verificável. Essas rotas não oferecem base para uma promessa varejista simples de rendimento BTC. [14] [15] [16] [17] [18] [19] [20] [21] [22] [23] [24] [25] [26]

## Estrutura da RendeBit e condições para qualquer piloto futuro

O produto permanece **sandbox/testnet**; a documentação de engenharia local fornecida (`documentacao-produto-e-engenharia-rendebit-2026-09.md`) registra que não compra BTC real, não liquida Pix real, não executa bridge real BTC→sBTC nem transmite operações mainnet. A metodologia de lucros local fornecida (`metodologia-fluxo-capitais-lucros-stbtc.md`) descreve um fluxo simulado. O fluxo de lucro organizacional previsto parte apenas de receitas efetivamente realizadas, deduz custos de provedores, provisão tributária e reserva operacional; não usa depósitos, principal, posição ou reserva de clientes. A rota para conta dedicada de lucros não é autorização para execução real.

Se, após as aprovações abaixo, a organização estudar exposição própria, o primeiro desenho deveria ser isolado, sem loop recursivo e financiado exclusivamente por capital organizacional livre, reconhecido e segregado. Isso não reduz os riscos financeiros do protocolo, mas evita confundir capital próprio com direitos de clientes. **Não usar caixa Pix, principal, saldos pendentes ou reservas de resgate de clientes** para financiar a estratégia ou cobrir perdas da tesouraria.

Um produto com recursos de clientes permanece **NO-GO para alavancagem** até haver, cumulativamente: enquadramento jurídico e regulatório escrito; entidade, direitos econômicos e contrapartes identificados; segregação legal, operacional e contábil demonstrável; consentimento específico e informado para uso/risco do ativo; alocação individual de NAV, ganhos, perdas, liquidações e filas; limites de empréstimo e alavancagem; buffer de LTV baseado em parâmetros efetivamente verificados; stress tests conjuntos; gestão/redução de dívida; liquidez de resgate; reconciliação independente; auditoria externa; controles de custódia e resposta a incidentes. Consentimento não substitui autorização, segregação ou os demais requisitos legais. A Resolução BCB 520 contém regras sobre atividade, informação, segregação e uso de ativos de clientes; a incidência concreta depende da estrutura. A Resolução BCB 589 apresenta divergência textual entre datas de vigência do art. 91; o efeito temporal requer avaliação jurídica, sem resolver a discrepância por suposição. [27] [28] [29]

### Métricas e controles antes de qualquer decisão

Em uma eventual avaliação futura, medir e registrar com horário/bloco de referência, fonte e unidade: yield/retorno efetivo subjacente; borrow APR e utilização; spread líquido após taxas; NAV, share price e HWM; performance, reserve e withdrawal fees ativas; LTV/health factor, distância a gatilhos, haircut e penalidades; preço/razão stBTC:sBTC e eventual desconto em mercado; liquidez livre, cap, fila e prazo de resgate; saúde e idade do oráculo; status de contratos, pausas e privilégios de governança; custos e tempo do peg-out. Em ritmo intradiário/event-driven, alertar para spread negativo, oráculo stale, aproximação a limites, mudança de parâmetros, queda de liquidez, pedido de resgate acumulado ou divergência de reconciliação; fazer fechamento e conciliação ao menos diária. Indicadores não substituem capacidade real de amortizar dívida ou executar saída sob estresse. A documentação do Zest descreve oráculos Pyth com tratamento conservador de intervalo de confiança e limite de stale, mas isso não prova configuração correta em qualquer integração RendeBit. [13] [36]

### Condições objetivas de NO-GO

Manter bloqueio para fundos reais se faltar qualquer um destes itens: aprovação independente de regulação e enquadramento; contrato, versão e deployment identificados; estado atual de parâmetros, fees, oráculo, dívida e liquidez lido e registrado; verificação de reservas/peg e rotas de resgate; buffer que sobreviva a stress de preço, basis, borrow, oracle e liquidez; capacidade operacional de reduzir dívida; segregação de ativos e reconciliação sem divergências; auditoria correspondente ao código e integração concretos; plano de custódia/assinatura e dupla aprovação; avaliação de contraparte e parceiro; política de perdas, cooldown e comunicação aprovada. A presença de documentação ou auditoria de componente isolado não prova que a integração completa esteja segura. [4] [5] [27] [35]

## Comunicação ao cliente

A comunicação deve declarar a unidade efetivamente mantida e entregue — BTC nativo, sBTC, stBTC, share de vault ou crédito contratual — e não chamar saldo interno de BTC nativo quando a exposição for outra. Separar rendimento em quantidade de BTC do resultado em BRL: 6% a mais de BTC não significa 6% de ganho em reais; a cotação BTC/BRL pode cair e reduzir o valor em reais, mesmo se a quantidade de BTC crescer.

**Texto ilustrativo para taxa variável, sujeito a validação jurídica e compatibilidade com o contrato real:** “Rendimento estimado e variável, expresso na unidade indicada, não garantido e sujeito a alteração; o rendimento efetivo pode ser menor ou inexistente, e há possibilidade de perda do principal. O valor em reais também varia com a cotação BTC/BRL. A estratégia pode usar ativos em lending/staking e, se aplicável, dívida; taxas, liquidez, conversões e condições de resgate podem reduzir o resultado ou atrasar a saída. Você pode receber sBTC/stBTC ou outro ativo descrito, e não necessariamente BTC nativo. Consulte a taxa, sua data/hora, custos e prazo de saída antes de confirmar.”

Se 6% for uma obrigação contratual fixa, a plataforma não deve descrevê-la como mera estimativa variável: contrato, solvência, fonte do pagamento, condições de alteração, risco de crédito e possíveis efeitos regulatórios têm que ser avaliados e comunicados sem ambiguidade. A Resolução BCB 520 prevê disclosure de condições/riscos e ausência de cobertura por fundo como FGC/FGCoop ou equivalente para ativos virtuais, conforme aplicável; o CDC também exige informação clara e veda publicidade enganosa por ação ou omissão. Divulgação não corrige uma promessa contraditória no destaque, interface ou contrato. [27] [32]

## Próximos passos de pesquisa e decisão, sem execução

1. Confirmar, em nova rodada autorizada, snapshots com bloco/hora para taxa de supply sBTC/stBTC, borrow APR, utilização, fee de reserva, fee de performance, HWM/NAV, cap, LTV, thresholds, haircut, oráculo, relação stBTC/sBTC, capacidade e condições de resgate. Se algum campo não carregar, registrar não disponível — não reutilizar o dado de setembro nem converter alvo em realização.
2. Reconciliar metodologias de yield e períodos: separar target, APR/APY exibido, retorno realizado por período, denominação do pagamento e taxa líquida depois de todas as fees. Coletar séries suficientes para estressar variação de borrow e do yield, sem presumir que um snapshot persista.
3. Solicitar revisão jurídica/regulatória e tributária brasileira sobre serviço prestado, titularidade, custódia, atividade de lending/staking, eventual oferta coletiva, tratamento de ativos de clientes, fluxo Pix/câmbio e regras vigentes. Tratar a divergência textual de vigência da Resolução 589 explicitamente no parecer. [27] [28] [29] [30] [31] [33] [34]
4. Antes de considerar capital organizacional real, completar gates de produto e segurança já registrados nos documentos locais fornecidos: contrato e versão verificados, integração e oráculo avaliados, threat model, auditoria independente, controles de assinatura/custódia, reconciliação, ledger de dupla entrada, limites, pausa e teste documentado de saídas sob estresse. Não há autorização neste relatório para conectar wallet, depositar, emprestar, tomar empréstimo ou movimentar ativos.
5. Manter política comercial bloqueada: sem APY realizado auditável, custo integral, modelo de perda e prazo de liquidez demonstrados, não lançar taxa de 6% como oferta. Um futuro teste de interface pode usar cenários claramente hipotéticos e simulação, sem insinuar operação real ou retorno garantido.

## Referências

[1]: https://docs.zestprotocol.com/stacks/market/earn-yield "How to use Stacks Market to Earn Yield — Zest Protocol"
[2]: https://docs.zestprotocol.com/stacks/market/contracts/vaults "Vaults — Zest Protocol"
[3]: https://docs.zestprotocol.com/stacks/vaults/zvstbtc/yield "Yield — zvstBTC Vault — Zest Protocol"
[4]: https://docs.zestprotocol.com/stacks/vaults/contracts "zvstBTC Contracts — Zest Protocol"
[5]: https://docs.stackingdao.com/stackingdao/the-stacking-dao-app/stbtc-liquid-btc-staking-with-btc-rewards/stbtc-basics "stBTC basics — Stacking DAO"
[6]: https://docs.stackingdao.com/stackingdao/the-stacking-dao-app/stbtc-liquid-btc-staking-with-btc-rewards/withdrawing-from-stbtc "Withdrawing from stBTC — Stacking DAO"
[7]: https://docs.stackingdao.com/stackingdao/core-contracts/stbtc-stacking-dao-core "stBTC: Stacking DAO Core — Stacking DAO"
[8]: https://docs.stacks.co/learn/bitcoin-staking/rewards-and-tranches "Protocol Bond and Rewards Mechanics — Stacks Documentation"
[9]: https://www.stacks.co/blog/the-best-ways-to-earn-yield-on-bitcoin "The Best Ways to Earn Yield on Bitcoin — Stacks Labs"
[10]: https://www.stacks.co/blog/best-bitcoin-staking-options-for-long-term-holders "Best Bitcoin Staking Options for Long-Term Holders — Stacks Labs"
[11]: https://app.zestprotocol.com/market/main/overview "Stacks Market Overview — taxas dinâmicas — Zest Protocol App"
[12]: https://app.zestprotocol.com/market/main/asset/stbtc "Asset Overview — stBTC Risk Parameters — Zest Protocol App"
[13]: https://docs.zestprotocol.com/stacks/market/design/interest-rates "Interest Rates Mechanism — Zest Protocol"
[14]: https://aave.com/docs/aave-v3/markets/supply "Supply Assets on Aave V3"
[15]: https://app.aave.com/reserve-overview/?underlyingAsset=0x2260fac5e5542a773aa44fbcfedf7c193bc2c599&marketName=proto_mainnet_v3 "Wrapped BTC — WBTC — Aave Core Reserve"
[16]: https://wbtc.network/ "WBTC: Bitcoin’s Passport to DeFi"
[17]: https://docs.babylonlabs.io/guides/support/faqs/ "FAQs — Babylon Docs"
[18]: https://docs.babylonlabs.io/stakers/baby_stakers/ "Staking BABY on Babylon"
[19]: https://docs.babylonlabs.io/stakers/btc_stakers/liquid_staking/liquid_staking_tokens/ "Liquid Staking Tokens — Babylon Docs"
[20]: https://docs.lombard.finance/use/lbtc "LBTC — Lombard Docs"
[21]: https://www.lombard.finance/transparency/lbtc/ "LBTC Transparency"
[22]: https://docs.lombard.finance/resources/risk-disclosures "Global Risk Disclosures — Lombard"
[23]: https://docs.uniswap.org/concepts/protocol/fees "Fees — Uniswap Docs"
[24]: https://www.cmegroup.com/markets/cryptocurrencies/bitcoin/bitcoin/specs "Bitcoin Futures Contract Specs — CME Group"
[25]: https://www.coinbase.com/prime/financing "Institutional-grade crypto financing solutions — Coinbase Prime"
[26]: https://www.galaxy.com/global-markets/lending "Institutional Crypto Lending Desk — Galaxy"
[27]: https://www.bcb.gov.br/estabilidadefinanceira/exibenormativo?tipo=Resolu%C3%A7%C3%A3o%20BCB&numero=520 "Resolução BCB nº 520 — versão vigente compilada"
[28]: https://www.bcb.gov.br/estabilidadefinanceira/exibenormativo?tipo=Resolu%C3%A7%C3%A3o%20BCB&numero=589 "Resolução BCB nº 589, de 23 de setembro de 2026"
[29]: https://www.planalto.gov.br/ccivil_03/_ato2019-2022/2022/lei/l14478.htm "Lei nº 14.478/2022 — prestação de serviços de ativos virtuais"
[30]: https://www.planalto.gov.br/ccivil_03/leis/l6385.htm "Lei nº 6.385/1976 — mercado de valores mobiliários"
[31]: https://www.gov.br/cvm/pt-br/Treinamento/legislacao/pareceres-de-orientacao/copy2_of_portaria-conjunta-mf-cvm-no-92-de-21-de-marco-de-2018 "Parecer de Orientação CVM 40 — criptoativos e mercado de valores mobiliários"
[32]: https://www.planalto.gov.br/ccivil_03/leis/l8078compilado.htm "Lei nº 8.078/1990 — Código de Defesa do Consumidor"
[33]: https://www.bcb.gov.br/estabilidadefinanceira/exibenormativo?tipo=Resolu%C3%A7%C3%A3o%20BCB&numero=521 "Resolução BCB nº 521 — operações com ativos virtuais no mercado de câmbio"
[34]: https://www.planalto.gov.br/ccivil_03/_ato2011-2014/2013/lei/l12865.htm "Lei nº 12.865/2013 — arranjos e instituições de pagamento"
[35]: https://docs.stacks.co/learn/sbtc/sbtc-operations/withdrawal "Pegging out sBTC — Stacks Documentation"
[36]: https://docs.zestprotocol.com/stacks/market/design/oracles "Oracles — Zest Protocol"
