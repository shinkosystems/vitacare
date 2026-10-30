/**
 * ==============================================================================
 * VITACARE OCUPACIONAL — CENTRAL MULTIATENDENTE & WEBHOOK HUB
 * ==============================================================================
 * Desenvolvido por: Shinkō Systems — Laboratório de IA
 * Liderança Técnica: Pedro Borba
 * Cliente: Leonardo Matos (Diretor Geral VitaCare Gestão em Saúde)
 * ==============================================================================
 */

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'vitacare_jwt_secret_soberano_2026';
const WAHA_URL = process.env.WAHA_URL || 'http://vitacare-waha:3000';
const WAHA_API_KEY = process.env.WAHA_API_KEY || 'vitacare_api_key_soberana_76879272';
// Modo Estritamente Humano por Padrão: Zero envio autônomo de mensagens até liberação explícita
const AUTO_RESPOSTA_ATIVA = process.env.AUTO_RESPOSTA_ATIVA === 'true';

// ------------------------------------------------------------------------------
// POOL DE CONEXÃO POSTGRESQL (Soberano & Isolado)
// ------------------------------------------------------------------------------
const pool = new Pool({
  host: process.env.PGHOST || '127.0.0.1',
  port: parseInt(process.env.PGPORT || '5432', 10),
  user: process.env.PGUSER || 'vitacare_admin',
  password: process.env.PGPASSWORD || 'vitacare_shinko_soberana_2026',
  database: process.env.PGDATABASE || 'vitacare_prod',
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => {
  console.error('[PostgreSQL Error]:', err.message);
});

// Middlewares
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ------------------------------------------------------------------------------
// MIDDLEWARE DE AUTENTICAÇÃO (JWT)
// ------------------------------------------------------------------------------
const authMiddleware = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token de autenticação não fornecido' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Sessão expirada ou inválida. Faça login novamente.' });
  }
};

// Middleware para restrição de rotas exclusivas da Diretoria Executiva
const adminMiddleware = (req, res, next) => {
  if (req.user && req.user.role === 'admin') {
    return next();
  }
  return res.status(403).json({ error: 'Acesso restrito à diretoria executiva.' });
};

// ------------------------------------------------------------------------------
// 1. ROTAS DE AUTENTICAÇÃO
// ------------------------------------------------------------------------------

// Login do Operador / Gestor
app.post('/api/auth/login', async (req, res) => {
  const { email, senha } = req.body;

  if (!email || !senha) {
    return res.status(400).json({ error: 'E-mail e senha são obrigatórios' });
  }

  try {
    const result = await pool.query(
      'SELECT id, nome, email, senha_hash, setor_padrao, role, whatsapp, ativo FROM operadores WHERE email = $1',
      [email.toLowerCase().trim()]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'E-mail ou senha incorretos' });
    }

    const operador = result.rows[0];

    if (!operador.ativo) {
      return res.status(403).json({ error: 'Usuário desativado. Contate o administrador.' });
    }

    // Validação com bcrypt (senhas inicializadas com VitaCare2026!)
    const match = await bcrypt.compare(senha, operador.senha_hash);
    if (!match) {
      return res.status(401).json({ error: 'E-mail ou senha incorretos' });
    }

    const token = jwt.sign(
      {
        id: operador.id,
        nome: operador.nome,
        email: operador.email,
        setor_padrao: operador.setor_padrao,
        role: operador.role,
      },
      JWT_SECRET,
      { expiresIn: '12h' }
    );

    return res.json({
      token,
      usuario: {
        id: operador.id,
        nome: operador.nome,
        email: operador.email,
        setor_padrao: operador.setor_padrao,
        role: operador.role,
        whatsapp: operador.whatsapp,
      },
    });
  } catch (err) {
    console.error('[Login Error]:', err);
    return res.status(500).json({ error: 'Erro interno ao realizar autenticação' });
  }
});

// Obter dados do operador autenticado
app.get('/api/auth/me', authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, nome, email, setor_padrao, role, whatsapp, avatar_url, created_at FROM operadores WHERE id = $1',
      [req.user.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Operador não encontrado' });
    }
    return res.json(result.rows[0]);
  } catch (err) {
    return res.status(500).json({ error: 'Erro ao obter dados do usuário' });
  }
});

// Obter perfil completo do operador logado
app.get('/api/perfil', authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, nome, email, setor_padrao, role, whatsapp, avatar_url, created_at FROM operadores WHERE id = $1',
      [req.user.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Operador não encontrado' });
    }
    return res.json(result.rows[0]);
  } catch (err) {
    console.error('[Perfil Get Error]:', err);
    return res.status(500).json({ error: 'Erro ao obter dados do perfil' });
  }
});

// Atualizar perfil próprio (Nome, Foto/Avatar, WhatsApp, Senha)
app.put('/api/perfil', authMiddleware, async (req, res) => {
  const { nome, avatar_url, whatsapp, senha_atual, nova_senha } = req.body;

  try {
    const opResult = await pool.query('SELECT * FROM operadores WHERE id = $1', [req.user.id]);
    if (opResult.rows.length === 0) {
      return res.status(404).json({ error: 'Operador não encontrado' });
    }
    const operador = opResult.rows[0];

    const fields = [];
    const values = [];

    if (nome && nome.trim()) {
      values.push(nome.trim());
      fields.push(`nome = $${values.length}`);
    }

    if (avatar_url !== undefined) {
      values.push(avatar_url);
      fields.push(`avatar_url = $${values.length}`);
    }

    if (whatsapp !== undefined) {
      values.push(whatsapp ? whatsapp.trim() : null);
      fields.push(`whatsapp = $${values.length}`);
    }

    // Se solicitou alteração de senha
    if (nova_senha && nova_senha.trim()) {
      if (!senha_atual) {
        return res.status(400).json({ error: 'Para alterar a senha, informe sua senha atual' });
      }
      const senhaValida = await bcrypt.compare(senha_atual, operador.senha_hash);
      if (!senhaValida) {
        return res.status(400).json({ error: 'Senha atual incorreta' });
      }
      if (nova_senha.length < 6) {
        return res.status(400).json({ error: 'A nova senha deve ter no mínimo 6 caracteres' });
      }
      const salt = await bcrypt.genSalt(10);
      const novoHash = await bcrypt.hash(nova_senha, salt);
      values.push(novoHash);
      fields.push(`senha_hash = $${values.length}`);
    }

    if (fields.length === 0) {
      return res.status(400).json({ error: 'Nenhum dado informado para atualização' });
    }

    values.push(req.user.id);
    const query = `UPDATE operadores SET ${fields.join(', ')} WHERE id = $${values.length} RETURNING id, nome, email, setor_padrao, role, whatsapp, avatar_url, created_at`;
    const updateResult = await pool.query(query, values);

    return res.json({
      message: 'Perfil atualizado com sucesso',
      operador: updateResult.rows[0],
    });
  } catch (err) {
    console.error('[Perfil Update Error]:', err);
    return res.status(500).json({ error: 'Erro ao atualizar dados do perfil' });
  }
});

// ------------------------------------------------------------------------------
// 2. WEBHOOK INBOUND: RECEBIMENTO DO WAHA (As 3 Linhas da VitaCare)
// ------------------------------------------------------------------------------
app.post('/webhook/waha', async (req, res) => {
  const { event, session, payload } = req.body;

  // Responde imediatamente com 200 OK para o WAHA
  res.status(200).json({ status: 'received' });

  try {
    if (event === 'message' && payload && !payload.fromMe) {
      const chatId = payload.from; // Ex: 5531999999999@c.us
      const nomeContato = payload._data?.notifyName || payload.from.split('@')[0];
      const corpoMensagem = payload.body || '[Mídia / Anexo]';
      const wahaMsgId = payload.id;

      // Mapeia a sessão para o setor padrão inicial
      let setorInicial = 'comercial';
      if (session === 'sessao_agendamento') setorInicial = 'agendamento';
      if (session === 'sessao_tecnico') setorInicial = 'tecnico';

      // 1. Localiza ou cria a conversa
      let conversaResult = await pool.query(
        'SELECT id, setor_atual, status_atendimento, empresa_id FROM conversas_whatsapp WHERE chat_id = $1 AND sessao_waha = $2',
        [chatId, session]
      );

      let conversaId;
      if (conversaResult.rows.length > 0) {
        conversaId = conversaResult.rows[0].id;
        await pool.query(
          `UPDATE conversas_whatsapp 
           SET ultima_mensagem_preview = $1, ultima_mensagem_at = CURRENT_TIMESTAMP, nome_contato = COALESCE($2, nome_contato)
           WHERE id = $3`,
          [corpoMensagem.substring(0, 200), nomeContato, conversaId]
        );
      } else {
        // Tenta matching automático com empresas_clientes por telefone
        const cleanChatPhone = chatId.replace(/[^0-9]/g, '');
        let empresaMatchId = null;
        if (cleanChatPhone.length >= 8) {
          try {
            const matchResult = await pool.query(
              `SELECT id FROM empresas_clientes 
               WHERE telefone_whatsapp IS NOT NULL 
                 AND regexp_replace(telefone_whatsapp, '[^0-9]', '', 'g') LIKE '%' || $1 || '%'
               LIMIT 1`,
              [cleanChatPhone.slice(-8)]
            );
            if (matchResult.rows.length > 0) {
              empresaMatchId = matchResult.rows[0].id;
            }
          } catch (mErr) {
            console.warn('[Auto-Match Empresa Warning]:', mErr.message);
          }
        }

        const novaConversa = await pool.query(
          `INSERT INTO conversas_whatsapp 
           (chat_id, nome_contato, sessao_waha, numero_destino, setor_atual, status_atendimento, ultima_mensagem_preview, ultima_mensagem_at, empresa_id)
           VALUES ($1, $2, $3, $4, $5, 'triagem', $6, CURRENT_TIMESTAMP, $7)
           RETURNING id`,
          [chatId, nomeContato, session, session, setorInicial, corpoMensagem.substring(0, 200), empresaMatchId]
        );
        conversaId = novaConversa.rows[0].id;
      }

      // 2. Insere a mensagem inbound no banco
      await pool.query(
        `INSERT INTO mensagens (conversa_id, direcao, tipo, conteudo, waha_message_id)
         VALUES ($1, 'inbound', $2, $3, $4)`,
        [conversaId, payload.hasMedia ? 'documento' : 'texto', corpoMensagem, wahaMsgId]
      );

      console.log(`[WAHA Inbound]: Mensagem de ${nomeContato} (${chatId}) salva na sessão ${session}`);

      // 3. Auto-Triagem Inteligente VitaCare (Direcionamento de Filas)
      const input = (corpoMensagem || '').trim();
      let respostaTriagem = null;
      let novoSetor = null;
      let novoStatus = null;

      if (conversaResult.rows.length === 0 || conversaResult.rows[0].status_atendimento === 'triagem') {
        if (input === '1') {
          novoSetor = 'comercial';
          novoStatus = 'em_espera';
          respostaTriagem = '✅ Você foi direcionado para a *Fila Comercial & Novas Propostas* da VitaCare. Em instantes um de nossos consultores dará continuidade.';
        } else if (input === '2') {
          novoSetor = 'agendamento';
          novoStatus = 'em_espera';
          respostaTriagem = '✅ Você foi direcionado para a *Fila de Agendamento RH (Exames Clínicos e Complementares)* da VitaCare. Em instantes nossa equipe responderá.';
        } else if (input === '3') {
          novoSetor = 'tecnico';
          novoStatus = 'em_espera';
          respostaTriagem = '✅ Você foi direcionado para o *Suporte Técnico SST (Laudos PGR/PCMSO e eSocial)* da VitaCare. Um engenheiro/técnico responderá em breve.';
        } else if (conversaResult.rows.length === 0) {
          respostaTriagem = `*VitaCare Gestão em Saúde Ocupacional* 🩺\nOlá, ${nomeContato}! Para agilizar seu atendimento, por favor digite o número da opção desejada:\n\n*1* - Comercial & Novas Propostas\n*2* - Agendamento RH (Exames Clínicos e Complementares)\n*3* - Suporte Técnico SST (Laudos PGR/PCMSO e eSocial S-2220/S-2240)`;
        }

        if (novoSetor) {
          await pool.query(
            'UPDATE conversas_whatsapp SET setor_atual = $1, status_atendimento = $2 WHERE id = $3',
            [novoSetor, novoStatus, conversaId]
          );
        }

        // Auto-resposta só é enviada se a flag AUTO_RESPOSTA_ATIVA estiver explicitamente true
        if (respostaTriagem && AUTO_RESPOSTA_ATIVA) {
          try {
            await fetch(`${WAHA_URL}/api/sendText`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-Api-Key': WAHA_API_KEY,
              },
              body: JSON.stringify({
                session: session,
                chatId: chatId,
                text: respostaTriagem,
              }),
            });
            await pool.query(
              `INSERT INTO mensagens (conversa_id, direcao, tipo, conteudo, lida)
               VALUES ($1, 'outbound', 'texto', $2, TRUE)`,
              [conversaId, respostaTriagem]
            );
          } catch (autoErr) {
            console.warn('[Auto-Triagem Warning]:', autoErr.message);
          }
        } else if (respostaTriagem && !AUTO_RESPOSTA_ATIVA) {
          console.log(`[Modo Humano / IA Pausada]: Nenhuma mensagem automática enviada para ${chatId}. Atendimento em espera na fila ${novoSetor || setorInicial}.`);
        }
      }
    }
  } catch (err) {
    console.error('[Webhook WAHA Error]:', err);
  }
});

// ------------------------------------------------------------------------------
// 3. ROTAS DA CENTRAL DE ATENDIMENTO
// ------------------------------------------------------------------------------

// Listar conversas ativas com contagem e filtros
app.get('/api/conversas', authMiddleware, async (req, res) => {
  const { setor, status, busca } = req.query;

  try {
    let query = `
      SELECT 
        c.id, c.chat_id, c.nome_contato, c.sessao_waha, c.numero_destino,
        c.setor_atual, c.status_atendimento, c.ultima_mensagem_preview, c.ultima_mensagem_at,
        e.id as empresa_id, e.razao_social, e.nome_fantasia, e.cnpj,
        o.id as atendente_id, o.nome as atendente_nome,
        (SELECT COUNT(*) FROM mensagens m WHERE m.conversa_id = c.id AND m.lida = FALSE AND m.direcao = 'inbound') as nao_lidas
      FROM conversas_whatsapp c
      LEFT JOIN empresas_clientes e ON c.empresa_id = e.id
      LEFT JOIN operadores o ON c.atendente_id = o.id
      WHERE 1=1
    `;
    const params = [];

    // Isolamento Estrito de Setor (RBAC Zero-Trust):
    // Se o usuário for operador comum, força visualização restrita ao seu setor_padrao
    if (req.user.role !== 'admin') {
      params.push(req.user.setor_padrao);
      query += ` AND c.setor_atual = $${params.length}`;
    } else if (setor && setor !== 'todos') {
      params.push(setor);
      query += ` AND c.setor_atual = $${params.length}`;
    }

    if (status && status !== 'todos') {
      params.push(status);
      query += ` AND c.status_atendimento = $${params.length}`;
    }

    if (busca) {
      params.push(`%${busca}%`);
      query += ` AND (c.nome_contato ILIKE $${params.length} OR c.chat_id ILIKE $${params.length} OR e.nome_fantasia ILIKE $${params.length} OR e.cnpj ILIKE $${params.length})`;
    }

    query += ' ORDER BY c.ultima_mensagem_at DESC LIMIT 100';

    const result = await pool.query(query, params);
    return res.json(result.rows);
  } catch (err) {
    console.error('[List Conversas Error]:', err);
    return res.status(500).json({ error: 'Erro ao listar conversas' });
  }
});

// Obter histórico de mensagens de uma conversa
app.get('/api/conversas/:id/mensagens', authMiddleware, async (req, res) => {
  const { id } = req.params;

  try {
    // Isolamento de Setor: Operador só lê mensagens do seu setor
    const convCheck = await pool.query('SELECT setor_atual FROM conversas_whatsapp WHERE id = $1', [id]);
    if (convCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Conversa não encontrada' });
    }
    if (req.user.role !== 'admin' && convCheck.rows[0].setor_atual !== req.user.setor_padrao) {
      return res.status(403).json({ error: `Acesso negado: atendimento restrito à fila ${convCheck.rows[0].setor_atual}` });
    }

    const result = await pool.query(
      `SELECT m.id, m.conversa_id, m.direcao, m.tipo, m.conteudo, m.midia_url, m.created_at, m.lida,
              o.nome as operador_nome
       FROM mensagens m
       LEFT JOIN operadores o ON m.operador_id = o.id
       WHERE m.conversa_id = $1
       ORDER BY m.created_at ASC`,
      [id]
    );

    // Marca as mensagens recebidas como lidas
    await pool.query(
      'UPDATE mensagens SET lida = TRUE WHERE conversa_id = $1 AND direcao = $2',
      [id, 'inbound']
    );

    return res.json(result.rows);
  } catch (err) {
    console.error('[Get Mensagens Error]:', err);
    return res.status(500).json({ error: 'Erro ao obter mensagens' });
  }
});

// Enviar mensagem (Outbound via WAHA + Gravação no PostgreSQL)
app.post('/api/conversas/:id/mensagens', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const { texto } = req.body;

  if (!texto || !texto.trim()) {
    return res.status(400).json({ error: 'Texto da mensagem é obrigatório' });
  }

  try {
    // 1. Obtém a conversa e valida permissão do operador
    const convResult = await pool.query(
      'SELECT chat_id, sessao_waha, setor_atual FROM conversas_whatsapp WHERE id = $1',
      [id]
    );

    if (convResult.rows.length === 0) {
      return res.status(404).json({ error: 'Conversa não encontrada' });
    }

    const { chat_id, sessao_waha, setor_atual } = convResult.rows[0];

    if (req.user.role !== 'admin' && setor_atual !== req.user.setor_padrao) {
      return res.status(403).json({ error: `Acesso negado: você só pode responder conversas da sua fila (${req.user.setor_padrao})` });
    }

    // 2. Dispara no WAHA
    let wahaId = null;
    try {
      const response = await fetch(`${WAHA_URL}/api/sendText`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Api-Key': WAHA_API_KEY,
        },
        body: JSON.stringify({
          session: sessao_waha,
          chatId: chat_id,
          text: texto.trim(),
        }),
      });

      if (response.ok) {
        const data = await response.json();
        wahaId = data?.id;
      } else {
        console.warn('[WAHA Warning]: Resposta não-200 do WAHA ao enviar mensagem');
      }
    } catch (wahaErr) {
      console.error('[WAHA Send Error]:', wahaErr.message);
      // Continua para gravar localmente no banco para não perder a resposta do operador
    }

    // 3. Grava no PostgreSQL
    const msgResult = await pool.query(
      `INSERT INTO mensagens (conversa_id, direcao, operador_id, tipo, conteudo, waha_message_id, lida)
       VALUES ($1, 'outbound', $2, 'texto', $3, $4, TRUE)
       RETURNING *`,
      [id, req.user.id, texto.trim(), wahaId]
    );

    // 4. Atualiza preview na conversa e atribui atendente se estiver em triagem
    await pool.query(
      `UPDATE conversas_whatsapp 
       SET ultima_mensagem_preview = $1, ultima_mensagem_at = CURRENT_TIMESTAMP, 
           status_atendimento = CASE WHEN status_atendimento = 'triagem' THEN 'em_atendimento' ELSE status_atendimento END,
           atendente_id = COALESCE(atendente_id, $2)
       WHERE id = $3`,
      [texto.trim().substring(0, 200), req.user.id, id]
    );

    const novaMensagem = msgResult.rows[0];
    novaMensagem.operador_nome = req.user.nome;

    return res.status(201).json(novaMensagem);
  } catch (err) {
    console.error('[Send Message Error]:', err);
    return res.status(500).json({ error: 'Erro ao enviar mensagem' });
  }
});

// Transferir conversa de setor ou atribuir atendente
app.patch('/api/conversas/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const { setor_atual, status_atendimento, atendente_id, empresa_id } = req.body;

  try {
    const fields = [];
    const values = [];

    if (setor_atual) {
      values.push(setor_atual);
      fields.push(`setor_atual = $${values.length}`);
    }
    if (status_atendimento) {
      values.push(status_atendimento);
      fields.push(`status_atendimento = $${values.length}`);
    }
    if (atendente_id !== undefined) {
      values.push(atendente_id || null);
      fields.push(`atendente_id = $${values.length}`);
    }
    if (empresa_id !== undefined) {
      values.push(empresa_id || null);
      fields.push(`empresa_id = $${values.length}`);
    }

    if (fields.length === 0) {
      return res.status(400).json({ error: 'Nenhum campo fornecido para atualização' });
    }

    values.push(id);
    const query = `UPDATE conversas_whatsapp SET ${fields.join(', ')} WHERE id = $${values.length} RETURNING *`;
    const result = await pool.query(query, values);

    return res.json(result.rows[0]);
  } catch (err) {
    console.error('[Update Conversa Error]:', err);
    return res.status(500).json({ error: 'Erro ao atualizar conversa' });
  }
});

// ------------------------------------------------------------------------------
// 4. ROTAS DO QUADRO KANBAN (Demandas & Tarefas)
// ------------------------------------------------------------------------------

// Listar demandas do Kanban
app.get('/api/kanban', authMiddleware, async (req, res) => {
  const { setor } = req.query;

  try {
    let query = `
      SELECT d.*, 
             e.razao_social as empresa_nome, e.cnpj as empresa_cnpj,
             o.nome as responsavel_nome
      FROM demandas_kanban d
      LEFT JOIN empresas_clientes e ON d.empresa_id = e.id
      LEFT JOIN operadores o ON d.responsavel_id = o.id
      WHERE 1=1
    `;
    const params = [];

    // Isolamento Estrito de Setor no Kanban (RBAC):
    if (req.user.role !== 'admin') {
      params.push(req.user.setor_padrao);
      query += ` AND d.setor = $${params.length}`;
    } else if (setor && setor !== 'todos') {
      params.push(setor);
      query += ` AND d.setor = $${params.length}`;
    }

    query += ' ORDER BY d.prioridade DESC, d.created_at DESC';

    const result = await pool.query(query, params);
    return res.json(result.rows);
  } catch (err) {
    console.error('[Kanban List Error]:', err);
    return res.status(500).json({ error: 'Erro ao carregar quadro Kanban' });
  }
});

// Criar nova demanda (avulsa ou via conversa do WhatsApp)
app.post('/api/kanban', authMiddleware, async (req, res) => {
  const { titulo, descricao, empresa_id, conversa_origem_id, setor, prioridade, prazo_limite, tipo_demanda } = req.body;

  if (!titulo) {
    return res.status(400).json({ error: 'Título é obrigatório' });
  }

  // Operadores só criam demandas no seu próprio setor
  const setorFinal = req.user.role === 'admin' ? (setor || 'comercial') : req.user.setor_padrao;

  try {
    const result = await pool.query(
      `INSERT INTO demandas_kanban 
       (titulo, descricao, empresa_id, conversa_origem_id, setor, prioridade, prazo_limite, tipo_demanda, responsavel_id, status_coluna)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'triagem')
       RETURNING *`,
      [
        titulo.trim(),
        descricao || null,
        empresa_id || null,
        conversa_origem_id || null,
        setorFinal,
        prioridade || 'media',
        prazo_limite || null,
        tipo_demanda || 'atendimento_geral',
        req.user.id,
      ]
    );

    return res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('[Kanban Create Error]:', err);
    return res.status(500).json({ error: 'Erro ao criar demanda no Kanban' });
  }
});

// Obter detalhes completos da demanda Kanban + Comentários (com isolamento de setor RLS)
app.get('/api/kanban/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;

  try {
    const cardResult = await pool.query(
      `SELECT d.*, 
              e.razao_social as empresa_nome, e.cnpj as empresa_cnpj,
              o.nome as responsavel_nome, o.avatar_url as responsavel_avatar,
              c_orig.numero_destino as conversa_numero, c_orig.nome_contato as conversa_cliente
       FROM demandas_kanban d
       LEFT JOIN empresas_clientes e ON d.empresa_id = e.id
       LEFT JOIN operadores o ON d.responsavel_id = o.id
       LEFT JOIN conversas_whatsapp c_orig ON d.conversa_origem_id = c_orig.id
       WHERE d.id = $1`,
      [id]
    );

    if (cardResult.rows.length === 0) {
      return res.status(404).json({ error: 'Demanda não encontrada' });
    }

    const demanda = cardResult.rows[0];

    // Isolamento Estrito de Setor (RLS): Operador só acessa demandas do seu próprio setor
    if (req.user.role !== 'admin' && demanda.setor !== req.user.setor_padrao) {
      return res.status(403).json({ error: 'Acesso negado: você não tem permissão para visualizar demandas deste setor' });
    }

    // Buscar comentários associados em ordem cronológica
    const comentariosResult = await pool.query(
      `SELECT c.id, c.demanda_id, c.operador_id, c.comentario, c.created_at,
              op.nome as operador_nome, op.avatar_url as operador_avatar, 
              op.role as operador_role, op.setor_padrao as operador_setor
       FROM demandas_comentarios c
       LEFT JOIN operadores op ON c.operador_id = op.id
       WHERE c.demanda_id = $1
       ORDER BY c.created_at ASC`,
      [id]
    );

    return res.json({
      demanda,
      comentarios: comentariosResult.rows,
    });
  } catch (err) {
    console.error('[Kanban Detail Error]:', err);
    return res.status(500).json({ error: 'Erro ao obter detalhes da demanda' });
  }
});

// Edição completa da Demanda Kanban (título, descrição, prioridade, setor, responsável, prazo, coluna)
app.put('/api/kanban/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const { titulo, descricao, setor, prioridade, status_coluna, responsavel_id, prazo_limite, tipo_demanda } = req.body;

  try {
    const cardCheck = await pool.query('SELECT * FROM demandas_kanban WHERE id = $1', [id]);
    if (cardCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Demanda não encontrada' });
    }
    const atual = cardCheck.rows[0];

    // Isolamento Estrito de Setor (RLS)
    if (req.user.role !== 'admin' && atual.setor !== req.user.setor_padrao) {
      return res.status(403).json({ error: 'Acesso negado: você só pode alterar demandas do seu setor' });
    }

    const fields = [];
    const values = [];

    if (titulo && titulo.trim()) {
      values.push(titulo.trim());
      fields.push(`titulo = $${values.length}`);
    }

    if (descricao !== undefined) {
      values.push(descricao ? descricao.trim() : null);
      fields.push(`descricao = $${values.length}`);
    }

    // Apenas admin pode transferir setor da demanda
    if (setor) {
      const setorFinal = req.user.role === 'admin' ? setor : req.user.setor_padrao;
      values.push(setorFinal);
      fields.push(`setor = $${values.length}`);
    }

    if (prioridade) {
      values.push(prioridade);
      fields.push(`prioridade = $${values.length}`);
    }

    if (tipo_demanda) {
      values.push(tipo_demanda);
      fields.push(`tipo_demanda = $${values.length}`);
    }

    if (responsavel_id !== undefined) {
      values.push(responsavel_id || null);
      fields.push(`responsavel_id = $${values.length}`);
    }

    if (prazo_limite !== undefined) {
      values.push(prazo_limite ? new Date(prazo_limite) : null);
      fields.push(`prazo_limite = $${values.length}`);
    }

    if (status_coluna) {
      values.push(status_coluna);
      fields.push(`status_coluna = $${values.length}`);
      if (status_coluna === 'concluido') {
        fields.push(`concluido_at = CURRENT_TIMESTAMP`);
      }
    }

    fields.push(`updated_at = CURRENT_TIMESTAMP`);

    values.push(id);
    const query = `UPDATE demandas_kanban SET ${fields.join(', ')} WHERE id = $${values.length} RETURNING *`;
    const result = await pool.query(query, values);

    return res.json(result.rows[0]);
  } catch (err) {
    console.error('[Kanban Full Update Error]:', err);
    return res.status(500).json({ error: 'Erro ao salvar alterações da demanda' });
  }
});

// Inserir comentário na timeline da Demanda
app.post('/api/kanban/:id/comentarios', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const { comentario } = req.body;

  if (!comentario || !comentario.trim()) {
    return res.status(400).json({ error: 'Comentário não pode estar vazio' });
  }

  try {
    const cardCheck = await pool.query('SELECT setor FROM demandas_kanban WHERE id = $1', [id]);
    if (cardCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Demanda não encontrada' });
    }

    // RLS Setorial
    if (req.user.role !== 'admin' && cardCheck.rows[0].setor !== req.user.setor_padrao) {
      return res.status(403).json({ error: 'Acesso negado: você só pode comentar em demandas do seu setor' });
    }

    const insertResult = await pool.query(
      `INSERT INTO demandas_comentarios (demanda_id, operador_id, comentario)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [id, req.user.id, comentario.trim()]
    );

    const novoComentario = insertResult.rows[0];

    // Buscar dados do autor para retorno imediato
    const autorResult = await pool.query(
      'SELECT nome as operador_nome, avatar_url as operador_avatar, role as operador_role, setor_padrao as operador_setor FROM operadores WHERE id = $1',
      [req.user.id]
    );

    return res.status(201).json({
      ...novoComentario,
      ...autorResult.rows[0],
    });
  } catch (err) {
    console.error('[Kanban Comment Error]:', err);
    return res.status(500).json({ error: 'Erro ao inserir comentário na demanda' });
  }
});

// Atualizar status / coluna do card Kanban
app.patch('/api/kanban/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const { status_coluna, prioridade, responsavel_id } = req.body;

  try {
    // Isolamento de Setor: Operador só altera cards do seu setor
    if (req.user.role !== 'admin') {
      const cardCheck = await pool.query('SELECT setor FROM demandas_kanban WHERE id = $1', [id]);
      if (cardCheck.rows.length === 0) return res.status(404).json({ error: 'Demanda não encontrada' });
      if (cardCheck.rows[0].setor !== req.user.setor_padrao) {
        return res.status(403).json({ error: 'Acesso negado: você só pode atualizar demandas do seu setor' });
      }
    }
    const fields = [];
    const values = [];

    if (status_coluna) {
      values.push(status_coluna);
      fields.push(`status_coluna = $${values.length}`);
      if (status_coluna === 'concluido') {
        fields.push(`concluido_at = CURRENT_TIMESTAMP`);
      }
    }
    if (prioridade) {
      values.push(prioridade);
      fields.push(`prioridade = $${values.length}`);
    }
    if (responsavel_id !== undefined) {
      values.push(responsavel_id || null);
      fields.push(`responsavel_id = $${values.length}`);
    }

    if (fields.length === 0) {
      return res.status(400).json({ error: 'Nenhum campo para atualizar' });
    }

    values.push(id);
    const query = `UPDATE demandas_kanban SET ${fields.join(', ')} WHERE id = $${values.length} RETURNING *`;
    const result = await pool.query(query, values);

    return res.json(result.rows[0]);
  } catch (err) {
    console.error('[Kanban Update Error]:', err);
    return res.status(500).json({ error: 'Erro ao atualizar demanda' });
  }
});

// ------------------------------------------------------------------------------
// 5. ROTAS DE EMPRESAS CLIENTES & CATÁLOGO GERENCIAL
// ------------------------------------------------------------------------------

// Catálogo Completo de Clientes com Ordenação e Filtro de Vencimento
app.get('/api/clientes', authMiddleware, async (req, res) => {
  const { busca, ordenar = 'nome_asc', filtro = 'todos' } = req.query;
  try {
    let query = `
      SELECT 
        e.id, 
        e.razao_social, 
        e.nome_fantasia, 
        e.cnpj, 
        e.telefone_whatsapp, 
        e.email_contato, 
        e.responsavel_rh, 
        e.grau_risco, 
        e.status,
        MAX(CASE WHEN v.tipo_documento = 'PGR' THEN v.data_vencimento END) as pgr_vencimento,
        MAX(CASE WHEN v.tipo_documento = 'PGR' THEN v.status_alerta END) as pgr_status,
        MAX(CASE WHEN v.tipo_documento = 'PCMSO' THEN v.data_vencimento END) as pcmso_vencimento,
        MAX(CASE WHEN v.tipo_documento = 'PCMSO' THEN v.status_alerta END) as pcmso_status,
        MIN(v.data_vencimento) as proximo_vencimento,
        COUNT(DISTINCT d.id) as total_demandas,
        COUNT(DISTINCT c.id) as total_conversas,
        COUNT(DISTINCT col.id) as total_colaboradores
      FROM empresas_clientes e
      LEFT JOIN vencimentos_documentos v ON v.empresa_id = e.id
      LEFT JOIN demandas_kanban d ON d.empresa_id = e.id AND d.status_coluna != 'concluido'
      LEFT JOIN conversas_whatsapp c ON c.empresa_id = e.id
      LEFT JOIN colaboradores col ON col.empresa_id = e.id
      WHERE e.status = 'ativo'
    `;
    const params = [];

    if (busca) {
      params.push(`%${busca}%`);
      query += ` AND (e.razao_social ILIKE $${params.length} OR e.nome_fantasia ILIKE $${params.length} OR e.cnpj ILIKE $${params.length})`;
    }

    query += ` GROUP BY e.id `;

    if (filtro === 'vencido') {
      query += ` HAVING MIN(v.data_vencimento) < CURRENT_DATE `;
    } else if (filtro === 'alerta_15d') {
      query += ` HAVING MIN(v.data_vencimento) >= CURRENT_DATE AND MIN(v.data_vencimento) <= CURRENT_DATE + INTERVAL '15 days' `;
    } else if (filtro === 'alerta_30d') {
      query += ` HAVING MIN(v.data_vencimento) > CURRENT_DATE + INTERVAL '15 days' AND MIN(v.data_vencimento) <= CURRENT_DATE + INTERVAL '30 days' `;
    } else if (filtro === 'alerta_60d') {
      query += ` HAVING MIN(v.data_vencimento) > CURRENT_DATE + INTERVAL '30 days' AND MIN(v.data_vencimento) <= CURRENT_DATE + INTERVAL '60 days' `;
    } else if (filtro === 'normal') {
      query += ` HAVING MIN(v.data_vencimento) > CURRENT_DATE + INTERVAL '60 days' OR MIN(v.data_vencimento) IS NULL `;
    }

    if (ordenar === 'nome_desc') {
      query += ` ORDER BY e.nome_fantasia DESC `;
    } else if (ordenar === 'vencimento_urgente') {
      query += ` ORDER BY proximo_vencimento ASC NULLS LAST `;
    } else if (ordenar === 'vencimento_distante') {
      query += ` ORDER BY proximo_vencimento DESC NULLS LAST `;
    } else {
      query += ` ORDER BY e.nome_fantasia ASC `;
    }

    query += ` LIMIT 250 `;

    const result = await pool.query(query, params);
    return res.json(result.rows);
  } catch (err) {
    console.error('Erro ao listar clientes:', err);
    return res.status(500).json({ error: 'Erro ao listar clientes' });
  }
});

// Detalhes Completos do Cliente (Laudos, Conversas WhatsApp, Colaboradores, Calendário)
app.get('/api/clientes/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  try {
    const empRes = await pool.query('SELECT * FROM empresas_clientes WHERE id = $1', [id]);
    if (empRes.rows.length === 0) {
      return res.status(404).json({ error: 'Empresa cliente não encontrada' });
    }
    const empresa = empRes.rows[0];

    // Laudos
    const laudosRes = await pool.query(
      'SELECT * FROM vencimentos_documentos WHERE empresa_id = $1 ORDER BY data_vencimento DESC',
      [id]
    );

    // Conversas WhatsApp
    const conversasRes = await pool.query(`
      SELECT c.*, op.nome as atendente_nome 
      FROM conversas_whatsapp c
      LEFT JOIN operadores op ON op.id = c.atendente_id
      WHERE c.empresa_id = $1 
      ORDER BY c.ultima_mensagem_at DESC
    `, [id]);

    // Colaboradores
    const colabRes = await pool.query(
      'SELECT * FROM colaboradores WHERE empresa_id = $1 ORDER BY nome ASC',
      [id]
    );

    // Demandas Kanban
    const demandasRes = await pool.query(
      'SELECT * FROM demandas_kanban WHERE empresa_id = $1 ORDER BY created_at DESC',
      [id]
    );

    return res.json({
      empresa,
      laudos: laudosRes.rows,
      conversas: conversasRes.rows,
      colaboradores: colabRes.rows,
      demandas: demandasRes.rows
    });
  } catch (err) {
    console.error('Erro ao buscar detalhes do cliente:', err);
    return res.status(500).json({ error: 'Erro ao buscar detalhes do cliente' });
  }
});

// Vincular Conversa do WhatsApp a uma Empresa Cliente
app.post('/api/conversas/:id/vincular-empresa', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const { empresa_id } = req.body;
  try {
    const convRes = await pool.query('SELECT * FROM conversas_whatsapp WHERE id = $1', [id]);
    if (convRes.rows.length === 0) return res.status(404).json({ error: 'Conversa não encontrada' });
    const conv = convRes.rows[0];

    await pool.query('UPDATE conversas_whatsapp SET empresa_id = $1 WHERE id = $2', [empresa_id, id]);

    // Se a empresa não tiver telefone, memoriza o chat_id (extrai número)
    const numeroLimpo = (conv.chat_id || '').split('@')[0];
    if (numeroLimpo) {
      await pool.query(
        'UPDATE empresas_clientes SET telefone_whatsapp = COALESCE(telefone_whatsapp, $1) WHERE id = $2',
        [numeroLimpo, empresa_id]
      );
    }

    return res.json({ success: true, empresa_id });
  } catch (err) {
    console.error('Erro ao vincular conversa à empresa:', err);
    return res.status(500).json({ error: 'Erro ao vincular conversa à empresa' });
  }
});

app.get('/api/empresas', authMiddleware, async (req, res) => {
  const { busca } = req.query;
  try {
    let query = 'SELECT id, razao_social, nome_fantasia, cnpj, responsavel_rh, telefone_whatsapp FROM empresas_clientes WHERE status = $1';
    const params = ['ativo'];

    if (busca) {
      params.push(`%${busca}%`);
      query += ` AND (razao_social ILIKE $2 OR nome_fantasia ILIKE $2 OR cnpj ILIKE $2)`;
    }

    query += ' ORDER BY nome_fantasia ASC LIMIT 50';
    const result = await pool.query(query, params);
    return res.json(result.rows);
  } catch (err) {
    return res.status(500).json({ error: 'Erro ao buscar empresas' });
  }
});

// Listar operadores da equipe para seleção
app.get('/api/operadores', authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, nome, email, setor_padrao, role, avatar_url FROM operadores WHERE ativo = TRUE ORDER BY nome ASC'
    );
    return res.json(result.rows);
  } catch (err) {
    return res.status(500).json({ error: 'Erro ao listar operadores' });
  }
});

// ------------------------------------------------------------------------------
// ROTAS DE ADMINISTRAÇÃO EXECUTIVA (DASHBOARD COM FILTRO & GESTÃO DE USUÁRIOS)
// ------------------------------------------------------------------------------

// Dashboard com Métricas Reais do PostgreSQL e Filtro por Período
app.get('/api/admin/dashboard', authMiddleware, adminMiddleware, async (req, res) => {
  const { periodo = '30d' } = req.query;

  try {
    let dateFilterConversas = '';
    let dateFilterDemandas = '';
    let dateFilterMensagens = '';

    if (periodo === 'hoje') {
      dateFilterConversas = "created_at >= CURRENT_DATE";
      dateFilterDemandas = "created_at >= CURRENT_DATE";
      dateFilterMensagens = "created_at >= CURRENT_DATE";
    } else if (periodo === '7d') {
      dateFilterConversas = "created_at >= NOW() - INTERVAL '7 days'";
      dateFilterDemandas = "created_at >= NOW() - INTERVAL '7 days'";
      dateFilterMensagens = "created_at >= NOW() - INTERVAL '7 days'";
    } else if (periodo === '30d') {
      dateFilterConversas = "created_at >= NOW() - INTERVAL '30 days'";
      dateFilterDemandas = "created_at >= NOW() - INTERVAL '30 days'";
      dateFilterMensagens = "created_at >= NOW() - INTERVAL '30 days'";
    } else if (periodo === 'mes_atual') {
      dateFilterConversas = "created_at >= date_trunc('month', CURRENT_DATE)";
      dateFilterDemandas = "created_at >= date_trunc('month', CURRENT_DATE)";
      dateFilterMensagens = "created_at >= date_trunc('month', CURRENT_DATE)";
    } else {
      dateFilterConversas = '1=1';
      dateFilterDemandas = '1=1';
      dateFilterMensagens = '1=1';
    }

    // 1. KPIs Gerais
    const kpiConversas = await pool.query(
      `SELECT 
         COUNT(*) as total_conversas,
         COUNT(*) FILTER (WHERE status_atendimento IN ('triagem', 'em_atendimento')) as conversas_abertas,
         COUNT(*) FILTER (WHERE status_atendimento = 'aguardando') as conversas_aguardando,
         COUNT(*) FILTER (WHERE status_atendimento = 'encerrado') as conversas_resolvidas
       FROM conversas_whatsapp
       WHERE ${dateFilterConversas}`
    );

    const kpiMensagens = await pool.query(
      `SELECT 
         COUNT(*) as total_mensagens,
         COUNT(*) FILTER (WHERE direcao = 'inbound') as mensagens_recebidas,
         COUNT(*) FILTER (WHERE direcao = 'outbound') as mensagens_enviadas
       FROM mensagens
       WHERE ${dateFilterMensagens}`
    );

    const kpiDemandas = await pool.query(
      `SELECT 
         COUNT(*) as total_demandas,
         COUNT(*) FILTER (WHERE status_coluna = 'triagem') as demandas_triagem,
         COUNT(*) FILTER (WHERE status_coluna = 'em_analise') as demandas_analise,
         COUNT(*) FILTER (WHERE status_coluna = 'em_execucao') as demandas_execucao,
         COUNT(*) FILTER (WHERE status_coluna = 'concluido') as demandas_concluidas
       FROM demandas_kanban
       WHERE ${dateFilterDemandas}`
    );

    const kpiOperadores = await pool.query(
      `SELECT 
         COUNT(*) as total_operadores,
         COUNT(*) FILTER (WHERE ativo = TRUE) as operadores_ativos
       FROM operadores`
    );

    // 2. Distribuição por Setor
    const setorConversas = await pool.query(
      `SELECT setor_atual as setor, COUNT(*) as total 
       FROM conversas_whatsapp 
       WHERE ${dateFilterConversas} 
       GROUP BY setor_atual`
    );

    const setorDemandas = await pool.query(
      `SELECT setor, COUNT(*) as total 
       FROM demandas_kanban 
       WHERE ${dateFilterDemandas} 
       GROUP BY setor`
    );

    // 3. Top Empresas mais atendidas
    const dateFilterDemandasEmp = dateFilterDemandas.replace('created_at', 'd.created_at');
    const topEmpresas = await pool.query(
      `SELECT e.id, e.razao_social, e.cnpj, COUNT(d.id) as total_demandas
       FROM empresas_clientes e
       JOIN demandas_kanban d ON d.empresa_id = e.id
       WHERE ${dateFilterDemandasEmp}
       GROUP BY e.id, e.razao_social, e.cnpj
       ORDER BY total_demandas DESC
       LIMIT 5`
    );

    // 4. Desempenho por Operador
    const operadoresDesempenho = await pool.query(
      `SELECT o.id, o.nome, o.email, o.setor_padrao, o.role, o.avatar_url, o.ativo,
              COUNT(d.id) as demandas_atribuidas,
              COUNT(d.id) FILTER (WHERE d.status_coluna = 'concluido') as demandas_concluidas
       FROM operadores o
       LEFT JOIN demandas_kanban d ON d.responsavel_id = o.id AND ${dateFilterDemandasEmp}
       WHERE o.ativo = TRUE
       GROUP BY o.id, o.nome, o.email, o.setor_padrao, o.role, o.avatar_url, o.ativo
       ORDER BY demandas_atribuidas DESC`
    );

    const totalD = parseInt(kpiDemandas.rows[0].total_demandas || 0, 10);
    const concluidasD = parseInt(kpiDemandas.rows[0].demandas_concluidas || 0, 10);
    const taxaConclusao = totalD > 0 ? Math.round((concluidasD / totalD) * 100) : 0;

    return res.json({
      periodo,
      kpis: {
        conversas: kpiConversas.rows[0],
        mensagens: kpiMensagens.rows[0],
        demandas: {
          ...kpiDemandas.rows[0],
          taxa_conclusao: taxaConclusao,
        },
        operadores: kpiOperadores.rows[0],
      },
      distribuicao_setor: {
        conversas: setorConversas.rows,
        demandas: setorDemandas.rows,
      },
      top_empresas: topEmpresas.rows,
      operadores_desempenho: operadoresDesempenho.rows,
    });
  } catch (err) {
    console.error('[Admin Dashboard Error]:', err);
    return res.status(500).json({ error: 'Erro ao gerar métricas do dashboard' });
  }
});

// Listagem Completa de Usuários / Operadores para Gestão Admin
app.get('/api/admin/operadores', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, nome, email, setor_padrao, role, whatsapp, ativo, avatar_url, created_at
       FROM operadores
       ORDER BY role ASC, nome ASC`
    );
    return res.json(result.rows);
  } catch (err) {
    console.error('[Admin Operadores List Error]:', err);
    return res.status(500).json({ error: 'Erro ao listar usuários para administração' });
  }
});

// Criar Novo Operador / Usuário
app.post('/api/admin/operadores', authMiddleware, adminMiddleware, async (req, res) => {
  const { nome, email, senha, setor_padrao, role, whatsapp, avatar_url } = req.body;

  if (!nome || !email || !senha) {
    return res.status(400).json({ error: 'Nome, E-mail e Senha são obrigatórios' });
  }

  const roleFinal = role || 'operador';
  const setorFinal = setor_padrao || 'comercial';

  if (!['admin', 'supervisor', 'operador'].includes(roleFinal)) {
    return res.status(400).json({ error: 'Cargo/Role inválido' });
  }

  if (!['comercial', 'agendamento', 'tecnico', 'gestao'].includes(setorFinal)) {
    return res.status(400).json({ error: 'Setor padrão inválido' });
  }

  try {
    // Checar se já existe e-mail
    const emailCheck = await pool.query('SELECT id FROM operadores WHERE LOWER(email) = LOWER($1)', [email.trim()]);
    if (emailCheck.rows.length > 0) {
      return res.status(400).json({ error: 'Já existe um operador cadastrado com este e-mail' });
    }

    const salt = await bcrypt.genSalt(10);
    const senhaHash = await bcrypt.hash(senha.trim(), salt);

    const insertResult = await pool.query(
      `INSERT INTO operadores 
       (nome, email, senha_hash, setor_padrao, role, whatsapp, avatar_url, ativo)
       VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
       RETURNING id, nome, email, setor_padrao, role, whatsapp, avatar_url, ativo, created_at`,
      [
        nome.trim(),
        email.trim().toLowerCase(),
        senhaHash,
        setorFinal,
        roleFinal,
        whatsapp ? whatsapp.trim() : null,
        avatar_url || null,
      ]
    );

    return res.status(201).json(insertResult.rows[0]);
  } catch (err) {
    console.error('[Admin Create Operador Error]:', err);
    return res.status(500).json({ error: 'Erro ao cadastrar novo operador' });
  }
});

// Atualizar Usuário Existente (Cargo, Setor, Liberações, Ativo, Senha opcional)
app.put('/api/admin/operadores/:id', authMiddleware, adminMiddleware, async (req, res) => {
  const { id } = req.params;
  const { nome, email, senha, setor_padrao, role, whatsapp, ativo, avatar_url } = req.body;

  try {
    const opCheck = await pool.query('SELECT * FROM operadores WHERE id = $1', [id]);
    if (opCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Operador não encontrado' });
    }

    const fields = [];
    const values = [];

    if (nome && nome.trim()) {
      values.push(nome.trim());
      fields.push(`nome = $${values.length}`);
    }

    if (email && email.trim()) {
      const emailLower = email.trim().toLowerCase();
      // Checar se outro usuário já usa esse email
      const dupCheck = await pool.query('SELECT id FROM operadores WHERE LOWER(email) = $1 AND id != $2', [emailLower, id]);
      if (dupCheck.rows.length > 0) {
        return res.status(400).json({ error: 'Este e-mail já está em uso por outro operador' });
      }
      values.push(emailLower);
      fields.push(`email = $${values.length}`);
    }

    if (role) {
      if (!['admin', 'supervisor', 'operador'].includes(role)) {
        return res.status(400).json({ error: 'Cargo/Role inválido' });
      }
      values.push(role);
      fields.push(`role = $${values.length}`);
    }

    if (setor_padrao) {
      if (!['comercial', 'agendamento', 'tecnico', 'gestao'].includes(setor_padrao)) {
        return res.status(400).json({ error: 'Setor padrão inválido' });
      }
      values.push(setor_padrao);
      fields.push(`setor_padrao = $${values.length}`);
    }

    if (whatsapp !== undefined) {
      values.push(whatsapp ? whatsapp.trim() : null);
      fields.push(`whatsapp = $${values.length}`);
    }

    if (avatar_url !== undefined) {
      values.push(avatar_url);
      fields.push(`avatar_url = $${values.length}`);
    }

    if (ativo !== undefined) {
      values.push(Boolean(ativo));
      fields.push(`ativo = $${values.length}`);
    }

    if (senha && senha.trim()) {
      if (senha.trim().length < 6) {
        return res.status(400).json({ error: 'A nova senha deve ter no mínimo 6 caracteres' });
      }
      const salt = await bcrypt.genSalt(10);
      const hash = await bcrypt.hash(senha.trim(), salt);
      values.push(hash);
      fields.push(`senha_hash = $${values.length}`);
    }

    if (fields.length === 0) {
      return res.status(400).json({ error: 'Nenhum campo informado para atualização' });
    }

    values.push(id);
    const query = `UPDATE operadores SET ${fields.join(', ')} WHERE id = $${values.length} RETURNING id, nome, email, setor_padrao, role, whatsapp, avatar_url, ativo, created_at`;
    const result = await pool.query(query, values);

    return res.json(result.rows[0]);
  } catch (err) {
    console.error('[Admin Update Operador Error]:', err);
    return res.status(500).json({ error: 'Erro ao atualizar dados do operador' });
  }
});

// Desativar / Bloquear Operador (Soft Delete)
app.delete('/api/admin/operadores/:id', authMiddleware, adminMiddleware, async (req, res) => {
  const { id } = req.params;

  if (id === req.user.id) {
    return res.status(400).json({ error: 'Você não pode desativar seu próprio usuário' });
  }

  try {
    const result = await pool.query(
      'UPDATE operadores SET ativo = FALSE WHERE id = $1 RETURNING id, nome, email, ativo',
      [id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Operador não encontrado' });
    }
    return res.json({ message: 'Operador desativado com sucesso', operador: result.rows[0] });
  } catch (err) {
    console.error('[Admin Deactivate Operador Error]:', err);
    return res.status(500).json({ error: 'Erro ao desativar operador' });
  }
});

// ------------------------------------------------------------------------------
// 6. ROTAS DE GERENCIAMENTO DE SESSÕES WAHA (WhatsApp - EXCLUSIVO DIRETORIA)
// ------------------------------------------------------------------------------
app.get('/api/waha/sessions', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const response = await fetch(`${WAHA_URL}/api/sessions`, {
      headers: { 'X-Api-Key': WAHA_API_KEY },
    });
    if (!response.ok) {
      return res.status(response.status).json({ error: 'Erro ao consultar WAHA' });
    }
    const data = await response.json();
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/waha/sessions/:session/start', authMiddleware, adminMiddleware, async (req, res) => {
  const { session } = req.params;
  try {
    await fetch(`${WAHA_URL}/api/sessions/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': WAHA_API_KEY },
      body: JSON.stringify({ name: session }),
    }).catch(() => {});

    const response = await fetch(`${WAHA_URL}/api/sessions/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': WAHA_API_KEY },
      body: JSON.stringify({
        name: session,
        config: {
          webhooks: [{ url: 'http://vitacare-app:3000/webhook/waha', events: ['message'] }]
        }
      }),
    });
    const data = await response.json();
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/waha/sessions/:session/qr', authMiddleware, adminMiddleware, async (req, res) => {
  const { session } = req.params;
  try {
    let response = await fetch(`${WAHA_URL}/api/${session}/auth/qr`, {
      headers: { 'X-Api-Key': WAHA_API_KEY },
    });

    if (!response.ok) {
      // Reinicia sessão se expirou para obter novo QR
      await fetch(`${WAHA_URL}/api/sessions/stop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Api-Key': WAHA_API_KEY },
        body: JSON.stringify({ name: session }),
      }).catch(() => {});

      await fetch(`${WAHA_URL}/api/sessions/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Api-Key': WAHA_API_KEY },
        body: JSON.stringify({
          name: session,
          config: {
            webhooks: [{ url: 'http://vitacare-app:3000/webhook/waha', events: ['message'] }]
          }
        }),
      });

      await new Promise(r => setTimeout(r, 1500));

      response = await fetch(`${WAHA_URL}/api/${session}/auth/qr`, {
        headers: { 'X-Api-Key': WAHA_API_KEY },
      });
    }

    if (!response.ok) {
      return res.status(404).json({ error: 'QR Code indisponível ou sessão já conectada' });
    }

    const contentType = response.headers.get('content-type') || 'image/png';
    res.setHeader('Content-Type', contentType);
    const buffer = await response.arrayBuffer();
    return res.send(Buffer.from(buffer));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Fallback para SPA
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Inicialização
app.listen(PORT, '0.0.0.0', () => {
  console.log(`[VitaCare Central Atendimento] Rodando na porta ${PORT}`);
  console.log(`[Soberano Mode]: Conectado ao PostgreSQL em ${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || '5432'}`);
});
