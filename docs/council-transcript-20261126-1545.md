# LLM Council Transcript — Agendamento de ASO no Portal do Cliente & Destino dos Pedidos (VitaCare Ocupacional)

- **Data/Hora:** 2026-11-26 15:45 (BRT)
- **Projeto:** VitaCare Ocupacional (Nuvem Soberana Shinkō)
- **Metodologia:** Karpathy LLM Council (5 Conselheiros Independentes + Peer Review Anônimo + Síntese do Chairman)

---

## 1. Pergunta Original do Usuário (Pedro Borba)
> *"council this: simulei um pedido de aso. no portal da shinkō aparece, mas no da equipe VitaCare não. Precisamos conectar alguma ferramenta de agendamento. Vejo que há vários repositórios gratuitos no github para isso. Quero que o dono da empresa defina os horários de disponibilidade que serão visualizáveis pelo cliente no portal do cliente e uma vez solicitado, vá para algum lugar. Contudo, ainda não sei para onde."*

---

## 2. Pergunta Enquadrada (Contexto Enriquecido & Arquitetura Real)

A VitaCare Ocupacional atende cerca de 200 empresas clientes no modelo de Nuvem Soberana. Possui:
1. **Central Multiatendente Operacional:** Operadores com isolamento RBAC por setor (`comercial`, `tecnico`, `agendamento`, `gestao`).
2. **Portal do Cliente RH (`portal.html`):** Onde o gestor de RH cadastra colaboradores e solicita exames (ASO Admissional, Periódico, Demissional, Retorno, Mudança de Risco).
3. **Infraestrutura Soberana na VPS (`179.198.125.140`):**
   - `vitacare-app` (Node.js/Express, porta 3010)
   - `vitacare-postgres` (PostgreSQL `vitacare_prod` com `demandas_kanban`, `eventos_calendario`, `colaboradores`)
   - `vitacare-waha` (WhatsApp API oficial)
   - `calcom` (Cal.com open-source auto-hospedado ativo na porta 3300 em `https://agenda.shinkosos.com.br`)
   - `shinko-gateway` (Nginx com proxy reverso e SSL)

### As Três Tensões Críticas em Pauta:
1. **A Falha de Visibilidade Imediata:** Por que o pedido de ASO gerado no portal apareceu no histórico do cliente mas não na visão da equipe VitaCare? (Causa raiz: isolamento setorial no Kanban `setor = 'agendamento'` enquanto operadores estavam filtrados em `tecnico`/`comercial`/`gestao`, somado à ausência de notificação em tempo real/alerta).
2. **Ferramenta Externa do GitHub (ex: Cal.com / Easy!Appointments) vs. Motor Nativo de Slots:** Vale a pena acoplar um repositório open-source externo de agendamento para escolher horários, ou a natureza regulatória do ASO (exames complementares, jejum, repouso acústico, médico examinador) exige motor próprio?
3. **O Destino do Pedido ("Vá para algum lugar"):** Uma vez que o cliente escolhe a data/horário e confirma o colaborador, para onde exatamente essa solicitação deve ir para fechar o ciclo operacional sem intervenção manual caótica?

---

## 3. Respostas Independentes dos 5 Conselheiros (Fase 1)

### The Contrarian *(Anonimizado na Rodada 2 como Response C)*
O maior erro aqui é achar que agendar um ASO é igual a marcar uma reunião de 15 minutos no Calendly ou Cal.com. Se vocês plugarem um repositório genérico de agendamento do GitHub no portal, a operação da VitaCare vai entrar em colapso em menos de 30 dias.
1. **ASO não é consulta médica comum:** Um ASO Admissional de recepcionista leva 15 minutos de exame clínico. Já um ASO de operador de máquinas exige Audiometria (que exige 14 horas de repouso acústico prévio), Espirometria, Eletrocardiograma, Acuidade Visual e Coleta de Sangue em jejum. Se o cliente apenas "escolhe um horário" num calendário genérico, o trabalhador chega às 14h da tarde sem jejum, sem repouso auditivo, e o médico não pode emitir o atestado. Resultado: retrabalho, cliente furioso e perda de credibilidade.
2. **O problema do "Para onde vai":** Se você não sabe para onde vai, colocar ferramenta na frente é automatizar o caos. Hoje o pedido sumiu da equipe porque o Kanban isola por setor (`agendamento` vs `tecnico`/`comercial`) e ninguém recebe alerta push. Se adicionar mais um app externo, você terá dois sistemas dessincronizados e o trabalhador na porta da clínica sem ficha pronta.
3. **Veredito:** Proibido embutir repositório externo genérico. A disponibilidade precisa ser baseada em **Slots de Capacidade Clínica (Vagas por Turno/Especialidade)** gerenciados no próprio VitaCare, e o destino mandatório é uma tríade: Ficha Pré-ASO no sistema + Guia de Encaminhamento via WhatsApp para o trabalhador + Card com trava de documentos no Kanban.

---

### The First Principles Thinker *(Anonimizado na Rodada 2 como Response A)*
Vamos decompor o agendamento de ASO até suas variáveis fundamentais. O que é, em essência, um agendamento ocupacional?
É a sincronização de 4 entidades distintas:
1. **A Demanda Jurídica:** O RH que precisa do atestado assinado até a data de admissão do eSocial (Evento S-2220).
2. **A Preparação do Trabalhador:** O colaborador precisa saber quando ir, onde ir, e quais requisitos físicos cumprir (jejum, descanso).
3. **A Capacidade Física da Clínica/Médico:** Quantos exames clínicos o médico examinador consegue realizar por hora (vazão de slots: ex: 4 por hora).
4. **A Ordem de Serviço Operacional:** A equipe da VitaCare precisa emitir a Guia de Encaminhamento e faturar o serviço.

Por que o pedido atual sumiu? Porque hoje o sistema trata o pedido como texto solto num Kanban (`tipo_demanda: agendamento_aso`). Um Kanban é para resolução de problemas humanos; um agendamento é uma **reserva de capacidade com data e hora**.
**Onde deve ir o pedido?**
1. **Estado 1 (Reserva Imediata):** O slot sai da disponibilidade da clínica e entra em `agenda_medica` (status: `confirmado_aguardando_presenca`).
2. **Estado 2 (Disparo ao Paciente):** WhatsApp automático via WAHA para o colaborador com mapa da clínica e instruções de preparo (elimina 90% dos no-shows).
3. **Estado 3 (Fila de Recepção/Triagem):** Aparece na tela da recepcionista/técnica da clínica no dia agendado.
Não se usa GitHub repo externo aqui: você já tem PostgreSQL, Express e Cal.com na VPS. Mas a lógica de SST deve ser nativa: uma tabela simples `clinica_disponibilidade_slots` no banco existente.

---

### The Expansionist *(Anonimizado na Rodada 2 como Response E)*
Esse "gargalo" de agendamento é a maior oportunidade de produto da história da VitaCare. Se vocês resolverem isso com excelência, o Portal do Cliente deixa de ser um repositório passivo de PDF e se torna o canal central de atração e fidelização (Lock-in total).
1. **O Modelo "Agendamento Inteligente com Guia Instantânea":**
   O RH entra no portal, escolhe o colaborador, o cargo já puxa os riscos do PGR cadastrado, e o sistema calcula automaticamente quais exames são obrigatórios. O portal apresenta os horários disponíveis e, no instante do clique, gera a **Guia de Encaminhamento Oficial com QR Code**.
2. **Para onde vai o pedido? Vai para o bolso do trabalhador e para o Caixa da VitaCare:**
   - O trabalhador recebe imediatamente no WhatsApp: *"Olá Carlos, seu exame admissional na VitaCare foi agendado para amanhã às 08h30 na Rua X. Clique aqui para abrir a rota no Google Maps e veja as instruções de jejum"*.
   - A equipe VitaCare não precisa "redigitar nada": no dia, a recepcionista só biometra ou escaneia o QR Code e o médico atende.
   - O gestor da empresa cliente ganha um dashboard de absenteísmo (quantos faltaram, quantos compareceram).
3. **Ferramenta:** Usar a infraestrutura de Cal.com já disponível na VPS via API headless ou um mini-motor nativo de slots no VitaCare. Se a interface for fluida e sem fricção, a VitaCare pode cobrar mensalidade premium pelo módulo de "RH Auto-Service".

---

### The Outsider *(Anonimizado na Rodada 2 como Response D)*
Olhando de fora, sem vício de medicina ocupacional ou código, o que aconteceu é bizarro:
Um cliente pediu um serviço dentro da plataforma, a plataforma disse "sucesso", mas quem deveria prestar o serviço nem ficou sabendo.
Antes de discutir se usa biblioteca do GitHub ou cria inteligência artificial, resolva o básico de qualquer negócio: **a campainha precisa tocar**.
1. **Por que sumiu?** Seus operadores trabalham fechados em caixas estanques. Alguém em "Agendamento" tinha que ter visto uma notificação vermelha: *"Novo pedido de ASO: Empresa X para Colaborador Y"*. Se não tem som, não tem badge, não tem push, ninguém vai adivinhar.
2. **A tentação dos repositórios do GitHub:** Toda vez que um desenvolvedor não sabe exatamente o que o fluxo de negócios exige, ele quer instalar um repositório open-source do GitHub. O repositório vai vir com 50 telas desnecessárias, login separado, banco próprio e vai criar mais distância entre o cliente e a sua equipe.
3. **Onde deve ir o pedido?** Para uma tela simples chamada **"Agenda do Dia"** na clínica e para um aviso imediato no WhatsApp da equipe responsável. O dono define: "Atendo segundas e quartas das 08h às 12h, 4 pessoas por hora". O cliente clica numa caixinha e pronto. Não compliquem o que é um agendamento de horário.

---

### The Executor *(Anonimizado na Rodada 2 como Response B)*
Vamos para o plano de engenharia real de segunda-feira de manhã.
Primeiro, o diagnóstico exato do sumiço:
- O endpoint `/api/portal/solicitar-exame` faz `INSERT INTO demandas_kanban (..., setor: 'agendamento')`.
- Os operadores ativos da equipe no banco têm `setor_padrao: 'tecnico'` (Ariana, Carolina), `comercial` (Comercial, Contato) e `gestao` (Leonardo, Pedro). Apenas o operador genérico `atendimento` tem `agendamento`. Como o backend aplica isolamento estrito `WHERE d.setor = req.user.setor_padrao`, Ariana e Carolina NUNCA verão esse card!
- Além disso, faltou disparar o evento de WebSocket/SSE ou WhatsApp para o grupo operacional.

Segundo, a ferramenta:
- **Não instalem novos repositórios do GitHub.** Na VPS já temos o container `calcom` rodando na porta 3300 (`agenda.shinkosos.com.br`) E temos o PostgreSQL `vitacare_prod`.
- Para SST, Cal.com é ótimo para agendas individuais de médicos ou peritos, mas para a recepção da clínica VitaCare, 3 tabelas no PostgreSQL resolvem em 60 linhas de código sem dependência externa:
  - `agenda_config_horarios` (dias da semana, hora início, hora fim, intervalo em minutos, capacidade simultânea).
  - `agendamentos_aso` (empresa_id, colaborador_id, tipo_exame, data_hora, status, guia_pdf_url).
- **O Destino Obrigatório (Pipeline de 4 Etapas):**
  1. **Banco:** Registro com status `'agendado'` em `agendamentos_aso`.
  2. **Kanban:** Cria o card no setor `agendamento`, mas com alerta sonoro/visual ou cópia visível no dashboard geral da recepção.
  3. **Calendário Geral:** Projeta automaticamente no `eventos_calendario` (que já existe no sistema!).
  4. **WhatsApp Automático (WAHA):** Envia a confirmação para o RH e para o telefone do trabalhador com a Guia de Encaminhamento.

---

## 4. Rodada de Peer Review Anônimo (Mapeamento Revelado)

- **Response A** = The First Principles Thinker
- **Response B** = The Executor
- **Response C** = The Contrarian
- **Response D** = The Outsider
- **Response E** = The Expansionist

### Parecer dos 5 Revisores Anônimos:
1. **Revisor 1 (Geral):**
   - *Mais forte:* **Response B (Executor)** e **Response C (Contrarian)**. O Contrarian acertou em cheio no risco regulatório de exames complementares e jejum; o Executor deu a causa exata do bug do Kanban.
   - *Maior ponto cego:* **Response E (Expansionist)**. Querer cobrar mais caro por um agendamento quando o sistema hoje nem entrega o pedido para a equipe é ilusão de vendas.
   - *Faltou em todas:* Gestão de **Clínicas Credenciadas**. A VitaCare só atende na sede própria ou o cliente tem funcionários em outras cidades que precisam de clínica parceira?
2. **Revisor 2 (Operação & Clínica SST):**
   - *Mais forte:* **Response C (Contrarian)**. ASO sem protocolo prévio de exames complementares gera trabalhador barrado pelo médico e processo contra a empresa por atraso na admissão.
   - *Maior ponto cego:* **Response A (First Principles)**. Achar que o trabalhador vai olhar email ou que o médico vai gerenciar slots individualmente. Médico de SST atende fila de chegada por ordem de agendamento do turno.
   - *Faltou em todas:* Bloqueio de agendamento caso a empresa não tenha PGR/PCMSO ativo no sistema.
3. **Revisor 3 (Arquitetura de Software):**
   - *Mais forte:* **Response B (Executor)**. Explicou a falha de RBAC do setor no SQL e desaconselhou sabiamente adicionar mais um contêiner ou dependência do GitHub quando o Postgres já está no ar.
   - *Maior ponto cego:* **Response D (Outsider)**. Mandar "só fazer uma agenda simples" ignora que SST envolve exames acoplados e dados sensíveis de saúde (LGPD).
   - *Faltou em todas:* Mecanismo de **Cancelamento / Reagendamento** pelo próprio portal antes do horário marcado.
4. **Revisor 4 (Negócio & Experiência do Cliente RH):**
   - *Mais forte:* **Response E (Expansionist)**. A ideia do WhatsApp com Guia e QR Code é o que os clientes mais pedem em softwares como SOC e Madusa.
   - *Maior ponto cego:* **Response C (Contrarian)**. Foi excessivamente pessimista sobre o calendário. O RH quer previsibilidade, não ficar trocando WhatsApp com atendente para saber se tem vaga quinta-feira.
   - *Faltou em todas:* Confirmação de presença via WhatsApp 24h antes do exame (anti-no-show).
5. **Revisor 5 (Liderança Executiva & Governança):**
   - *Mais forte:* **Response B (Executor)**. Uniu causa raiz técnica com passos práticos.
   - *Maior ponto cego:* **Response E (Expansionist)**. Foco prematuro em monetização.
   - *Faltou em todas:* A definição clara de quem é o dono do horário: o médico do trabalho ou a recepção da VitaCare?

---

## 5. Veredito Final do Chairman

### Onde o Conselho Concorda Unanimemente
1. **Condenação de Repositórios Externos Genéricos do GitHub:** Não instalar Calendly clones, Easy!Appointments ou ferramentas paralelas. Elas ignoram a especificidade de Medicina Ocupacional (jejum, exames complementares, emissão de guia, credenciadas) e geram fragmentação de banco.
2. **Causa Raiz do "Sumiço" Esclarecida:** O pedido foi gravado no banco como `setor = 'agendamento'`. Como as operadoras (Ariana, Carolina) pertencem ao setor `tecnico` e a diretoria ao setor `gestao`, o isolamento estrito de setor (RBAC) do backend filtrou a demanda e escondeu o card. Além disso, não houve aviso push/WhatsApp para a equipe.
3. **O Destino Obrigatório do Pedido de ASO:**
   - **No Banco/Agenda:** Um registro real em `eventos_calendario` / `agendamentos_aso`.
   - **Na Recepção da VitaCare:** Uma linha na nova visão **"Recepção & Triagem do Dia"**, visível para todas as operadoras independente do setor.
   - **No WhatsApp do Trabalhador e RH:** Disparo imediato via WAHA da **Guia de Encaminhamento** com instruções de preparo (jejum, repouso sonoro) e localização da clínica.
   - **No Kanban:** Um card no setor de Agendamento, mas com badge global avisando novos agendamentos pendentes.

### Onde o Conselho Divergiu
- **Agendamento por Horário Cravado (ex: 09:15) vs. Agendamento por Turno / Janela (ex: Manhã das 08h às 11h):**
  - O *Expansionist* e o *Outsider* queriam hora marcada como salão de beleza.
  - O *Contrarian* e o *First Principles* demonstraram que em SST, exames complementares (sangue, audiometria, raio-X) geram tempos variáveis. Clínicas de medicina ocupacional trabalham com **Janelas de Atendimento por Vagas** (ex: Manhã: 15 vagas, Tarde: 15 vagas) ou **Slots de 30 minutos com limite de capacidade**.
  - **Decisão do Chairman:** Adotar **Slots de Bloco de 30 minutos com limite de pessoas (ex: 2 a 3 colaboradores por slot)**. Isso dá previsibilidade ao RH sem travar a clínica caso um exame atrase.

### Pontos Cegos Críticos Capturados no Peer Review
1. **Regras de Preparo por Tipo de Exame:** O agendamento DEVE alertar se o exame exige jejum ou repouso acústico no momento da seleção.
2. **Sede Própria vs. Rede Credenciada:** O sistema precisa permitir que o RH escolha: "Na Clínica VitaCare (Sede)" ou "Solicitar em Rede Credenciada (outra cidade)".
3. **Visibilidade Transversal:** O setor `agendamento` precisa ser visível para quem faz recepção física, sem ser bloqueado pela trava do setor técnico.

---

### A Recomendação Oficial do Conselho

Implementar a **Esteira Integrada de Agendamento ASO VitaCare** em 3 camadas nativas (sem novas dependências pesadas):

1. **Configuração de Disponibilidade (Pelo Administrador/Dono da VitaCare):**
   - Na aba **Admin** ou **Configurações**, tela simples de grade:
     - Dias de atendimento (ex: Segunda a Sexta).
     - Horários (ex: Manhã 08:00 às 11:30 | Tarde 13:30 às 16:30).
     - Capacidade máxima por bloco (ex: 2 atendimentos a cada 30 min = 14 atendimentos por turno).
     - Bloqueio de datas específicas (feriados, recessos).

2. **Experiência no Portal do Cliente (RH):**
   - Ao solicitar o exame, o RH escolhe o Colaborador, o Tipo de ASO, e vê os blocos com status verde (*"Disponível"*) ou cinza (*"Esgotado"*).
   - Ao confirmar, o portal gera imediatamente a **Guia de Encaminhamento (PDF)** para download.

3. **Para Onde Vai o Pedido (O Ciclo Completo de Destino):**
   - **Destino 1 (Equipe VitaCare - Painel da Recepção):** Entra em `eventos_calendario` e aparece na aba "Recepção / Agenda" para a equipe acompanhar as chegadas do dia.
   - **Destino 2 (Kanban Geral):** O card é gerado com flag `aso_agendado` e notificação instantânea para os operadores.
   - **Destino 3 (WhatsApp WAHA):** Mensagem automática imediata para o RH e para o Colaborador:
     > *"VitaCare: Agendamento de ASO confirmado para [Nome], dia [Data] às [Hora]. Local: Av. Paulista... Preparo: [Jejum / Repouso Sonoro]. Guia em anexo."*

---

### A Primeira Coisa a Fazer (Próximo Passo Concreto de 15 Minutos)

1. **Corrigir a Visibilidade Imediata no Kanban:**
   - No backend (`server.js`), permitir que administradores e operadores do setor de atendimento/recepção vejam as demandas de `agendamento` sem colidir com as regras do setor `tecnico`.
   - Adicionar uma badge de **"Novos Agendamentos do Portal"** no topo da Central Multiatendente.
2. **Criar a tabela `agenda_disponibilidade` e `agendamentos_aso`** no PostgreSQL existente da VPS para suportar a seleção de blocos pelo cliente.
