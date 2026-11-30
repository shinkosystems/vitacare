// ==============================================================================
// PORTAL DO CLIENTE RH — VITACARE OCUPACIONAL
// Lógica de Autenticação, Dashboard, Colaboradores, ASOs e Laudos
// ==============================================================================

const API_BASE = window.location.pathname.startsWith('/vitacare') ? '/vitacare' : '';
let portalToken = localStorage.getItem('vitacare_portal_token') || null;
let usuarioAtivo = null;
let listaColaboradoresCache = [];
let debounceBuscaTimeout = null;

// Inicialização
document.addEventListener('DOMContentLoaded', async () => {
  // Verifica se veio com token de impersonação via URL
  const urlParams = new URLSearchParams(window.location.search);
  const impToken = urlParams.get('impersonate_token');
  if (impToken) {
    portalToken = impToken;
    localStorage.setItem('vitacare_portal_token', portalToken);
    // Limpa o token da URL visual
    window.history.replaceState({}, document.title, window.location.pathname);
  }

  if (portalToken) {
    await validarSessaoPortal();
  } else {
    exibirLogin();
  }
  if (window.feather) feather.replace();
});

// ------------------------------------------------------------------------------
// AUTENTICAÇÃO
// ------------------------------------------------------------------------------
async function validarSessaoPortal() {
  try {
    const res = await fetch(`${API_BASE}/api/portal/auth/me`, {
      headers: { 'Authorization': `Bearer ${portalToken}` }
    });
    if (!res.ok) throw new Error('Sessão expirada');
    const data = await res.json();
    usuarioAtivo = data;
    exibirApp();
  } catch (err) {
    console.warn('[Portal Sessao]:', err.message);
    realizarLogoutPortal();
  }
}

async function realizarLoginPortal(e) {
  e.preventDefault();
  const cnpj = (document.getElementById('login-cnpj')?.value || '').trim();
  const email = (document.getElementById('login-email')?.value || '').trim();
  const senha = (document.getElementById('login-senha')?.value || '').trim();
  const erroBox = document.getElementById('login-erro');
  const btnSubmit = document.getElementById('btn-login-submit');

  if (erroBox) erroBox.classList.add('hidden');
  if (btnSubmit) {
    btnSubmit.disabled = true;
    btnSubmit.innerHTML = '<span>Verificando credenciais...</span>';
  }

  try {
    const res = await fetch(`${API_BASE}/api/portal/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cnpj, email, senha })
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao realizar login');

    portalToken = data.token;
    usuarioAtivo = data.usuario;
    localStorage.setItem('vitacare_portal_token', portalToken);

    exibirApp();
  } catch (err) {
    if (erroBox) {
      erroBox.textContent = err.message;
      erroBox.classList.remove('hidden');
    }
  } finally {
    if (btnSubmit) {
      btnSubmit.disabled = false;
      btnSubmit.innerHTML = '<span>Acessar Portal da Empresa</span><i data-feather="arrow-right" class="w-4 h-4"></i>';
      if (window.feather) feather.replace();
    }
  }
}

function realizarLogoutPortal() {
  portalToken = null;
  usuarioAtivo = null;
  localStorage.removeItem('vitacare_portal_token');
  exibirLogin();
}

function exibirLogin() {
  document.getElementById('login-view')?.classList.remove('hidden');
  document.getElementById('app-view')?.classList.add('hidden');
  if (window.feather) feather.replace();
}

function exibirApp() {
  document.getElementById('login-view')?.classList.add('hidden');
  document.getElementById('app-view')?.classList.remove('hidden');

  // Atualiza cabeçalho com os dados da empresa e do usuário
  if (usuarioAtivo && usuarioAtivo.empresa) {
    const emp = usuarioAtivo.empresa;
    const elIniciais = document.getElementById('nav-empresa-iniciais');
    if (elIniciais) elIniciais.textContent = obterIniciais(emp.nome_fantasia || emp.razao_social);

    const elNome = document.getElementById('nav-empresa-nome');
    if (elNome) elNome.textContent = emp.nome_fantasia || emp.razao_social;

    const elCnpj = document.getElementById('nav-empresa-cnpj');
    if (elCnpj) elCnpj.textContent = `CNPJ: ${emp.cnpj || '—'}`;

    const elUserNome = document.getElementById('nav-usuario-nome');
    if (elUserNome) elUserNome.textContent = usuarioAtivo.nome || 'Gestor RH';

    const elUserEmail = document.getElementById('nav-usuario-email');
    if (elUserEmail) elUserEmail.textContent = usuarioAtivo.email || '';

    // Se for operador admin/supervisor impersonando, exibe switcher rápido
    const switcher = document.getElementById('portal-admin-switcher');
    if (switcher) {
      if (usuarioAtivo.role === 'admin' || usuarioAtivo.is_admin_impersonating) {
        switcher.classList.remove('hidden');
        switcher.classList.add('flex');
        carregarSeletorEmpresasAdmin();
      } else {
        switcher.classList.add('hidden');
        switcher.classList.remove('flex');
      }
    }

    // Aplica personalização White Label se ativa na empresa
    if (emp.white_label && emp.white_label.ativo) {
      aplicarWhiteLabelPortal(emp.white_label);
    } else {
      removerWhiteLabelPortal();
    }
  }

  trocarAbaPortal('dashboard');
  if (window.feather) feather.replace();
}

async function carregarSeletorEmpresasAdmin() {
  const select = document.getElementById('portal-admin-empresa-select');
  if (!select) return;
  try {
    const res = await fetch(`${API_BASE}/api/portal/empresas-disponiveis`, {
      headers: { 'Authorization': `Bearer ${portalToken}` }
    });
    if (!res.ok) return;
    const empresas = await res.json();
    const currentEmpId = usuarioAtivo && usuarioAtivo.empresa ? usuarioAtivo.empresa.id : null;
    select.innerHTML = empresas.map(e => `
      <option value="${e.id}" ${currentEmpId == e.id ? 'selected' : ''}>
        ${escapeHTML(e.nome_fantasia || e.razao_social)}
      </option>
    `).join('');
  } catch (err) {
    console.warn('[Admin Switcher Error]:', err);
  }
}

async function alternarEmpresaAdminPortal(empresaId) {
  if (!empresaId) return;
  try {
    const res = await fetch(`${API_BASE}/api/portal/alternar-empresa`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${portalToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ empresa_id: empresaId })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao alternar empresa');
    portalToken = data.token;
    localStorage.setItem('vitacare_portal_token', portalToken);
    await validarSessaoPortal();
  } catch (err) {
    alert('Erro ao alternar empresa: ' + err.message);
  }
}

// ------------------------------------------------------------------------------
// NAVEGAÇÃO ENTRE ABAS
// ------------------------------------------------------------------------------
function trocarAbaPortal(aba) {
  ['dashboard', 'colaboradores', 'agendamento', 'laudos'].forEach(a => {
    const container = document.getElementById(`portal-aba-${a}`);
    const btn = document.getElementById(`tab-btn-${a}`);
    if (container) {
      if (a === aba) container.classList.remove('hidden');
      else container.classList.add('hidden');
    }
    if (btn) {
      if (a === aba) {
        btn.className = 'flex-1 sm:flex-initial px-3.5 sm:px-4 py-1.5 rounded-lg text-xs font-semibold bg-white text-[#1d1d1f] shadow-xs flex items-center justify-center gap-1.5 transition whitespace-nowrap';
      } else {
        btn.className = 'flex-1 sm:flex-initial px-3.5 sm:px-4 py-1.5 rounded-lg text-xs font-medium text-[#86868b] hover:text-[#1d1d1f] flex items-center justify-center gap-1.5 transition whitespace-nowrap';
      }
    }
  });

  if (aba === 'dashboard') carregarDashboardPortal();
  if (aba === 'colaboradores') carregarColaboradoresPortal();
  if (aba === 'agendamento') carregarSelectColaboradoresAgendamento();
  if (aba === 'laudos') carregarLaudosPortal();

  if (window.feather) feather.replace();
}

// ------------------------------------------------------------------------------
// DASHBOARD & VISÃO GERAL
// ------------------------------------------------------------------------------
async function carregarDashboardPortal() {
  if (!portalToken) return;

  try {
    const res = await fetch(`${API_BASE}/api/portal/dashboard`, {
      headers: { 'Authorization': `Bearer ${portalToken}` }
    });
    if (!res.ok) throw new Error('Erro ao carregar dados do dashboard');
    const data = await res.json();

    const { empresa, kpis, laudos, proximos_periodicos, solicitacoes_exames } = data;

    // 1. KPIs
    document.getElementById('dash-kpi-total').textContent = kpis.total || 0;
    document.getElementById('dash-kpi-aptos').textContent = kpis.aptos || 0;
    document.getElementById('dash-kpi-vencendo').textContent = kpis.vencendo_30d || 0;
    document.getElementById('dash-kpi-grau').textContent = `Grau ${empresa.grau_risco || 1}`;

    const badgeCount = document.getElementById('tab-count-colaboradores');
    if (badgeCount) badgeCount.textContent = kpis.total || 0;

    // 2. Cards Laudos Vigentes
    const cardsLaudos = document.getElementById('dash-cards-laudos');
    if (cardsLaudos) {
      const pgr = (laudos || []).find(l => l.tipo_documento === 'PGR');
      const pcmso = (laudos || []).find(l => l.tipo_documento === 'PCMSO');

      cardsLaudos.innerHTML = `
        <div class="p-4 sm:p-5 bg-white border border-[#e5e5ea] rounded-2xl shadow-2xs space-y-2.5">
          <div class="flex items-center justify-between">
            <span class="text-xs font-bold text-[#1d1d1f] uppercase tracking-wider flex items-center gap-2">
              <i data-feather="file-text" class="w-4 h-4 text-blue-500"></i> PGR (Programa de Riscos)
            </span>
            ${pgr ? obterBadgeStatus(pgr.status_alerta, pgr.data_vencimento) : '<span class="text-xs text-[#86868b]">Pendente</span>'}
          </div>
          <p class="text-xs text-slate-700 font-medium truncate">${pgr ? escapeHTML(pgr.numero_laudo) : 'Nenhum PGR recente registrado.'}</p>
          <div class="text-[11px] text-[#86868b] flex items-center justify-between pt-1 border-t border-[#f2f2f7]">
            <span>Emissão: ${pgr ? formatarDataBR(pgr.data_emissao) : '—'}</span>
            <span class="font-bold text-slate-800">Vencimento: ${pgr ? formatarDataBR(pgr.data_vencimento) : '—'}</span>
          </div>
        </div>

        <div class="p-4 sm:p-5 bg-white border border-[#e5e5ea] rounded-2xl shadow-2xs space-y-2.5">
          <div class="flex items-center justify-between">
            <span class="text-xs font-bold text-[#1d1d1f] uppercase tracking-wider flex items-center gap-2">
              <i data-feather="heart" class="w-4 h-4 text-rose-500"></i> PCMSO (Saúde Ocupacional)
            </span>
            ${pcmso ? obterBadgeStatus(pcmso.status_alerta, pcmso.data_vencimento) : '<span class="text-xs text-[#86868b]">Pendente</span>'}
          </div>
          <p class="text-xs text-slate-700 font-medium truncate">${pcmso ? escapeHTML(pcmso.numero_laudo) : 'Nenhum PCMSO recente registrado.'}</p>
          <div class="text-[11px] text-[#86868b] flex items-center justify-between pt-1 border-t border-[#f2f2f7]">
            <span>Emissão: ${pcmso ? formatarDataBR(pcmso.data_emissao) : '—'}</span>
            <span class="font-bold text-slate-800">Vencimento: ${pcmso ? formatarDataBR(pcmso.data_vencimento) : '—'}</span>
          </div>
        </div>
      `;
    }

    // 3. Tabela de Periódicos a Vencer
    const tabelaPeriodicos = document.getElementById('dash-tabela-periodicos');
    if (tabelaPeriodicos) {
      if (!proximos_periodicos || proximos_periodicos.length === 0) {
        tabelaPeriodicos.innerHTML = '<tr><td colspan="5" class="p-6 text-center text-[#86868b]">Nenhum exame periódico agendado para os próximos dias.</td></tr>';
      } else {
        tabelaPeriodicos.innerHTML = proximos_periodicos.map(c => `
          <tr class="hover:bg-[#fbfbfd]">
            <td class="px-5 py-3 font-semibold text-[#1d1d1f]">${escapeHTML(c.nome)}</td>
            <td class="px-4 py-3 text-slate-600">${c.cargo || '—'} (${c.setor || '—'})</td>
            <td class="px-4 py-3 text-[#86868b]">${formatarDataBR(c.data_ultimo_aso)} (${c.tipo_ultimo_aso || 'Periódico'})</td>
            <td class="px-4 py-3 font-bold text-slate-800">${formatarDataBR(c.data_proximo_periodico)}</td>
            <td class="px-4 py-3 text-center">
              <button onclick="solicitarExameParaColaborador('${c.id}')"
                class="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-[#0071e3] font-semibold text-[11px] rounded-lg border border-blue-200/60 transition">
                Agendar ASO
              </button>
            </td>
          </tr>
        `).join('');
      }
    }

    // 4. Solicitações em Andamento no Kanban
    const listaSolicitacoes = document.getElementById('dash-lista-solicitacoes');
    if (listaSolicitacoes) {
      if (!solicitacoes_exames || solicitacoes_exames.length === 0) {
        listaSolicitacoes.innerHTML = '<div class="p-6 text-center text-xs text-[#86868b]">Nenhuma solicitação de agendamento em andamento no momento.</div>';
      } else {
        listaSolicitacoes.innerHTML = solicitacoes_exames.map(s => {
          let badgeStatus = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">Em Triagem</span>';
          if (s.status_coluna === 'em_analise') badgeStatus = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-[#0071e3] border border-blue-200">Em Agendamento</span>';
          if (s.status_coluna === 'concluido') badgeStatus = '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">Agendado / Concluído</span>';

          return `
            <div class="p-4 flex items-center justify-between gap-3">
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <span class="font-bold text-xs text-[#1d1d1f] truncate">${escapeHTML(s.titulo)}</span>
                  ${badgeStatus}
                </div>
                <p class="text-[11px] text-[#86868b] truncate mt-0.5">${escapeHTML(s.descricao)}</p>
              </div>
              <div class="text-right text-[10px] text-[#86868b] shrink-0 font-mono">
                ${formatarDataBR(s.created_at)}
              </div>
            </div>
          `;
        }).join('');
      }
    }

    if (window.feather) feather.replace();
  } catch (err) {
    console.error('Erro ao carregar dashboard:', err);
  }
}

// ------------------------------------------------------------------------------
// GESTÃO DE COLABORADORES
// ------------------------------------------------------------------------------
async function carregarColaboradoresPortal() {
  if (!portalToken) return;
  const busca = (document.getElementById('filtro-colab-busca')?.value || '').trim();

  const tbody = document.getElementById('portal-tabela-colaboradores');
  const listaMobile = document.getElementById('portal-lista-colaboradores-mobile');

  try {
    const params = new URLSearchParams();
    if (busca) params.append('busca', busca);

    const res = await fetch(`${API_BASE}/api/portal/colaboradores?${params.toString()}`, {
      headers: { 'Authorization': `Bearer ${portalToken}` }
    });
    if (!res.ok) throw new Error('Falha ao listar colaboradores');
    const colaboradores = await res.json();
    listaColaboradoresCache = colaboradores;

    renderizarColaboradores(colaboradores);
  } catch (err) {
    console.error('Erro ao carregar colaboradores:', err);
    if (tbody) tbody.innerHTML = '<tr><td colspan="7" class="p-8 text-center text-rose-500">Erro ao carregar colaboradores.</td></tr>';
  }
}

function debounceBuscarColaboradoresPortal() {
  clearTimeout(debounceBuscaTimeout);
  debounceBuscaTimeout = setTimeout(() => {
    carregarColaboradoresPortal();
  }, 300);
}

function renderizarColaboradores(colaboradores) {
  const tbody = document.getElementById('portal-tabela-colaboradores');
  const listaMobile = document.getElementById('portal-lista-colaboradores-mobile');

  if (colaboradores.length === 0) {
    if (tbody) tbody.innerHTML = '<tr><td colspan="7" class="p-8 text-center text-[#86868b]">Nenhum colaborador encontrado. Clique em "+ Novo Colaborador" para cadastrar.</td></tr>';
    if (listaMobile) listaMobile.innerHTML = '<div class="p-8 text-center text-xs text-[#86868b]">Nenhum colaborador encontrado.</div>';
    return;
  }

  // Desktop
  if (tbody) {
    tbody.innerHTML = colaboradores.map(c => `
      <tr class="hover:bg-[#fbfbfd]">
        <td class="px-5 py-3.5">
          <div class="font-bold text-[#1d1d1f]">${escapeHTML(c.nome)}</div>
          ${c.matricula ? `<div class="text-[10px] text-[#86868b] font-mono">Matrícula: ${c.matricula}</div>` : ''}
        </td>
        <td class="px-4 py-3.5 font-mono text-[11px] text-slate-600">${c.cpf || '—'}</td>
        <td class="px-5 py-3.5 text-slate-700">${c.cargo || 'Geral'} <span class="text-[#86868b]">(${c.setor || 'Operacional'})</span></td>
        <td class="px-4 py-3.5 text-[#86868b]">${formatarDataBR(c.data_ultimo_aso)}</td>
        <td class="px-4 py-3.5 font-semibold text-slate-800">${formatarDataBR(c.data_proximo_periodico)}</td>
        <td class="px-4 py-3.5 text-center">
          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${c.status_aptidao === 'Apto' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-amber-50 text-amber-700 border border-amber-200'}">
            ${c.status_aptidao || 'Apto'}
          </span>
        </td>
        <td class="px-5 py-3.5 text-right space-x-1.5 whitespace-nowrap">
          <button onclick="solicitarExameParaColaborador('${c.id}')" title="Solicitar Exame ASO"
            class="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-[#0071e3] font-semibold text-[11px] rounded-lg border border-blue-200/60 transition">
            Agendar ASO
          </button>
          <button onclick="editarColaborador('${c.id}')" title="Editar Colaborador"
            class="p-1 rounded-lg text-slate-500 hover:text-[#0071e3] hover:bg-slate-100 transition">
            <i data-feather="edit-2" class="w-3.5 h-3.5"></i>
          </button>
          <button onclick="excluirColaborador('${c.id}', '${escapeHTML(c.nome)}')" title="Desativar Colaborador"
            class="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition">
            <i data-feather="trash-2" class="w-3.5 h-3.5"></i>
          </button>
        </td>
      </tr>
    `).join('');
  }

  // Mobile
  if (listaMobile) {
    listaMobile.innerHTML = colaboradores.map(c => `
      <div class="p-4 space-y-2">
        <div class="flex items-center justify-between">
          <span class="font-bold text-xs text-[#1d1d1f]">${escapeHTML(c.nome)}</span>
          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${c.status_aptidao === 'Apto' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-amber-50 text-amber-700 border border-amber-200'}">
            ${c.status_aptidao || 'Apto'}
          </span>
        </div>
        <div class="text-[11px] text-slate-600">${c.cargo || 'Geral'} • ${c.setor || 'Operacional'}</div>
        <div class="text-[10px] text-[#86868b] flex items-center justify-between pt-1 border-t border-[#f2f2f7]">
          <span>CPF: ${c.cpf || '—'}</span>
          <span>Próx. Periódico: <b>${formatarDataBR(c.data_proximo_periodico)}</b></span>
        </div>
        <div class="flex items-center justify-end gap-2 pt-1">
          <button onclick="solicitarExameParaColaborador('${c.id}')"
            class="px-3 py-1 bg-blue-50 text-[#0071e3] font-semibold text-xs rounded-lg border border-blue-200/60">
            Agendar ASO
          </button>
          <button onclick="editarColaborador('${c.id}')" class="p-1 text-slate-600">
            <i data-feather="edit-2" class="w-4 h-4"></i>
          </button>
        </div>
      </div>
    `).join('');
  }

  if (window.feather) feather.replace();
}

function abrirModalColaborador() {
  document.getElementById('modal-colab-titulo').textContent = 'Novo Colaborador';
  document.getElementById('colab-id').value = '';
  document.getElementById('form-colaborador').reset();
  document.getElementById('modal-colaborador').classList.remove('hidden');
  if (window.feather) feather.replace();
}

function fecharModalColaborador() {
  document.getElementById('modal-colaborador').classList.add('hidden');
}

function editarColaborador(id) {
  const c = listaColaboradoresCache.find(col => col.id === id);
  if (!c) return;

  document.getElementById('modal-colab-titulo').textContent = 'Editar Colaborador';
  document.getElementById('colab-id').value = c.id;
  document.getElementById('colab-nome').value = c.nome || '';
  document.getElementById('colab-cpf').value = c.cpf || '';
  document.getElementById('colab-matricula').value = c.matricula || '';
  document.getElementById('colab-cargo').value = c.cargo || '';
  document.getElementById('colab-setor').value = c.setor || '';
  document.getElementById('colab-tipo-aso').value = c.tipo_ultimo_aso || 'Admissional';
  document.getElementById('colab-aptidao').value = c.status_aptidao || 'Apto';
  document.getElementById('colab-data-aso').value = c.data_ultimo_aso ? c.data_ultimo_aso.split('T')[0] : '';
  document.getElementById('colab-admissao').value = c.data_admissao ? c.data_admissao.split('T')[0] : '';

  document.getElementById('modal-colaborador').classList.remove('hidden');
  if (window.feather) feather.replace();
}

async function salvarColaborador(e) {
  e.preventDefault();
  const id = document.getElementById('colab-id').value;
  const payload = {
    nome: document.getElementById('colab-nome').value.trim(),
    cpf: document.getElementById('colab-cpf').value.trim(),
    matricula: document.getElementById('colab-matricula').value.trim(),
    cargo: document.getElementById('colab-cargo').value.trim(),
    setor: document.getElementById('colab-setor').value.trim(),
    tipo_ultimo_aso: document.getElementById('colab-tipo-aso').value,
    status_aptidao: document.getElementById('colab-aptidao').value,
    data_ultimo_aso: document.getElementById('colab-data-aso').value || null,
    data_admissao: document.getElementById('colab-admissao').value || null
  };

  const url = id ? `${API_BASE}/api/portal/colaboradores/${id}` : `${API_BASE}/api/portal/colaboradores`;
  const method = id ? 'PUT' : 'POST';

  try {
    const res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${portalToken}`
      },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const errData = await res.json();
      throw new Error(errData.error || 'Erro ao salvar colaborador');
    }

    fecharModalColaborador();
    carregarColaboradoresPortal();
  } catch (err) {
    alert(err.message);
  }
}

async function excluirColaborador(id, nome) {
  if (!confirm(`Deseja realmente desativar o colaborador ${nome}?`)) return;

  try {
    const res = await fetch(`${API_BASE}/api/portal/colaboradores/${id}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${portalToken}` }
    });
    if (!res.ok) throw new Error('Erro ao desativar');
    carregarColaboradoresPortal();
  } catch (err) {
    alert(err.message);
  }
}

// ------------------------------------------------------------------------------
// IMPORTAÇÃO CSV
// ------------------------------------------------------------------------------
function abrirModalImportarCSV() {
  document.getElementById('texto-csv-preview').value = '';
  document.getElementById('importar-csv-feedback').classList.add('hidden');
  document.getElementById('modal-importar-csv').classList.remove('hidden');
  if (window.feather) feather.replace();
}

function fecharModalImportarCSV() {
  document.getElementById('modal-importar-csv').classList.add('hidden');
}

function lerArquivoCSV(e) {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (event) => {
    document.getElementById('texto-csv-preview').value = event.target.result;
  };
  reader.readAsText(file);
}

async function processarImportacaoCSV() {
  const rawText = (document.getElementById('texto-csv-preview').value || '').trim();
  const feedback = document.getElementById('importar-csv-feedback');
  if (!rawText) {
    alert('Insira ou carregue os dados do arquivo CSV');
    return;
  }

  const linhas = rawText.split('\n').map(l => l.trim()).filter(Boolean);
  if (linhas.length <= 1) {
    alert('O CSV deve conter ao menos uma linha de cabeçalho e uma de dados');
    return;
  }

  // Parse simplificado
  const headers = linhas[0].split(',').map(h => h.trim().toLowerCase());
  const colaboradores = [];

  for (let i = 1; i < linhas.length; i++) {
    const cols = linhas[i].split(',').map(c => c.trim());
    if (cols.length < 2) continue;

    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = cols[idx] || '';
    });

    colaboradores.push({
      nome: obj.nome || cols[0],
      cpf: obj.cpf || cols[1] || '',
      cargo: obj.cargo || cols[2] || 'Geral',
      setor: obj.setor || cols[3] || 'Operacional',
      matricula: obj.matricula || cols[4] || '',
      data_ultimo_aso: obj.data_ultimo_aso || cols[5] || null
    });
  }

  feedback.className = 'p-3 rounded-xl text-xs bg-blue-50 text-[#0071e3] border border-blue-200';
  feedback.textContent = `Enviando ${colaboradores.length} registros para importação...`;
  feedback.classList.remove('hidden');

  try {
    const res = await fetch(`${API_BASE}/api/portal/colaboradores/importar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${portalToken}`
      },
      body: JSON.stringify({ colaboradores })
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro na importação');

    feedback.className = 'p-3 rounded-xl text-xs bg-emerald-50 text-emerald-700 border border-emerald-200';
    feedback.textContent = data.message;

    setTimeout(() => {
      fecharModalImportarCSV();
      carregarColaboradoresPortal();
    }, 1500);
  } catch (err) {
    feedback.className = 'p-3 rounded-xl text-xs bg-rose-50 text-rose-700 border border-rose-200';
    feedback.textContent = err.message;
  }
}

// ------------------------------------------------------------------------------
// SOLICITAÇÃO DE EXAMES ASO
// ------------------------------------------------------------------------------
async function carregarSelectColaboradoresAgendamento() {
  const select = document.getElementById('solicitar-colaborador-id');
  if (!select) return;

  if (listaColaboradoresCache.length === 0) {
    await carregarColaboradoresPortal();
  }

  select.innerHTML = '<option value="">Selecione um colaborador cadastrado...</option>' +
    listaColaboradoresCache.map(c => `
      <option value="${c.id}">${escapeHTML(c.nome)} — ${c.cargo || 'Geral'} (${c.cpf || 'Sem CPF'})</option>
    `).join('') +
    '<option value="novo">+ Cadastrar Novo Colaborador Não Listado</option>';
}

function solicitarExameParaColaborador(id) {
  trocarAbaPortal('agendamento');
  setTimeout(() => {
    const select = document.getElementById('solicitar-colaborador-id');
    if (select) select.value = id;
  }, 200);
}

let slotSelecionadoAtual = null;

function aoMudarTipoExame(tipo) {
  const checkJejum = document.getElementById('check-jejum');
  if (['Admissional', 'Periodico'].includes(tipo)) {
    if (checkJejum) checkJejum.checked = true;
  }
}

async function carregarSlotsDataPortal(dataStr) {
  const container = document.getElementById('portal-slots-container');
  const labelDia = document.getElementById('label-dia-semana');
  const txtSelecionado = document.getElementById('slot-selecionado-texto');
  const inputHora = document.getElementById('solicitar-hora-slot');
  const inputTurno = document.getElementById('solicitar-turno-slot');

  slotSelecionadoAtual = null;
  if (inputHora) inputHora.value = '';
  if (inputTurno) inputTurno.value = 'manha';
  if (txtSelecionado) txtSelecionado.textContent = 'Nenhum horário selecionado';

  if (!dataStr) {
    if (container) container.innerHTML = '<span class="text-xs text-[#86868b]">Selecione uma data acima para carregar a grade da clínica.</span>';
    if (labelDia) labelDia.textContent = '';
    return;
  }

  if (container) {
    container.innerHTML = `
      <div class="flex items-center justify-center gap-2 py-4 text-xs text-[#0071e3]">
        <svg class="animate-spin h-4 w-4" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"></path></svg>
        <span>Consultando vagas em tempo real...</span>
      </div>
    `;
  }

  try {
    const res = await fetch(`${API_BASE}/api/portal/agenda/slots?data=${dataStr}`, {
      headers: { 'Authorization': `Bearer ${portalToken}` }
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao carregar horários');

    if (!data.disponivel) {
      if (labelDia) labelDia.textContent = '';
      if (container) {
        container.innerHTML = `
          <div class="p-3 text-center text-xs text-rose-700 bg-rose-50 border border-rose-200/80 rounded-xl w-full">
            <strong>Indisponível:</strong> ${escapeHTML(data.motivo_bloqueio || 'Sem atendimento nesta data.')}
          </div>
        `;
      }
      return;
    }

    if (labelDia) labelDia.textContent = `${data.dia_nome} (${data.slots_disponiveis} horários com vagas)`;

    const manhaSlots = data.slots.filter(s => s.turno === 'manha');
    const tardeSlots = data.slots.filter(s => s.turno === 'tarde');

    const renderSlotBtn = (s) => {
      if (s.disponivel) {
        return `
          <button type="button" onclick="selecionarSlotPortal('${s.hora}', '${s.turno}', ${s.vagas_restantes})"
            id="slot-btn-${s.hora.replace(':', '')}"
            class="slot-opcao-btn px-3 py-2 rounded-xl text-xs font-semibold bg-white border border-[#e5e5ea] hover:border-[#0071e3] hover:bg-blue-50/50 text-[#1d1d1f] transition-all flex flex-col items-center justify-center gap-0.5 active:scale-95 shadow-2xs">
            <span class="text-xs font-bold">${s.hora}</span>
            <span class="text-[9px] text-emerald-700 font-medium">${s.vagas_restantes} vaga(s)</span>
          </button>
        `;
      } else {
        return `
          <div class="px-3 py-2 rounded-xl text-xs font-medium bg-[#f2f2f7] border border-[#e5e5ea] text-[#86868b] opacity-60 flex flex-col items-center justify-center gap-0.5 cursor-not-allowed">
            <span class="text-xs font-bold line-through">${s.hora}</span>
            <span class="text-[9px] text-rose-600 font-semibold">Esgotado</span>
          </div>
        `;
      }
    };

    let html = '<div class="w-full space-y-3 text-left">';
    if (manhaSlots.length > 0) {
      html += `
        <div>
          <span class="text-[10px] font-bold uppercase tracking-wider text-[#86868b] block mb-1.5">Turno da Manhã</span>
          <div class="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2">
            ${manhaSlots.map(renderSlotBtn).join('')}
          </div>
        </div>
      `;
    }
    if (tardeSlots.length > 0) {
      html += `
        <div>
          <span class="text-[10px] font-bold uppercase tracking-wider text-[#86868b] block mb-1.5">Turno da Tarde</span>
          <div class="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2">
            ${tardeSlots.map(renderSlotBtn).join('')}
          </div>
        </div>
      `;
    }
    html += '</div>';

    if (container) container.innerHTML = html;
  } catch (err) {
    if (container) {
      container.innerHTML = `<span class="text-xs text-rose-600">${escapeHTML(err.message)}</span>`;
    }
  }
}

function selecionarSlotPortal(hora, turno, vagas) {
  slotSelecionadoAtual = { hora, turno };
  const inputHora = document.getElementById('solicitar-hora-slot');
  const inputTurno = document.getElementById('solicitar-turno-slot');
  const txtSelecionado = document.getElementById('slot-selecionado-texto');

  if (inputHora) inputHora.value = hora;
  if (inputTurno) inputTurno.value = turno;
  if (txtSelecionado) txtSelecionado.innerHTML = `Horário Selecionado: <span class="text-emerald-700 font-bold">${hora}</span> (${turno === 'manha' ? 'Manhã' : 'Tarde'})`;

  document.querySelectorAll('.slot-opcao-btn').forEach(b => {
    b.className = 'slot-opcao-btn px-3 py-2 rounded-xl text-xs font-semibold bg-white border border-[#e5e5ea] hover:border-[#0071e3] hover:bg-blue-50/50 text-[#1d1d1f] transition-all flex flex-col items-center justify-center gap-0.5 active:scale-95 shadow-2xs';
  });

  const selectedBtn = document.getElementById(`slot-btn-${hora.replace(':', '')}`);
  if (selectedBtn) {
    selectedBtn.className = 'slot-opcao-btn px-3 py-2 rounded-xl text-xs font-bold bg-[#0071e3] border border-[#0071e3] text-white transition-all flex flex-col items-center justify-center gap-0.5 shadow-sm scale-105';
    const sub = selectedBtn.querySelector('span:last-child');
    if (sub) sub.className = 'text-[9px] text-blue-100 font-normal';
  }
}

async function enviarSolicitacaoExame(e) {
  e.preventDefault();
  const colaborador_id = document.getElementById('solicitar-colaborador-id').value;
  const tipo_exame = document.getElementById('solicitar-tipo-exame').value;
  const local_atendimento = document.getElementById('solicitar-local')?.value || 'Clínica VitaCare (Sede Central)';
  const data_agendamento = document.getElementById('solicitar-data-agendamento')?.value;
  const hora_agendamento = document.getElementById('solicitar-hora-slot')?.value;
  const turno = document.getElementById('solicitar-turno-slot')?.value || 'manha';
  const requer_jejum = document.getElementById('check-jejum')?.checked || false;
  const requer_repouso_acustico = document.getElementById('check-repouso-acustico')?.checked || false;
  const observacoes = document.getElementById('solicitar-observacoes').value.trim();
  const feedback = document.getElementById('solicitar-feedback');
  const btnSubmit = document.getElementById('btn-enviar-solicitacao');

  if (!data_agendamento) {
    alert('Por favor, selecione a data do exame.');
    return;
  }
  if (!hora_agendamento) {
    alert('Por favor, clique em um dos horários disponíveis na grade.');
    return;
  }

  if (feedback) feedback.classList.add('hidden');
  if (btnSubmit) {
    btnSubmit.disabled = true;
    btnSubmit.innerHTML = '<span>Processando agendamento...</span>';
  }

  try {
    const res = await fetch(`${API_BASE}/api/portal/solicitar-exame`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${portalToken}`
      },
      body: JSON.stringify({
        colaborador_id: colaborador_id === 'novo' ? null : colaborador_id,
        tipo_exame,
        local_atendimento,
        data_agendamento,
        hora_agendamento,
        turno,
        requer_jejum,
        requer_repouso_acustico,
        observacoes
      })
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao agendar exame');

    if (feedback) {
      feedback.className = 'p-4 rounded-2xl text-xs bg-emerald-50 text-emerald-800 border border-emerald-200/80 space-y-2';
      feedback.innerHTML = `
        <div class="font-bold text-sm text-emerald-900 flex items-center gap-1.5">
          <i data-feather="check-circle" class="w-4 h-4"></i>
          <span>Agendamento Confirmado com Sucesso!</span>
        </div>
        <p class="leading-relaxed">
          <strong>Guia de Encaminhamento:</strong> <span class="font-mono font-bold text-emerald-950">${escapeHTML(data.guia_numero)}</span><br>
          <strong>Data/Hora:</strong> ${data_agendamento} às ${hora_agendamento} (${local_atendimento})<br>
          O trabalhador foi registrado na recepção da clínica e o card já está visível para a equipe da VitaCare.
        </p>
      `;
      feedback.classList.remove('hidden');
      if (window.feather) feather.replace();
    }

    document.getElementById('form-solicitar-exame').reset();
    slotSelecionadoAtual = null;
    const txtSelecionado = document.getElementById('slot-selecionado-texto');
    if (txtSelecionado) txtSelecionado.textContent = 'Nenhum horário selecionado';
    const container = document.getElementById('portal-slots-container');
    if (container) container.innerHTML = '<span class="text-xs text-[#86868b]">Selecione uma data acima para carregar a grade da clínica.</span>';

    setTimeout(() => {
      trocarAbaPortal('dashboard');
    }, 4000);
  } catch (err) {
    if (feedback) {
      feedback.className = 'p-3.5 rounded-xl text-xs bg-rose-50 text-rose-700 border border-rose-200';
      feedback.textContent = err.message;
      feedback.classList.remove('hidden');
    }
  } finally {
    if (btnSubmit) {
      btnSubmit.disabled = false;
      btnSubmit.innerHTML = '<i data-feather="check-circle" class="w-4 h-4"></i><span>Confirmar Agendamento & Emitir Guia</span>';
      if (window.feather) feather.replace();
    }
  }
}

// ------------------------------------------------------------------------------
// LAUDOS TÉCNICOS
// ------------------------------------------------------------------------------
async function carregarLaudosPortal() {
  if (!portalToken) return;
  const tbody = document.getElementById('portal-tabela-laudos');

  try {
    const res = await fetch(`${API_BASE}/api/portal/dashboard`, {
      headers: { 'Authorization': `Bearer ${portalToken}` }
    });
    if (!res.ok) throw new Error('Erro ao carregar laudos');
    const data = await res.json();
    const laudos = data.laudos || [];

    if (tbody) {
      if (laudos.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" class="p-6 text-center text-[#86868b]">Nenhum laudo registrado no acervo ainda.</td></tr>';
      } else {
        tbody.innerHTML = laudos.map(l => `
          <tr class="hover:bg-[#fbfbfd]">
            <td class="px-5 py-3 font-bold text-[#1d1d1f]">${l.tipo_documento}</td>
            <td class="px-5 py-3 text-slate-700 truncate max-w-sm" title="${escapeHTML(l.numero_laudo)}">${escapeHTML(l.numero_laudo)}</td>
            <td class="px-4 py-3 text-[#86868b]">${formatarDataBR(l.data_emissao)}</td>
            <td class="px-4 py-3 font-bold text-slate-800">${formatarDataBR(l.data_vencimento)}</td>
            <td class="px-4 py-3 text-center">${obterBadgeStatus(l.status_alerta, l.data_vencimento)}</td>
          </tr>
        `).join('');
      }
    }
  } catch (err) {
    console.error('Erro ao carregar laudos:', err);
  }
}

// ------------------------------------------------------------------------------
// UTILITÁRIOS
// ------------------------------------------------------------------------------
function formatarDataBR(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return String(dateStr).split('T')[0];
  const dia = String(d.getUTCDate()).padStart(2, '0');
  const mes = String(d.getUTCMonth() + 1).padStart(2, '0');
  const ano = d.getUTCFullYear();
  return `${dia}/${mes}/${ano}`;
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

function obterIniciais(nome) {
  if (!nome) return 'EC';
  const partes = nome.trim().split(/\s+/);
  if (partes.length >= 2) {
    return (partes[0][0] + partes[1][0]).toUpperCase();
  }
  return nome.substring(0, 2).toUpperCase();
}

function obterBadgeStatus(status, vencimento) {
  if (!vencimento) return '<span class="text-[10px] text-[#86868b]">Pendente</span>';
  
  if (status === 'vencido') {
    return '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">Vencido</span>';
  }
  if (status === 'alerta_15d') {
    return '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">Alerta 15D</span>';
  }
  if (status === 'alerta_30d') {
    return '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">Alerta 30D</span>';
  }
  if (status === 'alerta_60d') {
    return '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-[#0071e3] border border-blue-200">Alerta 60D</span>';
  }
  return '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">Vigente</span>';
}

// ------------------------------------------------------------------------------
// GESTÃO DINÂMICA DE TEMA WHITE LABEL NO PORTAL
// ------------------------------------------------------------------------------
function aplicarWhiteLabelPortal(wl) {
  if (!wl || !wl.ativo) {
    removerWhiteLabelPortal();
    return;
  }

  const corPrimaria = wl.cor_primaria || '#0071e3';

  // 1. Injeta ou atualiza o CSS dinâmico
  let styleEl = document.getElementById('portal-dynamic-whitelabel-css');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'portal-dynamic-whitelabel-css';
    document.head.appendChild(styleEl);
  }

  styleEl.innerHTML = `
    :root {
      --wl-primary: ${corPrimaria};
    }
    .bg-\\[\\#0071e3\\] { background-color: ${corPrimaria} !important; }
    .hover\\:bg-\\[\\#0077ed\\]:hover { filter: brightness(1.1); }
    .text-\\[\\#0071e3\\] { color: ${corPrimaria} !important; }
    .border-\\[\\#0071e3\\] { border-color: ${corPrimaria} !important; }
    .focus\\:border-\\[\\#0071e3\\]:focus { border-color: ${corPrimaria} !important; }
    .focus\\:ring-\\[\\#0071e3\\]:focus { --tw-ring-color: ${corPrimaria} !important; }
    .bg-blue-50 { background-color: ${corPrimaria}15 !important; }
    .border-blue-200\\/60 { border-color: ${corPrimaria}30 !important; }
  `;

  // 2. Logo customizado
  const containerLogo = document.getElementById('nav-empresa-iniciais')?.parentElement;
  if (containerLogo) {
    if (wl.logo_url) {
      containerLogo.innerHTML = `<img id="portal-custom-logo-img" src="${escapeHTML(wl.logo_url)}" alt="Logo" class="w-full h-full object-contain p-1 rounded-xl" onerror="this.parentElement.innerHTML='<span id=\\'nav-empresa-iniciais\\'>${obterIniciais(wl.nome_marca || 'EC')}</span>'">`;
      containerLogo.classList.remove('bg-blue-50');
      containerLogo.classList.add('bg-white');
    }
  }

  // 3. Título e Nome da Marca
  if (wl.nome_marca) {
    const elNome = document.getElementById('nav-empresa-nome');
    if (elNome) elNome.textContent = wl.nome_marca;
    document.title = `${wl.nome_marca} — Portal RH`;
  }

  // 4. Banner de Boas-Vindas no Dashboard
  const elMsg = wl.mensagem_portal;
  const dashboardSec = document.getElementById('portal-dashboard-section');
  if (dashboardSec && elMsg) {
    let banner = document.getElementById('portal-whitelabel-welcome-banner');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'portal-whitelabel-welcome-banner';
      banner.className = 'p-4 rounded-2xl bg-white border border-[#e5e5ea] shadow-2xs flex items-center gap-3 text-xs text-[#1d1d1f] mb-4';
      dashboardSec.insertBefore(banner, dashboardSec.firstChild);
    }
    banner.innerHTML = `
      <div class="w-8 h-8 rounded-xl flex items-center justify-center shrink-0" style="background-color: ${corPrimaria}15; color: ${corPrimaria}">
        <i data-feather="bell" class="w-4 h-4"></i>
      </div>
      <div class="flex-1">
        <div class="font-bold text-[11px] uppercase tracking-wider" style="color: ${corPrimaria}">Comunicado do RH</div>
        <p class="text-xs text-slate-700 mt-0.5">${escapeHTML(elMsg)}</p>
      </div>
    `;
    if (window.feather) feather.replace();
  }
}

function removerWhiteLabelPortal() {
  const styleEl = document.getElementById('portal-dynamic-whitelabel-css');
  if (styleEl) styleEl.remove();
  const banner = document.getElementById('portal-whitelabel-welcome-banner');
  if (banner) banner.remove();
}
