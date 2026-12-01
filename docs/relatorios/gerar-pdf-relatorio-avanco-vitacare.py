#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Gerador de Relatório Executivo de Avanço e Gráfico Burndown 2D — VitaCare Ocupacional
Desenvolvido por Shinkō Systems • Laboratório de IA
Liderança Técnica: Pedro Borba (peboorba@gmail.com)
Cliente: Leonardo Matos (Diretor Geral VitaCare Gestão em Saúde)
Data: 06/11/2026
Conformidade Estrita com ADR 2026-11-06 (Cores do Cliente, Zero Sobreposição e Prints Reais Autenticados)
"""

import os
import shutil
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

# Registrar fontes TrueType com suporte Unicode nativo (macron ō)
FONT_DIR = "/System/Library/Fonts/Supplemental"
ARIAL_TTF = os.path.join(FONT_DIR, "Arial.ttf")
ARIAL_BOLD_TTF = os.path.join(FONT_DIR, "Arial Bold.ttf")
ARIAL_ITALIC_TTF = os.path.join(FONT_DIR, "Arial Italic.ttf")

if os.path.exists(ARIAL_TTF) and os.path.exists(ARIAL_BOLD_TTF):
    pdfmetrics.registerFont(TTFont("ArialUnicode", ARIAL_TTF))
    pdfmetrics.registerFont(TTFont("ArialUnicode-Bold", ARIAL_BOLD_TTF))
    if os.path.exists(ARIAL_ITALIC_TTF):
        pdfmetrics.registerFont(TTFont("ArialUnicode-Italic", ARIAL_ITALIC_TTF))
        FONT_ITALIC = "ArialUnicode-Italic"
    else:
        FONT_ITALIC = "ArialUnicode"
    FONT_NORM = "ArialUnicode"
    FONT_BOLD = "ArialUnicode-Bold"
else:
    FONT_NORM = "Helvetica"
    FONT_BOLD = "Helvetica-Bold"
    FONT_ITALIC = "Helvetica-Oblique"

# Paleta Harmonizada: VitaCare Ocupacional + Shinkō Systems (Apple Light Executive)
DARK_SLATE = colors.HexColor("#0f172a")     # Slate 900
DARK_HEADER = colors.HexColor("#1e293b")    # Slate 800
TEXT_MUTED = colors.HexColor("#64748b")     # Slate 500
BG_PAGE = colors.HexColor("#ffffff")        # Canvas Branco Apple
BG_CARD = colors.HexColor("#f8fafc")        # Card sutil #f8fafc
BG_CARD_LIGHT = colors.HexColor("#f1f5f9")  # Cinza leve de apoio
BORDER_SUBTLE = colors.HexColor("#e2e8f0")  # Linhas divisórias suaves
BORDER_CARD = colors.HexColor("#cbd5e1")    # Borda de cartões

# Cores da Marca do Cliente: VitaCare Ocupacional
BLUE_VITACARE = colors.HexColor("#0071e3")  # Azul Médico VitaCare
CYAN_VITACARE = colors.HexColor("#00a8cc")  # Ciano Oficial VitaCare
DARK_VITACARE = colors.HexColor("#0a192f")  # Azul Noturno VitaCare

# Cores da Shinkō Systems
AMBER_SHINKO = colors.HexColor("#f59e0b")   # Âmbar Primário Shinkō
AMBER_DARK = colors.HexColor("#d97706")     # Âmbar Dourado Escuro Shinkō
SUCCESS_GREEN = colors.HexColor("#10b981")  # Verde de Status e Conclusão

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ASSETS_DIR = os.path.join(BASE_DIR, "assets")

def draw_header_footer(c, page_num, total_pages, page_title):
    width, height = A4
    
    # Faixa decorativa superior híbrida: Âmbar Shinkō (esquerda) + Azul VitaCare (direita)
    c.setFillColor(AMBER_SHINKO)
    c.rect(0, height - 6, width * 0.5, 6, fill=1, stroke=0)
    c.setFillColor(BLUE_VITACARE)
    c.rect(width * 0.5, height - 6, width * 0.5, 6, fill=1, stroke=0)
    
    # Cabeçalho Principal (White / Frosted Glass Look)
    c.setFillColor(colors.HexColor("#fbfcfd"))
    c.rect(0, height - 76, width, 70, fill=1, stroke=0)
    c.setStrokeColor(BORDER_SUBTLE)
    c.setLineWidth(1)
    c.line(0, height - 76, width, height - 76)
    
    # Logotipo Shinkō (Esquerda)
    logo_shinko = os.path.join(ASSETS_DIR, "logo_shinko.jpg")
    if os.path.exists(logo_shinko):
        c.drawImage(logo_shinko, 36, height - 68, width=38, height=48, preserveAspectRatio=True, mask='auto')
    
    # Textos Cabeçalho Esquerda (Zona restrita: X = 82 até X = 320)
    c.setFont(FONT_BOLD, 10.5)
    c.setFillColor(DARK_SLATE)
    c.drawString(82, height - 32, "SHINKŌ SYSTEMS")
    c.setFont(FONT_NORM, 7)
    c.setFillColor(TEXT_MUTED)
    c.drawString(82, height - 44, "Engenharia de Software Soberano & SOS Cockpit")
    c.setFont(FONT_BOLD, 7.5)
    c.setFillColor(CYAN_VITACARE)
    c.drawString(82, height - 56, "CLIENTE: VITACARE GESTÃO EM SAÚDE OCUPACIONAL")
    c.setFont(FONT_BOLD, 7)
    c.setFillColor(AMBER_DARK)
    c.drawString(82, height - 68, f"RELATÓRIO: {page_title.upper()}")
    
    # Logotipo VitaCare (Direita: X = width - 130 até width - 36)
    logo_vita = os.path.join(ASSETS_DIR, "logo_vitacare.jpg")
    if os.path.exists(logo_vita):
        c.drawImage(logo_vita, width - 130, height - 66, width=94, height=46, preserveAspectRatio=True, mask='auto')
    
    # Metadados no Header (Zona Central-Direita: X = 330 até X = width - 145)
    # Totalmente desacoplado do título da esquerda para ZERO sobreposição!
    c.setFont(FONT_BOLD, 7)
    c.setFillColor(DARK_SLATE)
    c.drawRightString(width - 142, height - 34, "DATA DE EMISSÃO: 06/11/2026")
    c.setFont(FONT_BOLD, 7)
    c.setFillColor(BLUE_VITACARE)
    c.drawRightString(width - 142, height - 46, "AVANÇO GLOBAL: 83.3% CONCLUÍDO")
    c.setFont(FONT_BOLD, 7)
    c.setFillColor(SUCCESS_GREEN)
    c.drawRightString(width - 142, height - 58, "STATUS: ADIANTADO (-4 DIAS)")
    c.setFont(FONT_NORM, 6.5)
    c.setFillColor(TEXT_MUTED)
    c.drawRightString(width - 142, height - 70, "USUÁRIO: peboorba@gmail.com")

    # Rodapé Institucional
    c.setFillColor(colors.HexColor("#f8fafc"))
    c.rect(0, 0, width, 30, fill=1, stroke=0)
    c.setStrokeColor(BORDER_SUBTLE)
    c.setLineWidth(1)
    c.line(0, 30, width, 30)
    
    c.setFont(FONT_NORM, 7)
    c.setFillColor(TEXT_MUTED)
    c.drawString(36, 11, "VitaCare Ocupacional • Shinkō Systems • Documento Oficial de Engenharia • Zero Mock Data")
    c.setFont(FONT_BOLD, 7.5)
    c.setFillColor(AMBER_DARK)
    c.drawRightString(width - 36, 11, f"Página {page_num} de {total_pages}")


def draw_burndown_chart(c, gx, gy, gw, gh):
    """
    Desenha o gráfico Burndown 2D Vetorial sem nenhuma sobreposição tipográfica:
    - Barra de Legenda isolada no topo
    - Eixo Y com margem segura para títulos
    - Eixo X com margem segura para etiquetas e título
    """
    # 1. Card Container com acabamento Apple HIG
    c.setFillColor(colors.HexColor("#fbfcfd"))
    c.setStrokeColor(BORDER_SUBTLE)
    c.setLineWidth(1)
    c.roundRect(gx, gy, gw, gh, 8, fill=1, stroke=1)
    
    # 2. Barra de Legenda Isolada no Topo do Card (Y = gy + gh - 18)
    # Totalmente separada das linhas e eixos
    c.setFillColor(colors.HexColor("#f1f5f9"))
    c.rect(gx + 1, gy + gh - 22, gw - 2, 21, fill=1, stroke=0)
    c.setStrokeColor(BORDER_SUBTLE)
    c.setLineWidth(0.8)
    c.line(gx + 1, gy + gh - 22, gx + gw - 1, gy + gh - 22)
    
    # Legenda 1: Linha Ideal
    lx1 = gx + 25
    ly = gy + gh - 12
    c.setStrokeColor(colors.HexColor("#64748b"))
    c.setLineWidth(1.6)
    c.setDash(4, 3)
    c.line(lx1, ly, lx1 + 18, ly)
    c.setDash()
    c.setFont(FONT_NORM, 7)
    c.setFillColor(DARK_SLATE)
    c.drawString(lx1 + 24, ly - 2.5, "Linha Ideal Contratual (15/Nov)")
    
    # Legenda 2: Real Realizado
    lx2 = lx1 + 170
    c.setStrokeColor(BLUE_VITACARE)
    c.setLineWidth(2)
    c.line(lx2, ly, lx2 + 18, ly)
    c.setFillColor(AMBER_SHINKO)
    c.circle(lx2 + 9, ly, 2.5, fill=1, stroke=0)
    c.setFont(FONT_BOLD, 7)
    c.setFillColor(DARK_SLATE)
    c.drawString(lx2 + 24, ly - 2.5, "Real Realizado (Sprints 1 a 5)")
    
    # Legenda 3: Projeção Antecipada
    lx3 = lx2 + 170
    c.setStrokeColor(SUCCESS_GREEN)
    c.setLineWidth(1.6)
    c.setDash(3, 2)
    c.line(lx3, ly, lx3 + 18, ly)
    c.setDash()
    c.setFont(FONT_BOLD, 7)
    c.setFillColor(SUCCESS_GREEN)
    c.drawString(lx3 + 24, ly - 2.5, "Nova Meta: 09/Nov (-6 dias)")

    # 3. Geometria dos Eixos Internos
    ox = gx + 50         # Margem esquerda confortável para os números do Eixo Y
    oy = gy + 32         # Margem inferior confortável para as datas e título do Eixo X
    aw = gw - 78         # Largura útil
    ah = gh - 66         # Altura útil (abaixo da barra de legendas)
    
    # Eixo Y e Eixo X principais
    c.setStrokeColor(colors.HexColor("#94a3b8"))
    c.setLineWidth(1.2)
    c.line(ox, oy, ox, oy + ah)      # Eixo Y
    c.line(ox, oy, ox + aw, oy)      # Eixo X
    
    # Rótulo Superior do Eixo Y (Posicionado à esquerda, sem tocar nas legendas)
    c.setFont(FONT_BOLD, 6.5)
    c.setFillColor(DARK_HEADER)
    c.drawString(gx + 12, oy + ah + 4, "Sprints a Fazer")
    
    # Grid Horizontal (Valores 6, 5, 4, 3, 2, 1, 0)
    for val in range(0, 7):
        y_pos = oy + (val / 6.0) * ah
        c.setStrokeColor(colors.HexColor("#f1f5f9"))
        c.setLineWidth(0.8)
        c.line(ox, y_pos, ox + aw, y_pos)
        
        c.setFont(FONT_NORM, 6.5)
        c.setFillColor(TEXT_MUTED)
        c.drawRightString(ox - 6, y_pos - 2.5, f"{val} Sp")
        
        # Tique no eixo Y
        c.setStrokeColor(colors.HexColor("#94a3b8"))
        c.setLineWidth(1)
        c.line(ox - 3, y_pos, ox, y_pos)
    
    # Pontos do Eixo X: (Sprint, Data, Fração X)
    pontos_x = [
        ("S0", "20/Out", 0.00),
        ("S1", "24/Out", 0.16),
        ("S2", "28/Out", 0.33),
        ("S3", "31/Out", 0.50),
        ("S4", "03/Nov", 0.67),
        ("S5 (Hoje)", "06/Nov", 0.83),
        ("S6 (Final)", "15/Nov", 1.00)
    ]
    
    for sp_name, dt_label, fx in pontos_x:
        x_pos = ox + fx * aw
        
        # Linha de grade vertical
        c.setStrokeColor(colors.HexColor("#f8fafc"))
        c.setLineWidth(0.6)
        c.line(x_pos, oy, x_pos, oy + ah)
        
        # Tique no eixo X
        c.setStrokeColor(colors.HexColor("#94a3b8"))
        c.setLineWidth(1)
        c.line(x_pos, oy - 3, x_pos, oy)
        
        # Label da Sprint
        c.setFont(FONT_BOLD, 6.5)
        c.setFillColor(DARK_SLATE)
        c.drawCentredString(x_pos, oy - 11, sp_name)
        
        # Data
        c.setFont(FONT_NORM, 5.5)
        c.setFillColor(TEXT_MUTED)
        c.drawCentredString(x_pos, oy - 19, dt_label)
        
    # Título do Eixo X (Centralizado, na linha inferior segura Y = oy - 27)
    c.setFont(FONT_BOLD, 6.5)
    c.setFillColor(DARK_HEADER)
    c.drawCentredString(ox + aw * 0.5, oy - 28, "Linha do Tempo das Sprints (Outubro a Novembro de 2026)")
    
    # -------------------------------------------------------------
    # 4. LINHA IDEAL (Decaimento linear constante planejado de 6 a 0)
    # -------------------------------------------------------------
    c.setStrokeColor(colors.HexColor("#64748b"))
    c.setLineWidth(1.5)
    c.setDash(5, 3)
    c.line(ox, oy + ah, ox + aw, oy)
    c.setDash()
    
    # -------------------------------------------------------------
    # 5. LINHA REAL REALIZADA (Queima acelerada com antecipação)
    # S0: 6 | S1: 5 | S2: 4 | S3: 3 | S4: 2 | S5: 1 restante (83.3% entregue!)
    # -------------------------------------------------------------
    coords_reais = [
        (ox + 0.00 * aw, oy + (6.0 / 6.0) * ah),
        (ox + 0.16 * aw, oy + (5.0 / 6.0) * ah),
        (ox + 0.33 * aw, oy + (4.0 / 6.0) * ah),
        (ox + 0.50 * aw, oy + (3.0 / 6.0) * ah),
        (ox + 0.67 * aw, oy + (2.0 / 6.0) * ah),
        (ox + 0.83 * aw, oy + (1.0 / 6.0) * ah), # Hoje: Sprint 5 concluída!
    ]
    
    # Sombra da linha real para efeito de profundidade Apple
    c.setStrokeColor(colors.HexColor("#bfdbfe"))
    c.setLineWidth(4)
    for i in range(len(coords_reais) - 1):
        c.line(coords_reais[i][0], coords_reais[i][1], coords_reais[i+1][0], coords_reais[i+1][1])
        
    # Linha real sólida Azul VitaCare
    c.setStrokeColor(BLUE_VITACARE)
    c.setLineWidth(2.2)
    for i in range(len(coords_reais) - 1):
        c.line(coords_reais[i][0], coords_reais[i][1], coords_reais[i+1][0], coords_reais[i+1][1])
        
    # Projeção estimada para a Sprint 6 (Linha pontilhada verde antecipada para 09/Nov)
    c.setStrokeColor(SUCCESS_GREEN)
    c.setLineWidth(2)
    c.setDash(4, 2)
    p_hoje = coords_reais[-1]
    p_final = (ox + 0.90 * aw, oy) # 09/Nov (antes de 1.00 que é 15/Nov)
    c.line(p_hoje[0], p_hoje[1], p_final[0], p_final[1])
    c.setDash()
    
    # Marcadores circulares em cada marco real
    for idx, (px, py) in enumerate(coords_reais):
        c.setFillColor(colors.HexColor("#ffffff"))
        c.setStrokeColor(BLUE_VITACARE)
        c.setLineWidth(2)
        c.circle(px, py, 4, fill=1, stroke=1)
        c.setFillColor(AMBER_SHINKO)
        c.circle(px, py, 2, fill=1, stroke=0)
        
    # Marcador final projetado de Go-Live
    c.setFillColor(colors.HexColor("#ffffff"))
    c.setStrokeColor(SUCCESS_GREEN)
    c.setLineWidth(2)
    c.circle(p_final[0], p_final[1], 4.5, fill=1, stroke=1)
    c.setFillColor(SUCCESS_GREEN)
    c.circle(p_final[0], p_final[1], 2.2, fill=1, stroke=0)
    
    # Tag de Conclusão Antecipada (Posicionada com respiro)
    c.setFont(FONT_BOLD, 6.5)
    c.setFillColor(SUCCESS_GREEN)
    c.drawRightString(p_final[0] + 32, p_final[1] + 14, "Go-Live: 09/Nov (-6d)")


def gerar_relatorio_pdf():
    output_filename = "2026-11-06-1700 - BURNDOWN - Relatorio-Executivo-Avanco-e-Burndown-VitaCare.pdf"
    
    # Destino 1: iCloud Drive Oficial Shinkō
    icloud_dir = "/Users/pedroborba/Library/Mobile Documents/com~apple~CloudDocs/Shinkō/Relatórios/VitaCare"
    os.makedirs(icloud_dir, exist_ok=True)
    icloud_path = os.path.join(icloud_dir, output_filename)
    
    # Destino 2: Repositório Local VitaCare
    local_dir = os.path.join(BASE_DIR, "dist")
    os.makedirs(local_dir, exist_ok=True)
    local_path = os.path.join(local_dir, output_filename)

    c = canvas.Canvas(local_path, pagesize=A4)
    width, height = A4
    total_pages = 3

    # =========================================================================
    # PÁGINA 1: AVANÇO GERAL, BURNDOWN 2D & CRONOGRAMA RECALCULADO
    # =========================================================================
    draw_header_footer(c, 1, total_pages, "Avanço Geral, Burndown 2D & Sprints")
    
    # Banner Destaque: Avanço Geral 83.3% (Geometria calibrada para ZERO vazamento)
    bx, by, bw, bh = 36, height - 168, width - 72, 84
    c.setFillColor(colors.HexColor("#fefbf6"))
    c.setStrokeColor(AMBER_SHINKO)
    c.setLineWidth(1.4)
    c.roundRect(bx, by, bw, bh, 8, fill=1, stroke=1)
    
    # Box Esquerda: Avanço Porcentual
    c.setFont(FONT_BOLD, 8)
    c.setFillColor(AMBER_DARK)
    c.drawString(bx + 14, by + bh - 18, "AVANÇO GERAL DO PROJETO VITACARE")
    
    c.setFont(FONT_BOLD, 32)
    c.setFillColor(SUCCESS_GREEN)
    c.drawString(bx + 14, by + bh - 54, "83.3%")
    
    c.setFont(FONT_BOLD, 9)
    c.drawString(bx + 126, by + bh - 40, "CONCLUÍDO & HOMOLOGADO")
    
    c.setFont(FONT_NORM, 7)
    c.setFillColor(TEXT_MUTED)
    c.drawString(bx + 14, by + 12, "5 de 6 Sprints Oficiais Entregues • 2 Sessões Conectadas")
    
    # Divisor Vertical no Banner
    c.setStrokeColor(BORDER_SUBTLE)
    c.setLineWidth(1)
    c.line(bx + 250, by + 10, bx + 250, by + bh - 10)
    
    # Box Direita: Ritmo de Queima e Antecipação (Tipografia precisa sem estourar margem)
    c.setFont(FONT_BOLD, 8)
    c.setFillColor(DARK_SLATE)
    c.drawString(bx + 262, by + bh - 18, "MÉTRICAS DE VELOCIDADE & BURNDOWN RATE")
    
    c.setFont(FONT_NORM, 7)
    c.setFillColor(DARK_HEADER)
    c.drawString(bx + 262, by + bh - 33, "• Velocidade Atual: 1.25 sprints entregues por semana de engenharia.")
    c.drawString(bx + 262, by + bh - 46, "• Desvio em Relação ao Prazo Contratual: +4 dias adiantado frente à meta.")
    c.drawString(bx + 262, by + bh - 59, "• Previsão Contratual Original: 15 de Novembro de 2026")
    
    c.setFont(FONT_BOLD, 7.5)
    c.setFillColor(SUCCESS_GREEN)
    c.drawString(bx + 262, by + 12, "• NOVA DATA ESTIMADA DE ENTREGA: 09/11/2026 (-6 DIAS)")

    # Seção 1: Gráfico Burndown
    c.setFont(FONT_BOLD, 9)
    c.setFillColor(DARK_SLATE)
    c.drawString(36, height - 182, "1. GRÁFICO BURNDOWN 2D — RITMO DE QUEIMA DE ESCOPO VS LINHA IDEAL")
    
    # Desenho do Gráfico Burndown (Zero Sobreposição)
    draw_burndown_chart(c, 36, height - 370, width - 72, 175)

    # Seção 2: Tabela Executiva de Sprints
    c.setFont(FONT_BOLD, 9)
    c.setFillColor(DARK_SLATE)
    c.drawString(36, height - 388, "2. MATRIZ DE STATUS POR SPRINT — CICLO DE VIDA DO CONTRATO")

    # Cabeçalho da Tabela
    tx = 36
    ty = height - 408
    tw = width - 72
    th = 18
    
    c.setFillColor(DARK_HEADER)
    c.rect(tx, ty, tw, th, fill=1, stroke=0)
    
    c.setFont(FONT_BOLD, 7)
    c.setFillColor(colors.white)
    c.drawString(tx + 8, ty + 5, "SPRINT")
    c.drawString(tx + 56, ty + 5, "TEMA & ESCOPO ENTREGUE")
    c.drawString(tx + 300, ty + 5, "PERÍODO REAL")
    c.drawString(tx + 375, ty + 5, "STATUS HOMOLOGADO")
    c.drawRightString(tx + tw - 8, ty + 5, "RITMO")

    # Linhas da Tabela
    sprints_data = [
        ("Sprint 01", "Fundação Soberana, VPS 179.198.125.140, PostgreSQL 16 & WAHA", "20/10 a 23/10", "100% HOMOLOGADA", "No Prazo", SUCCESS_GREEN),
        ("Sprint 02", "Gestão de Clientes, Contratos e Base Canônica Contas a Receber", "24/10 a 27/10", "100% HOMOLOGADA", "No Prazo", SUCCESS_GREEN),
        ("Sprint 03", "Portal do Cliente RH, Colaboradores & Motor de Solicitação ASO", "28/10 a 31/10", "100% HOMOLOGADA", "Adiantada", SUCCESS_GREEN),
        ("Sprint 04", "Motor de Inteligência de Vencimentos PCMSO/PGR & CRM Proativo", "01/11 a 03/11", "100% HOMOLOGADA", "Adiantada", SUCCESS_GREEN),
        ("Sprint 05", "Central Multiatendente WhatsApp Tri-Canal, Transcoder & Webhook Hub", "04/11 a 06/11", "100% HOMOLOGADA", "Adiantada", SUCCESS_GREEN),
        ("Sprint 06", "Conexão Time Técnico, Conector Microsoft Outlook & Go-Live Final", "07/11 a 09/11", "EM ANDAMENTO (80%)", "Meta 09/11", AMBER_SHINKO)
    ]
    
    row_y = ty
    for idx, (sp_num, sp_tema, sp_periodo, sp_status, sp_vel, status_color) in enumerate(sprints_data):
        row_y -= 26
        bg_row = colors.HexColor("#ffffff") if idx % 2 == 0 else colors.HexColor("#f8fafc")
        c.setFillColor(bg_row)
        c.rect(tx, row_y, tw, 26, fill=1, stroke=0)
        c.setStrokeColor(BORDER_SUBTLE)
        c.setLineWidth(0.6)
        c.line(tx, row_y, tx + tw, row_y)
        
        # Sprint Tag
        c.setFont(FONT_BOLD, 7)
        c.setFillColor(DARK_SLATE)
        c.drawString(tx + 8, row_y + 10, sp_num)
        
        # Tema
        c.setFont(FONT_NORM, 7)
        c.setFillColor(DARK_HEADER)
        c.drawString(tx + 56, row_y + 10, sp_tema)
        
        # Período
        c.setFont(FONT_NORM, 6.5)
        c.setFillColor(TEXT_MUTED)
        c.drawString(tx + 300, row_y + 10, sp_periodo)
        
        # Status Badge
        c.setFont(FONT_BOLD, 6.5)
        c.setFillColor(status_color)
        c.drawString(tx + 375, row_y + 10, sp_status)
        
        # Velocidade
        c.setFont(FONT_BOLD, 6.5)
        c.setFillColor(DARK_SLATE)
        c.drawRightString(tx + tw - 8, row_y + 10, sp_vel)
        
    c.line(tx, row_y, tx + tw, row_y)

    # Box de Destaque Executivo no Rodapé da Página 1
    c.setFillColor(colors.HexColor("#eff6ff"))
    c.setStrokeColor(colors.HexColor("#bfdbfe"))
    c.setLineWidth(1)
    c.roundRect(tx, 40, tw, 74, 6, fill=1, stroke=1)
    
    c.setFont(FONT_BOLD, 7.5)
    c.setFillColor(BLUE_VITACARE)
    c.drawString(tx + 12, 100, "PARECER TÉCNICO EXECUTIVO — CHIEF ARCHITECT (PEDRO BORBA)")
    
    c.setFont(FONT_NORM, 6.8)
    c.setFillColor(DARK_SLATE)
    c.drawString(tx + 12, 87, "• O projeto VitaCare atingiu maturidade operacional crítica com a estabilização da Sprint 5.")
    c.drawString(tx + 12, 75, "• A infraestrutura soberana própria na VPS eliminou custos de terceiros por disparo de mensagens.")
    c.drawString(tx + 12, 63, "• A esteira segue com antecedência de 4 dias frente ao cronograma original pactuado com o Diretor Leonardo Matos.")
    c.drawString(tx + 12, 51, "• Próxima etapa imediata: ativação do Time Técnico e integração com a agenda Microsoft Outlook.")

    c.showPage()

    # =========================================================================
    # PÁGINA 2: EVIDÊNCIAS DE SPRINT 1 A 4 COM PRINTS REAIS AUTENTICADOS
    # =========================================================================
    draw_header_footer(c, 2, total_pages, "Evidências de Produção — Sprints 1 a 4")

    c.setFont(FONT_BOLD, 9)
    c.setFillColor(DARK_SLATE)
    c.drawString(36, height - 90, "3. GESTÃO CANÔNICA DE CLIENTES & CONTRATOS REAIS (SPRINT 2)")

    # Print 1: Empresas & Clientes (Capturado com peboorba@gmail.com)
    p1_x = 36
    p1_y = height - 285
    p1_w = width - 72
    p1_h = 185
    
    c.setFillColor(BG_CARD)
    c.setStrokeColor(BORDER_SUBTLE)
    c.setLineWidth(1)
    c.roundRect(p1_x, p1_y, p1_w, p1_h, 6, fill=1, stroke=1)

    print_clientes = os.path.join(ASSETS_DIR, "print_empresas_clientes.jpg")
    if os.path.exists(print_clientes):
        c.drawImage(print_clientes, p1_x + 6, p1_y + 6, width=p1_w - 12, height=p1_h - 12, preserveAspectRatio=True, mask='auto')

    c.setFont(FONT_BOLD, 6.5)
    c.setFillColor(TEXT_MUTED)
    c.drawRightString(p1_x + p1_w - 8, p1_y - 10, "Figura 1: Módulo Empresas & Clientes — Busca integrada, consulta BrasilAPI e ordenação canônica dos 19 contratos reais.")

    # Box Explicativo Sprint 1 & 2
    b2_x = 36
    b2_y = height - 400
    b2_w = width - 72
    b2_h = 95
    
    c.setFillColor(colors.HexColor("#f8fafc"))
    c.setStrokeColor(BORDER_SUBTLE)
    c.setLineWidth(1)
    c.roundRect(b2_x, b2_y, b2_w, b2_h, 6, fill=1, stroke=1)

    c.setFont(FONT_BOLD, 7.5)
    c.setFillColor(DARK_SLATE)
    c.drawString(b2_x + 12, b2_y + b2_h - 15, "ENTREGAS ESTRUTURADAS NAS SPRINTS 1 E 2:")

    c.setFont(FONT_NORM, 6.8)
    c.setFillColor(DARK_HEADER)
    c.drawString(b2_x + 12, b2_y + b2_h - 29, "• Contêineres Dedicados em Produção: vitacare-postgres (PG16), vitacare-waha (porta 3011) e vitacare-app (Node.js).")
    c.drawString(b2_x + 12, b2_y + b2_h - 41, "• Isolamento de Rede Soberana: rede vitacare-network isolada do host com zero risco de colisão.")
    c.drawString(b2_x + 12, b2_y + b2_h - 53, "• Gestão Canônica de Clientes: importação dos 19 contratos reais de medicina ocupacional (R$ 12.660,80/mês).")
    c.drawString(b2_x + 12, b2_y + b2_h - 65, "• Validação Instantânea de CNPJ: consulta direta via BrasilAPI com preenchimento automático de razão social e CNAE.")
    c.drawString(b2_x + 12, b2_y + b2_h - 77, "• Alternância de Visão da Diretoria: diretores transitam entre perfis com 1 clique (pode_alternar_visao).")

    # Seção Sprints 3 e 4: Kanban & Motor de IA de Vencimentos
    c.setFont(FONT_BOLD, 9)
    c.setFillColor(DARK_SLATE)
    c.drawString(36, height - 420, "4. DEMANDAS KANBAN & MOTOR DE IA DE VENCIMENTOS SST (SPRINTS 3 E 4)")

    # Print 2: Kanban de Demandas (Capturado com peboorba@gmail.com)
    p2_x = 36
    p2_y = height - 625
    p2_w = width - 72
    p2_h = 195
    
    c.setFillColor(BG_CARD)
    c.setStrokeColor(BORDER_SUBTLE)
    c.setLineWidth(1)
    c.roundRect(p2_x, p2_y, p2_w, p2_h, 6, fill=1, stroke=1)

    print_kanban = os.path.join(ASSETS_DIR, "print_demandas_kanban.jpg")
    if os.path.exists(print_kanban):
        c.drawImage(print_kanban, p2_x + 6, p2_y + 6, width=p2_w - 12, height=p2_h - 12, preserveAspectRatio=True, mask='auto')

    c.setFont(FONT_BOLD, 6.5)
    c.setFillColor(TEXT_MUTED)
    c.drawRightString(p2_x + p2_w - 8, p2_y - 10, "Figura 2: Quadro Kanban de Demandas — Gestão operacional de exames, laudos e tracking de oportunidades geradas pela IA.")

    # Rodapé da Página 2: Resumo de IA de Vencimentos
    c.setFillColor(colors.HexColor("#fffbeb"))
    c.setStrokeColor(colors.HexColor("#fde68a"))
    c.setLineWidth(1)
    c.roundRect(36, 40, width - 72, 74, 6, fill=1, stroke=1)

    c.setFont(FONT_BOLD, 7.5)
    c.setFillColor(AMBER_DARK)
    c.drawString(48, 100, "MOTOR DE AUDITORIA DIÁRIA & DISPARO PREVENTIVO DE VENCIMENTOS (CRON 08h00)")

    c.setFont(FONT_NORM, 6.8)
    c.setFillColor(DARK_SLATE)
    c.drawString(48, 87, "• O script vitacare_cron_vencimentos.py processa a base toda manhã e segmenta empresas em 3 réguas estritas:")
    c.drawString(48, 75, "  1. Régua T-60: Notificação consultiva para RH preparar relação de funcionários para exames periódicos.")
    c.drawString(48, 63, "  2. Régua T-30: Alerta formal de agendamento em clínica para evitar sobrecarga no consultório.")
    c.drawString(48, 51, "  3. Régua T-15: Notificação de urgência legal prevenindo multas e autuações do eSocial (Eventos S-2220 e S-2240).")

    c.showPage()

    # =========================================================================
    # PÁGINA 3: SPRINT 5 (CENTRAL MULTIATENDENTE WHATSAPP) & SPRINT 6
    # =========================================================================
    draw_header_footer(c, 3, total_pages, "Central Multiatendente WhatsApp & Go-Live")

    c.setFont(FONT_BOLD, 9)
    c.setFillColor(DARK_SLATE)
    c.drawString(36, height - 90, "5. CENTRAL MULTIATENDENTE WHATSAPP COM TRANSCODER OPUS 48kHz (SPRINT 5 — HOMOLOGADA)")

    # Print 3: Chat Central Multiatendente (Capturado com peboorba@gmail.com)
    p3_x = 36
    p3_y = height - 440
    p3_w = width - 72
    p3_h = 340
    
    c.setFillColor(BG_CARD)
    c.setStrokeColor(BORDER_SUBTLE)
    c.setLineWidth(1)
    c.roundRect(p3_x, p3_y, p3_w, p3_h, 6, fill=1, stroke=1)

    print_chat = os.path.join(ASSETS_DIR, "print_chat_multiatendente.jpg")
    if os.path.exists(print_chat):
        c.drawImage(print_chat, p3_x + 6, p3_y + 6, width=p3_w - 12, height=p3_h - 12, preserveAspectRatio=True, mask='auto')

    c.setFont(FONT_BOLD, 6.5)
    c.setFillColor(TEXT_MUTED)
    c.drawRightString(p3_x + p3_w - 8, p3_y - 10, "Figura 3: Central Multiatendente em Produção — Mensagens em tempo real, Player de Áudio Oficial, Envio de PDF, Imagens e Apple HIG.")

    # Box Explicativo dos Diferenciais de Engenharia da Sprint 5
    b5_x = 36
    b5_y = height - 595
    b5_w = width - 72
    b5_h = 138
    
    c.setFillColor(colors.HexColor("#f8fafc"))
    c.setStrokeColor(BORDER_SUBTLE)
    c.setLineWidth(1)
    c.roundRect(b5_x, b5_y, b5_w, b5_h, 6, fill=1, stroke=1)

    c.setFont(FONT_BOLD, 7.5)
    c.setFillColor(DARK_SLATE)
    c.drawString(b5_x + 12, b5_y + b5_h - 15, "REQUISITOS CRÍTICOS DE EXPERIÊNCIA E ENGENHARIA SUPERADOS NA SPRINT 5:")

    c.setFont(FONT_NORM, 6.8)
    c.setFillColor(DARK_HEADER)
    c.drawString(b5_x + 12, b5_y + b5_h - 29, "• Transcoder Binário Nativo FFmpeg: conversão de áudio gravado no Safari/Chrome diretamente para Opus 48kHz mono.")
    c.drawString(b5_x + 12, b5_y + b5_h - 41, "• Compatibilidade Total WhatsApp: erradicação do erro de download no WhatsApp Desktop, com reprodução e waveform verde nativa.")
    c.drawString(b5_x + 12, b5_y + b5_h - 53, "• Desduplicação Inteligente de Webhooks: algoritmo extrairChaveWaha unifica eventos síncronos e assíncronos do WhatsApp.")
    c.drawString(b5_x + 12, b5_y + b5_h - 65, "• Ancoragem Estável de Scroll: algoritmo de diffing impede recuos ou saltos de tela ao carregar mídias pesadas.")
    c.drawString(b5_x + 12, b5_y + b5_h - 77, "• UX Pura Apple & WhatsApp Oficial: balões limpos e sem poluição de nomes, com tique duplo azul e envio multiformato.")
    c.drawString(b5_x + 12, b5_y + b5_h - 89, "• Player Resiliente no Painel: reprodução imediata com Range Requests e barra de progresso sincronizada.")
    c.drawString(b5_x + 12, b5_y + b5_h - 101, "• Roteamento Tri-Canal: atendimento isolado por setor (Comercial, Agendamento e Técnico SST) com histórico preservado.")
    c.drawString(b5_x + 12, b5_y + b5_h - 113, "• Vinculação Dinâmica: botão '+ Vincular Empresa' conecta a conversa ao cadastro formal do cliente com 1 toque.")

    # Seção Próximos Passos (Sprint 6) & Assinaturas
    c.setFillColor(colors.HexColor("#f0fdf4"))
    c.setStrokeColor(colors.HexColor("#bbf7d0"))
    c.setLineWidth(1)
    c.roundRect(36, 40, width - 72, 105, 6, fill=1, stroke=1)

    c.setFont(FONT_BOLD, 7.5)
    c.setFillColor(SUCCESS_GREEN)
    c.drawString(48, 132, "SPRINT 06 (FINAL): CALENDÁRIO OUTLOOK & HOMOLOGAÇÃO GERAL (07/11 A 09/11)")

    c.setFont(FONT_NORM, 6.8)
    c.setFillColor(DARK_SLATE)
    c.drawString(48, 118, "1. Pareamento do 3º aparelho físico (Sessão Time Técnico SST) assim que o técnico retornar de campo.")
    c.drawString(48, 106, "2. Integração do conector Microsoft Outlook com a agenda de atendimentos da recepção da VitaCare.")
    c.drawString(48, 94, "3. Treinamento executivo e entrega de credenciais finais para a equipe de atendentes de Leonardo Matos.")

    # Linhas de Assinatura
    c.setStrokeColor(colors.HexColor("#cbd5e1"))
    c.setLineWidth(1)
    
    # Assinatura Shinkō
    c.line(48, 58, 230, 58)
    c.setFont(FONT_BOLD, 7)
    c.setFillColor(DARK_SLATE)
    c.drawString(48, 48, "PEDRO BORBA")
    c.setFont(FONT_NORM, 6)
    c.setFillColor(TEXT_MUTED)
    c.drawString(48, 39, "Chief Architect • Shinkō Systems")

    # Assinatura VitaCare
    c.line(width - 240, 58, width - 58, 58)
    c.setFont(FONT_BOLD, 7)
    c.setFillColor(DARK_SLATE)
    c.drawString(width - 240, 58 - 10, "LEONARDO MATOS")
    c.setFont(FONT_NORM, 6)
    c.setFillColor(TEXT_MUTED)
    c.drawString(width - 240, 58 - 19, "Diretor Geral • VitaCare Gestão em Saúde")

    c.showPage()
    c.save()

    print(f"✅ PDF gerado com sucesso em: {local_path}")
    
    # Copiar para o iCloud Drive
    try:
        shutil.copyfile(local_path, icloud_path)
        print(f"✅ PDF sincronizado no iCloud Drive: {icloud_path}")
    except Exception as e:
        print(f"⚠️ Aviso ao copiar para o iCloud: {e}")

    return local_path, icloud_path

if __name__ == '__main__':
    gerar_relatorio_pdf()
