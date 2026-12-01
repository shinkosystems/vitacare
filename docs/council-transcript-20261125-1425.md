# LLM Council Transcript — Tela Inicial & Calendário Unificado (VitaCare Ocupacional)

- **Data:** 2026-11-25 14:25 (BRT)
- **Projeto:** VitaCare Ocupacional (Nuvem Soberana)

---

## 1. Pergunta Original do Usuário
> "run the council: precisamos de uma tela inicial que tenha um calendário unificado para ver as tarefas, tipo o que já temos no SAV. Como sugere para que o colaborador faça a auto-gestão e que o gestor veja todos. Também como opção de compartilhamento de responsáveis. Tipo criação de novas tarefas."

---

## 2. Pergunta Enquadrada (Contexto Enriquecido)
A VitaCare gerencia ~200 empresas clientes (SST / Medicina Ocupacional), ~599 colaboradores, 3 filas de atendimento WhatsApp (Comercial, Agendamento, Técnico SST) e equipe interna na tabela `operadores` (`admin` vs `operador`, com `setor_padrao`). Hoje a Central possui: Atendimento WhatsApp, Demandas (`demandas_kanban`), Empresas & Clientes (`vencimentos_documentos`, `colaboradores`, `eventos_calendario`), Inspeções SST (`inspecoes_campo`) e Admin & Métricas.

Decisões em pauta:
1. O que entra no calendário unificado e o que NÃO entra (sem criar um segundo Kanban nem poluir com 200 vencimentos)?
2. Como equilibrar auto-gestão do colaborador/operador com visão total do gestor/admin?
3. Como modelar compartilhamento de responsáveis e criação rápida de tarefas?

---

## 3. Respostas Independentes dos 5 Conselheiros

### The Contrarian *(Anonimizado como Response B)*
A premissa central deste projeto tem uma falha estrutural: vocês estão tentando importar a lógica do SAV 2.0 (trabalho de campo agendado) para uma operação de atendimento reativo (3 filas de WhatsApp + backoffice).
1. A nova tela inicial vai ser ignorada. Operadores de Agendamento e Comercial vivem de tempo de resposta no WhatsApp; colocar um calendário na frente cria atrito e vira tela fantasma em 10 dias.
2. Unificar tudo é fabricar ruído e um Kanban zumbi. Jogar vencimentos de PGR/PCMSO e 599 ASOs soterra o acionável. Calendário deve ser apenas projeção com data marcada do que já existe em `demandas_kanban` e `inspecoes_campo`. Vencimentos são gatilhos de alerta, não tarefas.
3. Múltiplos responsáveis destroem a prestação de contas (risco jurídico em SST). Só pode existir 1 único dono (`responsavel_id`); os demais são participantes/observadores sem poder de diluir a cobrança.
4. Visão total do gestor no calendário é ilusão de controle. Gestor precisa de filtro por exceção (atrasos, sobrecarga por operador e itens sem dono).

### The First Principles Thinker *(Anonimizado como Response E)*
Vocês estão tentando resolver um problema de priorização operacional construindo um calendário — e copiando o modelo errado. O SAV 2.0 é operação de campo (agenda rígida). A VitaCare é híbrida.
Duas perguntas reais: Operador ("O que eu preciso executar hoje para nada estourar?") e Gestor ("O que está atrasado ou prestes a estourar, e quem está sobrecarregado?").
1. Separe Tempo de Trabalho sem tabela paralela: `demandas_kanban` é a única fonte de trabalho executável (incluindo tarefas avulsas). No Calendário só entram compromissos com data rígida (`inspecoes_campo` e `eventos_calendario`). Os ~200 vencimentos funcionam como gatilhos que, a 30/60 dias, geram demanda acionável com dono.
2. Home = "Meu Dia", não Google Calendar: operador vê fila priorizada (atrasadas + hoje), compromissos do dia e contador vivo da fila WhatsApp. Admin tem a mesma tela com seletor de escopo (`Minhas` vs `Equipe` e filtro de gargalos/atrasos).
3. Elimine "múltiplos responsáveis": 1 `responsavel_id` obrigatório + `participantes_ids` opcional. Delegar é transferir o dono único.

### The Expansionist *(Anonimizado como Response C)*
Essa nova Tela Inicial é a chance de transformar a VitaCare em um Motor Preditivo de Receita e Retenção.
1. Tudo em camadas ligáveis (Kanban, Inspeções, Avulsas e Vencimentos convertíveis em 1 clique em demanda comercial/agendamento).
2. Operador vê "Meu Dia"; gestor ganha Mapa de Carga por Setor com drag-and-drop e tempo real por cliente para precificar contratos.
3. 1 Dono principal + Co-responsáveis (squads) + criação rápida de tarefa direto de dentro do WhatsApp.
4. Salto oculto: abrir Calendário de Conformidade para as 200 empresas clientes (lock-in e redução de churn).

### The Outsider *(Anonimizado como Response D)*
Parece que estão resolvendo um problema de gestão mudando a tela inicial de quem atende WhatsApp. Reaproveitar tela do SAV 2.0 sem validar rotina real gera rejeição.
Misturam fatos (vencimentos) com ações (tarefas). Só deve entrar no calendário o que exige ação humana com data marcada; sem tarefas avulsas fora do Kanban.
1 único responsável + participantes. Não desenhem a tela do operador para agradar o gestor — se parecer ferramenta de vigilância, a equipe para de atualizar.

### The Executor *(Anonimizado como Response A)*
Monte uma camada de leitura unificada (`VIEW vw_calendario_unificado`) com `UNION ALL` de `demandas_kanban` (cards abertos com prazo) e `eventos_calendario`. Os 200 vencimentos ficam fora por padrão (checkbox opcional 30d + botão "Gerar Demanda").
Mesma tela (`/`): operador pré-filtrado; admin com barra de chips por operador (`Todos | João (4) | Maria (11)`) destacando vencidas em vermelho.
1 `responsavel_id` (NOT NULL) + `co_responsaveis UUID[]`. Botão `+ Nova Tarefa` fixo no topo gravando em `demandas_kanban`. Atalho fixo de WhatsApp no cabeçalho.

---

## 4. Rodada de Peer Review Anônimo (Mapeamento Revelado)
- **Response A** = The Executor
- **Response B** = The Contrarian
- **Response C** = The Expansionist
- **Response D** = The Outsider
- **Response E** = The First Principles Thinker

### Resumo dos 5 Revisores
1. **Reviewer 1 (Geral):** Mais forte **E** | Maior ponto cego **C** | Faltou em todas: LGPD/sigilo clínico entre setores + cobertura de férias/choque de horário.
2. **Reviewer 2 (Produto & UX):** Mais forte **E** | Maior ponto cego **C** | Faltou em todas: ergonomia Desktop vs. Mobile (campo) + ações inline de 1 clique.
3. **Reviewer 3 (Engenharia & Dados):** Mais forte **E** (mérito técnico **A**) | Maior ponto cego **C** | Faltou em todas: tabela N:N em vez de `UUID[]`, idempotência nos gatilhos de vencimento e índices compostos/timezone.
4. **Reviewer 4 (Operação & Adoção):** Mais forte **E** | Maior ponto cego **C** | Faltou em todas: cobertura de ausências (reatribuição em lote) e encerramento em 1 clique integrado ao WhatsApp.
5. **Reviewer 5 (Business & Compliance SST):** Mais forte **E** | Maior ponto cego **C** (e risco em **A**) | Faltou em todas: hierarquia regulatória (eSocial/NRs), escalonamento automático por ausência/SLA e trilha de auditoria imutável.

---

## 5. Veredito Final do Chairman

### Onde o Conselho Concorda
- Fonte única de trabalho executável: `demandas_kanban` (sem segundo Kanban).
- 1 único dono obrigatório (`responsavel_id`) + participantes de apoio (nunca responsabilidade diluída).
- Separar fatos (200 vencimentos) de ações (tarefas com dono).
- Mesma tela para operador e gestor, mudando o escopo (`Minhas` vs. `Equipe`).
- Atalho vivo para as 3 filas de WhatsApp sempre visível no topo.

### Onde o Conselho Diverge
- Grade mensal pura vs. Hub "Meu Dia" (o Conselho convergiu fortemente para **Hub "Meu Dia" + Calendário Semanal/Mensal alternável**).
- Vencimentos escondidos em checkbox manual vs. gatilhos automáticos 30/60d (o Chairman decide por **gatilhos automáticos idempotentes + painel lateral compacto "Renovações 30D"**, nunca dependendo só de checkbox manual).

### Pontos Cegos Capturados no Peer Review
- Cobertura de férias/ausências (reatribuição em lote pelo gestor).
- Tabela relacional N:N `demanda_participantes` em vez de `UUID[]`.
- Hierarquia regulatória (selo SST/eSocial) + segregação LGPD de dados clínicos.
- Ações inline de 1 clique + trilha de auditoria.

### A Recomendação
Construir a Tela Inicial **"Início / Meu Dia"** com:
1. **Esquerda (Auto-gestão):** Fila priorizada (Atrasadas → Hoje → Próximos 7d) com baixa/reagendamento em 1 clique + atalho vivo para WhatsApp.
2. **Direita (Calendário Unificado):** Visão Semana/Mês projetando `demandas_kanban` (com prazo) + `eventos_calendario` + `inspecoes_campo`.
3. **Visão Gestor (Admin):** Toggle `Minhas | Equipe` + chips clicáveis por operador com contador de atrasos + filtro `Sem dono` + reatribuição em lote.
4. **Compartilhamento & Criação Rápida:** 1 `responsavel_id` obrigatório + tabela N:N `demanda_participantes`; botão fixo `+ Nova Tarefa` no topo (e atalho dentro do chat WhatsApp) gravando em `demandas_kanban`.

### A Primeira Coisa a Fazer
Criar a migration (`responsavel_id`, `data_prazo` em `demandas_kanban` + tabela `demanda_participantes`) e o endpoint `GET /api/home/calendario` unificando `demandas_kanban` + `eventos_calendario` + `inspecoes_campo` com filtros `escopo=minhas|equipe` e `operador_id`.
