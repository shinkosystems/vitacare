-- ==============================================================================
-- SEED CANÔNICA: CONTAS A RECEBER VITACARE (OUTUBRO/2026)
-- Fonte: MODELO DE CONTAS A RECEBER.xlsx
-- ==============================================================================

INSERT INTO contas_receber (
    numero_lancamento, cliente_nome_raw, entidade_recebedora, forma_liquidacao,
    referencia, tipo_servico, parcela_atual, total_parcelas, competencia,
    valor, data_vencimento, data_pagamento, status
) VALUES
  (1, 'Cliente 1 (GERAL)', 'MORATTI', 'B', '2 DE 12 NF', 'gestao_mensal', 2, 12, 'OUTUBRO/2026', 250.0, '2026-10-20', '2026-10-15', 'pago'),
  (2, 'Cliente 2 (GERAL)', 'MORATTI', 'B', '9 DE 12 NF', 'gestao_mensal', 9, 12, 'OUTUBRO/2026', 286.05, '2026-10-10', '2026-10-10', 'pago'),
  (3, 'Cliente 3 (GERAL)', 'MORATTI', 'B', '9 DE 12 NF', 'gestao_mensal', 9, 12, 'OUTUBRO/2026', 237.0, '2026-10-10', '2026-10-10', 'pago'),
  (4, 'Cliente 4 (GERAL)', 'MORATTI', 'B', '9 DE 12 NF', 'gestao_mensal', 9, 12, 'OUTUBRO/2026', 150.0, '2026-10-10', '2026-10-10', 'pago'),
  (5, 'Cliente 5 (GERAL)', 'MORATTI', 'B', '8 DE 12 NF', 'gestao_mensal', 8, 12, 'OUTUBRO/2026', 155.0, '2026-10-10', '2026-10-10', 'pago'),
  (6, 'Cliente 6 (GERAL)', 'MORATTI', 'B', '10 DE 12 NF', 'gestao_mensal', 10, 12, 'OUTUBRO/2026', 210.38, '2026-10-10', '2026-10-10', 'pago'),
  (7, 'Cliente 7 (GERAL)', 'MORATTI', 'B', '9 DE 12 NF', 'gestao_mensal', 9, 12, 'OUTUBRO/2026', 162.0, '2026-10-10', '2026-10-09', 'pago'),
  (8, 'Cliente 8 (GERAL)', 'MORATTI', 'B', '9 DE 12 NF', 'gestao_mensal', 9, 12, 'OUTUBRO/2026', 162.0, '2026-10-10', '2026-10-09', 'pago'),
  (9, 'Cliente 9 (GERAL)', 'MORATTI', 'B', '12 DE 12 NF', 'gestao_mensal', 12, 12, 'OUTUBRO/2026', 208.84, '2026-10-10', '2026-10-10', 'pago'),
  (10, 'Cliente 10 (GERAL)', 'MORATTI', 'B', '9 DE 12 NF', 'gestao_mensal', 9, 12, 'OUTUBRO/2026', 220.54, '2026-10-10', '2026-10-10', 'pago'),
  (11, 'Cliente 11 (GERAL)', 'MORATTI', 'B', 'SETEMBRO', 'gestao_mensal', NULL, NULL, 'OUTUBRO/2026', 380.0, '2026-10-10', '2026-10-10', 'pago'),
  (12, 'Cliente 12 (GERAL)', 'MORATTI', 'B', '1 DE 3 RENOVAÇÃO PGR E PCMSO', 'renovacao_pgr_pcmso', 1, 3, 'OUTUBRO/2026', 500.0, '2026-10-10', '2026-10-10', 'pago'),
  (13, 'Cliente 13 (GERAL)', 'MORATTI', 'B', '9 DE 12 NF', 'gestao_mensal', 9, 12, 'OUTUBRO/2026', 820.25, '2026-10-10', '2026-10-10', 'pago'),
  (107, 'Cliente 107 (GERAL)', 'MORATTI', 'D', 'PGRS', 'pgr_avulso', NULL, NULL, 'OUTUBRO/2026', 2000.0, '2026-10-25', NULL, 'enviado'),
  (1, 'Cliente 1 (OBRAS)', 'MORATTI', 'D', 'EXAMES', 'exames', NULL, NULL, 'OUTUBRO/2026', 600.7, '2026-10-25', NULL, 'enviado'),
  (2, 'Cliente 2 (OBRAS)', 'MORATTI', 'D', 'E-SOCIAL 9 DE 12', 'esocial', 9, 12, 'OUTUBRO/2026', 286.05, '2026-10-25', NULL, 'enviado'),
  (3, 'Cliente 3 (OBRAS)', 'MORATTI', 'D', 'E-SOCIAL 12 DE 12', 'esocial', 12, 12, 'OUTUBRO/2026', 1285.74, '2026-10-25', NULL, 'enviado'),
  (4, 'Cliente 4 (OBRAS)', 'MORATTI', 'D', 'VISITAS TÉCNICAS', 'visita_tecnica', NULL, NULL, 'OUTUBRO/2026', 2346.25, '2026-10-30', NULL, 'enviado'),
  (5, 'Cliente 5 (OBRAS)', 'MORATTI', 'D', 'VISITAS TÉCNICAS', 'visita_tecnica', NULL, NULL, 'OUTUBRO/2026', 2400.0, '2026-10-25', NULL, 'enviado');
