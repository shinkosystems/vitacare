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
    adicionarBalaoChat('assistant', respostaTexto, data.contexto_empresa);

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
function adicionarBalaoChat(autor, texto, contextoEmpresa = null) {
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
        <div class="mb-2 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-50 border border-blue-200/60 text-[11px] font-medium text-[#0071e3]">
          <i data-feather="briefcase" class="w-3 h-3"></i>
          <span>Contexto: <strong>${escapeHTML(contextoEmpresa.nome)}</strong></span>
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
        <div class="mt-3 pt-2 border-t border-[#f2f2f7] flex items-center justify-between text-[11px] text-[#86868b]">
          <span>Vitinho • Inteligência Soberana</span>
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
      <span class="ml-2 font-medium">Vitinho analisando dados da VitaCare...</span>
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
  return linhas.map(l => {
    if (l.startsWith('<h') || l.startsWith('<li') || l.startsWith('<hr')) {
      return l;
    }
    return `<p class="my-1.5">${l.replace(/\n/g, '<br>')}</p>`;
  }).join('');
}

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
