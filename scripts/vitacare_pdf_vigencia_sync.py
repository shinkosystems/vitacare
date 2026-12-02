#!/usr/bin/env python3
"""
VitaCare Ocupacional — Extrator Real de Vigência PGR/PCMSO/LTCAT Direto dos PDFs (Servidor Dell)
Atende [VITA-ATA-01]: lê a data real de vigência dentro dos PDFs via pdftotext (em vez de depender
apenas da nomenclatura do arquivo), suporta empresas multi-unidade (ex: Lamis, Ricardo Almeida)
e atualiza public.vencimentos_documentos no PostgreSQL vitacare_prod.
"""
import os
import re
import sys
import unicodedata
import subprocess
from datetime import date, datetime, timedelta

DELL_CLIENTES_DIR = "/opt/vitacare/dell/clientes"
PG_CONTAINER = "vitacare-postgres"
PG_DB = "vitacare_prod"

IGNORED_DIR_TOKENS = ("antigo", "inativo", "exame", "aso", "atestado", "prontuario", "ficha", "backup")

# Padrões de data brasileira dentro do PDF
RE_VIGENCIA_EXPLICITA = re.compile(
    r"vig[êe]ncia\s*[:\-]?\s*(\d{2}/\d{2}/\d{4})\s*(?:a|à|at[ée]|-)\s*(\d{2}/\d{2}/\d{4})",
    re.IGNORECASE,
)
RE_INTERVALO_DATAS = re.compile(
    r"(\d{2}/\d{2}/\d{4})\s*(?:a|à|at[ée])\s*(\d{2}/\d{2}/\d{4})",
    re.IGNORECASE,
)
RE_VALIDADE_UNICA = re.compile(
    r"(?:validade|vencimento|v[áa]lido\s+at[ée])\s*[:\-]?\s*(\d{2}/\d{2}/\d{4})",
    re.IGNORECASE,
)
RE_FILENAME_VENC = re.compile(
    r"venc\.?\s*[\._\-\s]*(\d{4})[\.\-/](\d{2})[\.\-/](\d{2})",
    re.IGNORECASE,
)
RE_FILENAME_DATES = re.compile(r"(\d{4})[\.\-](\d{2})[\.\-](\d{2})")


def clean_utf8(s: str) -> str:
    return (s or "").encode("utf-8", "ignore").decode("utf-8")


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", clean_utf8(s)).encode("ascii", "ignore").decode("ascii")
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def parse_br_date(s: str):
    try:
        return datetime.strptime(s, "%d/%m/%Y").date()
    except Exception:
        return None


def detect_doc_type(filepath: str):
    name = os.path.basename(filepath).upper()
    parent = os.path.basename(os.path.dirname(filepath)).upper()
    if "PCMSO" in name or "PCMSO" in parent:
        return "PCMSO"
    if "PGR" in name or "PGR" in parent:
        return "PGR"
    if "LTCAT" in name or "LTCAT" in parent:
        return "LTCAT"
    return None


def extract_dates_from_pdf(filepath: str):
    """Extrai (data_emissao, data_vencimento, fonte) lendo as primeiras 3 páginas do PDF."""
    text = ""
    try:
        res = subprocess.run(
            ["pdftotext", "-f", "1", "-l", "3", filepath, "-"],
            capture_output=True,
            text=True,
            timeout=6,
        )
        if res.returncode == 0:
            text = res.stdout or ""
    except Exception:
        text = ""

    # 1. Vigência explícita dentro do PDF
    m = RE_VIGENCIA_EXPLICITA.search(text)
    if m:
        d1, d2 = parse_br_date(m.group(1)), parse_br_date(m.group(2))
        if d1 and d2 and d2 >= d1 and 2020 <= d2.year <= 2032:
            return d1, d2, "pdf_real"

    # 2. Intervalo "DD/MM/AAAA a DD/MM/AAAA" dentro do PDF (padrão VitaCare)
    for m in RE_INTERVALO_DATAS.finditer(text):
        d1, d2 = parse_br_date(m.group(1)), parse_br_date(m.group(2))
        if d1 and d2 and 180 <= (d2 - d1).days <= 1200 and 2020 <= d2.year <= 2032:
            return d1, d2, "pdf_real"

    # 3. Validade / Vencimento explícito único dentro do PDF
    m = RE_VALIDADE_UNICA.search(text)
    if m:
        d2 = parse_br_date(m.group(1))
        if d2 and 2020 <= d2.year <= 2032:
            d1 = d2 - timedelta(days=365)
            return d1, d2, "pdf_real"

    # 4. Fallback: nome do arquivo (somente se PDF escaneado sem texto)
    fname = os.path.basename(filepath)
    mv = RE_FILENAME_VENC.search(fname)
    if mv:
        try:
            d2 = date(int(mv.group(1)), int(mv.group(2)), int(mv.group(3)))
            if 2020 <= d2.year <= 2032:
                return d2 - timedelta(days=365), d2, "fallback_nome"
        except Exception:
            pass

    dates_in_name = []
    for dm in RE_FILENAME_DATES.finditer(fname):
        try:
            d = date(int(dm.group(1)), int(dm.group(2)), int(dm.group(3)))
            if 2020 <= d.year <= 2032:
                dates_in_name.append(d)
        except Exception:
            pass
    if len(dates_in_name) >= 2:
        dates_in_name.sort()
        return dates_in_name[0], dates_in_name[-1], "fallback_nome"

    return None, None, None


def compute_status_alerta(venc: date) -> str:
    dias = (venc - date.today()).days
    if dias < 0:
        return "vencido"
    if dias <= 15:
        return "alerta_15d"
    if dias <= 30:
        return "alerta_30d"
    if dias <= 60:
        return "alerta_60d"
    return "normal"


def run_psql(sql: str) -> str:
    cmd = [
        "docker", "exec", "-i", PG_CONTAINER,
        "sh", "-c", f'psql -U "$POSTGRES_USER" -d {PG_DB} -t -A -F "|"'
    ]
    res = subprocess.run(cmd, input=clean_utf8(sql), capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"psql error: {res.stderr}")
    return res.stdout


def main():
    if not os.path.isdir(DELL_CLIENTES_DIR):
        print(f"ERRO: Diretório {DELL_CLIENTES_DIR} não encontrado.", file=sys.stderr)
        sys.exit(1)

    # 1. Carrega empresas_clientes do banco
    rows = run_psql("SELECT id, razao_social FROM empresas_clientes;").strip().splitlines()
    empresas_by_norm = {}
    for line in rows:
        if "|" not in line:
            continue
        eid, razao = line.split("|", 1)
        empresas_by_norm[norm(razao)] = (eid, razao)

    print(f"Empresas no banco: {len(empresas_by_norm)}")

    stats = {"folders": 0, "matched": 0, "pdf_real": 0, "fallback": 0, "upserted": 0}
    sql_statements = []

    for entry in sorted(os.listdir(DELL_CLIENTES_DIR)):
        full_dir = os.path.join(DELL_CLIENTES_DIR, entry)
        if not os.path.isdir(full_dir):
            continue
        stats["folders"] += 1
        n_entry = norm(entry)
        emp = empresas_by_norm.get(n_entry)
        if not emp:
            # Tenta match por prefixo/inclusão forte
            for k, v in empresas_by_norm.items():
                if len(n_entry) >= 5 and (n_entry in k or k in n_entry):
                    emp = v
                    break
        if not emp:
            continue

        stats["matched"] += 1
        emp_id, emp_razao = emp

        # Coleta candidatos por tipo de documento e prioriza os 2 mais recentes por (ano no nome, mtime)
        candidates_by_type = {}
        for root, dirs, files in os.walk(full_dir):
            rel = os.path.relpath(root, full_dir)
            depth = 0 if rel == "." else rel.count(os.sep) + 1
            if depth > 4:
                dirs[:] = []
                continue
            dirs[:] = [d for d in dirs if not any(tok in norm(d) for tok in IGNORED_DIR_TOKENS)]

            for fname in files:
                if not fname.lower().endswith(".pdf"):
                    continue
                fpath = os.path.join(root, fname)
                doc_type = detect_doc_type(fpath)
                if not doc_type:
                    continue
                years = [int(y) for y in re.findall(r"(202[0-9])", fname)]
                max_year = max(years) if years else 0
                try:
                    mtime = os.path.getmtime(fpath)
                except Exception:
                    mtime = 0
                unidade = rel.split(os.sep)[0] if rel != "." and not any(t in rel.split(os.sep)[0].upper() for t in ("PGR", "PCMSO", "LTCAT")) else ""
                candidates_by_type.setdefault(doc_type, []).append((max_year, mtime, fpath, fname, unidade))

        best_by_type = {}
        for doc_type, cands in candidates_by_type.items():
            # Ordena do mais recente para o mais antigo e lê via pdftotext os top 3 candidatos
            cands.sort(key=lambda x: (x[0], x[1]), reverse=True)
            for _, _, fpath, fname, unidade in cands[:3]:
                d_emissao, d_venc, fonte = extract_dates_from_pdf(fpath)
                if not d_venc:
                    continue

                if fonte == "pdf_real":
                    stats["pdf_real"] += 1
                else:
                    stats["fallback"] += 1

                prev = best_by_type.get(doc_type)
                score = (
                    d_venc,
                    1 if fonte == "pdf_real" else 0,
                    1 if "assinado" in fname.lower() else 0,
                )
                if prev is None or score > prev[0]:
                    best_by_type[doc_type] = (score, d_emissao, d_venc, fonte, fname, unidade)

        for doc_type, (_, d_emissao, d_venc, fonte, fname, unidade) in best_by_type.items():
            status = compute_status_alerta(d_venc)
            tag = "[PDF Real]" if fonte == "pdf_real" else "[Fallback Nome]"
            unidade_clean = clean_utf8(unidade)
            fname_clean = clean_utf8(fname)
            unidade_txt = f" Unidade: {unidade_clean} |" if unidade_clean else ""
            obs = f"{tag}{unidade_txt} Arquivo: {fname_clean}".replace("'", "''")
            sql_statements.append(
                f"""
                DO $$
                BEGIN
                  IF EXISTS (SELECT 1 FROM vencimentos_documentos WHERE empresa_id = '{emp_id}' AND tipo_documento = '{doc_type}') THEN
                    UPDATE vencimentos_documentos
                       SET data_emissao = '{d_emissao.isoformat()}',
                           data_vencimento = '{d_venc.isoformat()}',
                           status_alerta = '{status}',
                           observacoes = '{obs}',
                           updated_at = NOW()
                     WHERE empresa_id = '{emp_id}' AND tipo_documento = '{doc_type}';
                  ELSE
                    INSERT INTO vencimentos_documentos (empresa_id, tipo_documento, data_emissao, data_vencimento, status_alerta, observacoes)
                    VALUES ('{emp_id}', '{doc_type}', '{d_emissao.isoformat()}', '{d_venc.isoformat()}', '{status}', '{obs}');
                  END IF;
                END $$;
                """
            )
            stats["upserted"] += 1

    if sql_statements:
        run_psql("\n".join(sql_statements))

    print(
        f"CONCLUIDO | Pastas: {stats['folders']} | Empresas vinculadas: {stats['matched']} | "
        f"PDFs lidos (conteudo real): {stats['pdf_real']} | Fallback nome: {stats['fallback']} | "
        f"Vencimentos atualizados/inseridos: {stats['upserted']}"
    )


if __name__ == "__main__":
    main()
