// ==============================================================================
// [VTC-SAV-01] MÓDULO DE INSPEÇÕES DE CAMPO SST (PGR/LTCAT + AEP) — VITACARE
// ==============================================================================
(function () {
  let inspecoesCache = [];
  let empresasInspecaoCache = [];
  let inspecaoLinkAtivaId = null;

  function getApiBase() {
    return window.location.pathname.startsWith('/vitacare') ? '/vitacare/api' : '/api';
  }
  function getToken() {
    return localStorage.getItem('vitacare_token') || '';
  }
  function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }
  function fmtDateBR(d) {
    if (!d) return '-';
    const s = String(d).slice(0, 10);
    const p = s.split('-');
    return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : s;
  }

  async function apiFetch(path, opts = {}) {
    const headers = Object.assign({ 'Authorization': 'Bearer ' + getToken() }, opts.headers || {});
    if (opts.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    const r = await fetch(getApiBase() + path, Object.assign({}, opts, { headers }));
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || ('Erro HTTP ' + r.status));
    return data;
  }

  window.carregarInspecoesCampo = async function () {
    const listaEl = document.getElementById('inspecoes-lista');
    if (!listaEl) return;
    const q = (document.getElementById('inspecoes-busca')?.value || '').trim();
    const status = document.getElementById('inspecoes-filtro-status')?.value || 'todos';
    const qs = new URLSearchParams();
    if (q) qs.set('q', q);
    if (status && status !== 'todos') qs.set('status', status);

    try {
      const data = await apiFetch('/inspecoes' + (qs.toString() ? '?' + qs.toString() : ''));
      inspecoesCache = data.inspecoes || [];
      atualizarKpisInspecoes(inspecoesCache);
      renderizarListaInspecoes(inspecoesCache);
    } catch (err) {
      listaEl.innerHTML = `<div class="p-8 text-center text-xs text-red-600 bg-white rounded-2xl border border-red-200">${escHtml(err.message)}</div>`;
    }
  };

  function atualizarKpisInspecoes(rows) {
    const total = rows.length;
    const andamento = rows.filter(r => r.status === 'em_andamento').length;
    const concluidas = rows.filter(r => r.status === 'concluida' || r.status === 'enviada_kanban').length;
    const pendencias = rows.reduce((acc, r) => acc + (Number(r.total_pendencias) || 0), 0);
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('kpi-insp-total', total);
    set('kpi-insp-andamento', andamento);
    set('kpi-insp-concluidas', concluidas);
    set('kpi-insp-pendencias', pendencias);
  }

  function renderizarListaInspecoes(rows) {
    const listaEl = document.getElementById('inspecoes-lista');
    if (!listaEl) return;
    if (!rows.length) {
      listaEl.innerHTML = `
        <div class="bg-white rounded-2xl border border-[#e5e5ea] p-10 text-center">
          <div class="w-12 h-12 rounded-2xl bg-blue-50 text-[#0071e3] flex items-center justify-center mx-auto mb-3">
            <i data-feather="clipboard" class="w-6 h-6"></i>
          </div>
          <h3 class="text-sm font-bold text-[#1d1d1f]">Nenhuma inspeção de campo registrada</h3>
          <p class="text-xs text-[#86868b] mt-1 max-w-md mx-auto">Inicie uma vistoria PGR/LTCAT + AEP vinculada a qualquer empresa do catálogo VitaCare ou gere um link temporário para um perito externo.</p>
          <button onclick="abrirModalNovaInspecao()" class="mt-4 px-4 py-2 rounded-xl bg-[#0071e3] hover:bg-[#0077ed] text-white text-xs font-semibold shadow-xs transition-all">
            + Nova Inspeção de Campo
          </button>
        </div>`;
      if (window.feather) feather.replace();
      return;
    }

    const statusMeta = {
      em_andamento: { label: 'Em andamento', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
      concluida: { label: 'Concluída', cls: 'bg-blue-50 text-[#0071e3] border-blue-200' },
      enviada_kanban: { label: 'No Kanban ✓', cls: 'bg-slate-100 text-[#0a192f] border-slate-300' }
    };

    listaEl.innerHTML = rows.map(r => {
      const st = statusMeta[r.status] || statusMeta.em_andamento;
      const linkAtivo = r.acesso_token && r.acesso_expira_em && new Date(r.acesso_expira_em) > new Date();
      const pend = Number(r.total_pendencias) || 0;
      const baseApp = window.location.pathname.startsWith('/vitacare') ? '/vitacare' : '';
      return `
        <div class="bg-white rounded-2xl border border-[#e5e5ea] p-4 shadow-2xs hover:border-[#0071e3]/40 transition-all flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div class="min-w-0 space-y-1.5">
            <div class="flex flex-wrap items-center gap-2">
              <h3 class="text-sm font-bold text-[#1d1d1f] truncate">${escHtml(r.empresa_nome)}</h3>
              <span class="text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${st.cls}">${st.label}</span>
              ${linkAtivo ? '<span class="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-cyan-50 text-cyan-700 border border-cyan-200">Link Perito Ativo</span>' : ''}
              ${pend > 0 ? `<span class="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 border border-orange-200">${pend} pendência(s) RE</span>` : ''}
            </div>
            <div class="text-xs text-[#6e6e73] flex flex-wrap items-center gap-x-4 gap-y-1">
              <span><b>CNPJ:</b> ${escHtml(r.cnpj || 'Não informado')}</span>
              <span><b>Visita:</b> ${fmtDateBR(r.data_visita)}</span>
              <span><b>Responsável:</b> ${escHtml(r.responsavel_inspecao || r.criado_por_nome || '-')}</span>
            </div>
            <div class="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-[#6e6e73]">
              <span class="px-2 py-0.5 rounded-lg bg-[#f5f5f7] font-medium">${Number(r.total_ghes) || 0} GHEs</span>
              <span class="px-2 py-0.5 rounded-lg bg-[#f5f5f7] font-medium">${Number(r.total_riscos) || 0} Riscos</span>
              <span class="px-2 py-0.5 rounded-lg bg-[#f5f5f7] font-medium">${Number(r.total_postos_aep) || 0} Postos AEP</span>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2 shrink-0">
            <a href="${baseApp}/inspecao?id=${encodeURIComponent(r.id)}" target="_blank"
              class="px-3.5 py-2 rounded-xl bg-[#0071e3] hover:bg-[#0077ed] text-white text-xs font-semibold transition-all flex items-center gap-1.5">
              <i data-feather="external-link" class="w-3.5 h-3.5"></i>
              <span>Abrir Checklist</span>
            </a>
            <button onclick="abrirModalLinkPerito('${r.id}')"
              class="px-3 py-2 rounded-xl bg-[#f5f5f7] hover:bg-[#e5e5ea] text-[#1d1d1f] text-xs font-semibold transition-all flex items-center gap-1.5">
              <i data-feather="link-2" class="w-3.5 h-3.5 text-[#0071e3]"></i>
              <span>Link Perito</span>
            </button>
            <button onclick="enviarInspecaoKanban('${r.id}')"
              class="px-3 py-2 rounded-xl border border-[#e5e5ea] hover:border-[#0071e3] text-[#1d1d1f] text-xs font-semibold transition-all flex items-center gap-1.5 ${r.kanban_demanda_id ? 'opacity-60' : ''}">
              <i data-feather="trello" class="w-3.5 h-3.5 text-[#0a192f]"></i>
              <span>${r.kanban_demanda_id ? 'No Kanban ✓' : 'Enviar Kanban'}</span>
            </button>
            <button onclick="excluirInspecaoCampo('${r.id}', '${escHtml(r.empresa_nome).replace(/'/g, '')}')"
              class="p-2 rounded-xl text-[#86868b] hover:text-red-600 hover:bg-red-50 transition-all" title="Excluir inspeção">
              <i data-feather="trash-2" class="w-3.5 h-3.5"></i>
            </button>
          </div>
        </div>`;
    }).join('');
    if (window.feather) feather.replace();
  }

  window.abrirModalNovaInspecao = async function () {
    const modal = document.getElementById('modal-nova-inspecao');
    if (!modal) return;
    modal.classList.remove('hidden');

    const dataInput = document.getElementById('insp-nova-data');
    if (dataInput && !dataInput.value) dataInput.value = new Date().toISOString().slice(0, 10);
    const respInput = document.getElementById('insp-nova-resp');
    if (respInput && !respInput.value && window.usuario && window.usuario.nome) {
      respInput.value = window.usuario.nome;
    }

    const countEl = document.getElementById('insp-nova-empresa-count');
    const buscaEl = document.getElementById('insp-nova-empresa-busca');
    const hiddenEl = document.getElementById('insp-nova-empresa-select');
    const limparBtn = document.getElementById('insp-nova-empresa-limpar');
    if (hiddenEl) hiddenEl.value = '';
    if (buscaEl) buscaEl.value = '';
    if (limparBtn) limparBtn.classList.add('hidden');
    fecharDropdownEmpresasInspecao();

    if (!empresasInspecaoCache.length) {
      try {
        const res = await apiFetch('/empresas?limite=1000');
        empresasInspecaoCache = res.empresas || res || [];
      } catch (e) {
        empresasInspecaoCache = [];
      }
    }
    if (countEl) {
      countEl.textContent = empresasInspecaoCache.length
        ? `${empresasInspecaoCache.length} cadastradas`
        : 'preencha manualmente abaixo';
    }
    renderizarDropdownEmpresasInspecao('');
  };

  function renderizarDropdownEmpresasInspecao(termo) {
    const dd = document.getElementById('insp-nova-empresa-dropdown');
    if (!dd) return;
    const q = (termo || '').toLowerCase().trim();
    const qDigits = q.replace(/\D/g, '');

    const lista = empresasInspecaoCache.filter(e => {
      if (!q) return true;
      const nome = (e.nome_fantasia || '').toLowerCase();
      const razao = (e.razao_social || '').toLowerCase();
      const cnpj = (e.cnpj || '').toLowerCase();
      const cnpjDigits = cnpj.replace(/\D/g, '');
      return nome.includes(q) || razao.includes(q) || cnpj.includes(q) || (qDigits && cnpjDigits.includes(qDigits));
    });

    if (!lista.length) {
      dd.innerHTML = '<div class="px-3.5 py-3 text-xs text-[#86868b] text-center">Nenhuma empresa encontrada. Você pode preencher os dados avulsos abaixo.</div>';
      return;
    }

    dd.innerHTML = lista.map(e => {
      const display = e.nome_fantasia || e.razao_social;
      const sub = e.nome_fantasia && e.razao_social && e.nome_fantasia !== e.razao_social
        ? `${escHtml(e.razao_social)} • ${escHtml(e.cnpj || 's/ CNPJ')}`
        : `${escHtml(e.cnpj || 's/ CNPJ')}`;
      return `
        <button type="button" onmousedown="event.preventDefault(); aoSelecionarEmpresaInspecao('${e.id}')"
          class="w-full text-left px-3.5 py-2 hover:bg-blue-50/70 transition flex flex-col">
          <span class="text-xs font-semibold text-[#1d1d1f] truncate">${escHtml(display)}</span>
          <span class="text-[10px] text-[#86868b] font-mono truncate">${sub}</span>
        </button>
      `;
    }).join('');
  }

  window.abrirDropdownEmpresasInspecao = function () {
    const dd = document.getElementById('insp-nova-empresa-dropdown');
    const buscaEl = document.getElementById('insp-nova-empresa-busca');
    if (!dd) return;
    renderizarDropdownEmpresasInspecao(buscaEl ? buscaEl.value : '');
    dd.classList.remove('hidden');
  };

  function fecharDropdownEmpresasInspecao() {
    const dd = document.getElementById('insp-nova-empresa-dropdown');
    if (dd) dd.classList.add('hidden');
  }

  window.filtrarEmpresasInspecao = function () {
    const buscaEl = document.getElementById('insp-nova-empresa-busca');
    const hiddenEl = document.getElementById('insp-nova-empresa-select');
    const limparBtn = document.getElementById('insp-nova-empresa-limpar');
    if (hiddenEl) hiddenEl.value = '';
    if (limparBtn) limparBtn.classList.toggle('hidden', !(buscaEl && buscaEl.value.trim()));
    abrirDropdownEmpresasInspecao();
  };

  window.limparSelecaoEmpresaInspecao = function () {
    const buscaEl = document.getElementById('insp-nova-empresa-busca');
    const hiddenEl = document.getElementById('insp-nova-empresa-select');
    const limparBtn = document.getElementById('insp-nova-empresa-limpar');
    if (hiddenEl) hiddenEl.value = '';
    if (buscaEl) { buscaEl.value = ''; buscaEl.focus(); }
    if (limparBtn) limparBtn.classList.add('hidden');
    abrirDropdownEmpresasInspecao();
  };

  document.addEventListener('click', (ev) => {
    const wrap = document.getElementById('insp-nova-empresa-wrap');
    if (wrap && !wrap.contains(ev.target)) fecharDropdownEmpresasInspecao();
  });

  window.fecharModalNovaInspecao = function () {
    fecharDropdownEmpresasInspecao();
    const modal = document.getElementById('modal-nova-inspecao');
    if (modal) modal.classList.add('hidden');
  };

  window.aoSelecionarEmpresaInspecao = function (empId) {
    const emp = empresasInspecaoCache.find(e => String(e.id) === String(empId));
    if (!emp) return;
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
    const display = emp.nome_fantasia || emp.razao_social;
    set('insp-nova-empresa-select', emp.id);
    set('insp-nova-empresa-busca', `${display} (${emp.cnpj || 's/ CNPJ'})`);
    set('insp-nova-nome', display);
    set('insp-nova-cnpj', emp.cnpj);
    set('insp-nova-acomp', emp.responsavel_rh);
    const limparBtn = document.getElementById('insp-nova-empresa-limpar');
    if (limparBtn) limparBtn.classList.remove('hidden');
    fecharDropdownEmpresasInspecao();
  };

  window.criarInspecaoCampo = async function (ev) {
    if (ev) ev.preventDefault();
    const empresa_id = document.getElementById('insp-nova-empresa-select')?.value || null;
    const empresa_nome = (document.getElementById('insp-nova-nome')?.value || '').trim();
    const cnpj = (document.getElementById('insp-nova-cnpj')?.value || '').trim();
    const unidade_endereco = (document.getElementById('insp-nova-unid')?.value || '').trim();
    const data_visita = document.getElementById('insp-nova-data')?.value || '';
    const responsavel_inspecao = (document.getElementById('insp-nova-resp')?.value || '').trim();
    const acompanhante_empresa = (document.getElementById('insp-nova-acomp')?.value || '').trim();
    const gerarLink = document.getElementById('insp-nova-gerar-link')?.checked;

    if (!empresa_id && !empresa_nome) {
      alert('Selecione uma empresa do catálogo ou informe o nome da empresa.');
      return;
    }

    try {
      const res = await apiFetch('/inspecoes', {
        method: 'POST',
        body: JSON.stringify({
          empresa_id, empresa_nome, cnpj, unidade_endereco,
          data_visita, responsavel_inspecao, acompanhante_empresa
        })
      });
      const criada = res.inspecao;
      fecharModalNovaInspecao();
      await carregarInspecoesCampo();

      if (gerarLink && criada) {
        await abrirModalLinkPerito(criada.id, true);
      } else if (criada) {
        const baseApp = window.location.pathname.startsWith('/vitacare') ? '/vitacare' : '';
        window.open(`${baseApp}/inspecao?id=${encodeURIComponent(criada.id)}`, '_blank');
      }
    } catch (err) {
      alert('Erro ao criar inspeção: ' + err.message);
    }
  };

  window.abrirModalLinkPerito = async function (id, autoGerar = false) {
    inspecaoLinkAtivaId = id;
    const insp = inspecoesCache.find(x => x.id === id);
    const modal = document.getElementById('modal-link-perito');
    if (!modal) return;
    modal.classList.remove('hidden');

    document.getElementById('link-perito-empresa').textContent = insp ? insp.empresa_nome : '';
    const urlInput = document.getElementById('link-perito-url');
    const statusEl = document.getElementById('link-perito-status');
    const btnRevogar = document.getElementById('btn-revogar-link-perito');
    const btnWpp = document.getElementById('btn-wpp-link-perito');

    const linkAtivo = insp && insp.acesso_token && insp.acesso_expira_em && new Date(insp.acesso_expira_em) > new Date();
    if (linkAtivo) {
      const fullUrl = `https://shinkosos.com.br/vitacare/inspecao/${insp.acesso_token}`;
      urlInput.value = fullUrl;
      const dt = new Date(insp.acesso_expira_em);
      statusEl.textContent = `Ativo até ${dt.toLocaleDateString('pt-BR')} às ${dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
      btnRevogar.classList.remove('hidden');
      btnWpp.href = `https://wa.me/?text=${encodeURIComponent('Olá! Segue o link temporário da VitaCare para preenchimento do Checklist SST em campo (' + (insp.empresa_nome || '') + '): ' + fullUrl)}`;
      btnWpp.classList.remove('hidden');
    } else {
      urlInput.value = '';
      statusEl.textContent = 'Nenhum link ativo no momento.';
      btnRevogar.classList.add('hidden');
      btnWpp.classList.add('hidden');
      if (autoGerar) await gerarLinkPeritoAgora();
    }
  };

  window.fecharModalLinkPerito = function () {
    const modal = document.getElementById('modal-link-perito');
    if (modal) modal.classList.add('hidden');
  };

  window.gerarLinkPeritoAgora = async function () {
    if (!inspecaoLinkAtivaId) return;
    const validade_horas = Number(document.getElementById('link-perito-validade')?.value || 72);
    const perito_nome = (document.getElementById('link-perito-nome')?.value || '').trim();
    try {
      const res = await apiFetch(`/inspecoes/${encodeURIComponent(inspecaoLinkAtivaId)}/gerar-link-perito`, {
        method: 'POST',
        body: JSON.stringify({ validade_horas, perito_nome })
      });
      await carregarInspecoesCampo();
      await abrirModalLinkPerito(inspecaoLinkAtivaId, false);
    } catch (err) {
      alert('Erro ao gerar link: ' + err.message);
    }
  };

  window.copiarLinkPerito = function () {
    const v = document.getElementById('link-perito-url')?.value;
    if (!v) return alert('Gere o link primeiro.');
    navigator.clipboard.writeText(v).then(() => alert('Link temporário copiado!')).catch(() => alert(v));
  };

  window.revogarLinkPeritoAgora = async function () {
    if (!inspecaoLinkAtivaId || !confirm('Revogar este link temporário? O perito perderá acesso imediato.')) return;
    try {
      await apiFetch(`/inspecoes/${encodeURIComponent(inspecaoLinkAtivaId)}/revogar-link-perito`, { method: 'POST' });
      await carregarInspecoesCampo();
      await abrirModalLinkPerito(inspecaoLinkAtivaId, false);
    } catch (err) {
      alert('Erro ao revogar: ' + err.message);
    }
  };

  window.enviarInspecaoKanban = async function (id) {
    try {
      const res = await apiFetch(`/inspecoes/${encodeURIComponent(id)}/enviar-kanban`, { method: 'POST' });
      await carregarInspecoesCampo();
      alert(res.already_linked ? 'Esta inspeção já está vinculada ao Kanban Técnico.' : 'Pendências enviadas com sucesso para o Kanban Técnico!');
    } catch (err) {
      alert('Erro ao enviar ao Kanban: ' + err.message);
    }
  };

  window.excluirInspecaoCampo = async function (id, nome) {
    if (!confirm(`Excluir permanentemente a inspeção "${nome}"?`)) return;
    try {
      await apiFetch(`/inspecoes/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await carregarInspecoesCampo();
    } catch (err) {
      alert('Erro ao excluir: ' + err.message);
    }
  };
})();
