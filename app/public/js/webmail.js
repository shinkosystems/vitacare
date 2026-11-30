// ==============================================================================
// [VTC-WEBMAIL-01] WEBMAIL CORPORATIVO INTEGRADO (IMAP + SMTP) — VITACARE
// ==============================================================================
(function () {
  let _caixas = [];
  let _caixaAtualId = null;
  let _pastaAtual = 'INBOX';
  let _mensagens = [];
  let _mensagemAberta = null;
  let _buscaTimer = null;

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

  window.carregarWebmail = async function () {
    const select = document.getElementById('webmail-caixa-select');
    const lista = document.getElementById('webmail-lista');
    if (!select || !lista) return;

    try {
      const res = await api('/webmail/caixas');
      _caixas = res.caixas || [];

      if (!_caixas.length) {
        select.innerHTML = '<option value="">Nenhuma caixa vinculada</option>';
        lista.innerHTML = `
          <div class="p-8 text-center space-y-2">
            <div class="text-xs font-bold text-[#1d1d1f]">Nenhuma caixa postal associada ao seu usuário</div>
            <p class="text-[11px] text-[#86868b]">Solicite à diretoria (Admin → Monitor Outlook) para vincular seu usuário às caixas de e-mail da VitaCare.</p>
          </div>`;
        mostrarEmptyReader();
        return;
      }

      if (!_caixaAtualId || !_caixas.some(c => c.id === _caixaAtualId)) {
        const primeiraComSenha = _caixas.find(c => c.has_password) || _caixas[0];
        _caixaAtualId = primeiraComSenha.id;
      }

      select.innerHTML = _caixas.map(c =>
        `<option value="${c.id}" ${c.id === _caixaAtualId ? 'selected' : ''}>${esc(c.email)} ${c.has_password ? '' : '(sem senha)'}</option>`
      ).join('');

      await carregarMensagensWebmail();
    } catch (err) {
      lista.innerHTML = `<div class="p-6 text-center text-xs text-red-600">${esc(err.message)}</div>`;
    }
  };

  window.selecionarCaixaWebmail = function (caixaId) {
    _caixaAtualId = caixaId;
    _mensagemAberta = null;
    mostrarEmptyReader();
    carregarMensagensWebmail();
  };

  window.trocarPastaWebmail = function (pasta) {
    _pastaAtual = pasta;
    const btnIn = document.getElementById('webmail-pasta-inbox');
    const btnSent = document.getElementById('webmail-pasta-sent');
    if (btnIn) btnIn.className = pasta === 'INBOX'
      ? 'flex-1 py-1.5 rounded-lg bg-white text-[#1d1d1f] font-semibold shadow-xs transition'
      : 'flex-1 py-1.5 rounded-lg text-[#86868b] hover:text-[#1d1d1f] transition';
    if (btnSent) btnSent.className = pasta === '__SENT__'
      ? 'flex-1 py-1.5 rounded-lg bg-white text-[#1d1d1f] font-semibold shadow-xs transition'
      : 'flex-1 py-1.5 rounded-lg text-[#86868b] hover:text-[#1d1d1f] transition';
    _mensagemAberta = null;
    mostrarEmptyReader();
    carregarMensagensWebmail();
  };

  window.debounceBuscaWebmail = function () {
    clearTimeout(_buscaTimer);
    _buscaTimer = setTimeout(() => carregarMensagensWebmail(), 400);
  };

  window.carregarMensagensWebmail = async function () {
    const lista = document.getElementById('webmail-lista');
    if (!lista || !_caixaAtualId) return;
    const cx = _caixas.find(c => c.id === _caixaAtualId);
    if (cx && !cx.has_password) {
      lista.innerHTML = `<div class="p-6 text-center text-xs text-amber-700">A caixa <b>${esc(cx.email)}</b> ainda está sem senha IMAP configurada no painel Admin.</div>`;
      return;
    }

    const q = (document.getElementById('webmail-busca')?.value || '').trim();
    lista.innerHTML = '<div class="p-8 text-center text-xs text-[#86868b]">Sincronizando e-mails via IMAP...</div>';

    try {
      const qs = new URLSearchParams({ folder: _pastaAtual, limit: '35' });
      if (q) qs.set('q', q);
      const data = await api(`/webmail/caixas/${encodeURIComponent(_caixaAtualId)}/mensagens?${qs.toString()}`);
      _mensagens = data.mensagens || [];

      if (!_mensagens.length) {
        lista.innerHTML = '<div class="p-8 text-center text-xs text-[#86868b]">Nenhuma mensagem encontrada nesta pasta.</div>';
        return;
      }

      lista.innerHTML = _mensagens.map(m => {
        const ativo = _mensagemAberta && _mensagemAberta.uid === m.uid;
        const pessoa = _pastaAtual === '__SENT__'
          ? ((m.to && m.to[0]) ? (m.to[0].name || m.to[0].address) : '(Destinatário)')
          : (m.from?.name || m.from?.address || '(Remetente)');
        const dt = m.date ? new Date(m.date).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';

        return `
          <button type="button" onclick="abrirMensagemWebmail(${m.uid})"
            class="w-full text-left p-3 rounded-xl transition-all border ${ativo ? 'bg-blue-50/90 border-blue-200 shadow-2xs' : 'bg-white/60 hover:bg-white border-transparent'}">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5 min-w-0">
                ${!m.seen ? '<span class="w-2 h-2 rounded-full bg-[#0071e3] shrink-0"></span>' : ''}
                <span class="text-xs ${!m.seen ? 'font-bold text-[#1d1d1f]' : 'font-semibold text-[#3a3a3c]'} truncate">${esc(pessoa)}</span>
              </div>
              <span class="text-[10px] text-[#86868b] shrink-0">${dt}</span>
            </div>
            <div class="text-xs ${!m.seen ? 'font-bold text-[#1d1d1f]' : 'text-[#6e6e73]'} truncate mt-0.5">${esc(m.subject)}</div>
            <div class="flex items-center gap-1.5 mt-1">
              ${m.answered ? '<span class="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-[#0071e3] font-medium">Respondido</span>' : ''}
              ${m.has_attachments ? '<span class="text-[10px] px-1.5 py-0.5 rounded bg-[#ebebed] text-[#6e6e73] font-medium">📎 Anexo</span>' : ''}
            </div>
          </button>
        `;
      }).join('');
    } catch (err) {
      lista.innerHTML = `<div class="p-6 text-center text-xs text-red-600">${esc(err.message)}</div>`;
    }
  };

  function mostrarEmptyReader() {
    const empty = document.getElementById('webmail-empty');
    const reader = document.getElementById('webmail-leitor');
    if (empty) empty.classList.remove('hidden');
    if (reader) reader.classList.add('hidden');
  }

  window.abrirMensagemWebmail = async function (uid) {
    if (!_caixaAtualId) return;
    const empty = document.getElementById('webmail-empty');
    const reader = document.getElementById('webmail-leitor');
    if (empty) empty.classList.add('hidden');
    if (reader) reader.classList.remove('hidden');

    const subjEl = document.getElementById('webmail-read-assunto');
    if (subjEl) subjEl.textContent = 'Carregando mensagem...';

    try {
      const qs = new URLSearchParams({ folder: _pastaAtual });
      const res = await api(`/webmail/caixas/${encodeURIComponent(_caixaAtualId)}/mensagens/${uid}?${qs.toString()}`);
      const m = res.mensagem;
      _mensagemAberta = m;

      // Atualiza estado visto na lista local
      const idx = _mensagens.findIndex(x => x.uid === uid);
      if (idx >= 0) _mensagens[idx].seen = true;

      if (subjEl) subjEl.textContent = m.subject || '(Sem assunto)';
      const fromEl = document.getElementById('webmail-read-de');
      if (fromEl) fromEl.textContent = m.from?.name ? `${m.from.name} <${m.from.address}>` : (m.from?.address || '—');
      const toEl = document.getElementById('webmail-read-para');
      if (toEl) toEl.textContent = (m.to || []).map(a => a.address).join(', ') || '—';
      const dtEl = document.getElementById('webmail-read-data');
      if (dtEl) dtEl.textContent = m.date ? new Date(m.date).toLocaleString('pt-BR') : '';

      // Anexos
      const attWrap = document.getElementById('webmail-read-anexos');
      if (attWrap) {
        if (m.attachments && m.attachments.length) {
          attWrap.classList.remove('hidden');
          attWrap.innerHTML = m.attachments.map(a => `
            <button type="button" onclick="baixarAnexoWebmail(${m.uid}, ${a.index}, '${esc(a.filename)}')"
              class="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-[#f5f5f7] hover:bg-blue-50 text-[#1d1d1f] hover:text-[#0071e3] border border-[#e5e5ea] transition">
              📎 ${esc(a.filename)} <span class="text-[10px] text-[#86868b]">(${Math.max(1, Math.round((a.size || 0) / 1024))} KB)</span>
            </button>
          `).join('');
        } else {
          attWrap.classList.add('hidden');
          attWrap.innerHTML = '';
        }
      }

      // Corpo (HTML seguro em iframe sandbox ou texto puro)
      const iframe = document.getElementById('webmail-read-iframe');
      const pre = document.getElementById('webmail-read-text');
      if (m.html && iframe && pre) {
        pre.classList.add('hidden');
        iframe.classList.remove('hidden');
        iframe.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:-apple-system,BlinkMacSystemFont,'Inter',sans-serif;font-size:13px;color:#1d1d1f;margin:14px;line-height:1.5;word-wrap:break-word;}img{max-width:100%;height:auto;}a{color:#0071e3;}</style></head><body>${m.html}</body></html>`;
      } else if (iframe && pre) {
        iframe.classList.add('hidden');
        pre.classList.remove('hidden');
        pre.textContent = m.text || '(Mensagem sem conteúdo textual)';
      }

      // Preenche resposta rápida
      const replyTo = m.replyTo?.address || m.from?.address || '';
      const inpPara = document.getElementById('webmail-reply-para');
      const inpTexto = document.getElementById('webmail-reply-texto');
      if (inpPara) inpPara.value = replyTo;
      if (inpTexto) inpTexto.value = '';
    } catch (err) {
      if (subjEl) subjEl.textContent = 'Erro ao carregar e-mail: ' + err.message;
    }
  };

  window.baixarAnexoWebmail = async function (uid, index, filename) {
    try {
      const qs = new URLSearchParams({ folder: _pastaAtual });
      const url = `${apiBase()}/webmail/caixas/${encodeURIComponent(_caixaAtualId)}/mensagens/${uid}/anexos/${index}?${qs.toString()}`;
      const r = await fetch(url, { headers: { 'Authorization': 'Bearer ' + token() } });
      if (!r.ok) throw new Error('Falha ao baixar anexo');
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename || 'anexo';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (err) {
      alert(err.message);
    }
  };

  window.enviarRespostaWebmail = async function (ev) {
    if (ev) ev.preventDefault();
    if (!_caixaAtualId || !_mensagemAberta) return;

    const to = (document.getElementById('webmail-reply-para')?.value || '').trim();
    const cc = (document.getElementById('webmail-reply-cc')?.value || '').trim();
    const text = (document.getElementById('webmail-reply-texto')?.value || '').trim();
    if (!to || !text) return alert('Informe o destinatário e a mensagem de resposta.');

    const btn = document.getElementById('webmail-reply-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Enviando...'; }

    try {
      const origSubj = _mensagemAberta.subject || '(Sem assunto)';
      const subject = /^re:/i.test(origSubj) ? origSubj : `Re: ${origSubj}`;
      const refs = Array.isArray(_mensagemAberta.references) ? _mensagemAberta.references.slice() : [];
      if (_mensagemAberta.message_id) refs.push(_mensagemAberta.message_id);

      await api(`/webmail/caixas/${encodeURIComponent(_caixaAtualId)}/enviar`, {
        method: 'POST',
        body: JSON.stringify({
          to, cc, subject, text,
          in_reply_to: _mensagemAberta.message_id || undefined,
          references: refs.join(' '),
          reply_folder: _mensagemAberta.folder || _pastaAtual,
          reply_uid: _mensagemAberta.uid
        })
      });

      document.getElementById('webmail-reply-texto').value = '';
      if (document.getElementById('webmail-reply-cc')) document.getElementById('webmail-reply-cc').value = '';
      alert('Resposta enviada com sucesso via SMTP e sincronizada com o Outlook!');
      carregarMensagensWebmail();
    } catch (err) {
      alert('Erro ao enviar resposta: ' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Enviar Resposta'; }
    }
  };

  window.abrirModalNovoEmail = function () {
    if (!_caixaAtualId) return alert('Selecione uma caixa postal vinculada primeiro.');
    const cx = _caixas.find(c => c.id === _caixaAtualId);
    const lbl = document.getElementById('novo-email-de-lbl');
    if (lbl && cx) lbl.textContent = cx.email;
    ['novo-email-para', 'novo-email-cc', 'novo-email-assunto', 'novo-email-corpo'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    document.getElementById('modal-webmail-novo')?.classList.remove('hidden');
  };

  window.fecharModalNovoEmail = function () {
    document.getElementById('modal-webmail-novo')?.classList.add('hidden');
  };

  window.enviarNovoEmailWebmail = async function (ev) {
    if (ev) ev.preventDefault();
    if (!_caixaAtualId) return;
    const to = (document.getElementById('novo-email-para')?.value || '').trim();
    const cc = (document.getElementById('novo-email-cc')?.value || '').trim();
    const subject = (document.getElementById('novo-email-assunto')?.value || '').trim();
    const text = (document.getElementById('novo-email-corpo')?.value || '').trim();
    if (!to || !subject || !text) return alert('Preencha Para, Assunto e Mensagem.');

    const btn = document.getElementById('btn-enviar-novo-email');
    if (btn) { btn.disabled = true; btn.textContent = 'Enviando...'; }

    try {
      await api(`/webmail/caixas/${encodeURIComponent(_caixaAtualId)}/enviar`, {
        method: 'POST',
        body: JSON.stringify({ to, cc, subject, text })
      });
      fecharModalNovoEmail();
      alert('E-mail enviado com sucesso via SMTP!');
      if (_pastaAtual === '__SENT__') carregarMensagensWebmail();
    } catch (err) {
      alert('Erro ao enviar e-mail: ' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Enviar E-mail'; }
    }
  };

  window.criarDemandaDoEmailAtual = async function () {
    if (!_caixaAtualId || !_mensagemAberta) return;
    if (!confirm('Criar um card no Kanban de Demandas a partir deste e-mail?')) return;
    try {
      const res = await api(`/webmail/caixas/${encodeURIComponent(_caixaAtualId)}/criar-demanda`, {
        method: 'POST',
        body: JSON.stringify({
          assunto: _mensagemAberta.subject,
          remetente_nome: _mensagemAberta.from?.name || '',
          remetente_email: _mensagemAberta.from?.address || '',
          resumo: (_mensagemAberta.text || '').slice(0, 1500),
          prioridade: 'media'
        })
      });
      alert(`Demanda criada no Kanban com sucesso! (${res.demanda?.titulo || ''})`);
    } catch (err) {
      alert('Erro ao criar demanda: ' + err.message);
    }
  };
})();
