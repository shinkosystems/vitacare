# 🎓 Roteiro Executivo de Treinamento — Equipe VitaCare Ocupacional (2h)

> **Data Prevista:** 01/12/2026 (Terça-feira — Go-Live Oficial)  
> **Ambiente de Produção:** `https://shinkosos.com.br/vitacare/` (Portal Interno) · `https://shinkosos.com.br/vitacare/portal` (Portal do Cliente RH)  
> **Condução:** Pedro Borba (Shinkō Systems) & Leonardo Matos (Diretoria VitaCare)  
> **Objetivo:** Habilitar 100% da equipe (Comercial, Agendamento/Recepção, Técnico SST e Diretoria) a operar a plataforma soberana desde o Dia 1 sem dependência do Trello ou WhatsApp disperso.

---

## 👥 1. Checklist de Acessos & Operadores (Validar Antes de Iniciar)

| Operador | E-mail de Login | Perfil | Setor Padrão | Status Atual |
|---|---|---|---|---|
| **Leonardo Matos** | `leonardo@vitacareocupacional.com.br` | `admin` | `gestao` | ✅ Ativo |
| **Noelia Gigli** | `noelia@vitacareocupacional.com.br` | `admin` | `gestao` | ⚠️ Inativo (`ativo=f` — confirmar ativação se participar) |
| **Ariana Castro** | `ariana.castro@vitacareocupacional.com.br` | `operador` | `tecnico` | ✅ Ativo |
| **Carolina Lima** | `carolina.lima@vitacareocupacional.com.br` | `operador` | `tecnico` | ✅ Ativo |
| **Comercial VitaCare** | `comercial@vitacareocupacional.com.br` | `operador` | `comercial` | ✅ Ativo *(substituir por e-mail nominal se definido)* |
| **Atendimento VitaCare** | `atendimento@vitacareocupacional.com.br` | `operador` | `agendamento` | ✅ Ativo *(substituir por e-mail nominal se definido)* |
| **Financeiro VitaCare** | `financeiro@vitacareocupacional.com.br` | `operador` | `gestao` | ✅ Ativo |
| **Contato Geral** | `contato@vitacareocupacional.com.br` | `operador` | `comercial` | ✅ Ativo |

> **Dica de Operação:** No menu **Admin & Métricas → Operadores**, o Leonardo pode cadastrar novos e-mails nominais ou resetar senhas em 10 segundos durante o treinamento.

---

## ⏱️ 2. Cronograma Prático (120 Minutos Mão na Massa)

### 🔹 Bloco 1 (00:00 – 00:15) — Visão Geral & Login Soberano (Todos)
1. Explicar a virada de chave: **WhatsApp + E-mail + Kanban + Calendário + Grade ASO + Empresas** em uma única nuvem soberana LGPD.
2. Cada colaborador acessa `https://shinkosos.com.br/vitacare/`, faz login e atualiza **Meu Perfil** (foto/nome/senha pessoal).
3. Apresentar a **Sidebar Lateral** responsiva (desktop e celular).

### 🔹 Bloco 2 (00:15 – 00:40) — Central WhatsApp Multiatendente & Transferência Seletiva (Comercial, Agendamento, Técnico)
1. Mostrar as **3 filas isoladas** (`Comercial`, `Agendamento RH`, `Técnico SST`) e o filtro por busca/empresa.
2. Responder mensagem real, enviar anexo/áudio e vincular a conversa a uma empresa cliente (ou cadastrar nova empresa por CNPJ via BrasilAPI em 1 clique).
3. **Demonstração de Ouro:** **Transferência Seletiva de Histórico** — transferir uma conversa do Comercial para o Técnico selecionando apenas os trechos relevantes + nota interna (ocultando valores/negociações confidenciais).
4. **Converter conversa em Demanda no Kanban** com 1 clique.

### 🔹 Bloco 3 (00:40 – 01:05) — Kanban Operacional & Trava PGR → PCMSO (Técnico SST & Comercial)
1. Percorrer as colunas do Kanban e o **Drag & Drop** entre estágios.
2. Abrir um card para mostrar edição de prazo, responsável, comentários cronológicos e histórico.
3. **Demonstração de Ouro (Trava PGR → PCMSO):**
   - Vincular um card de **PCMSO** ao pré-requisito **PGR** no campo **🔒 Pré-requisito / Trava**.
   - Mostrar o selo `🔒 Aguardando: PGR` no card e tentar arrastá-lo para **Concluído** → o sistema bloqueia automaticamente com aviso técnico até o PGR ser concluído.
   - Concluir o PGR → selo muda para `✅ Pré-requisito concluído` e o PCMSO fica liberado!

### 🔹 Bloco 4 (01:05 – 01:30) — Calendário Integrado por Usuário, SLA & Trava de Agenda (Todos)
1. Abrir **Calendário & SLA** na sidebar.
2. Alternar entre **Matriz da Equipe** (visão consolidada) e **Meu Calendário** (visão individual + compromissos compartilhados).
3. Demonstrar filtros combinados: **Profissional**, **Empresa**, **Tipo** (Reunião, Vistoria, Treinamento, Demanda Kanban, Exame ASO, Vencimento PGR/PCMSO) e **SLA** (Atrasado, Vence Hoje, No Prazo).
4. **Demonstração de Ouro:** Criar um evento com **🔒 Travar Agenda neste horário** + **👥 Compartilhar com outros profissionais**, e tentar agendar outro compromisso no mesmo horário → sistema bloqueia conflito automaticamente (`HTTP 409`).

### 🔹 Bloco 5 (01:30 – 01:50) — Grade & Recepção ASO, Empresas & Webmail (Agendamento, Técnico & Comercial)
1. **Requerimentos & Grade ASO:** Visualizar solicitações vindas do Portal RH, confirmar horário (turno manhã/tarde) e emitir a **Guia de Encaminhamento ASO** para impressão/PDF.
2. **Empresas & Clientes (200 empresas ativas):** Mostrar vigências de PGR/PCMSO, colaboradores, cadastro rápido via CNPJ e calendário individual da empresa.
3. **Webmail Corporativo & Monitor de SLA:** Ler e responder e-mails corporativos sem sair da plataforma e converter qualquer e-mail em card do Kanban.
4. **Inspeções de Campo SST (Ariana/Carol):** Checklist PGR/LTCAT + AEP com link isolado para perito em campo.

### 🔹 Bloco 6 (01:50 – 02:00) — Diretoria, Radar Diário & Q&A (Leonardo + Equipe)
1. **Admin & Métricas:** KPIs em tempo real, gestão de operadores, monitoramento das 3 sessões WAHA e Radar Diário de vencimentos PGR/PCMSO às 08h00 BRT.
2. Definir combinados da **Operação Assistida (01/12 a 18/12)**: canal de suporte rápido com a Shinkō Systems para ajustes finos da primeira semana.
