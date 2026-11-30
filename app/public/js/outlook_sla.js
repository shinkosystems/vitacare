// ==============================================================================
// [VTC-OUTLOOK-01] CONECTOR IMAP/SMTP, VÍNCULO DE USUÁRIOS & MONITOR DE SLAs
// ==============================================================================
(function () {
  let _caixasCache = [];
  let _operadoresCache = [];
  let _caixaModalAtual = null;

  function apiBase() {
    return window.location.pathname.startsWith('/vitacare') ? '/vitacare/api' : '/api';
  }
  function token() {
    return localStorage.getItem('vitacare_token') || '';
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }
  async function api(path, opts = {}) {
    const headers = Object.assign({ 'Authorization': 'Bearer ' + token() }, opts.headers || {});
    if (opts.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    const r = await fetch(apiBase() + path, Object.assign({}, opts, { headers }));
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || data.message || ('Erro HTTP ' + r.status));
    return data;
  }

  window.carregarMonitorOutlook = async function () {
    try {
      const [cfgRes, dashRes] = await Promise.all([
        api('/outlook/config'),
        api('/outlook/dashboard')
      ]);
      _caixasCache = cfgRes.caixas || [];
      _operadoresCache = cfgRes.operadores_disponiveis || [];
      renderConfig(cfgRes.config, _caixasCache);
      renderCaixas(_caixasCache);
      renderDashboard(dashRes);
    } catch (err) {
      const el = document.getElementById('outlook-eventos-lista');
      if (el) el.innerHTML = `<div class="p-6 text-center text-xs text-red-600">${esc(err.message)}</div>`;
    }
  };

  function renderConfig(cfg, caixas) {
    if (!cfg) return;
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v != null ? v : ''; };
    set('out-imap-host', cfg.imap_host || 'imap.email.com.br');
    set('out-imap-port', cfg.imap_port || 993);
    set('out-smtp-host', cfg.smtp_host || 'smtps.email.com.br');
    set('out-smtp-port', cfg.smtp_port || 465);
    set('out-horario-ini', cfg.horario_inicio || '08:00');
    set('out-horario-fim', cfg.horario_fim || '18:00');
    set('out-wpp-alerta', cfg.whatsapp_alerta || '');
    const chkAtivo = document.getElementById('out-ativo');
    if (chkAtivo) chkAtivo.checked = Boolean(cfg.ativo);

    const comSenha = (caixas || []).filter(c => c.has_password).length;
    const total = (caixas || []).length;

    const badge = document.getElementById('out-status-badge');
    if (badge) {
      if (cfg.ultimo_teste_ok === true && cfg.ativo && comSenha > 0) {
        badge.className = 'text-[11px] font-semibold px-3 py-1 rounded-full bg-blue-50 text-[#0071e3] border border-blue-200';
        badge.textContent = `IMAP/SMTP Conectado (${comSenha}/${total} caixas)`;
      } else if (comSenha > 0) {
        badge.className = 'text-[11px] font-semibold px-3 py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200';
        badge.textContent = cfg.ativo ? `${comSenha}/${total} caixas prontas (Testar)` : `Configurado (${comSenha}/${total} · Monitor Pausado)`;
      } else {
        badge.className = 'text-[11px] font-semibold px-3 py-1 rounded-full bg-slate-100 text-[#6e6e73] border border-[#e5e5ea]';
        badge.textContent = 'Aguardando senhas IMAP nas caixas';
      }
    }

    const msgEl = document.getElementById('out-ultimo-teste-msg');
    if (msgEl) {
      msgEl.textContent = cfg.ultimo_teste_msg
        ? `${cfg.ultimo_teste_ok ? '✓' : '⚠️'} ${cfg.ultimo_teste_msg}`
        : 'Servidor padrão configurado (imap.email.com.br:993 SSL · smtps.email.com.br:465 SSL). Cadastre as senhas nas caixas e clique em Testar Conexão.';
    }
  }

  function renderCaixas(caixas) {
    const el = document.getElementById('outlook-caixas-lista');
    if (!el) return;
    if (!caixas.length) {
      el.innerHTML = '<div class="text-xs text-[#86868b] py-4 text-center">Nenhuma caixa postal cadastrada ainda.</div>';
      return;
    }

    el.innerHTML = caixas.map(c => {
      const ops = Array.isArray(c.operadores) ? c.operadores : [];
      const opsBadges = ops.length
        ? ops.map(o => `
            <span class="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full ${o.papel === 'titular' ? 'bg-blue-50 text-[#0071e3] border border-blue-200' : 'bg-white text-[#1d1d1f] border border-[#d2d2d7]'}">
              ${o.papel === 'titular' ? '★ ' : ''}${esc(o.nome)}
            </span>
          `).join('')
        : '<span class="text-[10px] text-amber-700 bg-amber-50 border border-amber-200/80 px-2 py-0.5 rounded-full font-medium">Sem usuário associado</span>';

      const statusPill = c.has_password
        ? (c.ultimo_status_ok === true
            ? '<span class="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-[#0071e3] border border-blue-200">IMAP/SMTP OK</span>'
            : (c.ultimo_status_ok === false
                ? `<span title="${esc(c.ultimo_erro || '')}" class="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200">Erro Conexão</span>`
                : '<span class="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">Senha Salva</span>'))
        : '<span class="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-[#6e6e73] border border-[#d2d2d7]">Senha Pendente</span>';

      return `
        <div class="p-3 rounded-xl bg-[#f5f5f7] border border-[#e5e5ea] space-y-2">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="text-xs font-bold text-[#1d1d1f] truncate">${esc(c.email)}</span>
                ${statusPill}
              </div>
              <div class="text-[11px] text-[#6e6e73] mt-0.5">
                ${esc(c.nome_exibicao || '')} · Setor: <b>${esc(c.setor)}</b> · SLA: <b>${c.sla_minutos} min úteis</b>
              </div>
              ${c.ultimo_erro ? `<div class="text-[10px] text-red-600 mt-0.5 truncate" title="${esc(c.ultimo_erro)}">⚠️ ${esc(c.ultimo_erro)}</div>` : ''}
            </div>
            <div class="flex flex-wrap items-center gap-1.5 shrink-0">
              <button type="button" onclick="abrirModalAssociarOperadores('${c.id}')" class="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-white text-[#0071e3] hover:bg-blue-50 border border-blue-200 transition">Usuários (${ops.length})</button>
              <button type="button" onclick="abrirModalSenhaCaixa('${c.id}')" class="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-white text-[#1d1d1f] hover:bg-slate-100 border border-[#d2d2d7] transition">Senha</button>
              <button type="button" onclick="testarCaixaUnica('${c.id}')" class="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-white text-[#1d1d1f] hover:border-[#0071e3] border border-[#d2d2d7] transition">Testar</button>
              <button type="button" onclick="removerCaixaOutlook('${c.id}')" class="text-[11px] font-semibold px-2 py-1 rounded-lg text-red-600 hover:bg-red-50 border border-red-200/80 transition">Remover</button>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#e5e5ea]/80">
            <span class="text-[10px] font-semibold text-[#86868b] uppercase tracking-wider mr-1">Equipe:</span>
            ${opsBadges}
          </div>
        </div>
      `;
    }).join('');
  }

  function renderDashboard(dash) {
    const k = dash.kpis || {};
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('kpi-out-total', k.total_eventos || 0);
    set('kpi-out-estourados', k.estourados || 0);
    set('kpi-out-aguardando', k.aguardando || 0);
    set('kpi-out-taxa', k.taxa_cumprimento_pct != null ? (k.taxa_cumprimento_pct + '%') : '—');

    const evEl = document.getElementById('outlook-eventos-lista');
    if (!evEl) return;
    const evs = dash.eventos || [];
    if (!evs.length) {
      evEl.innerHTML = `
        <div class="py-10 text-center">
          <div class="text-sm font-bold text-[#1d1d1f]">Nenhum e-mail auditado ainda</div>
          <p class="text-xs text-[#86868b] mt-1 max-w-md mx-auto">
            ${dash.configurado
              ? 'Clique em "Executar Varredura Agora" ou aguarde o ciclo automático de 15 min.'
              : 'Cadastre a senha IMAP em pelo menos uma caixa postal acima e clique em "Testar Conexão IMAP/SMTP".'}
          </p>
        </div>`;
      return;
    }

    const stMap = {
      estourado: { label: 'SLA Estourado', cls: 'bg-red-50 text-red-700 border-red-200' },
      aguardando: { label: 'Aguardando Resposta', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
      respondido_no_prazo: { label: 'No Prazo ✓', cls: 'bg-blue-50 text-[#0071e3] border-blue-200' },
      respondido_com_atraso: { label: 'Respondido c/ Atraso', cls: 'bg-orange-50 text-orange-700 border-orange-200' }
    };

    evEl.innerHTML = evs.map(e => {
      const st = stMap[e.status_sla] || stMap.aguardando;
      const dt = new Date(e.recebido_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      return `
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl border border-[#e5e5ea] bg-[#fbfbfd]">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-xs font-bold text-[#1d1d1f] truncate">${esc(e.assunto)}</span>
              <span class="text-[10px] font-semibold px-2 py-0.5 rounded-full border ${st.cls}">${st.label}</span>
              ${e.alerta_waha_enviado_em ? '<span class="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-[#0a192f]">Alertado WAHA</span>' : ''}
            </div>
            <div class="text-[11px] text-[#6e6e73] mt-0.5">
              <b>De:</b> ${esc(e.remetente_nome || e.remetente_email)} · <b>Caixa:</b> ${esc(e.caixa_email)} (${esc(e.caixa_setor)}) · <b>Recebido:</b> ${dt}
              ${e.responsaveis_nomes ? ` · <b>Resp.:</b> ${esc(e.responsaveis_nomes)}` : ''}
            </div>
          </div>
          <div class="text-xs font-bold text-[#0a192f] shrink-0">
            ${e.tempo_resposta_minutos != null ? e.tempo_resposta_minutos + ' min úteis' : '-'}
            <span class="text-[10px] font-normal text-[#86868b]">/ ${e.sla_minutos_alvo} min</span>
          </div>
        </div>`;
    }).join('');
  }

  window.salvarConfigOutlook = async function (ev) {
    if (ev) ev.preventDefault();
    try {
      await api('/outlook/config', {
        method: 'PUT',
        body: JSON.stringify({
          modo_conexao: 'imap',
          imap_host: document.getElementById('out-imap-host')?.value || 'imap.email.com.br',
          imap_port: Number(document.getElementById('out-imap-port')?.value || 993),
          imap_tls: true,
          smtp_host: document.getElementById('out-smtp-host')?.value || 'smtps.email.com.br',
          smtp_port: Number(document.getElementById('out-smtp-port')?.value || 465),
          smtp_secure: Number(document.getElementById('out-smtp-port')?.value || 465) === 465,
          horario_inicio: document.getElementById('out-horario-ini')?.value || '08:00',
          horario_fim: document.getElementById('out-horario-fim')?.value || '18:00',
          whatsapp_alerta: document.getElementById('out-wpp-alerta')?.value.trim() || '',
          ativo: Boolean(document.getElementById('out-ativo')?.checked)
        })
      });
      await carregarMonitorOutlook();
      alert('Configuração IMAP/SMTP salva com sucesso!');
    } catch (err) {
      alert('Erro ao salvar: ' + err.message);
    }
  };

  window.testarConexaoOutlook = async function () {
    const msgEl = document.getElementById('out-ultimo-teste-msg');
    if (msgEl) msgEl.textContent = 'Testando autenticação IMAP (993/SSL) + SMTP (465/SSL) em todas as caixas configuradas...';
    try {
      const res = await api('/outlook/testar-conexao', { method: 'POST' });
      await carregarMonitorOutlook();
      alert(res.message || 'Conexões validadas!');
    } catch (err) {
      await carregarMonitorOutlook();
      alert(err.message);
    }
  };

  window.testarCaixaUnica = async function (caixaId) {
    try {
      const res = await api(`/outlook/caixas/${encodeURIComponent(caixaId)}/testar`, { method: 'POST' });
      await carregarMonitorOutlook();
      alert(res.message || 'Caixa validada com sucesso!');
    } catch (err) {
      await carregarMonitorOutlook();
      alert(err.message);
    }
  };

  window.executarVarreduraOutlookAgora = async function () {
    try {
      const res = await api('/outlook/executar-varredura', { method: 'POST' });
      await carregarMonitorOutlook();
      if (!res.executada) {
        alert(res.motivo || 'Varredura não executada.');
      } else {
        const errosTxt = (res.erros && res.erros.length) ? `\nFalhas: ${res.erros.map(e => e.email).join(', ')}` : '';
        alert(`Varredura concluída: ${res.caixas_processadas}/${res.total_caixas} caixa(s), ${res.eventos_atualizados} thread(s) auditada(s), ${res.alertas_enviados} alerta(s) WAHA.${errosTxt}`);
      }
    } catch (err) {
      alert('Erro na varredura: ' + err.message);
    }
  };

  window.adicionarCaixaOutlook = async function (ev) {
    if (ev) ev.preventDefault();
    try {
      await api('/outlook/caixas', {
        method: 'POST',
        body: JSON.stringify({
          email: document.getElementById('out-caixa-email')?.value || '',
          nome_exibicao: document.getElementById('out-caixa-nome')?.value || '',
          setor: document.getElementById('out-caixa-setor')?.value || 'comercial',
          sla_minutos: Number(document.getElementById('out-caixa-sla')?.value || 120),
          imap_password: document.getElementById('out-caixa-senha')?.value || ''
        })
      });
      ['out-caixa-email', 'out-caixa-nome', 'out-caixa-senha'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
      });
      await carregarMonitorOutlook();
    } catch (err) {
      alert(err.message);
    }
  };

  window.removerCaixaOutlook = async function (id) {
    if (!confirm('Remover esta caixa postal do monitoramento e do Webmail?')) return;
    try {
      await api(`/outlook/caixas/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await carregarMonitorOutlook();
    } catch (err) {
      alert(err.message);
    }
  };

  // Modal: Associar Operadores à Caixa (N:N com Titular + Co-responsáveis)
  window.abrirModalAssociarOperadores = function (caixaId) {
    const caixa = _caixasCache.find(c => c.id === caixaId);
    if (!caixa) return;
    _caixaModalAtual = caixa;

    const modal = document.getElementById('modal-associar-operadores-caixa');
    const titulo = document.getElementById('assoc-caixa-titulo');
    const lista = document.getElementById('assoc-operadores-lista');
    if (!modal || !lista) return;

    if (titulo) titulo.textContent = `${caixa.email} (${caixa.nome_exibicao || caixa.setor})`;

    const mapaAtual = new Map((caixa.operadores || []).map(o => [o.id, o.papel]));
    lista.innerHTML = _operadoresCache.map(op => {
      const checked = mapaAtual.has(op.id);
      const papel = mapaAtual.get(op.id) || 'co_responsavel';
      return `
        <div class="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-[#e5e5ea] bg-[#fbfbfd]">
          <label class="flex items-center gap-2.5 min-w-0 cursor-pointer flex-1">
            <input type="checkbox" class="assoc-op-check rounded border-[#d2d2d7] text-[#0071e3]" value="${op.id}" ${checked ? 'checked' : ''} onchange="togglePapelOperadorAssoc('${op.id}', this.checked)">
            <div class="min-w-0">
              <div class="text-xs font-bold text-[#1d1d1f] truncate">${esc(op.nome)}</div>
              <div class="text-[10px] text-[#6e6e73] truncate">${esc(op.email)} · ${esc(op.setor_padrao)} (${esc(op.role)})</div>
            </div>
          </label>
          <select id="assoc-papel-${op.id}" class="text-[11px] px-2 py-1 rounded-lg border border-[#d2d2d7] bg-white text-[#1d1d1f] ${checked ? '' : 'opacity-40 pointer-events-none'}">
            <option value="titular" ${papel === 'titular' ? 'selected' : ''}>★ Titular</option>
            <option value="co_responsavel" ${papel !== 'titular' ? 'selected' : ''}>Co-responsável</option>
          </select>
        </div>
      `;
    }).join('');

    modal.classList.remove('hidden');
  };

  window.togglePapelOperadorAssoc = function (opId, checked) {
    const sel = document.getElementById('assoc-papel-' + opId);
    if (!sel) return;
    if (checked) {
      sel.classList.remove('opacity-40', 'pointer-events-none');
    } else {
      sel.classList.add('opacity-40', 'pointer-events-none');
    }
  };

  window.fecharModalAssociarOperadores = function () {
    const modal = document.getElementById('modal-associar-operadores-caixa');
    if (modal) modal.classList.add('hidden');
    _caixaModalAtual = null;
  };

  window.salvarAssociacaoOperadoresCaixa = async function () {
    if (!_caixaModalAtual) return;
    const checks = Array.from(document.querySelectorAll('.assoc-op-check:checked'));
    const operadores = checks.map(chk => ({
      operador_id: chk.value,
      papel: document.getElementById('assoc-papel-' + chk.value)?.value || 'co_responsavel'
    }));

    try {
      await api(`/outlook/caixas/${encodeURIComponent(_caixaModalAtual.id)}/operadores`, {
        method: 'PUT',
        body: JSON.stringify({ operadores })
      });
      fecharModalAssociarOperadores();
      await carregarMonitorOutlook();
    } catch (err) {
      alert('Erro ao salvar associação: ' + err.message);
    }
  };

  // Modal: Atualizar Senha IMAP da Caixa (AES-256)
  window.abrirModalSenhaCaixa = function (caixaId) {
    const caixa = _caixasCache.find(c => c.id === caixaId);
    if (!caixa) return;
    _caixaModalAtual = caixa;
    const modal = document.getElementById('modal-senha-caixa-imap');
    const lbl = document.getElementById('senha-caixa-email-lbl');
    const inp = document.getElementById('senha-caixa-imap-input');
    if (lbl) lbl.textContent = caixa.email;
    if (inp) inp.value = '';
    if (modal) modal.classList.remove('hidden');
  };

  window.fecharModalSenhaCaixa = function () {
    const modal = document.getElementById('modal-senha-caixa-imap');
    if (modal) modal.classList.add('hidden');
    _caixaModalAtual = null;
  };

  window.salvarSenhaCaixaImap = async function (ev) {
    if (ev) ev.preventDefault();
    if (!_caixaModalAtual) return;
    const senha = document.getElementById('senha-caixa-imap-input')?.value || '';
    if (!senha.trim()) return alert('Informe a senha IMAP da caixa.');
    try {
      await api(`/outlook/caixas/${encodeURIComponent(_caixaModalAtual.id)}`, {
        method: 'PUT',
        body: JSON.stringify({ imap_password: senha.trim() })
      });
      fecharModalSenhaCaixa();
      await carregarMonitorOutlook();
      alert('Senha salva criptografada (AES-256)! Você já pode clicar em Testar.');
    } catch (err) {
      alert('Erro ao salvar senha: ' + err.message);
    }
  };
})();
