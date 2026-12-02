/**
 * ==============================================================================
 * VITACARE CENTRAL MULTIATENDENTE — FRONTEND CONTROLLER
 * ==============================================================================
 * Shinkō Systems — Laboratório de IA
 * ==============================================================================
 */

let token = localStorage.getItem('vitacare_token') || null;
let usuarioReal = JSON.parse(localStorage.getItem('vitacare_user') || 'null');
let usuario = usuarioReal;
const VISOES_CARGO = {
  admin: 'Diretoria (Admin)',
  comercial: 'Operador Comercial',
  agendamento: 'Operador Agendamento',
  tecnico: 'Operador Técnico SST'
};

// Seletor de cargo: só vale para operadores com pode_alternar_visao (validado também no servidor)
function visaoSelecionada() {
  if (!usuarioReal || usuarioReal.pode_alternar_visao !== true) return null;
  const v = localStorage.getItem('vitacare_view');
  return VISOES_CARGO[v] ? v : null;
}

function derivarUsuarioEfetivo() {
  const v = visaoSelecionada();
  if (!v) {
    usuario = usuarioReal;
  } else if (v === 'admin') {
    usuario = { ...usuarioReal, role: 'admin' };
  } else {
    usuario = { ...usuarioReal, role: 'operador', setor_padrao: v };
  }
}
derivarUsuarioEfetivo();

// Anexa a visão escolhida em toda chamada à API (o servidor ignora se o usuário não tiver permissão)
const _fetchOriginal = window.fetch.bind(window);
window.fetch = (input, init = {}) => {
  const v = visaoSelecionada();
  const url = typeof input === 'string' ? input : (input && input.url) || '';
  if (v && url.includes('/api/')) {
    init = { ...init, headers: { ...(init.headers || {}), 'X-View-As': v } };
  }
  return _fetchOriginal(input, init);
};

function alterarVisaoCargo(valor) {
  if (!usuarioReal || usuarioReal.pode_alternar_visao !== true) return;
  localStorage.setItem('vitacare_view', valor);
  window.location.reload();
}

function renderizarSeletorCargo() {
  const wrap = document.getElementById('seletor-cargo-wrap');
  const sel = document.getElementById('seletor-cargo');
  if (!wrap || !sel) return;
  if (!usuarioReal || usuarioReal.pode_alternar_visao !== true) {
    wrap.classList.add('hidden');
    wrap.classList.remove('flex');
    return;
  }
  sel.innerHTML = Object.entries(VISOES_CARGO)
    .map(([k, label]) => `<option value="${k}">${label}</option>`).join('');
  sel.value = visaoSelecionada() || (usuarioReal.role === 'admin' ? 'admin' : usuarioReal.setor_padrao);
  wrap.classList.remove('hidden');
  wrap.classList.add('flex');
  if (window.feather) feather.replace();
}
const API_BASE = window.location.pathname.startsWith('/vitacare') ? '/vitacare' : '';
let conversaAtivaId = null;
let setorFiltro = 'todos';
let kanbanSetorFiltro = 'todos';
let conversasPolling = null;
let mensagensPolling = null;
let debounceTimeout = null;
let conversasCache = [];

// Inicialização
document.addEventListener('DOMContentLoaded', () => {
  // Carrega a identidade White Label da Contratante (aplica logo, título e cores)
  carregarWhiteLabelPlataforma();

  if (token && usuario) {
    iniciarApp();
  } else {
    exibirLogin();
  }

  // Listener do Form de Login
  const loginForm = document.getElementById('login-form');
  if (loginForm) {
    loginForm.addEventListener('submit', tratarSubmitLogin);
  }

  // Listener de Envio do Chat
  const chatForm = document.getElementById('chat-send-form');
  if (chatForm) {
    chatForm.addEventListener('submit', tratarEnvioMensagem);
  }

  // Listener do Form de Transferir
  const formTransferir = document.getElementById('form-transferir');
  if (formTransferir) {
    formTransferir.addEventListener('submit', tratarSubmitTransferir);
  }

  // Listener do Form de Demanda Kanban
  const formDemanda = document.getElementById('form-demanda');
  if (formDemanda) {
    formDemanda.addEventListener('submit', tratarSubmitDemanda);
  }
});

// ------------------------------------------------------------------------------
// AUTENTICAÇÃO
// ------------------------------------------------------------------------------
function exibirLogin() {
  document.getElementById('login-view').classList.remove('hidden');
  document.getElementById('app-view').classList.add('hidden');
  if (conversasPolling) clearInterval(conversasPolling);
  if (mensagensPolling) clearInterval(mensagensPolling);
}

function iniciarApp() {
  document.getElementById('login-view').classList.add('hidden');
  document.getElementById('app-view').classList.remove('hidden');

  atualizarHeaderUsuario();
  aplicarControleAcesso();
  renderizarSeletorCargo();

  // Carrega conversas imediatamente e agenda polling
  carregarConversas();
  if (conversasPolling) clearInterval(conversasPolling);
  conversasPolling = setInterval(carregarConversas, 3500);

  // Inicializa ícones Feather
  if (window.feather) feather.replace();
}

function obterAbasPermitidas() {
  if (!usuario) return ['chat', 'vitinho'];
  if (usuario.role === 'admin') {
    return ['chat', 'vitinho', 'email', 'kanban', 'chat-interno', 'calendario', 'clientes', 'arquivos', 'inspecoes', 'waha', 'admin', 'agenda'];
  }
  const setor = usuario.setor_padrao || 'comercial';
  if (setor === 'tecnico' || setor === 'agendamento') {
    return ['chat', 'vitinho', 'email', 'kanban', 'chat-interno', 'calendario', 'clientes', 'arquivos', 'inspecoes', 'agenda'];
  }
  // comercial
  return ['chat', 'vitinho', 'email', 'kanban', 'chat-interno', 'calendario', 'clientes', 'arquivos'];
}

function abaPermitida(aba) {
  return obterAbasPermitidas().includes(aba);
}

function toggleMenuLateral() {
  const sidebar = document.getElementById('app-sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  if (!sidebar) return;
  const aberto = !sidebar.classList.contains('-translate-x-full');
  if (aberto) {
    fecharMenuLateral();
  } else {
    sidebar.classList.remove('-translate-x-full');
    if (backdrop) backdrop.classList.remove('hidden');
  }
}

function fecharMenuLateral() {
  const sidebar = document.getElementById('app-sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  if (sidebar) sidebar.classList.add('-translate-x-full');
  if (backdrop) backdrop.classList.add('hidden');
}

function aplicarControleAcesso() {
  const isAdmin = usuario && usuario.role === 'admin';
  const setorPadrao = usuario ? usuario.setor_padrao : 'comercial';
  const permitidas = obterAbasPermitidas();

  // 1. Controle Estrito de Visibilidade dos Botões de Navegação no Menu Lateral
  const mapaBotoes = {
    chat: document.getElementById('nav-btn-chat'),
    email: document.getElementById('nav-btn-email'),
    kanban: document.getElementById('nav-btn-kanban'),
    clientes: document.getElementById('nav-btn-clientes'),
    inspecoes: document.getElementById('nav-btn-inspecoes'),
    waha: document.getElementById('nav-btn-waha'),
    admin: document.getElementById('nav-btn-admin'),
    agenda: document.getElementById('nav-btn-agenda')
  };

  Object.entries(mapaBotoes).forEach(([aba, btn]) => {
    if (!btn) return;
    if (permitidas.includes(aba)) {
      btn.classList.remove('hidden');
    } else {
      btn.classList.add('hidden');
    }
  });

  const grupoAdmin = document.getElementById('sidebar-group-admin');
  if (grupoAdmin) {
    if (permitidas.includes('waha') || permitidas.includes('admin') || permitidas.includes('agenda')) {
      grupoAdmin.classList.remove('hidden');
    } else {
      grupoAdmin.classList.add('hidden');
    }
  }

  // 2. Badge do Cabeçalho
  const headerSetor = document.getElementById('header-user-setor');
  if (headerSetor) {
    if (isAdmin) {
      headerSetor.textContent = 'Diretoria Executiva (Todas as Filas)';
    } else {
      headerSetor.textContent = `Fila Fixa: ${capitalizar(setorPadrao)}`;
    }
  }

  // 3. Pílulas do Chat
  const pillsChat = {
    todos: document.getElementById('pill-setor-todos'),
    comercial: document.getElementById('pill-setor-comercial'),
    agendamento: document.getElementById('pill-setor-agendamento'),
    tecnico: document.getElementById('pill-setor-tecnico')
  };

  // 4. Pílulas do Kanban
  const pillsKanban = {
    todos: document.getElementById('kfilter-todos'),
    comercial: document.getElementById('kfilter-comercial'),
    agendamento: document.getElementById('kfilter-agendamento'),
    tecnico: document.getElementById('kfilter-tecnico')
  };

  if (isAdmin) {
    Object.values(pillsChat).forEach(p => p && p.classList.remove('hidden'));
    Object.values(pillsKanban).forEach(p => p && p.classList.remove('hidden'));
    setorFiltro = 'todos';
    kanbanSetorFiltro = 'todos';
  } else {
    // Esconde todas as pílulas exceto a do próprio setor
    Object.entries(pillsChat).forEach(([k, p]) => {
      if (!p) return;
      if (k === setorPadrao) {
        p.classList.remove('hidden');
        p.className = 'px-2.5 py-1 rounded-lg bg-white text-[#0071e3] font-semibold shadow-xs shrink-0';
      } else {
        p.classList.add('hidden');
      }
    });

    Object.entries(pillsKanban).forEach(([k, p]) => {
      if (!p) return;
      if (k === setorPadrao) {
        p.classList.remove('hidden');
        p.className = 'px-2.5 py-1 rounded-lg bg-white text-[#0071e3] font-semibold shadow-xs';
      } else {
        p.classList.add('hidden');
      }
    });

    setorFiltro = setorPadrao;
    kanbanSetorFiltro = setorPadrao;

    // Trava seleção de setor no formulário de criação de demandas
    const selSetor = document.getElementById('demanda-setor');
    if (selSetor) {
      selSetor.value = setorPadrao;
      selSetor.disabled = true;
    }
  }
}

async function tratarSubmitLogin(e) {
  e.preventDefault();
  const email = document.getElementById('login-email').value.trim();
  const senha = document.getElementById('login-senha').value;
  const erroDiv = document.getElementById('login-erro');
  const submitBtn = document.getElementById('login-submit-btn');

  erroDiv.classList.add('hidden');
  submitBtn.disabled = true;
  submitBtn.innerHTML = '<span>Entrando...</span>';

  try {
    const res = await fetch(`${API_BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, senha }),
    });

    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.error || 'Falha ao autenticar');
    }

    if (data.redirect_portal && data.token) {
      localStorage.setItem('vitacare_portal_token', data.token);
      window.location.href = `${API_BASE}/portal`;
      return;
    }

    token = data.token;
    usuarioReal = data.usuario;
    localStorage.setItem('vitacare_token', token);
    localStorage.setItem('vitacare_user', JSON.stringify(usuarioReal));
    derivarUsuarioEfetivo();

    iniciarApp();
  } catch (err) {
    erroDiv.textContent = err.message;
    erroDiv.classList.remove('hidden');
  } finally {
    submitBtn.disabled = false;
    submitBtn.innerHTML = '<span>Entrar no Sistema</span><i data-feather="arrow-right" class="w-4 h-4"></i>';
    if (window.feather) feather.replace();
  }
}

function realizarLogout() {
  localStorage.removeItem('vitacare_token');
  localStorage.removeItem('vitacare_user');
  localStorage.removeItem('vitacare_view');
  token = null;
  usuarioReal = null;
  usuario = null;
  conversaAtivaId = null;
  exibirLogin();
}

// ------------------------------------------------------------------------------
// NAVEGAÇÃO ENTRE ABAS PRINCIPAIS
// ------------------------------------------------------------------------------
function irParaInicio() {
  if (typeof fecharModalEditarEmpresa === 'function') fecharModalEditarEmpresa();
  if (typeof fecharModalColaborador === 'function') fecharModalColaborador();
  if (typeof fecharModalEventoCalendario === 'function') fecharModalEventoCalendario();
  if (typeof fecharModalClienteDetalhes === 'function') fecharModalClienteDetalhes();
  if (typeof fecharModalNovaInspecao === 'function') fecharModalNovaInspecao();
  trocarAbaPrincipal('chat');
}

function trocarAbaPrincipal(aba) {
  if (!abaPermitida(aba)) {
    aba = 'chat';
  }

  fecharMenuLateral();

  const botoes = {
    chat: document.getElementById('nav-btn-chat'),
    vitinho: document.getElementById('nav-btn-vitinho'),
    email: document.getElementById('nav-btn-email'),
    kanban: document.getElementById('nav-btn-kanban'),
    'chat-interno': document.getElementById('nav-btn-chat-interno'),
    calendario: document.getElementById('nav-btn-calendario'),
    clientes: document.getElementById('nav-btn-clientes'),
    arquivos: document.getElementById('nav-btn-arquivos'),
    inspecoes: document.getElementById('nav-btn-inspecoes'),
    admin: document.getElementById('nav-btn-admin'),
    agenda: document.getElementById('nav-btn-agenda')
  };

  const secChat = document.getElementById('chat-section');
  const secVitinho = document.getElementById('vitinho-section');
  const secEmail = document.getElementById('email-section');
  const secKanban = document.getElementById('kanban-section');
  const secChatInterno = document.getElementById('chat-interno-section');
  const secCalendario = document.getElementById('calendario-section');
  const secClientes = document.getElementById('clientes-section');
  const secArquivos = document.getElementById('arquivos-section');
  const secInspecoes = document.getElementById('inspecoes-section');
  const secAdmin = document.getElementById('admin-section');

  const permitidas = obterAbasPermitidas();

  const classeInativa = 'w-full px-3 py-2.5 rounded-xl text-xs font-medium text-[#515154] hover:text-[#1d1d1f] hover:bg-[#f5f5f7] transition-all flex items-center gap-3';
  const classeAtiva = 'w-full px-3 py-2.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-3 bg-blue-50/90 text-[#0071e3] shadow-2xs';
  const classeAtivaAdmin = 'w-full px-3 py-2.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-3 bg-amber-50 text-amber-800 shadow-2xs';

  // Reset classes preservando estritamente a visibilidade (hidden) por permissão
  Object.entries(botoes).forEach(([key, btn]) => {
    if (!btn) return;
    const permitido = permitidas.includes(key);
    if (!permitido) {
      btn.className = `${classeInativa} hidden`;
      return;
    }
    if (key === aba) {
      btn.className = (key === 'admin' || key === 'agenda') ? classeAtivaAdmin : classeAtiva;
    } else {
      btn.className = classeInativa;
    }
  });

  // Oculta todas as seções
  secChat.classList.add('hidden');
  if (secVitinho) secVitinho.classList.add('hidden');
  if (secEmail) secEmail.classList.add('hidden');
  secKanban.classList.add('hidden');
  if (secChatInterno) secChatInterno.classList.add('hidden');
  if (chatInternoTimer) { clearInterval(chatInternoTimer); chatInternoTimer = null; }
  if (secCalendario) secCalendario.classList.add('hidden');
  if (secClientes) secClientes.classList.add('hidden');
  if (secArquivos) secArquivos.classList.add('hidden');
  if (secInspecoes) secInspecoes.classList.add('hidden');
  if (secAdmin) secAdmin.classList.add('hidden');

  if (aba === 'chat') {
    secChat.classList.remove('hidden');
    carregarConversas();
  } else if (aba === 'vitinho') {
    if (secVitinho) secVitinho.classList.remove('hidden');
    if (window.inicializarVitinho) window.inicializarVitinho();
  } else if (aba === 'email') {
    if (secEmail) secEmail.classList.remove('hidden');
    if (window.carregarWebmail) window.carregarWebmail();
  } else if (aba === 'kanban') {
    secKanban.classList.remove('hidden');
    carregarKanban();
  } else if (aba === 'chat-interno') {
    if (secChatInterno) secChatInterno.classList.remove('hidden');
    carregarChatInterno();
  } else if (aba === 'calendario') {
    if (secCalendario) secCalendario.classList.remove('hidden');
    if (window.carregarCalendarioIntegrado) window.carregarCalendarioIntegrado();
  } else if (aba === 'clientes') {
    if (secClientes) secClientes.classList.remove('hidden');
    carregarClientes();
  } else if (aba === 'arquivos') {
    if (secArquivos) secArquivos.classList.remove('hidden');
    if (window.carregarArquivosDell) window.carregarArquivosDell();
  } else if (aba === 'inspecoes') {
    if (secInspecoes) secInspecoes.classList.remove('hidden');
    if (window.carregarInspecoesCampo) window.carregarInspecoesCampo();
  } else if (aba === 'admin') {
    if (secAdmin) secAdmin.classList.remove('hidden');
    carregarDashboardAdmin();
  } else if (aba === 'agenda') {
    if (secAdmin) secAdmin.classList.remove('hidden');
    trocarAbaAdmin('agenda');
  }

  if (window.feather) feather.replace();
}

// ------------------------------------------------------------------------------
// CONVERSAS & CHAT
// ------------------------------------------------------------------------------
function filtrarSetor(setor) {
  if (usuario && usuario.role !== 'admin') {
    setor = usuario.setor_padrao || 'comercial';
  }
  setorFiltro = setor;
  ['todos', 'comercial', 'agendamento', 'tecnico'].forEach(s => {
    const el = document.getElementById(`pill-setor-${s}`);
    if (el) {
      if (s === setor) {
        el.className = 'px-2.5 py-1 rounded-lg bg-white text-[#1d1d1f] font-semibold shadow-xs shrink-0 transition-all';
      } else {
        el.className = 'px-2.5 py-1 rounded-lg text-[#86868b] hover:text-[#1d1d1f] shrink-0 transition-all';
      }
    }
  });
  carregarConversas();
}

function debounceCarregarConversas() {
  clearTimeout(debounceTimeout);
  debounceTimeout = setTimeout(carregarConversas, 300);
}

async function carregarConversas() {
  if (!token) return;

  const busca = document.getElementById('filtro-busca')?.value || '';
  const url = `${API_BASE}/api/conversas?setor=${setorFiltro}&busca=${encodeURIComponent(busca)}`;

  try {
    const res = await fetch(url, {
      headers: { 'Authorization': `Bearer ${token}` }
    });

    if (res.status === 401) {
      realizarLogout();
      return;
    }

    const conversas = await res.json();
    conversasCache = Array.isArray(conversas) ? conversas : [];
    renderizarListaConversas(conversasCache);

    // Se há conversa ativa, sincroniza o cabeçalho caso tenha atualizado
    if (conversaAtivaId) {
      const convAtiva = conversasCache.find(c => c.id === conversaAtivaId);
      if (convAtiva) atualizarCabecalhoChat(convAtiva);
    }
  } catch (err) {
    console.error('Erro ao carregar conversas:', err);
  }
}

function formatarIdentificadorContato(chatId) {
  if (!chatId) return 'Contato WhatsApp';
  const raw = chatId.split('@')[0];
  // Formata telefone brasileiro se contiver DDI 55
  if (raw.startsWith('55') && raw.length >= 12 && raw.length <= 13) {
    const ddd = raw.substring(2, 4);
    const num = raw.substring(4);
    if (num.length === 9) {
      return `+55 (${ddd}) ${num.substring(0, 5)}-${num.substring(5)}`;
    }
    return `+55 (${ddd}) ${num.substring(0, 4)}-${num.substring(4)}`;
  }
  if (chatId.includes('@lid')) {
    return `WhatsApp ID: ${raw}`;
  }
  return raw;
}

function renderizarListaConversas(conversas) {
  const container = document.getElementById('lista-conversas');
  if (!container) return;

  if (conversas.length === 0) {
    container.innerHTML = `
      <div class="p-8 text-center text-xs text-[#86868b]">
        Nenhum atendimento encontrado neste filtro.
      </div>
    `;
    return;
  }

  let html = '';
  conversas.forEach(c => {
    const isAtivo = c.id === conversaAtivaId;
    const itemClass = isAtivo 
      ? 'bg-white shadow-xs border-[#0071e3]/40 ring-2 ring-blue-500/10' 
      : 'bg-transparent hover:bg-white/60 border-transparent';
    const iniciais = extrairIniciais(c.nome_contato || c.chat_id);
    const hora = formatarHora(c.ultima_mensagem_at);
    const naoLidas = parseInt(c.nao_lidas || 0, 10);

    let corSetor = 'text-[#0071e3] bg-blue-50 border-blue-200/60';
    let corAvatar = 'bg-blue-50 text-[#0071e3] border-blue-200/60';
    if (c.setor_atual === 'agendamento') {
      corSetor = 'text-sky-700 bg-sky-50 border-sky-200/60';
      corAvatar = 'bg-sky-50 text-sky-700 border-sky-200/60';
    }
    if (c.setor_atual === 'tecnico') {
      corSetor = 'text-purple-700 bg-purple-50 border-purple-200/60';
      corAvatar = 'bg-purple-50 text-purple-700 border-purple-200/60';
    }

    const nomeExibicao = (c.nome_contato && c.nome_contato !== c.chat_id.split('@')[0])
      ? c.nome_contato
      : formatarIdentificadorContato(c.chat_id);

    html += `
      <div onclick="selecionarConversa('${c.id}')" data-conversa-id="${c.id}"
        class="p-3 my-1 mx-1.5 rounded-2xl cursor-pointer transition-all border flex items-start gap-3 ${itemClass}">
        <div class="w-10 h-10 rounded-2xl ${corAvatar} border flex items-center justify-center font-bold text-xs shrink-0 shadow-xs">
          ${iniciais}
        </div>
        <div class="flex-1 min-w-0">
          <div class="flex items-center justify-between mb-0.5">
            <h4 class="text-xs font-semibold text-[#1d1d1f] truncate">${escapeHTML(nomeExibicao)}</h4>
            <span class="text-[10px] text-[#86868b] shrink-0 font-medium">${hora}</span>
          </div>
          <div class="flex items-center justify-between">
            <p class="text-[11px] text-[#86868b] truncate max-w-[170px]">
              ${escapeHTML(c.ultima_mensagem_preview || 'Nova conversa iniciada')}
            </p>
            ${naoLidas > 0 ? `<span class="px-1.5 py-0.2 rounded-full bg-[#0071e3] text-white text-[10px] font-bold shadow-xs">${naoLidas}</span>` : ''}
          </div>
          <div class="flex items-center gap-1.5 mt-1.5">
            <span class="text-[9px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full border ${corSetor}">
              ${c.setor_atual}
            </span>
            ${c.nome_fantasia ? `<span class="text-[10px] text-slate-500 font-medium truncate max-w-[120px]">🏢 ${escapeHTML(c.nome_fantasia)}</span>` : ''}
          </div>
        </div>
      </div>
    `;
  });

  container.innerHTML = html;
}

function atualizarCabecalhoChat(conv) {
  if (!conv) return;

  const nomeEl = document.getElementById('active-chat-nome');
  const telEl = document.getElementById('active-chat-telefone');
  const empEl = document.getElementById('active-chat-empresa');
  const setorEl = document.getElementById('active-chat-setor-badge');
  const sessaoEl = document.getElementById('active-chat-sessao-badge');
  const avatarEl = document.getElementById('active-chat-avatar');

  const nomeExibicao = (conv.nome_contato && conv.nome_contato !== (conv.chat_id || '').split('@')[0])
    ? conv.nome_contato
    : formatarIdentificadorContato(conv.chat_id);

  if (nomeEl) nomeEl.textContent = nomeExibicao;
  if (telEl) telEl.textContent = formatarIdentificadorContato(conv.chat_id);

  window.conversaAtivaEmpresaId = conv.empresa_id || null;
  const empBtn = document.getElementById('active-chat-empresa-btn');
  const empEditBtn = document.getElementById('active-chat-empresa-editar-btn');

  if (empEl) {
    if (conv.empresa_id && (conv.nome_fantasia || conv.razao_social)) {
      empEl.textContent = conv.nome_fantasia || conv.razao_social;
      empEl.parentElement.classList.add('text-slate-800');
      empEl.parentElement.classList.remove('text-[#0071e3]');
      if (empBtn) empBtn.title = 'Clique para abrir a tela do cliente';
      if (empEditBtn) empEditBtn.classList.remove('hidden');
    } else {
      empEl.textContent = '+ Vincular Empresa';
      empEl.parentElement.classList.remove('text-slate-800');
      empEl.parentElement.classList.add('text-[#0071e3]');
      if (empBtn) empBtn.title = 'Clique para vincular a uma empresa cliente';
      if (empEditBtn) empEditBtn.classList.add('hidden');
    }
  }

  if (setorEl) {
    setorEl.textContent = capitalizar(conv.setor_atual || 'Comercial');
    if (conv.setor_atual === 'agendamento') {
      setorEl.className = 'text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200/60 shrink-0';
    } else if (conv.setor_atual === 'tecnico') {
      setorEl.className = 'text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200/60 shrink-0';
    } else {
      setorEl.className = 'text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-blue-50 text-[#0071e3] border border-blue-200/60 shrink-0';
    }
  }

  if (sessaoEl) {
    const mapaSessao = {
      sessao_agendamento: 'Sessão Agendamento (+55 11 3567-8031)',
      sessao_comercial: 'Sessão Comercial (+55 11 99136-2492)',
      sessao_tecnico: 'Sessão Técnico (+55 11 99317-1657)'
    };
    sessaoEl.textContent = mapaSessao[conv.sessao_waha] || conv.sessao_waha || 'WhatsApp Ativo';
    sessaoEl.classList.remove('hidden');
  }

  if (avatarEl) {
    avatarEl.textContent = extrairIniciais(nomeExibicao);
    if (conv.setor_atual === 'agendamento') {
      avatarEl.className = 'w-10 h-10 rounded-2xl bg-gradient-to-tr from-sky-500 to-cyan-400 flex items-center justify-center font-bold text-white text-xs shadow-xs shrink-0 tracking-wider';
    } else if (conv.setor_atual === 'tecnico') {
      avatarEl.className = 'w-10 h-10 rounded-2xl bg-gradient-to-tr from-purple-600 to-indigo-500 flex items-center justify-center font-bold text-white text-xs shadow-xs shrink-0 tracking-wider';
    } else {
      avatarEl.className = 'w-10 h-10 rounded-2xl bg-gradient-to-tr from-[#0071e3] to-sky-400 flex items-center justify-center font-bold text-white text-xs shadow-xs shrink-0 tracking-wider';
    }
  }
}

async function selecionarConversa(id) {
  if (!id) return;
  conversaAtivaId = id;

  const emptyState = document.getElementById('chat-empty-state');
  const activeState = document.getElementById('chat-active-state');
  if (emptyState) emptyState.classList.add('hidden');
  if (activeState) {
    activeState.classList.remove('hidden');
    activeState.classList.add('flex');
  }

  // Atualiza classe ativa nos cards da lista sem recarregar o DOM
  document.querySelectorAll('#lista-conversas [data-conversa-id]').forEach(el => {
    const isAtivo = el.getAttribute('data-conversa-id') === id;
    if (isAtivo) {
      el.className = 'p-3 my-1 mx-1.5 rounded-2xl cursor-pointer transition-all border flex items-start gap-3 bg-white shadow-xs border-[#0071e3]/40 ring-2 ring-blue-500/10';
    } else {
      el.className = 'p-3 my-1 mx-1.5 rounded-2xl cursor-pointer transition-all border flex items-start gap-3 bg-transparent hover:bg-white/60 border-transparent';
    }
  });

  // Localiza conversa no cache ou busca na API
  let conv = (conversasCache || []).find(c => c.id === id);
  if (!conv) {
    try {
      const res = await fetch(`${API_BASE}/api/conversas?setor=todos`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        conversasCache = await res.json();
        conv = (conversasCache || []).find(c => c.id === id);
      }
    } catch (e) {
      console.warn('Erro ao atualizar cache de conversas:', e);
    }
  }

  if (conv) {
    atualizarCabecalhoChat(conv);
  }

  // Mobile: Alterna visualização Split-View (Esconde lista lateral e exibe o chat)
  const sidebar = document.getElementById('chat-sidebar');
  const chatContent = document.getElementById('chat-content');
  if (sidebar && chatContent && window.innerWidth < 768) {
    sidebar.classList.add('hidden');
    sidebar.classList.remove('flex');
    chatContent.classList.remove('hidden');
    chatContent.classList.add('flex');
  }

  // Inicia skeleton rápido antes de carregar as mensagens
  const container = document.getElementById('mensagens-container');
  if (container) {
    container.innerHTML = `
      <div class="h-full flex items-center justify-center p-8 text-center text-xs text-[#86868b]">
        <div class="flex items-center gap-2">
          <i data-feather="loader" class="w-4 h-4 animate-spin text-[#0071e3]"></i>
          <span>Carregando mensagens em tempo real...</span>
        </div>
      </div>
    `;
    if (window.feather) feather.replace();
  }

  // Polling de mensagens da conversa ativa
  if (mensagensPolling) clearInterval(mensagensPolling);
  await carregarMensagens(id, true);
  mensagensPolling = setInterval(() => carregarMensagens(id, false), 2500);

  if (window.feather) feather.replace();
}

function fecharConversaMobile() {
  conversaAtivaId = null;
  if (mensagensPolling) clearInterval(mensagensPolling);

  const sidebar = document.getElementById('chat-sidebar');
  const chatContent = document.getElementById('chat-content');
  if (sidebar && chatContent) {
    sidebar.classList.remove('hidden');
    sidebar.classList.add('flex');
    chatContent.classList.add('hidden');
    chatContent.classList.remove('flex');
  }

  document.getElementById('chat-empty-state').classList.remove('hidden');
  document.getElementById('chat-active-state').classList.add('hidden');
  carregarConversas();
  if (window.feather) feather.replace();
}

async function carregarMensagens(conversaId, forcarScrollBottom = false) {
  if (!token || conversaId !== conversaAtivaId) return;

  try {
    const res = await fetch(`${API_BASE}/api/conversas/${conversaId}/mensagens`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });

    if (!res.ok) return;

    const mensagens = await res.json();
    window.mensagensAtivasCache = Array.isArray(mensagens) ? mensagens : [];
    renderizarMensagens(mensagens, forcarScrollBottom);
  } catch (err) {
    console.error('Erro ao carregar mensagens:', err);
  }
}

function formatarDataDivisor(dateStr) {
  if (!dateStr) return 'Hoje';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return 'Hoje';

  const hoje = new Date();
  const ontem = new Date();
  ontem.setDate(hoje.getDate() - 1);

  if (d.toDateString() === hoje.toDateString()) return 'Hoje';
  if (d.toDateString() === ontem.toDateString()) return 'Ontem';

  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });
}

// Variáveis Globais de Mídia (Anexos & Áudio)
let anexoPendente = null;
let mediaRecorder = null;
let audioChunks = [];
let recordingStartTime = null;
let recordingTimer = null;

function renderizarCardAudio(m, isOut) {
  const audioId = `audio-${m.id || Math.random().toString(36).substring(7)}`;
  const bgButton = isOut ? 'bg-white/20 hover:bg-white/30 text-white' : 'bg-blue-50 hover:bg-blue-100 text-[#0071e3]';
  const barBg = isOut ? 'bg-white/30' : 'bg-slate-200';
  const progBg = isOut ? 'bg-white' : 'bg-[#0071e3]';
  const subText = isOut ? 'text-white/70' : 'text-[#86868b]';

  return `
    <div class="flex items-center gap-3 p-2.5 rounded-2xl ${isOut ? 'bg-white/10' : 'bg-slate-50 border border-slate-200/80'} my-1 min-w-[220px] max-w-xs">
      <button type="button" onclick="toggleAudioPlay('${audioId}', this)" 
        class="w-9 h-9 rounded-full ${bgButton} flex items-center justify-center transition shrink-0 active:scale-95 shadow-2xs">
        <i data-feather="play" class="w-4 h-4 ml-0.5"></i>
      </button>
      <div class="flex-1 min-w-0">
        <div class="h-1.5 w-full ${barBg} rounded-full overflow-hidden relative cursor-pointer" onclick="seekAudio('${audioId}', event, this)">
          <div id="${audioId}-progress" class="h-full ${progBg} rounded-full w-0 transition-all"></div>
        </div>
        <div class="flex items-center justify-between text-[10px] ${subText} mt-1 font-mono">
          <span id="${audioId}-time">00:00</span>
          <span>Mensagem de voz</span>
        </div>
      </div>
      ${m.midia_url ? `<audio id="${audioId}" src="${m.midia_url}" ontimeupdate="atualizarAudioProgresso('${audioId}')" onended="finalizarAudioPlay('${audioId}')" preload="metadata" class="hidden"></audio>` : ''}
    </div>
  `;
}

function renderizarCardMidia(m, isOut) {
  if (m.tipo === 'audio' || (m.conteudo && m.conteudo.includes('[Mensagem de Voz]'))) {
    return renderizarCardAudio(m, isOut);
  }

  const bg = isOut ? 'bg-white/10 border-white/20 text-white' : 'bg-slate-50 border-slate-200/80 text-[#1d1d1f]';
  const subText = isOut ? 'text-white/70' : 'text-[#86868b]';
  const iconBg = isOut ? 'bg-white/20 text-white' : 'bg-blue-50 text-[#0071e3]';
  const isImage = m.tipo === 'imagem';

  return `
    <div class="flex items-center gap-2.5 p-2 rounded-xl border ${bg} my-1">
      <div class="w-8 h-8 rounded-lg ${iconBg} flex items-center justify-center shrink-0">
        <i data-feather="${isImage ? 'image' : 'file-text'}" class="w-4 h-4"></i>
      </div>
      <div class="flex-1 min-w-0">
        <div class="text-xs font-semibold truncate">${escapeHTML(m.conteudo || 'Arquivo recebido')}</div>
        <div class="text-[10px] ${subText}">Anexo do WhatsApp</div>
      </div>
      ${m.midia_url ? `
        <a href="${m.midia_url}" target="_blank" class="p-1.5 rounded-lg ${isOut ? 'hover:bg-white/20' : 'hover:bg-slate-200'} transition">
          <i data-feather="download" class="w-3.5 h-3.5"></i>
        </a>
      ` : ''}
    </div>
  `;
}

function renderizarMensagens(mensagens, forcarScrollBottom = false) {
  const container = document.getElementById('mensagens-container');
  if (!container) return;

  const isAtBottom = forcarScrollBottom || (container.scrollHeight - container.scrollTop <= container.clientHeight + 140);

  if (!mensagens || mensagens.length === 0) {
    container.innerHTML = `
      <div class="h-full flex flex-col items-center justify-center p-8 text-center">
        <div class="w-12 h-12 rounded-2xl bg-white border border-[#e5e5ea] flex items-center justify-center text-[#86868b] mb-3 shadow-2xs">
          <i data-feather="message-square" class="w-6 h-6 text-[#0071e3]"></i>
        </div>
        <p class="text-xs font-semibold text-[#1d1d1f]">Inicie o atendimento</p>
        <p class="text-[11px] text-[#86868b] mt-0.5 max-w-xs">
          Nenhuma mensagem nesta conversa ainda. Envie uma resposta abaixo para iniciar o contato com o cliente.
        </p>
      </div>
    `;
    if (window.feather) feather.replace();
    return;
  }

  let html = '';
  let lastDateKey = null;

  mensagens.forEach(m => {
    if (m.direcao === 'system' && m.tipo === 'handoff_contexto') {
      const meta = m.meta_handoff || {};
      const nomesSetor = {
        comercial: 'Comercial',
        agendamento: 'Agendamento',
        tecnico: 'Técnico SST'
      };
      const origemLabel = nomesSetor[meta.setor_origem] || meta.setor_origem || 'Origem';
      const destinoLabel = nomesSetor[meta.setor_destino] || meta.setor_destino || 'Destino';
      const modoLabel =
        meta.modo_historico === 'nenhum'
          ? 'Histórico anterior oculto (somente resumo)'
          : meta.modo_historico === 'seletivo'
          ? `Histórico seletivo (${meta.ocultas_count || 0} msg(s) anteriores ocultadas)`
          : 'Histórico completo liberado';
      const notaHtml = m.conteudo
        ? `<p class="text-xs text-[#1d1d1f] mt-1.5 leading-relaxed whitespace-pre-wrap">${escapeHTML(m.conteudo)}</p>`
        : '';
      const horaHandoff = m.created_at
        ? new Date(m.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
        : '';

      html += `
        <div class="my-3 flex justify-center">
          <div class="w-full max-w-lg rounded-2xl bg-[#fbfbfd] border border-[#0071e3]/25 shadow-[0_2px_10px_rgba(0,113,227,0.06)] px-4 py-3">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 text-[#0071e3] text-[10px] font-bold uppercase tracking-wider">
                  Passagem Interna
                </span>
                <span class="text-[11px] font-semibold text-[#1d1d1f]">${escapeHTML(origemLabel)} → ${escapeHTML(destinoLabel)}</span>
              </div>
              <span class="text-[10px] text-[#86868b]">${escapeHTML(horaHandoff)}</span>
            </div>
            ${notaHtml}
            <div class="mt-2 pt-2 border-t border-[#e5e5ea]/70 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#86868b]">
              <span>Por <strong>${escapeHTML(m.operador_nome || 'Equipe')}</strong> • ${escapeHTML(modoLabel)}</span>
              <span class="font-medium text-[#0071e3]">Não enviado ao cliente</span>
            </div>
          </div>
        </div>
      `;
      return;
    }

    const dataMsg = new Date(m.created_at);
    const dateKey = isNaN(dataMsg.getTime()) ? '' : dataMsg.toISOString().split('T')[0];

    // Divisor de Data estilo WhatsApp / Apple HIG
    if (dateKey && dateKey !== lastDateKey) {
      lastDateKey = dateKey;
      html += `
        <div class="flex justify-center my-3.5 sticky top-2 z-10 pointer-events-none">
          <span class="px-3.5 py-1 bg-white/90 backdrop-blur-md border border-[#e5e5ea] text-[#86868b] text-[11px] font-semibold rounded-full shadow-2xs pointer-events-auto">
            ${formatarDataDivisor(m.created_at)}
          </span>
        </div>
      `;
    }

    const isOut = m.direcao === 'outbound';
    const hora = formatarHora(m.created_at);
    const isMidia = m.tipo === 'documento' || m.tipo === 'imagem' || m.tipo === 'audio' || (m.conteudo && (m.conteudo.includes('[Mídia / Anexo]') || m.conteudo.includes('[Arquivo:') || m.conteudo.includes('[Mensagem de Voz]')));

    if (isOut) {
      // Bolha Enviada (Operador VitaCare ou Dispositivo WhatsApp)
      html += `
        <div class="flex justify-end mb-2 group">
          <div class="max-w-[85%] sm:max-w-[70%] bg-[#0071e3] text-white rounded-2xl rounded-tr-xs px-3.5 py-2.5 shadow-sm shadow-blue-500/10">
            ${m.operador_nome ? `
              <div class="text-[10px] font-semibold text-white/80 mb-0.5 flex items-center gap-1">
                <span>👤 ${escapeHTML(m.operador_nome)}</span>
              </div>
            ` : ''}
            
            ${isMidia ? renderizarCardMidia(m, true) : `
              <div class="text-[13px] leading-relaxed whitespace-pre-wrap select-text text-white break-words">${escapeHTML(m.conteudo)}</div>
            `}
            
            <div class="text-[10px] text-white/80 font-medium mt-1 flex items-center justify-end gap-1">
              <span>${hora}</span>
              <svg class="w-3.5 h-3.5 text-sky-200 inline shrink-0" viewBox="0 0 16 15" fill="none">
                <path d="M15.01 3.316l-7.79 8.01a.75.75 0 01-1.077 0L2.99 8.173a.75.75 0 111.08-1.042l2.613 2.708 7.25-7.46a.75.75 0 011.077.937z" fill="currentColor"/>
                <path d="M12.01 3.316l-7.79 8.01a.75.75 0 01-1.077 0L.09 8.173a.75.75 0 111.08-1.042l2.613 2.708 7.25-7.46a.75.75 0 011.077.937z" fill="currentColor"/>
              </svg>
            </div>
          </div>
        </div>
      `;
    } else {
      // Bolha Recebida (Cliente / Paciente / RH)
      html += `
        <div class="flex justify-start mb-2 group">
          <div class="max-w-[85%] sm:max-w-[70%] bg-white border border-[#e5e5ea] text-[#1d1d1f] rounded-2xl rounded-tl-xs px-3.5 py-2.5 shadow-2xs">
            ${isMidia ? renderizarCardMidia(m, false) : `
              <div class="text-[13px] leading-relaxed whitespace-pre-wrap select-text text-[#1d1d1f] break-words">${escapeHTML(m.conteudo)}</div>
            `}
            
            <div class="text-[10px] text-[#86868b] font-medium mt-1 flex items-center justify-end gap-1">
              <span>${hora}</span>
            </div>
          </div>
        </div>
      `;
    }
  });

  container.innerHTML = html;
  if (window.feather) feather.replace();

  if (isAtBottom) {
    container.scrollTop = container.scrollHeight;
  }
}

// ------------------------------------------------------------------------------
// CONTROLE DE ÁUDIO (Play/Pause e Barra de Progresso)
// ------------------------------------------------------------------------------
function toggleAudioPlay(audioId, btnEl) {
  const audio = document.getElementById(audioId);
  if (!audio) return;

  if (audio.paused) {
    document.querySelectorAll('audio').forEach(a => {
      if (a.id !== audioId && !a.paused) {
        a.pause();
        const otherBtn = document.querySelector(`button[onclick*="${a.id}"]`);
        if (otherBtn) otherBtn.innerHTML = '<i data-feather="play" class="w-4 h-4 ml-0.5"></i>';
      }
    });
    audio.play();
    btnEl.innerHTML = '<i data-feather="pause" class="w-4 h-4"></i>';
  } else {
    audio.pause();
    btnEl.innerHTML = '<i data-feather="play" class="w-4 h-4 ml-0.5"></i>';
  }
  if (window.feather) feather.replace();
}

function atualizarAudioProgresso(audioId) {
  const audio = document.getElementById(audioId);
  if (!audio) return;
  const prog = document.getElementById(`${audioId}-progress`);
  const timeEl = document.getElementById(`${audioId}-time`);
  if (prog && audio.duration) {
    const pct = (audio.currentTime / audio.duration) * 100;
    prog.style.width = `${pct}%`;
  }
  if (timeEl) {
    const cur = Math.floor(audio.currentTime);
    const m = String(Math.floor(cur / 60)).padStart(2, '0');
    const s = String(cur % 60).padStart(2, '0');
    timeEl.textContent = `${m}:${s}`;
  }
}

function finalizarAudioPlay(audioId) {
  const btn = document.querySelector(`button[onclick*="${audioId}"]`);
  if (btn) btn.innerHTML = '<i data-feather="play" class="w-4 h-4 ml-0.5"></i>';
  const prog = document.getElementById(`${audioId}-progress`);
  if (prog) prog.style.width = '0%';
  if (window.feather) feather.replace();
}

function seekAudio(audioId, event, barEl) {
  const audio = document.getElementById(audioId);
  if (!audio || !audio.duration) return;
  const rect = barEl.getBoundingClientRect();
  const clickX = event.clientX - rect.left;
  const pct = Math.max(0, Math.min(1, clickX / rect.width));
  audio.currentTime = pct * audio.duration;
}

// ------------------------------------------------------------------------------
// CONTROLE DE ANEXOS & ARQUIVOS
// ------------------------------------------------------------------------------
function tratarSelecaoArquivo(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;

  if (file.size > 25 * 1024 * 1024) {
    alert('O arquivo selecionado excede o limite máximo de 25 MB.');
    event.target.value = '';
    return;
  }

  const reader = new FileReader();
  reader.onload = function(e) {
    const base64Data = e.target.result.split(',')[1];
    anexoPendente = {
      fileBase64: base64Data,
      filename: file.name,
      mimetype: file.type || 'application/octet-stream',
      size: file.size
    };

    const previewEl = document.getElementById('chat-anexo-preview');
    const nomeEl = document.getElementById('chat-anexo-nome');
    const tamEl = document.getElementById('chat-anexo-tamanho');
    if (previewEl && nomeEl && tamEl) {
      nomeEl.textContent = file.name;
      tamEl.textContent = `(${formatarBytes(file.size)})`;
      previewEl.classList.remove('hidden');
      previewEl.classList.add('flex');
    }
    atualizarBotoesEnvio();
    if (window.feather) feather.replace();
  };
  reader.readAsDataURL(file);
}

function cancelarAnexo() {
  anexoPendente = null;
  const input = document.getElementById('chat-file-input');
  if (input) input.value = '';
  const previewEl = document.getElementById('chat-anexo-preview');
  if (previewEl) {
    previewEl.classList.add('hidden');
    previewEl.classList.remove('flex');
  }
  atualizarBotoesEnvio();
}

function formatarBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

// ------------------------------------------------------------------------------
// GRAVAÇÃO DE ÁUDIO VIA NAVEGADOR (MediaRecorder)
// ------------------------------------------------------------------------------
async function iniciarGravacaoAudio() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioChunks = [];
    mediaRecorder = new MediaRecorder(stream);

    mediaRecorder.ondataavailable = e => {
      if (e.data && e.data.size > 0) audioChunks.push(e.data);
    };

    mediaRecorder.start();
    recordingStartTime = Date.now();

    const sendForm = document.getElementById('chat-send-form');
    const recordingBar = document.getElementById('chat-recording-bar');
    if (sendForm) sendForm.classList.add('hidden');
    if (recordingBar) {
      recordingBar.classList.remove('hidden');
      recordingBar.classList.add('flex');
    }

    recordingTimer = setInterval(() => {
      const elapsedSec = Math.floor((Date.now() - recordingStartTime) / 1000);
      const m = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
      const s = String(elapsedSec % 60).padStart(2, '0');
      const timerEl = document.getElementById('chat-recording-timer');
      if (timerEl) timerEl.textContent = `${m}:${s}`;
    }, 500);

    if (window.feather) feather.replace();
  } catch (err) {
    console.error('Erro ao acessar microfone:', err);
    alert('Permissão de microfone necessária para gravar mensagem de voz. Habilite o microfone no navegador.');
  }
}

function pararStreamMicrofone() {
  if (mediaRecorder && mediaRecorder.stream) {
    mediaRecorder.stream.getTracks().forEach(track => track.stop());
  }
  if (recordingTimer) clearInterval(recordingTimer);
  recordingTimer = null;

  const sendForm = document.getElementById('chat-send-form');
  const recordingBar = document.getElementById('chat-recording-bar');
  if (sendForm) sendForm.classList.remove('hidden');
  if (recordingBar) {
    recordingBar.classList.add('hidden');
    recordingBar.classList.remove('flex');
  }
}

function cancelarGravacaoAudio() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
  }
  audioChunks = [];
  pararStreamMicrofone();
}

async function finalizarEEnviarAudio() {
  if (!mediaRecorder || mediaRecorder.state === 'inactive') return;
  if (!conversaAtivaId || !token) {
    cancelarGravacaoAudio();
    return;
  }

  mediaRecorder.onstop = async () => {
    const audioBlob = new Blob(audioChunks, { type: 'audio/ogg; codecs=opus' });
    pararStreamMicrofone();

    const reader = new FileReader();
    reader.onload = async function(e) {
      const base64Data = e.target.result.split(',')[1];
      try {
        const res = await fetch(`${API_BASE}/api/conversas/${conversaAtivaId}/audio`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({
            audioBase64: base64Data,
            mimetype: 'audio/ogg; codecs=opus'
          }),
        });

        if (res.ok) {
          await carregarMensagens(conversaAtivaId, true);
          carregarConversas();
        } else {
          alert('Erro ao enviar mensagem de voz pelo WhatsApp.');
        }
      } catch (err) {
        console.error('Erro ao enviar áudio:', err);
      }
    };
    reader.readAsDataURL(audioBlob);
  };

  mediaRecorder.stop();
}

// ------------------------------------------------------------------------------
// INPUT DE TEXTO E TOGGLE MIC / SEND
// ------------------------------------------------------------------------------
function autoResizeInput(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 120) + 'px';
}

function tratarInputTexto(el) {
  autoResizeInput(el);
  atualizarBotoesEnvio();
}

function atualizarBotoesEnvio() {
  const input = document.getElementById('chat-input-text');
  const micBtn = document.getElementById('chat-mic-btn');
  const sendBtn = document.getElementById('chat-send-btn');
  if (!micBtn || !sendBtn) return;

  const temTexto = input && input.value.trim().length > 0;
  const temAnexo = !!anexoPendente;

  if (temTexto || temAnexo) {
    micBtn.classList.add('hidden');
    micBtn.classList.remove('flex');
    sendBtn.classList.remove('hidden');
    sendBtn.classList.add('flex');
  } else {
    sendBtn.classList.add('hidden');
    sendBtn.classList.remove('flex');
    micBtn.classList.remove('hidden');
    micBtn.classList.add('flex');
  }
}

function alternarRespostasRapidas() {
  const pop = document.getElementById('popover-respostas-rapidas');
  if (pop) pop.classList.toggle('hidden');
}

function fecharRespostasRapidas() {
  const pop = document.getElementById('popover-respostas-rapidas');
  if (pop) pop.classList.add('hidden');
}

function inserirRespostaRapida(texto) {
  const input = document.getElementById('chat-input-text');
  if (input) {
    input.value = texto;
    input.focus();
    autoResizeInput(input);
    atualizarBotoesEnvio();
  }
  fecharRespostasRapidas();
}

function tratarKeyDownChat(e) {
  const input = document.getElementById('chat-input-text');
  if (input) autoResizeInput(input);

  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    tratarEnvioMensagem(e);
  }
}

async function tratarEnvioMensagem(e) {
  if (e) e.preventDefault();
  if (!conversaAtivaId || !token) return;

  const input = document.getElementById('chat-input-text');
  const texto = (input ? input.value : '').trim();

  if (!texto && !anexoPendente) return;

  // 1. Envio de Arquivo / Anexo
  if (anexoPendente) {
    const anexo = anexoPendente;
    cancelarAnexo();
    if (input) {
      input.value = '';
      autoResizeInput(input);
    }
    atualizarBotoesEnvio();

    try {
      const res = await fetch(`${API_BASE}/api/conversas/${conversaAtivaId}/anexo`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          fileBase64: anexo.fileBase64,
          filename: anexo.filename,
          mimetype: anexo.mimetype,
          caption: texto
        }),
      });

      if (res.ok) {
        await carregarMensagens(conversaAtivaId, true);
        carregarConversas();
      } else {
        const errData = await res.json().catch(() => ({}));
        alert(`Não foi possível enviar anexo: ${errData.error || 'Erro no servidor'}`);
      }
    } catch (err) {
      console.error('Erro ao enviar anexo:', err);
    }
    return;
  }

  // 2. Envio de Texto Padrão
  input.value = '';
  autoResizeInput(input);
  atualizarBotoesEnvio();
  fecharRespostasRapidas();

  // Optimistic UI imediata
  const container = document.getElementById('mensagens-container');
  if (container) {
    const hora = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const tempHtml = `
      <div class="flex justify-end mb-2 group opacity-85" id="msg-temp-sending">
        <div class="max-w-[85%] sm:max-w-[70%] bg-[#0071e3] text-white rounded-2xl rounded-tr-xs px-3.5 py-2.5 shadow-sm shadow-blue-500/10">
          <div class="text-[10px] font-semibold text-white/80 mb-0.5 flex items-center gap-1">
            <span>👤 ${escapeHTML((usuario && usuario.nome) || 'Você')}</span>
          </div>
          <div class="text-[13px] leading-relaxed whitespace-pre-wrap select-text text-white break-words">${escapeHTML(texto)}</div>
          <div class="text-[10px] text-white/80 font-medium mt-1 flex items-center justify-end gap-1">
            <span>${hora}</span>
            <i data-feather="clock" class="w-2.5 h-2.5 inline animate-pulse"></i>
          </div>
        </div>
      </div>
    `;
    container.insertAdjacentHTML('beforeend', tempHtml);
    container.scrollTop = container.scrollHeight;
    if (window.feather) feather.replace();
  }

  try {
    const res = await fetch(`${API_BASE}/api/conversas/${conversaAtivaId}/mensagens`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ texto }),
    });

    if (res.ok) {
      await carregarMensagens(conversaAtivaId, true);
      carregarConversas();
    } else {
      const errData = await res.json().catch(() => ({}));
      alert(`Não foi possível enviar: ${errData.error || 'Erro no servidor'}`);
    }
  } catch (err) {
    console.error('Erro ao enviar mensagem:', err);
  }
}

// ------------------------------------------------------------------------------
// MODAL: TRANSFERÊNCIA DE SETOR COM HISTÓRICO SELETIVO [VTC-ROUTING-01] (UUID)
// ------------------------------------------------------------------------------
function abrirModalTransferir() {
  const modal = document.getElementById('modal-transferir');
  if (!modal) return;

  const radioSeletivo = document.querySelector('input[name="modo-historico"][value="seletivo"]');
  if (radioSeletivo) radioSeletivo.checked = true;

  const notaInput = document.getElementById('input-nota-transfer');
  if (notaInput) notaInput.value = '';

  renderizarListaMensagensTransfer();
  atualizarModoTransferencia();

  modal.classList.remove('hidden');
  if (window.feather) feather.replace();
}

function fecharModalTransferir() {
  const modal = document.getElementById('modal-transferir');
  if (modal) modal.classList.add('hidden');
}

function renderizarListaMensagensTransfer() {
  const lista = document.getElementById('lista-mensagens-transfer');
  if (!lista) return;

  const msgsReais = (window.mensagensAtivasCache || []).filter(
    (m) => m && m.direcao !== 'system' && m.id && !String(m.id).startsWith('handoff-')
  );

  if (msgsReais.length === 0) {
    lista.innerHTML = `<div class="p-4 text-center text-[11px] text-[#86868b]">Nenhuma mensagem anterior disponível nesta conversa.</div>`;
    atualizarContadorTransfer();
    return;
  }

  const startUltimas5 = Math.max(0, msgsReais.length - 5);
  lista.innerHTML = msgsReais
    .map((m, idx) => {
      const checked = idx >= startUltimas5 ? 'checked' : '';
      const remetente = m.direcao === 'inbound' ? 'Cliente' : (m.operador_nome || 'VitaCare');
      const badgeCls = m.direcao === 'inbound'
        ? 'bg-[#ebebed] text-[#1d1d1f]'
        : 'bg-blue-50 text-[#0071e3]';
      const hora = m.created_at
        ? new Date(m.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
        : '';
      const textoPreview = (m.conteudo || (m.midia_url ? `[Mídia: ${m.tipo || 'anexo'}]` : '[Mensagem]')).slice(0, 140);

      return `
        <label class="flex items-start gap-2.5 p-2.5 hover:bg-white cursor-pointer transition">
          <input type="checkbox" class="chk-msg-transfer mt-0.5 rounded border-[#d1d1d6] text-[#0071e3] focus:ring-[#0071e3]"
            value="${escapeHTML(String(m.id))}" ${checked} onchange="atualizarContadorTransfer()">
          <div class="min-w-0 flex-1">
            <div class="flex items-center justify-between gap-2">
              <span class="px-1.5 py-0.5 rounded text-[10px] font-semibold ${badgeCls}">${escapeHTML(remetente)}</span>
              <span class="text-[10px] text-[#86868b]">${escapeHTML(hora)}</span>
            </div>
            <p class="text-[11px] text-[#1d1d1f] mt-1 line-clamp-2 break-words">${escapeHTML(textoPreview)}</p>
          </div>
        </label>
      `;
    })
    .join('');

  lista.scrollTop = lista.scrollHeight;
  atualizarContadorTransfer();
}

function atualizarModoTransferencia() {
  const modo = document.querySelector('input[name="modo-historico"]:checked')?.value || 'seletivo';
  const box = document.getElementById('box-selecao-mensagens');
  if (box) {
    box.classList.toggle('hidden', modo !== 'seletivo');
  }
}

function selecionarMensagensTransfer(acao) {
  const checks = Array.from(document.querySelectorAll('.chk-msg-transfer'));
  if (acao === 'todas') {
    checks.forEach((c) => { c.checked = true; });
  } else if (acao === 'nenhuma') {
    checks.forEach((c) => { c.checked = false; });
  } else if (acao === 'ultimas5') {
    const start = Math.max(0, checks.length - 5);
    checks.forEach((c, idx) => { c.checked = idx >= start; });
  }
  atualizarContadorTransfer();
}

function atualizarContadorTransfer() {
  const el = document.getElementById('contador-msgs-transfer');
  if (!el) return;
  const total = document.querySelectorAll('.chk-msg-transfer').length;
  const marcadas = document.querySelectorAll('.chk-msg-transfer:checked').length;
  el.textContent = `${marcadas} de ${total} mensagem(ns) selecionada(s)`;
}

async function tratarSubmitTransferir(e) {
  e.preventDefault();
  if (!conversaAtivaId || !token) return;

  const novoSetor = document.getElementById('select-novo-setor').value;
  const modoHistorico = document.querySelector('input[name="modo-historico"]:checked')?.value || 'seletivo';
  const notaInterna = (document.getElementById('input-nota-transfer')?.value || '').trim();
  const mensagensLiberadasIds = modoHistorico === 'seletivo'
    ? Array.from(document.querySelectorAll('.chk-msg-transfer:checked')).map((c) => String(c.value).trim())
    : [];

  const btn = document.getElementById('btn-confirmar-transfer');
  if (btn) btn.disabled = true;

  try {
    const res = await fetch(`${API_BASE}/api/conversas/${conversaAtivaId}/transferir-seletivo`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({
        setor_destino: novoSetor,
        modo_historico: modoHistorico,
        mensagens_liberadas_ids: mensagensLiberadasIds,
        nota_interna: notaInterna
      }),
    });

    if (res.ok) {
      fecharModalTransferir();
      if (usuario && usuario.role !== 'admin' && novoSetor !== usuario.setor_padrao) {
        conversaAtivaId = null;
        window.mensagensAtivasCache = [];
      } else if (conversaAtivaId) {
        carregarMensagens(conversaAtivaId, true);
      }
      carregarConversas();
    } else {
      const errData = await res.json().catch(() => ({}));
      alert(errData.error || 'Não foi possível transferir a conversa.');
    }
  } catch (err) {
    console.error('Erro ao transferir setor:', err);
    alert('Erro de conexão ao transferir setor.');
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ------------------------------------------------------------------------------
// KANBAN & DEMANDAS
// ------------------------------------------------------------------------------
function filtrarKanbanSetor(setor) {
  if (usuario && usuario.role !== 'admin') {
    setor = usuario.setor_padrao || 'comercial';
  }
  kanbanSetorFiltro = setor;
  ['todos', 'comercial', 'agendamento', 'tecnico'].forEach(s => {
    // Desktop
    const el = document.getElementById(`kfilter-${s}`);
    if (el) {
      if (s === setor) {
        el.className = 'px-3.5 py-1.5 rounded-xl bg-white text-[#1d1d1f] font-semibold text-xs shadow-xs transition-all';
      } else {
        el.className = 'px-3.5 py-1.5 rounded-xl text-[#86868b] hover:text-[#1d1d1f] hover:bg-white/50 text-xs font-medium transition-all';
      }
    }
    // Mobile
    const elMobile = document.getElementById(`kfilter-mobile-${s}`);
    if (elMobile) {
      if (s === setor) {
        elMobile.className = 'flex-1 py-1 px-2 rounded-lg bg-white text-[#1d1d1f] font-semibold text-[11px] shadow-xs text-center transition-all';
      } else {
        elMobile.className = 'flex-1 py-1 px-2 rounded-lg text-[#86868b] text-[11px] font-medium text-center transition-all';
      }
    }
  });
  carregarKanban();
}

let kanbanColunas = [
  { id: 1, slug: 'triagem', titulo: 'Triagem / Novas', cor: 'amber', ordem: 1, is_conclusao: false, ativo: true },
  { id: 2, slug: 'em_agendamento', titulo: 'Em Agendamento', cor: 'blue', ordem: 2, is_conclusao: false, ativo: true },
  { id: 3, slug: 'aguardando_exame', titulo: 'Aguardando Exame / Laudo', cor: 'sky', ordem: 3, is_conclusao: false, ativo: true },
  { id: 4, slug: 'concluido', titulo: 'Concluído', cor: 'emerald', ordem: 4, is_conclusao: true, ativo: true }
];

const KANBAN_CORES_MAP = {
  amber:   { text: 'text-amber-700',   dot: 'bg-amber-500',   badge: 'bg-amber-50 text-amber-800 border-amber-200/80' },
  orange:  { text: 'text-orange-700',  dot: 'bg-orange-500',  badge: 'bg-orange-50 text-orange-800 border-orange-200/80' },
  blue:    { text: 'text-[#0071e3]',   dot: 'bg-[#0071e3]',   badge: 'bg-blue-50 text-[#0071e3] border-blue-200/80' },
  sky:     { text: 'text-sky-700',     dot: 'bg-sky-500',     badge: 'bg-sky-50 text-sky-800 border-sky-200/80' },
  violet:  { text: 'text-violet-700',  dot: 'bg-violet-500',  badge: 'bg-violet-50 text-violet-800 border-violet-200/80' },
  rose:    { text: 'text-rose-700',    dot: 'bg-rose-500',    badge: 'bg-rose-50 text-rose-800 border-rose-200/80' },
  emerald: { text: 'text-emerald-700', dot: 'bg-emerald-500', badge: 'bg-emerald-50 text-emerald-800 border-emerald-200/80' },
  slate:   { text: 'text-slate-700',   dot: 'bg-slate-500',   badge: 'bg-slate-100 text-slate-700 border-slate-200' }
};

function obterEstiloCorKanban(cor) {
  return KANBAN_CORES_MAP[cor] || KANBAN_CORES_MAP.amber;
}

async function carregarColunasKanban() {
  if (!token) return kanbanColunas;
  try {
    const res = await fetch(`${API_BASE}/api/kanban/colunas`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (res.ok) {
      const cols = await res.json();
      if (Array.isArray(cols) && cols.length > 0) {
        kanbanColunas = cols;
      }
    }
  } catch (err) {
    console.error('Erro ao carregar colunas do Kanban:', err);
  }
  popularSelectColunasKanban();
  return kanbanColunas;
}

function popularSelectColunasKanban() {
  const sel = document.getElementById('detalhe-coluna');
  if (!sel) return;
  const valorAtual = sel.value;
  sel.innerHTML = kanbanColunas.map(c =>
    `<option value="${escapeHTML(c.slug)}">${escapeHTML(c.titulo)}</option>`
  ).join('');
  if (valorAtual && kanbanColunas.some(c => c.slug === valorAtual)) {
    sel.value = valorAtual;
  }
}

let kanbanDemandasCache = [];
let kanbanBuscaTermo = '';
let kanbanMostrarArquivados = false;

function filtrarKanbanBusca(termo) {
  kanbanBuscaTermo = (termo || '').trim().toLowerCase();
  renderizarKanban(kanbanDemandasCache);
}

function alternarVisualizacaoArquivados() {
  kanbanMostrarArquivados = !kanbanMostrarArquivados;
  const btn = document.getElementById('btn-kanban-arquivados');
  if (btn) {
    if (kanbanMostrarArquivados) {
      btn.classList.add('bg-slate-900', 'text-white', 'border-slate-900');
      btn.classList.remove('bg-white', 'text-slate-700', 'border-[#e5e5ea]');
    } else {
      btn.classList.remove('bg-slate-900', 'text-white', 'border-slate-900');
      btn.classList.add('bg-white', 'text-slate-700', 'border-[#e5e5ea]');
    }
  }
  renderizarKanban(kanbanDemandasCache);
}

async function carregarKanban() {
  if (!token) return;

  try {
    await carregarColunasKanban();
    const res = await fetch(`${API_BASE}/api/kanban?setor=${kanbanSetorFiltro}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });

    if (!res.ok) return;

    const demandas = await res.json();
    kanbanDemandasCache = Array.isArray(demandas) ? demandas : [];
    renderizarKanban(kanbanDemandasCache);
  } catch (err) {
    console.error('Erro ao carregar Kanban:', err);
  }
}

function renderizarKanban(demandas) {
  const board = document.getElementById('kanban-board-container');
  if (!board) return;

  const colsAtivas = kanbanColunas.length > 0 ? kanbanColunas : [
    { slug: 'triagem', titulo: 'Triagem / Novas', cor: 'amber', is_conclusao: false }
  ];

  // Filtra demandas pela busca em tempo real (título, descrição, setor, responsável, empresa, prioridade)
  const termo = kanbanBuscaTermo;
  const demandasFiltradas = !termo
    ? demandas
    : demandas.filter(d => {
        const hay = [
          d.titulo,
          d.descricao,
          d.setor,
          d.responsavel_nome,
          d.empresa_nome,
          d.razao_social,
          d.prioridade
        ].filter(Boolean).join(' ').toLowerCase();
        return hay.includes(termo);
      });

  const arquivadasTodas = demandas.filter(d => d.status_coluna === 'arquivado');
  const arquivadasFiltradas = demandasFiltradas.filter(d => d.status_coluna === 'arquivado');
  const ativasFiltradas = demandasFiltradas.filter(d => d.status_coluna !== 'arquivado');

  const countArqBtn = document.getElementById('kanban-arquivados-count');
  if (countArqBtn) countArqBtn.textContent = arquivadasTodas.length;

  // Reconstrói as colunas dinamicamente + coluna padrão ARQUIVADO no final
  const colunasHtml = colsAtivas.map(col => {
    const estilo = obterEstiloCorKanban(col.cor);
    const slugEsc = escapeHTML(col.slug);
    return `
      <div class="w-80 flex flex-col bg-[#ececf0] border border-[#e0e0e6] rounded-2xl overflow-hidden shrink-0 shadow-xs">
        <div class="p-3 border-b border-black/5 flex items-center justify-between bg-white/60">
          <span class="text-xs font-semibold ${estilo.text} uppercase tracking-wider flex items-center gap-1.5 truncate">
            <span class="w-2 h-2 rounded-full ${estilo.dot} shrink-0"></span>
            <span class="truncate">${escapeHTML(col.titulo)}</span>
          </span>
          <span id="badge-count-${slugEsc}" class="text-xs px-2 py-0.5 rounded-full bg-white text-slate-700 font-semibold shadow-xs shrink-0">0</span>
        </div>
        <div id="coluna-${slugEsc}" ondragover="permitirDrop(event)" ondragleave="sairDrop(event)" ondrop="executarDropCard(event, '${slugEsc}')" class="flex-1 p-3 space-y-2.5 overflow-y-auto transition-colors rounded-xl">
        </div>
      </div>
    `;
  }).join('');

  const colunaArquivadoHtml = `
    <div class="w-80 flex flex-col bg-slate-100/80 border-2 border-dashed border-slate-300/90 rounded-2xl overflow-hidden shrink-0 shadow-xs">
      <div class="p-3 border-b border-slate-200/80 flex items-center justify-between bg-white/75">
        <span class="text-xs font-semibold text-slate-600 uppercase tracking-wider flex items-center gap-1.5 truncate">
          <i data-feather="archive" class="w-3.5 h-3.5 text-slate-500 shrink-0"></i>
          <span class="truncate">ARQUIVADO</span>
        </span>
        <div class="flex items-center gap-1.5 shrink-0">
          <span id="badge-count-arquivado" class="text-xs px-2 py-0.5 rounded-full bg-slate-200/80 text-slate-700 font-semibold">${arquivadasFiltradas.length}</span>
          <button type="button" onclick="alternarVisualizacaoArquivados()" class="text-[10px] font-semibold px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:text-slate-900 transition-colors">
            ${kanbanMostrarArquivados ? 'Ocultar' : 'Ver'}
          </button>
        </div>
      </div>
      <div id="coluna-arquivado" ondragover="permitirDrop(event)" ondragleave="sairDrop(event)" ondrop="executarDropCard(event, 'arquivado')" class="flex-1 p-3 space-y-2.5 overflow-y-auto transition-colors rounded-xl">
        ${!kanbanMostrarArquivados ? `
          <div class="h-full min-h-[140px] flex flex-col items-center justify-center text-center p-4 text-slate-500">
            <i data-feather="archive" class="w-6 h-6 text-slate-400 mb-2"></i>
            <p class="text-xs font-semibold text-slate-600">Arraste cards aqui para arquivar</p>
            <p class="text-[11px] text-slate-400 mt-1">${arquivadasTodas.length} card(s) arquivado(s)</p>
            ${arquivadasTodas.length > 0 ? `<button type="button" onclick="alternarVisualizacaoArquivados()" class="mt-3 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-[11px] font-semibold text-slate-700 shadow-2xs transition-colors">Visualizar arquivados</button>` : ''}
          </div>
        ` : ''}
      </div>
    </div>
  `;

  board.innerHTML = colunasHtml + colunaArquivadoHtml;

  const colunasEl = {};
  const contadores = {};
  colsAtivas.forEach(c => {
    colunasEl[c.slug] = document.getElementById(`coluna-${c.slug}`);
    contadores[c.slug] = 0;
  });

  const fallbackSlug = colsAtivas[0].slug;
  const firstSlug = colsAtivas[0].slug;
  const lastSlug = colsAtivas[colsAtivas.length - 1].slug;

  ativasFiltradas.forEach(d => {
    const colName = colunasEl[d.status_coluna] ? d.status_coluna : fallbackSlug;
    if (colunasEl[colName]) {
      contadores[colName]++;

      let badgePrio = 'bg-[#f2f2f7] text-[#86868b] border border-[#e5e5ea]';
      if (d.prioridade === 'media') badgePrio = 'bg-blue-50 text-[#0071e3] border border-blue-200/60';
      if (d.prioridade === 'alta') badgePrio = 'bg-amber-50 text-amber-700 border border-amber-200/60';
      if (d.prioridade === 'urgente') badgePrio = 'bg-rose-50 text-rose-700 border border-rose-200/60';

      const card = document.createElement('div');
      card.draggable = true;
      card.dataset.id = d.id;
      card.ondragstart = (e) => iniciarDragCard(e, d.id);
      card.ondragend = (e) => finalizarDragCard(e);
      card.onclick = (e) => {
        if (!e.target.closest('button')) {
          abrirDetalhesDemanda(d.id);
        }
      };
      card.className = 'p-3.5 bg-white border border-[#e5e5ea] rounded-xl shadow-xs hover:shadow-md hover:border-[#0071e3]/40 transition-all space-y-2 cursor-pointer group active:cursor-grabbing';

      const badgeDepHtml = d.bloqueado_por_dependencia
        ? `<div class="px-2 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-semibold flex items-center gap-1" title="Trava PGR → PCMSO ativa"><span>🔒</span><span class="truncate">Aguardando: ${escapeHTML(d.depende_de_titulo || 'PGR')}</span></div>`
        : (d.depende_de_id
          ? `<div class="px-2 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-semibold flex items-center gap-1"><span>✅</span><span class="truncate">Pré-requisito concluído</span></div>`
          : '');

      const prevSlug = colunaAnterior(colName);
      const nextSlug = colunaProxima(colName);

      card.innerHTML = `
        <div class="flex items-start justify-between gap-2">
          <h4 class="text-xs font-semibold text-[#1d1d1f] group-hover:text-[#0071e3] transition-colors leading-tight line-clamp-2">${escapeHTML(d.titulo)}</h4>
          <span class="text-[9px] uppercase font-bold px-2 py-0.5 rounded-full border ${badgePrio} shrink-0">${d.prioridade}</span>
        </div>
        ${badgeDepHtml}
        ${d.descricao ? `<p class="text-[11px] text-[#86868b] line-clamp-2 leading-relaxed">${escapeHTML(d.descricao)}</p>` : ''}
        <div class="flex items-center justify-between text-[10px] text-[#86868b] pt-1.5 border-t border-[#f2f2f7]">
          <div class="flex items-center gap-2">
            <span>Setor: <strong class="text-slate-700 uppercase font-semibold">${d.setor}</strong></span>
            ${d.responsavel_nome ? `<span class="text-slate-500">• ${escapeHTML(d.responsavel_nome.split(' ')[0])}</span>` : ''}
          </div>
          <div class="flex items-center gap-1.5">
            <span title="Clique para ver detalhes e comentários" class="flex items-center gap-0.5 text-[#86868b] hover:text-[#0071e3]">
              <i data-feather="message-square" class="w-3 h-3"></i>
            </span>
            ${colName !== firstSlug ? `<button onclick="event.stopPropagation(); moverCardKanban('${d.id}', '${prevSlug}')" class="p-1 text-slate-400 hover:text-[#0071e3] transition" title="Mover para esquerda">◀</button>` : ''}
            ${colName !== lastSlug ? `<button onclick="event.stopPropagation(); moverCardKanban('${d.id}', '${nextSlug}')" class="p-1 text-slate-400 hover:text-[#0071e3] transition" title="Mover para direita">▶</button>` : ''}
          </div>
        </div>
      `;
      colunasEl[colName].appendChild(card);
    }
  });

  // Renderiza cards arquivados quando o usuário ativar a visualização
  if (kanbanMostrarArquivados) {
    const colArqEl = document.getElementById('coluna-arquivado');
    if (colArqEl) {
      if (arquivadasFiltradas.length === 0) {
        colArqEl.innerHTML = `<p class="text-xs text-slate-400 text-center py-6">Nenhum card arquivado encontrado.</p>`;
      } else {
        arquivadasFiltradas.forEach(d => {
          const card = document.createElement('div');
          card.draggable = true;
          card.dataset.id = d.id;
          card.ondragstart = (e) => iniciarDragCard(e, d.id);
          card.ondragend = (e) => finalizarDragCard(e);
          card.onclick = (e) => {
            if (!e.target.closest('button')) abrirDetalhesDemanda(d.id);
          };
          card.className = 'p-3 bg-white/85 border border-slate-200 rounded-xl shadow-2xs hover:border-slate-400 transition-all space-y-1.5 cursor-pointer opacity-85 hover:opacity-100';
          card.innerHTML = `
            <div class="flex items-start justify-between gap-2">
              <h4 class="text-xs font-semibold text-slate-700 leading-tight line-clamp-2">${escapeHTML(d.titulo)}</h4>
              <button type="button" onclick="event.stopPropagation(); moverCardKanban('${d.id}', '${firstSlug}')"
                class="px-2 py-0.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-semibold shrink-0 transition-colors"
                title="Restaurar card para o Kanban">↩ Restaurar</button>
            </div>
            ${d.descricao ? `<p class="text-[11px] text-slate-500 line-clamp-2">${escapeHTML(d.descricao)}</p>` : ''}
            <div class="text-[10px] text-slate-400 pt-1 border-t border-slate-100 flex items-center justify-between">
              <span>Setor: <strong class="uppercase text-slate-600">${d.setor}</strong></span>
              <span>Arquivado</span>
            </div>
          `;
          colArqEl.appendChild(card);
        });
      }
    }
  }

  colsAtivas.forEach(c => {
    const badge = document.getElementById(`badge-count-${c.slug}`);
    if (badge) badge.textContent = contadores[c.slug] || 0;
  });

  if (window.feather) feather.replace();
}

function colunaProxima(atual) {
  const idx = kanbanColunas.findIndex(c => c.slug === atual);
  if (idx >= 0 && idx < kanbanColunas.length - 1) {
    return kanbanColunas[idx + 1].slug;
  }
  return kanbanColunas[kanbanColunas.length - 1]?.slug || atual;
}

function colunaAnterior(atual) {
  const idx = kanbanColunas.findIndex(c => c.slug === atual);
  if (idx > 0) {
    return kanbanColunas[idx - 1].slug;
  }
  return kanbanColunas[0]?.slug || atual;
}

async function moverCardKanban(id, novaColuna) {
  try {
    const res = await fetch(`${API_BASE}/api/kanban/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ status_coluna: novaColuna }),
    });

    if (res.ok) {
      carregarKanban();
    } else {
      const errData = await res.json().catch(() => ({}));
      const msg = errData.error || 'Não foi possível mover esta demanda.';
      if (typeof showToast === 'function') showToast(msg, 'error');
      else alert(msg);
    }
  } catch (err) {
    console.error('Erro ao mover card:', err);
  }
}

function abrirModalCriarDemanda() {
  document.getElementById('modal-demanda').classList.remove('hidden');
}

function fecharModalDemanda() {
  document.getElementById('modal-demanda').classList.add('hidden');
  document.getElementById('form-demanda').reset();
}

async function tratarSubmitDemanda(e) {
  e.preventDefault();
  if (!token) return;

  const titulo = document.getElementById('demanda-titulo').value.trim();
  const setor = document.getElementById('demanda-setor').value;
  const prioridade = document.getElementById('demanda-prioridade').value;
  const tipo_demanda = document.getElementById('demanda-tipo')?.value || 'geral';
  const descricao = document.getElementById('demanda-descricao').value.trim();

  try {
    const res = await fetch(`${API_BASE}/api/kanban`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({
        titulo,
        setor,
        prioridade,
        tipo_demanda,
        descricao,
        conversa_origem_id: conversaAtivaId || null,
      }),
    });

    if (res.ok) {
      fecharModalDemanda();
      carregarKanban();
    }
  } catch (err) {
    console.error('Erro ao criar demanda:', err);
  }
}

// ------------------------------------------------------------------------------
// HELPERS
// ------------------------------------------------------------------------------
function extrairIniciais(nome) {
  if (!nome) return 'VT';
  const parts = nome.trim().split(' ');
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return nome.substring(0, 2).toUpperCase();
}

function formatarHora(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function formatarDataHora(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  const dia = String(d.getDate()).padStart(2, '0');
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const ano = d.getFullYear();
  const hora = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return dia + '/' + mes + '/' + ano + ' às ' + hora + ':' + min;
}

function formatarDataBR(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return String(dateStr).split('T')[0];
  const dia = String(d.getUTCDate()).padStart(2, '0');
  const mes = String(d.getUTCMonth() + 1).padStart(2, '0');
  const ano = d.getUTCFullYear();
  return `${dia}/${mes}/${ano}`;
}

function capitalizar(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function escapeHTML(str) {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// ==============================================================================
// GESTÃO DE SESSÕES WHATSAPP & QR CODE (WAHA)
// ==============================================================================
let sessaoAtivaQr = null;

async function abrirModalWaha() {
  if (!abaPermitida('waha')) {
    alert('Acesso restrito à Diretoria Executiva');
    return;
  }
  fecharMenuLateral();
  const modal = document.getElementById('modal-waha');
  if (!modal) return;
  modal.classList.remove('hidden');
  feather.replace();
  await carregarStatusSessoesWaha();
}

function fecharModalWaha() {
  pararTimersQr();
  const modal = document.getElementById('modal-waha');
  if (!modal) return;
  modal.classList.add('hidden');
  const viewer = document.getElementById('waha-qr-viewer');
  if (viewer) viewer.classList.add('hidden');
  sessaoAtivaQr = null;
}

async function carregarStatusSessoesWaha() {
  if (!token) return;
  try {
    const res = await fetch(`${API_BASE}/api/waha/sessions`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) return;
    const sessoes = await res.json();
    
    // Atualiza badges
    ['sessao_comercial', 'sessao_agendamento', 'sessao_tecnico'].forEach(nomeSessao => {
      const badge = document.getElementById(`badge-${nomeSessao}`);
      if (!badge) return;
      const s = Array.isArray(sessoes) ? sessoes.find(item => item.name === nomeSessao) : null;
      const status = s ? s.status : 'DESCONHECIDO';
      
      badge.textContent = status;
      badge.className = 'text-[10px] font-semibold px-2 py-0.5 rounded-full border';
      if (status === 'WORKING' || status === 'CONNECTED') {
        badge.classList.add('bg-emerald-50', 'text-emerald-700', 'border-emerald-200/60');
      } else if (status === 'SCAN_QR_CODE' || status === 'STARTING') {
        badge.classList.add('bg-amber-50', 'text-amber-700', 'border-amber-200/60');
      } else {
        badge.classList.add('bg-rose-50', 'text-rose-700', 'border-rose-200/60');
      }
    });
  } catch (err) {
    console.error('Erro ao consultar status WAHA:', err);
  }
}

let wahaQrCountdownInterval = null;
let wahaStatusPoller = null;
let wahaCountdownSeconds = 14;

function pararTimersQr() {
  if (wahaQrCountdownInterval) clearInterval(wahaQrCountdownInterval);
  if (wahaStatusPoller) clearInterval(wahaStatusPoller);
  wahaQrCountdownInterval = null;
  wahaStatusPoller = null;
}

async function verQrCodeWaha(sessao, titulo) {
  sessaoAtivaQr = sessao;
  const viewer = document.getElementById('waha-qr-viewer');
  const title = document.getElementById('waha-qr-title');
  const img = document.getElementById('waha-qr-img');
  
  if (!viewer || !img) return;
  viewer.classList.remove('hidden');
  title.innerHTML = `<span>Aguardando Leitura — ${escapeHTML(titulo)}</span>`;
  img.src = '';
  img.alt = 'Gerando QR Code atualizado...';

  pararTimersQr();
  await atualizarQrCodeAtivo();

  // Inicia contador regressivo de 14 segundos para renovação constante do QR
  wahaCountdownSeconds = 14;
  atualizarBadgeCountdown();
  wahaQrCountdownInterval = setInterval(async () => {
    wahaCountdownSeconds--;
    if (wahaCountdownSeconds <= 0) {
      wahaCountdownSeconds = 14;
      await atualizarQrCodeAtivo(true);
    }
    atualizarBadgeCountdown();
  }, 1000);

  // Monitora se a sessão foi conectada para fechar automaticamente com sucesso
  wahaStatusPoller = setInterval(async () => {
    if (!sessaoAtivaQr || !token) return;
    try {
      const res = await fetch(`${API_BASE}/api/waha/sessions`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (!res.ok) return;
      const sessoes = await res.json();
      const s = Array.isArray(sessoes) ? sessoes.find(item => item.name === sessaoAtivaQr) : null;
      if (s && (s.status === 'WORKING' || s.status === 'CONNECTED')) {
        pararTimersQr();
        const titleEl = document.getElementById('waha-qr-title');
        if (titleEl) titleEl.innerHTML = '<span class="text-emerald-600 font-bold flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-emerald-500"></span> Conectado com Sucesso!</span>';
        await carregarStatusSessoesWaha();
        setTimeout(() => {
          fecharModalWaha();
          alert('WhatsApp conectado com sucesso à fila da VitaCare!');
        }, 1200);
      }
    } catch (e) {}
  }, 2500);
}

function atualizarBadgeCountdown() {
  const el = document.getElementById('waha-qr-countdown');
  if (el) el.textContent = `Renova em ${wahaCountdownSeconds}s`;
}

async function atualizarQrCodeAtivo(silencioso = false) {
  if (!sessaoAtivaQr || !token) return;
  const img = document.getElementById('waha-qr-img');
  if (!img) return;

  try {
    const res = await fetch(`${API_BASE}/api/waha/sessions/${sessaoAtivaQr}/qr?t=${Date.now()}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });

    if (!res.ok) {
      if (!silencioso) {
        alert('QR Code em inicialização. Aguarde 2 segundos e tente novamente.');
      }
      await carregarStatusSessoesWaha();
      return;
    }

    const blob = await res.blob();
    img.src = URL.createObjectURL(blob);
    await carregarStatusSessoesWaha();
  } catch (err) {
    console.error('Erro ao carregar QR Code:', err);
  }
}

async function reiniciarSessaoWaha(sessao) {
  if (!sessao) sessao = sessaoAtivaQr;
  if (!sessao) return;
  if (!confirm(`Deseja reiniciar a sessão ${sessao}? O estado será limpo e um novo QR virgem será gerado.`)) return;
  try {
    const res = await fetch(`${API_BASE}/api/waha/sessions/${sessao}/reset`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      }
    });
    if (res.ok) {
      alert(`Sessão ${sessao} reiniciada! Gerando novo QR Code limpo...`);
      await carregarStatusSessoesWaha();
      if (sessaoAtivaQr === sessao) {
        wahaCountdownSeconds = 14;
        await atualizarQrCodeAtivo();
      }
    }
  } catch (err) {
    console.error('Erro ao reiniciar sessão:', err);
  }
}


// ------------------------------------------------------------------------------
// FUNÇÕES DE PERFIL DO OPERADOR (FOTO, NOME, SENHA)
// ------------------------------------------------------------------------------
let fotoPerfilBase64Temp = null;

function atualizarHeaderUsuario() {
  if (!usuario) return;
  const nomeEl = document.getElementById('header-user-nome');
  const emailEl = document.getElementById('header-user-email');
  const avatarEl = document.getElementById('header-user-avatar');

  if (nomeEl) nomeEl.textContent = usuario.nome;
  if (emailEl) emailEl.textContent = `${usuario.email} • ${usuario.role === 'admin' ? 'Diretoria' : capitalizar(usuario.setor_padrao)}`;

  if (avatarEl) {
    if (usuario.avatar_url) {
      avatarEl.innerHTML = `<img src="${usuario.avatar_url}" alt="${escapeHTML(usuario.nome)}" class="w-full h-full object-cover">`;
    } else {
      const iniciais = obterIniciais(usuario.nome);
      avatarEl.innerHTML = `<span id="header-user-iniciais">${iniciais}</span>`;
    }
  }
}

function obterIniciais(nome) {
  if (!nome) return 'VC';
  const partes = nome.trim().split(' ');
  if (partes.length === 1) return partes[0].substring(0, 2).toUpperCase();
  return (partes[0][0] + partes[partes.length - 1][0]).toUpperCase();
}

function abrirModalPerfil() {
  if (!usuario) return;
  fotoPerfilBase64Temp = usuario.avatar_url || null;

  document.getElementById('perfil-nome').value = usuario.nome || '';
  document.getElementById('perfil-email').value = usuario.email || '';
  document.getElementById('perfil-whatsapp').value = usuario.whatsapp || '';
  document.getElementById('perfil-role-badge').textContent = usuario.role === 'admin' ? 'Administrador Geral' : capitalizar(usuario.role || 'operador');
  document.getElementById('perfil-setor-badge').textContent = capitalizar(usuario.setor_padrao || 'comercial');

  // Preview do Avatar
  const previewEl = document.getElementById('perfil-avatar-preview');
  if (fotoPerfilBase64Temp) {
    previewEl.innerHTML = `<img src="${fotoPerfilBase64Temp}" class="w-full h-full object-cover">`;
  } else {
    previewEl.innerHTML = `<span id="perfil-avatar-iniciais">${obterIniciais(usuario.nome)}</span>`;
  }

  // Limpa campos de senha
  document.getElementById('perfil-senha-atual').value = '';
  document.getElementById('perfil-nova-senha').value = '';
  document.getElementById('perfil-senha-box').classList.add('hidden');

  document.getElementById('modal-perfil').classList.remove('hidden');
  if (window.feather) feather.replace();
}

function fecharModalPerfil() {
  document.getElementById('modal-perfil').classList.add('hidden');
  fotoPerfilBase64Temp = null;
}

function processarFotoPerfil(e) {
  const file = e.target.files[0];
  if (!file) return;

  if (file.size > 15 * 1024 * 1024) {
    alert('A foto deve ter no máximo 15MB');
    return;
  }

  const reader = new FileReader();
  reader.onload = (event) => {
    const img = new Image();
    img.onload = () => {
      const MAX = 512;
      let w = img.width;
      let h = img.height;
      if (w > MAX || h > MAX) {
        if (w > h) {
          h = Math.round((h * MAX) / w);
          w = MAX;
        } else {
          w = Math.round((w * MAX) / h);
          h = MAX;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      fotoPerfilBase64Temp = canvas.toDataURL('image/jpeg', 0.85);
      const previewEl = document.getElementById('perfil-avatar-preview');
      if (previewEl) {
        previewEl.innerHTML = `<img src="${fotoPerfilBase64Temp}" class="w-full h-full object-cover">`;
      }
    };
    img.onerror = () => {
      fotoPerfilBase64Temp = event.target.result;
      const previewEl = document.getElementById('perfil-avatar-preview');
      if (previewEl) {
        previewEl.innerHTML = `<img src="${fotoPerfilBase64Temp}" class="w-full h-full object-cover">`;
      }
    };
    img.src = event.target.result;
  };
  reader.readAsDataURL(file);
}

function removerFotoPerfil() {
  fotoPerfilBase64Temp = '';
  const previewEl = document.getElementById('perfil-avatar-preview');
  previewEl.innerHTML = `<span id="perfil-avatar-iniciais">${obterIniciais(usuario.nome)}</span>`;
  const fileInput = document.getElementById('perfil-foto-input');
  if (fileInput) fileInput.value = '';
}

async function salvarPerfil(e) {
  e.preventDefault();

  const nome = document.getElementById('perfil-nome').value.trim();
  const whatsapp = document.getElementById('perfil-whatsapp').value.trim();
  const senhaAtual = document.getElementById('perfil-senha-atual').value;
  const novaSenha = document.getElementById('perfil-nova-senha').value;

  const payload = {
    nome,
    whatsapp,
    avatar_url: fotoPerfilBase64Temp,
  };

  if (novaSenha) {
    if (!senhaAtual) {
      alert('Informe sua senha atual para definir uma nova senha.');
      return;
    }
    payload.senha_atual = senhaAtual;
    payload.nova_senha = novaSenha;
  }

  try {
    const res = await fetch(`${API_BASE}/api/perfil`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify(payload)
    });

    const data = await res.json();
    if (!res.ok) {
      alert(data.error || 'Erro ao atualizar perfil');
      return;
    }

    // Atualiza estado local
    usuarioReal = { ...usuarioReal, ...data.operador };
    try {
      localStorage.setItem('vitacare_user', JSON.stringify(usuarioReal));
    } catch (storageErr) {
      console.warn('[Perfil] Aviso ao gravar localStorage:', storageErr.message);
    }
    derivarUsuarioEfetivo();
    atualizarHeaderUsuario();
    fecharModalPerfil();
    alert('Perfil atualizado com sucesso!');
  } catch (err) {
    console.error('Erro ao salvar perfil:', err);
    alert('Erro ao salvar perfil: ' + (err.message || 'falha de conexão'));
  }
}

// ------------------------------------------------------------------------------
// DRAG & DROP NATIVO NO QUADRO KANBAN
// ------------------------------------------------------------------------------
let cardSendoArrastadoId = null;

function iniciarDragCard(e, cardId) {
  cardSendoArrastadoId = cardId;
  e.dataTransfer.setData('text/plain', cardId);
  e.dataTransfer.effectAllowed = 'move';
  e.currentTarget.classList.add('opacity-50');
}

function finalizarDragCard(e) {
  e.currentTarget.classList.remove('opacity-50');
  kanbanColunas.forEach(c => {
    const el = document.getElementById(`coluna-${c.slug}`);
    if (el) el.classList.remove('bg-blue-50/40', 'ring-2', 'ring-blue-500/30');
  });
}

function permitirDrop(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  const targetCol = e.currentTarget;
  targetCol.classList.add('bg-blue-50/40', 'ring-2', 'ring-blue-500/30');
}

function sairDrop(e) {
  e.currentTarget.classList.remove('bg-blue-50/40', 'ring-2', 'ring-blue-500/30');
}

async function executarDropCard(e, novaColuna) {
  e.preventDefault();
  e.currentTarget.classList.remove('bg-blue-50/40', 'ring-2', 'ring-blue-500/30');
  const cardId = cardSendoArrastadoId || e.dataTransfer.getData('text/plain');
  if (cardId) {
    await moverCardKanban(cardId, novaColuna);
  }
  cardSendoArrastadoId = null;
}

// ------------------------------------------------------------------------------
// MODAL DE DETALHES DA DEMANDA & COMENTÁRIOS COM TIMELINE
// ------------------------------------------------------------------------------
let demandaAbertaId = null;

async function abrirDetalhesDemanda(id) {
  demandaAbertaId = id;
  const modal = document.getElementById('modal-detalhes-demanda');
  modal.classList.remove('hidden');

  document.getElementById('detalhe-demanda-id').value = id;
  document.getElementById('detalhe-titulo-display').textContent = 'Carregando Demanda...';
  document.getElementById('detalhe-comentarios-lista').innerHTML = '<div class="text-center py-6 text-xs text-[#86868b]">Carregando comentários...</div>';

  try {
    // 1. Carregar lista de operadores para o select de responsável
    const opRes = await fetch(`${API_BASE}/api/operadores`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (opRes.ok) {
      const operadores = await opRes.json();
      const selectResp = document.getElementById('detalhe-responsavel');
      selectResp.innerHTML = '<option value="">Não atribuído</option>' + 
        operadores.map(o => `<option value="${o.id}">${escapeHTML(o.nome)} (${capitalizar(o.setor_padrao)})</option>`).join('');
    }

    // 2. Carregar dados completos da demanda e comentários
    const res = await fetch(`${API_BASE}/api/kanban/${id}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });

    if (!res.ok) {
      const err = await res.json();
      alert(err.error || 'Erro ao carregar detalhes da demanda');
      fecharModalDetalhesDemanda();
      return;
    }

    const { demanda, comentarios } = await res.json();

    // Preenche cabeçalho
    document.getElementById('detalhe-titulo-display').textContent = demanda.titulo;
    document.getElementById('detalhe-data-criacao').innerHTML = `<i data-feather="clock" class="w-3 h-3 text-[#86868b]"></i> Criado em ${formatarDataHora(demanda.created_at)}`;
    
    popularSelectColunasKanban();
    const badgeCol = document.getElementById('detalhe-coluna-badge');
    const colObj = kanbanColunas.find(c => c.slug === demanda.status_coluna);
    const estiloCol = obterEstiloCorKanban(colObj?.cor || 'amber');
    badgeCol.textContent = nomeAmigavelColuna(demanda.status_coluna);
    badgeCol.className = `px-2.5 py-0.5 rounded-full text-[11px] font-semibold border shadow-2xs ${estiloCol.badge}`;

    const badgePrio = document.getElementById('detalhe-prioridade-badge');
    badgePrio.textContent = demanda.prioridade.toUpperCase();
    if (demanda.prioridade === 'urgente') {
      badgePrio.className = 'px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase bg-rose-50 text-rose-700 border border-rose-200/80 shadow-2xs';
    } else if (demanda.prioridade === 'alta') {
      badgePrio.className = 'px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase bg-amber-50 text-amber-800 border border-amber-200/80 shadow-2xs';
    } else if (demanda.prioridade === 'baixa') {
      badgePrio.className = 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold uppercase bg-slate-100 text-slate-700 border border-slate-200 shadow-2xs';
    } else {
      badgePrio.className = 'px-2.5 py-0.5 rounded-full text-[11px] font-semibold uppercase bg-blue-50 text-[#0071e3] border border-blue-200/80 shadow-2xs';
    }

    // Preenche campos do formulário
    document.getElementById('detalhe-titulo').value = demanda.titulo || '';
    document.getElementById('detalhe-descricao').value = demanda.descricao || '';
    document.getElementById('detalhe-coluna').value = demanda.status_coluna || 'triagem';
    document.getElementById('detalhe-prioridade').value = demanda.prioridade || 'media';
    document.getElementById('detalhe-setor').value = demanda.setor || 'comercial';
    document.getElementById('detalhe-responsavel').value = demanda.responsavel_id || '';
    
    if (demanda.prazo_limite) {
      document.getElementById('detalhe-prazo').value = demanda.prazo_limite.split('T')[0];
    } else {
      document.getElementById('detalhe-prazo').value = '';
    }

    // Popula seletor de dependência PGR -> PCMSO [VITA-DEM-08]
    const selDep = document.getElementById('detalhe-depende-de');
    if (selDep) {
      try {
        const listRes = await fetch(`${API_BASE}/api/kanban?setor=todos`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (listRes.ok) {
          const todasDem = await listRes.json();
          const candidatas = todasDem.filter(x => x.id !== demanda.id);
          // Prioriza demandas da mesma empresa ou com PGR no título
          candidatas.sort((a, b) => {
            const aMatch = (demanda.empresa_id && a.empresa_id === demanda.empresa_id ? 2 : 0) + (/pgr/i.test(a.titulo) ? 1 : 0);
            const bMatch = (demanda.empresa_id && b.empresa_id === demanda.empresa_id ? 2 : 0) + (/pgr/i.test(b.titulo) ? 1 : 0);
            return bMatch - aMatch;
          });
          selDep.innerHTML = '<option value="">Sem dependência (livre para concluir)</option>' +
            candidatas.map(x => {
              const st = x.status_coluna === 'concluido' ? '✅' : '⏳';
              const emp = x.empresa_nome ? ` [${x.empresa_nome}]` : '';
              return `<option value="${x.id}">${st} ${escapeHTML(x.titulo)}${escapeHTML(emp)}</option>`;
            }).join('');
          selDep.value = demanda.depende_de_id || '';
        }
      } catch (_) {}
    }

    // RLS: Se operador não for admin, setor fica travado
    const selSetor = document.getElementById('detalhe-setor');
    if (usuario && usuario.role !== 'admin') {
      selSetor.disabled = true;
    } else {
      selSetor.disabled = false;
    }

    // Empresa associada
    const empresaBox = document.getElementById('detalhe-empresa-box');
    if (demanda.empresa_nome) {
      empresaBox.classList.remove('hidden');
      document.getElementById('detalhe-empresa-nome').textContent = demanda.empresa_nome;
      document.getElementById('detalhe-empresa-cnpj').textContent = demanda.empresa_cnpj ? `CNPJ: ${demanda.empresa_cnpj}` : '';
    } else {
      empresaBox.classList.add('hidden');
    }

    // Renderiza Comentários
    renderizarComentariosDemanda(comentarios);

  } catch (err) {
    console.error('Erro ao abrir demanda:', err);
    alert('Erro ao carregar detalhes da demanda: ' + (err.message || 'Falha de processamento'));
    fecharModalDetalhesDemanda();
  }

  if (window.feather) feather.replace();
}

function nomeAmigavelColuna(col) {
  const encontrada = kanbanColunas.find(c => c.slug === col);
  if (encontrada) return encontrada.titulo;
  if (col === 'triagem') return 'Triagem / Novas';
  if (col === 'em_agendamento') return 'Em Agendamento';
  if (col === 'aguardando_exame') return 'Aguardando Exame';
  if (col === 'concluido') return 'Concluído';
  return col || 'Triagem';
}

function renderizarComentariosDemanda(comentarios) {
  const container = document.getElementById('detalhe-comentarios-lista');
  const countEl = document.getElementById('detalhe-comentarios-count');
  if (countEl) countEl.textContent = comentarios ? comentarios.length : 0;

  if (!comentarios || comentarios.length === 0) {
    container.innerHTML = `
      <div class="text-center py-12 px-4 space-y-2">
        <div class="w-10 h-10 rounded-2xl bg-blue-50 text-[#0071e3] flex items-center justify-center mx-auto border border-blue-200/50">
          <i data-feather="message-circle" class="w-5 h-5"></i>
        </div>
        <p class="text-xs font-semibold text-[#1d1d1f]">Nenhum comentário registrado</p>
        <p class="text-[11px] text-[#86868b]">Use a caixa abaixo para registrar o andamento desta demanda.</p>
      </div>
    `;
    if (window.feather) feather.replace();
    return;
  }

  container.innerHTML = comentarios.map(c => {
    const avatarHtml = c.operador_avatar
      ? `<img src="${c.operador_avatar}" class="w-7 h-7 rounded-full object-cover">`
      : `<div class="w-7 h-7 rounded-full bg-blue-100 text-[#0071e3] font-bold text-[10px] flex items-center justify-center border border-blue-200/80 shadow-2xs">${obterIniciais(c.operador_nome)}</div>`;

    // Limpar exibição de cargo redundante no nome se houver
    const nomeLimpo = (c.operador_nome || 'Operador').split('(')[0].trim();

    return `
      <div class="p-3.5 bg-white border border-[#e5e5ea] rounded-2xl space-y-2 shadow-2xs hover:border-[#0071e3]/30 transition-all">
        <div class="flex items-center justify-between text-xs">
          <div class="flex items-center gap-2">
            ${avatarHtml}
            <div>
              <span class="font-bold text-[#1d1d1f] text-xs">${escapeHTML(nomeLimpo)}</span>
              <span class="text-[9px] font-semibold text-slate-600 bg-slate-100 border border-slate-200/80 px-1.5 py-0.5 rounded-md uppercase ml-1">
                ${capitalizar(c.operador_setor || 'Setor')}
              </span>
            </div>
          </div>
          <span class="text-[10px] text-[#86868b] font-medium">${formatarDataHora(c.created_at)}</span>
        </div>
        <p class="text-xs text-[#1d1d1f] leading-relaxed pl-9 whitespace-pre-wrap font-normal">${escapeHTML(c.comentario)}</p>
      </div>
    `;
  }).join('');

  container.scrollTop = container.scrollHeight;
  if (window.feather) feather.replace();
}

function fecharModalDetalhesDemanda() {
  document.getElementById('modal-detalhes-demanda').classList.add('hidden');
  demandaAbertaId = null;
}

async function salvarEdicaoDemanda(e) {
  e.preventDefault();
  if (!demandaAbertaId) return;

  const titulo = document.getElementById('detalhe-titulo').value.trim();
  const descricao = document.getElementById('detalhe-descricao').value.trim();
  const status_coluna = document.getElementById('detalhe-coluna').value;
  const prioridade = document.getElementById('detalhe-prioridade').value;
  const setor = document.getElementById('detalhe-setor').value;
  const responsavel_id = document.getElementById('detalhe-responsavel').value || null;
  const prazo_limite = document.getElementById('detalhe-prazo').value || null;
  const depende_de_id = document.getElementById('detalhe-depende-de')?.value || null;

  try {
    const res = await fetch(`${API_BASE}/api/kanban/${demandaAbertaId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({
        titulo,
        descricao,
        status_coluna,
        prioridade,
        setor,
        responsavel_id,
        prazo_limite,
        depende_de_id
      })
    });

    const data = await res.json();
    if (!res.ok) {
      alert(data.error || 'Erro ao salvar alterações da demanda');
      return;
    }

    carregarKanban();
    fecharModalDetalhesDemanda();
    alert('Demanda atualizada com sucesso!');
  } catch (err) {
    console.error('Erro ao salvar demanda:', err);
    alert('Erro de conexão ao salvar demanda');
  }
}

async function enviarComentarioDemanda(e) {
  e.preventDefault();
  if (!demandaAbertaId) return;

  const input = document.getElementById('novo-comentario-input');
  const comentario = input.value.trim();
  if (!comentario) return;

  try {
    const res = await fetch(`${API_BASE}/api/kanban/${demandaAbertaId}/comentarios`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ comentario })
    });

    const data = await res.json();
    if (!res.ok) {
      alert(data.error || 'Erro ao enviar comentário');
      return;
    }

    input.value = '';
    // Recarrega detalhes para atualizar lista
    abrirDetalhesDemanda(demandaAbertaId);
  } catch (err) {
    console.error('Erro ao enviar comentário:', err);
    alert('Erro de conexão ao enviar comentário');
  }
}

// ------------------------------------------------------------------------------
// PAINEL DE ADMINISTRAÇÃO: DASHBOARD & GESTÃO DE USUÁRIOS
// ------------------------------------------------------------------------------
let abaAdminAtual = 'dashboard';
let periodoDashboardAtual = '30d';

function trocarAbaAdmin(aba) {
  abaAdminAtual = aba;
  const btnDash = document.getElementById('admin-tab-btn-dash');
  const btnUsers = document.getElementById('admin-tab-btn-users');
  const btnOut = document.getElementById('admin-tab-btn-outlook');
  const btnAgenda = document.getElementById('admin-tab-btn-agenda');
  const btnKanban = document.getElementById('admin-tab-btn-kanban');
  const btnWl = document.getElementById('admin-tab-btn-whitelabel');
  const mBtnDash = document.getElementById('admin-tab-mobile-dash');
  const mBtnUsers = document.getElementById('admin-tab-mobile-users');
  const mBtnOut = document.getElementById('admin-tab-mobile-outlook');
  const mBtnAgenda = document.getElementById('admin-tab-mobile-agenda');
  const mBtnKanban = document.getElementById('admin-tab-mobile-kanban');
  const mBtnWl = document.getElementById('admin-tab-mobile-whitelabel');

  const subDash = document.getElementById('admin-subview-dashboard');
  const subUsers = document.getElementById('admin-subview-usuarios');
  const subOut = document.getElementById('admin-subview-outlook');
  const subAgenda = document.getElementById('admin-subview-agenda');
  const subKanban = document.getElementById('admin-subview-kanban');
  const subWl = document.getElementById('admin-subview-whitelabel');
  const periodoContainer = document.getElementById('admin-periodo-container');
  const usuariosActions = document.getElementById('admin-usuarios-actions');

  const deskOff = 'px-4 py-2 rounded-xl text-[#86868b] hover:text-[#1d1d1f] hover:bg-white/50 font-medium text-xs flex items-center gap-2 transition-all';
  const deskOn = 'px-4 py-2 rounded-xl bg-white text-[#1d1d1f] font-semibold text-xs shadow-xs flex items-center gap-2 transition-all';
  const mobOff = 'flex-1 py-1 px-2 rounded-lg text-[#86868b] text-[11px] font-medium text-center flex items-center justify-center gap-1.5 transition-all whitespace-nowrap';
  const mobOn = 'flex-1 py-1 px-2 rounded-lg bg-white text-[#1d1d1f] font-semibold text-[11px] shadow-xs text-center flex items-center justify-center gap-1.5 transition-all whitespace-nowrap';

  [btnDash, btnUsers, btnOut, btnAgenda, btnKanban, btnWl].forEach(b => { if (b) b.className = deskOff; });
  [mBtnDash, mBtnUsers, mBtnOut, mBtnAgenda, mBtnKanban, mBtnWl].forEach(b => { if (b) b.className = mobOff; });
  subDash?.classList.add('hidden');
  subUsers?.classList.add('hidden');
  subOut?.classList.add('hidden');
  subAgenda?.classList.add('hidden');
  subKanban?.classList.add('hidden');
  subWl?.classList.add('hidden');
  periodoContainer?.classList.add('hidden');
  usuariosActions?.classList.add('hidden');

  if (aba === 'dashboard') {
    if (btnDash) btnDash.className = deskOn;
    if (mBtnDash) mBtnDash.className = mobOn;
    subDash?.classList.remove('hidden');
    periodoContainer?.classList.remove('hidden');
    carregarDashboardAdmin();
  } else if (aba === 'outlook') {
    if (btnOut) btnOut.className = deskOn;
    if (mBtnOut) mBtnOut.className = mobOn;
    subOut?.classList.remove('hidden');
    if (window.carregarMonitorOutlook) window.carregarMonitorOutlook();
  } else if (aba === 'agenda') {
    if (btnAgenda) btnAgenda.className = deskOn;
    if (mBtnAgenda) mBtnAgenda.className = mobOn;
    subAgenda?.classList.remove('hidden');
    carregarRequerimentosAgendaAdmin();
    carregarGradeAgendaAdmin();
    carregarRecepcaoHojeAdmin();
  } else if (aba === 'kanban') {
    if (btnKanban) btnKanban.className = deskOn;
    if (mBtnKanban) mBtnKanban.className = mobOn;
    subKanban?.classList.remove('hidden');
    carregarColunasKanbanAdmin();
  } else if (aba === 'whitelabel') {
    if (btnWl) btnWl.className = deskOn;
    if (mBtnWl) mBtnWl.className = mobOn;
    subWl?.classList.remove('hidden');
    carregarWhiteLabelPlataforma();
  } else {
    if (btnUsers) btnUsers.className = deskOn;
    if (mBtnUsers) mBtnUsers.className = mobOn;
    subUsers?.classList.remove('hidden');
    usuariosActions?.classList.remove('hidden');
    carregarOperadoresAdmin();
  }

  if (window.feather) feather.replace();
}

// ------------------------------------------------------------------------------
// GESTÃO DE COLUNAS & STATUS DO KANBAN (ADMIN)
// ------------------------------------------------------------------------------
let adminKanbanColunasCache = [];

async function carregarColunasKanbanAdmin() {
  const listaEl = document.getElementById('admin-kanban-colunas-lista');
  const countEl = document.getElementById('admin-kanban-colunas-count');
  if (!listaEl) return;

  listaEl.innerHTML = '<div class="p-6 text-center text-xs text-[#86868b]">Carregando colunas...</div>';

  try {
    const res = await fetch(`${API_BASE}/api/kanban/colunas?incluir_inativas=true`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) throw new Error('Falha ao carregar colunas do Kanban');
    const cols = await res.json();
    adminKanbanColunasCache = cols;
    kanbanColunas = cols.filter(c => c.ativo);
    popularSelectColunasKanban();

    if (countEl) countEl.textContent = `${cols.length} ${cols.length === 1 ? 'coluna' : 'colunas'}`;

    if (cols.length === 0) {
      listaEl.innerHTML = '<div class="p-6 text-center text-xs text-[#86868b]">Nenhuma coluna configurada.</div>';
      return;
    }

    const opcoesCores = [
      ['amber', 'Âmbar'],
      ['orange', 'Laranja'],
      ['blue', 'Azul'],
      ['sky', 'Azul Claro'],
      ['violet', 'Violeta'],
      ['rose', 'Vermelho'],
      ['emerald', 'Esmeralda'],
      ['slate', 'Cinza']
    ];

    listaEl.innerHTML = cols.map((col, idx) => {
      const estilo = obterEstiloCorKanban(col.cor);
      return `
        <div class="p-4 flex flex-col sm:flex-row sm:items-center gap-3 hover:bg-[#fbfbfd] transition">
          <div class="flex items-center gap-2 shrink-0">
            <div class="flex flex-col gap-0.5">
              <button onclick="moverOrdemColunaKanbanAdmin(${col.id}, -1)" ${idx === 0 ? 'disabled class="p-0.5 text-slate-300 cursor-not-allowed"' : 'class="p-0.5 text-[#86868b] hover:text-[#1d1d1f] transition"'} title="Mover para cima">▲</button>
              <button onclick="moverOrdemColunaKanbanAdmin(${col.id}, 1)" ${idx === cols.length - 1 ? 'disabled class="p-0.5 text-slate-300 cursor-not-allowed"' : 'class="p-0.5 text-[#86868b] hover:text-[#1d1d1f] transition"'} title="Mover para baixo">▼</button>
            </div>
            <span class="w-3 h-3 rounded-full ${estilo.dot} shrink-0"></span>
          </div>

          <div class="flex-1 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
            <div class="sm:col-span-5">
              <input id="admin-kcol-titulo-${col.id}" type="text" value="${escapeHTML(col.titulo)}"
                class="w-full px-3 py-1.5 rounded-xl bg-[#f5f5f7] border border-[#e5e5ea] text-xs font-semibold text-[#1d1d1f] focus:bg-white focus:border-amber-500 outline-none">
              <div class="text-[10px] text-[#86868b] mt-0.5 font-mono">slug: ${escapeHTML(col.slug)}</div>
            </div>

            <div class="sm:col-span-3">
              <select id="admin-kcol-cor-${col.id}" class="w-full px-2.5 py-1.5 rounded-xl bg-[#f5f5f7] border border-[#e5e5ea] text-xs text-[#1d1d1f] focus:bg-white focus:border-amber-500 outline-none">
                ${opcoesCores.map(([val, label]) => `<option value="${val}" ${col.cor === val ? 'selected' : ''}>${label}</option>`).join('')}
              </select>
            </div>

            <div class="sm:col-span-2 flex items-center gap-1.5">
              <input id="admin-kcol-conclusao-${col.id}" type="checkbox" ${col.is_conclusao ? 'checked' : ''} class="w-3.5 h-3.5 accent-amber-600 cursor-pointer">
              <label for="admin-kcol-conclusao-${col.id}" class="text-[11px] font-medium text-[#1d1d1f] cursor-pointer">Conclusão</label>
            </div>

            <div class="sm:col-span-2 flex items-center justify-end gap-1.5">
              <button onclick="salvarColunaKanbanAdmin(${col.id})" class="px-2.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold transition" title="Salvar alterações">
                Salvar
              </button>
              <button onclick="excluirColunaKanbanAdmin(${col.id}, '${escapeHTML(col.titulo)}')" class="p-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 transition" title="Excluir coluna">
                <i data-feather="trash-2" class="w-3.5 h-3.5"></i>
              </button>
            </div>
          </div>
        </div>
      `;
    }).join('');

    if (window.feather) feather.replace();
  } catch (err) {
    console.error('Erro ao carregar colunas admin:', err);
    listaEl.innerHTML = `<div class="p-6 text-center text-xs text-rose-600">${escapeHTML(err.message)}</div>`;
  }
}

async function criarColunaKanbanAdmin() {
  const tituloEl = document.getElementById('admin-kanban-novo-titulo');
  const corEl = document.getElementById('admin-kanban-nova-cor');
  const concEl = document.getElementById('admin-kanban-nova-conclusao');
  const titulo = (tituloEl?.value || '').trim();
  if (!titulo) {
    alert('Informe o nome da nova coluna/status.');
    tituloEl?.focus();
    return;
  }

  try {
    const res = await fetch(`${API_BASE}/api/kanban/colunas`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({
        titulo,
        cor: corEl?.value || 'amber',
        is_conclusao: Boolean(concEl?.checked)
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao criar coluna');

    if (tituloEl) tituloEl.value = '';
    if (concEl) concEl.checked = false;
    await carregarColunasKanbanAdmin();
  } catch (err) {
    alert(err.message);
  }
}

async function salvarColunaKanbanAdmin(id) {
  const titulo = (document.getElementById(`admin-kcol-titulo-${id}`)?.value || '').trim();
  const cor = document.getElementById(`admin-kcol-cor-${id}`)?.value || 'amber';
  const is_conclusao = Boolean(document.getElementById(`admin-kcol-conclusao-${id}`)?.checked);

  if (!titulo) {
    alert('O nome da coluna não pode ficar vazio.');
    return;
  }

  try {
    const res = await fetch(`${API_BASE}/api/kanban/colunas/${id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ titulo, cor, is_conclusao })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao salvar coluna');

    await carregarColunasKanbanAdmin();
  } catch (err) {
    alert(err.message);
  }
}

async function moverOrdemColunaKanbanAdmin(id, direcao) {
  const idx = adminKanbanColunasCache.findIndex(c => c.id === id);
  const novoIdx = idx + direcao;
  if (idx < 0 || novoIdx < 0 || novoIdx >= adminKanbanColunasCache.length) return;

  const lista = [...adminKanbanColunasCache];
  const [item] = lista.splice(idx, 1);
  lista.splice(novoIdx, 0, item);

  const ordens = lista.map((c, i) => ({ id: c.id, ordem: i + 1 }));

  try {
    const res = await fetch(`${API_BASE}/api/kanban/colunas/reordenar`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ ordens })
    });
    if (!res.ok) throw new Error('Erro ao reordenar colunas');
    await carregarColunasKanbanAdmin();
  } catch (err) {
    alert(err.message);
  }
}

async function excluirColunaKanbanAdmin(id, titulo) {
  if (!confirm(`Excluir a coluna "${titulo}"?\n\nSe houver demandas nesta coluna, elas serão movidas automaticamente para a primeira coluna ativa.`)) {
    return;
  }

  try {
    const res = await fetch(`${API_BASE}/api/kanban/colunas/${id}`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({})
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao excluir coluna');

    await carregarColunasKanbanAdmin();
  } catch (err) {
    alert(err.message);
  }
}

function mudarPeriodoDashboard(periodo) {
  periodoDashboardAtual = periodo;
  ['hoje', '7d', '30d', 'mes_atual'].forEach(p => {
    const el = document.getElementById(`dash-filtro-${p}`);
    if (el) {
      if (p === periodo) {
        el.className = 'flex-1 sm:flex-initial px-2.5 sm:px-3.5 py-1 sm:py-1.5 rounded-lg sm:rounded-xl bg-white text-[#1d1d1f] font-semibold text-[11px] sm:text-xs shadow-xs transition-all text-center';
      } else {
        el.className = 'flex-1 sm:flex-initial px-2.5 sm:px-3.5 py-1 sm:py-1.5 rounded-lg sm:rounded-xl text-[#86868b] hover:text-[#1d1d1f] hover:bg-white/50 font-medium text-[11px] sm:text-xs transition-all text-center';
      }
    }
  });

  carregarDashboardAdmin();
}

async function carregarDashboardAdmin() {
  try {
    const res = await fetch(`${API_BASE}/api/admin/dashboard?periodo=${periodoDashboardAtual}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });

    if (!res.ok) {
      console.error('Erro ao carregar dashboard admin');
      return;
    }

    const data = await res.json();
    renderizarDashboardAdmin(data);
  } catch (err) {
    console.error('Erro ao carregar dashboard:', err);
  }
}

function renderizarDashboardAdmin(data) {
  const { kpis, distribuicao_setor, top_empresas, operadores_desempenho } = data;

  // 1. KPIs
  document.getElementById('kpi-conversas-total').textContent = kpis.conversas.total_conversas || 0;
  document.getElementById('kpi-conversas-abertas').textContent = kpis.conversas.conversas_abertas || 0;
  document.getElementById('kpi-conversas-resolvidas').textContent = kpis.conversas.conversas_resolvidas || 0;

  document.getElementById('kpi-mensagens-total').textContent = kpis.mensagens.total_mensagens || 0;
  document.getElementById('kpi-mensagens-recebidas').textContent = kpis.mensagens.mensagens_recebidas || 0;
  document.getElementById('kpi-mensagens-enviadas').textContent = kpis.mensagens.mensagens_enviadas || 0;

  document.getElementById('kpi-demandas-total').textContent = kpis.demandas.total_demandas || 0;
  document.getElementById('kpi-demandas-taxa').textContent = `${kpis.demandas.taxa_conclusao || 0}% Concluído`;
  document.getElementById('kpi-demandas-triagem').textContent = kpis.demandas.demandas_triagem || 0;
  document.getElementById('kpi-demandas-concluidas').textContent = kpis.demandas.demandas_concluidas || 0;

  document.getElementById('kpi-operadores-ativos').textContent = kpis.operadores.operadores_ativos || 0;
  document.getElementById('kpi-operadores-total').textContent = kpis.operadores.total_operadores || 0;

  // 2. Distribuição por Setor
  const containerSetores = document.getElementById('dash-distribuicao-setores');
  const demandasPorSetor = {};
  (distribuicao_setor.demandas || []).forEach(d => { demandasPorSetor[d.setor] = parseInt(d.total, 10); });

  const totalDemandas = parseInt(kpis.demandas.total_demandas || 0, 10) || 1;

  const setoresConfig = [
    { key: 'comercial', label: 'Comercial & Propostas', cor: 'bg-[#0071e3]' },
    { key: 'agendamento', label: 'Agendamento de Exames', cor: 'bg-indigo-500' },
    { key: 'tecnico', label: 'Técnico SST & Laudos', cor: 'bg-emerald-500' },
  ];

  containerSetores.innerHTML = setoresConfig.map(s => {
    const qtd = demandasPorSetor[s.key] || 0;
    const perc = Math.round((qtd / totalDemandas) * 100);

    return `
      <div class="space-y-1.5">
        <div class="flex items-center justify-between text-xs">
          <span class="font-medium text-[#1d1d1f]">${s.label}</span>
          <span class="text-[#86868b] font-semibold">${qtd} demandas (${perc}%)</span>
        </div>
        <div class="w-full h-2 bg-[#f2f2f7] rounded-full overflow-hidden">
          <div class="h-full ${s.cor} rounded-full transition-all duration-500" style="width: ${perc}%"></div>
        </div>
      </div>
    `;
  }).join('');

  // 3. Top Empresas
  const containerEmpresas = document.getElementById('dash-top-empresas');
  if (!top_empresas || top_empresas.length === 0) {
    containerEmpresas.innerHTML = '<div class="py-6 text-center text-xs text-[#86868b]">Nenhuma empresa registrada no período.</div>';
  } else {
    containerEmpresas.innerHTML = top_empresas.map(e => `
      <div class="py-2.5 flex items-center justify-between">
        <div>
          <div class="text-xs font-semibold text-[#1d1d1f]">${escapeHTML(e.razao_social)}</div>
          <div class="text-[10px] text-[#86868b]">CNPJ: ${e.cnpj || 'Não informado'}</div>
        </div>
        <span class="text-xs font-bold text-[#0071e3] px-2 py-0.5 rounded-full bg-blue-50 border border-blue-200/60">
          ${e.total_demandas} demandas
        </span>
      </div>
    `).join('');
  }

  // 4. Desempenho Operadores (Tabela Desktop + Cards Mobile Apple HIG)
  const tbodyOperadores = document.getElementById('dash-tabela-operadores');
  const mobileListaOperadores = document.getElementById('dash-lista-operadores-mobile');

  if (!operadores_desempenho || operadores_desempenho.length === 0) {
    if (tbodyOperadores) tbodyOperadores.innerHTML = '<tr><td colspan="6" class="py-6 text-center text-[#86868b]">Nenhum operador ativo registrado.</td></tr>';
    if (mobileListaOperadores) mobileListaOperadores.innerHTML = '<div class="py-6 text-center text-xs text-[#86868b]">Nenhum operador ativo registrado.</div>';
  } else {
    // 1. Tabela Desktop
    if (tbodyOperadores) {
      tbodyOperadores.innerHTML = operadores_desempenho.map(o => {
        const atribuidas = parseInt(o.demandas_atribuidas || 0, 10);
        const concluidas = parseInt(o.demandas_concluidas || 0, 10);
        const taxa = atribuidas > 0 ? Math.round((concluidas / atribuidas) * 100) : 100;

        const avatarHtml = o.avatar_url
          ? `<img src="${o.avatar_url}" class="w-6 h-6 rounded-full object-cover">`
          : `<div class="w-6 h-6 rounded-full bg-blue-100 text-[#0071e3] font-bold text-[9px] flex items-center justify-center">${obterIniciais(o.nome)}</div>`;

        return `
          <tr class="hover:bg-[#fbfbfd]">
            <td class="py-3 flex items-center gap-2">
              ${avatarHtml}
              <div>
                <div class="font-semibold text-[#1d1d1f]">${escapeHTML(o.nome)}</div>
                <div class="text-[10px] text-[#86868b]">${o.email}</div>
              </div>
            </td>
            <td class="py-3 uppercase font-semibold text-slate-700">${o.setor_padrao}</td>
            <td class="py-3">
              <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold ${o.role === 'admin' ? 'bg-amber-50 text-amber-700 border border-amber-200' : 'bg-slate-100 text-slate-700'}">
                ${o.role === 'admin' ? 'Diretoria' : capitalizar(o.role)}
              </span>
            </td>
            <td class="py-3 text-center font-bold text-slate-800">${atribuidas}</td>
            <td class="py-3 text-center font-bold text-emerald-600">${concluidas}</td>
            <td class="py-3 text-right">
              <span class="text-xs font-semibold ${taxa >= 70 ? 'text-emerald-600' : 'text-amber-600'}">${taxa}%</span>
            </td>
          </tr>
        `;
      }).join('');
    }

    // 2. Cards Mobile Apple Inset
    if (mobileListaOperadores) {
      mobileListaOperadores.innerHTML = operadores_desempenho.map(o => {
        const atribuidas = parseInt(o.demandas_atribuidas || 0, 10);
        const concluidas = parseInt(o.demandas_concluidas || 0, 10);
        const taxa = atribuidas > 0 ? Math.round((concluidas / atribuidas) * 100) : 100;

        const avatarHtml = o.avatar_url
          ? `<img src="${o.avatar_url}" class="w-8 h-8 rounded-full object-cover shrink-0">`
          : `<div class="w-8 h-8 rounded-full bg-blue-100 text-[#0071e3] font-bold text-[10px] flex items-center justify-center shrink-0 border border-blue-200/60">${obterIniciais(o.nome)}</div>`;

        return `
          <div class="py-3 px-1 space-y-2.5">
            <!-- Topo: Avatar + Nome + Email + Setor -->
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2.5 min-w-0">
                ${avatarHtml}
                <div class="min-w-0">
                  <div class="font-semibold text-xs text-[#1d1d1f] truncate leading-tight">${escapeHTML(o.nome)}</div>
                  <div class="text-[10px] text-[#86868b] truncate leading-tight mt-0.5">${o.email}</div>
                </div>
              </div>
              <span class="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-blue-50 text-[#0071e3] border border-blue-200/60 shrink-0">
                ${o.setor_padrao}
              </span>
            </div>

            <!-- Grade de Métricas Apple HIG (Atribuídas | Concluídas | Eficiência) -->
            <div class="grid grid-cols-3 gap-2 bg-[#fbfbfd] p-2 rounded-xl border border-[#f2f2f7] text-center">
              <div>
                <div class="text-[10px] text-[#86868b] font-medium">Atribuídas</div>
                <div class="text-xs font-bold text-[#1d1d1f] mt-0.5">${atribuidas}</div>
              </div>
              <div>
                <div class="text-[10px] text-[#86868b] font-medium">Concluídas</div>
                <div class="text-xs font-bold text-emerald-600 mt-0.5">${concluidas}</div>
              </div>
              <div>
                <div class="text-[10px] text-[#86868b] font-medium">Eficiência</div>
                <div class="text-xs font-bold ${taxa >= 70 ? 'text-emerald-600' : 'text-amber-600'} mt-0.5">${taxa}%</div>
              </div>
            </div>
          </div>
        `;
      }).join('');
    }
  }

  if (window.feather) feather.replace();
}

// ------------------------------------------------------------------------------
// GESTÃO DE OPERADORES & ACESSOS (ADMIN)
// ------------------------------------------------------------------------------
let listaOperadoresCache = [];

async function carregarOperadoresAdmin() {
  try {
    const res = await fetch(`${API_BASE}/api/admin/operadores`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });

    if (!res.ok) {
      console.error('Erro ao carregar operadores admin');
      return;
    }

    listaOperadoresCache = await res.json();
    renderizarTabelaOperadores(listaOperadoresCache);
  } catch (err) {
    console.error('Erro ao carregar operadores:', err);
  }
}

function renderizarTabelaOperadores(operadores) {
  const tbody = document.getElementById('admin-tabela-usuarios');
  const mobileContainer = document.getElementById('admin-lista-usuarios-mobile');

  if (!operadores || operadores.length === 0) {
    if (tbody) tbody.innerHTML = '<tr><td colspan="6" class="p-8 text-center text-[#86868b]">Nenhum operador cadastrado.</td></tr>';
    if (mobileContainer) mobileContainer.innerHTML = '<div class="p-8 text-center text-xs text-[#86868b]">Nenhum operador cadastrado.</div>';
    return;
  }

  // 1. Renderizar Tabela Desktop
  if (tbody) {
    tbody.innerHTML = operadores.map(o => {
      const avatarHtml = o.avatar_url
        ? `<img src="${o.avatar_url}" class="w-8 h-8 rounded-full object-cover">`
        : `<div class="w-8 h-8 rounded-full bg-blue-100 text-[#0071e3] font-bold text-xs flex items-center justify-center">${obterIniciais(o.nome)}</div>`;

      let badgeRole = 'bg-slate-100 text-slate-700 border border-slate-200';
      if (o.role === 'admin') badgeRole = 'bg-amber-50 text-amber-700 border border-amber-200';
      if (o.role === 'supervisor') badgeRole = 'bg-indigo-50 text-indigo-700 border border-indigo-200';

      return `
        <tr class="hover:bg-[#fbfbfd] transition-colors">
          <td class="px-4 py-3 flex items-center gap-3">
            ${avatarHtml}
            <div>
              <div class="font-semibold text-[#1d1d1f]">${escapeHTML(o.nome)}</div>
              <div class="text-[10px] text-[#86868b]">Criado em ${formatarDataHora(o.created_at).split(' ')[0]}</div>
            </div>
          </td>
          <td class="px-4 py-3 text-slate-600">${escapeHTML(o.email)}</td>
          <td class="px-4 py-3">
            <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-blue-50 text-[#0071e3] border border-blue-200/60">
              ${o.setor_padrao}
            </span>
          </td>
          <td class="px-4 py-3">
            <span class="px-2.5 py-0.5 rounded-full text-[10px] font-semibold capitalize ${badgeRole}">
              ${o.role === 'admin' ? 'Diretoria Executiva' : o.role}
            </span>
          </td>
          <td class="px-4 py-3 text-center">
            <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${o.ativo ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'}">
              <span class="w-1.5 h-1.5 rounded-full ${o.ativo ? 'bg-emerald-500' : 'bg-rose-500'}"></span>
              ${o.ativo ? 'Ativo' : 'Inativo'}
            </span>
          </td>
          <td class="px-4 py-3 text-right">
            <button onclick="editarOperador('${o.id}')" class="px-2.5 py-1 text-xs font-semibold text-[#0071e3] hover:bg-blue-50 rounded-lg transition mr-1">
              Editar
            </button>
            ${o.id !== usuario.id ? `
              <button onclick="desativarOperador('${o.id}', '${escapeHTML(o.nome)}')" class="px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50 rounded-lg transition">
                ${o.ativo ? 'Desativar' : 'Reativar'}
              </button>
            ` : ''}
          </td>
        </tr>
      `;
    }).join('');
  }

  // 2. Renderizar Lista Mobile em Cards Apple HIG
  if (mobileContainer) {
    mobileContainer.innerHTML = operadores.map(o => {
      const avatarHtml = o.avatar_url
        ? `<img src="${o.avatar_url}" class="w-9 h-9 rounded-full object-cover shrink-0">`
        : `<div class="w-9 h-9 rounded-full bg-blue-100 text-[#0071e3] font-bold text-xs flex items-center justify-center shrink-0 border border-blue-200/60">${obterIniciais(o.nome)}</div>`;

      let badgeRole = 'bg-slate-100 text-slate-700 border border-slate-200';
      if (o.role === 'admin') badgeRole = 'bg-amber-50 text-amber-800 border border-amber-200';
      if (o.role === 'supervisor') badgeRole = 'bg-indigo-50 text-indigo-700 border border-indigo-200';

      return `
        <div class="p-3.5 space-y-2.5 transition-colors hover:bg-[#fbfbfd]">
          <!-- Linha 1 do Card: Avatar + Nome + E-mail + Status -->
          <div class="flex items-start justify-between gap-2.5">
            <div class="flex items-center gap-2.5 min-w-0">
              ${avatarHtml}
              <div class="min-w-0">
                <div class="font-semibold text-xs text-[#1d1d1f] truncate leading-tight">${escapeHTML(o.nome)}</div>
                <div class="text-[11px] text-[#86868b] truncate leading-tight mt-0.5">${escapeHTML(o.email)}</div>
              </div>
            </div>
            <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${o.ativo ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'}">
              <span class="w-1.5 h-1.5 rounded-full ${o.ativo ? 'bg-emerald-500' : 'bg-rose-500'}"></span>
              ${o.ativo ? 'Ativo' : 'Inativo'}
            </span>
          </div>

          <!-- Linha 2 do Card: Badges (Setor + Cargo) + Botões de Ação -->
          <div class="flex items-center justify-between gap-2 pt-2 border-t border-[#f2f2f7]">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-blue-50 text-[#0071e3] border border-blue-200/60">
                ${o.setor_padrao}
              </span>
              <span class="px-2 py-0.5 rounded-md text-[10px] font-semibold capitalize ${badgeRole}">
                ${o.role === 'admin' ? 'Diretoria' : o.role}
              </span>
            </div>

            <div class="flex items-center gap-1.5 shrink-0">
              <button onclick="editarOperador('${o.id}')" class="px-3 py-1 text-xs font-semibold text-[#0071e3] bg-blue-50 hover:bg-blue-100 rounded-lg transition active:scale-95">
                Editar
              </button>
              ${o.id !== usuario.id ? `
                <button onclick="desativarOperador('${o.id}', '${escapeHTML(o.nome)}')" class="px-2.5 py-1 text-xs font-semibold text-rose-600 bg-rose-50 hover:bg-rose-100 rounded-lg transition active:scale-95">
                  ${o.ativo ? 'Desativar' : 'Reativar'}
                </button>
              ` : ''}
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  if (window.feather) feather.replace();
}

function abrirModalNovoOperador() {
  document.getElementById('operador-id-edit').value = '';
  document.getElementById('modal-operador-titulo').textContent = 'Novo Operador';
  document.getElementById('operador-nome').value = '';
  document.getElementById('operador-email').value = '';
  document.getElementById('operador-senha').value = '';
  document.getElementById('operador-senha').required = true;
  document.getElementById('operador-senha-hint').classList.add('hidden');
  document.getElementById('operador-role').value = 'operador';
  document.getElementById('operador-setor').value = 'comercial';
  document.getElementById('operador-whatsapp').value = '';
  document.getElementById('operador-ativo-container').classList.add('hidden');

  document.getElementById('modal-operador').classList.remove('hidden');
  if (window.feather) feather.replace();
}

function editarOperador(id) {
  const op = listaOperadoresCache.find(o => o.id === id);
  if (!op) return;

  document.getElementById('operador-id-edit').value = op.id;
  document.getElementById('modal-operador-titulo').textContent = `Editar Operador — ${op.nome}`;
  document.getElementById('operador-nome').value = op.nome || '';
  document.getElementById('operador-email').value = op.email || '';
  document.getElementById('operador-senha').value = '';
  document.getElementById('operador-senha').required = false;
  document.getElementById('operador-senha-hint').classList.remove('hidden');
  document.getElementById('operador-role').value = op.role || 'operador';
  document.getElementById('operador-setor').value = op.setor_padrao || 'comercial';
  document.getElementById('operador-whatsapp').value = op.whatsapp || '';
  
  const ativoCheck = document.getElementById('operador-ativo');
  ativoCheck.checked = Boolean(op.ativo);
  document.getElementById('operador-ativo-container').classList.remove('hidden');

  document.getElementById('modal-operador').classList.remove('hidden');
  if (window.feather) feather.replace();
}

function fecharModalOperador() {
  document.getElementById('modal-operador').classList.add('hidden');
}

async function salvarOperador(e) {
  e.preventDefault();

  const id = document.getElementById('operador-id-edit').value;
  const nome = document.getElementById('operador-nome').value.trim();
  const email = document.getElementById('operador-email').value.trim();
  const senha = document.getElementById('operador-senha').value;
  const role = document.getElementById('operador-role').value;
  const setor_padrao = document.getElementById('operador-setor').value;
  const whatsapp = document.getElementById('operador-whatsapp').value.trim();
  const ativo = document.getElementById('operador-ativo').checked;

  const payload = {
    nome,
    email,
    role,
    setor_padrao,
    whatsapp,
  };

  if (senha) payload.senha = senha;
  if (id) payload.ativo = ativo;

  const url = id ? `${API_BASE}/api/admin/operadores/${id}` : `${API_BASE}/api/admin/operadores`;
  const method = id ? 'PUT' : 'POST';

  try {
    const res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify(payload)
    });

    const data = await res.json();
    if (!res.ok) {
      alert(data.error || 'Erro ao salvar operador');
      return;
    }

    fecharModalOperador();
    carregarOperadoresAdmin();
    alert(id ? 'Operador atualizado com sucesso!' : 'Novo operador cadastrado com sucesso!');
  } catch (err) {
    console.error('Erro ao salvar operador:', err);
    alert('Erro de conexão ao salvar operador');
  }
}

async function desativarOperador(id, nome) {
  const op = listaOperadoresCache.find(o => o.id === id);
  const acao = op && op.ativo ? 'desativar' : 'reativar';
  if (!confirm(`Deseja realmente ${acao} o acesso de ${nome}?`)) return;

  try {
    const res = await fetch(`${API_BASE}/api/admin/operadores/${id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ ativo: !op.ativo })
    });

    if (res.ok) {
      carregarOperadoresAdmin();
    } else {
      const err = await res.json();
      alert(err.error || `Erro ao ${acao} operador`);
    }
  } catch (err) {
    console.error('Erro ao alterar status do operador:', err);
  }
}

// ==============================================================================
// CATÁLOGO DE CLIENTES & LAUDOS VIGENTES (APPLE HIG)
// ==============================================================================
let listaClientesCache = [];
let filtroStatusClientesAtual = 'todos';
let debounceBuscaClientesTimeout = null;
let clienteDetalhesAtivo = null;

async function carregarClientes() {
  if (!token) return;
  const busca = (document.getElementById('clientes-busca')?.value || '').trim();
  const ordenar = document.getElementById('clientes-ordenar')?.value || 'nome_asc';
  const filtro = filtroStatusClientesAtual;

  const tbody = document.getElementById('clientes-tabela-corpo');
  const listaMobile = document.getElementById('clientes-lista-mobile');

  try {
    const params = new URLSearchParams({ ordenar, filtro });
    if (busca) params.append('busca', busca);

    const res = await fetch(`${API_BASE}/api/clientes?${params.toString()}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });

    if (!res.ok) throw new Error('Falha ao consultar clientes');
    const clientes = await res.json();
    listaClientesCache = clientes;

    const contadorTotal = document.getElementById('clientes-contador-total');
    if (contadorTotal) contadorTotal.textContent = clientes.length;

    renderizarClientes(clientes);
  } catch (err) {
    console.error('Erro ao carregar clientes:', err);
    if (tbody) tbody.innerHTML = '<tr><td colspan="6" class="p-8 text-center text-rose-500">Erro ao carregar clientes.</td></tr>';
    if (listaMobile) listaMobile.innerHTML = '<div class="p-8 text-center text-rose-500 bg-white rounded-2xl border border-rose-200">Erro ao carregar clientes.</div>';
  }
}

function filtrarStatusClientes(status) {
  filtroStatusClientesAtual = status;
  
  // Atualiza classes dos botões segmentados (Apple Segmented Control HIG)
  ['todos', 'vencido', 'alerta_15d', 'alerta_30d', 'normal'].forEach(s => {
    const btn = document.getElementById(`filtro-cliente-${s}`);
    if (!btn) return;
    if (s === status) {
      btn.className = 'flex-1 min-w-[65px] py-1 px-2 rounded-lg text-xs font-semibold bg-white text-[#1d1d1f] shadow-xs transition text-center whitespace-nowrap';
    } else {
      btn.className = 'flex-1 min-w-[65px] py-1 px-2 rounded-lg text-xs font-medium text-[#86868b] hover:text-[#1d1d1f] transition text-center whitespace-nowrap';
    }
  });

  carregarClientes();
}

function debounceBuscarClientes() {
  clearTimeout(debounceBuscaClientesTimeout);
  debounceBuscaClientesTimeout = setTimeout(() => {
    carregarClientes();
  }, 300);
}

function renderizarClientes(clientes) {
  const tbody = document.getElementById('clientes-tabela-corpo');
  const listaMobile = document.getElementById('clientes-lista-mobile');

  if (clientes.length === 0) {
    if (tbody) tbody.innerHTML = '<tr><td colspan="6" class="p-8 text-center text-[#86868b]">Nenhuma empresa cliente encontrada neste filtro.</td></tr>';
    if (listaMobile) listaMobile.innerHTML = '<div class="p-8 text-center text-xs text-[#86868b] bg-white rounded-2xl border border-[#e5e5ea]">Nenhuma empresa cliente encontrada neste filtro.</div>';
    return;
  }

  // 1. Desktop Table
  if (tbody) {
    tbody.innerHTML = clientes.map(c => {
      const pgrBadge = obterBadgeStatusDocumento(c.pgr_status, c.pgr_vencimento);
      const pcmsoBadge = obterBadgeStatusDocumento(c.pcmso_status, c.pcmso_vencimento);
      const statusEmpresaBadge = c.total_demandas > 0 
        ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200/60">${c.total_demandas} Demanda(s)</span>`
        : `<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/60">Em Dia</span>`;

      return `
        <tr class="hover:bg-[#fbfbfd] transition cursor-pointer" onclick="abrirModalClienteDetalhes('${c.id}')">
          <td class="px-5 py-3.5">
            <div class="font-bold text-[#1d1d1f]">${escapeHTML(c.nome_fantasia || c.razao_social)}</div>
            ${c.nome_fantasia && c.nome_fantasia !== c.razao_social ? `<div class="text-[10px] text-[#86868b] mt-0.5 truncate max-w-xs">${escapeHTML(c.razao_social)}</div>` : ''}
          </td>
          <td class="px-4 py-3.5 font-mono text-[11px] text-slate-600">${c.cnpj}</td>
          <td class="px-4 py-3.5">${pgrBadge}</td>
          <td class="px-4 py-3.5">${pcmsoBadge}</td>
          <td class="px-4 py-3.5 text-center">${statusEmpresaBadge}</td>
          <td class="px-5 py-3.5 text-right">
            <button onclick="event.stopPropagation(); abrirModalClienteDetalhes('${c.id}')"
              class="px-3 py-1 bg-white hover:bg-slate-100 text-[#0071e3] border border-blue-200/60 rounded-xl text-xs font-semibold shadow-2xs transition">
              Ver Detalhes
            </button>
          </td>
        </tr>
      `;
    }).join('');
  }

  // 2. Mobile Inset Grouped Cards
  if (listaMobile) {
    listaMobile.innerHTML = clientes.map(c => {
      const pgrBadge = obterBadgeStatusDocumento(c.pgr_status, c.pgr_vencimento, true);
      const pcmsoBadge = obterBadgeStatusDocumento(c.pcmso_status, c.pcmso_vencimento, true);

      return `
        <div onclick="abrirModalClienteDetalhes('${c.id}')"
          class="p-4 bg-white border border-[#e5e5ea] rounded-2xl shadow-xs space-y-3 cursor-pointer active:scale-[0.99] transition">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <h3 class="text-xs font-bold text-[#1d1d1f] leading-tight truncate">${escapeHTML(c.nome_fantasia || c.razao_social)}</h3>
              <p class="text-[11px] font-mono text-[#86868b] mt-0.5">${c.cnpj}</p>
            </div>
            <div class="shrink-0 flex items-center gap-1">
              ${c.total_demandas > 0 ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200/60">${c.total_demandas} Dem.</span>` : ''}
              <i data-feather="chevron-right" class="w-4 h-4 text-[#86868b]"></i>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-2 pt-2 border-t border-[#f2f2f7]">
            <div class="bg-[#fbfbfd] p-2 rounded-xl border border-[#f2f2f7]">
              <div class="text-[10px] text-[#86868b] font-medium">PGR</div>
              <div class="mt-0.5">${pgrBadge}</div>
            </div>
            <div class="bg-[#fbfbfd] p-2 rounded-xl border border-[#f2f2f7]">
              <div class="text-[10px] text-[#86868b] font-medium">PCMSO</div>
              <div class="mt-0.5">${pcmsoBadge}</div>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  if (window.feather) feather.replace();
}

function obterBadgeStatusDocumento(status, vencimento, mobile = false) {
  if (!vencimento) {
    return `<span class="text-[10px] text-[#86868b] font-medium">Não cadastrado</span>`;
  }
  const dataFormatada = formatarDataBR(vencimento);
  
  if (status === 'vencido') {
    return `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200/60">Vencido (${dataFormatada})</span>`;
  }
  if (status === 'alerta_15d') {
    return `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200/60 animate-pulse">15D (${dataFormatada})</span>`;
  }
  if (status === 'alerta_30d') {
    return `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200/60">30D (${dataFormatada})</span>`;
  }
  if (status === 'alerta_60d') {
    return `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-[#0071e3] border border-blue-200/60">60D (${dataFormatada})</span>`;
  }
  return `<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/60">${dataFormatada}</span>`;
}

// ------------------------------------------------------------------------------
// MODAL DE DETALHES DO CLIENTE (TELA CHEIA APPLE HIG)
// ------------------------------------------------------------------------------
let colaboradoresDetalhesCache = [];
let eventosDetalhesCache = [];
let abaClienteDetalheAtual = 'laudos';

async function abrirModalClienteDetalhes(id, abaInicial = 'laudos') {
  const modal = document.getElementById('modal-cliente-detalhes');
  if (!modal) return;
  modal.classList.remove('hidden');

  trocarAbaClienteDetalhe(abaInicial);

  try {
    const res = await fetch(`${API_BASE}/api/clientes/${id}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) throw new Error('Erro ao carregar detalhes');
    const data = await res.json();
    clienteDetalhesAtivo = data;

    const { empresa, laudos, conversas, colaboradores, eventos } = data;
    colaboradoresDetalhesCache = colaboradores || [];
    eventosDetalhesCache = eventos || [];

    // Cabeçalho
    const elIniciais = document.getElementById('detalhe-empresa-iniciais');
    if (elIniciais) elIniciais.textContent = obterIniciais(empresa.nome_fantasia || empresa.razao_social);
    
    const elNome = document.getElementById('cliente-detalhe-empresa-nome');
    if (elNome) elNome.textContent = empresa.nome_fantasia || empresa.razao_social;
    
    const elCnpj = document.getElementById('cliente-detalhe-empresa-cnpj');
    if (elCnpj) {
      const respTxt = empresa.responsavel_rh ? ` • RH: ${empresa.responsavel_rh}` : '';
      elCnpj.textContent = `CNPJ: ${empresa.cnpj} • Contato: ${empresa.telefone_whatsapp || 'Não informado'} • Email: ${empresa.email_contato || 'Não informado'}${respTxt}`;
    }

    const elStatusBadge = document.getElementById('detalhe-empresa-status-badge');
    if (elStatusBadge) {
      const st = (empresa.status || 'ativo').toLowerCase();
      elStatusBadge.textContent = st.toUpperCase();
      const mapCls = {
        ativo: 'bg-emerald-50 text-emerald-700 border-emerald-200/60',
        pendente: 'bg-amber-50 text-amber-700 border-amber-200/60',
        inativo: 'bg-slate-100 text-slate-600 border-slate-200',
        bloqueado: 'bg-rose-50 text-rose-700 border-rose-200/60'
      };
      elStatusBadge.className = `text-[10px] font-bold px-2 py-0.5 rounded-full border ${mapCls[st] || mapCls.ativo}`;
    }

    // Badges das Abas
    const badgeLaudos = document.getElementById('tab-badge-laudos');
    if (badgeLaudos) badgeLaudos.textContent = (laudos || []).length;

    const badgeColab = document.getElementById('tab-badge-colaboradores');
    if (badgeColab) badgeColab.textContent = (colaboradores || []).length;

    const badgeWaha = document.getElementById('tab-badge-whatsapp');
    if (badgeWaha) badgeWaha.textContent = (conversas || []).length;

    // Resumo Executivo KPIs
    const pgr = (laudos || []).find(l => l.tipo_documento === 'PGR');
    const pcmso = (laudos || []).find(l => l.tipo_documento === 'PCMSO');

    const kpiGrau = document.getElementById('kpi-detalhe-grau-risco');
    if (kpiGrau) kpiGrau.textContent = `Grau ${empresa.grau_risco || 1}`;

    const kpiPgrVenc = document.getElementById('kpi-detalhe-pgr-venc');
    if (kpiPgrVenc) kpiPgrVenc.textContent = pgr ? formatarDataBR(pgr.data_vencimento) : 'Pendente';

    const kpiPgrStatus = document.getElementById('kpi-detalhe-pgr-status');
    if (kpiPgrStatus) {
      kpiPgrStatus.innerHTML = pgr ? obterBadgeStatusDocumento(pgr.status_alerta, pgr.data_vencimento) : '<span class="text-rose-500 font-bold">Pendente</span>';
    }

    const kpiPcmsoVenc = document.getElementById('kpi-detalhe-pcmso-venc');
    if (kpiPcmsoVenc) kpiPcmsoVenc.textContent = pcmso ? formatarDataBR(pcmso.data_vencimento) : 'Pendente';

    const kpiPcmsoStatus = document.getElementById('kpi-detalhe-pcmso-status');
    if (kpiPcmsoStatus) {
      kpiPcmsoStatus.innerHTML = pcmso ? obterBadgeStatusDocumento(pcmso.status_alerta, pcmso.data_vencimento) : '<span class="text-rose-500 font-bold">Pendente</span>';
    }

    const kpiColab = document.getElementById('kpi-detalhe-colaboradores');
    if (kpiColab) kpiColab.textContent = `${(colaboradores || []).length}`;

    // 1. Renderiza Aba Laudos
    renderizarDetalhesLaudos(laudos);

    // 2. Renderiza Aba Calendário
    renderizarDetalhesCalendario(laudos, colaboradores, eventos);

    // 3. Renderiza Aba Colaboradores
    renderizarDetalhesColaboradores(colaboradores);

    // 4. Renderiza Aba WhatsApp
    renderizarDetalhesWhatsApp(conversas, empresa);

    if (window.feather) feather.replace();
  } catch (err) {
    console.error('Erro ao abrir detalhes:', err);
  }
}

function fecharModalClienteDetalhes() {
  const modal = document.getElementById('modal-cliente-detalhes');
  if (modal) modal.classList.add('hidden');
  clienteDetalhesAtivo = null;
  colaboradoresDetalhesCache = [];
}

// Fechamento com tecla Escape
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const subModals = [
      ['modal-editar-empresa', fecharModalEditarEmpresa],
      ['modal-colaborador', fecharModalColaborador],
      ['modal-evento-calendario', fecharModalEventoCalendario]
    ];
    for (const [mid, fn] of subModals) {
      const el = document.getElementById(mid);
      if (el && !el.classList.contains('hidden')) {
        fn();
        return;
      }
    }
    const modal = document.getElementById('modal-cliente-detalhes');
    if (modal && !modal.classList.contains('hidden')) {
      fecharModalClienteDetalhes();
    }
  }
});

function trocarAbaClienteDetalhe(aba) {
  abaClienteDetalheAtual = aba;
  ['laudos', 'calendario', 'colaboradores', 'whatsapp', 'arquivos'].forEach(a => {
    const container = document.getElementById(`cliente-aba-${a}`);
    const btn = document.getElementById(`tab-btn-cliente-${a}`);
    if (container) {
      if (a === aba) container.classList.remove('hidden');
      else container.classList.add('hidden');
    }
    if (btn) {
      if (a === aba) {
        btn.className = 'flex-1 sm:flex-initial px-3 sm:px-4 py-1.5 rounded-lg text-xs font-semibold bg-white text-[#1d1d1f] shadow-xs flex items-center justify-center gap-1.5 transition whitespace-nowrap';
      } else {
        btn.className = 'flex-1 sm:flex-initial px-3 sm:px-4 py-1.5 rounded-lg text-xs font-medium text-[#86868b] hover:text-[#1d1d1f] flex items-center justify-center gap-1.5 transition whitespace-nowrap';
      }
    }
  });

  if (aba === 'arquivos' && typeof window.carregarArquivosDellDoCliente === 'function' && clienteDetalhesAtivo?.empresa) {
    const emp = clienteDetalhesAtivo.empresa;
    window.carregarArquivosDellDoCliente(emp.pasta_dell || '', emp.razao_social || emp.nome_fantasia || '');
  }

  if (window.feather) feather.replace();
}

// ------------------------------------------------------------------------------
// WHITE LABEL DA EMPRESA CONTRATANTE (IDENTIDADE VISUAL DA PLATAFORMA)
// ------------------------------------------------------------------------------
let configWhiteLabelPlataforma = null;

async function carregarWhiteLabelPlataforma() {
  try {
    const res = await fetch(`${API_BASE}/api/plataforma/white-label`);
    if (!res.ok) return;
    const cfg = await res.json();
    configWhiteLabelPlataforma = cfg;

    aplicarWhiteLabelNaInterface(cfg);

    // Preenche o formulário da aba Admin se os inputs existirem
    const elNome = document.getElementById('wl-plat-nome');
    if (elNome) elNome.value = cfg.nome_plataforma || 'VitaCare Ocupacional';

    const elSlogan = document.getElementById('wl-plat-slogan');
    if (elSlogan) elSlogan.value = cfg.slogan || '';

    const elRazao = document.getElementById('wl-plat-razao');
    if (elRazao) elRazao.value = cfg.razao_social || '';

    const elCnpj = document.getElementById('wl-plat-cnpj');
    if (elCnpj) elCnpj.value = cfg.cnpj || '';

    const elLogo = document.getElementById('wl-plat-logo');
    if (elLogo) elLogo.value = cfg.logo_url || 'img/logo-vitacare.png';

    const elCorPrim = document.getElementById('wl-plat-cor-primaria');
    if (elCorPrim) elCorPrim.value = cfg.cor_primaria || '#0071e3';

    const elCorPrimHex = document.getElementById('wl-plat-cor-primaria-hex');
    if (elCorPrimHex) elCorPrimHex.value = (cfg.cor_primaria || '#0071e3').toUpperCase();

    const elEmail = document.getElementById('wl-plat-email');
    if (elEmail) elEmail.value = cfg.email_suporte || '';

    const elTel = document.getElementById('wl-plat-telefone');
    if (elTel) elTel.value = cfg.telefone_suporte || '';

    const elRodape = document.getElementById('wl-plat-rodape');
    if (elRodape) elRodape.value = cfg.texto_rodape || '';

    atualizarPreviewWhiteLabelPlataforma();
  } catch (err) {
    console.warn('[WhiteLabel Plataforma Load Warning]:', err.message);
  }
}

function aplicarWhiteLabelNaInterface(cfg) {
  if (!cfg) return;

  const nome = cfg.nome_plataforma || 'VitaCare Ocupacional';
  const slogan = cfg.slogan || 'Central Multiatendente & Gestão Integrada de SST';
  const logoUrl = cfg.logo_url || 'img/logo-vitacare.png';
  const corPrimaria = cfg.cor_primaria || '#0071e3';

  // 1. Atualizar Título do Navegador
  document.title = `${nome} — ${slogan}`;

  // 2. Atualizar Logotipos no Topbar, Drawer e Login
  document.querySelectorAll('.brand-logo-img').forEach(img => {
    img.src = logoUrl;
    img.alt = nome;
  });

  // 3. Atualizar Nomes da Marca
  document.querySelectorAll('.brand-name-text').forEach(el => {
    el.textContent = nome;
  });

  // 4. Atualizar Rodapé da Sidebar
  const elFooter = document.getElementById('sidebar-brand-footer');
  if (elFooter && cfg.texto_rodape) {
    elFooter.textContent = cfg.texto_rodape;
  }

  // 5. Aplicar Cor Primária via CSS Variable
  document.documentElement.style.setProperty('--cor-primaria-plataforma', corPrimaria);
}

function atualizarPreviewWhiteLabelPlataforma() {
  const nome = (document.getElementById('wl-plat-nome')?.value || '').trim() || 'VitaCare Ocupacional';
  const slogan = (document.getElementById('wl-plat-slogan')?.value || '').trim() || 'Central Multiatendente & Gestão Integrada de SST';
  const logoUrl = (document.getElementById('wl-plat-logo')?.value || '').trim() || 'img/logo-vitacare.png';
  const corPrimaria = document.getElementById('wl-plat-cor-primaria')?.value || '#0071e3';
  const rodape = (document.getElementById('wl-plat-rodape')?.value || '').trim() || 'VitaCare Ocupacional • Todos os direitos reservados';

  // Preview Mini Logo e Miniatura do Formulário
  const imgLogo = document.getElementById('preview-plat-logo-img');
  if (imgLogo) {
    imgLogo.src = logoUrl;
    imgLogo.alt = nome;
  }
  const imgThumb = document.getElementById('wl-plat-logo-thumb');
  if (imgThumb) {
    imgThumb.src = logoUrl;
    imgThumb.alt = nome;
  }
  const logoStatus = document.getElementById('wl-plat-logo-status');
  if (logoStatus) {
    logoStatus.textContent = logoUrl === 'img/logo-vitacare.png'
      ? 'Logotipo oficial padrão VitaCare'
      : 'Logotipo personalizado enviado';
  }

  // Preview Títulos e Textos
  const elTitCentral = document.getElementById('preview-plat-titulo-central');
  if (elTitCentral) elTitCentral.textContent = nome;

  const elSlogCentral = document.getElementById('preview-plat-slogan-central');
  if (elSlogCentral) elSlogCentral.textContent = slogan;

  const elRodCentral = document.getElementById('preview-plat-rodape-central');
  if (elRodCentral) elRodCentral.textContent = rodape;

  // Preview Cores
  const elItemAtivo = document.getElementById('preview-plat-item-ativo');
  if (elItemAtivo) elItemAtivo.style.backgroundColor = corPrimaria;

  const elBtnAcao = document.getElementById('preview-plat-btn-acao');
  if (elBtnAcao) elBtnAcao.style.backgroundColor = corPrimaria;

  if (window.feather) feather.replace();
}

function sincronizarCorPlataformaPicker(cor) {
  const hexInput = document.getElementById('wl-plat-cor-primaria-hex');
  if (hexInput) hexInput.value = (cor || '#0071e3').toUpperCase();
  atualizarPreviewWhiteLabelPlataforma();
}

async function enviarLogoWhiteLabelPlataforma(file) {
  if (!file) return;
  const feedback = document.getElementById('wl-plat-feedback-msg');
  const btn = document.getElementById('wl-plat-logo-upload-btn');
  const fileInput = document.getElementById('wl-plat-logo-file');

  if (file.size > 5 * 1024 * 1024) {
    if (feedback) {
      feedback.textContent = '❌ O logotipo deve ter no máximo 5 MB.';
      feedback.className = 'text-xs text-rose-600 font-semibold';
      feedback.classList.remove('hidden');
    }
    if (fileInput) fileInput.value = '';
    return;
  }

  const reader = new FileReader();
  reader.onload = async () => {
    try {
      if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<span>Enviando...</span>';
      }
      const tk = localStorage.getItem('vitacare_token');
      const res = await fetch(`${API_BASE}/api/plataforma/white-label/logo`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${tk}`
        },
        body: JSON.stringify({
          nome_arquivo: file.name,
          conteudo_base64: reader.result
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao enviar logotipo');

      const elLogo = document.getElementById('wl-plat-logo');
      if (elLogo) elLogo.value = data.logo_url;

      if (configWhiteLabelPlataforma) {
        configWhiteLabelPlataforma.logo_url = data.logo_url;
        aplicarWhiteLabelNaInterface(configWhiteLabelPlataforma);
      }
      atualizarPreviewWhiteLabelPlataforma();

      if (feedback) {
        feedback.textContent = '✅ Logotipo enviado e aplicado com sucesso!';
        feedback.className = 'text-xs text-emerald-600 font-semibold';
        feedback.classList.remove('hidden');
        setTimeout(() => feedback.classList.add('hidden'), 4000);
      }
    } catch (err) {
      if (feedback) {
        feedback.textContent = '❌ Erro no upload: ' + err.message;
        feedback.className = 'text-xs text-rose-600 font-semibold';
        feedback.classList.remove('hidden');
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<i data-feather="upload" class="w-3.5 h-3.5"></i><span>Enviar Logotipo</span>';
        if (window.feather) feather.replace();
      }
      if (fileInput) fileInput.value = '';
    }
  };
  reader.readAsDataURL(file);
}

function sincronizarCorPlataformaHex(hex) {
  if (/^#[0-9A-Fa-f]{6}$/.test(hex.trim())) {
    const colorPicker = document.getElementById('wl-plat-cor-primaria');
    if (colorPicker) colorPicker.value = hex.trim();
    atualizarPreviewWhiteLabelPlataforma();
  }
}

function aplicarPresetCorPlataforma(cor) {
  const colorPicker = document.getElementById('wl-plat-cor-primaria');
  if (colorPicker) colorPicker.value = cor;
  const hexInput = document.getElementById('wl-plat-cor-primaria-hex');
  if (hexInput) hexInput.value = cor.toUpperCase();
  atualizarPreviewWhiteLabelPlataforma();
}

async function salvarConfiguracaoWhiteLabelPlataforma() {
  const nome = (document.getElementById('wl-plat-nome')?.value || '').trim() || 'VitaCare Ocupacional';
  const slogan = (document.getElementById('wl-plat-slogan')?.value || '').trim();
  const razao = (document.getElementById('wl-plat-razao')?.value || '').trim();
  const cnpj = (document.getElementById('wl-plat-cnpj')?.value || '').trim();
  const logoUrl = (document.getElementById('wl-plat-logo')?.value || '').trim() || 'img/logo-vitacare.png';
  const corPrimaria = document.getElementById('wl-plat-cor-primaria')?.value || '#0071e3';
  const email = (document.getElementById('wl-plat-email')?.value || '').trim();
  const tel = (document.getElementById('wl-plat-telefone')?.value || '').trim();
  const rodape = (document.getElementById('wl-plat-rodape')?.value || '').trim();

  const feedback = document.getElementById('wl-plat-feedback-msg');

  try {
    const token = localStorage.getItem('vitacare_token');
    const res = await fetch(`${API_BASE}/api/plataforma/white-label`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({
        nome_plataforma: nome,
        slogan,
        razao_social: razao,
        cnpj,
        logo_url: logoUrl,
        cor_primaria: corPrimaria,
        cor_secundaria: '#f5f5f7',
        cor_accent: '#f89301',
        email_suporte: email,
        telefone_suporte: tel,
        texto_rodape: rodape
      })
    });

    if (!res.ok) throw new Error('Falha ao salvar identidade da plataforma');
    const data = await res.json();
    configWhiteLabelPlataforma = data.config;

    // Aplica imediatamente em todos os elementos da página
    aplicarWhiteLabelNaInterface(data.config);

    if (feedback) {
      feedback.textContent = '✅ Identidade visual da plataforma salva com sucesso!';
      feedback.className = 'text-xs text-emerald-600 font-semibold';
      feedback.classList.remove('hidden');
      setTimeout(() => feedback.classList.add('hidden'), 4000);
    }
  } catch (err) {
    if (feedback) {
      feedback.textContent = '❌ Erro ao salvar: ' + err.message;
      feedback.className = 'text-xs text-rose-600 font-semibold';
      feedback.classList.remove('hidden');
    }
  }
}

async function restaurarPadraoVitaCare() {
  if (!confirm('Deseja restaurar as cores e logotipo padrão da VitaCare Ocupacional?')) return;

  const padrao = {
    nome_plataforma: 'VitaCare Ocupacional',
    slogan: 'Central Multiatendente & Gestão Integrada de SST',
    razao_social: 'VitaCare Medicina e Segurança Ocupacional Ltda',
    cnpj: '37.960.400/0001-59',
    logo_url: 'img/logo-vitacare.png',
    cor_primaria: '#0071e3',
    cor_secundaria: '#f5f5f7',
    cor_accent: '#f89301',
    email_suporte: 'suporte@vitacare.com.br',
    telefone_suporte: '(11) 4002-8922',
    texto_rodape: 'VitaCare Ocupacional • Todos os direitos reservados'
  };

  const elNome = document.getElementById('wl-plat-nome');
  if (elNome) elNome.value = padrao.nome_plataforma;

  const elSlogan = document.getElementById('wl-plat-slogan');
  if (elSlogan) elSlogan.value = padrao.slogan;

  const elRazao = document.getElementById('wl-plat-razao');
  if (elRazao) elRazao.value = padrao.razao_social;

  const elCnpj = document.getElementById('wl-plat-cnpj');
  if (elCnpj) elCnpj.value = padrao.cnpj;

  const elLogo = document.getElementById('wl-plat-logo');
  if (elLogo) elLogo.value = padrao.logo_url;

  const elCorPrim = document.getElementById('wl-plat-cor-primaria');
  if (elCorPrim) elCorPrim.value = padrao.cor_primaria;

  const elCorPrimHex = document.getElementById('wl-plat-cor-primaria-hex');
  if (elCorPrimHex) elCorPrimHex.value = padrao.cor_primaria.toUpperCase();

  const elEmail = document.getElementById('wl-plat-email');
  if (elEmail) elEmail.value = padrao.email_suporte;

  const elTel = document.getElementById('wl-plat-telefone');
  if (elTel) elTel.value = padrao.telefone_suporte;

  const elRodape = document.getElementById('wl-plat-rodape');
  if (elRodape) elRodape.value = padrao.texto_rodape;

  atualizarPreviewWhiteLabelPlataforma();
  await salvarConfiguracaoWhiteLabelPlataforma();
}

function renderizarDetalhesLaudos(laudos) {
  const cardsContainer = document.getElementById('detalhe-cliente-cards-laudos');
  const tabelaTbody = document.getElementById('detalhe-cliente-tabela-laudos');
  const listaMobile = document.getElementById('detalhe-cliente-lista-laudos-mobile');

  const pgr = (laudos || []).find(l => l.tipo_documento === 'PGR');
  const pcmso = (laudos || []).find(l => l.tipo_documento === 'PCMSO');

  if (cardsContainer) {
    cardsContainer.innerHTML = `
      <div class="p-4 sm:p-5 bg-white border border-[#e5e5ea] rounded-2xl shadow-2xs space-y-3">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold text-[#1d1d1f] uppercase tracking-wider flex items-center gap-2">
            <i data-feather="file-text" class="w-4 h-4 text-blue-500"></i> PGR (Gerenciamento de Riscos)
          </span>
          ${pgr ? obterBadgeStatusDocumento(pgr.status_alerta, pgr.data_vencimento) : '<span class="text-xs text-[#86868b]">Pendente</span>'}
        </div>
        <p class="text-xs text-slate-700 font-medium break-all">${pgr ? escapeHTML(pgr.numero_laudo) : 'Nenhum PGR recente registrado.'}</p>
        <div class="text-[11px] text-[#86868b] pt-1 border-t border-[#f2f2f7] flex items-center justify-between">
          <span>${pgr ? `Emissão: ${formatarDataBR(pgr.data_emissao)}` : ''}</span>
          <span class="font-bold text-slate-800">${pgr ? `Vence em: ${formatarDataBR(pgr.data_vencimento)}` : ''}</span>
        </div>
      </div>

      <div class="p-4 sm:p-5 bg-white border border-[#e5e5ea] rounded-2xl shadow-2xs space-y-3">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold text-[#1d1d1f] uppercase tracking-wider flex items-center gap-2">
            <i data-feather="heart" class="w-4 h-4 text-rose-500"></i> PCMSO (Saúde Ocupacional)
          </span>
          ${pcmso ? obterBadgeStatusDocumento(pcmso.status_alerta, pcmso.data_vencimento) : '<span class="text-xs text-[#86868b]">Pendente</span>'}
        </div>
        <p class="text-xs text-slate-700 font-medium break-all">${pcmso ? escapeHTML(pcmso.numero_laudo) : 'Nenhum PCMSO recente registrado.'}</p>
        <div class="text-[11px] text-[#86868b] pt-1 border-t border-[#f2f2f7] flex items-center justify-between">
          <span>${pcmso ? `Emissão: ${formatarDataBR(pcmso.data_emissao)}` : ''}</span>
          <span class="font-bold text-slate-800">${pcmso ? `Vence em: ${formatarDataBR(pcmso.data_vencimento)}` : ''}</span>
        </div>
      </div>
    `;
  }

  // Tabela Desktop
  if (tabelaTbody) {
    if (!laudos || laudos.length === 0) {
      tabelaTbody.innerHTML = '<tr><td colspan="5" class="p-6 text-center text-[#86868b]">Nenhum laudo registrado no acervo.</td></tr>';
    } else {
      tabelaTbody.innerHTML = laudos.map(l => `
        <tr class="hover:bg-[#fbfbfd]">
          <td class="px-5 py-3 font-bold text-[#1d1d1f]">${l.tipo_documento}</td>
          <td class="px-5 py-3 text-slate-600 truncate max-w-sm" title="${escapeHTML(l.numero_laudo)}">${escapeHTML(l.numero_laudo)}</td>
          <td class="px-5 py-3 text-[#86868b]">${formatarDataBR(l.data_emissao)}</td>
          <td class="px-5 py-3 font-semibold text-slate-800">${formatarDataBR(l.data_vencimento)}</td>
          <td class="px-5 py-3 text-center">${obterBadgeStatusDocumento(l.status_alerta, l.data_vencimento)}</td>
        </tr>
      `).join('');
    }
  }

  // Lista Mobile
  if (listaMobile) {
    if (!laudos || laudos.length === 0) {
      listaMobile.innerHTML = '<div class="p-6 text-center text-xs text-[#86868b]">Nenhum laudo registrado no acervo.</div>';
    } else {
      listaMobile.innerHTML = laudos.map(l => `
        <div class="p-3.5 space-y-2">
          <div class="flex items-center justify-between">
            <span class="font-bold text-xs text-[#1d1d1f]">${l.tipo_documento}</span>
            ${obterBadgeStatusDocumento(l.status_alerta, l.data_vencimento, true)}
          </div>
          <p class="text-xs text-slate-600 break-all">${escapeHTML(l.numero_laudo)}</p>
          <div class="text-[11px] text-[#86868b] flex items-center justify-between pt-1">
            <span>Emissão: ${formatarDataBR(l.data_emissao)}</span>
            <span class="font-semibold text-slate-800">Vencimento: ${formatarDataBR(l.data_vencimento)}</span>
          </div>
        </div>
      `).join('');
    }
  }
}

function renderizarDetalhesCalendario(laudos, colaboradores, eventosManuais) {
  const container = document.getElementById('detalhe-cliente-timeline');
  if (!container) return;

  const filtro = document.getElementById('filtro-calendario-tipo')?.value || 'todos';
  const manuais = eventosManuais !== undefined ? eventosManuais : eventosDetalhesCache;

  const tipoMeta = {
    vistoria: { label: 'Vistoria Técnica', icone: 'clipboard', cor: 'text-indigo-700 bg-indigo-50 border-indigo-200/60' },
    treinamento: { label: 'Treinamento NR', icone: 'award', cor: 'text-amber-700 bg-amber-50 border-amber-200/60' },
    reuniao: { label: 'Reunião', icone: 'users', cor: 'text-sky-700 bg-sky-50 border-sky-200/60' },
    renovacao: { label: 'Renovação', icone: 'refresh-cw', cor: 'text-[#0071e3] bg-blue-50 border-blue-200/60' },
    exame: { label: 'Exame', icone: 'activity', cor: 'text-emerald-700 bg-emerald-50 border-emerald-200/60' },
    outro: { label: 'Evento', icone: 'calendar', cor: 'text-slate-700 bg-slate-100 border-slate-200' }
  };

  const itens = [];

  (manuais || []).forEach(ev => {
    const meta = tipoMeta[ev.tipo] || tipoMeta.outro;
    itens.push({
      id: ev.id,
      origem: 'manual',
      titulo: ev.titulo,
      data: ev.data_evento,
      hora: ev.hora_evento || '',
      status: ev.status || 'previsto',
      tipoLabel: meta.label,
      icone: meta.icone,
      cor: meta.cor,
      desc: [ev.responsavel ? `Resp.: ${escapeHTML(ev.responsavel)}` : '', ev.observacoes ? escapeHTML(ev.observacoes) : ''].filter(Boolean).join(' • ') || 'Evento agendado no calendário'
    });
  });

  (laudos || []).forEach(l => {
    itens.push({
      origem: 'automatico',
      titulo: `Renovação de ${l.tipo_documento}`,
      data: l.data_vencimento,
      hora: '',
      status: 'previsto',
      tipoLabel: 'Automático',
      icone: 'file-text',
      cor: 'text-[#0071e3] bg-blue-50 border-blue-200/60',
      desc: `Vencimento do laudo ${escapeHTML(l.numero_laudo)}`
    });
  });

  (colaboradores || []).forEach(c => {
    if (c.data_proximo_periodico) {
      itens.push({
        origem: 'automatico',
        titulo: `Exame Periódico — ${escapeHTML(c.nome)}`,
        data: c.data_proximo_periodico,
        hora: '',
        status: 'previsto',
        tipoLabel: 'Automático',
        icone: 'activity',
        cor: 'text-emerald-700 bg-emerald-50 border-emerald-200/60',
        desc: `Cargo: ${escapeHTML(c.cargo || 'Geral')} • Setor: ${escapeHTML(c.setor || 'Operacional')}`
      });
    }
  });

  const filtrados = itens.filter(item => {
    if (filtro === 'manual') return item.origem === 'manual';
    if (filtro === 'automatico') return item.origem === 'automatico';
    if (filtro === 'concluido') return item.status === 'concluido';
    return true;
  });

  filtrados.sort((a, b) => new Date(a.data) - new Date(b.data));

  if (filtrados.length === 0) {
    container.innerHTML = '<div class="p-8 text-center text-xs text-[#86868b] bg-white rounded-2xl border border-[#e5e5ea]">Nenhum evento encontrado para este filtro. Clique em <strong>+ Novo Evento</strong> para agendar.</div>';
    return;
  }

  container.innerHTML = filtrados.map(e => {
    const isConcluido = e.status === 'concluido';
    const isCancelado = e.status === 'cancelado';
    const statusBadge = e.origem === 'manual'
      ? (isConcluido
          ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/60">Concluído</span>'
          : isCancelado
            ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-600 border border-rose-200/60">Cancelado</span>'
            : '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200/60">Previsto</span>')
      : '<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200/80">Automático</span>';

    const acoesHtml = e.origem === 'manual' ? `
      <div class="flex items-center gap-1 shrink-0 ml-2">
        <button onclick="alternarStatusEventoCalendario('${e.id}')" title="${isConcluido ? 'Reabrir evento' : 'Marcar como concluído'}"
          class="p-1.5 rounded-lg ${isConcluido ? 'bg-emerald-50 text-emerald-700' : 'bg-[#f5f5f7] text-[#86868b] hover:text-emerald-700 hover:bg-emerald-50'} transition">
          <i data-feather="check-circle" class="w-3.5 h-3.5"></i>
        </button>
        <button onclick="abrirModalEventoCalendario('${e.id}')" title="Editar evento"
          class="p-1.5 rounded-lg bg-[#f5f5f7] text-[#86868b] hover:text-[#0071e3] hover:bg-blue-50 transition">
          <i data-feather="edit-2" class="w-3.5 h-3.5"></i>
        </button>
        <button onclick="excluirEventoCalendario('${e.id}')" title="Excluir evento"
          class="p-1.5 rounded-lg bg-[#f5f5f7] text-[#86868b] hover:text-rose-600 hover:bg-rose-50 transition">
          <i data-feather="trash-2" class="w-3.5 h-3.5"></i>
        </button>
      </div>
    ` : '';

    return `
      <div class="p-3.5 sm:p-4 bg-white border border-[#e5e5ea] rounded-2xl flex items-center justify-between gap-3 shadow-2xs hover:border-[#0071e3] transition ${isConcluido ? 'opacity-75' : ''}">
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-9 h-9 sm:w-10 sm:h-10 rounded-xl ${e.cor} border flex items-center justify-center shrink-0 shadow-2xs">
            <i data-feather="${e.icone}" class="w-4 h-4 sm:w-5 sm:h-5"></i>
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <h5 class="text-xs sm:text-sm font-bold text-[#1d1d1f] truncate ${isConcluido ? 'line-through text-[#86868b]' : ''}">${escapeHTML(e.titulo)}</h5>
              ${statusBadge}
              ${e.origem === 'manual' ? `<span class="text-[10px] font-medium text-[#86868b]">• ${e.tipoLabel}</span>` : ''}
            </div>
            <p class="text-[11px] text-[#86868b] truncate mt-0.5">${e.desc}</p>
          </div>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <div class="text-right">
            <span class="text-xs sm:text-sm font-bold text-slate-800">${formatarDataBR(e.data)}</span>
            <div class="text-[10px] text-[#86868b]">${e.hora ? e.hora : (e.origem === 'manual' ? 'Dia todo' : 'Vencimento')}</div>
          </div>
          ${acoesHtml}
        </div>
      </div>
    `;
  }).join('');

  if (window.feather) feather.replace();
}

function filtrarCalendarioDetalhe() {
  if (!clienteDetalhesAtivo) return;
  renderizarDetalhesCalendario(
    clienteDetalhesAtivo.laudos,
    clienteDetalhesAtivo.colaboradores,
    eventosDetalhesCache
  );
}

function renderizarDetalhesColaboradores(colaboradores) {
  const totalEl = document.getElementById('detalhe-cliente-total-colab');
  const tbody = document.getElementById('detalhe-cliente-tabela-colaboradores');
  const listaMobile = document.getElementById('detalhe-cliente-lista-colaboradores-mobile');
  
  if (totalEl) totalEl.textContent = `${(colaboradores || []).length}`;

  if (!colaboradores || colaboradores.length === 0) {
    if (tbody) tbody.innerHTML = '<tr><td colspan="7" class="p-6 text-center text-[#86868b]">Nenhum colaborador registrado. Clique em <strong>Novo Colaborador</strong> ou <strong>Importar CSV</strong>.</td></tr>';
    if (listaMobile) listaMobile.innerHTML = '<div class="p-6 text-center text-xs text-[#86868b]">Nenhum colaborador registrado.</div>';
    return;
  }

  // Tabela Desktop
  if (tbody) {
    tbody.innerHTML = colaboradores.map(c => `
      <tr class="hover:bg-[#fbfbfd]">
        <td class="px-5 py-3 font-semibold text-[#1d1d1f]">${escapeHTML(c.nome)}</td>
        <td class="px-4 py-3 font-mono text-[11px] text-[#86868b]">${escapeHTML(c.cpf || '—')}</td>
        <td class="px-5 py-3 text-slate-600">${escapeHTML(c.cargo || '—')} (${escapeHTML(c.setor || '—')})</td>
        <td class="px-4 py-3 text-slate-700">${escapeHTML(c.tipo_ultimo_aso || 'Periódico')}</td>
        <td class="px-4 py-3 text-[#86868b]">${formatarDataBR(c.data_ultimo_aso)}</td>
        <td class="px-4 py-3 text-center">
          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${c.status_aptidao === 'Apto' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/60' : 'bg-amber-50 text-amber-700 border border-amber-200/60'}">
            ${escapeHTML(c.status_aptidao || 'Apto')}
          </span>
        </td>
        <td class="px-4 py-3 text-right">
          <div class="inline-flex items-center gap-1">
            <button onclick="abrirModalColaborador('${c.id}')" title="Editar colaborador"
              class="p-1.5 rounded-lg bg-[#f5f5f7] text-[#86868b] hover:text-[#0071e3] hover:bg-blue-50 transition">
              <i data-feather="edit-2" class="w-3.5 h-3.5"></i>
            </button>
            <button onclick="excluirColaborador('${c.id}')" title="Excluir colaborador"
              class="p-1.5 rounded-lg bg-[#f5f5f7] text-[#86868b] hover:text-rose-600 hover:bg-rose-50 transition">
              <i data-feather="trash-2" class="w-3.5 h-3.5"></i>
            </button>
          </div>
        </td>
      </tr>
    `).join('');
  }

  // Lista Mobile
  if (listaMobile) {
    listaMobile.innerHTML = colaboradores.map(c => `
      <div class="p-3.5 space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="font-bold text-xs text-[#1d1d1f]">${escapeHTML(c.nome)}</span>
          <div class="flex items-center gap-1.5">
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${c.status_aptidao === 'Apto' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/60' : 'bg-amber-50 text-amber-700 border border-amber-200/60'}">
              ${escapeHTML(c.status_aptidao || 'Apto')}
            </span>
            <button onclick="abrirModalColaborador('${c.id}')" class="p-1 rounded-lg bg-[#f5f5f7] text-[#0071e3]"><i data-feather="edit-2" class="w-3.5 h-3.5"></i></button>
            <button onclick="excluirColaborador('${c.id}')" class="p-1 rounded-lg bg-[#f5f5f7] text-rose-600"><i data-feather="trash-2" class="w-3.5 h-3.5"></i></button>
          </div>
        </div>
        <div class="text-[11px] text-slate-600">${escapeHTML(c.cargo || 'Geral')} • ${escapeHTML(c.setor || 'Operacional')}</div>
        <div class="text-[10px] text-[#86868b] flex items-center justify-between pt-0.5 font-mono">
          <span>CPF: ${escapeHTML(c.cpf || '—')}</span>
          <span>Último ASO: ${formatarDataBR(c.data_ultimo_aso)} (${escapeHTML(c.tipo_ultimo_aso || 'Periódico')})</span>
        </div>
      </div>
    `).join('');
  }

  if (window.feather) feather.replace();
}

function filtrarColaboradoresDetalhe() {
  const busca = (document.getElementById('busca-colaborador-detalhe')?.value || '').toLowerCase().trim();
  if (!busca) {
    return renderizarDetalhesColaboradores(colaboradoresDetalhesCache);
  }
  const filtrados = colaboradoresDetalhesCache.filter(c => {
    return (c.nome && c.nome.toLowerCase().includes(busca)) ||
           (c.cargo && c.cargo.toLowerCase().includes(busca)) ||
           (c.cpf && c.cpf.includes(busca));
  });
  renderizarDetalhesColaboradores(filtrados);
}

function renderizarDetalhesWhatsApp(conversas, empresa) {
  const totalEl = document.getElementById('detalhe-cliente-total-conv');
  const container = document.getElementById('detalhe-cliente-lista-conversas');

  if (totalEl) totalEl.textContent = `${(conversas || []).length} conversa(s)`;
  if (!container) return;

  if (!conversas || conversas.length === 0) {
    container.innerHTML = `
      <div class="p-8 text-center text-xs text-[#86868b] bg-white rounded-2xl border border-[#e5e5ea] space-y-2">
        <i data-feather="message-square" class="w-8 h-8 text-slate-300 mx-auto"></i>
        <p>Nenhuma conversa do WhatsApp vinculada a esta empresa ainda.</p>
        <p class="text-[11px] text-slate-500">Quando o RH ou funcionário enviar mensagem, use o botão "Vincular Empresa" no chat para registrar aqui.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = conversas.map(c => `
    <div class="p-3.5 bg-white border border-[#e5e5ea] rounded-2xl flex items-center justify-between gap-3 shadow-2xs hover:border-[#0071e3] transition">
      <div class="flex items-center gap-3 min-w-0">
        <div class="w-10 h-10 rounded-xl bg-blue-50 text-[#0071e3] border border-blue-200/60 flex items-center justify-center font-bold text-xs shrink-0 shadow-2xs">
          ${obterIniciais(c.nome_contato || 'WA')}
        </div>
        <div class="min-w-0">
          <div class="flex items-center gap-2">
            <h5 class="text-xs font-bold text-[#1d1d1f] truncate">${escapeHTML(c.nome_contato || c.chat_id)}</h5>
            <span class="px-2 py-0.5 rounded-full text-[9px] font-bold uppercase bg-slate-100 text-slate-700">${c.setor_atual}</span>
          </div>
          <p class="text-[11px] text-[#86868b] truncate mt-0.5">${escapeHTML(c.ultima_mensagem_preview || 'Sem mensagens recentes')}</p>
        </div>
      </div>
      <div class="flex items-center gap-2 shrink-0">
        <button onclick="irParaConversaAtendimento('${c.id}')"
          class="px-3 py-1.5 bg-[#0071e3] hover:bg-[#0077ed] text-white rounded-xl text-xs font-semibold shadow-xs transition flex items-center gap-1">
          <i data-feather="message-circle" class="w-3.5 h-3.5"></i>
          <span>Abrir Chat</span>
        </button>
      </div>
    </div>
  `).join('');
}

function irParaConversaAtendimento(conversaId) {
  fecharModalClienteDetalhes();
  trocarAbaPrincipal('chat');
  selecionarConversa(conversaId);
}

// ------------------------------------------------------------------------------
// MODAL VINCULAR EMPRESA CLIENTE À CONVERSA ATIVA
// ------------------------------------------------------------------------------
function clicarEmpresaChatAtivo() {
  if (window.conversaAtivaEmpresaId) {
    abrirModalClienteDetalhes(window.conversaAtivaEmpresaId);
  } else {
    abrirModalVincularEmpresa();
  }
}

async function abrirModalVincularEmpresa() {
  if (!conversaAtivaId) {
    alert('Selecione uma conversa primeiro para vincular a uma empresa.');
    return;
  }
  const modal = document.getElementById('modal-vincular-empresa');
  if (!modal) return;
  modal.classList.remove('hidden');

  const inputBusca = document.getElementById('vincular-busca-empresa');
  if (inputBusca) {
    inputBusca.value = '';
    setTimeout(() => inputBusca.focus(), 50);
  }

  await carregarEmpresasParaVincular();
}

function fecharModalVincularEmpresa() {
  const modal = document.getElementById('modal-vincular-empresa');
  if (modal) modal.classList.add('hidden');
}

let empresasParaVincularCache = [];

async function carregarEmpresasParaVincular() {
  const container = document.getElementById('vincular-lista-empresas');
  if (!container || !token) return;

  try {
    const res = await fetch(`${API_BASE}/api/empresas`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) return;
    empresasParaVincularCache = await res.json();
    filtrarVincularEmpresas();
  } catch (err) {
    console.error('Erro ao buscar empresas para vincular:', err);
  }
}

function filtrarVincularEmpresas() {
  const busca = (document.getElementById('vincular-busca-empresa')?.value || '').toLowerCase().trim();
  const container = document.getElementById('vincular-lista-empresas');
  if (!container) return;

  const filtradas = empresasParaVincularCache.filter(e => 
    (e.razao_social || '').toLowerCase().includes(busca) ||
    (e.nome_fantasia || '').toLowerCase().includes(busca) ||
    (e.cnpj || '').includes(busca)
  );

  if (filtradas.length === 0) {
    container.innerHTML = '<div class="p-4 text-center text-xs text-[#86868b]">Nenhuma empresa encontrada com este termo.</div>';
    return;
  }

  container.innerHTML = filtradas.map(e => `
    <div onclick="confirmarVincularEmpresa('${e.id}', '${escapeHTML(e.nome_fantasia || e.razao_social)}')"
      class="p-3 hover:bg-blue-50/60 cursor-pointer transition flex items-center justify-between gap-2">
      <div class="min-w-0">
        <h5 class="text-xs font-semibold text-[#1d1d1f] truncate">${escapeHTML(e.nome_fantasia || e.razao_social)}</h5>
        <p class="text-[10px] font-mono text-[#86868b]">${e.cnpj}</p>
      </div>
      <button class="px-2.5 py-1 bg-white border border-[#e5e5ea] hover:border-[#0071e3] text-[#0071e3] rounded-lg text-[11px] font-semibold transition shrink-0">
        Vincular
      </button>
    </div>
  `).join('');
}

async function confirmarVincularEmpresa(empresaId, nomeEmpresa) {
  if (!conversaAtivaId || !token) return;

  try {
    const res = await fetch(`${API_BASE}/api/conversas/${conversaAtivaId}/vincular-empresa`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ empresa_id: empresaId })
    });

    if (res.ok) {
      fecharModalVincularEmpresa();
      window.conversaAtivaEmpresaId = empresaId;
      const empSpan = document.getElementById('active-chat-empresa');
      const empBtn = document.getElementById('active-chat-empresa-btn');
      const empEditBtn = document.getElementById('active-chat-empresa-editar-btn');
      if (empSpan) {
        empSpan.textContent = nomeEmpresa;
        empSpan.parentElement.classList.add('text-slate-800');
        empSpan.parentElement.classList.remove('text-[#0071e3]');
      }
      if (empBtn) empBtn.title = 'Clique para abrir a tela do cliente';
      if (empEditBtn) empEditBtn.classList.remove('hidden');
      carregarConversas();
      alert(`Conversa vinculada com sucesso à empresa ${nomeEmpresa}!`);
    } else {
      alert('Erro ao vincular conversa à empresa');
    }
  } catch (err) {
    console.error('Erro ao vincular conversa:', err);
    alert('Erro de conexão ao vincular conversa');
  }
}

// ------------------------------------------------------------------------------
// GERAR ACESSO AO PORTAL DO CLIENTE RH
// ------------------------------------------------------------------------------
function abrirModalGerarAcessoRH() {
  if (!clienteDetalhesAtivo || !clienteDetalhesAtivo.empresa) {
    alert('Selecione uma empresa primeiro');
    return;
  }
  const emp = clienteDetalhesAtivo.empresa;
  document.getElementById('gerar-acesso-empresa-sub').textContent = emp.nome_fantasia || emp.razao_social;
  document.getElementById('acesso-rh-nome').value = 'Gestor RH';
  document.getElementById('acesso-rh-email').value = emp.email_contato || '';
  document.getElementById('acesso-rh-whatsapp').value = emp.telefone_whatsapp || '';
  document.getElementById('acesso-rh-senha').value = 'VitaCare@2026!';
  document.getElementById('gerar-acesso-feedback').classList.add('hidden');
  document.getElementById('modal-gerar-acesso-rh').classList.remove('hidden');
  if (window.feather) feather.replace();
}

function fecharModalGerarAcessoRH() {
  document.getElementById('modal-gerar-acesso-rh').classList.add('hidden');
}

async function abrirPortalComoEmpresa() {
  if (!clienteDetalhesAtivo || !clienteDetalhesAtivo.empresa || !clienteDetalhesAtivo.empresa.id) {
    alert('Nenhuma empresa selecionada.');
    return;
  }
  const empId = clienteDetalhesAtivo.empresa.id;
  try {
    const res = await fetch(`${API_BASE}/api/portal/impersonar/${empId}`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      }
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao gerar acesso direto ao portal');
    window.open(data.portal_url, '_blank');
  } catch (err) {
    alert('Falha ao abrir portal: ' + err.message);
  }
}

function gerarSenhaPadraoRH() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$';
  let pass = 'VitaCare@';
  for (let i = 0; i < 4; i++) {
    pass += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  document.getElementById('acesso-rh-senha').value = pass;
}

async function salvarAcessoRH(e) {
  e.preventDefault();
  if (!clienteDetalhesAtivo || !clienteDetalhesAtivo.empresa) return;

  const empId = clienteDetalhesAtivo.empresa.id;
  const empNome = clienteDetalhesAtivo.empresa.nome_fantasia || clienteDetalhesAtivo.empresa.razao_social;
  const nome = document.getElementById('acesso-rh-nome').value.trim();
  const email = document.getElementById('acesso-rh-email').value.trim();
  const whatsapp = document.getElementById('acesso-rh-whatsapp').value.trim();
  const senha = document.getElementById('acesso-rh-senha').value.trim();
  const feedback = document.getElementById('gerar-acesso-feedback');
  const btn = document.getElementById('btn-salvar-acesso-rh');

  if (feedback) feedback.classList.add('hidden');
  if (btn) btn.disabled = true;

  try {
    const res = await fetch(`${API_BASE}/api/clientes/${empId}/gerar-acesso-rh`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({
        nome,
        email,
        telefone_whatsapp: whatsapp,
        senha,
        cargo_rh: 'Gestor RH'
      })
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao gerar acesso');

    const msgZap = `*Acesso ao Portal do Cliente RH — VitaCare SST* 🩺\nOlá, ${nome}! O acesso exclusivo da sua empresa (*${empNome}*) ao nosso portal está liberado.\n\n🔗 *Link do Portal:* https://shinkosos.com.br/vitacare/portal\n👤 *E-mail de Login:* ${email}\n🔑 *Senha de Acesso:* ${senha}\n\nNo portal você pode consultar laudos, cadastrar colaboradores e solicitar agendamento de exames ASO com 1 clique!`;

    feedback.className = 'p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 space-y-2';
    feedback.innerHTML = `
      <div class="font-bold flex items-center gap-1.5 text-emerald-900">
        <i data-feather="check-circle" class="w-4 h-4 text-emerald-600"></i> Acesso Liberado com Sucesso!
      </div>
      <p class="text-[11px] text-emerald-700">Copie o comunicado abaixo para enviar ao WhatsApp do cliente:</p>
      <textarea id="copiar-texto-acesso" rows="4" readonly class="w-full p-2 bg-white border border-emerald-200 rounded-xl font-mono text-[10px] text-slate-800">${escapeHTML(msgZap)}</textarea>
      <button type="button" onclick="copiarTextoAcessoRH()" class="w-full py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs transition">
        Copiar Mensagem do WhatsApp
      </button>
    `;
    feedback.classList.remove('hidden');
    if (window.feather) feather.replace();
  } catch (err) {
    if (feedback) {
      feedback.className = 'p-3 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-700';
      feedback.textContent = err.message;
      feedback.classList.remove('hidden');
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

function copiarTextoAcessoRH() {
  const textarea = document.getElementById('copiar-texto-acesso');
  if (textarea) {
    textarea.select();
    navigator.clipboard.writeText(textarea.value);
    alert('Mensagem copiada para a área de transferência! Cole no WhatsApp do cliente.');
  }
}

// ==============================================================================
// CADASTRO DE NOVA EMPRESA CLIENTE (COM CONSULTA CNPJ AUTOMÁTICA)
// ==============================================================================
let novaEmpresaContexto = {};

function abrirModalNovaEmpresa(opts = {}) {
  novaEmpresaContexto = opts || {};
  const modal = document.getElementById('modal-nova-empresa');
  if (!modal) return;

  const form = document.getElementById('form-nova-empresa');
  if (form) form.reset();

  const feedbackCnpj = document.getElementById('cnpj-feedback');
  if (feedbackCnpj) {
    feedbackCnpj.className = 'hidden';
    feedbackCnpj.textContent = '';
  }

  const feedbackGeral = document.getElementById('nova-emp-feedback');
  if (feedbackGeral) {
    feedbackGeral.className = 'hidden';
    feedbackGeral.textContent = '';
  }

  // Se veio do chat do WhatsApp, pré-preenche o telefone/whatsapp
  if (novaEmpresaContexto.vincularConversaAtiva && conversaAtivaId) {
    const conversa = (typeof conversasCache !== 'undefined' ? conversasCache : []).find(c => c.id === conversaAtivaId);
    if (conversa) {
      const telefone = (conversa.chat_id || '').replace(/[^0-9]/g, '');
      const inputZap = document.getElementById('nova-emp-whatsapp');
      if (inputZap && telefone) inputZap.value = telefone;

      const inputFantasia = document.getElementById('nova-emp-fantasia');
      if (inputFantasia && conversa.nome_contato) {
        inputFantasia.value = conversa.nome_contato;
      }
    }
  }

  modal.classList.remove('hidden');
  const inputCnpj = document.getElementById('nova-emp-cnpj');
  if (inputCnpj) inputCnpj.focus();
  if (window.feather) feather.replace();
}

function fecharModalNovaEmpresa() {
  const modal = document.getElementById('modal-nova-empresa');
  if (modal) modal.classList.add('hidden');
  novaEmpresaContexto = {};
}

async function consultarCNPJAutomatico() {
  const inputCnpj = document.getElementById('nova-emp-cnpj');
  const feedback = document.getElementById('cnpj-feedback');
  const btnBuscar = document.getElementById('btn-buscar-cnpj');
  if (!inputCnpj) return;

  const rawCnpj = inputCnpj.value || '';
  const cleanCnpj = rawCnpj.replace(/\D/g, '');

  if (cleanCnpj.length !== 14) {
    if (cleanCnpj.length > 0 && feedback) {
      feedback.className = 'text-[11px] font-medium text-amber-600 block pt-0.5';
      feedback.textContent = 'CNPJ incompleto (deve conter 14 dígitos numéricos).';
    }
    return;
  }

  if (btnBuscar) {
    btnBuscar.disabled = true;
    btnBuscar.innerHTML = '<span class="inline-block animate-spin mr-1">↻</span> Buscando...';
  }
  if (feedback) {
    feedback.className = 'text-[11px] font-medium text-blue-600 block pt-0.5';
    feedback.textContent = 'Consultando Receita Federal via BrasilAPI...';
  }

  try {
    const res = await fetch(`${API_BASE}/api/cnpj/${cleanCnpj}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Falha ao consultar CNPJ');

    // Preenche campos automaticamente
    const inputRazao = document.getElementById('nova-emp-razao');
    if (inputRazao && data.razao_social) inputRazao.value = data.razao_social;

    const inputFantasia = document.getElementById('nova-emp-fantasia');
    if (inputFantasia && (data.nome_fantasia || data.razao_social)) {
      inputFantasia.value = data.nome_fantasia || data.razao_social;
    }

    const inputZap = document.getElementById('nova-emp-whatsapp');
    if (inputZap && data.ddd_telefone_1 && !inputZap.value) {
      inputZap.value = data.ddd_telefone_1.replace(/\D/g, '');
    }

    const inputEmail = document.getElementById('nova-emp-email');
    if (inputEmail && data.email && !inputEmail.value) {
      inputEmail.value = data.email.toLowerCase();
    }

    const selectGrau = document.getElementById('nova-emp-grau');
    if (selectGrau && data.grau_risco_sugerido) {
      selectGrau.value = String(data.grau_risco_sugerido);
    }

    if (feedback) {
      feedback.className = 'text-[11px] font-bold text-emerald-600 block pt-0.5';
      feedback.textContent = `✓ Dados da Receita Federal carregados com sucesso! (CNAE: ${data.cnae_fiscal || 'Geral'} - Grau ${data.grau_risco_sugerido || 1})`;
    }
  } catch (err) {
    console.warn('Erro ao consultar CNPJ:', err.message);
    if (feedback) {
      feedback.className = 'text-[11px] font-medium text-amber-600 block pt-0.5';
      feedback.textContent = `Aviso: ${err.message}. Você pode preencher os campos manualmente.`;
    }
  } finally {
    if (btnBuscar) {
      btnBuscar.disabled = false;
      btnBuscar.innerHTML = '<i data-feather="search" class="w-3.5 h-3.5"></i><span>Consultar</span>';
      if (window.feather) feather.replace();
    }
  }
}

async function salvarNovaEmpresa(e) {
  if (e) e.preventDefault();

  const cnpj = document.getElementById('nova-emp-cnpj').value.trim();
  const razao_social = document.getElementById('nova-emp-razao').value.trim();
  const nome_fantasia = document.getElementById('nova-emp-fantasia').value.trim();
  const telefone_whatsapp = document.getElementById('nova-emp-whatsapp').value.trim();
  const email_contato = document.getElementById('nova-emp-email').value.trim();
  const responsavel_rh = document.getElementById('nova-emp-rh').value.trim();
  const grau_risco = parseInt(document.getElementById('nova-emp-grau').value) || 1;
  const pgr_vencimento = document.getElementById('nova-emp-pgr-venc').value || null;
  const pcmso_vencimento = document.getElementById('nova-emp-pcmso-venc').value || null;
  const criar_acesso_rh = document.getElementById('nova-emp-criar-acesso').checked;

  const feedback = document.getElementById('nova-emp-feedback');
  const btn = document.getElementById('btn-salvar-nova-empresa');

  if (!razao_social || !cnpj) {
    alert('Preencha os campos obrigatórios (CNPJ e Razão Social).');
    return;
  }

  if (feedback) feedback.classList.add('hidden');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="inline-block animate-spin mr-1">↻</span> Salvando...';
  }

  try {
    const payload = {
      cnpj,
      razao_social,
      nome_fantasia,
      telefone_whatsapp,
      email_contato,
      responsavel_rh,
      grau_risco,
      pgr_vencimento,
      pcmso_vencimento,
      criar_acesso_rh,
      conversa_id_origem: novaEmpresaContexto.vincularConversaAtiva ? conversaAtivaId : null
    };

    const res = await fetch(`${API_BASE}/api/clientes`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify(payload)
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao cadastrar empresa');

    // Sucesso!
    fecharModalNovaEmpresa();

    // Se estava vinculando conversa
    if (novaEmpresaContexto.vincularConversaAtiva) {
      fecharModalVincularEmpresa();
      carregarConversas();
      if (conversaAtivaId) selecionarConversa(conversaAtivaId);
    }

    // Recarrega o catálogo de clientes
    await carregarClientes();

    // Exibe notificação de sucesso e abre tela de detalhes
    if (data.empresa && data.empresa.id) {
      abrirModalClienteDetalhes(data.empresa.id);
    }

    if (data.acesso_rh) {
      alert(`Empresa "${data.empresa.razao_social}" cadastrada com sucesso!\n\n🔑 Acesso ao Portal RH gerado:\nLogin: ${data.acesso_rh.email}\nSenha: ${data.acesso_rh.senha}`);
    } else {
      alert(`Empresa "${data.empresa.razao_social}" cadastrada com sucesso!`);
    }
  } catch (err) {
    console.error('Erro ao salvar nova empresa:', err);
    if (feedback) {
      feedback.className = 'p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 block';
      feedback.textContent = err.message;
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i data-feather="check" class="w-4 h-4"></i><span>Cadastrar Empresa</span>';
      if (window.feather) feather.replace();
    }
  }
}


// ==============================================================================
// CRUD: EDITAR DADOS DA EMPRESA CLIENTE
// ==============================================================================
function _isoDateInput(val) {
  if (!val) return '';
  return String(val).slice(0, 10);
}

function abrirModalEditarEmpresa() {
  if (!clienteDetalhesAtivo || !clienteDetalhesAtivo.empresa) return;
  const emp = clienteDetalhesAtivo.empresa;
  document.getElementById('edit-emp-razao').value = emp.razao_social || '';
  document.getElementById('edit-emp-fantasia').value = emp.nome_fantasia || '';
  document.getElementById('edit-emp-cnpj').value = emp.cnpj || '';
  document.getElementById('edit-emp-telefone').value = emp.telefone_whatsapp || '';
  document.getElementById('edit-emp-email').value = emp.email_contato || '';
  document.getElementById('edit-emp-responsavel').value = emp.responsavel_rh || '';
  document.getElementById('edit-emp-grau-risco').value = String(emp.grau_risco || 1);
  document.getElementById('edit-emp-status').value = (emp.status || 'ativo').toLowerCase();
  document.getElementById('edit-emp-observacoes').value = emp.observacoes || '';
  const errEl = document.getElementById('edit-emp-erro');
  if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }
  document.getElementById('modal-editar-empresa').classList.remove('hidden');
  if (window.feather) feather.replace();
}

function fecharModalEditarEmpresa() {
  const m = document.getElementById('modal-editar-empresa');
  if (m) m.classList.add('hidden');
}

async function salvarEdicaoEmpresa(event) {
  event.preventDefault();
  if (!clienteDetalhesAtivo || !clienteDetalhesAtivo.empresa) return;
  const id = clienteDetalhesAtivo.empresa.id;
  const errEl = document.getElementById('edit-emp-erro');
  const btn = document.getElementById('btn-salvar-edit-empresa');
  if (errEl) errEl.classList.add('hidden');
  if (btn) { btn.disabled = true; btn.textContent = 'Salvando...'; }

  const payload = {
    razao_social: document.getElementById('edit-emp-razao').value.trim(),
    nome_fantasia: document.getElementById('edit-emp-fantasia').value.trim(),
    cnpj: document.getElementById('edit-emp-cnpj').value.trim(),
    telefone_whatsapp: document.getElementById('edit-emp-telefone').value.trim(),
    email_contato: document.getElementById('edit-emp-email').value.trim(),
    responsavel_rh: document.getElementById('edit-emp-responsavel').value.trim(),
    grau_risco: parseInt(document.getElementById('edit-emp-grau-risco').value, 10) || 1,
    status: document.getElementById('edit-emp-status').value,
    observacoes: document.getElementById('edit-emp-observacoes').value.trim()
  };

  try {
    const res = await fetch(`${API_BASE}/api/clientes/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao salvar alterações');
    fecharModalEditarEmpresa();
    await abrirModalClienteDetalhes(id, abaClienteDetalheAtual);
    if (typeof carregarClientes === 'function') carregarClientes();
  } catch (err) {
    if (errEl) { errEl.textContent = err.message; errEl.classList.remove('hidden'); }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Salvar Alterações'; }
  }
}

// ==============================================================================
// CRUD: COLABORADORES (ASOs) NA CENTRAL
// ==============================================================================
function abrirModalColaborador(colabId = null) {
  if (!clienteDetalhesAtivo || !clienteDetalhesAtivo.empresa) return;
  const colab = colabId ? colaboradoresDetalhesCache.find(c => c.id === colabId) : null;
  document.getElementById('modal-colab-titulo').textContent = colab ? 'Editar Colaborador' : 'Novo Colaborador';
  document.getElementById('colab-id').value = colab ? colab.id : '';
  document.getElementById('colab-nome').value = colab?.nome || '';
  document.getElementById('colab-cpf').value = colab?.cpf || '';
  document.getElementById('colab-matricula').value = colab?.matricula || '';
  document.getElementById('colab-cargo').value = colab?.cargo || '';
  document.getElementById('colab-setor').value = colab?.setor || '';
  document.getElementById('colab-admissao').value = _isoDateInput(colab?.data_admissao);
  document.getElementById('colab-telefone').value = colab?.telefone || '';
  document.getElementById('colab-tipo-aso').value = colab?.tipo_ultimo_aso || 'Periódico';
  document.getElementById('colab-aptidao').value = colab?.status_aptidao || 'Apto';
  document.getElementById('colab-data-aso').value = _isoDateInput(colab?.data_ultimo_aso);
  document.getElementById('colab-proximo-periodico').value = _isoDateInput(colab?.data_proximo_periodico);
  const errEl = document.getElementById('colab-erro');
  if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }
  document.getElementById('modal-colaborador').classList.remove('hidden');
  if (window.feather) feather.replace();
}

function fecharModalColaborador() {
  const m = document.getElementById('modal-colaborador');
  if (m) m.classList.add('hidden');
}

async function salvarColaborador(event) {
  event.preventDefault();
  if (!clienteDetalhesAtivo || !clienteDetalhesAtivo.empresa) return;
  const empId = clienteDetalhesAtivo.empresa.id;
  const colabId = document.getElementById('colab-id').value;
  const errEl = document.getElementById('colab-erro');
  const btn = document.getElementById('btn-salvar-colab');
  if (errEl) errEl.classList.add('hidden');
  if (btn) { btn.disabled = true; btn.textContent = 'Salvando...'; }

  const payload = {
    nome: document.getElementById('colab-nome').value.trim(),
    cpf: document.getElementById('colab-cpf').value.trim() || null,
    matricula: document.getElementById('colab-matricula').value.trim() || null,
    cargo: document.getElementById('colab-cargo').value.trim() || null,
    setor: document.getElementById('colab-setor').value.trim() || null,
    data_admissao: document.getElementById('colab-admissao').value || null,
    telefone: document.getElementById('colab-telefone').value.trim() || null,
    tipo_ultimo_aso: document.getElementById('colab-tipo-aso').value,
    status_aptidao: document.getElementById('colab-aptidao').value,
    data_ultimo_aso: document.getElementById('colab-data-aso').value || null,
    data_proximo_periodico: document.getElementById('colab-proximo-periodico').value || null
  };

  try {
    const url = colabId
      ? `${API_BASE}/api/clientes/${empId}/colaboradores/${colabId}`
      : `${API_BASE}/api/clientes/${empId}/colaboradores`;
    const res = await fetch(url, {
      method: colabId ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao salvar colaborador');
    fecharModalColaborador();
    await abrirModalClienteDetalhes(empId, 'colaboradores');
  } catch (err) {
    if (errEl) { errEl.textContent = err.message; errEl.classList.remove('hidden'); }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Salvar Colaborador'; }
  }
}

async function excluirColaborador(colabId) {
  if (!clienteDetalhesAtivo || !clienteDetalhesAtivo.empresa) return;
  const colab = colaboradoresDetalhesCache.find(c => c.id === colabId);
  if (!confirm(`Deseja realmente excluir o colaborador "${colab?.nome || 'selecionado'}"?`)) return;
  const empId = clienteDetalhesAtivo.empresa.id;
  try {
    const res = await fetch(`${API_BASE}/api/clientes/${empId}/colaboradores/${colabId}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) throw new Error('Erro ao excluir colaborador');
    await abrirModalClienteDetalhes(empId, 'colaboradores');
  } catch (err) {
    alert(err.message);
  }
}

async function importarCSVColaboradores(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = '';
  if (!file || !clienteDetalhesAtivo || !clienteDetalhesAtivo.empresa) return;
  const empId = clienteDetalhesAtivo.empresa.id;
  try {
    const text = await file.text();
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines.length === 0) return alert('Arquivo CSV vazio.');
    const sep = lines[0].includes(';') ? ';' : ',';
    const firstCols = lines[0].split(sep).map(c => c.trim().toLowerCase());
    const hasHeader = firstCols.some(c => c.includes('nome') || c.includes('cpf') || c.includes('cargo'));
    const startIdx = hasHeader ? 1 : 0;
    const colaboradores = [];
    for (let i = startIdx; i < lines.length; i++) {
      const cols = lines[i].split(sep).map(c => c.trim().replace(/^"|"$/g, ''));
      if (!cols[0]) continue;
      colaboradores.push({
        nome: cols[0],
        cpf: cols[1] || null,
        cargo: cols[2] || null,
        setor: cols[3] || null,
        tipo_ultimo_aso: cols[4] || 'Periódico',
        data_ultimo_aso: cols[5] || null,
        status_aptidao: cols[6] || 'Apto',
        data_proximo_periodico: cols[7] || null
      });
    }
    if (colaboradores.length === 0) return alert('Nenhum colaborador válido encontrado no CSV.');
    const res = await fetch(`${API_BASE}/api/clientes/${empId}/colaboradores/importar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      body: JSON.stringify({ colaboradores })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao importar CSV');
    alert(`${data.inseridos} colaborador(es) importado(s) com sucesso!`);
    await abrirModalClienteDetalhes(empId, 'colaboradores');
  } catch (err) {
    alert(err.message);
  }
}

// ==============================================================================
// CRUD: EVENTOS DO CALENDÁRIO & PRAZOS
// ==============================================================================
function abrirModalEventoCalendario(eventoId = null) {
  if (!clienteDetalhesAtivo || !clienteDetalhesAtivo.empresa) return;
  const ev = eventoId ? eventosDetalhesCache.find(e => e.id === eventoId) : null;
  document.getElementById('modal-evento-titulo').textContent = ev ? 'Editar Evento' : 'Novo Evento no Calendário';
  document.getElementById('evento-id').value = ev ? ev.id : '';
  document.getElementById('evento-titulo').value = ev?.titulo || '';
  document.getElementById('evento-tipo').value = ev?.tipo || 'vistoria';
  document.getElementById('evento-status').value = ev?.status || 'previsto';
  document.getElementById('evento-data').value = _isoDateInput(ev?.data_evento) || new Date().toISOString().slice(0, 10);
  document.getElementById('evento-hora').value = ev?.hora_evento || '';
  document.getElementById('evento-responsavel').value = ev?.responsavel || '';
  document.getElementById('evento-observacoes').value = ev?.observacoes || '';
  const errEl = document.getElementById('evento-erro');
  if (errEl) { errEl.classList.add('hidden'); errEl.textContent = ''; }
  document.getElementById('modal-evento-calendario').classList.remove('hidden');
  if (window.feather) feather.replace();
}

function fecharModalEventoCalendario() {
  const m = document.getElementById('modal-evento-calendario');
  if (m) m.classList.add('hidden');
}

async function salvarEventoCalendario(event) {
  event.preventDefault();
  if (!clienteDetalhesAtivo || !clienteDetalhesAtivo.empresa) return;
  const empId = clienteDetalhesAtivo.empresa.id;
  const eventoId = document.getElementById('evento-id').value;
  const errEl = document.getElementById('evento-erro');
  const btn = document.getElementById('btn-salvar-evento');
  if (errEl) errEl.classList.add('hidden');
  if (btn) { btn.disabled = true; btn.textContent = 'Salvando...'; }

  const payload = {
    titulo: document.getElementById('evento-titulo').value.trim(),
    tipo: document.getElementById('evento-tipo').value,
    status: document.getElementById('evento-status').value,
    data_evento: document.getElementById('evento-data').value,
    hora_evento: document.getElementById('evento-hora').value || null,
    responsavel: document.getElementById('evento-responsavel').value.trim() || null,
    observacoes: document.getElementById('evento-observacoes').value.trim() || null
  };

  try {
    const url = eventoId
      ? `${API_BASE}/api/clientes/${empId}/eventos/${eventoId}`
      : `${API_BASE}/api/clientes/${empId}/eventos`;
    const res = await fetch(url, {
      method: eventoId ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao salvar evento');
    fecharModalEventoCalendario();
    await abrirModalClienteDetalhes(empId, 'calendario');
  } catch (err) {
    if (errEl) { errEl.textContent = err.message; errEl.classList.remove('hidden'); }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Salvar Evento'; }
  }
}

async function alternarStatusEventoCalendario(eventoId) {
  if (!clienteDetalhesAtivo || !clienteDetalhesAtivo.empresa) return;
  const ev = eventosDetalhesCache.find(e => e.id === eventoId);
  if (!ev) return;
  const empId = clienteDetalhesAtivo.empresa.id;
  const novoStatus = ev.status === 'concluido' ? 'previsto' : 'concluido';
  try {
    const res = await fetch(`${API_BASE}/api/clientes/${empId}/eventos/${eventoId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      body: JSON.stringify({
        titulo: ev.titulo,
        tipo: ev.tipo,
        data_evento: _isoDateInput(ev.data_evento),
        hora_evento: ev.hora_evento || null,
        status: novoStatus,
        responsavel: ev.responsavel || null,
        observacoes: ev.observacoes || null
      })
    });
    if (!res.ok) throw new Error('Erro ao atualizar status do evento');
    await abrirModalClienteDetalhes(empId, 'calendario');
  } catch (err) {
    alert(err.message);
  }
}

async function excluirEventoCalendario(eventoId) {
  if (!clienteDetalhesAtivo || !clienteDetalhesAtivo.empresa) return;
  const ev = eventosDetalhesCache.find(e => e.id === eventoId);
  if (!confirm(`Deseja realmente excluir o evento "${ev?.titulo || 'selecionado'}"?`)) return;
  const empId = clienteDetalhesAtivo.empresa.id;
  try {
    const res = await fetch(`${API_BASE}/api/clientes/${empId}/eventos/${eventoId}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) throw new Error('Erro ao excluir evento');
    await abrirModalClienteDetalhes(empId, 'calendario');
  } catch (err) {
    alert(err.message);
  }
}

// ==============================================================================
// GESTÃO DE GRADE DE DISPONIBILIDADE CLÍNICA & RECEPÇÃO ASO [VTC-AGENDA-01]
// ==============================================================================
let gradeAgendaCache = [];

async function carregarGradeAgendaAdmin() {
  const tbody = document.getElementById('agenda-grade-tabela-corpo');
  if (!tbody) return;
  try {
    const res = await fetch(`${API_BASE}/api/agenda/config`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) throw new Error('Erro ao carregar grade');
    const dias = await res.json();
    gradeAgendaCache = dias;

    tbody.innerHTML = dias.map(d => `
      <tr class="hover:bg-[#fbfbfd] transition" id="row-dia-${d.dia_semana}">
        <td class="px-4 py-3 font-semibold text-[#1d1d1f]">${escapeHTML(d.dia_nome)}</td>
        <td class="px-4 py-3 text-center">
          <input type="checkbox" id="agenda-ativo-${d.dia_semana}" ${d.ativo ? 'checked' : ''}
            class="w-4 h-4 rounded text-[#0071e3] focus:ring-0 cursor-pointer">
        </td>
        <td class="px-4 py-3">
          <div class="flex items-center gap-1.5">
            <input type="time" id="agenda-m-ini-${d.dia_semana}" value="${d.hora_inicio_manha ? d.hora_inicio_manha.substring(0, 5) : '08:00'}"
              class="px-2 py-1 rounded-lg border border-[#e5e5ea] bg-white text-xs font-mono">
            <span class="text-[#86868b] text-xs">às</span>
            <input type="time" id="agenda-m-fim-${d.dia_semana}" value="${d.hora_fim_manha ? d.hora_fim_manha.substring(0, 5) : '11:30'}"
              class="px-2 py-1 rounded-lg border border-[#e5e5ea] bg-white text-xs font-mono">
          </div>
        </td>
        <td class="px-4 py-3">
          <div class="flex items-center gap-2">
            <label class="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input type="checkbox" id="agenda-t-ativo-${d.dia_semana}" ${d.atende_tarde ? 'checked' : ''}
                onchange="toggleTurnoTardeAdmin(${d.dia_semana})"
                class="w-4 h-4 rounded text-amber-600 focus:ring-0 cursor-pointer">
              <span class="text-[11px] font-semibold text-[#1d1d1f]">Ativar</span>
            </label>
            <div id="agenda-t-inputs-${d.dia_semana}" class="flex items-center gap-1.5 transition-all ${d.atende_tarde ? '' : 'opacity-30 pointer-events-none'}">
              <input type="time" id="agenda-t-ini-${d.dia_semana}" value="${d.hora_inicio_tarde ? d.hora_inicio_tarde.substring(0, 5) : '13:30'}"
                class="px-2 py-1 rounded-lg border border-[#e5e5ea] bg-white text-xs font-mono">
              <span class="text-[#86868b] text-xs">às</span>
              <input type="time" id="agenda-t-fim-${d.dia_semana}" value="${d.hora_fim_tarde ? d.hora_fim_tarde.substring(0, 5) : '16:30'}"
                class="px-2 py-1 rounded-lg border border-[#e5e5ea] bg-white text-xs font-mono">
            </div>
          </div>
        </td>
        <td class="px-4 py-3 text-center">
          <input type="number" min="1" max="15" id="agenda-cap-${d.dia_semana}" value="${d.capacidade_por_bloco || 3}"
            class="w-16 px-2 py-1 text-center rounded-lg border border-[#e5e5ea] bg-white text-xs font-bold font-mono">
        </td>
      </tr>
    `).join('');

    carregarBloqueiosAgendaAdmin();
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="5" class="p-6 text-center text-xs text-rose-600">${escapeHTML(err.message)}</td></tr>`;
  }
}

function toggleTurnoTardeAdmin(diaSemana) {
  const chk = document.getElementById(`agenda-t-ativo-${diaSemana}`);
  const inputs = document.getElementById(`agenda-t-inputs-${diaSemana}`);
  if (!chk || !inputs) return;
  if (chk.checked) {
    inputs.classList.remove('opacity-30', 'pointer-events-none');
  } else {
    inputs.classList.add('opacity-30', 'pointer-events-none');
  }
}

async function salvarGradeAgendaAdmin() {
  const btn = document.getElementById('btn-salvar-grade-agenda');
  if (btn) btn.disabled = true;

  try {
    const payload = gradeAgendaCache.map(d => ({
      dia_semana: d.dia_semana,
      ativo: document.getElementById(`agenda-ativo-${d.dia_semana}`)?.checked || false,
      atende_manha: true,
      hora_inicio_manha: document.getElementById(`agenda-m-ini-${d.dia_semana}`)?.value || null,
      hora_fim_manha: document.getElementById(`agenda-m-fim-${d.dia_semana}`)?.value || null,
      atende_tarde: document.getElementById(`agenda-t-ativo-${d.dia_semana}`)?.checked || false,
      hora_inicio_tarde: document.getElementById(`agenda-t-ini-${d.dia_semana}`)?.value || null,
      hora_fim_tarde: document.getElementById(`agenda-t-fim-${d.dia_semana}`)?.value || null,
      capacidade_por_bloco: parseInt(document.getElementById(`agenda-cap-${d.dia_semana}`)?.value || 3, 10)
    }));

    const res = await fetch(`${API_BASE}/api/agenda/config`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ dias: payload })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao salvar grade');
    alert('Grade semanal de horários da clínica atualizada com sucesso!');
    carregarGradeAgendaAdmin();
  } catch (err) {
    alert('Erro ao salvar grade: ' + err.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function carregarBloqueiosAgendaAdmin() {
  const container = document.getElementById('agenda-bloqueios-lista');
  if (!container) return;
  try {
    const res = await fetch(`${API_BASE}/api/agenda/bloqueios`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) return;
    const bloqueios = await res.json();
    if (bloqueios.length === 0) {
      container.innerHTML = '<span class="text-xs text-[#86868b] italic">Nenhum feriado ou bloqueio futuro registrado.</span>';
      return;
    }
    container.innerHTML = bloqueios.map(b => `
      <div class="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200/80 text-xs text-rose-800 shadow-2xs">
        <i data-feather="calendar" class="w-3.5 h-3.5 text-rose-600"></i>
        <span><strong>${b.data_bloqueio.split('T')[0]}:</strong> ${escapeHTML(b.motivo)}</span>
        <button type="button" onclick="excluirBloqueioAgendaAdmin('${b.id}')" title="Remover Bloqueio"
          class="ml-1 text-rose-400 hover:text-rose-700 font-bold p-0.5">✕</button>
      </div>
    `).join('');
    if (window.feather) feather.replace();
  } catch (err) {
    console.warn('[Bloqueios Error]:', err);
  }
}

async function adicionarBloqueioAgendaAdmin(e) {
  e.preventDefault();
  const data_bloqueio = document.getElementById('bloqueio-data')?.value;
  const motivo = document.getElementById('bloqueio-motivo')?.value.trim();
  if (!data_bloqueio || !motivo) return;

  try {
    const res = await fetch(`${API_BASE}/api/agenda/bloqueios`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      body: JSON.stringify({ data_bloqueio, motivo })
    });
    if (!res.ok) throw new Error('Erro ao cadastrar bloqueio');
    document.getElementById('bloqueio-data').value = '';
    document.getElementById('bloqueio-motivo').value = '';
    carregarBloqueiosAgendaAdmin();
  } catch (err) {
    alert(err.message);
  }
}

async function excluirBloqueioAgendaAdmin(id) {
  if (!confirm('Deseja desbloquear esta data para agendamentos?')) return;
  try {
    const res = await fetch(`${API_BASE}/api/agenda/bloqueios/${id}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) throw new Error('Erro ao excluir bloqueio');
    carregarBloqueiosAgendaAdmin();
  } catch (err) {
    alert(err.message);
  }
}

async function carregarRecepcaoHojeAdmin(dataStr) {
  const tbody = document.getElementById('agenda-recepcao-tabela-corpo');
  const inputFiltro = document.getElementById('agenda-recepcao-filtro-data');
  const targetDate = dataStr || (inputFiltro ? inputFiltro.value : '') || new Date().toISOString().split('T')[0];
  if (inputFiltro && !inputFiltro.value) inputFiltro.value = targetDate;
  if (!tbody) return;

  try {
    const res = await fetch(`${API_BASE}/api/agenda/recepcao?data=${targetDate}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) throw new Error('Erro ao carregar fila');
    const data = await res.json();
    const agendamentos = data.agendamentos || [];

    if (agendamentos.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" class="p-8 text-center text-xs text-[#86868b]">Nenhum colaborador agendado para o dia <strong>${targetDate}</strong>.</td></tr>`;
      return;
    }

    const badgeStatusMap = {
      agendado: '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-[#0071e3] border border-blue-200/60">Agendado</span>',
      compareceu: '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200/60">Na Recepção</span>',
      em_atendimento: '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-50 text-purple-800 border border-purple-200/60">Em Consulta</span>',
      concluido: '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200/60">Atendido</span>',
      ausente: '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-800 border border-rose-200/60">Ausente</span>',
      cancelado: '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-500 border border-slate-200">Cancelado</span>'
    };

    tbody.innerHTML = agendamentos.map(a => {
      const hora = a.hora_agendamento ? a.hora_agendamento.substring(0, 5) : '—';
      const badge = badgeStatusMap[a.status] || a.status;

      return `
        <tr class="hover:bg-[#fbfbfd] transition">
          <td class="px-4 py-3 font-mono font-bold text-xs text-[#1d1d1f]">${hora}</td>
          <td class="px-4 py-3">
            <div class="font-bold text-xs text-[#1d1d1f]">${escapeHTML(a.colaborador_nome)}</div>
            <div class="text-[10px] text-[#86868b] font-mono">${a.colaborador_cpf || 'Sem CPF'}</div>
          </td>
          <td class="px-4 py-3 text-xs text-slate-600">${escapeHTML(a.colaborador_cargo || 'Geral')}</td>
          <td class="px-4 py-3">
            <div class="text-xs font-semibold text-[#1d1d1f] truncate max-w-xs">${escapeHTML(a.empresa_nome)}</div>
            <div class="text-[10px] text-[#86868b] font-mono">${a.empresa_cnpj || ''}</div>
          </td>
          <td class="px-4 py-3 text-xs font-semibold text-slate-800">${escapeHTML(a.tipo_exame)}</td>
          <td class="px-4 py-3 font-mono text-[11px] text-[#0071e3] font-semibold">${escapeHTML(a.guia_numero || '—')}</td>
          <td class="px-4 py-3 text-center">${badge}</td>
          <td class="px-4 py-3 text-right">
            <div class="flex items-center justify-end gap-1.5">
              ${a.status === 'agendado' ? `
                <button onclick="atualizarStatusAgendamentoAdmin('${a.id}', 'compareceu')" title="Marcar Chegada"
                  class="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-semibold border border-emerald-200/60 shadow-2xs transition">
                  ✓ Chegou
                </button>
                <button onclick="atualizarStatusAgendamentoAdmin('${a.id}', 'ausente')" title="Não Compareceu"
                  class="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-semibold border border-rose-200/60 shadow-2xs transition">
                  Ausente
                </button>
              ` : ''}
              ${a.status === 'compareceu' ? `
                <button onclick="atualizarStatusAgendamentoAdmin('${a.id}', 'concluido')" title="Exame Finalizado"
                  class="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-[#0071e3] text-[11px] font-semibold border border-blue-200/60 shadow-2xs transition">
                  Concluir
                </button>
              ` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="8" class="p-6 text-center text-xs text-rose-600">${escapeHTML(err.message)}</td></tr>`;
  }
}

async function atualizarStatusAgendamentoAdmin(id, status) {
  try {
    const res = await fetch(`${API_BASE}/api/agenda/agendamentos/${id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ status })
    });
    if (!res.ok) throw new Error('Erro ao atualizar status');
    carregarRecepcaoHojeAdmin();
    carregarRequerimentosAgendaAdmin();
  } catch (err) {
    alert(err.message);
  }
}

// ==============================================================================
// FILA DE NOVOS REQUERIMENTOS DE AGENDAMENTO (EQUIPE DE AGENDAMENTO)
// ==============================================================================
let requerimentosAgendaCache = [];
let filtroRequerimentosAtual = 'todos';

function filtrarRequerimentosAgenda(status) {
  filtroRequerimentosAtual = status;
  ['todos', 'agendado', 'confirmado', 'concluido'].forEach(s => {
    const btn = document.getElementById(`req-filtro-${s}`);
    if (btn) {
      if (s === status) {
        btn.className = 'px-3 py-1 rounded-lg text-xs font-semibold bg-white text-[#1d1d1f] shadow-xs transition';
      } else {
        btn.className = 'px-3 py-1 rounded-lg text-xs font-medium text-[#86868b] hover:text-[#1d1d1f] transition';
      }
    }
  });
  carregarRequerimentosAgendaAdmin(status);
}

async function carregarRequerimentosAgendaAdmin(statusFiltro) {
  const tbody = document.getElementById('agenda-requerimentos-tabela-corpo');
  const badgeContador = document.getElementById('badge-total-requerimentos');
  const status = statusFiltro !== undefined ? statusFiltro : filtroRequerimentosAtual;
  if (!tbody) return;

  try {
    const res = await fetch(`${API_BASE}/api/agenda/requerimentos?status=${status}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) throw new Error('Erro ao carregar novos requerimentos');
    const data = await res.json();
    const reqs = data.requerimentos || [];
    requerimentosAgendaCache = reqs;

    if (badgeContador) {
      const pendentes = reqs.filter(r => r.status === 'agendado').length;
      badgeContador.textContent = `${pendentes} Pendente${pendentes === 1 ? '' : 's'} (${reqs.length} total)`;
    }

    if (reqs.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" class="p-8 text-center text-xs text-[#86868b]">Nenhum requerimento de agendamento encontrado para este filtro.</td></tr>`;
      return;
    }

    const badgeStatusMap = {
      agendado: '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200/80">Novo / Aguardando</span>',
      confirmado: '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-[#0071e3] border border-blue-200/60">Confirmado</span>',
      compareceu: '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-50 text-purple-800 border border-purple-200/60">Na Recepção</span>',
      concluido: '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200/60">Atendido</span>',
      ausente: '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-800 border border-rose-200/60">Ausente</span>',
      cancelado: '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-500 border border-slate-200">Cancelado</span>'
    };

    tbody.innerHTML = reqs.map(r => {
      const hora = r.hora_agendamento ? r.hora_agendamento.substring(0, 5) : '—';
      const dataFormatada = r.data_agendamento ? String(r.data_agendamento).slice(0, 10).split('-').reverse().join('-') : '—';
      const badge = badgeStatusMap[r.status] || r.status;
      const criadoEm = r.created_at ? new Date(r.created_at).toLocaleDateString('pt-BR') : '';

      return `
        <tr class="hover:bg-[#fbfbfd] transition">
          <td class="px-4 py-3">
            <div class="font-mono font-bold text-xs text-[#0071e3]">${escapeHTML(r.guia_numero || 'S/N')}</div>
            <div class="text-[10px] text-[#86868b]">Solicitado: ${criadoEm}</div>
          </td>
          <td class="px-4 py-3">
            <div class="font-bold text-xs text-[#1d1d1f]">${escapeHTML(r.colaborador_nome)}</div>
            <div class="text-[10px] text-[#86868b] font-mono">${r.colaborador_cpf || 'Sem CPF'}</div>
          </td>
          <td class="px-4 py-3 text-xs text-slate-600">${escapeHTML(r.colaborador_cargo || 'Geral')}</td>
          <td class="px-4 py-3">
            <div class="text-xs font-semibold text-[#1d1d1f] truncate max-w-[200px]">${escapeHTML(r.empresa_fantasia || r.empresa_nome)}</div>
            <div class="text-[10px] text-[#86868b] font-mono">${r.empresa_cnpj || ''}</div>
          </td>
          <td class="px-4 py-3">
            <span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-800 border border-slate-200">
              ${escapeHTML(r.tipo_exame)}
            </span>
          </td>
          <td class="px-4 py-3">
            <div class="font-semibold text-xs text-[#1d1d1f]">${dataFormatada}</div>
            <div class="font-mono text-[11px] text-[#86868b]">às ${hora}</div>
          </td>
          <td class="px-4 py-3 text-center">${badge}</td>
          <td class="px-4 py-3 text-right">
            <div class="flex items-center justify-end gap-1.5">
              ${r.status === 'agendado' ? `
                <button onclick="confirmarRequerimentoAgenda('${r.id}')" title="Confirmar Agendamento"
                  class="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-semibold border border-emerald-200/60 shadow-2xs transition">
                  Confirmar
                </button>
              ` : ''}
              <button onclick="abrirModalGuiaAso('${r.id}')" title="Visualizar e Imprimir Guia ASO"
                class="px-2.5 py-1 rounded-lg bg-white hover:bg-[#f5f5f7] text-[#1d1d1f] text-[11px] font-semibold border border-[#d2d2d7] shadow-2xs transition flex items-center gap-1">
                <i data-feather="file-text" class="w-3 h-3 text-[#0071e3]"></i>
                <span>Guia</span>
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    if (window.feather) feather.replace();
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="8" class="p-6 text-center text-xs text-rose-600">${escapeHTML(err.message)}</td></tr>`;
  }
}

async function confirmarRequerimentoAgenda(id) {
  try {
    const res = await fetch(`${API_BASE}/api/agenda/agendamentos/${id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ status: 'confirmado' })
    });
    if (!res.ok) throw new Error('Erro ao confirmar agendamento');
    carregarRequerimentosAgendaAdmin();
    carregarRecepcaoHojeAdmin();
  } catch (err) {
    alert(err.message);
  }
}

async function abrirModalGuiaAso(id) {
  const modal = document.getElementById('modal-guia-aso');
  const container = document.getElementById('guia-aso-printable-content');
  if (!modal || !container) return;

  container.innerHTML = '<div class="p-8 text-center text-xs text-[#86868b]">Carregando dados da guia...</div>';
  modal.classList.remove('hidden');

  try {
    const res = await fetch(`${API_BASE}/api/agenda/agendamentos/${id}/guia`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) throw new Error('Erro ao obter guia');
    const g = await res.json();

    const dataFormatada = g.data_agendamento ? String(g.data_agendamento).slice(0, 10).split('-').reverse().join('-') : '—';
    const hora = g.hora_agendamento ? g.hora_agendamento.substring(0, 5) : '—';

    container.innerHTML = `
      <div class="border border-[#e5e5ea] rounded-2xl p-6 bg-white space-y-6">
        <!-- Cabeçalho Oficial -->
        <div class="flex items-center justify-between border-b border-[#e5e5ea] pb-4">
          <div>
            <h3 class="text-base font-bold text-[#1d1d1f]">VitaCare Ocupacional</h3>
            <p class="text-[11px] text-[#86868b]">Medicina e Segurança do Trabalho • CNPJ: 28.528.167/0001-38</p>
            <p class="text-[11px] text-[#86868b]">Local: ${escapeHTML(g.local_atendimento || 'Clínica VitaCare (Sede)')}</p>
          </div>
          <div class="text-right">
            <span class="text-[10px] uppercase font-bold text-[#86868b]">Guia de Encaminhamento</span>
            <div class="text-sm font-mono font-bold text-[#0071e3]">${escapeHTML(g.guia_numero || '—')}</div>
            <span class="inline-block mt-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
              ${escapeHTML(g.tipo_exame ? g.tipo_exame.toUpperCase() : 'ASO')}
            </span>
          </div>
        </div>

        <!-- Dados da Empresa -->
        <div class="bg-[#fbfbfd] p-3.5 rounded-xl border border-[#f2f2f7] space-y-1">
          <div class="text-[10px] font-bold uppercase tracking-wider text-[#86868b]">Dados do Empregador / Empresa</div>
          <div class="text-xs font-bold text-[#1d1d1f]">${escapeHTML(g.empresa_nome)}</div>
          <div class="text-[11px] text-slate-600">CNPJ: <span class="font-mono">${g.empresa_cnpj || '—'}</span> • WhatsApp: ${g.empresa_whatsapp || '—'}</div>
        </div>

        <!-- Dados do Colaborador -->
        <div class="grid grid-cols-2 gap-3 bg-[#fbfbfd] p-3.5 rounded-xl border border-[#f2f2f7]">
          <div>
            <div class="text-[10px] font-bold uppercase tracking-wider text-[#86868b]">Colaborador(a)</div>
            <div class="text-xs font-bold text-[#1d1d1f]">${escapeHTML(g.colaborador_nome)}</div>
            <div class="text-[11px] text-slate-600">CPF: <span class="font-mono">${g.colaborador_cpf || '—'}</span></div>
          </div>
          <div>
            <div class="text-[10px] font-bold uppercase tracking-wider text-[#86868b]">Função / Setor</div>
            <div class="text-xs font-semibold text-[#1d1d1f]">${escapeHTML(g.colaborador_cargo || 'A definir')}</div>
            <div class="text-[11px] text-slate-600">Setor: ${escapeHTML(g.colab_setor || 'Operacional')}</div>
          </div>
        </div>

        <!-- Dados do Agendamento -->
        <div class="bg-blue-50/70 p-4 rounded-xl border border-blue-200/60 space-y-2">
          <div class="text-[10px] font-bold uppercase tracking-wider text-[#0071e3]">Data & Horário Reservado</div>
          <div class="text-sm font-bold text-[#1d1d1f] flex items-center gap-2">
            <span>📅 ${dataFormatada}</span>
            <span>⏰ ${hora}</span>
          </div>
          <p class="text-[11px] text-slate-700">Apresentar este documento ou o número da guia na recepção da clínica com 10 minutos de antecedência munido de documento oficial com foto (RG ou CNH).</p>
        </div>

        <!-- Instruções de Preparo -->
        <div class="text-[11px] text-slate-600 space-y-1 border-t border-[#f2f2f7] pt-3">
          <div class="font-bold text-[#1d1d1f]">Orientações Clínicas Importantes:</div>
          <ul class="list-disc pl-4 space-y-0.5 text-[10px]">
            <li>Para exames laboratoriais complementares com dosagem de glicemia ou perfil lipídico, recomenda-se jejum de 8 a 12 horas.</li>
            <li>Para audiometria, necessário repouso acústico de no mínimo 14 horas antes do teste.</li>
            <li>Caso utilize óculos de grau, favor levar para avaliação de acuidade visual.</li>
          </ul>
        </div>
      </div>
    `;

    if (window.feather) feather.replace();
  } catch (err) {
    container.innerHTML = `<div class="p-6 text-center text-xs text-rose-600">${escapeHTML(err.message)}</div>`;
  }
}

function fecharModalGuiaAso() {
  const modal = document.getElementById('modal-guia-aso');
  if (modal) modal.classList.add('hidden');
}

function imprimirGuiaAsoModal() {
  window.print();
}

// ------------------------------------------------------------------------------
// INATIVAR EMPRESA CLIENTE + MOVER PASTA NO SERVIDOR DELL (1-CLIENTES INATIVOS)
// ------------------------------------------------------------------------------
async function inativarEmpresaCliente() {
  if (!clienteDetalhesAtivo?.empresa?.id) return;
  const emp = clienteDetalhesAtivo.empresa;
  const nome = emp.nome_fantasia || emp.razao_social || 'esta empresa';
  const ok = confirm(`Deseja realmente INATIVAR "${nome}"?\n\nA empresa será marcada como inativa no sistema e sua pasta no Servidor Dell será movida automaticamente para "1-CLIENTES INATIVOS".`);
  if (!ok) return;

  try {
    const res = await fetch(`${API_BASE}/api/clientes/${emp.id}/inativar`, {
      method: 'PATCH',
      headers: { 'Authorization': `Bearer ${token}` }
    });
    const data = await res.json();
    if (!res.ok) {
      alert(data.error || 'Erro ao inativar empresa.');
      return;
    }
    const msgPasta = data.pasta_movida
      ? `\nPasta movida para: ${data.novo_caminho_dell}`
      : (data.aviso ? `\nAviso: ${data.aviso}` : '');
    alert(`Empresa inativada com sucesso!${msgPasta}`);
    if (typeof fecharModalClienteDetalhes === 'function') fecharModalClienteDetalhes();
    if (typeof carregarClientes === 'function') carregarClientes();
  } catch (err) {
    alert('Erro de conexão ao inativar empresa.');
  }
}


// ============================================================================
// CHAT INTERNO DA EQUIPE VITACARE [VITA-ATA-03]
// ============================================================================
let chatInternoCanalAtivo = 'geral';
let chatInternoTituloAtivo = '# Geral (Toda Equipe)';
let chatInternoSubtituloAtivo = 'Avisos e alinhamentos gerais da VitaCare';
let chatInternoTimer = null;
let chatInternoColegasCache = [];
let chatInternoMencoesSelecionadas = [];
let chatInternoUltimaChecagemMencao = localStorage.getItem('vitacare_last_mention_read') || new Date(Date.now() - 3600000).toISOString();

function verificarAutocompleteMencao(inputEl) {
  const popup = document.getElementById('chat-interno-mencao-popup');
  if (!popup) return;
  const val = inputEl.value || '';
  const match = val.match(/(?:^|\s)@([^\s@]*)$/);
  if (!match) {
    popup.classList.add('hidden');
    return;
  }
  const termo = (match[1] || '').toLowerCase();
  const opcoes = [
    { id: 'todos', nome: 'Todos', setor_padrao: 'canal' },
    ...chatInternoColegasCache
  ].filter(o => !termo || o.nome.toLowerCase().includes(termo));

  if (opcoes.length === 0) {
    popup.classList.add('hidden');
    return;
  }

  popup.innerHTML = opcoes.slice(0, 8).map(o => `
    <button type="button" onclick="inserirMencaoChatInterno('${o.id}', '${escapeHTML(o.nome).replace(/'/g, "\\'")}')"
      class="w-full text-left px-3 py-2 rounded-xl hover:bg-amber-50 text-xs flex items-center justify-between gap-2 transition-colors">
      <span class="font-semibold text-slate-800 truncate">@${escapeHTML(o.nome)}</span>
      <span class="text-[9px] uppercase px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-500 shrink-0">${escapeHTML(o.setor_padrao || 'equipe')}</span>
    </button>
  `).join('');
  popup.classList.remove('hidden');
}

function inserirMencaoChatInterno(id, nome) {
  const input = document.getElementById('chat-interno-input');
  const popup = document.getElementById('chat-interno-mencao-popup');
  if (!input) return;
  const val = input.value || '';
  input.value = val.replace(/(?:^|\s)@([^\s@]*)$/, (m) => (m.startsWith(' ') ? ' ' : '') + `@${nome} `);
  if (!chatInternoMencoesSelecionadas.some(x => x.id === id)) {
    chatInternoMencoesSelecionadas.push({ id, nome });
  }
  if (popup) popup.classList.add('hidden');
  input.focus();
}

function formatarConteudoComMencoes(texto, souEu, mencoes) {
  let html = escapeHTML(texto).replace(/\n/g, '<br>');
  const lista = Array.isArray(mencoes) && mencoes.length > 0
    ? mencoes.map(m => m.nome).filter(Boolean)
    : [];
  // Destaca menções registradas + padrão @Palavra
  const pillClass = souEu
    ? 'inline-block px-1.5 py-0.5 rounded-md bg-white/25 text-white font-bold'
    : 'inline-block px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-900 font-bold border border-amber-200/80';

  if (lista.length > 0) {
    lista.forEach(nome => {
      const escapedNome = escapeHTML(nome).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`@${escapedNome}`, 'gi');
      html = html.replace(re, `<span class="${pillClass}">@${escapeHTML(nome)}</span>`);
    });
  } else {
    html = html.replace(/@([A-Za-zÀ-ÿ0-9_.-]+)/g, `<span class="${pillClass}">@$1</span>`);
  }
  return html;
}

async function verificarMencoesPendentesChatInterno() {
  if (!token) return;
  try {
    const res = await fetch(`${API_BASE}/api/chat-interno/mencoes-recentes?desde=${encodeURIComponent(chatInternoUltimaChecagemMencao)}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) return;
    const mencoes = await res.json();
    const badge = document.getElementById('badge-chat-interno-mencoes');
    const sec = document.getElementById('chat-interno-section');
    const estaAberto = sec && !sec.classList.contains('hidden');
    if (badge) {
      if (mencoes.length > 0 && !estaAberto) {
        badge.textContent = mencoes.length;
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
    }
  } catch (_) {}
}

setInterval(() => {
  if (token) verificarMencoesPendentesChatInterno();
}, 15000);

async function carregarChatInterno() {
  if (!token) return;
  try {
    const res = await fetch(`${API_BASE}/api/chat-interno/canais`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (res.ok) {
      const data = await res.json();
      const canaisEl = document.getElementById('chat-interno-canais-lista');
      const colegasEl = document.getElementById('chat-interno-colegas-lista');

      if (canaisEl) {
        canaisEl.innerHTML = (data.canais || []).map(c => {
          const ativo = chatInternoCanalAtivo === c.id;
          return `<button type="button" onclick="selecionarCanalChatInterno('${c.id}', '# ${escapeHTML(c.nome)}', '${escapeHTML(c.descricao)}')"
            class="w-full text-left px-3 py-2 rounded-xl text-xs transition-all flex items-center gap-2 ${ativo ? 'bg-blue-50 text-[#0071e3] font-bold' : 'text-[#515154] hover:bg-[#f5f5f7] font-medium'}">
            <span class="text-slate-400 font-bold">#</span>
            <span class="truncate">${escapeHTML(c.nome)}</span>
          </button>`;
        }).join('');
      }

      if (colegasEl) {
        chatInternoColegasCache = data.colegas || [];
        const meuId = data.meu_id || usuario?.id || '';
        colegasEl.innerHTML = (data.colegas || []).map(op => {
          const dmId = 'dm:' + [meuId, op.id].sort().join(':');
          const ativo = chatInternoCanalAtivo === dmId;
          const setorTxt = op.setor_padrao ? `Setor: ${op.setor_padrao}` : 'Equipe VitaCare';
          return `<button type="button" onclick="selecionarCanalChatInterno('${dmId}', '${escapeHTML(op.nome)}', 'Mensagem direta • ${escapeHTML(setorTxt)}')"
            class="w-full text-left px-3 py-2 rounded-xl text-xs transition-all flex items-center justify-between gap-2 ${ativo ? 'bg-blue-50 text-[#0071e3] font-bold' : 'text-[#515154] hover:bg-[#f5f5f7] font-medium'}">
            <span class="truncate">${escapeHTML(op.nome)}</span>
            <span class="text-[9px] uppercase px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-500 shrink-0">${escapeHTML(op.setor_padrao || 'equipe')}</span>
          </button>`;
        }).join('') || '<p class="text-[11px] text-slate-400 px-2">Nenhum outro operador ativo.</p>';
      }
    }
  } catch (err) {
    console.error('[Chat Interno Canais]:', err);
  }

  chatInternoUltimaChecagemMencao = new Date().toISOString();
  localStorage.setItem('vitacare_last_mention_read', chatInternoUltimaChecagemMencao);
  const badgeMencao = document.getElementById('badge-chat-interno-mencoes');
  if (badgeMencao) badgeMencao.classList.add('hidden');

  await carregarMensagensChatInterno();
  if (chatInternoTimer) clearInterval(chatInternoTimer);
  chatInternoTimer = setInterval(() => {
    const sec = document.getElementById('chat-interno-section');
    if (sec && !sec.classList.contains('hidden')) {
      carregarMensagensChatInterno(true);
    }
  }, 5000);
}

function selecionarCanalChatInterno(canalId, titulo, subtitulo) {
  chatInternoCanalAtivo = canalId;
  chatInternoTituloAtivo = titulo;
  chatInternoSubtituloAtivo = subtitulo;
  const tEl = document.getElementById('chat-interno-titulo');
  const sEl = document.getElementById('chat-interno-subtitulo');
  if (tEl) tEl.textContent = titulo;
  if (sEl) sEl.textContent = subtitulo;
  carregarChatInterno();
}

async function carregarMensagensChatInterno(silencioso = false) {
  if (!token) return;
  const box = document.getElementById('chat-interno-mensagens');
  if (!box) return;
  try {
    const res = await fetch(`${API_BASE}/api/chat-interno/mensagens?canal=${encodeURIComponent(chatInternoCanalAtivo)}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) return;
    const msgs = await res.json();
    const estavaNoFim = box.scrollHeight - box.scrollTop - box.clientHeight < 80;

    if (!msgs || msgs.length === 0) {
      box.innerHTML = `<div class="h-full flex flex-col items-center justify-center text-center py-12 text-slate-400">
        <p class="text-xs font-semibold text-slate-600">Nenhuma mensagem neste canal ainda</p>
        <p class="text-[11px] text-slate-400 mt-1">Envie a primeira mensagem abaixo para iniciar a conversa com a equipe.</p>
      </div>`;
      return;
    }

    const meuId = usuario?.id;
    box.innerHTML = msgs.map(m => {
      const souEu = meuId && m.remetente_id === meuId;
      const hora = m.created_at ? new Date(m.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
      return `
        <div class="flex flex-col ${souEu ? 'items-end' : 'items-start'}">
          <div class="flex items-center gap-1.5 mb-1 px-1">
            <span class="text-[11px] font-bold text-slate-700">${escapeHTML(m.remetente_nome)}</span>
            ${m.remetente_setor ? `<span class="text-[9px] uppercase font-semibold px-1.5 py-0.5 rounded-full bg-slate-200/70 text-slate-600">${escapeHTML(m.remetente_setor)}</span>` : ''}
            <span class="text-[10px] text-slate-400">${hora}</span>
          </div>
          <div class="max-w-[80%] sm:max-w-[65%] px-4 py-2.5 rounded-2xl text-xs leading-relaxed shadow-2xs ${souEu ? 'bg-[#0071e3] text-white rounded-tr-sm' : 'bg-white text-[#1d1d1f] border border-[#e5e5ea] rounded-tl-sm'}">
            ${formatarConteudoComMencoes(m.conteudo, souEu, m.mencoes)}
          </div>
        </div>
      `;
    }).join('');

    if (!silencioso || estavaNoFim) {
      box.scrollTop = box.scrollHeight;
    }
  } catch (err) {
    console.error('[Chat Interno Mensagens]:', err);
  }
}

async function enviarMensagemChatInterno(e) {
  e.preventDefault();
  const input = document.getElementById('chat-interno-input');
  if (!input) return;
  const conteudo = input.value.trim();
  if (!conteudo) return;
  const popup = document.getElementById('chat-interno-mencao-popup');
  if (popup) popup.classList.add('hidden');

  // Detecta menções realmente presentes no texto enviado
  const mencoesFinais = [];
  if (/@todos\b/i.test(conteudo)) {
    mencoesFinais.push({ id: 'todos', nome: 'Todos' });
  }
  chatInternoColegasCache.forEach(op => {
    if (conteudo.toLowerCase().includes(`@${op.nome.toLowerCase()}`)) {
      mencoesFinais.push({ id: op.id, nome: op.nome });
    }
  });
  chatInternoMencoesSelecionadas = [];
  input.value = '';
  try {
    const res = await fetch(`${API_BASE}/api/chat-interno/mensagens`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ canal: chatInternoCanalAtivo, conteudo, mencoes: mencoesFinais })
    });
    if (res.ok) {
      await carregarMensagensChatInterno(false);
    }
  } catch (err) {
    console.error('[Chat Interno Send]:', err);
  }
}
