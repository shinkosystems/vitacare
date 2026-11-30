-- Migration 006: Campos de White Label e Personalização de Marca por Cliente
-- VitaCare Ocupacional • Shinkō Systems

ALTER TABLE empresas_clientes
  ADD COLUMN IF NOT EXISTS white_label_ativo BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS logo_url TEXT,
  ADD COLUMN IF NOT EXISTS cor_primaria VARCHAR(20) NOT NULL DEFAULT '#0071e3',
  ADD COLUMN IF NOT EXISTS cor_secundaria VARCHAR(20) NOT NULL DEFAULT '#f5f5f7',
  ADD COLUMN IF NOT EXISTS nome_marca VARCHAR(150),
  ADD COLUMN IF NOT EXISTS mensagem_portal TEXT;

COMMENT ON COLUMN empresas_clientes.white_label_ativo IS 'Define se o Portal do Cliente e laudos usarão identidade personalizada';
COMMENT ON COLUMN empresas_clientes.cor_primaria IS 'Cor de destaque da marca em formato hexadecimal (#RRGGBB)';
COMMENT ON COLUMN empresas_clientes.nome_marca IS 'Nome da empresa/marca exibido no cabeçalho do Portal do Cliente';
