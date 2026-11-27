# cbBTC para RendeBit: opção alavancada para clientes no Brasil?

**Conclusão:** interpreto “cbBTD” como **cbBTC**. cbBTC, por si só, é um wrapper de BTC custodiado pela Coinbase, sem rendimento nativo e sem alavancagem. A estrutura alavancada relevante é depositar BTC convertido em cbBTC como garantia e tomar USDC emprestado em um mercado Morpho Blue na Base; isso combina exposição a BTC com dívida em dólar e risco de liquidação. Na consulta de **26/11/2026 BRT** (runtime em 27/11 UTC), não encontrei confirmação oficial de que o produto Coinbase Borrow esteja disponível para residentes do Brasil: a disponibilidade brasileira de DeFi Earn em USDC é uma função distinta e não comprova elegibilidade para Borrow. Portanto, a análise não sustenta integrar essa operação à mainnet para clientes principais antes de confirmar elegibilidade, mercado/termos, consentimento de risco e controles de liquidação.

## O que é — e o que não é — cbBTC

A Coinbase descreve cbBTC como token respaldado 1:1 por BTC mantido em sua custódia. Para clientes elegíveis, retirar BTC da conta Coinbase para uma rede suportada converte o ativo em cbBTC; depositar cbBTC em uma conta Coinbase converte-o de volta em BTC. O resgate depende, portanto, dos fluxos e da elegibilidade da Coinbase; manter o token em uma carteira on-chain não equivale a ter BTC nativo sob custódia própria. O endereço publicado pela Coinbase para cbBTC na **Base mainnet** é `0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf`. [1] [2]

O white paper da Coinbase atribui à Coinbase controles de emissão e contrato que incluem administração/upgrade, blacklist e pausa, além da custódia das reservas. Também reconhece risco de contrato e risco de preço de cbBTC em relação a BTC nos mercados. Isso não invalida o respaldo anunciado, mas significa que o wrapper acrescenta dependência do emissor, da custódia, da conversão, do contrato e da rede. A Coinbase informa que hoje não cobra pela conversão de wrapping/unwrapping, mas há taxas de rede em retiradas; condições e elegibilidade devem ser verificadas no fluxo aplicável. [1]

A página de ajuda para wrapped assets atualmente lista cbBTC em Base, Ethereum, Solana e Arbitrum e, para transferências de cbBTC via Coinbase, lista Canadá, Japão e Geórgia como regiões indisponíveis — não Brasil. Isso é evidência favorável à disponibilidade do **wrapper/transferência**, sujeita à elegibilidade individual; não é evidência de empréstimo disponível no Brasil. A Coinbase também informa que cbBTC não tem livro de ofertas nem par de negociação separado na própria Coinbase. [2] [3]

## Quatro exposições diferentes

- **Manter ou envelopar BTC em cbBTC:** cria exposição ao BTC, mas não produz rendimento por si só. O wrapper não é uma posição alavancada nem uma promessa de yield.
- **Tomar USDC emprestado contra cbBTC:** a Coinbase descreve o fluxo em que BTC usado como garantia é convertido em cbBTC e transferido para um contrato Morpho na Base. A dívida em USDC aumenta com os juros; a garantia pode ser liquidada se o LTV ultrapassar o limite do mercado. A taxa de página ou um exemplo promocional não é uma cotação individual nem uma taxa futura garantida. [4] [5]
- **Fornecer USDC para earning:** é a posição do credor/supplier, não do tomador. A Coinbase anunciou em setembro de 2026 um rollout de DeFi Earn em USDC para clientes elegíveis no Brasil e Canadá, com recursos encaminhados a vaults Morpho na Base. As taxas são determinadas pelo mercado e podem mudar. Isso confirma anúncio de **supply/earning** para clientes brasileiros elegíveis, não Borrow no Brasil. A ajuda da Coinbase alerta que resgates, em geral imediatos, podem atrasar em momentos de alta demanda. [6] [7]
- **Fornecer cbBTC como collateral em um mercado Morpho Blue:** não gera automaticamente juros sobre o cbBTC. Em Blue, o borrower deposita a garantia e toma o ativo emprestado; os lenders fornecem o *loan token* — por exemplo, USDC — para receber juros. Assim, depositar cbBTC para abrir um empréstimo não é o mesmo que fornecer USDC para ganhar yield, nem é um “supply de cbBTC com rendimento”. [8]

Uma **compra spot** de BTC/cbBTC é exposição comprada sem dívida protocolar, embora mantenha risco de preço e, no caso de cbBTC, riscos adicionais do wrapper. Uma posição **long em perpétuo** usa derivativo e sua própria margem, funding e liquidação por regras da venue; não requer o mecanismo BTC→cbBTC→empréstimo USDC. Os riscos e custos desses produtos não são intercambiáveis, e este relatório não estima taxas, funding ou preços atuais de spot/perpétuos.

## Brasil: Borrow não está confirmado

A página pública Coinbase Borrow ainda afirma “disponível inicialmente” nos EUA, excluindo Nova York. Essa indicação de Nova York ficou desatualizada: em 17/11/2026, a própria Coinbase anunciou que clientes de Nova York já podiam tomar USDC contra BTC, ETH ou SOL, completando disponibilidade nos 50 estados americanos. A ajuda Coinbase sobre empréstimos descreve clientes verificados residentes nos EUA e acesso limitado no Reino Unido ou Canadá. Esses registros ajudam a corrigir o alcance nos EUA, mas nenhum deles confirma elegibilidade brasileira para o empréstimo. [4] [5] [9]

Não se deve inferir Borrow Brasil a partir de nenhum destes fatos isolados: a Coinbase aceita transferências de cbBTC para clientes em países selecionados; DeFi Earn USDC foi anunciado para clientes brasileiros elegíveis; Morpho é permissionless; ou há uma API CDP para construir experiências de Borrow. A API CDP documentada atende smart accounts de usuários e, atualmente, apenas Base mainnet e Morpho Blue. A documentação prevê consultar produtos e posições e criar/ajustar/fechar posições, mas não declara suporte a sandbox/testnet; tampouco comprova que o produto de consumo Borrow esteja aberto a clientes brasileiros. Não usei a API nem qualquer conta, carteira, credencial ou fundo. [3] [6] [10]

Há ainda um erro aritmético nos exemplos de tarifa da documentação CDP: **25 bps = 0,25%** e **100 bps = 1%**. Portanto, sobre 100 USDC, 25 bps correspondem a 0,25 USDC e 100 bps a 1 USDC — não a 0,025 e 0,10 USDC como aparece nos exemplos da página. Se uma tarifa vier a ser configurada, deve-se usar a definição correta em basis points e confirmar a tarifa efetivamente aplicável; a análise abaixo não incorpora fee de originação. [10]

## Sensibilidades ilustrativas: USDC contra garantia BTC

Para ilustrar o mecanismo, suponho **US$ 100.000 de garantia**, dívida inicial em USDC equivalente a 70%, 50% ou 30% do valor da garantia, USDC a US$ 1 e um **LLTV de 86%**. O 86% é apenas um parâmetro didático: aparece em documentação antiga de empréstimos e entre os LLTVs disponíveis no protocolo, mas não foi confirmado como parâmetro de um mercado Coinbase Borrow atual para clientes brasileiros. Cada mercado Morpho tem seus próprios ativos, LLTV, oráculo e modelo de juros. [4] [8]

O recuo do preço BTC/USD que leva o LTV até a igualdade com LLTV, mantendo a dívida fixa, é `1 − LTV inicial / 0,86`. Para LTV inicial de 70%, 50% e 30%, respectivamente, isso dá **18,60%, 41,86% e 65,12%**. Na documentação atual do protocolo, igualdade com LLTV é o ponto sem margem de segurança; a posição torna-se liquidável quando `LTV > LLTV`. Para gestão prudente, não se deve planejar operar na igualdade. Juros acumulados também elevam o LTV mesmo se o preço do BTC ficar parado. [8]

Com LTV inicial de 70% e ignorando juros, uma queda do BTC de 10%, 20% e 30% elevaria o LTV, respectivamente, para **77,78%, 87,50% e 100%**. A queda de 20% já ultrapassaria o LLTV hipotético de 86%. Para LTV inicial de 50%, os mesmos choques produziriam **55,56%, 62,50% e 71,43%**; para LTV de 30%, **33,33%, 37,50% e 42,86%**. São cenários matemáticos, não thresholds de um mercado atual.

O custo do tempo pode consumir parte do buffer. Com dívida de US$ 70.000 e **APR hipotético constante de 8%**, usando juros simples proporcionais a `90/365`, os juros em 90 dias seriam **US$ 1.380,82** e a dívida passaria a **US$ 71.380,82**. Com a garantia ainda valendo US$ 100.000, o LTV subiria de 70% para **71,38%**; se, além disso, BTC caísse 20%, o LTV seria aproximadamente **89,23%**. O cálculo não modela a acumulação real do protocolo, variação de taxa ou fee; não representa uma taxa observada ou oferta da Coinbase.

### Carry em USDC não é rendimento de BTC

Considere US$ 100.000 de BTC como garantia própria, tome US$ 70.000 em USDC e coloque os US$ 70.000 emprestados em um produto de supply. A equity inicial permanece aproximadamente US$ 100.000, supondo que o dinheiro tomado fique investido em USDC ao par e que se ignorem custos e mudanças de preço. A medida de retorno abaixo usa essa equity de US$ 100.000, **não apenas os US$ 30.000 de folga entre collateral e dívida**.

- Se a taxa de supply fosse hipoteticamente 8% ao ano e o custo do Borrow 6%, o rendimento bruto anual seria US$ 5.600, o custo dos juros US$ 4.200 e o carry líquido **US$ 1.400/ano**, ou **1,40% da equity original**. Em 90 dias, pelo cálculo simples `taxa × 90/365`, seriam cerca de US$ 1.380,82 de rendimento, US$ 1.035,62 de juros e **US$ 345,21 líquidos**, equivalentes a **0,345% da equity**.
- Se supply fosse hipoteticamente 5% e Borrow 8%, o resultado seria **−US$ 2.100/ano** (−2,10% da equity) ou **−US$ 517,81 em 90 dias** (−0,518%).

São exemplos para mostrar o sinal do spread, não previsões, APYs atuais, nem promessa de 6% ou qualquer rendimento. Não incluem oscilação das taxas variáveis, taxas de originação/protocolo, incentivo em tokens, gas, spread, slippage, risco de USDC perder a paridade, impostos ou BRL/USD. Mesmo no caso positivo, uma queda de apenas 1,4% no valor da garantia de US$ 100.000 representa US$ 1.400 de perda de preço — igual ao carry líquido anual hipotético do primeiro exemplo, antes dos custos.

### Loop para recomprar BTC: exposição long alavancada

Se o USDC tomado for usado para comprar mais BTC e esse BTC for novamente dado em garantia, o retorno passa a depender diretamente da exposição ampliada ao BTC. Num loop idealizado, sem custo ou limite de liquidez, o multiplicador de exposição é `1 / (1 − LTV)`: **3,33×** a 70% de LTV, **2×** a 50% e **1,43×** a 30%.

Antes de considerar liquidação, cada queda do BTC de 10%, 20% e 30% corresponderia, aproximadamente, a perdas de equity de **33,3%, 66,7% e 100%** no loop a 70%; **20%, 40% e 60%** no loop a 50%; e **14,3%, 28,6% e 42,9%** no loop a 30%. Essa aproximação linear exclui juros, taxas e mudanças no caminho do loop. No caso de 70%, o limiar de liquidação hipotético seria cruzado após uma queda de cerca de 18,6% — antes das perdas teóricas de 20% e 30% se materializarem como numa posição simplesmente mantida. Liquidação pode encerrar a posição e consumir collateral com o incentivo do liquidante. [8]

## Dívida USDC e dívida em BTC não têm o mesmo risco de razão

Com **collateral em BTC e dívida em USDC**, a queda de BTC/USD reduz o valor da garantia na unidade em que a dívida é medida, enquanto a dívida em USDC continua próxima do dólar; por isso o LTV sobe. Em um caso hipotético com dívida também denominada em sBTC e garantia em um derivativo de BTC, uma mudança comum no preço em dólares dos dois lados pode se compensar parcialmente na razão. Isso depende de acompanhamento de preço e unidade, e não elimina risco: diferença de paridade/base entre ativos, oráculos, liquidez ou falha do derivativo podem deteriorar a razão. Não se deve tratar uma posição USDC-collateral BTC como equivalente a uma posição com dívida e garantia ambos ligados a BTC. Morpho calcula LTV comparando o valor do collateral na unidade do loan token. [8] [11]

## O prazo de 90 dias não protege contra liquidação

Um prazo fixo ou uma trava de 90 dias não desativa o mecanismo on-chain de liquidação antes do vencimento, não impede que os juros aumentem a dívida e não garante que o collateral ou USDC possam ser resgatados sem atraso. A Coinbase explica que loans de taxa variável podem ser pagos a qualquer momento, enquanto loans de taxa fixa têm vencimento; pagamento antecipado não reduz os juros devidos e a dívida não quitada no vencimento pode ficar elegível para liquidação. Separadamente, em um vault Morpho, saques podem sofrer atraso se houver demanda elevada ou liquidez insuficiente. [4] [7] [8]

## Implicação para RendeBit

Para clientes brasileiros, a alternativa publicamente sustentada nesta consulta é avaliar, como produto separado e sem presumir ativação, o **supply de USDC** anunciado para clientes elegíveis — ainda sujeito a taxa variável, risco de vault/protocolo e liquidez. Isso não resolve nem prova acesso a Borrow. Wrapper simples, supply de USDC, collateral cbBTC, empréstimo USDC e long perpétuo devem ser apresentados como produtos com exposições, fontes de retorno e gatilhos de perda diferentes.

Não integraria Borrow em mainnet para principal de cliente antes de obter confirmação oficial de elegibilidade e termos para Brasil, fixar o mercado e seus parâmetros/oráculo/taxa aplicáveis, definir limites conservadores de LTV e resposta a alertas, e obter consentimento informado que descreva liquidação, riscos do wrapper e da Base, estabilidade do USDC, juros variáveis, liquidez e impactos tributários/regulatórios a validar com especialistas. O acesso à documentação ou à API não substitui esses gates. Nenhuma operação, assinatura, movimentação de ativo ou acesso a conta foi realizado nesta análise.

## Referências

[1]: https://coinbase.bynder.com/m/1303c2f4d78fc966/original/cbBTC-White-Paper.pdf "cbBTC white paper da Coinbase"
[2]: https://www.coinbase.com/blog/coinbase-wrapped-btc-cbbtc-is-now-live "Coinbase Wrapped BTC cbBTC is now live"
[3]: https://help.coinbase.com/en/coinbase/trading-and-funding/sending-or-receiving-cryptocurrency/coinbase-wrapped-btc "Coinbase wrapped assets: envio, recebimento e restrições"
[4]: https://help.coinbase.com/coinbase/trading-and-funding/loan/loan-intro "Coinbase crypto-backed loans: introdução, elegibilidade e termos"
[5]: https://www.coinbase.com/borrow "Coinbase crypto-backed loans"
[6]: https://www.coinbase.com/blog/coinbase-usdc-earning-brazil-canada "Coinbase e Morpho levam earning em USDC ao Brasil e ao Canadá"
[7]: https://help.coinbase.com/coinbase/trading-and-funding/loan/lending-intro "Coinbase crypto-backed lending: funcionamento, taxas e riscos"
[8]: https://docs.morpho.org/learn/concepts/blue/ "Morpho Blue: mercados de taxa variável"
[9]: https://x.com/coinbase/status/2122752951689368023 "Coinbase anuncia Borrow para Nova York e disponibilidade nos 50 estados"
[10]: https://docs.cdp.coinbase.com/wallets/using-wallets/defi-borrow "CDP Wallets DeFi Borrow API"
[11]: https://docs.morpho.org/learn/resources/risks/ "Morpho: riscos e segurança"
