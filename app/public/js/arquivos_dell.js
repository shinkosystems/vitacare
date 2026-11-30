/**
 * ==============================================================================
 * VITACARE — EXPLORADOR ON-DEMAND DO SERVIDOR DELL (VPN PPTP + SMB)
 * [VITA-DEM-05] Visualização Inline, Download e Upload Direto no Servidor Local
 * ==============================================================================
 */
(function () {
  const stDell = {
    raiz: 'clientes',
    subpath: '',
    busca: '',
    itens: []
  };

  const stClienteDell = {
    pastaBase: '',
    subpathAtual: '',
    empresaNome: ''
  };

  const PREVIEW_EXTS = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'txt']);

  function headersAuth(json = false) {
    const tk = localStorage.getItem('vitacare_token');
    return json
      ? { 'Content-Type': 'application/json', Authorization: `Bearer ${tk}` }
      : { Authorization: `Bearer ${tk}` };
  }

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function formatarBytes(b) {
    if (!b) return '—';
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    return (b / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function notificar(msg, tipo = 'success') {
    if (typeof showToast === 'function') showToast(msg, tipo);
    else alert(msg);
  }

  // ----------------------------------------------------------------------------
  // VISUALIZAR INLINE (abre PDF/imagem em nova aba autenticado via Blob URL)
  // ----------------------------------------------------------------------------
  async function visualizarArquivoDell(raiz, subpath) {
    const win = window.open('about:blank', '_blank');
    if (win) {
      try {
        win.document.write('<p style="font-family:system-ui,-apple-system,sans-serif;padding:32px;color:#86868b;font-size:14px;">Carregando visualização do Servidor Dell via VPN...</p>');
      } catch (_) {}
    }
    try {
      const url = `/vitacare/api/arquivos/dell/visualizar?raiz=${encodeURIComponent(raiz)}&subpath=${encodeURIComponent(subpath)}`;
      const resp = await fetch(url, { headers: headersAuth() });
      if (!resp.ok) {
        if (win) win.close();
        let errMsg = 'Não foi possível abrir o arquivo no Servidor Dell.';
        try {
          const errData = await resp.json();
          if (errData.error) errMsg = errData.error;
        } catch (_) {}
        notificar(errMsg, 'error');
        return;
      }
      const blob = await resp.blob();
      const blobUrl = URL.createObjectURL(blob);
      if (win) {
        win.location.href = blobUrl;
      } else {
        window.open(blobUrl, '_blank', 'noopener');
      }
      setTimeout(() => URL.revokeObjectURL(blobUrl), 120000);
    } catch (_) {
      if (win) win.close();
      notificar('Falha ao visualizar arquivo via VPN.', 'error');
    }
  }

  async function baixarArquivoDellComRaiz(raiz, subpath, nome) {
    try {
      const url = `/vitacare/api/arquivos/dell/download?raiz=${encodeURIComponent(raiz)}&subpath=${encodeURIComponent(subpath)}`;
      const resp = await fetch(url, { headers: headersAuth() });
      if (!resp.ok) {
        let errMsg = 'Erro ao baixar arquivo do Servidor Dell.';
        try {
          const errData = await resp.json();
          if (errData.error) errMsg = errData.error;
        } catch (_) {}
        notificar(errMsg, 'error');
        return;
      }
      const blob = await resp.blob();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = nome;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(link.href);
    } catch (_) {
      notificar('Falha no download via VPN.', 'error');
    }
  }

  function enviarArquivoParaDell(raiz, subpath, file, onDone) {
    if (!file) return;
    if (file.size > 18 * 1024 * 1024) {
      notificar('Arquivo muito grande (limite de 18 MB por envio).', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        notificar(`Enviando "${file.name}" para o Servidor Dell...`, 'info');
        const resp = await fetch('/vitacare/api/arquivos/dell/upload', {
          method: 'POST',
          headers: headersAuth(true),
          body: JSON.stringify({
            raiz,
            subpath,
            nome_arquivo: file.name,
            conteudo_base64: reader.result
          })
        });
        const data = await resp.json();
        if (!resp.ok) {
          notificar(data.error || 'Erro ao gravar arquivo no Servidor Dell.', 'error');
          return;
        }
        notificar(`Arquivo "${data.nome}" salvo direto no Servidor Dell!`, 'success');
        if (typeof onDone === 'function') onDone();
      } catch (_) {
        notificar('Erro de conexão ao enviar arquivo para o Dell.', 'error');
      }
    };
    reader.readAsDataURL(file);
  }

  async function criarSubpastaNoDell(raiz, subpath, onDone) {
    const nome = prompt('Nome da nova pasta a criar no Servidor Dell:');
    if (!nome || !nome.trim()) return;
    try {
      const resp = await fetch('/vitacare/api/arquivos/dell/pasta', {
        method: 'POST',
        headers: headersAuth(true),
        body: JSON.stringify({ raiz, subpath, nome_pasta: nome.trim() })
      });
      const data = await resp.json();
      if (!resp.ok) {
        notificar(data.error || 'Erro ao criar pasta no Servidor Dell.', 'error');
        return;
      }
      notificar(`Pasta "${data.nome}" criada no Servidor Dell!`, 'success');
      if (typeof onDone === 'function') onDone();
    } catch (_) {
      notificar('Erro de conexão ao criar pasta.', 'error');
    }
  }

  function renderizarLinhasTabela(itens, raiz, onOpenFolderFnName) {
    return itens.map(item => {
      const dt = item.modificado_em ? new Date(item.modificado_em).toLocaleDateString('pt-BR') : '—';
      const spSafe = esc(item.subpath).replace(/'/g, "\\'");
      const nmSafe = esc(item.nome).replace(/'/g, "\\'");
      if (item.tipo === 'pasta') {
        return `
          <tr onclick="${onOpenFolderFnName}('${spSafe}')" class="hover:bg-blue-50/50 cursor-pointer transition border-b border-[#f2f2f7]">
            <td class="px-4 py-2.5 flex items-center gap-2.5 font-semibold text-[#1d1d1f]">
              <span class="w-7 h-7 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0"><i data-feather="folder" class="w-4 h-4"></i></span>
              <span class="truncate">${esc(item.nome)}</span>
            </td>
            <td class="px-4 py-2.5 text-[#86868b]">Pasta</td>
            <td class="px-4 py-2.5 text-[#86868b]">${dt}</td>
            <td class="px-4 py-2.5 text-right"><span class="text-[11px] font-semibold text-[#0071e3]">Abrir →</span></td>
          </tr>`;
      }
      const podeVisualizar = PREVIEW_EXTS.has((item.extensao || '').toLowerCase());
      return `
        <tr class="hover:bg-[#f5f5f7]/70 transition border-b border-[#f2f2f7]">
          <td class="px-4 py-2.5 flex items-center gap-2.5 text-[#1d1d1f]">
            <span class="w-7 h-7 rounded-lg bg-blue-50 text-[#0071e3] flex items-center justify-center shrink-0"><i data-feather="file-text" class="w-4 h-4"></i></span>
            <span class="truncate font-medium">${esc(item.nome)}</span>
          </td>
          <td class="px-4 py-2.5 text-[#6e6e73]">${formatarBytes(item.tamanho)}</td>
          <td class="px-4 py-2.5 text-[#86868b]">${dt}</td>
          <td class="px-4 py-2.5 text-right whitespace-nowrap space-x-1">
            ${podeVisualizar ? `<button onclick="window.visualizarArquivoDellGlobal('${raiz}', '${spSafe}')" class="px-2.5 py-1 rounded-lg bg-[#ebebed] hover:bg-[#e0e0e6] text-[#1d1d1f] text-[11px] font-semibold transition">Visualizar</button>` : ''}
            <button onclick="window.baixarArquivoDellGlobal('${raiz}', '${spSafe}', '${nmSafe}')" class="px-2.5 py-1 rounded-lg bg-[#0071e3] hover:bg-[#0077ed] text-white text-[11px] font-semibold transition">Baixar</button>
          </td>
        </tr>`;
    }).join('');
  }

  // ----------------------------------------------------------------------------
  // 1. EXPLORADOR GLOBAL (Sidebar -> Arquivos Servidor Dell)
  // ----------------------------------------------------------------------------
  function atualizarBotoesRaiz() {
    ['clientes', 'propostas', 'contratos'].forEach(r => {
      const btn = document.getElementById(`dell-raiz-${r}`);
      if (!btn) return;
      btn.className = stDell.raiz === r
        ? 'px-3.5 py-1.5 rounded-xl bg-white text-[#1d1d1f] font-semibold text-xs shadow-xs transition-all'
        : 'px-3.5 py-1.5 rounded-xl text-[#86868b] hover:text-[#1d1d1f] text-xs font-medium transition-all';
    });
  }

  function renderizarBreadcrumb() {
    const el = document.getElementById('dell-breadcrumb');
    if (!el) return;
    const partes = stDell.subpath ? stDell.subpath.split('/').filter(Boolean) : [];
    const labelRaiz = stDell.raiz === 'clientes' ? 'clientes$' : (stDell.raiz === 'propostas' ? 'propostas$' : 'contratos$');
    let html = `<button onclick="window.navegarPastaDell('')" class="font-semibold text-[#0071e3] hover:underline">\\\\192.168.50.10\\${labelRaiz}</button>`;
    let acum = '';
    partes.forEach((p, idx) => {
      acum = acum ? `${acum}/${p}` : p;
      const pathEnc = esc(acum).replace(/'/g, "\\'");
      html += ` <span class="text-[#86868b]">/</span> `;
      html += idx === partes.length - 1
        ? `<span class="font-bold text-[#1d1d1f]">${esc(p)}</span>`
        : `<button onclick="window.navegarPastaDell('${pathEnc}')" class="text-[#0071e3] hover:underline">${esc(p)}</button>`;
    });
    el.innerHTML = html;
  }

  async function carregarArquivosDell() {
    atualizarBotoesRaiz();
    renderizarBreadcrumb();
    const tbody = document.getElementById('dell-lista-body');
    const countEl = document.getElementById('dell-total-badge');
    if (tbody) tbody.innerHTML = '<tr><td colspan="4" class="py-10 text-center text-xs text-[#86868b]">Conectando ao Servidor Dell via VPN...</td></tr>';

    const params = new URLSearchParams({ raiz: stDell.raiz, subpath: stDell.subpath });
    if (stDell.busca) params.set('busca', stDell.busca);

    try {
      const resp = await fetch(`/vitacare/api/arquivos/dell?${params.toString()}`, { headers: headersAuth() });
      const data = await resp.json();
      if (!resp.ok) {
        if (tbody) tbody.innerHTML = `<tr><td colspan="4" class="py-10 text-center text-xs text-rose-600 font-semibold">${esc(data.error || 'Erro ao acessar Servidor Dell')}</td></tr>`;
        return;
      }
      stDell.itens = data.itens || [];
      if (countEl) countEl.textContent = `${stDell.itens.length} item(ns)`;
      if (stDell.itens.length === 0) {
        if (tbody) tbody.innerHTML = '<tr><td colspan="4" class="py-10 text-center text-xs text-[#86868b]">Nenhum arquivo ou pasta encontrado neste diretório.</td></tr>';
        return;
      }
      if (tbody) tbody.innerHTML = renderizarLinhasTabela(stDell.itens, stDell.raiz, 'window.navegarPastaDell');
      if (window.feather) feather.replace();
    } catch (_) {
      if (tbody) tbody.innerHTML = '<tr><td colspan="4" class="py-10 text-center text-xs text-rose-600">Falha de conexão ao listar Servidor Dell.</td></tr>';
    }
  }

  // ----------------------------------------------------------------------------
  // 2. ABA DEDICADA DENTRO DA FICHA DO CLIENTE (Empresas & Clientes -> Arquivos Dell)
  // ----------------------------------------------------------------------------
  function renderizarBreadcrumbCliente() {
    const el = document.getElementById('cliente-dell-breadcrumb');
    if (!el) return;
    if (!stClienteDell.pastaBase) {
      el.innerHTML = '<span class="text-[#86868b]">Pasta ainda não criada no Servidor Dell</span>';
      return;
    }
    const base = stClienteDell.pastaBase;
    const relSub = stClienteDell.subpathAtual.startsWith(base)
      ? stClienteDell.subpathAtual.slice(base.length).replace(/^\/+/, '')
      : '';
    const baseEnc = esc(base).replace(/'/g, "\\'");
    let html = `<button onclick="window.navegarPastaDellCliente('${baseEnc}')" class="font-semibold text-[#0071e3] hover:underline">\\\\192.168.50.10\\clientes$\\${esc(base)}</button>`;
    if (relSub) {
      let acum = base;
      const partes = relSub.split('/').filter(Boolean);
      partes.forEach((p, idx) => {
        acum = `${acum}/${p}`;
        const pEnc = esc(acum).replace(/'/g, "\\'");
        html += ` <span class="text-[#86868b]">/</span> `;
        html += idx === partes.length - 1
          ? `<span class="font-bold text-[#1d1d1f]">${esc(p)}</span>`
          : `<button onclick="window.navegarPastaDellCliente('${pEnc}')" class="text-[#0071e3] hover:underline">${esc(p)}</button>`;
      });
    }
    el.innerHTML = html;
  }

  async function carregarArquivosDellDoCliente(pastaBase, empresaNome) {
    if (pastaBase !== undefined) {
      stClienteDell.pastaBase = pastaBase || '';
      stClienteDell.subpathAtual = pastaBase || '';
      stClienteDell.empresaNome = empresaNome || '';
    }
    renderizarBreadcrumbCliente();
    const tbody = document.getElementById('cliente-dell-lista-body');
    const countEl = document.getElementById('cliente-dell-total');
    if (!stClienteDell.pastaBase) {
      if (countEl) countEl.textContent = '0';
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="4" class="py-10 text-center text-xs text-[#86868b]">Esta empresa ainda não possui pasta vinculada no Servidor Dell. Clique em <b>"Enviar Arquivo"</b> para criar automaticamente a pasta e salvar o primeiro documento lá.</td></tr>`;
      }
      return;
    }

    if (tbody) tbody.innerHTML = '<tr><td colspan="4" class="py-10 text-center text-xs text-[#86868b]">Carregando arquivos diretamente do Servidor Dell...</td></tr>';

    try {
      const resp = await fetch(`/vitacare/api/arquivos/dell?raiz=clientes&subpath=${encodeURIComponent(stClienteDell.subpathAtual)}`, { headers: headersAuth() });
      const data = await resp.json();
      if (!resp.ok) {
        if (countEl) countEl.textContent = '0';
        if (tbody) tbody.innerHTML = `<tr><td colspan="4" class="py-10 text-center text-xs text-[#86868b]">${esc(data.error || 'Pasta não encontrada no Servidor Dell.')}</td></tr>`;
        return;
      }
      const itens = data.itens || [];
      if (countEl) countEl.textContent = String(itens.length);
      if (itens.length === 0) {
        if (tbody) tbody.innerHTML = '<tr><td colspan="4" class="py-10 text-center text-xs text-[#86868b]">Pasta vazia no Servidor Dell. Use o botão acima para enviar novos arquivos.</td></tr>';
        return;
      }
      if (tbody) tbody.innerHTML = renderizarLinhasTabela(itens, 'clientes', 'window.navegarPastaDellCliente');
      if (window.feather) feather.replace();
    } catch (_) {
      if (tbody) tbody.innerHTML = '<tr><td colspan="4" class="py-10 text-center text-xs text-rose-600">Erro ao consultar Servidor Dell via VPN.</td></tr>';
    }
  }

  // Exposição global
  window.carregarArquivosDell = carregarArquivosDell;
  window.carregarArquivosDellDoCliente = carregarArquivosDellDoCliente;
  window.visualizarArquivoDellGlobal = visualizarArquivoDell;
  window.baixarArquivoDellGlobal = baixarArquivoDellComRaiz;
  window.baixarArquivoDell = (subpath, nome) => baixarArquivoDellComRaiz(stDell.raiz, subpath, nome);

  window.trocarRaizDell = function (raiz) {
    stDell.raiz = raiz;
    stDell.subpath = '';
    stDell.busca = '';
    const inp = document.getElementById('dell-busca-input');
    if (inp) inp.value = '';
    carregarArquivosDell();
  };
  window.navegarPastaDell = function (subpath) {
    stDell.subpath = subpath || '';
    stDell.busca = '';
    const inp = document.getElementById('dell-busca-input');
    if (inp) inp.value = '';
    carregarArquivosDell();
  };
  window.filtrarArquivosDell = function (val) {
    stDell.busca = val || '';
    carregarArquivosDell();
  };
  window.dispararUploadDellGlobal = function (inputEl) {
    const file = inputEl?.files?.[0];
    if (!file) return;
    enviarArquivoParaDell(stDell.raiz, stDell.subpath, file, () => carregarArquivosDell());
    inputEl.value = '';
  };
  window.criarPastaDellGlobal = function () {
    criarSubpastaNoDell(stDell.raiz, stDell.subpath, () => carregarArquivosDell());
  };

  window.navegarPastaDellCliente = function (subpath) {
    stClienteDell.subpathAtual = subpath || stClienteDell.pastaBase;
    carregarArquivosDellDoCliente();
  };
  window.dispararUploadDellCliente = function (inputEl) {
    const file = inputEl?.files?.[0];
    if (!file) return;
    const destino = stClienteDell.subpathAtual || stClienteDell.pastaBase || stClienteDell.empresaNome;
    enviarArquivoParaDell('clientes', destino, file, () => {
      if (!stClienteDell.pastaBase) stClienteDell.pastaBase = destino;
      stClienteDell.subpathAtual = destino;
      carregarArquivosDellDoCliente();
    });
    inputEl.value = '';
  };
  window.criarPastaDellCliente = function () {
    const destino = stClienteDell.subpathAtual || stClienteDell.pastaBase;
    if (!destino) {
      notificar('Envie um arquivo primeiro ou selecione uma pasta vinculada.', 'error');
      return;
    }
    criarSubpastaNoDell('clientes', destino, () => carregarArquivosDellDoCliente());
  };
})();
