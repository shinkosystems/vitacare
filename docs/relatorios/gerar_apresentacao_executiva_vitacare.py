#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
SHINKŌ SYSTEMS — Gerador da Apresentação Executiva & Roteiro de Reunião da VitaCare
Padrão Keynote Interativo HTML (VagUp Style) com Speaker Notes e Imagens Base64
"""

import os
import base64

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ASSETS_DIR = os.path.join(BASE_DIR, "assets")

def get_base64_img(filename):
    path = os.path.join(ASSETS_DIR, filename)
    if os.path.exists(path):
        with open(path, "rb") as f:
            data = base64.b64encode(f.read()).decode("utf-8")
            ext = os.path.splitext(filename)[1].replace(".", "").lower()
            if ext == "jpg":
                ext = "jpeg"
            return f"data:image/{ext};base64,{data}"
    print(f"Aviso: imagem não encontrada: {path}")
    return ""

print("Codificando imagens em Base64 para apresentação offline-first...")
logo_shinko = get_base64_img("logo_shinko.jpg")
logo_vitacare = get_base64_img("logo_vitacare.jpg")
print_chat = get_base64_img("print_chat_multiatendente.jpg")
print_kanban = get_base64_img("print_demandas_kanban.jpg")
print_clientes = get_base64_img("print_empresas_clientes.jpg")
print_waha = get_base64_img("print_waha_sessoes.jpg")

html_content = f"""<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>VitaCare Ocupacional — Apresentação Executiva & Roteiro de Reunião (Sprints 1 a 6)</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@300;400;500;600;700;800&family=JetBrains+Mono:wght@400;600&display=swap" rel="stylesheet">
  <script src="https://cdn.tailwindcss.com"></script>
  <script>
    tailwind.config = {{
      theme: {{
        extend: {{
          fontFamily: {{
            sans: ['"Plus Jakarta Sans"', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
            mono: ['"JetBrains Mono"', 'monospace'],
          }},
          colors: {{
            vitacare: {{
              blue: '#0071e3',
              cyan: '#00a8cc',
              navy: '#0a192f',
              dark: '#0f172a',
              card: '#ffffff',
              border: '#e2e8f0',
              bg: '#f8fafc'
            }},
            shinko: {{
              amber: '#f89301',
              amberDark: '#e56301',
              amberLight: '#fff7ed',
              amberBorder: '#fed7aa',
            }}
          }}
        }}
      }}
    }}
  </script>
  <style>
    body {{
      background: #f8fafc;
      color: #0f172a;
      overflow-x: hidden;
      user-select: none;
    }}
    .slide {{
      display: none;
      min-height: calc(100vh - 130px);
      animation: fadeIn 0.25s cubic-bezier(0.16, 1, 0.3, 1);
    }}
    .slide.active {{
      display: flex;
    }}
    @keyframes fadeIn {{
      from {{ opacity: 0; transform: translateY(6px); }}
      to {{ opacity: 1; transform: translateY(0); }}
    }}
    .custom-scroll::-webkit-scrollbar {{
      width: 6px;
      height: 6px;
    }}
    .custom-scroll::-webkit-scrollbar-track {{
      background: #f1f5f9;
      border-radius: 999px;
    }}
    .custom-scroll::-webkit-scrollbar-thumb {{
      background: #cbd5e1;
      border-radius: 999px;
    }}
    .custom-scroll::-webkit-scrollbar-thumb:hover {{
      background: #94a3b8;
    }}
  </style>
</head>
<body class="flex flex-col min-h-screen">

  <!-- TOP BAR -->
  <header class="bg-white/90 backdrop-blur-md border-b border-slate-200/80 sticky top-0 z-40 px-6 py-3 flex items-center justify-between shadow-2xs">
    <div class="flex items-center gap-4">
      <div class="flex items-center gap-3">
        <img src="{logo_shinko}" alt="Shinkō Systems" class="h-7 w-auto object-contain">
        <span class="text-slate-300 font-light text-base">|</span>
        <img src="{logo_vitacare}" alt="VitaCare Ocupacional" class="h-6 w-auto object-contain">
      </div>
      <div class="hidden md:flex items-center gap-2 pl-3 border-l border-slate-200 text-xs">
        <span class="font-bold text-slate-800 tracking-tight">PROJETO VITACARE OCUPACIONAL</span>
        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-[#0071e3] border border-blue-200/60">NUVEM SOBERANA</span>
        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/60">83.3% HOMOLOGADO</span>
        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200/60">RITMO: ADIANTADO (-4 DIAS)</span>
      </div>
    </div>

    <!-- CONTROLES -->
    <div class="flex items-center gap-3">
      <!-- Indicador Numérico -->
      <div class="flex items-center gap-1.5 px-3 py-1 bg-slate-100/90 rounded-full text-xs font-mono text-slate-600 font-semibold border border-slate-200/60">
        <span>Slide</span>
        <span id="current-slide-num" class="text-blue-600 font-bold">1</span>
        <span>/</span>
        <span id="total-slides-num">10</span>
      </div>

      <!-- Botão Speaker Notes (Roteiro) -->
      <button onclick="toggleSpeakerNotes()" class="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200/80 text-xs font-semibold flex items-center gap-1.5 transition-all shadow-2xs" title="Abrir roteiro de fala do Pedro (Atalho: N)">
        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 20H5a2 2 0 01-2-2V6a2 2 0 012-2h10a2 2 0 012 2v1m2 13a2 2 0 01-2-2V7m2 13a2 2 0 002-2V9a2 2 0 00-2-2h-2m-4-3H9M7 16h6M7 8h6v4H7V8z"></path></svg>
        <span class="hidden sm:inline">Roteiro de Fala (N)</span>
      </button>

      <!-- Botões de Navegação -->
      <div class="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200/60">
        <button onclick="prevSlide()" class="p-1.5 rounded-lg hover:bg-white text-slate-600 hover:text-slate-900 transition-all" title="Slide Anterior (←)">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"></path></svg>
        </button>
        <button onclick="nextSlide()" class="p-1.5 rounded-lg hover:bg-white text-slate-600 hover:text-slate-900 transition-all" title="Próximo Slide (→)">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path></svg>
        </button>
      </div>

      <!-- Tela Cheia -->
      <button onclick="toggleFullscreen()" class="hidden sm:flex p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900 transition-all border border-slate-200/60" title="Modo Apresentação (F)">
        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4"></path></svg>
      </button>
    </div>
  </header>

  <!-- PROGRESS BAR -->
  <div class="w-full bg-slate-100 h-1 relative overflow-hidden">
    <div id="progress-bar" class="h-full bg-gradient-to-r from-[#0071e3] to-[#00a8cc] transition-all duration-300 ease-out" style="width: 10%;"></div>
  </div>

  <!-- SLIDES CONTAINER -->
  <main class="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8">

    <!-- SLIDE 1: CAPA & ABERTURA -->
    <section class="slide active flex-col items-center justify-center text-center py-6 sm:py-12" data-notes="[ABERTURA DA REUNIÃO — 3 a 5 min]

1. ACOLHIMENTO E CONTEXTO:
'Bom dia, Leonardo! Prazer falar com você novamente. Hoje é um marco importante na nossa parceria: marcamos esta reunião para apresentar a esteira completa da Nuvem Soberana da VitaCare.'

2. POSICIONAMENTO DA SHINKŌ:
'Nós tratamos a VitaCare com o mais alto nível de engenharia de software soberano. Não contratamos ferramentas de prateleira caras que cobram por mensagem ou que armazenam prontuários e dados de saúde dos seus clientes em nuvens públicas de terceiros. Criamos uma infraestrutura blindada, exclusiva da VitaCare, com custo marginal zero de expansão.'

3. O RESULTADO NA MESA:
'Hoje temos 83,3% de todo o escopo contratado 100% pronto e operando em produção. Já temos 2 linhas de WhatsApp conectadas e conversando em tempo real, 19 contratos reais importados, portal de RH ativo e motor de vencimentos rodando. Tudo isso com 4 dias de antecedência frente ao nosso cronograma contratual.'

4. AGENDA:
'Vou te guiar em 20 minutos pelas telas reais funcionando na VPS, vamos testar o WhatsApp juntos e, se o celular da área técnica estiver na clínica hoje, podemos fazer a leitura do QR Code agora mesmo.'">
      
      <div class="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-blue-50 border border-blue-200/80 text-[#0071e3] text-xs font-semibold mb-6 shadow-2xs">
        <span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
        <span>Apresentação Executiva & Homologação de Entrega — Sprints 1 a 6</span>
      </div>

      <div class="flex items-center justify-center gap-6 mb-6">
        <div class="p-3 bg-white rounded-2xl border border-slate-200/80 shadow-xs">
          <img src="{logo_shinko}" alt="Shinkō Systems" class="h-10 w-auto object-contain">
        </div>
        <span class="text-2xl text-slate-300 font-light">+</span>
        <div class="p-3 bg-white rounded-2xl border border-slate-200/80 shadow-xs">
          <img src="{logo_vitacare}" alt="VitaCare Ocupacional" class="h-10 w-auto object-contain">
        </div>
      </div>

      <h1 class="text-3xl sm:text-5xl font-extrabold tracking-tight text-slate-900 max-w-4xl leading-tight">
        Nuvem Soberana & Central Tri-Canal da <span class="bg-gradient-to-r from-[#0071e3] to-[#00a8cc] bg-clip-text text-transparent">VitaCare Ocupacional</span>
      </h1>
      <p class="text-slate-600 mt-4 text-sm sm:text-lg max-w-2xl mx-auto leading-relaxed">
        Relatório de avanço geral, queima de escopo (Burndown 2D) e validação operacional dos módulos em produção na VPS Soberana.
      </p>

      <!-- KPI Pills Grid -->
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 mt-8 max-w-3xl w-full">
        <div class="p-4 bg-white rounded-2xl border border-slate-200/80 shadow-xs text-left">
          <span class="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">Status Geral</span>
          <span class="text-2xl font-extrabold text-emerald-600 mt-0.5 block">83.3%</span>
          <span class="text-[11px] text-slate-500">5 de 6 Sprints Prontas</span>
        </div>
        <div class="p-4 bg-white rounded-2xl border border-slate-200/80 shadow-xs text-left">
          <span class="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">Cronograma</span>
          <span class="text-2xl font-extrabold text-[#0071e3] mt-0.5 block">+4 Dias</span>
          <span class="text-[11px] text-slate-500">Ritmo Adiantado</span>
        </div>
        <div class="p-4 bg-white rounded-2xl border border-slate-200/80 shadow-xs text-left">
          <span class="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">Contratos Reais</span>
          <span class="text-2xl font-extrabold text-slate-900 mt-0.5 block">19</span>
          <span class="text-[11px] text-slate-500">R$ 12.660,80 / mês</span>
        </div>
        <div class="p-4 bg-white rounded-2xl border border-slate-200/80 shadow-xs text-left">
          <span class="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">WhatsApp</span>
          <span class="text-2xl font-extrabold text-amber-600 mt-0.5 block">2 de 3</span>
          <span class="text-[11px] text-slate-500">Sessões em Produção</span>
        </div>
      </div>

      <!-- Footer Info -->
      <div class="mt-8 pt-4 border-t border-slate-200/60 flex items-center justify-center gap-6 text-xs text-slate-500">
        <span><strong>Chief Architect:</strong> Pedro Borba (Shinkō Systems)</span>
        <span>•</span>
        <span><strong>Diretoria Geral:</strong> Leonardo Matos & Noelia Gigli</span>
        <span>•</span>
        <span><strong>Data:</strong> Novembro / 2026</span>
      </div>
    </section>

    <!-- SLIDE 2: BURNDOWN 2D & VELOCIDADE -->
    <section class="slide flex-col py-4" data-notes="[ESTEIRA DE ENGENHARIA & BURNDOWN — 4 min]

1. COMO APRESENTAR A QUEIMA DE ESCOPO:
'Leonardo, este gráfico representa o nosso Burndown de engenharia. Em projetos convencionais de software, as empresas atrasam ou entregam telas estáticas. Aqui nós pactuamos 6 sprints claras e cada uma teve entregas reais no nosso servidor.'

2. DETALHAMENTO DAS SPRINTS HOMOLOGADAS:
- Sprint 1 (20 a 23/Out): Subida da Nuvem Soberana na VPS 179.198.125.140, PostgreSQL 16 dedicado, rede isolada e gateway WAHA.
- Sprint 2 (24 a 27/Out): Importação dos 19 contratos reais da VitaCare e consulta instantânea à Receita Federal via BrasilAPI por CNPJ.
- Sprint 3 (28 a 31/Out): Portal do Cliente RH com autenticação Zero-Trust e formulário ágil de solicitação de ASO.
- Sprint 4 (01 a 03/Nov): Motor diário de Inteligência de Vencimentos PCMSO/PGR (Réguas T-60, T-30 e T-15) prevenindo multas do eSocial.
- Sprint 5 (04 a 06/Nov): Central WhatsApp Tri-Canal com reprodução nativa de áudio Opus 48kHz, fotos, PDFs e balões limpos padrão Apple.

3. SPRINT 06 (EM ANDAMENTO - 80%):
- Pareamento do 3º WhatsApp (Time Técnico), integração com calendário Microsoft Outlook da recepção e treinamento executivo dos 9 operadores.

4. CONCLUSÃO DO SLIDE:
'A data contratual era 15 de Novembro. Nossa projeção oficial de entrega antecipada é para 09 a 11 de Novembro, ou seja, quase uma semana adiantada.'">

      <div class="flex items-center justify-between pb-3 border-b border-slate-200">
        <div>
          <span class="text-xs font-bold text-[#0071e3] uppercase tracking-wider">Governança & Rigor Industrial</span>
          <h2 class="text-2xl font-extrabold text-slate-900 mt-0.5">Gráfico Burndown 2D & Matriz de Sprints</h2>
        </div>
        <div class="px-3 py-1 bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold rounded-xl">
          Velocidade: 1.25 Sprints / Semana
        </div>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 mt-5">
        <!-- Burndown Visual Card -->
        <div class="lg:col-span-7 bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div>
            <div class="flex items-center justify-between mb-3">
              <span class="text-xs font-bold text-slate-700 uppercase">Ritmo de Queima de Escopo (Sprints Restantes)</span>
              <span class="text-[11px] font-semibold text-slate-500">Linha Ideal vs. Real Realizado</span>
            </div>
            
            <!-- Mini SVG Burndown Chart -->
            <div class="w-full bg-slate-50 rounded-xl p-4 border border-slate-200/80">
              <svg viewBox="0 0 500 200" class="w-full h-auto overflow-visible">
                <!-- Grid Lines -->
                <line x1="40" y1="20" x2="480" y2="20" stroke="#e2e8f0" stroke-width="1" stroke-dasharray="2,2"/>
                <line x1="40" y1="50" x2="480" y2="50" stroke="#e2e8f0" stroke-width="1" stroke-dasharray="2,2"/>
                <line x1="40" y1="80" x2="480" y2="80" stroke="#e2e8f0" stroke-width="1" stroke-dasharray="2,2"/>
                <line x1="40" y1="110" x2="480" y2="110" stroke="#e2e8f0" stroke-width="1" stroke-dasharray="2,2"/>
                <line x1="40" y1="140" x2="480" y2="140" stroke="#e2e8f0" stroke-width="1" stroke-dasharray="2,2"/>
                <line x1="40" y1="170" x2="480" y2="170" stroke="#cbd5e1" stroke-width="1.5"/>

                <!-- Y Axis Labels -->
                <text x="32" y="24" font-size="9" fill="#94a3b8" text-anchor="end">6 Sp</text>
                <text x="32" y="54" font-size="9" fill="#94a3b8" text-anchor="end">5 Sp</text>
                <text x="32" y="84" font-size="9" fill="#94a3b8" text-anchor="end">4 Sp</text>
                <text x="32" y="114" font-size="9" fill="#94a3b8" text-anchor="end">3 Sp</text>
                <text x="32" y="144" font-size="9" fill="#94a3b8" text-anchor="end">2 Sp</text>
                <text x="32" y="174" font-size="9" fill="#94a3b8" text-anchor="end">0 Sp</text>

                <!-- Ideal Line (Dashed Slate) -->
                <line x1="50" y1="20" x2="470" y2="170" stroke="#94a3b8" stroke-width="2" stroke-dasharray="4,4"/>

                <!-- Projected Earlier Goal (Dashed Emerald) -->
                <line x1="395" y1="145" x2="435" y2="170" stroke="#10b981" stroke-width="2.5" stroke-dasharray="3,3"/>
                <circle cx="435" cy="170" r="5" fill="#ffffff" stroke="#10b981" stroke-width="2"/>
                <text x="435" y="160" font-size="9" font-weight="bold" fill="#10b981" text-anchor="middle">Go-Live: 09/Nov (-6d)</text>

                <!-- Real Line (VitaCare Blue) -->
                <polyline points="50,20 120,45 190,75 260,105 330,132 395,145" fill="none" stroke="#0071e3" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>

                <!-- Dots Real -->
                <circle cx="50" cy="20" r="5" fill="#ffffff" stroke="#0071e3" stroke-width="2.5"/>
                <circle cx="120" cy="45" r="5" fill="#ffffff" stroke="#0071e3" stroke-width="2.5"/>
                <circle cx="190" cy="75" r="5" fill="#ffffff" stroke="#0071e3" stroke-width="2.5"/>
                <circle cx="260" cy="105" r="5" fill="#ffffff" stroke="#0071e3" stroke-width="2.5"/>
                <circle cx="330" cy="132" r="5" fill="#ffffff" stroke="#0071e3" stroke-width="2.5"/>
                <circle cx="395" cy="145" r="6" fill="#f89301" stroke="#ffffff" stroke-width="2"/>

                <!-- X Axis Labels -->
                <text x="50" y="188" font-size="9" fill="#64748b" text-anchor="middle">S0 (20/Out)</text>
                <text x="120" y="188" font-size="9" fill="#64748b" text-anchor="middle">S1</text>
                <text x="190" y="188" font-size="9" fill="#64748b" text-anchor="middle">S2</text>
                <text x="260" y="188" font-size="9" fill="#64748b" text-anchor="middle">S3</text>
                <text x="330" y="188" font-size="9" fill="#64748b" text-anchor="middle">S4</text>
                <text x="395" y="188" font-size="9" font-weight="bold" fill="#0071e3" text-anchor="middle">S5 (Hoje)</text>
                <text x="470" y="188" font-size="9" fill="#94a3b8" text-anchor="middle">S6 (15/Nov)</text>
              </svg>
            </div>
          </div>

          <div class="mt-4 p-3 bg-blue-50/70 border border-blue-200/80 rounded-xl flex items-center justify-between text-xs">
            <span class="text-slate-700"><strong>Previsão Contratual Original:</strong> 15 de Novembro</span>
            <span class="text-emerald-700 font-bold">Nova Data Estimada de Go-Live: 09 a 11 de Novembro (-4 a -6 dias)</span>
          </div>
        </div>

        <!-- Matriz de Sprints Table -->
        <div class="lg:col-span-5 bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div>
            <span class="text-xs font-bold text-slate-700 uppercase tracking-wider block mb-2">Ciclo de Vida do Contrato</span>
            <div class="space-y-2 text-xs">
              <div class="p-2.5 bg-slate-50 rounded-xl border border-slate-200/80 flex items-center justify-between">
                <div>
                  <span class="font-bold text-slate-800">Sprint 01: Fundação Soberana</span>
                  <p class="text-[11px] text-slate-500">VPS, Docker, PostgreSQL 16 & Gateway WAHA</p>
                </div>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">100% OK</span>
              </div>
              <div class="p-2.5 bg-slate-50 rounded-xl border border-slate-200/80 flex items-center justify-between">
                <div>
                  <span class="font-bold text-slate-800">Sprint 02: Clientes & Contratos</span>
                  <p class="text-[11px] text-slate-500">19 Contratos reais & Consulta BrasilAPI</p>
                </div>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">100% OK</span>
              </div>
              <div class="p-2.5 bg-slate-50 rounded-xl border border-slate-200/80 flex items-center justify-between">
                <div>
                  <span class="font-bold text-slate-800">Sprint 03: Portal do Cliente RH</span>
                  <p class="text-[11px] text-slate-500">Login JWT, Gestão de Vidas & Pedido ASO</p>
                </div>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">100% OK</span>
              </div>
              <div class="p-2.5 bg-slate-50 rounded-xl border border-slate-200/80 flex items-center justify-between">
                <div>
                  <span class="font-bold text-slate-800">Sprint 04: Motor de Vencimentos</span>
                  <p class="text-[11px] text-slate-500">Cron 08h com Réguas T-60, T-30 e T-15</p>
                </div>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">100% OK</span>
              </div>
              <div class="p-2.5 bg-slate-50 rounded-xl border border-slate-200/80 flex items-center justify-between">
                <div>
                  <span class="font-bold text-slate-800">Sprint 05: Central WhatsApp</span>
                  <p class="text-[11px] text-slate-500">3 Filas, Áudio Opus 48kHz & 9 Atendentes</p>
                </div>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">100% OK</span>
              </div>
              <div class="p-2.5 bg-amber-50/80 rounded-xl border border-amber-200 flex items-center justify-between">
                <div>
                  <span class="font-bold text-amber-900">Sprint 06: Conector Outlook & Go-Live</span>
                  <p class="text-[11px] text-amber-700">Pareamento 3º WhatsApp & Treinamento</p>
                </div>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-200 text-amber-900">80% ATIVA</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- SLIDE 3: CLIENTES & CONTRATOS (SPRINT 2) -->
    <section class="slide flex-col py-4" data-notes="[MÓDULO DE CLIENTES & CONTRATOS — 5 min]

1. O PROBLEMA ANTERIOR:
'Leonardo, antes a VitaCare dependia de planilhas locais dispersas e consulta manual à Receita Federal para emitir laudos e cadastrar empresas.'

2. A SOLUÇÃO ENTREGUE:
- Importação canônica dos 19 contratos reais de medicina ocupacional ativos (totalizando R$ 12.660,80/mês).
- Consulta instantânea via BrasilAPI: digitou o CNPJ, o sistema busca na Receita Federal e preenche automaticamente Razão Social, CNAE principal, grau de risco e endereço completo.
- Status de vigência em tempo real: identifica se o contrato está em dia ou com laudos vencidos.

3. PONTO ALTO PARA DEMONSTRAR AO VIVO:
'Se você quiser, podemos digitar um CNPJ novo agora no sistema para você ver a busca direta preenchendo todos os dados em 1 segundo.'">

      <div class="flex items-center justify-between pb-3 border-b border-slate-200">
        <div>
          <span class="text-xs font-bold text-[#0071e3] uppercase tracking-wider">Sprint 02 • Homologada</span>
          <h2 class="text-2xl font-extrabold text-slate-900 mt-0.5">Catálogo Canônico de Empresas & Contratos</h2>
        </div>
        <span class="px-3 py-1 bg-blue-50 border border-blue-200 text-[#0071e3] text-xs font-bold rounded-xl">
          19 Contratos Reais • R$ 12.660,80 / mês
        </span>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 mt-5">
        <!-- Print Real -->
        <div class="lg:col-span-8 bg-white p-3 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-center">
          <img src="{print_clientes}" alt="Catálogo de Empresas e Clientes" class="w-full h-auto rounded-xl border border-slate-200/80 object-cover">
          <span class="text-[11px] text-slate-500 text-center mt-2 font-mono">Figura 1: Módulo Empresas & Clientes — Busca com filtro dinâmico e integração BrasilAPI</span>
        </div>

        <!-- Benefícios & Engenharia -->
        <div class="lg:col-span-4 space-y-3">
          <div class="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs">
            <h3 class="text-xs font-bold text-slate-900 uppercase tracking-wider mb-2 flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full bg-blue-500"></span>
              Validação Instantânea de CNPJ
            </h3>
            <p class="text-xs text-slate-600 leading-relaxed">
              Consulta direta à base pública da Receita Federal via BrasilAPI. Erradica digitação manual de CNAEs e razões sociais.
            </p>
          </div>

          <div class="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs">
            <h3 class="text-xs font-bold text-slate-900 uppercase tracking-wider mb-2 flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full bg-emerald-500"></span>
              Isolamento PostgreSQL 16
            </h3>
            <p class="text-xs text-slate-600 leading-relaxed">
              Base de dados exclusiva da VitaCare em contêiner Linux dedicado. Zero retenção em nuvens compartilhadas de terceiros (Art. 11 LGPD).
            </p>
          </div>

          <div class="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs">
            <h3 class="text-xs font-bold text-slate-900 uppercase tracking-wider mb-2 flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full bg-amber-500"></span>
              Alternância de Visão da Diretoria
            </h3>
            <p class="text-xs text-slate-600 leading-relaxed">
              Leonardo e Noelia transitam entre visão da Diretoria, Comercial e Operacional em 1 toque sem deslogar.
            </p>
          </div>
        </div>
      </div>
    </section>

    <!-- SLIDE 4: PORTAL DO CLIENTE RH (SPRINT 3) -->
    <section class="slide flex-col py-4" data-notes="[PORTAL DO CLIENTE RH — 5 min]

1. O IMPACTO NO CLIENTE DA VITACARE:
'Leonardo, este é um dos maiores diferenciais competitivos da VitaCare frente a qualquer concorrente de medicina do trabalho.'

2. COMO FUNCIONA:
- Cada empresa contratante tem um acesso exclusivo no link: shinkosos.com.br/vitacare/portal.
- O gestor de RH entra com e-mail e senha próprios protegidos por token criptografado JWT.
- Ele enxerga apenas os colaboradores da empresa dele.
- Ele pode cadastrar funcionários um a um ou importar uma planilha CSV com 200 vidas de uma vez.
- O sistema calcula automaticamente a data do próximo periódico de cada funcionário.

3. SOLICITAÇÃO DIRETA DE EXAMES:
- O próprio RH solicita o ASO pelo portal. A solicitação entra imediatamente no Kanban da recepção da VitaCare para agendamento.
- Elimina totalmente o vaivém de mensagens desorganizadas por e-mail ou WhatsApp pessoal.">

      <div class="flex items-center justify-between pb-3 border-b border-slate-200">
        <div>
          <span class="text-xs font-bold text-[#0071e3] uppercase tracking-wider">Sprint 03 • Homologada</span>
          <h2 class="text-2xl font-extrabold text-slate-900 mt-0.5">Portal do Cliente RH & Solicitação Ágil de ASO</h2>
        </div>
        <span class="px-3 py-1 bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold rounded-xl">
          Acesso Seguro: /vitacare/portal
        </span>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-3 gap-5 mt-5">
        <div class="p-5 bg-white rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div>
            <div class="w-10 h-10 rounded-xl bg-blue-50 text-[#0071e3] flex items-center justify-center font-bold text-lg mb-3">1</div>
            <h3 class="text-base font-bold text-slate-900 mb-1">Acesso Exclusivo para Empresas</h3>
            <p class="text-xs text-slate-600 leading-relaxed">
              Autenticação segura JWT Zero-Trust. O cliente da VitaCare acessa uma interface limpa com a marca da sua empresa e visualiza seu acervo ocupacional.
            </p>
          </div>
          <div class="mt-4 pt-3 border-t border-slate-100 text-[11px] text-slate-500 font-mono">
            Endpoint: /api/portal/auth/login
          </div>
        </div>

        <div class="p-5 bg-white rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div>
            <div class="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold text-lg mb-3">2</div>
            <h3 class="text-base font-bold text-slate-900 mb-1">Gestão de Colaboradores & CSV</h3>
            <p class="text-xs text-slate-600 leading-relaxed">
              Cadastro individual ou importação em massa via CSV de centenas de colaboradores. O motor infere periodicidade de exames conforme a NR-07.
            </p>
          </div>
          <div class="mt-4 pt-3 border-t border-slate-100 text-[11px] text-slate-500 font-mono">
            Tabela: public.colaboradores
          </div>
        </div>

        <div class="p-5 bg-white rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div>
            <div class="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center font-bold text-lg mb-3">3</div>
            <h3 class="text-base font-bold text-slate-900 mb-1">Solicitação Direta de ASO</h3>
            <p class="text-xs text-slate-600 leading-relaxed">
              O RH solicita exames admissionais, periódicos ou demissionais direto na tela. O pedido cai instantaneamente no Kanban da recepção da VitaCare.
            </p>
          </div>
          <div class="mt-4 pt-3 border-t border-slate-100 text-[11px] text-slate-500 font-mono">
            Gera demanda na fila: TRIAGEM
          </div>
        </div>
      </div>
    </section>

    <!-- SLIDE 5: KANBAN & IA DE VENCIMENTOS (SPRINT 4) -->
    <section class="slide flex-col py-4" data-notes="[MOTOR DE VENCIMENTOS & KANBAN SST — 5 min]

1. COMO FUNCIONA O MOTOR DIÁRIO:
'Leonardo, todo dia pontualmente às 08h00 da manhã, um script automatizado na VPS processa todos os colaboradores e laudos da VitaCare.'

2. AS 3 RÉGUAS DE VENCIMENTO:
- Régua T-60 (60 dias antes): Disparo consultivo para o RH solicitando a lista dos colaboradores que vão vencer o periódico.
- Régua T-30 (30 dias antes): Alerta formal para agendar exames clínicos na VitaCare, evitando sobrecarga na recepção.
- Régua T-15 (15 dias antes): Alerta de urgência jurídica apontando o risco de autuação e multas pesadas do eSocial (Eventos S-2220 e S-2240).

3. QUADRO KANBAN EM PRODUÇÃO:
- 4 Colunas claras: Triagem, Em Agendamento, Aguardando Exame/Laudo e Concluído.
- Botão no topo do chat para transformar qualquer mensagem em demanda com 1 clique.">

      <div class="flex items-center justify-between pb-3 border-b border-slate-200">
        <div>
          <span class="text-xs font-bold text-[#0071e3] uppercase tracking-wider">Sprint 04 • Homologada</span>
          <h2 class="text-2xl font-extrabold text-slate-900 mt-0.5">Quadro Kanban SST & Motor de Vencimentos PCMSO</h2>
        </div>
        <span class="px-3 py-1 bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold rounded-xl">
          Cron Diário 08h00 • Réguas T-60, T-30 e T-15
        </span>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 mt-5">
        <div class="lg:col-span-8 bg-white p-3 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-center">
          <img src="{print_kanban}" alt="Kanban de Demandas SST" class="w-full h-auto rounded-xl border border-slate-200/80 object-cover">
          <span class="text-[11px] text-slate-500 text-center mt-2 font-mono">Figura 2: Quadro Kanban operacional da recepção e gestão de laudos da clínica</span>
        </div>

        <div class="lg:col-span-4 space-y-3">
          <div class="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs">
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-[#0071e3] mb-1.5 inline-block">RÉGUA T-60 DIAS</span>
            <h4 class="text-xs font-bold text-slate-900">Notificação Consultiva</h4>
            <p class="text-[11px] text-slate-600 mt-1 leading-relaxed">
              Avisa o RH com 60 dias de antecedência para enviar os dados dos colaboradores para renovação de exames.
            </p>
          </div>

          <div class="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs">
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 mb-1.5 inline-block">RÉGUA T-30 DIAS</span>
            <h4 class="text-xs font-bold text-slate-900">Alerta de Agendamento</h4>
            <p class="text-[11px] text-slate-600 mt-1 leading-relaxed">
              Convoca a empresa a reservar horários na clínica para exames clínicos e complementares.
            </p>
          </div>

          <div class="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs">
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 mb-1.5 inline-block">RÉGUA T-15 DIAS</span>
            <h4 class="text-xs font-bold text-slate-900">Urgência Legal eSocial</h4>
            <p class="text-[11px] text-slate-600 mt-1 leading-relaxed">
              Alerta máximo de conformidade trabalhista prevenindo multas e atraso no envio dos Eventos S-2220 e S-2240.
            </p>
          </div>
        </div>
      </div>
    </section>

    <!-- SLIDE 6: CENTRAL MULTIATENDENTE (SPRINT 5) -->
    <section class="slide flex-col py-4" data-notes="[CENTRAL MULTIATENDENTE WHATSAPP — 6 min]

1. COMO MOSTRAR A CENTRAL:
'Leonardo, aqui está a jóia da coroa da Sprint 5. Esta é a tela que sua equipe de 9 operadores vai usar diariamente.'

2. DESTAQUES TÉCNICOS & VISUAIS:
- Design inspirado na Apple: fundo limpo, divisórias sutis, balões azuis sem repetição cansativa de nomes do operador em cada mensagem.
- Roteamento em 3 Filas: Comercial, Agendamento e Técnico SST com histórico totalmente preservado.
- Botão '+ Vincular Empresa': conecta o contato do WhatsApp diretamente ao cadastro formal da empresa com 1 clique.

3. ÁUDIO NATIVO OPUS 48kHz (GRANDE DIFERENCIAL):
- Explicar o que superamos: 'No WhatsApp oficial e em navegadores Safari/Chrome, mensagens de voz gravadas costumam quebrar ou não tocar no desktop. Nós construímos um transcodificador FFmpeg na VPS que transforma o áudio gravado no navegador em Opus 48kHz idêntico ao do aplicativo oficial do WhatsApp. Toca perfeitamente no iPhone, Android e WhatsApp Web com waveform verde!'

4. DEMONSTRAÇÃO PRÁTICA:
- Dê play no áudio gravado na tela para o Leonardo ouvir a voz saindo com clareza cristalina.">

      <div class="flex items-center justify-between pb-3 border-b border-slate-200">
        <div>
          <span class="text-xs font-bold text-[#0071e3] uppercase tracking-wider">Sprint 05 • Homologada</span>
          <h2 class="text-2xl font-extrabold text-slate-900 mt-0.5">Central Multiatendente WhatsApp Tri-Canal</h2>
        </div>
        <span class="px-3 py-1 bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold rounded-xl">
          Transcoder Opus 48kHz • 9 Atendentes Cadastrados
        </span>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 mt-5">
        <div class="lg:col-span-8 bg-white p-3 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-center">
          <img src="{print_chat}" alt="Central Multiatendente WhatsApp" class="w-full h-auto rounded-xl border border-slate-200/80 object-cover">
          <span class="text-[11px] text-slate-500 text-center mt-2 font-mono">Figura 3: Central com conversa ativa, player de áudio nativo, envio de PDF e imagens</span>
        </div>

        <div class="lg:col-span-4 space-y-3">
          <div class="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs">
            <h4 class="text-xs font-bold text-slate-900 uppercase tracking-wider mb-1 flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full bg-blue-500"></span>
              Áudio Profissional Opus 48kHz
            </h4>
            <p class="text-[11px] text-slate-600 leading-relaxed">
              Transcodificação em tempo real via FFmpeg na VPS. O áudio gravado no microfone do navegador toca nativamente no WhatsApp Web, Desktop, iPhone e Android.
            </p>
          </div>

          <div class="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs">
            <h4 class="text-xs font-bold text-slate-900 uppercase tracking-wider mb-1 flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full bg-emerald-500"></span>
              Envio Multiformato Seguro
            </h4>
            <p class="text-[11px] text-slate-600 leading-relaxed">
              Envio instantâneo de laudos em PDF, guias de encaminhamento, fotos de atestados e documentos médicos protegidos.
            </p>
          </div>

          <div class="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs">
            <h4 class="text-xs font-bold text-slate-900 uppercase tracking-wider mb-1 flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full bg-amber-500"></span>
              9 Atendentes com Login Isolado
            </h4>
            <p class="text-[11px] text-slate-600 leading-relaxed">
              Todos os 9 operadores da VitaCare já estão cadastrados com senhas seguras com hash bcrypt, cada um operando suas conversas.
            </p>
          </div>
        </div>
      </div>
    </section>

    <!-- SLIDE 7: AÇÃO DE PAREAMENTO DO 3º WHATSAPP -->
    <section class="slide flex-col py-4" data-notes="[PONTO DE AÇÃO: PAREAMENTO DO 3º WHATSAPP — 3 a 5 min]

1. CONTEXTUALIZAR O QUE JÁ ESTÁ RODANDO:
'Leonardo, quero te mostrar o status exato das 3 linhas da VitaCare na nossa VPS.'

2. AVALIAÇÃO EM TEMPO REAL:
- Linha 1 (Comercial - 55 11 99136-2492): 100% WORKING e ativa.
- Linha 2 (Agendamento - 55 11 3567-8031): 100% WORKING e ativa.
- Linha 3 (Time Técnico SST): Aguardando leitura de QR Code.

3. CONVITE PARA AÇÃO IMEDIATA:
'Na semana passada, a Ariana estava em campo com o aparelho do time técnico. Se o aparelho já retornou ou estiver com você aí agora, podemos abrir a tela do QR Code neste exato minuto. Você aponta a câmera do WhatsApp e em 15 segundos o sistema fica com os 3 canais 100% conectados!'

4. SE O APARELHO NÃO ESTIVER LÁ:
'Sem problemas. Deixo o link do painel salvo para você escanear assim que ela chegar, é um processo de 1 toque.'">

      <div class="flex items-center justify-between pb-3 border-b border-slate-200">
        <div>
          <span class="text-xs font-bold text-[#0071e3] uppercase tracking-wider">Ação em Tempo Real</span>
          <h2 class="text-2xl font-extrabold text-slate-900 mt-0.5">Status das 3 Sessões & Conexão do Time Técnico</h2>
        </div>
        <span class="px-3 py-1 bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold rounded-xl">
          Meta da Reunião: Escanear QR Code
        </span>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 mt-5">
        <div class="lg:col-span-7 bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <img src="{print_waha}" alt="Status das Sessões WAHA" class="w-full h-auto rounded-xl border border-slate-200/80 object-cover">
          <span class="text-[11px] text-slate-500 text-center mt-2 font-mono">Telemetria direta da VPS Soberana (179.198.125.140:3011)</span>
        </div>

        <div class="lg:col-span-5 space-y-3">
          <!-- Sessão Agendamento -->
          <div class="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs flex items-center justify-between">
            <div>
              <span class="text-xs font-bold text-slate-900 block">Sessão Agendamento</span>
              <span class="text-xs text-slate-500 font-mono">+55 11 3567-8031</span>
            </div>
            <span class="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 flex items-center gap-1">
              <span class="w-1.5 h-1.5 rounded-full bg-emerald-600"></span> WORKING
            </span>
          </div>

          <!-- Sessão Comercial -->
          <div class="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs flex items-center justify-between">
            <div>
              <span class="text-xs font-bold text-slate-900 block">Sessão Comercial</span>
              <span class="text-xs text-slate-500 font-mono">+55 11 99136-2492</span>
            </div>
            <span class="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 flex items-center gap-1">
              <span class="w-1.5 h-1.5 rounded-full bg-emerald-600"></span> WORKING
            </span>
          </div>

          <!-- Sessão Técnico -->
          <div class="p-4 bg-amber-50/70 rounded-2xl border border-amber-200 shadow-xs flex items-center justify-between">
            <div>
              <span class="text-xs font-bold text-amber-900 block">Sessão Time Técnico SST</span>
              <span class="text-xs text-amber-700">Aparelho do Técnico em Campo</span>
            </div>
            <span class="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-200 text-amber-900 flex items-center gap-1 animate-pulse">
              AGUARDANDO QR
            </span>
          </div>

          <div class="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 text-xs text-slate-600">
            <strong class="text-slate-800 block mb-1">Como escanear agora:</strong>
            1. Abra o WhatsApp no celular do técnico.<br/>
            2. Toque em <em>Aparelhos Conectados > Conectar Aparelho</em>.<br/>
            3. Aponte para o QR Code gerado na aba <strong>WhatsApp (3 Filas)</strong>.
          </div>
        </div>
      </div>
    </section>

    <!-- SLIDE 8: SPRINT 06, OUTLOOK & TREINAMENTO -->
    <section class="slide flex-col py-4" data-notes="[SPRINT 06 — RETA FINAL & TREINAMENTO — 4 min]

1. O QUE COMPÕE A ÚLTIMA SPRINT:
'Leonardo, para atingirmos 100% de conclusão do contrato de implantação, restam apenas dois passos simples:'

2. PASSO 1: CONECTOR DO MICROSOFT OUTLOOK:
- Integrar o calendário oficial do Outlook corporativo da VitaCare ao sistema.
- Assim, quando a recepção agendar um exame no sistema, o evento é sincronizado automaticamente na agenda médica sem duplicidade de horários.

3. PASSO 2: TREINAMENTO DA EQUIPE (30 MINUTOS):
- Fazer uma sessão prática de 30 minutos com os 9 operadores para apresentar as filas e demonstrar como enviar laudos e áudios.
- Entregar o cartão de acessos individuais de cada operador.

4. DEFINIÇÃO DA DATA DE GO-LIVE:
'Podemos marcar esse treinamento para amanhã ou depois de amanhã. Na sequência, declaramos o Go-Live oficial da plataforma.'">

      <div class="flex items-center justify-between pb-3 border-b border-slate-200">
        <div>
          <span class="text-xs font-bold text-[#0071e3] uppercase tracking-wider">Sprint 06 • Em Andamento (80%)</span>
          <h2 class="text-2xl font-extrabold text-slate-900 mt-0.5">Integração Outlook, Treinamento & Go-Live</h2>
        </div>
        <span class="px-3 py-1 bg-blue-50 border border-blue-200 text-[#0071e3] text-xs font-bold rounded-xl">
          Conclusão Prevista: 09 a 11 de Novembro
        </span>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-3 gap-5 mt-5">
        <div class="p-5 bg-white rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div>
            <div class="w-10 h-10 rounded-xl bg-blue-50 text-[#0071e3] flex items-center justify-center font-bold text-lg mb-3">A</div>
            <h3 class="text-base font-bold text-slate-900 mb-1">Conector Microsoft Outlook</h3>
            <p class="text-xs text-slate-600 leading-relaxed">
              Integração via Microsoft Graph API para sincronizar a agenda da recepção e consultórios com o calendário da VitaCare.
            </p>
          </div>
          <div class="mt-4 pt-3 border-t border-slate-100 text-[11px] text-slate-500 font-mono">
            Status: Em validação de credenciais
          </div>
        </div>

        <div class="p-5 bg-white rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div>
            <div class="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold text-lg mb-3">B</div>
            <h3 class="text-base font-bold text-slate-900 mb-1">Treinamento dos 9 Atendentes</h3>
            <p class="text-xs text-slate-600 leading-relaxed">
              Sessão rápida de 30 minutos guiada com a equipe operacional para demonstrar a alternância de filas e o envio de laudos e áudios.
            </p>
          </div>
          <div class="mt-4 pt-3 border-t border-slate-100 text-[11px] text-slate-500 font-mono">
            Sessão Executiva: 30 minutos
          </div>
        </div>

        <div class="p-5 bg-white rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div>
            <div class="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center font-bold text-lg mb-3">C</div>
            <h3 class="text-base font-bold text-slate-900 mb-1">Virada de Chave Oficial (Go-Live)</h3>
            <p class="text-xs text-slate-600 leading-relaxed">
              Transição definitiva para operação integral na Nuvem Soberana da Shinkō, com suporte prioritário e monitoramento 24/7.
            </p>
          </div>
          <div class="mt-4 pt-3 border-t border-slate-100 text-[11px] text-slate-500 font-mono">
            Entrega: 4 dias antes do prazo
          </div>
        </div>
      </div>
    </section>

    <!-- SLIDE 9: EXPANSÃO ESTRATÉGICA (NOVOS NEGÓCIOS) -->
    <section class="slide flex-col py-4" data-notes="[HORIZONTES ESTRATÉGICOS & NOVOS NEGÓCIOS — 5 min]

1. TRANSIÇÃO DE PARCEIRO OPERACIONAL PARA PARCEIRO DE ESCALA:
'Leonardo, a Nuvem Soberana da VitaCare foi a base que construímos com solidez. Agora que a operação está blindada, quero te perguntar sobre as grandes frentes que você tem na mesa:'

2. FRENTE 1: SPORT CLUB CORINTHIANS PAULISTA:
- 'Como avançou a conversa sobre o Anexo 3 do SLA de terceirizados?'
- 'A Shinkō tem a arquitetura perfeita para auditar todas as empresas terceirizadas do Corinthians em tempo real. Com os 70% de passivos trabalhistas que você identificou (mais de R$ 4 milhões em risco), nossa plataforma pode ser o produto oficial homologado do clube.'

3. FRENTE 2: CHECKLIST SAV PARA MANTRIS:
- 'Nós temos o motor de auditoria visual por IA já homologado no SAV 2.0. Podemos empacotar um checklist ágil para vistoria das clínicas parceiras da Mantris com geração de laudo instantâneo em PDF via WhatsApp.'

4. MENSAGEM FINAL:
'Nosso interesse com você é de longo prazo. Onde a VitaCare enxergar escala, a Shinkō entra com a engenharia pesada.'">

      <div class="flex items-center justify-between pb-3 border-b border-slate-200">
        <div>
          <span class="text-xs font-bold text-[#0071e3] uppercase tracking-wider">Próximos Passos & Escala</span>
          <h2 class="text-2xl font-extrabold text-slate-900 mt-0.5">Oportunidades Estratégicas de Grande Porte</h2>
        </div>
        <span class="px-3 py-1 bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold rounded-xl">
          Parceria Estratégica Shinkō + VitaCare
        </span>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-3 gap-5 mt-5">
        <div class="p-5 bg-white rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div>
            <div class="px-2.5 py-1 rounded-full text-[10px] font-bold bg-slate-900 text-white inline-block mb-3">CASE ALTA ESCALA</div>
            <h3 class="text-base font-bold text-slate-900 mb-1">Sport Club Corinthians Paulista</h3>
            <p class="text-xs text-slate-600 leading-relaxed">
              Plataforma para homologação e auditoria contínua de empresas terceirizadas. Mitigação dos 70% de ações trabalhistas e controle dos R$ 4 milhões em passivos com SLA estrito via SOC.
            </p>
          </div>
          <div class="mt-4 pt-3 border-t border-slate-100 text-[11px] font-semibold text-blue-600">
            Arquitetura pronta para acoplamento
          </div>
        </div>

        <div class="p-5 bg-white rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div>
            <div class="px-2.5 py-1 rounded-full text-[10px] font-bold bg-blue-100 text-[#0071e3] inline-block mb-3">CHECKLIST SAV</div>
            <h3 class="text-base font-bold text-slate-900 mb-1">Checklist Corporativo Mantris</h3>
            <p class="text-xs text-slate-600 leading-relaxed">
              Motor de auditoria visual por IA para inspeção estrutural de clínicas credenciadas (alvenaria, riscos, ventilação e ergonomia) com laudo PDF direto no WhatsApp.
            </p>
          </div>
          <div class="mt-4 pt-3 border-t border-slate-100 text-[11px] font-semibold text-emerald-600">
            Monetização por usuário ativo
          </div>
        </div>

        <div class="p-5 bg-white rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div>
            <div class="px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 inline-block mb-3">RESOLUÇÃO PRÉVIA</div>
            <h3 class="text-base font-bold text-slate-900 mb-1">Conciliação Trabalhista Prévia</h3>
            <p class="text-xs text-slate-600 leading-relaxed">
              Portal com IA interativa inspirado no case Vivara para conciliação preventiva de acordos antes de litígios judiciais para grandes clientes corporativos.
            </p>
          </div>
          <div class="mt-4 pt-3 border-t border-slate-100 text-[11px] font-semibold text-amber-700">
            Foco em clientes de 5k a 10k colaboradores
          </div>
        </div>
      </div>
    </section>

    <!-- SLIDE 10: CONCLUSÃO & CELEBRAÇÃO -->
    <section class="slide flex-col items-center justify-center text-center py-6 sm:py-12" data-notes="[FECHAMENTO DA REUNIÃO — 2 min]

1. FORMALIZAÇÃO DO ACEITE DA SPRINT 5:
'Leonardo, podemos considerar a Sprint 5 oficialmente aceita e homologada por você?'

2. ENVIO IMEDIATO DO LAUDO:
'Estou te encaminhando agora mesmo no WhatsApp o Relatório Executivo Oficial em PDF com todo o gráfico Burndown e o parecer técnico assinado.'

3. PRÓXIMO ENCONTRO:
'Combinamos o treinamento dos 9 operadores para [Quarta/Quinta-feira] e fazemos a virada oficial de chave. Parabéns pela decisão de construir uma infraestrutura própria e soberana para a VitaCare!'">

      <div class="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center font-bold text-2xl mb-4 mx-auto shadow-xs">
        ✓
      </div>

      <h2 class="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
        Entrega da Sprint 05 Concluída com Sucesso
      </h2>
      <p class="text-slate-600 mt-3 text-sm sm:text-base max-w-xl mx-auto leading-relaxed">
        A Nuvem Soberana da VitaCare atinge maturidade operacional crítica, blindagem LGPD integral e ritmo adiantado de engenharia.
      </p>

      <div class="mt-8 p-6 bg-white rounded-2xl border border-slate-200 shadow-xs max-w-md w-full text-left space-y-3">
        <div class="flex items-center justify-between text-xs">
          <span class="text-slate-500 font-semibold">STATUS DO CONTRATO:</span>
          <span class="font-bold text-emerald-600">83.3% CONCLUÍDO</span>
        </div>
        <div class="flex items-center justify-between text-xs">
          <span class="text-slate-500 font-semibold">ANTECEDÊNCIA:</span>
          <span class="font-bold text-[#0071e3]">+4 DIAS FRENTE À META</span>
        </div>
        <div class="flex items-center justify-between text-xs">
          <span class="text-slate-500 font-semibold">PRÓXIMO COMPROMISSO:</span>
          <span class="font-bold text-amber-600">Treinamento dos 9 Operadores</span>
        </div>
      </div>

      <div class="mt-8 flex items-center gap-3">
        <a href="https://shinkosos.com.br/vitacare/" target="_blank" class="px-5 py-2.5 rounded-xl bg-[#0071e3] hover:bg-[#005bb5] text-white font-bold text-xs shadow-xs transition-all flex items-center gap-2">
          <span>Abrir Sistema em Produção</span>
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"></path></svg>
        </a>
      </div>
    </section>

  </main>

  <!-- PAINEL FLUTUANTE DE NOTAS DO APRESENTADOR (SPEAKER NOTES) -->
  <aside id="speaker-notes-panel" class="hidden fixed bottom-14 right-6 w-96 max-w-[calc(100vw-3rem)] bg-white/95 backdrop-blur-xl border border-amber-200 shadow-xl rounded-2xl p-4 z-50 animate-fadeIn">
    <div class="flex items-center justify-between pb-2 mb-2 border-b border-amber-100">
      <div class="flex items-center gap-2">
        <span class="w-2 h-2 rounded-full bg-amber-500"></span>
        <strong class="text-xs font-bold text-amber-900 tracking-tight">Roteiro de Fala — Pedro Borba</strong>
      </div>
      <button onclick="toggleSpeakerNotes()" class="text-slate-400 hover:text-slate-700 text-xs font-bold p-1">✕</button>
    </div>
    <div id="speaker-notes-content" class="text-xs text-slate-700 leading-relaxed font-sans max-h-64 overflow-y-auto custom-scroll pr-1 font-normal">
      <!-- Injetado dinamicamente -->
    </div>
    <div class="mt-2.5 pt-2 border-t border-slate-200/70 flex items-center justify-between text-[10px] text-slate-500">
      <span>Atalhos: [← / →] Navegar • [N] Roteiro • [F] Tela cheia</span>
    </div>
  </aside>

  <!-- FOOTER -->
  <footer class="bg-white/90 backdrop-blur-md border-t border-slate-200/80 px-6 py-2.5 flex items-center justify-between text-xs text-slate-500">
    <div class="flex items-center gap-3">
      <strong class="text-slate-800 font-semibold">VitaCare Ocupacional</strong>
      <span>•</span>
      <span>Engenharia Soberana por <strong class="text-slate-800 font-semibold">Shinkō Systems</strong></span>
    </div>
    <div class="hidden sm:flex items-center gap-4 text-[11px]">
      <span class="flex items-center gap-1">
        <kbd class="px-1.5 py-0.5 bg-slate-100 border border-slate-300 rounded font-mono text-[10px]">←</kbd>
        <kbd class="px-1.5 py-0.5 bg-slate-100 border border-slate-300 rounded font-mono text-[10px]">→</kbd> Navegar
      </span>
      <span class="flex items-center gap-1">
        <kbd class="px-1.5 py-0.5 bg-slate-100 border border-slate-300 rounded font-mono text-[10px]">N</kbd> Roteiro de Fala
      </span>
      <span class="flex items-center gap-1">
        <kbd class="px-1.5 py-0.5 bg-slate-100 border border-slate-300 rounded font-mono text-[10px]">F</kbd> Tela Cheia
      </span>
    </div>
  </footer>

  <!-- SCRIPT DE NAVEGAÇÃO -->
  <script>
    let currentSlide = 1;
    const slides = document.querySelectorAll('.slide');
    const totalSlides = slides.length;
    const currentNumEl = document.getElementById('current-slide-num');
    const totalNumEl = document.getElementById('total-slides-num');
    const progressBar = document.getElementById('progress-bar');
    const notesContent = document.getElementById('speaker-notes-content');
    const notesPanel = document.getElementById('speaker-notes-panel');

    totalNumEl.textContent = totalSlides;

    function updateSlide() {{
      slides.forEach((slide, index) => {{
        if (index + 1 === currentSlide) {{
          slide.classList.add('active');
          const notes = slide.getAttribute('data-notes') || 'Sem notas para este slide.';
          notesContent.innerHTML = notes.replace(/\\n/g, '<br/>');
        }} else {{
          slide.classList.remove('active');
        }}
      }});

      currentNumEl.textContent = currentSlide;
      const progressPercent = (currentSlide / totalSlides) * 100;
      progressBar.style.width = progressPercent + '%';
    }}

    function nextSlide() {{
      if (currentSlide < totalSlides) {{
        currentSlide++;
        updateSlide();
      }}
    }}

    function prevSlide() {{
      if (currentSlide > 1) {{
        currentSlide--;
        updateSlide();
      }}
    }}

    function goToSlide(n) {{
      if (n >= 1 && n <= totalSlides) {{
        currentSlide = n;
        updateSlide();
      }}
    }}

    function toggleSpeakerNotes() {{
      notesPanel.classList.toggle('hidden');
    }}

    function toggleFullscreen() {{
      if (!document.fullscreenElement) {{
        document.documentElement.requestFullscreen().catch(err => {{
          console.error(err);
        }});
      }} else {{
        if (document.exitFullscreen) {{
          document.exitFullscreen();
        }}
      }}
    }}

    window.addEventListener('keydown', (e) => {{
      if (e.key === 'ArrowRight' || e.key === ' ') {{
        e.preventDefault();
        nextSlide();
      }} else if (e.key === 'ArrowLeft') {{
        e.preventDefault();
        prevSlide();
      }} else if (e.key.toLowerCase() === 'n') {{
        toggleSpeakerNotes();
      }} else if (e.key.toLowerCase() === 'f') {{
        toggleFullscreen();
      }}
    }});

    updateSlide();
  </script>
</body>
</html>
"""

# Salva no dist local
local_dist = os.path.join(BASE_DIR, "dist")
os.makedirs(local_dist, exist_ok=True)
local_file = os.path.join(local_dist, "2026-11-10-1200 - APRESENTACAO - VitaCare-Homologacao-e-Roteiro-Reuniao.html")

with open(local_file, "w", encoding="utf-8") as f:
    f.write(html_content)

print(f"✅ Apresentação gerada localmente em: {local_file} ({os.path.getsize(local_file)} bytes)")

# Sincroniza no iCloud Drive Oficial Shinkō
icloud_dir = "/Users/pedroborba/Library/Mobile Documents/com~apple~CloudDocs/Shinkō/Relatórios/VitaCare"
os.makedirs(icloud_dir, exist_ok=True)
icloud_file = os.path.join(icloud_dir, "2026-11-10-1200 - APRESENTACAO - VitaCare-Homologacao-e-Roteiro-Reuniao.html")

with open(icloud_file, "w", encoding="utf-8") as f:
    f.write(html_content)

print(f"✅ Apresentação sincronizada no iCloud Drive: {icloud_file}")
