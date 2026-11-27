# Revisão UX RendeBit — novembro de 2026

## Escopo e mudanças feitas

Revisão incremental (extensão/preserve) restrita a homepage, resgate e ajuda, preservando a identidade bege e laranja e os avisos de risco existentes. Na homepage, o cenário estimado em BTC e seu equivalente de referência em BRL agora aparecem separados, e o prazo de 90 dias por aporte fica mais visível. No resgate, a confirmação chama a quantidade de “a resgatar”, identifica a cotação como pronta (sem sugerir reserva antecipada) e apresenta estados claros de expiração, erro e revisão manual. A chave idempotente da confirmação permanece estável para cada cotação; erros invalidam seu prazo, atualizam o resumo e exigem uma ação explícita antes de qualquer nova tentativa. Quando a prévia de saída antecipada mudar, o cliente envia `exitPreview` opcional, obtém uma nova cotação e zera os aceites, sem confirmar novamente por conta própria. Na ajuda, foram simplificados os termos sobre prazo, lote e principal; PDFs e atendimento inexistentes são marcados como indisponíveis em vez de simular sucesso. O diálogo de login inclui GitHub via `startLogin("github")`, com erro amistoso e ressalva de que ainda depende de configuração e credenciais; os callbacks do servidor não foram alterados.

| Antes | Depois | Por quê |
| --- | --- | --- |
| “Saldo reservado” e “Quantidade reservada” antes de confirmar | “Cotação pronta” e “Quantidade a resgatar” | Evita afirmar que fundos já foram bloqueados; explicita que só existe uma cotação. |
| Uma chave aleatória diferente em cada retry da confirmação | Uma chave de confirmação determinística por usuário e ID da cotação | Reaproveita a mesma chave quando houver repetição para a mesma cotação e mantém idempotência por cotação. |
| Erro de confirmação mantinha a cotação acionável | Qualquer erro zera o prazo, retira os aceites e atualiza o resumo; mensagem inline e nova cotação explícita | Impede confirmar novamente com uma cotação consumida ou que possa refletir estado antigo. |
| Mudança de prazo/estado podia ser confusa após rejeição | Para erro de alteração da prévia/aceite, o cliente pode obter uma cotação atualizada, informar a mudança e exigir novos aceites; não confirma automaticamente | Torna o novo consentimento explícito e reduz pedidos acidentais. |
| Falha que exige revisão podia parecer passível de retry ou novo Pix | Orientação inline e no histórico: não repetir, acompanhar o status; atendimento indisponível na demonstração | Evita prometer repetição/resultado de Pix quando o desfecho requer revisão manual. |
| Prazo e estimativa monetária compartilhavam hierarquia/unidade | Prazo de 90 dias em nota destacada; cenário-base em BTC separado do equivalente BRL marcado como referência | Reduz confusão entre rendimento nativo em BTC e variação/valor em reais, sem remover ressalvas. |
| “Ledger”, rede e prazo pouco contextualizados para iniciantes | “Registro/histórico”; explicação de lote, principal e de que a rede é usada na transferência | Explica os termos operacionais onde impactam decisão, sem esconder etapas ou riscos. |
| CTA afirmava que PDF foi gerado embora só houvesse toast | PDF e compartilhamento fiscal explicitamente indisponíveis nesta demonstração | Não anuncia um artefato que não foi produzido. |
| CTA de suporte mostrava toast de sucesso sem canal ligado | Atendimento marcado indisponível e CTA desativado | Evita simular contato e evita sugerir disponibilidade inexistente. |
| Login oferecia somente Google e Apple | Incluído botão GitHub via `startLogin("github")` e mensagem de configuração/credenciais necessárias, com retorno amigável quando indisponível | Expõe a opção sem prometer que o provedor esteja operacional ou completo. |

## Limitações e fora de escopo

- A interface não cria canal de atendimento, serviço de relatório fiscal nem operação de Pix real; esses itens seguem indisponíveis.
- A detecção visual de revisão manual usa status do histórico e mensagens de erro reconhecíveis; não altera o fluxo do backend nem confirma a liquidação externa.
- A ação automática após erros de aceite/mudança limita-se a preparar uma cotação nova para revisão. A pessoa deve verificar valores e marcar novamente cada aceite antes de confirmar.
- Nenhuma alteração foi feita em `shared/const.ts`, `client/src/const.ts`, callbacks OAuth/backend, schema ou documentos não autorizados. A mudança de login é somente no diálogo cliente. Não houve commit, push ou deploy.
- Existem alterações concorrentes no repositório, inclusive nos dois arquivos de código deste escopo. Foram preservadas; esta nota descreve apenas as mudanças desta revisão.
