/**
 * vitinho_engine.js — Cérebro Operacional do Copiloto Vitinho (VitaCare Ocupacional)
 * Grounding soberano com PostgreSQL real + LLM Ollama local (llama3.2:3b).
 * Zero alucinação, conformidade estrita de NRs e sigilo LGPD.
 */

const { buscarContextoNRs, listarResumoTodasNRs2026 } = require('./nrs_rag_2026');

const OLLAMA_HOST = process.env.OLLAMA_URL || 'http://179.198.125.140:11434';
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'llama3.2:3b';

/**
 * Formata data estritamente para o padrão brasileiro DD-MM-YYYY
 */
function formatarDataBR(val) {
  if (!val) return '—';
  const iso = val instanceof Date ? val.toISOString().slice(0, 10) : String(val).slice(0, 10);
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    return `${m[3]}-${m[2]}-${m[1]}`; // DD-MM-YYYY
  }
  return iso;
}

/**
 * Busca dados cadastrais, documentais e operacionais de uma empresa cliente
 */
async function obterContextoEmpresa(pool, empresaId, nomeBusca = null) {
  try {
    let empRes;
    if (empresaId) {
      empRes = await pool.query(
        `SELECT id, razao_social, nome_fantasia, cnpj, grau_risco, telefone_whatsapp, 
                email_contato, responsavel_rh, pasta_dell, status, observacoes
         FROM empresas_clientes 
         WHERE id = $1`,
        [empresaId]
      );
    } else if (nomeBusca && nomeBusca.trim().length >= 3) {
      const termo = `%${nomeBusca.trim()}%`;
      empRes = await pool.query(
        `SELECT id, razao_social, nome_fantasia, cnpj, grau_risco, telefone_whatsapp, 
                email_contato, responsavel_rh, pasta_dell, status, observacoes
         FROM empresas_clientes 
         WHERE status = 'ativo' 
           AND (razao_social ILIKE $1 OR nome_fantasia ILIKE $1)
         ORDER BY (CASE WHEN nome_fantasia ILIKE $1 THEN 1 ELSE 2 END)
         LIMIT 1`,
        [termo]
      );
    }

    if (!empRes || empRes.rows.length === 0) return null;
    const emp = empRes.rows[0];

    // Busca vencimentos de documentos (PGR, PCMSO, etc.)
    const vencRes = await pool.query(
      `SELECT tipo_documento, data_vencimento, status_alerta, observacoes
       FROM vencimentos_documentos
       WHERE empresa_id = $1
       ORDER BY data_vencimento ASC`,
      [emp.id]
    );

    // Busca demandas no Kanban
    const demRes = await pool.query(
      `SELECT d.id, d.titulo, d.status_coluna, d.prioridade, d.tipo_demanda, d.depende_de_id,
              dep.titulo as titulo_bloqueador, dep.status_coluna as status_bloqueador
       FROM demandas_kanban d
       LEFT JOIN demandas_kanban dep ON dep.id = d.depende_de_id
       WHERE d.empresa_id = $1
       ORDER BY d.created_at DESC
       LIMIT 8`,
      [emp.id]
    );

    // Busca total de colaboradores
    const colabRes = await pool.query(
      `SELECT COUNT(*) as total FROM colaboradores WHERE empresa_id = $1`,
      [emp.id]
    );

    return {
      empresa: emp,
      vencimentos: vencRes.rows,
      demandas: demRes.rows,
      total_colaboradores: parseInt(colabRes.rows[0]?.total || 0, 10)
    };
  } catch (err) {
    console.error('❌ [VitinhoEngine] Erro ao obter contexto da empresa:', err.message);
    return null;
  }
}

/**
 * Busca panorama geral de vencimentos e gargalos na base VitaCare
 */
async function obterPanoramaGeral(pool) {
  try {
    const [totaisRes, vencProxRes, vencidosRes, kanbanRes, bloqueiosRes] = await Promise.all([
      pool.query(`SELECT COUNT(*) as total FROM empresas_clientes WHERE status = 'ativo'`),
      pool.query(`
        SELECT v.tipo_documento, v.data_vencimento, v.status_alerta,
               COALESCE(e.nome_fantasia, e.razao_social) as empresa_nome
        FROM vencimentos_documentos v
        JOIN empresas_clientes e ON e.id = v.empresa_id
        WHERE v.data_vencimento >= CURRENT_DATE
          AND v.data_vencimento <= CURRENT_DATE + INTERVAL '30 days'
          AND COALESCE(v.status_alerta, 'normal') <> 'renovado'
        ORDER BY v.data_vencimento ASC
        LIMIT 15
      `),
      pool.query(`
        SELECT v.tipo_documento, v.data_vencimento, v.status_alerta,
               COALESCE(e.nome_fantasia, e.razao_social) as empresa_nome
        FROM vencimentos_documentos v
        JOIN empresas_clientes e ON e.id = v.empresa_id
        WHERE v.data_vencimento < CURRENT_DATE
          AND COALESCE(v.status_alerta, 'normal') <> 'renovado'
        ORDER BY v.data_vencimento DESC
        LIMIT 15
      `),
      pool.query(`
        SELECT status_coluna, COUNT(*) as qtd
        FROM demandas_kanban
        GROUP BY status_coluna
      `),
      pool.query(`
        SELECT d.titulo, COALESCE(e.nome_fantasia, e.razao_social) as empresa_nome, dep.titulo as bloqueador
        FROM demandas_kanban d
        JOIN demandas_kanban dep ON dep.id = d.depende_de_id
        LEFT JOIN empresas_clientes e ON e.id = d.empresa_id
        WHERE dep.status_coluna <> 'concluido'
        LIMIT 5
      `)
    ]);

    return {
      total_empresas_ativas: parseInt(totaisRes.rows[0]?.total || 0, 10),
      vencimentos_proximos: vencProxRes.rows,
      vencimentos_vencidos: vencidosRes.rows,
      kanban_totais: kanbanRes.rows,
      demandas_bloqueadas: bloqueiosRes.rows
    };
  } catch (err) {
    console.error('❌ [VitinhoEngine] Erro ao obter panorama geral:', err.message);
    return {
      total_empresas_ativas: 0,
      vencimentos_proximos: [],
      vencimentos_vencidos: [],
      kanban_totais: [],
      demandas_bloqueadas: []
    };
  }
}

/**
 * Monta o prompt do sistema para Vitinho com grounding estrito
 */
function montarPromptSistema(ctxEmpresa, panorama, nrsRelevantes = []) {
  let prompt = `Você é a Vick, a Copiloto de Inteligência Artificial Oficial da VitaCare Ocupacional.
Sua missão é dar suporte executivo, clínico e operacional para a equipe da clínica (atendentes, recepção, TSTs e diretores).

DIRETRIZES FUNDAMENTAIS:
1. Seja objetivo, cordial, profissional e rigoroso com SST e Medicina do Trabalho (NR-07, NR-01, NR-04, NR-09, NR-18 e leiautes eSocial S-2220 / S-2240).
2. Baseie suas respostas EXCLUSIVAMENTE nos dados reais do sistema fornecidos abaixo. NUNCA invente números, datas ou nomes de clientes.
3. Se a informação não constar nos dados, declare claramente o que consta e sugira onde a equipe pode verificar.
4. Formate sua resposta de forma limpa usando Markdown: negrito para destaques importantes, listas com marcadores (•) e tabelas simples quando listar múltiplos itens.
5. DIRETRIZ OBRIGATÓRIA DE DATAS: Exiba todas as datas estritamente no formato brasileiro DD-MM-YYYY (dia-mês-ano, por exemplo: 16-11-2026). É terminantemente proibido exibir datas no formato YYYY-MM-DD.

PANORAMA ATUAL DO SISTEMA VITACARE:
- Total de Empresas Clientes Ativas: ${panorama.total_empresas_ativas}
- Distribuição do Kanban: ${panorama.kanban_totais.map(k => `${k.status_coluna}: ${k.qtd}`).join(', ') || 'Sem demandas'}
`;

  if (panorama.demandas_bloqueadas && panorama.demandas_bloqueadas.length > 0) {
    prompt += `\nDEMANDAS BLOQUEADAS AGUARDANDO PGR (Trava PGR->PCMSO):\n`;
    panorama.demandas_bloqueadas.forEach(b => {
      prompt += `• "${b.titulo}" (${b.empresa_nome || 'Geral'}) aguarda conclusão de: "${b.bloqueador}"\n`;
    });
  }

  if (panorama.vencimentos_proximos && panorama.vencimentos_proximos.length > 0) {
    prompt += `\nPRÓXIMOS VENCIMENTOS DE LAUDOS (PGR/PCMSO):\n`;
    panorama.vencimentos_proximos.forEach(v => {
      const dt = formatarDataBR(v.data_vencimento);
      prompt += `• ${v.empresa_nome}: ${v.tipo_documento} vence em ${dt} (${v.status_alerta || 'alerta'})\n`;
    });
  }

  if (ctxEmpresa) {
    const e = ctxEmpresa.empresa;
    prompt += `\n--------------------------------------------
CONTEXTO ESPECÍFICO DO CLIENTE SELECIONADO:
• Razão Social: ${e.razao_social}
• Nome Fantasia: ${e.nome_fantasia || 'Não informado'}
• CNPJ: ${e.cnpj}
• Grau de Risco: ${e.grau_risco || 1}
• Responsável RH: ${e.responsavel_rh || 'Não cadastrado'}
• WhatsApp / Tel: ${e.telefone_whatsapp || 'Não cadastrado'}
• E-mail: ${e.email_contato || 'Não cadastrado'}
• Pasta Dell Vinculada: ${e.pasta_dell || 'Sem pasta vinculada'}
• Total de Colaboradores: ${ctxEmpresa.total_colaboradores}

DOCUMENTOS E VENCIMENTOS DESTE CLIENTE:
${ctxEmpresa.vencimentos.length === 0 ? 'Nenhum documento registrado em vencimentos_documentos.' : ctxEmpresa.vencimentos.map(v => {
  const dt = formatarDataBR(v.data_vencimento);
  return `• ${v.tipo_documento}: Vencimento ${dt} (Status: ${v.status_alerta || 'normal'}${v.observacoes ? ' - ' + v.observacoes : ''})`;
}).join('\n')}

DEMANDAS ATIVAS NO KANBAN DESTE CLIENTE:
${ctxEmpresa.demandas.length === 0 ? 'Nenhuma demanda em aberto no Kanban.' : ctxEmpresa.demandas.map(d => {
  let extra = '';
  if (d.depende_de_id && d.status_bloqueador && d.status_bloqueador !== 'concluido') {
    extra = ` [BLOQUEADO: Aguarda "${d.titulo_bloqueador}"]`;
  }
  return `• [${d.status_coluna.toUpperCase()}] ${d.titulo} (Prioridade: ${d.prioridade})${extra}`;
}).join('\n')}
--------------------------------------------\n`;
  }

  if (Array.isArray(nrsRelevantes) && nrsRelevantes.length > 0) {
    prompt += `\n--------------------------------------------
BASE RAG OFICIAL — NORMAS REGULAMENTADORAS ATIVAS EM 2026 (USE COMO FONTE PRIORITÁRIA):
${nrsRelevantes.map(n => `• [${n.codigo} — ${n.titulo}]: ${n.conteudo}`).join('\n\n')}
--------------------------------------------\n`;
  }

  return prompt;
}

/**
 * Síntese determinística de alta precisão (Fallback caso Ollama esteja indisponível)
 */
function gerarSinteseDeterministica(mensagem, ctxEmpresa, panorama, nrsRelevantes = []) {
  const msgLower = (mensagem || '').toLowerCase();

  // Pergunta sobre lista completa das NRs ativas em 2026
  if (/(todas as nrs|quais nrs|nrs ativas|lista de nrs)/.test(msgLower)) {
    return `📚 **Normas Regulamentadoras (NRs) Ativas em 2026 (36 NRs vigentes)**\n\n*(Nota: NR-02 e NR-27 foram revogadas.)*\n\n${listarResumoTodasNRs2026()}\n\nPergunte sobre qualquer NR específica (ex: *NR-01 Riscos Psicossociais*, *item 7.5.11 da NR-07*, *NR-15*, *NR-35* ou *eSocial S-2220/S-2240*) para ver as regras detalhadas.`;
  }

  // Pergunta sobre NR específica / eSocial SST (RAG 2026)
  if (!ctxEmpresa && Array.isArray(nrsRelevantes) && nrsRelevantes.length > 0 && /(\bnr[\s-]*\d|demissional|7\.5\.11|esocial|insalubridade|periculosidade|ergonomia|psicossocia|cipa|sesmt|epi|altura|espaco confinado|ltcat)/.test(msgLower)) {
    let txt = `📚 **Consulta Técnica SST — Base RAG Oficial NRs 2026:**\n\n`;
    nrsRelevantes.forEach(n => {
      txt += `### ${n.codigo} — ${n.titulo}\n${n.conteudo}\n\n`;
    });
    return txt.trim();
  }

  // Caso tenha empresa selecionada
  if (ctxEmpresa) {
    const e = ctxEmpresa.empresa;
    const nome = e.nome_fantasia || e.razao_social;

    if (msgLower.includes('venc') || msgLower.includes('pgr') || msgLower.includes('pcmso') || msgLower.includes('document')) {
      if (!ctxEmpresa.vencimentos || ctxEmpresa.vencimentos.length === 0) {
        return `📄 **Situação Documental de ${nome}**\n\nNão há laudos ou documentos com data de vencimento cadastrados para este cliente no momento. Caso necessário, acesse a aba **Arquivos (Dell)** para verificar o acervo histórico da pasta \`${e.pasta_dell || 'raiz'}\`.`;
      }
      let txt = `📄 **Documentos e Vencimentos de ${nome}** (CNPJ: ${e.cnpj}):\n\n`;
      ctxEmpresa.vencimentos.forEach(v => {
        const dt = formatarDataBR(v.data_vencimento);
        txt += `• **${v.tipo_documento}**: Vencimento em **${dt}** (Status: *${v.status_alerta || 'normal'}*)\n`;
      });
      return txt;
    }

    if (msgLower.includes('demanda') || msgLower.includes('kanban') || msgLower.includes('tarefa') || msgLower.includes('status')) {
      if (!ctxEmpresa.demandas || ctxEmpresa.demandas.length === 0) {
        return `📋 **Quadro Kanban de ${nome}**\n\nNão existem demandas abertas no momento para este cliente no Kanban. Todas as rotinas estão em dia!`;
      }
      let txt = `📋 **Demandas no Kanban para ${nome}**:\n\n`;
      ctxEmpresa.demandas.forEach(d => {
        const bloqueio = (d.depende_de_id && d.status_bloqueador !== 'concluido') 
          ? ` 🔒 *Aguardando conclusão de: ${d.titulo_bloqueador}*` 
          : '';
        txt += `• **[${d.status_coluna.toUpperCase()}]** ${d.titulo} (Prioridade: ${d.prioridade})${bloqueio}\n`;
      });
      return txt;
    }

    // Raio-X Geral da Empresa
    let txt = `🏢 **Raio-X do Cliente: ${nome}**\n\n`;
    txt += `• **Razão Social:** ${e.razao_social}\n`;
    txt += `• **CNPJ:** ${e.cnpj}\n`;
    txt += `• **Grau de Risco:** ${e.grau_risco || 1}\n`;
    txt += `• **Responsável RH:** ${e.responsavel_rh || 'Não informado'}\n`;
    txt += `• **Contato:** ${e.telefone_whatsapp || 'Não informado'} | ${e.email_contato || 'Não informado'}\n`;
    txt += `• **Pasta Servidor Dell:** \`${e.pasta_dell || 'Não mapeada'}\`\n`;
    txt += `• **Colaboradores Cadastrados:** ${ctxEmpresa.total_colaboradores}\n\n`;
    
    if (ctxEmpresa.vencimentos.length > 0) {
      txt += `**Vencimentos:**\n`;
      ctxEmpresa.vencimentos.forEach(v => {
        const dt = formatarDataBR(v.data_vencimento);
        txt += `• ${v.tipo_documento}: ${dt}\n`;
      });
    }
    return txt;
  }

  // Dúvidas de Legislação / NR-07
  if (msgLower.includes('nr-07') || msgLower.includes('demissional') || msgLower.includes('dispensa') || msgLower.includes('aproveitamento')) {
    return `🩺 **Regra de Aproveitamento de Exame (NR-07 — Demissional):**\n\n` +
      `De acordo com o item 7.5.11 da **NR-07**, o exame demissional pode ser **dispensado** caso o último exame médico ocupacional (periódico, admissional ou de retorno) tenha sido realizado há menos de:\n\n` +
      `• **135 dias:** Para empresas de **Grau de Risco 1 e 2**.\n` +
      `• **90 dias:** Para empresas de **Grau de Risco 3 e 4**.\n\n` +
      `*Nota Técnica:* As empresas podem ampliar esse prazo em até mais 90 ou 135 dias em decorrência de negociação coletiva com médico do trabalho assistente.`;
  }

  // Demandas / Gargalos / Trava PGR -> PCMSO
  if (msgLower.includes('trava') || msgLower.includes('bloque') || msgLower.includes('gargalo') || msgLower.includes('kanban') || msgLower.includes('tarefa') || msgLower.includes('fluxo')) {
    let txt = `📊 **Panorama do Fluxo Operacional (Kanban):**\n\n`;
    if (panorama.kanban_totais && panorama.kanban_totais.length > 0) {
      panorama.kanban_totais.forEach(k => {
        txt += `• **${k.status_coluna.toUpperCase()}**: ${k.qtd} demandas\n`;
      });
    }
    if (panorama.demandas_bloqueadas && panorama.demandas_bloqueadas.length > 0) {
      txt += `\n🔒 **Demandas Bloqueadas Aguardando PGR (Trava PGR ➔ PCMSO):**\n`;
      panorama.demandas_bloqueadas.forEach(b => {
        txt += `• **"${b.titulo}"** (${b.empresa_nome || 'Geral'})\n  └── 🔒 *Aguardando conclusão de:* "${b.bloqueador}"\n`;
      });
    } else {
      txt += `\n✅ **Zero Bloqueios Ativos:** Nenhuma demanda de PCMSO está travada aguardando PGR no momento.`;
    }
    return txt;
  }

  // Vencimentos Gerais (separa estritamente "vencidos" de "próximos 30 dias")
  if (msgLower.includes('venc') || msgLower.includes('pgr') || msgLower.includes('pcmso') || msgLower.includes('alerta') || msgLower.includes('atrasad')) {
    const pediuVencidos = /\b(vencid[oa]s?|atrasad[oa]s?|expirad[oa]s?)\b/.test(msgLower) && !/pr[oó]ximos/.test(msgLower);

    if (pediuVencidos) {
      const listaVencidos = panorama.vencimentos_vencidos || [];
      if (listaVencidos.length === 0) {
        return `✅ **Laudos Vencidos**\n\nNão há laudos vencidos (anteriores a hoje) cadastrados na base.`;
      }
      let txt = `🔴 **Laudos Já Vencidos (anteriores a hoje):**\n\n`;
      listaVencidos.forEach(v => {
        const dt = formatarDataBR(v.data_vencimento);
        txt += `• **${v.empresa_nome}**: ${v.tipo_documento} **VENCIDO em ${dt}**\n`;
      });
      txt += `\n*Dica:* Selecione um cliente no topo para auditar a ficha completa.`;
      return txt;
    }

    const listaProx = panorama.vencimentos_proximos || [];
    const qtdVencidos = (panorama.vencimentos_vencidos || []).length;
    if (listaProx.length === 0) {
      let msg = `✅ **Próximos Vencimentos (próximos 30 dias)**\n\nNão há laudos (PGR/PCMSO) vencendo de hoje até os próximos 30 dias.`;
      if (qtdVencidos > 0) {
        msg += `\n\n⚠️ *Atenção:* Existem **${qtdVencidos} laudo(s) já vencido(s)** em datas anteriores. Pergunte *"quais laudos estão vencidos?"* para listar.`;
      }
      return msg;
    }

    let txt = `📅 **Próximos Vencimentos de Laudos (de hoje até +30 dias):**\n\n`;
    listaProx.forEach(v => {
      const dt = formatarDataBR(v.data_vencimento);
      txt += `• **${v.empresa_nome}**: ${v.tipo_documento} vence em **${dt}**\n`;
    });
    if (qtdVencidos > 0) {
      txt += `\n⚠️ *Nota:* Além destes, há **${qtdVencidos} laudo(s) já vencido(s)** — pergunte *"quais laudos estão vencidos?"* para ver os atrasados.`;
    }
    return txt;
  }

  // Resposta padrão geral
  return `Olá! Sou a **Vick**, copiloto operacional da VitaCare Ocupacional.\n\n` +
    `No momento temos **${panorama.total_empresas_ativas} empresas ativas** na nossa base. Posso ajudar você com:\n\n` +
    `• **Auditoria de Clientes:** Selecione uma empresa ou cite o nome dela para ver CNPJ, exames, colaboradores e pastas no Dell.\n` +
    `• **Prazos de PGR e PCMSO:** Consulte quais empresas estão entrando na zona de alerta (60/30/15 dias).\n` +
    `• **Fluxo do Kanban:** Acompanhe gargalos, agendamentos e travas de segurança.\n` +
    `• **Regras de NRs e SST:** Dúvidas sobre NR-07, NR-01, eSocial (S-2220) e critérios de dispensa de exames.`;
}

const STOPWORDS_PT = new Set([
  'qual', 'quais', 'como', 'onde', 'quando', 'quem', 'quanto', 'quanta', 'quantos', 'quantas',
  'empresa', 'empresas', 'cliente', 'clientes', 'sobre', 'para', 'com', 'sem', 'pela', 'pelo',
  'pelas', 'pelos', 'esse', 'essa', 'esses', 'essas', 'este', 'esta', 'estes', 'estas',
  'aquele', 'aquela', 'aqueles', 'aquelas', 'disso', 'dessa', 'deste', 'desta', 'raio-x',
  'situacao', 'documento', 'documentos', 'laudo', 'laudos', 'exame', 'exames', 'pcmso',
  'pgr', 'ltcat', 'aso', 'asos', 'kanban', 'demanda', 'demandas', 'tarefa', 'tarefas',
  'status', 'vitinho', 'favor', 'voce', 'saber', 'gostaria', 'pode', 'dizer', 'passar',
  'listar', 'mostrar', 'informar', 'verificar', 'dados', 'tudo', 'hoje', 'amanha', 'mes'
]);

/**
 * Função principal chamada pelo endpoint da rota /api/vitinho/chat
 */
async function responderVitinho(pool, { mensagem, empresa_id, historico = [] }) {
  if (!mensagem || typeof mensagem !== 'string' || !mensagem.trim()) {
    return {
      resposta: 'Por favor, digite uma pergunta para que eu possa ajudar você.',
      contexto_empresa: null
    };
  }

  // 1. Obter contexto da empresa (se selecionada ou se citada no texto)
  let ctxEmpresa = null;
  if (empresa_id) {
    ctxEmpresa = await obterContextoEmpresa(pool, empresa_id);
  } else {
    // Extrai palavras significativas que não são stopwords
    const palavras = mensagem
      .replace(/[^\w\s-]/gi, ' ')
      .split(/\s+/)
      .map(p => p.trim().toLowerCase())
      .filter(p => p.length >= 4 && !STOPWORDS_PT.has(p));

    for (const p of palavras) {
      const candidato = await obterContextoEmpresa(pool, null, p);
      if (candidato) {
        ctxEmpresa = candidato;
        break;
      }
    }
  }

  // 2. Obter panorama geral
  const panorama = await obterPanoramaGeral(pool);

  // 3. Recuperar NRs ativas em 2026 relevantes via RAG e montar prompt do sistema
  const nrsRelevantes = buscarContextoNRs(mensagem, 3);
  const systemPrompt = montarPromptSistema(ctxEmpresa, panorama, nrsRelevantes);

  // 4. Montar mensagens para o LLM
  const messages = [
    { role: 'system', content: systemPrompt }
  ];

  // Adiciona últimas mensagens do histórico (máximo 4 para manter foco)
  if (Array.isArray(historico)) {
    historico.slice(-4).forEach(h => {
      if (h.role && h.content) {
        messages.push({
          role: h.role === 'assistant' ? 'assistant' : 'user',
          content: String(h.content).slice(0, 1000)
        });
      }
    });
  }

  // Adiciona a pergunta atual
  messages.push({ role: 'user', content: mensagem.trim() });

  // 5. Tenta inferência via Ollama local
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000); // 10s de timeout

    const resp = await fetch(`${OLLAMA_HOST}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        messages: messages,
        stream: false,
        options: {
          temperature: 0.2, // Baixa temperatura para precisão factual de SST
          num_predict: 350
        }
      }),
      signal: controller.signal
    });

    clearTimeout(timeoutId);

    if (resp.ok) {
      const data = await resp.json();
      const respostaTexto = data.message?.content?.trim();
      if (respostaTexto) {
        return {
          resposta: respostaTexto,
          contexto_empresa: ctxEmpresa ? {
            id: ctxEmpresa.empresa.id,
            nome: ctxEmpresa.empresa.nome_fantasia || ctxEmpresa.empresa.razao_social,
            cnpj: ctxEmpresa.empresa.cnpj
          } : null,
          pdf_sugerido: detectarSugestaoPdf(mensagem, ctxEmpresa),
          motor: 'ollama_soberano'
        };
      }
    }
  } catch (err) {
    console.warn('⚠️ [VitinhoEngine] Ollama ocupado ou indisponível. Acionando síntese determinística:', err.message);
  }

  // 6. Fallback Determinístico Inteligente (Grounding 100% garantido)
  const respostaFallback = gerarSinteseDeterministica(mensagem, ctxEmpresa, panorama, nrsRelevantes);
  return {
    resposta: respostaFallback,
    contexto_empresa: ctxEmpresa ? {
      id: ctxEmpresa.empresa.id,
      nome: ctxEmpresa.empresa.nome_fantasia || ctxEmpresa.empresa.razao_social,
      cnpj: ctxEmpresa.empresa.cnpj
    } : null,
    pdf_sugerido: detectarSugestaoPdf(mensagem, ctxEmpresa),
    motor: 'sintese_dados_reais'
  };
}

function detectarSugestaoPdf(mensagem, ctxEmpresa) {
  const m = (mensagem || '').toLowerCase();
  const pediuPdf = /\b(pdf|relat[oó]rio|proposta|laudo|documento|exportar|gerar)\b/.test(m);
  if (!pediuPdf && !ctxEmpresa) return null;

  let tipo = 'situacao_documental';
  let label = 'Relatório de Situação Documental (PDF)';
  if (/proposta|renova[cç][aã]o|or[cç]amento|comercial/.test(m)) {
    tipo = 'proposta_comercial';
    label = 'Proposta Comercial / Renovação SST (PDF)';
  } else if (/raio.?x|executivo|panorama|demanda|kanban/.test(m)) {
    tipo = 'raio_x_cliente';
    label = 'Raio-X Executivo do Cliente (PDF)';
  }

  return {
    tipo,
    label,
    empresa_id: ctxEmpresa ? ctxEmpresa.empresa.id : null,
    empresa_nome: ctxEmpresa ? (ctxEmpresa.empresa.nome_fantasia || ctxEmpresa.empresa.razao_social) : null
  };
}

module.exports = {
  obterContextoEmpresa,
  obterPanoramaGeral,
  montarPromptSistema,
  responderVitinho
};
