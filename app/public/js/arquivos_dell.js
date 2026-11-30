/**
 * ==============================================================================
 * VITACARE — EXPLORADOR ON-DEMAND DO SERVIDOR DELL (VPN PPTP + SMB)
 * [VITA-DEM-05] Shinkō Systems
 * ==============================================================================
 */
(function () {
  const stDell = {
    raiz: 'clientes',
    subpath: '',
    busca: '',
    itens: []
  };

  function headersAuth() {
    const tk = localStorage.getItem('vitacare_token');
    return { Authorization: `Bearer ${tk}` };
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
      if (idx === partes.length - 1) {
        html += `<span class="font-bold text-[#1d1d1f]">${esc(p)}</span>`;
      } else {
        html += `<button onclick="window.navegarPastaDell('${pathEnc}')" class="text-[#0071e3] hover:underline">${esc(p)}</button>`;
      }
    });
    el.innerHTML = html;
  }

  async function carregarArquivosDell() {
    atualizarBotoesRaiz();
    renderizarBreadcrumb();
    const tbody = document.getElementById('dell-lista-body');
    const countEl = document.getElementById('dell-total-badge');
    if (tbody) {
      tbody.innerHTML = '<tr><td colspan="4" class="py-10 text-center text-xs text-[#86868b]">Conectando ao Servidor Dell via VPN...</td></tr>';
    }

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

      if (tbody) {
        tbody.innerHTML = stDell.itens.map(item => {
          const dt = item.modificado_em ? new Date(item.modificado_em).toLocaleDateString('pt-BR') : '—';
          const spSafe = esc(item.subpath).replace(/'/g, "\\'");
          if (item.tipo === 'pasta') {
            return `
              <tr onclick="window.navegarPastaDell('${spSafe}')" class="hover:bg-blue-50/50 cursor-pointer transition border-b border-[#f2f2f7]">
                <td class="px-4 py-2.5 flex items-center gap-2.5 font-semibold text-[#1d1d1f]">
                  <span class="w-7 h-7 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0"><i data-feather="folder" class="w-4 h-4"></i></span>
                  <span class="truncate">${esc(item.nome)}</span>
                </td>
                <td class="px-4 py-2.5 text-[#86868b]">Pasta</td>
                <td class="px-4 py-2.5 text-[#86868b]">${dt}</td>
                <td class="px-4 py-2.5 text-right"><span class="text-[11px] font-semibold text-[#0071e3]">Abrir →</span></td>
              </tr>`;
          }
          return `
            <tr class="hover:bg-[#f5f5f7]/70 transition border-b border-[#f2f2f7]">
              <td class="px-4 py-2.5 flex items-center gap-2.5 text-[#1d1d1f]">
                <span class="w-7 h-7 rounded-lg bg-blue-50 text-[#0071e3] flex items-center justify-center shrink-0"><i data-feather="file-text" class="w-4 h-4"></i></span>
                <span class="truncate font-medium">${esc(item.nome)}</span>
              </td>
              <td class="px-4 py-2.5 text-[#6e6e73]">${formatarBytes(item.tamanho)}</td>
              <td class="px-4 py-2.5 text-[#86868b]">${dt}</td>
              <td class="px-4 py-2.5 text-right">
                <button onclick="window.baixarArquivoDell('${spSafe}', '${esc(item.nome).replace(/'/g, "\\'")}')" class="px-2.5 py-1 rounded-lg bg-[#0071e3] hover:bg-[#0077ed] text-white text-[11px] font-semibold transition">Baixar</button>
              </td>
            </tr>`;
        }).join('');
      }
      if (window.feather) feather.replace();
    } catch (err) {
      if (tbody) tbody.innerHTML = '<tr><td colspan="4" class="py-10 text-center text-xs text-rose-600">Falha de conexão ao listar Servidor Dell.</td></tr>';
    }
  }

  window.carregarArquivosDell = carregarArquivosDell;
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
  window.baixarArquivoDell = async function (subpath, nome) {
    try {
      const url = `/vitacare/api/arquivos/dell/download?raiz=${encodeURIComponent(stDell.raiz)}&subpath=${encodeURIComponent(subpath)}`;
      const resp = await fetch(url, { headers: headersAuth() });
      if (!resp.ok) {
        if (typeof showToast === 'function') showToast('Erro ao baixar arquivo do Servidor Dell.', 'error');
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
      if (typeof showToast === 'function') showToast('Falha no download via VPN.', 'error');
    }
  };
})();
