-- Migration 005: Seletor de Turno da Tarde na Grade Clínica ASO
-- VitaCare Ocupacional • Shinkō Systems

ALTER TABLE agenda_disponibilidade_config 
  ADD COLUMN IF NOT EXISTS atende_manha boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS atende_tarde boolean NOT NULL DEFAULT false;

-- Normalmente exames ocorrem apenas pela manhã (Segunda a Sexta)
UPDATE agenda_disponibilidade_config 
SET atende_manha = true,
    atende_tarde = false
WHERE dia_semana BETWEEN 1 AND 5;

UPDATE agenda_disponibilidade_config 
SET atende_manha = false,
    atende_tarde = false
WHERE dia_semana IN (0, 6);
