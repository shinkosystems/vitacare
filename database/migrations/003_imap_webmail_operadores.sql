-- ==============================================================================
-- MIGRATION 003: CONECTOR IMAP/SMTP + WEBMAIL INTEGRADO + VÍNCULO N:N OPERADORES
-- Projeto: VitaCare Ocupacional (Shinkō Systems)
-- ==============================================================================

CREATE TABLE IF NOT EXISTS outlook_config (
  id INTEGER PRIMARY KEY DEFAULT 1,
  modo_conexao VARCHAR(20) NOT NULL DEFAULT 'imap',
  tenant_id TEXT DEFAULT '',
  client_id TEXT DEFAULT '',
  client_secret_enc TEXT,
  imap_host VARCHAR(255) NOT NULL DEFAULT 'imap.email.com.br',
  imap_port INTEGER NOT NULL DEFAULT 993,
  imap_tls BOOLEAN NOT NULL DEFAULT true,
  smtp_host VARCHAR(255) NOT NULL DEFAULT 'smtps.email.com.br',
  smtp_port INTEGER NOT NULL DEFAULT 465,
  smtp_secure BOOLEAN NOT NULL DEFAULT true,
  horario_inicio VARCHAR(10) NOT NULL DEFAULT '08:00',
  horario_fim VARCHAR(10) NOT NULL DEFAULT '18:00',
  dias_uteis VARCHAR(20) NOT NULL DEFAULT '1,2,3,4,5',
  whatsapp_alerta VARCHAR(30) NOT NULL DEFAULT '5511946811873',
  ativo BOOLEAN NOT NULL DEFAULT false,
  ultimo_teste_em TIMESTAMPTZ,
  ultimo_teste_ok BOOLEAN,
  ultimo_teste_msg TEXT,
  ultima_varredura_em TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO outlook_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

ALTER TABLE outlook_config ADD COLUMN IF NOT EXISTS modo_conexao VARCHAR(20) NOT NULL DEFAULT 'imap';
ALTER TABLE outlook_config ADD COLUMN IF NOT EXISTS imap_host VARCHAR(255) NOT NULL DEFAULT 'imap.email.com.br';
ALTER TABLE outlook_config ADD COLUMN IF NOT EXISTS imap_port INTEGER NOT NULL DEFAULT 993;
ALTER TABLE outlook_config ADD COLUMN IF NOT EXISTS imap_tls BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE outlook_config ADD COLUMN IF NOT EXISTS smtp_host VARCHAR(255) NOT NULL DEFAULT 'smtps.email.com.br';
ALTER TABLE outlook_config ADD COLUMN IF NOT EXISTS smtp_port INTEGER NOT NULL DEFAULT 465;
ALTER TABLE outlook_config ADD COLUMN IF NOT EXISTS smtp_secure BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS outlook_caixas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) UNIQUE NOT NULL,
  nome_exibicao VARCHAR(150),
  setor VARCHAR(40) NOT NULL DEFAULT 'comercial',
  sla_minutos INTEGER NOT NULL DEFAULT 120,
  ativo BOOLEAN NOT NULL DEFAULT true,
  imap_password_enc TEXT,
  imap_host VARCHAR(255),
  imap_port INTEGER,
  smtp_host VARCHAR(255),
  smtp_port INTEGER,
  ultimo_sync_em TIMESTAMPTZ,
  ultimo_status_ok BOOLEAN,
  ultimo_erro TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE outlook_caixas ADD COLUMN IF NOT EXISTS imap_password_enc TEXT;
ALTER TABLE outlook_caixas ADD COLUMN IF NOT EXISTS imap_host VARCHAR(255);
ALTER TABLE outlook_caixas ADD COLUMN IF NOT EXISTS imap_port INTEGER;
ALTER TABLE outlook_caixas ADD COLUMN IF NOT EXISTS smtp_host VARCHAR(255);
ALTER TABLE outlook_caixas ADD COLUMN IF NOT EXISTS smtp_port INTEGER;
ALTER TABLE outlook_caixas ADD COLUMN IF NOT EXISTS ultimo_status_ok BOOLEAN;
ALTER TABLE outlook_caixas ADD COLUMN IF NOT EXISTS ultimo_erro TEXT;

CREATE TABLE IF NOT EXISTS outlook_caixa_operadores (
  caixa_id UUID NOT NULL REFERENCES outlook_caixas(id) ON DELETE CASCADE,
  operador_id UUID NOT NULL REFERENCES operadores(id) ON DELETE CASCADE,
  papel VARCHAR(20) NOT NULL DEFAULT 'co_responsavel' CHECK (papel IN ('titular', 'co_responsavel')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (caixa_id, operador_id)
);

CREATE INDEX IF NOT EXISTS idx_outlook_caixa_op_operador ON outlook_caixa_operadores(operador_id);

CREATE TABLE IF NOT EXISTS outlook_sla_eventos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  caixa_id UUID NOT NULL REFERENCES outlook_caixas(id) ON DELETE CASCADE,
  conversation_id VARCHAR(255) NOT NULL,
  message_id VARCHAR(255),
  assunto TEXT NOT NULL DEFAULT '(Sem assunto)',
  remetente_nome VARCHAR(255),
  remetente_email VARCHAR(255),
  recebido_em TIMESTAMPTZ NOT NULL,
  respondido_em TIMESTAMPTZ,
  sla_minutos_alvo INTEGER NOT NULL DEFAULT 120,
  tempo_resposta_minutos INTEGER,
  status_sla VARCHAR(30) NOT NULL DEFAULT 'aguardando',
  alerta_waha_enviado_em TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (caixa_id, conversation_id)
);

CREATE INDEX IF NOT EXISTS idx_outlook_sla_caixa_recebido ON outlook_sla_eventos(caixa_id, recebido_em DESC);
CREATE INDEX IF NOT EXISTS idx_outlook_sla_status ON outlook_sla_eventos(status_sla);
