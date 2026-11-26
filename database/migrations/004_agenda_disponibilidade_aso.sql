-- Migration 004: Agenda de Disponibilidade Clínica e Agendamentos de ASO
-- VitaCare Ocupacional (Nuvem Soberana)

-- 1. Grade de Disponibilidade Semanal (Configurada pelo Administrador/Dono)
CREATE TABLE IF NOT EXISTS agenda_disponibilidade_config (
  id SERIAL PRIMARY KEY,
  dia_semana INT NOT NULL UNIQUE, -- 0=Domingo, 1=Segunda, 2=Terça, 3=Quarta, 4=Quinta, 5=Sexta, 6=Sábado
  dia_nome VARCHAR(20) NOT NULL,
  ativo BOOLEAN NOT NULL DEFAULT TRUE,
  hora_inicio_manha TIME DEFAULT '08:00',
  hora_fim_manha TIME DEFAULT '11:30',
  hora_inicio_tarde TIME DEFAULT '13:30',
  hora_fim_tarde TIME DEFAULT '16:30',
  intervalo_minutos INT NOT NULL DEFAULT 30,
  capacidade_por_bloco INT NOT NULL DEFAULT 3,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- Popula os 7 dias da semana (Segunda a Sexta ativos por padrão; Sábado e Domingo inativos)
INSERT INTO agenda_disponibilidade_config (dia_semana, dia_nome, ativo, hora_inicio_manha, hora_fim_manha, hora_inicio_tarde, hora_fim_tarde, intervalo_minutos, capacidade_por_bloco)
VALUES 
  (1, 'Segunda-feira', TRUE,  '08:00', '11:30', '13:30', '16:30', 30, 3),
  (2, 'Terça-feira',   TRUE,  '08:00', '11:30', '13:30', '16:30', 30, 3),
  (3, 'Quarta-feira',  TRUE,  '08:00', '11:30', '13:30', '16:30', 30, 3),
  (4, 'Quinta-feira',  TRUE,  '08:00', '11:30', '13:30', '16:30', 30, 3),
  (5, 'Sexta-feira',   TRUE,  '08:00', '11:30', '13:30', '16:30', 30, 3),
  (6, 'Sábado',        FALSE, '08:00', '11:30', NULL,    NULL,    30, 2),
  (0, 'Domingo',       FALSE, NULL,    NULL,    NULL,    NULL,    30, 0)
ON CONFLICT (dia_semana) DO NOTHING;

-- 2. Bloqueios de Calendário (Feriados, Recessos, Manutenção de Equipamentos)
CREATE TABLE IF NOT EXISTS agenda_bloqueios (
  id SERIAL PRIMARY KEY,
  data_bloqueio DATE NOT NULL UNIQUE,
  motivo VARCHAR(255) NOT NULL,
  criado_por_id UUID REFERENCES operadores(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 3. Agendamentos de ASO Reais
CREATE TABLE IF NOT EXISTS agendamentos_aso (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  empresa_id UUID NOT NULL REFERENCES empresas_clientes(id) ON DELETE CASCADE,
  colaborador_id UUID REFERENCES colaboradores(id) ON DELETE SET NULL,
  demanda_id UUID REFERENCES demandas_kanban(id) ON DELETE SET NULL,
  colaborador_nome VARCHAR(255) NOT NULL,
  colaborador_cpf VARCHAR(20),
  colaborador_cargo VARCHAR(100),
  tipo_exame VARCHAR(50) NOT NULL, -- Admissional, Periódico, Demissional, Retorno ao Trabalho, Mudança de Risco
  data_agendamento DATE NOT NULL,
  hora_agendamento TIME NOT NULL,
  turno VARCHAR(20) NOT NULL DEFAULT 'manha', -- manha, tarde
  status VARCHAR(30) NOT NULL DEFAULT 'agendado', -- agendado, compareceu, ausente, cancelado, laudo_emitido
  local_atendimento VARCHAR(100) NOT NULL DEFAULT 'Clínica VitaCare (Sede)',
  requer_jejum BOOLEAN DEFAULT FALSE,
  requer_repouso_acustico BOOLEAN DEFAULT FALSE,
  observacoes TEXT,
  solicitante_nome VARCHAR(150),
  solicitante_email VARCHAR(150),
  guia_numero VARCHAR(50) UNIQUE,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_agendamentos_data_hora ON agendamentos_aso (data_agendamento, hora_agendamento);
CREATE INDEX IF NOT EXISTS idx_agendamentos_empresa ON agendamentos_aso (empresa_id);
CREATE INDEX IF NOT EXISTS idx_agendamentos_status ON agendamentos_aso (status);
