-- Migration 007: Configuração White Label da Plataforma para a Empresa Contratante
-- Shinkō Systems • VitaCare Ocupacional

CREATE TABLE IF NOT EXISTS plataforma_white_label (
  id SERIAL PRIMARY KEY,
  tenant_id VARCHAR(50) NOT NULL UNIQUE DEFAULT 'default',
  nome_plataforma VARCHAR(150) NOT NULL DEFAULT 'VitaCare Ocupacional',
  slogan VARCHAR(255) DEFAULT 'Central Multiatendente & Gestão Integrada de SST',
  razao_social VARCHAR(200) DEFAULT 'VitaCare Medicina e Segurança Ocupacional Ltda',
  cnpj VARCHAR(25) DEFAULT '37.960.400/0001-59',
  logo_url TEXT DEFAULT 'img/logo-vitacare.png',
  logo_dark_url TEXT,
  favicon_url TEXT,
  cor_primaria VARCHAR(20) NOT NULL DEFAULT '#0071e3',
  cor_secundaria VARCHAR(20) NOT NULL DEFAULT '#f5f5f7',
  cor_accent VARCHAR(20) NOT NULL DEFAULT '#f89301',
  email_suporte VARCHAR(120) DEFAULT 'suporte@vitacare.com.br',
  telefone_suporte VARCHAR(30) DEFAULT '(11) 4002-8922',
  texto_rodape VARCHAR(255) DEFAULT 'VitaCare Ocupacional • Todos os direitos reservados',
  criado_em TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  atualizado_em TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

INSERT INTO plataforma_white_label (tenant_id, nome_plataforma, slogan, razao_social, cnpj, logo_url, cor_primaria, cor_secundaria, cor_accent, texto_rodape)
VALUES (
  'default',
  'VitaCare Ocupacional',
  'Central Multiatendente & Gestão Integrada de SST',
  'VitaCare Medicina e Segurança Ocupacional Ltda',
  '37.960.400/0001-59',
  'img/logo-vitacare.png',
  '#0071e3',
  '#f5f5f7',
  '#f89301',
  'VitaCare Ocupacional • Todos os direitos reservados'
)
ON CONFLICT (tenant_id) DO NOTHING;
