/**
 * vitinho.js — Interface Conversacional estilo Gemini do Copiloto Vitinho
 * VitaCare Ocupacional • Shinkō Systems
 */

const VITINHO_API_BASE = window.location.pathname.startsWith('/vitacare') ? '/vitacare' : '';
let historicoVitinho = [];
let vitinhoProcessando = false;
let empresasVitinhoCache = [];

/**
 * Inicializa a tela do Copiloto Vitinho
 */
async function inicializarVitinho() {
  await carregarEmpresasParaVitinho();
  const select = document.getElementById('vitinho-empresa-select');
  if (select && empresasVitinhoCache.length > 0) {
    // Popula select se ainda não tiver opções
    if (select.children.length <= 1) {
      empresasVitinhoCache.forEach(emp => {
        const opt = document.createElement('option');
        opt.value = emp.id;
        const nome = emp.nome_fantasia ? `${emp.nome_fantasia} (${emp.razao_social})` : emp.razao_social;
        opt.textContent = nome.length > 50 ? nome.slice(0, 48) + '...' : nome;
        select.appendChild(opt);
      });
    }
  }

  // Foco no input
  const input = document.getElementById('vitinho-prompt-input');
  if (input) input.focus();

  if (window.feather) feather.replace();
}

/**
 * Carrega a lista de empresas ativas para o dropdown contextual
 */
async function carregarEmpresasParaVitinho() {
  if (empresasVitinhoCache.length > 0) return empresasVitinhoCache;
  try {
    const token = localStorage.getItem('vitacare_token');
    const res = await fetch(`${VITINHO_API_BASE}/api/empresas?limite=1000`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (res.ok) {
      empresasVitinhoCache = await res.json();
    }
  } catch (err) {
    console.error('❌ Erro ao carregar empresas para o Vitinho:', err);
  }
  return empresasVitinhoCache;
}

/**
 * Dispara prompt rápido a partir dos cards de sugestão
 */
function dispararPromptRapidoVitinho(texto) {
  const input = document.getElementById('vitinho-prompt-input');
  if (!input) return;

  const select = document.getElementById('vitinho-empresa-select');
  const empresaId = select ? select.value : '';

  // Se o card for de raio-x e tiver empresa selecionada, customiza
  if (texto.includes('[Empresa]') && empresaId) {
    const opt = select.options[select.selectedIndex];
    const nomeEmp = opt ? opt.textContent : 'cliente';
    texto = `Qual é o raio-x cadastral, colaboradores e prazos de documentos da empresa ${nomeEmp}?`;
  } else if (texto.includes('[Empresa]')) {
    texto = 'Qual é a situação geral dos documentos e colaboradores das empresas da base?';
  }

  input.value = texto;
  enviarMensagemVitinho();
}

/**
 * Envia mensagem para o Vitinho
 */
async function enviarMensagemVitinho() {
  if (vitinhoProcessando) return;

  const input = document.getElementById('vitinho-prompt-input');
  if (!input) return;

  const mensagem = input.value.trim();
  if (!mensagem) return;

  const select = document.getElementById('vitinho-empresa-select');
  const empresaId = select ? select.value : null;

  // Limpa o input e ajusta altura
  input.value = '';
  ajustarAlturaTextarea(input);

  // Esconde o hero de boas-vindas na primeira mensagem
  const hero = document.getElementById('vitinho-hero-welcome');
  if (hero) hero.classList.add('hidden');

  // Adiciona balão do usuário no chat
  adicionarBalaoChat('user', mensagem);

  // Adiciona indicador de pensamento
  const typingId = adicionarIndicadorDigitando();
  vitinhoProcessando = true;

  try {
    const token = localStorage.getItem('vitacare_token');
    const res = await fetch(`${VITINHO_API_BASE}/api/vitinho/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({
        mensagem: mensagem,
        empresa_id: empresaId || null,
        historico: historicoVitinho.slice(-6)
      })
    });

    removerIndicadorDigitando(typingId);

    if (!res.ok) {
      throw new Error(`Erro ${res.status}: Não foi possível obter resposta`);
    }

    const data = await res.json();
    const respostaTexto = data.resposta || 'Não foi possível sintetizar a resposta.';

    // Adiciona ao histórico local
    historicoVitinho.push({ role: 'user', content: mensagem });
    historicoVitinho.push({ role: 'assistant', content: respostaTexto });

    // Renderiza balão do Vitinho
    adicionarBalaoChat('assistant', respostaTexto, data.contexto_empresa, data.pdf_sugerido || null);

  } catch (err) {
    removerIndicadorDigitando(typingId);
    adicionarBalaoChat('assistant', `⚠️ **Desculpe, ocorreu um erro ao consultar:** ${err.message}. Por favor, tente novamente.`);
  } finally {
    vitinhoProcessando = false;
    rolarParaFimVitinho();
    if (window.feather) feather.replace();
  }
}

/**
 * Adiciona um balão de conversa na tela
 */
function adicionarBalaoChat(autor, texto, contextoEmpresa = null, pdfSugerido = null) {
  const container = document.getElementById('vitinho-messages-container');
  if (!container) return;

  const div = document.createElement('div');
  div.className = 'w-full max-w-4xl mx-auto flex gap-3 sm:gap-4 my-3 sm:my-4 animate-fade-in';

  if (autor === 'user') {
    div.classList.add('justify-end');
    div.innerHTML = `
      <div class="max-w-[85%] sm:max-w-[75%] bg-[#0071e3] text-white px-4 py-3 rounded-2xl rounded-tr-xs shadow-xs text-xs sm:text-sm leading-relaxed whitespace-pre-wrap font-medium">
        ${escapeHTML(texto)}
      </div>
    `;
  } else {
    // Vitinho
    div.classList.add('justify-start');
    const textoFormatado = formatarMarkdownVitinho(texto);

    let seloContexto = '';
    if (contextoEmpresa) {
      seloContexto = `
        <button type="button" onclick="abrirClienteDoVitinho('${escapeHTML(contextoEmpresa.id)}')"
          class="mb-2 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-50 hover:bg-amber-50 border border-blue-200/60 hover:border-amber-300 text-[11px] font-medium text-[#0071e3] hover:text-amber-700 transition cursor-pointer"
          title="Clique para abrir a ficha completa do cliente">
          <i data-feather="briefcase" class="w-3 h-3"></i>
          <span>Contexto: <strong>${escapeHTML(contextoEmpresa.nome)}</strong> ↗</span>
        </button>
      `;
    }

    let cardPdfHtml = '';
    if (false && pdfSugerido) {
      const empIdArg = pdfSugerido.empresa_id ? `'${escapeHTML(pdfSugerido.empresa_id)}'` : 'null';
      cardPdfHtml = `
        <div class="mt-3 p-3 rounded-xl bg-amber-50/80 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div class="flex items-center gap-2 min-w-0">
            <div class="w-8 h-8 rounded-lg bg-amber-600 text-white flex items-center justify-center shrink-0">
              <i data-feather="file-text" class="w-4 h-4"></i>
            </div>
            <div class="min-w-0">
              <div class="text-xs font-bold text-amber-900 truncate">${escapeHTML(pdfSugerido.label || 'Documento PDF pronto')}</div>
              <div class="text-[11px] text-amber-800/80 truncate">Clique para visualizar, editar os dados e salvar como novo arquivo no Servidor Dell</div>
            </div>
          </div>
          <button onclick="abrirModalPdfVitinho('${escapeHTML(pdfSugerido.tipo)}', ${empIdArg})"
            class="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-xs transition shrink-0 flex items-center gap-1.5">
            <i data-feather="eye" class="w-3.5 h-3.5"></i>
            <span>Visualizar & Editar PDF</span>
          </button>
        </div>
      `;
    }

    div.innerHTML = `
      <div class="w-8 h-8 rounded-xl bg-gradient-to-tr from-[#0071e3] to-sky-400 flex items-center justify-center text-white shrink-0 shadow-2xs mt-0.5">
        <i data-feather="sparkles" class="w-4 h-4"></i>
      </div>
      <div class="flex-1 max-w-[92%] sm:max-w-[82%] bg-white border border-[#e5e5ea] p-4 sm:p-5 rounded-2xl rounded-tl-xs shadow-2xs text-xs sm:text-sm text-[#1d1d1f] leading-relaxed">
        ${seloContexto}
        <div class="prose-vitinho space-y-2">
          ${textoFormatado}
        </div>
        ${cardPdfHtml}
        <div class="mt-3 pt-2 border-t border-[#f2f2f7] flex items-center justify-between text-[11px] text-[#86868b]">
          <span>Vick • Inteligência Soberana</span>
          <button onclick="copiarTextoVitinho(this)" class="hover:text-[#1d1d1f] flex items-center gap-1 transition">
            <i data-feather="copy" class="w-3 h-3"></i> Copiar
          </button>
        </div>
      </div>
    `;
  }

  container.appendChild(div);
  rolarParaFimVitinho();
  if (window.feather) feather.replace();
}

/**
 * Adiciona indicador animado de pensamento
 */
function adicionarIndicadorDigitando() {
  const container = document.getElementById('vitinho-messages-container');
  if (!container) return null;

  const id = 'typing-' + Date.now();
  const div = document.createElement('div');
  div.id = id;
  div.className = 'w-full max-w-4xl mx-auto flex gap-3 sm:gap-4 my-3 justify-start items-center';
  div.innerHTML = `
    <div class="w-8 h-8 rounded-xl bg-gradient-to-tr from-[#0071e3] to-sky-400 flex items-center justify-center text-white shrink-0 shadow-2xs animate-pulse">
      <i data-feather="sparkles" class="w-4 h-4"></i>
    </div>
    <div class="bg-white border border-[#e5e5ea] px-4 py-3 rounded-2xl rounded-tl-xs shadow-2xs flex items-center gap-1.5 text-xs text-[#86868b]">
      <span class="inline-block w-2 h-2 rounded-full bg-[#0071e3] animate-bounce" style="animation-delay: 0s"></span>
      <span class="inline-block w-2 h-2 rounded-full bg-[#0071e3] animate-bounce" style="animation-delay: 0.15s"></span>
      <span class="inline-block w-2 h-2 rounded-full bg-[#0071e3] animate-bounce" style="animation-delay: 0.3s"></span>
      <span class="ml-2 font-medium">Vick analisando dados da VitaCare...</span>
    </div>
  `;
  container.appendChild(div);
  rolarParaFimVitinho();
  if (window.feather) feather.replace();
  return id;
}

function removerIndicadorDigitando(id) {
  if (!id) return;
  const el = document.getElementById(id);
  if (el) el.remove();
}

function rolarParaFimVitinho() {
  const container = document.getElementById('vitinho-scroll-area');
  if (container) {
    container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
  }
}

/**
 * Limpa o histórico de chat e retorna à tela inicial do Gemini
 */
function limparChatVitinho() {
  historicoVitinho = [];
  const container = document.getElementById('vitinho-messages-container');
  if (container) {
    container.innerHTML = '';
  }
  const hero = document.getElementById('vitinho-hero-welcome');
  if (hero) hero.classList.remove('hidden');

  const input = document.getElementById('vitinho-prompt-input');
  if (input) {
    input.value = '';
    ajustarAlturaTextarea(input);
    input.focus();
  }
}

/**
 * Formata Markdown simples para HTML seguro
 */
function formatarMarkdownVitinho(texto) {
  if (!texto) return '';

  let html = escapeHTML(texto);

  // Regra Estrita de Exibição de Datas: Converte YYYY-MM-DD para DD-MM-YYYY
  html = html.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, '$3-$2-$1');

  // Headers (###, ##, #)
  html = html.replace(/^### (.*$)/gim, '<h4 class="font-semibold text-sm sm:text-base text-[#1d1d1f] mt-3 mb-1">$1</h4>');
  html = html.replace(/^## (.*$)/gim, '<h3 class="font-bold text-base sm:text-lg text-[#1d1d1f] mt-4 mb-2">$1</h3>');
  html = html.replace(/^# (.*$)/gim, '<h2 class="font-bold text-lg sm:text-xl text-[#1d1d1f] mt-4 mb-2">$1</h2>');

  // Negrito **texto**
  html = html.replace(/\*\*(.*?)\*\*/g, '<strong class="font-semibold text-[#1d1d1f]">$1</strong>');

  // Itálico *texto*
  html = html.replace(/\*(.*?)\*/g, '<em class="italic text-slate-700">$1</em>');

  // Código inline `codigo`
  html = html.replace(/`([^`]+)`/g, '<code class="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-[11px] text-[#0071e3] border border-slate-200/60">$1</code>');

  // Listas com marcadores (• ou - ou *)
  html = html.replace(/^([•\-\*]) (.*$)/gim, '<li class="ml-4 list-disc text-slate-700 my-0.5">$2</li>');

  // Separador horizontal ---
  html = html.replace(/^---$/gim, '<hr class="my-3 border-t border-[#e5e5ea]"/>');

  // Parágrafos por quebras duplas
  const linhas = html.split('\n\n');
  const htmlFinal = linhas.map(l => {
    if (l.startsWith('<h') || l.startsWith('<li') || l.startsWith('<hr')) {
      return l;
    }
    return `<p class="my-1.5">${l.replace(/\n/g, '<br>')}</p>`;
  }).join('');

  return linkificarClientesNoHtml(htmlFinal);
}

/**
 * Transforma nomes de clientes mencionados nas respostas do Vitinho em links clicáveis
 */
function linkificarClientesNoHtml(html) {
  if (!html || !Array.isArray(empresasVitinhoCache) || empresasVitinhoCache.length === 0) return html;

  // Monta mapa de nomes -> id (ordena do maior para o menor para evitar match parcial)
  const candidatos = [];
  const vistos = new Set();
  empresasVitinhoCache.forEach(emp => {
    [emp.nome_fantasia, emp.razao_social].forEach(n => {
      const limpo = String(n || '').trim();
      if (limpo.length >= 4) {
        const key = limpo.toLowerCase();
        if (!vistos.has(key)) {
          vistos.add(key);
          candidatos.push({ nome: limpo, id: emp.id });
        }
      }
    });
  });

  if (candidatos.length === 0) return html;
  candidatos.sort((a, b) => b.nome.length - a.nome.length);

  // Só substitui em segmentos fora de tags HTML (<...>)
  const partes = html.split(/(<[^>]+>)/g);
  const textoCompletoLower = html.toLowerCase();
  const presentes = candidatos.filter(c => textoCompletoLower.includes(c.nome.toLowerCase()));
  if (presentes.length === 0) return html;

  const escReg = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${presentes.map(c => escReg(c.nome)).join('|')})`, 'gi');
  const mapaId = new Map(presentes.map(c => [c.nome.toLowerCase(), c.id]));

  let dentroBotao = false;
  return partes.map(parte => {
    if (parte.startsWith('<')) {
      if (/^<button\b/i.test(parte)) dentroBotao = true;
      if (/^<\/button>/i.test(parte)) dentroBotao = false;
      return parte;
    }
    if (dentroBotao || !parte.trim()) return parte;
    return parte.replace(regex, (match) => {
      const empId = mapaId.get(match.toLowerCase());
      if (!empId) return match;
      return `<button type="button" onclick="abrirClienteDoVitinho('${escapeHTML(empId)}')" class="text-[#0071e3] hover:text-amber-600 underline decoration-dotted underline-offset-2 font-semibold transition cursor-pointer" title="Abrir ficha do cliente">${match}</button>`;
    });
  }).join('');
}

function abrirClienteDoVitinho(empresaId) {
  if (!empresaId) return;
  if (typeof alternarChatVitinhoFab === 'function') {
    alternarChatVitinhoFab(false);
  }
  if (typeof trocarAbaPrincipal === 'function') {
    trocarAbaPrincipal('clientes');
  }
  setTimeout(() => {
    if (typeof abrirModalClienteDetalhes === 'function') {
      abrirModalClienteDetalhes(empresaId, 'laudos');
    }
  }, 150);
}
window.abrirClienteDoVitinho = abrirClienteDoVitinho;

function ajustarAlturaTextarea(el) {
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 160) + 'px';
}

function aoPressionarTeclaVitinho(event) {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    enviarMensagemVitinho();
  }
}

function copiarTextoVitinho(btn) {
  const container = btn.closest('.prose-vitinho') || btn.parentElement.previousElementSibling;
  if (!container) return;
  const texto = container.innerText;
  navigator.clipboard.writeText(texto).then(() => {
    const textoOriginal = btn.innerHTML;
    btn.innerHTML = `<i data-feather="check" class="w-3 h-3 text-emerald-600"></i> Copiado!`;
    if (window.feather) feather.replace();
    setTimeout(() => {
      btn.innerHTML = textoOriginal;
      if (window.feather) feather.replace();
    }, 2000);
  });
}

// Expõe globalmente
window.inicializarVitinho = inicializarVitinho;
window.enviarMensagemVitinho = enviarMensagemVitinho;
window.dispararPromptRapidoVitinho = dispararPromptRapidoVitinho;
window.limparChatVitinho = limparChatVitinho;
window.ajustarAlturaTextarea = ajustarAlturaTextarea;
window.aoPressionarTeclaVitinho = aoPressionarTeclaVitinho;
window.copiarTextoVitinho = copiarTextoVitinho;

// ==============================================================================
// ESTÚDIO DE PDF DO VITINHO — VISUALIZAR, EDITAR & SALVAR NOVO NO SERVIDOR DELL
// ==============================================================================
let vpdfEstado = {
  empresaId: null,
  colunas_header: ['Item / Documento', 'Detalhe / Referência', 'Prazo / Vencimento', 'Status'],
  itens: [],
  blobUrl: null
};

async function abrirModalPdfVitinho(tipo = 'situacao_documental', empresaId = null) {
  const modal = document.getElementById('modal-vitinho-pdf');
  if (!modal) return;

  await carregarEmpresasParaVitinho();

  const selEmp = document.getElementById('vitinho-empresa-select');
  const empIdEfetivo = empresaId || (selEmp ? selEmp.value : '') || null;
  vpdfEstado.empresaId = empIdEfetivo;

  const tipoEl = document.getElementById('vpdf-tipo');
  if (tipoEl) tipoEl.value = tipo || 'situacao_documental';

  modal.classList.remove('hidden');
  if (window.feather) feather.replace();

  filtrarEmpresasPdfVitinho('');
  await carregarRascunhoPdfVitinho(tipo || 'situacao_documental', empIdEfetivo);
}

function abrirDropdownEmpresaPdf() {
  const dd = document.getElementById('vpdf-empresa-dropdown');
  if (!dd) return;
  dd.classList.remove('hidden');
  filtrarEmpresasPdfVitinho(document.getElementById('vpdf-empresa-busca')?.value || '');
}

function fecharDropdownEmpresaPdf() {
  const dd = document.getElementById('vpdf-empresa-dropdown');
  if (dd) dd.classList.add('hidden');
}

function alternarDropdownEmpresaPdf() {
  const dd = document.getElementById('vpdf-empresa-dropdown');
  if (!dd) return;
  if (dd.classList.contains('hidden')) {
    abrirDropdownEmpresaPdf();
    document.getElementById('vpdf-empresa-busca')?.focus();
  } else {
    fecharDropdownEmpresaPdf();
  }
}

function filtrarEmpresasPdfVitinho(termo = '') {
  const listaEl = document.getElementById('vpdf-empresa-lista');
  if (!listaEl) return;

  const q = String(termo || '').trim().toLowerCase();
  const ativas = (empresasVitinhoCache || []).filter(e => !e.status || e.status === 'ativo');
  const filtradas = q
    ? ativas.filter(e =>
        (e.nome_fantasia || '').toLowerCase().includes(q) ||
        (e.razao_social || '').toLowerCase().includes(q) ||
        (e.cnpj || '').toLowerCase().includes(q)
      )
    : ativas;

  if (filtradas.length === 0) {
    listaEl.innerHTML = '<div class="p-3 text-center text-[11px] text-[#86868b]">Nenhum cliente ativo encontrado.</div>';
    return;
  }

  listaEl.innerHTML = filtradas.slice(0, 60).map(e => {
    const nome = e.nome_fantasia || e.razao_social;
    const selecionado = vpdfEstado.empresaId === e.id;
    return `
      <button type="button" onclick="selecionarEmpresaPdfVitinho('${escapeHTML(e.id)}')"
        class="w-full text-left px-3 py-2 hover:bg-amber-50 transition flex items-center justify-between gap-2 ${selecionado ? 'bg-amber-50/70' : ''}">
        <div class="min-w-0">
          <div class="text-xs font-semibold text-[#1d1d1f] truncate">${escapeHTML(nome)}</div>
          <div class="text-[10px] text-[#86868b] truncate">${escapeHTML(e.cnpj || e.razao_social || '')}</div>
        </div>
        ${selecionado ? '<span class="text-amber-600 text-xs font-bold shrink-0">✓</span>' : ''}
      </button>
    `;
  }).join('');
}

async function selecionarEmpresaPdfVitinho(empresaId) {
  vpdfEstado.empresaId = empresaId;
  fecharDropdownEmpresaPdf();
  const tipo = document.getElementById('vpdf-tipo')?.value || 'situacao_documental';
  await carregarRascunhoPdfVitinho(tipo, empresaId);
}

document.addEventListener('click', (e) => {
  const combo = document.getElementById('vpdf-empresa-combobox');
  if (combo && !combo.contains(e.target)) {
    fecharDropdownEmpresaPdf();
  }
});

function fecharModalPdfVitinho() {
  const modal = document.getElementById('modal-vitinho-pdf');
  if (modal) modal.classList.add('hidden');
  if (vpdfEstado.blobUrl) {
    URL.revokeObjectURL(vpdfEstado.blobUrl);
    vpdfEstado.blobUrl = null;
  }
}

async function trocarModeloPdfVitinho() {
  const tipo = document.getElementById('vpdf-tipo')?.value || 'situacao_documental';
  await carregarRascunhoPdfVitinho(tipo, vpdfEstado.empresaId);
}

async function carregarRascunhoPdfVitinho(tipo, empresaId) {
  const statusEl = document.getElementById('vpdf-preview-status');
  const feedbackEl = document.getElementById('vpdf-feedback');
  if (statusEl) statusEl.textContent = 'Carregando dados reais do cliente...';
  if (feedbackEl) feedbackEl.textContent = '';

  try {
    const token = localStorage.getItem('vitacare_token');
    const res = await fetch(`${VITINHO_API_BASE}/api/vitinho/pdf/rascunho`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ tipo, empresa_id: empresaId })
    });
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || 'Erro ao carregar rascunho');

    document.getElementById('vpdf-nome-arquivo').value = d.nome_arquivo || 'Relatorio_VitaCare.pdf';
    document.getElementById('vpdf-empresa-nome').value = d.empresa_nome || '';
    document.getElementById('vpdf-cnpj').value = d.cnpj || '';
    document.getElementById('vpdf-destinatario').value = d.destinatario || '';
    document.getElementById('vpdf-data').value = d.data_emissao || '';
    document.getElementById('vpdf-titulo').value = d.titulo || '';
    document.getElementById('vpdf-subtitulo').value = d.subtitulo || '';
    document.getElementById('vpdf-resumo').value = d.resumo || '';
    document.getElementById('vpdf-observacoes').value = d.observacoes || '';
    document.getElementById('vpdf-dell-raiz').value = d.raiz_dell_sugerida || 'clientes';
    document.getElementById('vpdf-dell-subpath').value = d.pasta_dell_sugerida || '';

    vpdfEstado.colunas_header = d.colunas_header || ['Item', 'Detalhe', 'Prazo', 'Status'];
    vpdfEstado.itens = Array.isArray(d.itens) ? d.itens : [];
    renderizarItensPdfVitinho();

    await atualizarPreviewPdfVitinho();
  } catch (err) {
    if (statusEl) statusEl.textContent = 'Erro ao carregar rascunho';
    if (feedbackEl) feedbackEl.textContent = err.message;
  }
}

function renderizarItensPdfVitinho() {
  const container = document.getElementById('vpdf-itens-lista');
  if (!container) return;

  container.innerHTML = vpdfEstado.itens.map((item, idx) => `
    <div class="p-2.5 rounded-xl bg-[#f5f5f7] border border-[#e5e5ea] grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
      <input type="text" value="${escapeHTML(item.col1 || '')}" oninput="vpdfEstado.itens[${idx}].col1 = this.value" placeholder="Item" class="sm:col-span-4 px-2 py-1.5 rounded-lg bg-white border border-[#e5e5ea] text-[11px] font-medium">
      <input type="text" value="${escapeHTML(item.col2 || '')}" oninput="vpdfEstado.itens[${idx}].col2 = this.value" placeholder="Detalhe" class="sm:col-span-4 px-2 py-1.5 rounded-lg bg-white border border-[#e5e5ea] text-[11px]">
      <input type="text" value="${escapeHTML(item.col3 || '')}" oninput="vpdfEstado.itens[${idx}].col3 = this.value" placeholder="Prazo" class="sm:col-span-2 px-2 py-1.5 rounded-lg bg-white border border-[#e5e5ea] text-[11px]">
      <div class="sm:col-span-2 flex items-center gap-1">
        <input type="text" value="${escapeHTML(item.col4 || '')}" oninput="vpdfEstado.itens[${idx}].col4 = this.value" placeholder="Status" class="w-full px-2 py-1.5 rounded-lg bg-white border border-[#e5e5ea] text-[11px]">
        <button onclick="removerItemPdfVitinho(${idx})" class="p-1 text-rose-500 hover:text-rose-700 shrink-0" title="Remover linha">✕</button>
      </div>
    </div>
  `).join('');
}

function adicionarItemPdfVitinho() {
  vpdfEstado.itens.push({ col1: '', col2: '', col3: '', col4: '' });
  renderizarItensPdfVitinho();
}

function removerItemPdfVitinho(idx) {
  vpdfEstado.itens.splice(idx, 1);
  renderizarItensPdfVitinho();
}

function coletarDadosPdfVitinho() {
  const tipo = document.getElementById('vpdf-tipo')?.value || 'situacao_documental';
  return {
    tipo,
    usar_modelo_word_oficial: tipo === 'proposta_word_oficial',
    nome_arquivo: document.getElementById('vpdf-nome-arquivo')?.value || 'Relatorio_VitaCare.pdf',
    empresa_nome: document.getElementById('vpdf-empresa-nome')?.value || '',
    cnpj: document.getElementById('vpdf-cnpj')?.value || '',
    destinatario: document.getElementById('vpdf-destinatario')?.value || '',
    data_emissao: document.getElementById('vpdf-data')?.value || '',
    titulo: document.getElementById('vpdf-titulo')?.value || '',
    subtitulo: document.getElementById('vpdf-subtitulo')?.value || '',
    resumo: document.getElementById('vpdf-resumo')?.value || '',
    observacoes: document.getElementById('vpdf-observacoes')?.value || '',
    colunas_header: vpdfEstado.colunas_header,
    itens: vpdfEstado.itens
  };
}

async function atualizarPreviewPdfVitinho() {
  const statusEl = document.getElementById('vpdf-preview-status');
  const iframe = document.getElementById('vpdf-iframe');
  if (statusEl) statusEl.textContent = 'Gerando prévia do PDF...';

  try {
    const token = localStorage.getItem('vitacare_token');
    const dados = coletarDadosPdfVitinho();
    const res = await fetch(`${VITINHO_API_BASE}/api/vitinho/pdf/preview`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify(dados)
    });
    if (!res.ok) throw new Error('Falha ao renderizar prévia do PDF');

    const blob = await res.blob();
    if (vpdfEstado.blobUrl) URL.revokeObjectURL(vpdfEstado.blobUrl);
    vpdfEstado.blobUrl = URL.createObjectURL(blob);
    if (iframe) iframe.src = vpdfEstado.blobUrl;
    if (statusEl) statusEl.textContent = `Prévia pronta • ${(blob.size / 1024).toFixed(1)} KB`;
  } catch (err) {
    if (statusEl) statusEl.textContent = 'Erro na prévia: ' + err.message;
  }
}

async function baixarPdfVitinho() {
  await atualizarPreviewPdfVitinho();
  if (!vpdfEstado.blobUrl) return;
  const nome = (document.getElementById('vpdf-nome-arquivo')?.value || 'Relatorio_VitaCare.pdf').trim();
  const a = document.createElement('a');
  a.href = vpdfEstado.blobUrl;
  a.download = nome.toLowerCase().endsWith('.pdf') ? nome : `${nome}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function salvarPdfNoServidorDell() {
  const btn = document.getElementById('vpdf-btn-salvar-dell');
  const feedbackEl = document.getElementById('vpdf-feedback');
  const dados = coletarDadosPdfVitinho();
  const raiz = document.getElementById('vpdf-dell-raiz')?.value || 'clientes';
  const subpath = (document.getElementById('vpdf-dell-subpath')?.value || '').trim();
  const nome_arquivo = (dados.nome_arquivo || 'Relatorio_VitaCare.pdf').trim();

  if (btn) btn.disabled = true;
  if (feedbackEl) {
    feedbackEl.className = 'text-xs font-medium text-amber-700';
    feedbackEl.textContent = 'Salvando novo arquivo no Servidor Dell...';
  }

  try {
    const token = localStorage.getItem('vitacare_token');
    const res = await fetch(`${VITINHO_API_BASE}/api/vitinho/pdf/salvar-dell`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ dados, raiz, subpath, nome_arquivo })
    });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error || 'Erro ao salvar no Servidor Dell');

    if (feedbackEl) {
      feedbackEl.className = 'text-xs font-semibold text-emerald-700';
      feedbackEl.textContent = `✅ Salvo como novo arquivo em ${out.raiz}/${out.caminho_relativo}`;
    }
  } catch (err) {
    if (feedbackEl) {
      feedbackEl.className = 'text-xs font-semibold text-rose-600';
      feedbackEl.textContent = `❌ ${err.message}`;
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ==============================================================================
// FAB + CHAT FLUTUANTE DO COPILOTO VITINHO (ESTILO SUPORTE)
// ==============================================================================
let vitinhoFabAberto = false;
let vitinhoFabProcessando = false;
let historicoVitinhoFab = [];

async function alternarChatVitinhoFab(forcarEstado = null) {
  const win = document.getElementById('vitinho-fab-window');
  if (!win) return;
  vitinhoFabAberto = typeof forcarEstado === 'boolean' ? forcarEstado : !vitinhoFabAberto;

  if (vitinhoFabAberto) {
    win.classList.remove('hidden');
    await popularEmpresasVitinhoFab();
    document.getElementById('vitinho-fab-input')?.focus();
  } else {
    win.classList.add('hidden');
  }
  if (window.feather) feather.replace();
}

async function popularEmpresasVitinhoFab() {
  const sel = document.getElementById('vitinho-fab-empresa');
  if (!sel || sel.children.length > 1) return;
  await carregarEmpresasParaVitinho();
  (empresasVitinhoCache || []).forEach(emp => {
    const opt = document.createElement('option');
    opt.value = emp.id;
    const nome = emp.nome_fantasia || emp.razao_social;
    opt.textContent = nome.length > 42 ? nome.slice(0, 40) + '...' : nome;
    sel.appendChild(opt);
  });
}

function limparChatVitinhoFab() {
  historicoVitinhoFab = [];
  const box = document.getElementById('vitinho-fab-messages');
  if (box) {
    box.innerHTML = `
      <div class="p-3 rounded-2xl bg-white border border-[#e5e5ea] text-xs text-[#1d1d1f] space-y-2 shadow-2xs">
        <p class="font-semibold text-[#0f2942]">Nova conversa iniciada 👋</p>
        <p class="text-[11px] text-[#6e6e73]">Como posso ajudar na operação agora?</p>
      </div>
    `;
  }
}

function enviarPromptRapidoFab(texto) {
  const inp = document.getElementById('vitinho-fab-input');
  if (!inp) return;
  inp.value = texto;
  enviarMensagemVitinhoFab();
}

async function enviarMensagemVitinhoFab() {
  if (vitinhoFabProcessando) return;
  const inp = document.getElementById('vitinho-fab-input');
  const box = document.getElementById('vitinho-fab-messages');
  if (!inp || !box) return;

  const mensagem = inp.value.trim();
  if (!mensagem) return;

  inp.value = '';
  vitinhoFabProcessando = true;

  // Balão do usuário
  const uDiv = document.createElement('div');
  uDiv.className = 'flex justify-end';
  uDiv.innerHTML = `<div class="max-w-[85%] bg-[#0071e3] text-white px-3 py-2 rounded-2xl rounded-tr-xs text-xs leading-relaxed whitespace-pre-wrap">${escapeHTML(mensagem)}</div>`;
  box.appendChild(uDiv);

  // Indicador digitando
  const tDiv = document.createElement('div');
  tDiv.className = 'flex justify-start';
  tDiv.innerHTML = `<div class="px-3 py-2 rounded-2xl bg-white border border-[#e5e5ea] text-[11px] text-[#86868b]">Vitinho está consultando...</div>`;
  box.appendChild(tDiv);
  box.scrollTop = box.scrollHeight;

  historicoVitinhoFab.push({ role: 'user', content: mensagem });

  try {
    const token = localStorage.getItem('vitacare_token');
    const empresa_id = document.getElementById('vitinho-fab-empresa')?.value || null;
    const res = await fetch(`${VITINHO_API_BASE}/api/vitinho/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({
        mensagem,
        empresa_id,
        historico: historicoVitinhoFab.slice(-4)
      })
    });
    const data = await res.json();
    tDiv.remove();

    if (!res.ok) throw new Error(data.error || `Erro ${res.status}`);

    const respostaTexto = data.resposta || 'Sem resposta.';
    historicoVitinhoFab.push({ role: 'assistant', content: respostaTexto });

    const aDiv = document.createElement('div');
    aDiv.className = 'flex justify-start';
    aDiv.innerHTML = `
      <div class="max-w-[92%] bg-white border border-[#e5e5ea] p-3 rounded-2xl rounded-tl-xs shadow-2xs text-xs text-[#1d1d1f] leading-relaxed select-text">
        <div class="prose-vitinho space-y-1.5">${formatarMarkdownVitinho(respostaTexto)}</div>
      </div>
    `;
    box.appendChild(aDiv);
  } catch (err) {
    tDiv.remove();
    const eDiv = document.createElement('div');
    eDiv.className = 'flex justify-start';
    eDiv.innerHTML = `<div class="max-w-[90%] bg-rose-50 border border-rose-200 p-2.5 rounded-2xl text-[11px] text-rose-700">⚠️ ${escapeHTML(err.message)}</div>`;
    box.appendChild(eDiv);
  } finally {
    vitinhoFabProcessando = false;
    box.scrollTop = box.scrollHeight;
  }
}

// ==============================================================================
// NOTIFICAÇÕES NO TOPO DIREITO (SETOR E USUÁRIO LOGADO)
// ==============================================================================
let menuNotificacoesAberto = false;

function alternarMenuNotificacoes() {
  const dd = document.getElementById('notificacoes-dropdown');
  if (!dd) return;
  menuNotificacoesAberto = !menuNotificacoesAberto;
  if (menuNotificacoesAberto) {
    dd.classList.remove('hidden');
    carregarNotificacoesHeader();
  } else {
    dd.classList.add('hidden');
  }
  if (window.feather) feather.replace();
}

async function carregarNotificacoesHeader() {
  const token = localStorage.getItem('vitacare_token');
  if (!token) return;

  const badge = document.getElementById('notificacoes-badge');
  const listaEl = document.getElementById('notificacoes-lista');
  const subEl = document.getElementById('notificacoes-subtitulo');

  try {
    const res = await fetch(`${VITINHO_API_BASE}/api/notificacoes`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) return;
    const data = await res.json();

    if (badge) {
      if (data.total > 0) {
        badge.textContent = data.total > 99 ? '99+' : String(data.total);
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
    }

    if (subEl) {
      subEl.textContent = data.is_admin
        ? 'Visão Geral (Todos os Setores)'
        : `Setor: ${(data.setor || 'Geral').toUpperCase()} & Suas Demandas`;
    }

    if (!listaEl) return;

    if (!data.itens || data.itens.length === 0) {
      listaEl.innerHTML = '<div class="p-6 text-center text-xs text-[#86868b]">Nenhuma notificação pendente para o seu setor.</div>';
      return;
    }

    listaEl.innerHTML = data.itens.map(n => {
      let corDot = 'bg-[#0071e3]';
      if (n.nivel === 'urgente') corDot = 'bg-rose-500';
      else if (n.nivel === 'alerta') corDot = 'bg-amber-500';

      return `
        <button type="button" onclick="abrirDestinoNotificacao('${escapeHTML(n.destino_aba)}')"
          class="w-full text-left px-4 py-3 hover:bg-[#f5f5f7] transition flex items-start gap-2.5">
          <span class="w-2 h-2 rounded-full ${corDot} mt-1.5 shrink-0"></span>
          <div class="min-w-0 flex-1">
            <div class="text-xs font-semibold text-[#1d1d1f] leading-snug">${escapeHTML(n.titulo)}</div>
            <div class="text-[11px] text-[#86868b] mt-0.5 truncate">${escapeHTML(n.descricao || '')}</div>
          </div>
        </button>
      `;
    }).join('');
  } catch (err) {
    console.error('Erro ao carregar notificações:', err);
  }
}

function abrirDestinoNotificacao(aba) {
  const dd = document.getElementById('notificacoes-dropdown');
  if (dd) dd.classList.add('hidden');
  menuNotificacoesAberto = false;
  if (typeof trocarAbaPrincipal === 'function' && aba) {
    trocarAbaPrincipal(aba);
  }
}

document.addEventListener('click', (e) => {
  const wrap = document.getElementById('notificacoes-wrap');
  if (wrap && !wrap.contains(e.target)) {
    document.getElementById('notificacoes-dropdown')?.classList.add('hidden');
    menuNotificacoesAberto = false;
  }
});

// Carrega contador de notificações automaticamente ao iniciar e a cada 60s
setTimeout(() => carregarNotificacoesHeader(), 1500);
setInterval(() => carregarNotificacoesHeader(), 60000);
