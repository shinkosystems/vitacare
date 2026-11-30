-- ============================================================================
-- MIGRATION 006: Calendário Integrado por Usuário (Matriz + Individual + SLA +
-- Trava de Agenda + Compartilhamento) e Dependência PGR -> PCMSO no Kanban
-- [VITA-DEM-06] & [VITA-DEM-08]
-- ============================================================================

-- 1. Evolução da tabela eventos_calendario para suportar atividades por usuário,
--    SLA, trava de agenda (conflito de horário) e compartilhamento entre profissionais.
ALTER TABLE eventos_calendario ALTER COLUMN empresa_id DROP NOT NULL;

ALTER TABLE eventos_calendario
  ADD COLUMN IF NOT EXISTS operador_id UUID REFERENCES operadores(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS hora_fim VARCHAR(10),
  ADD COLUMN IF NOT EXISTS sla_limite TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS trava_agenda BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS compartilhado_com UUID[] NOT NULL DEFAULT '{}'::uuid[];

CREATE INDEX IF NOT EXISTS idx_eventos_calendario_operador ON eventos_calendario(operador_id);
CREATE INDEX IF NOT EXISTS idx_eventos_calendario_trava ON eventos_calendario(operador_id, data_evento) WHERE trava_agenda = TRUE;

-- 2. Dependência PGR -> PCMSO no Kanban (demandas_kanban)
ALTER TABLE demandas_kanban
  ADD COLUMN IF NOT EXISTS depende_de_id UUID REFERENCES demandas_kanban(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_demandas_kanban_depende_de ON demandas_kanban(depende_de_id);
