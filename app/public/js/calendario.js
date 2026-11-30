/**
 * ==============================================================================
 * VITACARE — CALENDÁRIO INTEGRADO POR USUÁRIO (MATRIZ + INDIVIDUAL + SLA)
 * [VITA-DEM-06] Shinkō Systems
 * ==============================================================================
 */

(function () {
  const estadoCal = {
    mes: new Date().toISOString().slice(0, 7),
    escopo: 'matriz',
    operador_id: '',
    empresa_id: '',
    tipo: 'todos',
    sla: 'todos',
    diaSelecionado: new Date().toISOString().slice(0, 10),
    atividades: [],
    operadores: [],
    empresas: [],
    kpis: { total: 0, atrasados: 0, hoje: 0, em_dia: 0, travas: 0, concluidos: 0 },
    editandoId: null
  };

  const TIPO_STYLE = {
    reuniao:    { label: 'Reunião',          cls: 'bg-blue-50 text-blue-700 border-blue-200',       dot: 'bg-blue-500' },
    vistoria:   { label: 'Vistoria / Campo', cls: 'bg-amber-50 text-amber-800 border-amber-200',    dot: 'bg-amber-500' },
    treinamento:{ label: 'Treinamento',      cls: 'bg-purple-50 text-purple-700 border-purple-200', dot: 'bg-purple-500' },
    trava:      { label: 'Trava de Agenda',  cls: 'bg-rose-50 text-rose-700 border-rose-200',       dot: 'bg-rose-600' },
    kanban:     { label: 'Demanda Kanban',   cls: 'bg-indigo-50 text-indigo-700 border-indigo-200', dot: 'bg-indigo-500' },
    aso:        { label: 'Exame ASO',        cls: 'bg-cyan-50 text-cyan-700 border-cyan-200',       dot: 'bg-cyan-500' },
    vencimento: { label: 'Venc. PGR/PCMSO',  cls: 'bg-orange-50 text-orange-800 border-orange-200', dot: 'bg-orange-500' },
    outro:      { label: 'Atividade',        cls: 'bg-zinc-100 text-zinc-700 border-zinc-200',      dot: 'bg-zinc-500' }
  };

  const SLA_BADGE = {
    atrasado:  '<span class="px-1.5 py-0.5 rounded-md bg-rose-100 text-rose-700 text-[10px] font-bold">SLA Atrasado</span>',
    hoje:      '<span class="px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] font-bold">Vence Hoje</span>',
    em_dia:    '<span class="px-1.5 py-0.5 rounded-md bg-blue-50 text-blue-700 text-[10px] font-semibold">No Prazo</span>',
    concluido: '<span class="px-1.5 py-0.5 rounded-md bg-zinc-100 text-zinc-600 text-[10px] font-semibold">Concluído</span>'
  };

  function headersAuth() {
    const tk = localStorage.getItem('vitacare_token');
    return { 'Content-Type': 'application/json', Authorization: `Bearer ${tk}` };
  }

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatarMesTitulo(ym) {
    const [ano, mes] = ym.split('-').map(Number);
    const dt = new Date(ano, mes - 1, 1);
    const nome = dt.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    return nome.charAt(0).toUpperCase() + nome.slice(1);
  }

  async function carregarEmpresasCalendario() {
    if (estadoCal.empresas.length > 0) return;
    try {
      const resp = await fetch('/vitacare/api/empresas', { headers: headersAuth() });
      if (resp.ok) {
        const data = await resp.json();
        estadoCal.empresas = Array.isArray(data) ? data : (data.empresas || []);
      }
    } catch (_) {}
  }

  function popularSelectsCalendario() {
    const selOp = document.getElementById('cal-filtro-operador');
    const selModalOp = document.getElementById('cal-ev-operador');
    const wrapShare = document.getElementById('cal-ev-compartilhar-wrap');

    if (selOp) {
      const valAtual = selOp.value || estadoCal.operador_id;
      selOp.innerHTML = '<option value="">Todos os Profissionais</option>' +
        estadoCal.operadores.map(o => `<option value="${o.id}">${esc(o.nome)} (${esc(o.setor_padrao)})</option>`).join('');
      selOp.value = valAtual;
    }

    if (selModalOp) {
      const userAtual = JSON.parse(localStorage.getItem('vitacare_user') || 'null');
      selModalOp.innerHTML = estadoCal.operadores.map(o =>
        `<option value="${o.id}" ${userAtual && userAtual.id === o.id ? 'selected' : ''}>${esc(o.nome)} (${esc(o.setor_padrao)})</option>`
      ).join('');
    }

    if (wrapShare) {
      wrapShare.innerHTML = estadoCal.operadores.map(o => `
        <label class="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-[#f5f5f7] hover:bg-[#ebebed] cursor-pointer text-xs text-[#1d1d1f]">
          <input type="checkbox" name="cal-share-op" value="${o.id}" class="rounded border-[#d2d2d7] text-[#0071e3] focus:ring-[#0071e3]">
          <span class="truncate">${esc(o.nome)}</span>
        </label>
      `).join('');
    }

    const selEmp = document.getElementById('cal-filtro-empresa');
    const selModalEmp = document.getElementById('cal-ev-empresa');
    const empOpts = '<option value="">Todas as Empresas</option>' +
      estadoCal.empresas.map(e => `<option value="${e.id}">${esc(e.nome_fantasia || e.razao_social)}</option>`).join('');
    if (selEmp) {
      const v = selEmp.value || estadoCal.empresa_id;
      selEmp.innerHTML = empOpts;
      selEmp.value = v;
    }
    if (selModalEmp) {
      selModalEmp.innerHTML = '<option value="">Interno / Sem empresa vinculada</option>' +
        estadoCal.empresas.map(e => `<option value="${e.id}">${esc(e.nome_fantasia || e.razao_social)}</option>`).join('');
    }
  }

  async function carregarCalendarioIntegrado() {
    await carregarEmpresasCalendario();
    const params = new URLSearchParams({
      mes: estadoCal.mes,
      escopo: estadoCal.escopo,
      tipo: estadoCal.tipo,
      sla: estadoCal.sla
    });
    if (estadoCal.operador_id && estadoCal.escopo === 'matriz') {
      params.set('operador_id', estadoCal.operador_id);
    }
    if (estadoCal.empresa_id) {
      params.set('empresa_id', estadoCal.empresa_id);
    }

    try {
      const resp = await fetch(`/vitacare/api/calendario?${params.toString()}`, { headers: headersAuth() });
      if (!resp.ok) throw new Error('Falha ao carregar calendário');
      const data = await resp.json();
      estadoCal.atividades = data.atividades || [];
      estadoCal.operadores = data.operadores || [];
      estadoCal.kpis = data.kpis || { total: 0, atrasados: 0, hoje: 0, em_dia: 0, travas: 0, concluidos: 0 };

      popularSelectsCalendario();
      atualizarBotoesEscopo();
      renderizarKpisCalendario();
      renderizarGradeCalendario();
      renderizarPainelDia();
      if (window.feather) feather.replace();
    } catch (err) {
      console.error('[Calendário]', err);
      if (typeof showToast === 'function') showToast('Erro ao carregar calendário integrado', 'error');
    }
  }

  function atualizarBotoesEscopo() {
    const btnMeu = document.getElementById('cal-escopo-meu');
    const btnMatriz = document.getElementById('cal-escopo-matriz');
    const selOp = document.getElementById('cal-filtro-operador');
    const ativa = 'px-3.5 py-1.5 rounded-xl bg-white text-[#1d1d1f] font-semibold text-xs shadow-xs transition-all';
    const inativa = 'px-3.5 py-1.5 rounded-xl text-[#86868b] hover:text-[#1d1d1f] text-xs font-medium transition-all';
    if (btnMeu) btnMeu.className = estadoCal.escopo === 'meu' ? ativa : inativa;
    if (btnMatriz) btnMatriz.className = estadoCal.escopo === 'matriz' ? ativa : inativa;
    if (selOp) selOp.disabled = estadoCal.escopo === 'meu';
  }

  function renderizarKpisCalendario() {
    const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    setTxt('cal-mes-titulo', formatarMesTitulo(estadoCal.mes));
    setTxt('cal-kpi-total', estadoCal.kpis.total);
    setTxt('cal-kpi-atrasados', estadoCal.kpis.atrasados);
    setTxt('cal-kpi-hoje', estadoCal.kpis.hoje);
    setTxt('cal-kpi-emdia', estadoCal.kpis.em_dia);
    setTxt('cal-kpi-travas', estadoCal.kpis.travas);
  }

  function renderizarGradeCalendario() {
    const grid = document.getElementById('cal-grid-dias');
    if (!grid) return;

    const [ano, mes] = estadoCal.mes.split('-').map(Number);
    const primeiroDiaSemana = new Date(ano, mes - 1, 1).getDay();
    const totalDias = new Date(ano, mes, 0).getDate();
    const hojeIso = new Date().toISOString().slice(0, 10);

    const porDia = new Map();
    for (const a of estadoCal.atividades) {
      if (!porDia.has(a.data)) porDia.set(a.data, []);
      porDia.get(a.data).push(a);
    }

    let html = '';
    for (let i = 0; i < primeiroDiaSemana; i++) {
      html += '<div class="min-h-[96px] bg-[#fbfbfd]/60 border-b border-r border-[#e5e5ea]/70"></div>';
    }

    for (let dia = 1; dia <= totalDias; dia++) {
      const iso = `${estadoCal.mes}-${String(dia).padStart(2, '0')}`;
      const lista = porDia.get(iso) || [];
      const isHoje = iso === hojeIso;
      const isSel = iso === estadoCal.diaSelecionado;

      const pills = lista.slice(0, 3).map(a => {
        const st = TIPO_STYLE[a.tipo] || TIPO_STYLE.outro;
        const lockIco = a.trava_agenda ? '🔒 ' : '';
        const hora = a.hora_inicio ? `${a.hora_inicio} ` : '';
        return `<div class="px-1.5 py-0.5 rounded-md border text-[10px] font-medium truncate ${st.cls}" title="${esc(a.titulo)} — ${esc(a.operador_nome)}">
          ${lockIco}${esc(hora + a.titulo)}
        </div>`;
      }).join('');

      const mais = lista.length > 3
        ? `<div class="text-[10px] font-semibold text-[#86868b] pl-1">+${lista.length - 3} atividade(s)</div>`
        : '';

      html += `
        <div onclick="window.selecionarDiaCalendario('${iso}')"
          class="min-h-[96px] p-1.5 border-b border-r border-[#e5e5ea]/80 cursor-pointer transition-colors flex flex-col gap-1 ${isSel ? 'bg-blue-50/50 ring-2 ring-inset ring-[#0071e3]/40' : 'bg-white hover:bg-[#f5f5f7]/60'}">
          <div class="flex items-center justify-between">
            <span class="w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold ${isHoje ? 'bg-[#0071e3] text-white' : 'text-[#1d1d1f]'}">${dia}</span>
            ${lista.some(x => x.sla_status === 'atrasado') ? '<span class="w-2 h-2 rounded-full bg-rose-500" title="SLA Atrasado"></span>' : ''}
          </div>
          <div class="space-y-1 overflow-hidden">${pills}${mais}</div>
        </div>
      `;
    }

    grid.innerHTML = html;
  }

  function renderizarPainelDia() {
    const tituloEl = document.getElementById('cal-painel-dia-titulo');
    const listaEl = document.getElementById('cal-painel-dia-lista');
    if (!listaEl) return;

    const filtradas = estadoCal.diaSelecionado
      ? estadoCal.atividades.filter(a => a.data === estadoCal.diaSelecionado)
      : estadoCal.atividades;

    if (tituloEl) {
      if (estadoCal.diaSelecionado) {
        const [y, m, d] = estadoCal.diaSelecionado.split('-');
        tituloEl.textContent = `Atividades de ${d}/${m}/${y} (${filtradas.length})`;
      } else {
        tituloEl.textContent = `Todas do Mês (${filtradas.length})`;
      }
    }

    if (filtradas.length === 0) {
      listaEl.innerHTML = `
        <div class="text-center py-10 px-4">
          <div class="w-10 h-10 rounded-2xl bg-[#f5f5f7] text-[#86868b] mx-auto flex items-center justify-center mb-2.5">
            <i data-feather="calendar" class="w-5 h-5"></i>
          </div>
          <p class="text-xs font-semibold text-[#1d1d1f]">Nenhuma atividade neste dia</p>
          <p class="text-[11px] text-[#86868b] mt-1">Clique em "+ Novo Compromisso" para agendar ou travar a agenda.</p>
        </div>
      `;
      if (window.feather) feather.replace();
      return;
    }

    listaEl.innerHTML = filtradas.map(a => {
      const st = TIPO_STYLE[a.tipo] || TIPO_STYLE.outro;
      const slaHtml = SLA_BADGE[a.sla_status] || '';
      const horario = a.hora_inicio
        ? `${a.hora_inicio}${a.hora_fim ? ' – ' + a.hora_fim : ''}`
        : 'Dia inteiro';
      const sharedHtml = (a.compartilhado_nomes && a.compartilhado_nomes.length > 0)
        ? `<div class="text-[10px] text-[#6e6e73] mt-1 flex items-center gap-1"><i data-feather="users" class="w-3 h-3"></i> Compartilhado: ${esc(a.compartilhado_nomes.join(', '))}</div>`
        : '';
      const acoesEvento = a.origem === 'evento' ? `
        <div class="flex items-center gap-1.5 mt-2 pt-2 border-t border-[#e5e5ea]/70">
          ${a.status !== 'concluido' ? `<button onclick="window.concluirEventoCalendarioGlobal('${a.id}')" class="px-2 py-1 rounded-lg bg-[#f5f5f7] hover:bg-blue-50 hover:text-[#0071e3] text-[10px] font-semibold text-[#1d1d1f] transition">Concluir</button>` : ''}
          <button onclick="window.excluirEventoCalendarioGlobal('${a.id}')" class="px-2 py-1 rounded-lg bg-[#f5f5f7] hover:bg-rose-50 hover:text-rose-600 text-[10px] font-semibold text-[#6e6e73] transition">Excluir</button>
        </div>
      ` : '';

      return `
        <div class="p-3 rounded-2xl bg-[#fbfbfd] border border-[#e5e5ea] hover:border-[#d2d2d7] transition">
          <div class="flex items-center justify-between gap-2 mb-1">
            <span class="px-2 py-0.5 rounded-lg border text-[10px] font-semibold ${st.cls}">${a.trava_agenda ? '🔒 ' : ''}${st.label}</span>
            ${slaHtml}
          </div>
          <div class="text-xs font-bold text-[#1d1d1f] leading-snug">${esc(a.titulo)}</div>
          <div class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#6e6e73]">
            <span class="flex items-center gap-1"><i data-feather="clock" class="w-3 h-3"></i> ${esc(horario)}</span>
            <span class="flex items-center gap-1"><i data-feather="user" class="w-3 h-3"></i> ${esc(a.operador_nome)}</span>
            ${a.empresa_nome ? `<span class="flex items-center gap-1"><i data-feather="briefcase" class="w-3 h-3"></i> ${esc(a.empresa_nome)}</span>` : ''}
          </div>
          ${sharedHtml}
          ${a.observacoes ? `<p class="text-[11px] text-[#86868b] mt-1.5 line-clamp-2">${esc(a.observacoes)}</p>` : ''}
          ${acoesEvento}
        </div>
      `;
    }).join('');
    if (window.feather) feather.replace();
  }

  // Exposição global para eventos HTML
  window.carregarCalendarioIntegrado = carregarCalendarioIntegrado;

  window.trocarEscopoCalendario = function (escopo) {
    estadoCal.escopo = escopo === 'meu' ? 'meu' : 'matriz';
    carregarCalendarioIntegrado();
  };

  window.navegarMesCalendario = function (delta) {
    if (delta === 0) {
      const hoje = new Date();
      estadoCal.mes = hoje.toISOString().slice(0, 7);
      estadoCal.diaSelecionado = hoje.toISOString().slice(0, 10);
    } else {
      const [ano, mes] = estadoCal.mes.split('-').map(Number);
      const dt = new Date(ano, mes - 1 + delta, 1);
      estadoCal.mes = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      estadoCal.diaSelecionado = `${estadoCal.mes}-01`;
    }
    carregarCalendarioIntegrado();
  };

  window.aplicarFiltrosCalendario = function () {
    estadoCal.operador_id = document.getElementById('cal-filtro-operador')?.value || '';
    estadoCal.empresa_id = document.getElementById('cal-filtro-empresa')?.value || '';
    estadoCal.tipo = document.getElementById('cal-filtro-tipo')?.value || 'todos';
    estadoCal.sla = document.getElementById('cal-filtro-sla')?.value || 'todos';
    carregarCalendarioIntegrado();
  };

  window.selecionarDiaCalendario = function (iso) {
    estadoCal.diaSelecionado = (estadoCal.diaSelecionado === iso) ? '' : iso;
    renderizarGradeCalendario();
    renderizarPainelDia();
  };

  window.abrirModalCalendarioGlobal = function () {
    const modal = document.getElementById('modal-calendario-global');
    if (!modal) return;
    document.getElementById('form-calendario-global')?.reset();
    const dtInput = document.getElementById('cal-ev-data');
    if (dtInput) dtInput.value = estadoCal.diaSelecionado || new Date().toISOString().slice(0, 10);
    popularSelectsCalendario();
    modal.classList.remove('hidden');
    if (window.feather) feather.replace();
  };

  window.fecharModalCalendarioGlobal = function () {
    document.getElementById('modal-calendario-global')?.classList.add('hidden');
  };

  window.salvarEventoCalendarioGlobal = async function (ev) {
    ev.preventDefault();
    const compartilhado_com = Array.from(document.querySelectorAll('input[name="cal-share-op"]:checked'))
      .map(el => el.value);

    const payload = {
      titulo: document.getElementById('cal-ev-titulo')?.value?.trim(),
      tipo: document.getElementById('cal-ev-tipo')?.value || 'reuniao',
      data_evento: document.getElementById('cal-ev-data')?.value,
      hora_evento: document.getElementById('cal-ev-hora-ini')?.value || null,
      hora_fim: document.getElementById('cal-ev-hora-fim')?.value || null,
      operador_id: document.getElementById('cal-ev-operador')?.value || null,
      empresa_id: document.getElementById('cal-ev-empresa')?.value || null,
      sla_limite: document.getElementById('cal-ev-sla')?.value || null,
      trava_agenda: Boolean(document.getElementById('cal-ev-trava')?.checked),
      compartilhado_com,
      observacoes: document.getElementById('cal-ev-obs')?.value?.trim() || null
    };

    try {
      const resp = await fetch('/vitacare/api/calendario/eventos', {
        method: 'POST',
        headers: headersAuth(),
        body: JSON.stringify(payload)
      });
      const data = await resp.json();
      if (!resp.ok) {
        if (typeof showToast === 'function') showToast(data.error || 'Conflito ou erro ao salvar compromisso', 'error');
        else alert(data.error || 'Erro ao salvar compromisso');
        return;
      }
      window.fecharModalCalendarioGlobal();
      if (typeof showToast === 'function') showToast('Compromisso salvo no calendário!', 'success');
      carregarCalendarioIntegrado();
    } catch (err) {
      if (typeof showToast === 'function') showToast('Erro de conexão ao salvar compromisso', 'error');
    }
  };

  window.concluirEventoCalendarioGlobal = async function (id) {
    try {
      const resp = await fetch(`/vitacare/api/calendario/eventos/${id}`, {
        method: 'PUT',
        headers: headersAuth(),
        body: JSON.stringify({ status: 'concluido' })
      });
      if (resp.ok) {
        if (typeof showToast === 'function') showToast('Atividade concluída!', 'success');
        carregarCalendarioIntegrado();
      }
    } catch (_) {}
  };

  window.excluirEventoCalendarioGlobal = async function (id) {
    if (!confirm('Deseja excluir este compromisso do calendário?')) return;
    try {
      const resp = await fetch(`/vitacare/api/calendario/eventos/${id}`, {
        method: 'DELETE',
        headers: headersAuth()
      });
      if (resp.ok) {
        if (typeof showToast === 'function') showToast('Compromisso removido.', 'success');
        carregarCalendarioIntegrado();
      }
    } catch (_) {}
  };
})();
