-- Seletor de cargo (modo de visualização) — habilitado apenas por SQL direto, nunca pela API.
ALTER TABLE operadores ADD COLUMN IF NOT EXISTS pode_alternar_visao BOOLEAN NOT NULL DEFAULT FALSE;
