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
const crypto = require('crypto');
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
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ------------------------------------------------------------------------------
// MIDDLEWARE DE AUTENTICAÇÃO (JWT)
// ------------------------------------------------------------------------------
const VISOES_PERMITIDAS = ['admin', 'comercial', 'agendamento', 'tecnico'];

const authMiddleware = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  const token = (authHeader && authHeader.startsWith('Bearer '))
    ? authHeader.split(' ')[1]
    : (req.query.token || null);

  if (!token) {
    return res.status(401).json({ error: 'Token de autenticação não fornecido' });
  }
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = { ...decoded };

    // Sincroniza setor_padrao, role e nome em tempo real do banco (evita JWT defasado após edição de operador)
    if (decoded.id) {
      try {
        const freshRes = await pool.query(
          'SELECT nome, role, setor_padrao, ativo FROM operadores WHERE id = $1',
          [decoded.id]
        );
        if (freshRes.rows.length > 0) {
          const fresh = freshRes.rows[0];
          if (fresh.ativo === false) {
            return res.status(403).json({ error: 'Usuário desativado.' });
          }
          req.user.nome = fresh.nome || req.user.nome;
          req.user.role = fresh.role || req.user.role;
          req.user.setor_padrao = fresh.setor_padrao || req.user.setor_padrao;
        }
      } catch (syncErr) {
        // Fallback silencioso para claims do JWT em caso de erro transitório
      }
    }

    // Seletor de cargo (modo de visualização): honrado SOMENTE se o token pertence a um
    // operador com a permissão pode_alternar_visao. Para os demais, o header é ignorado.
    const visaoSolicitada = (req.headers['x-view-as'] || '').toString().toLowerCase();
    if (decoded.pode_alternar_visao === true && VISOES_PERMITIDAS.includes(visaoSolicitada)) {
      req.user = visaoSolicitada === 'admin'
        ? { ...req.user, role: 'admin' }
        : { ...req.user, role: 'operador', setor_padrao: visaoSolicitada };
    }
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

// Middleware de Autenticação Exclusivo para o Portal do Cliente (RH da Empresa)
const clienteAuthMiddleware = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token de autenticação não fornecido' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (decoded.tipo !== 'portal_cliente' || !decoded.empresa_id) {
      return res.status(403).json({ error: 'Acesso negado: token inválido para o Portal do Cliente.' });
    }
    req.cliente = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Sessão expirada ou inválida. Faça login novamente no portal.' });
  }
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
      'SELECT id, nome, email, senha_hash, setor_padrao, role, whatsapp, ativo, pode_alternar_visao FROM operadores WHERE email = $1',
      [email.toLowerCase().trim()]
    );

    if (result.rows.length === 0) {
      // Fallback: verifica se o e-mail pertence a um cliente do Portal RH (usuarios_empresas)
      const portalRes = await pool.query(
        `SELECT u.id, u.empresa_id, u.nome, u.email, u.senha_hash, u.cargo_rh, u.ativo,
                e.razao_social, e.nome_fantasia, e.cnpj, e.status AS empresa_status
         FROM usuarios_empresas u
         JOIN empresas_clientes e ON u.empresa_id = e.id
         WHERE LOWER(u.email) = LOWER($1)`,
        [email.trim()]
      );
      if (portalRes.rows.length > 0) {
        const cli = portalRes.rows[0];
        if (!cli.ativo || cli.empresa_status !== 'ativo') {
          return res.status(403).json({ error: 'Acesso do cliente desativado. Contate o suporte da VitaCare.' });
        }
        const cliMatch = await bcrypt.compare(String(senha).trim(), cli.senha_hash);
        if (!cliMatch) {
          return res.status(401).json({ error: 'E-mail ou senha incorretos' });
        }
        await pool.query('UPDATE usuarios_empresas SET ultimo_login_at = NOW() WHERE id = $1', [cli.id]);
        const portalToken = jwt.sign(
          {
            id: cli.id,
            empresa_id: cli.empresa_id,
            nome: cli.nome,
            email: cli.email,
            tipo: 'portal_cliente',
            role: 'cliente',
          },
          JWT_SECRET,
          { expiresIn: '24h' }
        );
        return res.json({
          redirect_portal: true,
          portal_url: '/vitacare/portal',
          token: portalToken,
          usuario: {
            id: cli.id,
            nome: cli.nome,
            email: cli.email,
            cargo_rh: cli.cargo_rh,
            empresa: {
              id: cli.empresa_id,
              razao_social: cli.razao_social,
              nome_fantasia: cli.nome_fantasia,
              cnpj: cli.cnpj,
            },
          },
        });
      }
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
        pode_alternar_visao: operador.pode_alternar_visao === true,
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
        pode_alternar_visao: operador.pode_alternar_visao === true,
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
      'SELECT id, nome, email, setor_padrao, role, whatsapp, avatar_url, pode_alternar_visao, created_at FROM operadores WHERE id = $1',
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
      let avatarFinal = avatar_url;
      if (typeof avatar_url === 'string' && avatar_url.startsWith('data:image/')) {
        const fsLocal = require('fs');
        const matchMime = avatar_url.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i);
        const m = matchMime ? matchMime[1].toLowerCase() : 'jpg';
        const ext = m === 'jpeg' ? '.jpg' : '.' + m;
        const rawBase64 = avatar_url.split(',')[1] || '';
        const buffer = Buffer.from(rawBase64, 'base64');
        const uploadsDir = path.join(__dirname, 'public', 'img', 'uploads');
        if (!fsLocal.existsSync(uploadsDir)) {
          fsLocal.mkdirSync(uploadsDir, { recursive: true });
        }
        const safeUserId = String(req.user.id).replace(/[^a-zA-Z0-9_-]/g, '');
        const fileName = `avatar-${safeUserId}-${Date.now()}${ext}`;
        fsLocal.writeFileSync(path.join(uploadsDir, fileName), buffer);
        avatarFinal = `img/uploads/${fileName}`;
      }
      values.push(avatarFinal);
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
// 2. WEBHOOK INBOUND & OUTBOUND: RECEBIMENTO DO WAHA (Espelhamento Bidirecional)
//    [VITA-DEM-07] Deduplicação Atômica (Memória + ON CONFLICT) contra Race Condition
// ------------------------------------------------------------------------------
const wahaRecentMsgIds = new Map();
const wahaAutoReplyLocks = new Map();
const WAHA_DEDUPE_TTL_MS = 5 * 60 * 1000;
const WAHA_AUTOREPLY_COOLDOWN_MS = 30 * 1000;

// ID curto da mensagem (parte final de "true_<chat>_<ID>"): o mesmo ID chega com prefixos
// diferentes (@c.us vs @lid) no retorno do sendText e no webhook, então comparamos só o sufixo.
function idCurtoWaha(msgId) {
  if (!msgId) return null;
  const partes = String(msgId).split('_');
  return partes[partes.length - 1] || null;
}

// Normaliza sufixos de JID equivalentes (@s.whatsapp.net == @c.us)
function normalizarChatId(chatId) {
  return String(chatId || '').replace(/@s\.whatsapp\.net$/, '@c.us');
}

// Variantes do mesmo telefone BR com/sem o 9º dígito (55 + DDD + [9] + 8 dígitos)
function variantesChatId(chatId) {
  const m = /^(55\d{2})(9?)(\d{8})@c\.us$/.exec(chatId || '');
  if (!m) return [chatId];
  return [chatId, m[2] ? `${m[1]}${m[3]}@c.us` : `${m[1]}9${m[3]}@c.us`];
}

const wahaLidCache = new Map();

// Resolve contatos @lid para o número real (@c.us), evitando 2 conversas para o mesmo contato.
async function resolverChatId(session, chatIdBruto, jidAlt) {
  const chatId = normalizarChatId(chatIdBruto);
  if (!chatId.endsWith('@lid')) return chatId;
  const alt = normalizarChatId(jidAlt);
  if (alt.endsWith('@c.us')) { wahaLidCache.set(chatId, alt); return alt; }
  if (wahaLidCache.has(chatId)) return wahaLidCache.get(chatId);
  try {
    const r = await fetch(`${WAHA_URL}/api/${session}/lids/${encodeURIComponent(chatId)}`, {
      headers: { 'X-Api-Key': WAHA_API_KEY },
    });
    if (r.ok) {
      const d = await r.json().catch(() => null);
      const pn = normalizarChatId(d?.pn);
      if (pn.endsWith('@c.us')) { wahaLidCache.set(chatId, pn); return pn; }
    }
  } catch (e) {
    console.warn('[Resolver LID Warning]:', e.message);
  }
  return chatId;
}

// Funde conversas duplicadas do mesmo contato em uma só (mensagens, demandas e transferências migram junto)
async function mesclarConversas(destinoId, origemIds) {
  const ids = origemIds.filter(i => i && i !== destinoId);
  if (ids.length === 0) return;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('UPDATE mensagens SET conversa_id = $1 WHERE conversa_id = ANY($2::uuid[])', [destinoId, ids]);
    await client.query('UPDATE demandas_kanban SET conversa_origem_id = $1 WHERE conversa_origem_id = ANY($2::uuid[])', [destinoId, ids]);
    await client.query('UPDATE transferencias_seletivas SET conversa_id = $1 WHERE conversa_id = ANY($2::uuid[])', [destinoId, ids]);
    await client.query(
      `UPDATE conversas_whatsapp d SET
         empresa_id = COALESCE(d.empresa_id, (SELECT empresa_id FROM conversas_whatsapp WHERE id = ANY($2::uuid[]) AND empresa_id IS NOT NULL LIMIT 1)),
         atendente_id = COALESCE(d.atendente_id, (SELECT atendente_id FROM conversas_whatsapp WHERE id = ANY($2::uuid[]) AND atendente_id IS NOT NULL LIMIT 1))
       WHERE d.id = $1`, [destinoId, ids]);
    await client.query('DELETE FROM conversas_whatsapp WHERE id = ANY($1::uuid[])', [ids]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

function registrarOuChecarWahaMsgId(msgIdCompleto) {
  const msgId = idCurtoWaha(msgIdCompleto);
  if (!msgId) return false;
  const now = Date.now();
  if (wahaRecentMsgIds.size > 2000) {
    for (const [k, ts] of wahaRecentMsgIds.entries()) {
      if (now - ts > WAHA_DEDUPE_TTL_MS) wahaRecentMsgIds.delete(k);
    }
  }
  const prev = wahaRecentMsgIds.get(msgId);
  if (prev && now - prev < WAHA_DEDUPE_TTL_MS) {
    return true; // já processado / em processamento
  }
  wahaRecentMsgIds.set(msgId, now);
  return false;
}

function travarAutoRespostaConversa(conversaId) {
  const key = String(conversaId);
  const now = Date.now();
  const prev = wahaAutoReplyLocks.get(key);
  if (prev && now - prev < WAHA_AUTOREPLY_COOLDOWN_MS) {
    return false; // já respondeu nos últimos 30s
  }
  wahaAutoReplyLocks.set(key, now);
  if (wahaAutoReplyLocks.size > 500) {
    for (const [k, ts] of wahaAutoReplyLocks.entries()) {
      if (now - ts > WAHA_AUTOREPLY_COOLDOWN_MS) wahaAutoReplyLocks.delete(k);
    }
  }
  return true;
}

app.post('/webhook/waha', async (req, res) => {
  const { event, session, payload } = req.body;

  // Responde imediatamente com 200 OK para o WAHA
  res.status(200).json({ status: 'received' });

  try {
    if ((event === 'message' || event === 'message.any') && payload) {
      const isFromMe = payload.fromMe === true;

      // Se foi enviado pelo número (fromMe: true), o destinatário é o cliente
      // Se foi recebido (fromMe: false), o remetente é o cliente
      const chatIdBruto = isFromMe 
        ? (payload.to || payload._data?.key?.remoteJid || payload.from)
        : payload.from;

      if (!chatIdBruto || chatIdBruto === 'status@broadcast') return;

      const remoteJidAlt = payload._data?.key?.remoteJidAlt || payload._data?.key?.participantAlt || null;
      const chatId = await resolverChatId(session, chatIdBruto, remoteJidAlt);

      const wahaMsgId = payload.id || null;

      // Trava síncrona em memória ANTES de qualquer await (elimina race condition message + message.any)
      if (wahaMsgId && registrarOuChecarWahaMsgId(wahaMsgId)) {
        return;
      }

      // Evita duplicidade se a mensagem já foi salva previamente no banco
      if (wahaMsgId) {
        const existing = await pool.query('SELECT id FROM mensagens WHERE waha_message_id = $1', [wahaMsgId]);
        if (existing.rows.length > 0) return;
      }

      const pushName = payload._data?.pushName || payload._data?.notifyName || payload.pushName;
      const corpoMensagem = payload.body || (payload.hasMedia ? '[Mídia / Anexo]' : '');
      if (!corpoMensagem && !payload.hasMedia) return;

      // Mapeia a sessão para o setor padrão inicial
      let setorInicial = 'comercial';
      if (session === 'sessao_agendamento') setorInicial = 'agendamento';
      if (session === 'sessao_tecnico') setorInicial = 'tecnico';

      // 1. Localiza ou cria a conversa
      const candidatosChat = [...new Set([chatId, chatIdBruto, normalizarChatId(chatIdBruto), ...variantesChatId(chatId)])];
      const SQL_BUSCA_CONVERSA = `SELECT id, chat_id, setor_atual, status_atendimento, empresa_id, nome_contato
           FROM conversas_whatsapp WHERE chat_id = ANY($1) AND sessao_waha = $2
          ORDER BY (chat_id = $3) DESC, created_at ASC`;
      let conversaResult = await pool.query(SQL_BUSCA_CONVERSA, [candidatosChat, session, chatId]);

      // Mesmo contato com mais de uma conversa (@lid x @c.us, com/sem 9º dígito): funde em uma só
      if (conversaResult.rows.length > 1) {
        try {
          await mesclarConversas(conversaResult.rows[0].id, conversaResult.rows.slice(1).map(r => r.id));
        } catch (mErr) {
          console.warn('[Merge Conversas Warning]:', mErr.message);
        }
        conversaResult = await pool.query(SQL_BUSCA_CONVERSA, [candidatosChat, session, chatId]);
      }
      // Conversa existente com ID em formato antigo (ex.: @lid): passa a usar o ID canônico
      if (conversaResult.rows.length > 0 && conversaResult.rows[0].chat_id !== chatId) {
        await pool.query('UPDATE conversas_whatsapp SET chat_id = $1 WHERE id = $2', [chatId, conversaResult.rows[0].id]).catch(() => {});
      }

      let conversaId;
      if (conversaResult.rows.length > 0) {
        conversaId = conversaResult.rows[0].id;
        const nomeAtual = conversaResult.rows[0].nome_contato;
        const nomeAtualizado = (!nomeAtual || nomeAtual.replace(/[^0-9]/g, '').length >= 10) && pushName && !isFromMe
          ? pushName
          : (nomeAtual || pushName || chatId.split('@')[0]);

        await pool.query(
          `UPDATE conversas_whatsapp 
           SET ultima_mensagem_preview = $1, ultima_mensagem_at = CURRENT_TIMESTAMP, nome_contato = $2
           WHERE id = $3`,
          [corpoMensagem.substring(0, 200), nomeAtualizado, conversaId]
        );
      } else {
        // Tenta matching automático com empresas_clientes por telefone
        const cleanChatPhone = (remoteJidAlt || chatId).replace(/[^0-9]/g, '');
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

        const nomeCriacao = (!isFromMe && pushName) ? pushName : chatId.split('@')[0];
        const novaConversa = await pool.query(
          `INSERT INTO conversas_whatsapp 
           (chat_id, nome_contato, sessao_waha, numero_destino, setor_atual, status_atendimento, ultima_mensagem_preview, ultima_mensagem_at, empresa_id)
           VALUES ($1, $2, $3, $4, $5, 'triagem', $6, CURRENT_TIMESTAMP, $7)
           ON CONFLICT (chat_id, sessao_waha) DO UPDATE SET ultima_mensagem_at = CURRENT_TIMESTAMP
           RETURNING id`,
          [chatId, nomeCriacao, session, session, setorInicial, corpoMensagem.substring(0, 200), empresaMatchId]
        );
        conversaId = novaConversa.rows[0].id;
      }

      // 2. Determina tipo e insere no banco
      let tipoMsg = 'texto';
      if (payload.hasMedia) {
        const isAudio = payload._data?.message?.audioMessage || payload.media?.mimetype?.includes('audio');
        const isImage = payload._data?.message?.imageMessage || payload.media?.mimetype?.includes('image');
        tipoMsg = isAudio ? 'audio' : (isImage ? 'imagem' : 'documento');
      }

      const direcao = isFromMe ? 'outbound' : 'inbound';
      const mediaUrl = payload.media?.url || null;

      // Reconciliação anti-duplicação de eco outbound: se o operador acabou de enviar pelo painel
      // e o sendText não retornou waha_message_id (ficou NULL), vincula o ID do webhook na mesma linha
      if (isFromMe && wahaMsgId) {
        // Eco com ID em formato diferente do retornado pelo sendText (mesmo sufixo): já gravado pelo painel
        const idCurto = idCurtoWaha(wahaMsgId);
        const jaGravada = await pool.query(
          `SELECT id FROM mensagens
            WHERE conversa_id = $1 AND direcao = 'outbound'
              AND created_at >= NOW() - INTERVAL '5 minutes'
              AND waha_message_id LIKE '%' || $2
            LIMIT 1`,
          [conversaId, idCurto]
        );
        if (jaGravada.rows.length > 0) return;

        const reconcileRes = await pool.query(
          `UPDATE mensagens
              SET waha_message_id = $1
            WHERE id = (
              SELECT id FROM mensagens
               WHERE conversa_id = $2
                 AND direcao = 'outbound'
                 AND waha_message_id IS NULL
                 AND TRIM(conteudo) = TRIM($3)
                 AND created_at >= NOW() - INTERVAL '30 seconds'
               ORDER BY created_at DESC
               LIMIT 1
            )
            RETURNING id`,
          [wahaMsgId, conversaId, corpoMensagem]
        );
        if (reconcileRes.rows.length > 0) {
          return; // Eco reconciliado com a mensagem já salva pelo painel
        }
      }

      // Inserção atômica idempotente: se houver colisão de waha_message_id (índice parcial), aborta sem erro nem duplicação
      const insertMsgResult = await pool.query(
        `INSERT INTO mensagens (conversa_id, direcao, tipo, conteudo, waha_message_id, midia_url, lida)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (waha_message_id) WHERE waha_message_id IS NOT NULL DO NOTHING
         RETURNING id`,
        [conversaId, direcao, tipoMsg, corpoMensagem, wahaMsgId, mediaUrl, isFromMe]
      );

      if (insertMsgResult.rows.length === 0) {
        return; // Evento duplicado já inserido por outra requisição concorrente
      }

      console.log(`[WAHA ${direcao.toUpperCase()}]: Mensagem ${chatId} na sessão ${session}: "${corpoMensagem.substring(0, 40)}"`);

      // 3. Auto-Triagem Inteligente (Apenas para mensagens inbound de clientes)
      if (!isFromMe) {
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
          }

          if (novoSetor) {
            await pool.query(
              'UPDATE conversas_whatsapp SET setor_atual = $1, status_atendimento = $2 WHERE id = $3',
              [novoSetor, novoStatus, conversaId]
            );
          }

          if (respostaTriagem && AUTO_RESPOSTA_ATIVA && travarAutoRespostaConversa(conversaId)) {
            try {
              const autoResp = await fetch(`${WAHA_URL}/api/sendText`, {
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
              let autoWahaId = null;
              if (autoResp.ok) {
                const autoData = await autoResp.json().catch(() => null);
                autoWahaId = autoData?.id || null;
                if (autoWahaId) registrarOuChecarWahaMsgId(autoWahaId);
              }
              await pool.query(
                `INSERT INTO mensagens (conversa_id, direcao, tipo, conteudo, waha_message_id, lida)
                 VALUES ($1, 'outbound', 'texto', $2, $3, TRUE)
                 ON CONFLICT (waha_message_id) WHERE waha_message_id IS NOT NULL DO NOTHING`,
                [conversaId, respostaTriagem, autoWahaId]
              );
            } catch (autoErr) {
              console.warn('[Auto-Triagem Warning]:', autoErr.message);
            }
          } else if (respostaTriagem && !AUTO_RESPOSTA_ATIVA) {
            console.log(`[Modo Humano / IA Pausada]: Nenhuma mensagem automática enviada para ${chatId}. Atendimento em espera na fila ${novoSetor || setorInicial}.`);
          }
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

// Função de Sincronização Bidirecional WAHA (Recupera histórico completo inbound + outbound)
async function sincronizarMensagensWAHA(conversaId) {
  try {
    const convRes = await pool.query(
      'SELECT chat_id, sessao_waha, nome_contato FROM conversas_whatsapp WHERE id = $1',
      [conversaId]
    );
    if (convRes.rows.length === 0) return;
    const { chat_id, sessao_waha, nome_contato } = convRes.rows[0];

    const resp = await fetch(`${WAHA_URL}/api/${sessao_waha}/chats/${chat_id}/messages?limit=50`, {
      headers: { 'X-Api-Key': WAHA_API_KEY },
    });
    if (!resp.ok) return;

    const msgs = await resp.json();
    if (!Array.isArray(msgs)) return;

    let pushNameIdentificado = null;

    for (const m of msgs) {
      if (!m.id) continue;
      const existing = await pool.query('SELECT id FROM mensagens WHERE waha_message_id = $1', [m.id]);
      if (existing.rows.length === 0) {
        const isFromMe = m.fromMe === true;
        const direcao = isFromMe ? 'outbound' : 'inbound';
        let tipo = 'texto';
        if (m.hasMedia) {
          const isAudio = m._data?.message?.audioMessage || m.media?.mimetype?.includes('audio');
          const isImage = m._data?.message?.imageMessage || m.media?.mimetype?.includes('image');
          tipo = isAudio ? 'audio' : (isImage ? 'imagem' : 'documento');
        }
        const corpo = m.body || (m.hasMedia ? '[Mídia / Anexo]' : '');
        if (!corpo && !m.hasMedia) continue;

        const mediaUrl = m.media?.url || null;
        const dataEnvio = m.timestamp ? new Date(m.timestamp * 1000) : new Date();

        await pool.query(
          `INSERT INTO mensagens (conversa_id, direcao, tipo, conteudo, waha_message_id, midia_url, lida, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7)
           ON CONFLICT (waha_message_id) WHERE waha_message_id IS NOT NULL DO NOTHING`,
          [conversaId, direcao, tipo, corpo, m.id, mediaUrl, dataEnvio]
        );
      }

      if (!m.fromMe && (m._data?.pushName || m.pushName)) {
        pushNameIdentificado = m._data?.pushName || m.pushName;
      }
    }

    // Se temos pushName e o nome de contato atual for numérico ou vazio, atualiza
    if (pushNameIdentificado && (!nome_contato || nome_contato.replace(/[^0-9]/g, '').length >= 10)) {
      await pool.query(
        'UPDATE conversas_whatsapp SET nome_contato = $1 WHERE id = $2',
        [pushNameIdentificado, conversaId]
      );
    }
  } catch (err) {
    console.warn('[Sync WAHA Warning]:', err.message);
  }
}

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

    // Sincroniza em segundo plano com o WAHA para recuperar mensagens enviadas pelo próprio número
    await sincronizarMensagensWAHA(id);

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

    // [VTC-ROUTING-01] Filtragem seletiva de historico por transferencia de setor (UUID-safe)
    let mensagensFinais = result.rows;
    try {
      const setorAtual = convCheck.rows[0].setor_atual;
      const transfRes = await pool.query(
        `SELECT t.id, t.setor_origem, t.setor_destino, t.modo_historico,
                t.mensagens_liberadas_ids, t.nota_interna, t.created_at,
                o.nome AS operador_nome
         FROM transferencias_seletivas t
         LEFT JOIN operadores o ON t.operador_id = o.id
         WHERE t.conversa_id = $1 AND t.setor_destino = $2
         ORDER BY t.created_at DESC
         LIMIT 1`,
        [id, setorAtual]
      );

      if (transfRes.rows.length > 0) {
        const transf = transfRes.rows[0];
        const transfTime = new Date(transf.created_at).getTime();
        const idsLiberados = new Set((transf.mensagens_liberadas_ids || []).map((v) => String(v)));
        let ocultasCount = 0;

        if (req.user.role !== 'admin' && transf.modo_historico !== 'completo') {
          const filtradas = [];
          for (const m of mensagensFinais) {
            const msgTime = new Date(m.created_at).getTime();
            const isPosterior = !isNaN(msgTime) && !isNaN(transfTime) && msgTime >= transfTime;
            const isLiberada = transf.modo_historico === 'seletivo' && idsLiberados.has(String(m.id));
            if (isPosterior || isLiberada) {
              filtradas.push(m);
            } else {
              ocultasCount += 1;
            }
          }
          mensagensFinais = filtradas;
        } else if (transf.modo_historico !== 'completo') {
          for (const m of mensagensFinais) {
            const msgTime = new Date(m.created_at).getTime();
            const isPosterior = !isNaN(msgTime) && !isNaN(transfTime) && msgTime >= transfTime;
            const isLiberada = transf.modo_historico === 'seletivo' && idsLiberados.has(String(m.id));
            if (!isPosterior && !isLiberada) ocultasCount += 1;
          }
        }

        const bannerHandoff = {
          id: `handoff-${transf.id}`,
          conversa_id: String(id),
          direcao: 'system',
          tipo: 'handoff_contexto',
          conteudo: transf.nota_interna || '',
          created_at: transf.created_at,
          lida: true,
          operador_nome: transf.operador_nome || 'Equipe VitaCare',
          meta_handoff: {
            setor_origem: transf.setor_origem,
            setor_destino: transf.setor_destino,
            modo_historico: transf.modo_historico,
            ocultas_count: ocultasCount,
            visao_admin: req.user.role === 'admin'
          }
        };

        const idxInsert = mensagensFinais.findIndex(
          (m) => new Date(m.created_at).getTime() >= transfTime
        );
        if (idxInsert === -1) {
          mensagensFinais = [...mensagensFinais, bannerHandoff];
        } else {
          mensagensFinais = [
            ...mensagensFinais.slice(0, idxInsert),
            bannerHandoff,
            ...mensagensFinais.slice(idxInsert)
          ];
        }
      }
    } catch (transfErr) {
      console.warn('[VTC-ROUTING-01 Filter Warning]:', transfErr.message);
    }

    return res.json(mensagensFinais);
  } catch (err) {
    console.error('[Get Mensagens Error]:', err);
    return res.status(500).json({ error: 'Erro ao obter mensagens' });
  }
});

// [VTC-ROUTING-01] Transferencia Seletiva de Historico entre Setores (UUID-safe)
app.post('/api/conversas/:id/transferir-seletivo', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const { setor_destino, modo_historico = 'seletivo', mensagens_liberadas_ids = [], nota_interna = '' } = req.body || {};

  const SETORES_VALIDOS = ['comercial', 'agendamento', 'tecnico'];
  const MODOS_VALIDOS = ['seletivo', 'nenhum', 'completo'];

  if (!SETORES_VALIDOS.includes(setor_destino)) {
    return res.status(400).json({ error: 'Setor de destino inválido.' });
  }
  if (!MODOS_VALIDOS.includes(modo_historico)) {
    return res.status(400).json({ error: 'Modo de compartilhamento de histórico inválido.' });
  }

  try {
    const convRes = await pool.query('SELECT id, setor_atual FROM conversas_whatsapp WHERE id = $1', [id]);
    if (convRes.rows.length === 0) {
      return res.status(404).json({ error: 'Conversa não encontrada.' });
    }

    const setorOrigem = convRes.rows[0].setor_atual || 'comercial';
    if (req.user.role !== 'admin' && setorOrigem !== req.user.setor_padrao) {
      return res.status(403).json({ error: 'Sem permissão para transferir conversa fora do seu setor.' });
    }

    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const idsLimpos = Array.isArray(mensagens_liberadas_ids)
      ? mensagens_liberadas_ids.map((v) => String(v || '').trim()).filter((s) => uuidRegex.test(s))
      : [];
    const notaLimpa = String(nota_interna || '').trim().slice(0, 2000);
    const operadorId = req.user.id && uuidRegex.test(String(req.user.id)) ? req.user.id : null;

    const client = await pool.connect();
    let insRes;
    try {
      await client.query('BEGIN');
      insRes = await client.query(
        `INSERT INTO transferencias_seletivas
           (conversa_id, setor_origem, setor_destino, operador_id, modo_historico, mensagens_liberadas_ids, nota_interna)
         VALUES ($1, $2, $3, $4, $5, $6::uuid[], $7)
         RETURNING *`,
        [id, setorOrigem, setor_destino, operadorId, modo_historico, idsLimpos, notaLimpa]
      );

      await client.query(
        'UPDATE conversas_whatsapp SET setor_atual = $1, ultima_mensagem_at = CURRENT_TIMESTAMP WHERE id = $2',
        [setor_destino, id]
      );
      await client.query('COMMIT');
    } catch (txErr) {
      await client.query('ROLLBACK').catch(() => {});
      throw txErr;
    } finally {
      client.release();
    }

    return res.json({
      ok: true,
      setor_origem: setorOrigem,
      setor_destino,
      modo_historico,
      mensagens_liberadas_count: idsLimpos.length,
      transferencia: insRes.rows[0]
    });
  } catch (err) {
    console.error('[Transferir Seletivo Error]:', err);
    return res.status(500).json({ error: 'Erro ao registrar transferência seletiva.' });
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
        wahaId = (typeof data?.id === 'string' && data.id)
          ? data.id
          : (data?.id?._serialized || data?.key?.id || null);
        if (wahaId) registrarOuChecarWahaMsgId(wahaId);
      } else {
        console.warn('[WAHA Warning]: Resposta não-200 do WAHA ao enviar mensagem');
      }
    } catch (wahaErr) {
      console.error('[WAHA Send Error]:', wahaErr.message);
      // Continua para gravar localmente no banco para não perder a resposta do operador
    }

    // 3. Grava no PostgreSQL (idempotente contra eco concorrente do webhook WAHA)
    const msgResult = await pool.query(
      `INSERT INTO mensagens (conversa_id, direcao, operador_id, tipo, conteudo, waha_message_id, lida)
       VALUES ($1, 'outbound', $2, 'texto', $3, $4, TRUE)
       ON CONFLICT (waha_message_id) WHERE waha_message_id IS NOT NULL DO UPDATE
         SET operador_id = COALESCE(mensagens.operador_id, EXCLUDED.operador_id)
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

// Enviar Anexo / Documento / Imagem via WhatsApp
app.post('/api/conversas/:id/anexo', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const { fileBase64, filename, mimetype, caption } = req.body;

  if (!fileBase64 || !filename) {
    return res.status(400).json({ error: 'Arquivo e nome são obrigatórios' });
  }

  try {
    const convResult = await pool.query(
      'SELECT chat_id, sessao_waha, setor_atual FROM conversas_whatsapp WHERE id = $1',
      [id]
    );

    if (convResult.rows.length === 0) {
      return res.status(404).json({ error: 'Conversa não encontrada' });
    }

    const { chat_id, sessao_waha, setor_atual } = convResult.rows[0];

    if (req.user.role !== 'admin' && setor_atual !== req.user.setor_padrao) {
      return res.status(403).json({ error: 'Acesso negado para responder nesta fila' });
    }

    let wahaId = null;
    try {
      const response = await fetch(`${WAHA_URL}/api/sendFile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Api-Key': WAHA_API_KEY,
        },
        body: JSON.stringify({
          session: sessao_waha,
          chatId: chat_id,
          file: {
            data: fileBase64,
            filename: filename,
            mimetype: mimetype || 'application/octet-stream',
          },
          caption: (caption || '').trim(),
        }),
      });

      if (response.ok) {
        const data = await response.json();
        wahaId = data?.id;
      } else {
        const errText = await response.text();
        console.warn('[WAHA sendFile Warning]:', errText);
      }
    } catch (wErr) {
      console.error('[WAHA sendFile Error]:', wErr.message);
    }

    const isImage = mimetype && mimetype.startsWith('image/');
    const tipo = isImage ? 'imagem' : 'documento';
    const textoMsg = caption ? `${caption} (${filename})` : `[Arquivo: ${filename}]`;

    const msgResult = await pool.query(
      `INSERT INTO mensagens (conversa_id, direcao, operador_id, tipo, conteudo, waha_message_id, lida)
       VALUES ($1, 'outbound', $2, $3, $4, $5, TRUE)
       RETURNING *`,
      [id, req.user.id, tipo, textoMsg, wahaId]
    );

    await pool.query(
      `UPDATE conversas_whatsapp 
       SET ultima_mensagem_preview = $1, ultima_mensagem_at = CURRENT_TIMESTAMP,
           status_atendimento = CASE WHEN status_atendimento = 'triagem' THEN 'em_atendimento' ELSE status_atendimento END,
           atendente_id = COALESCE(atendente_id, $2)
       WHERE id = $3`,
      [textoMsg.substring(0, 200), req.user.id, id]
    );

    const novaMensagem = msgResult.rows[0];
    novaMensagem.operador_nome = req.user.nome;
    return res.status(201).json(novaMensagem);
  } catch (err) {
    console.error('[Send File Error]:', err);
    return res.status(500).json({ error: 'Erro ao enviar anexo' });
  }
});

// Enviar Mensagem de Voz / Áudio Gravado via WhatsApp
app.post('/api/conversas/:id/audio', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const { audioBase64, mimetype } = req.body;

  if (!audioBase64) {
    return res.status(400).json({ error: 'Áudio gravado é obrigatório' });
  }

  try {
    const convResult = await pool.query(
      'SELECT chat_id, sessao_waha, setor_atual FROM conversas_whatsapp WHERE id = $1',
      [id]
    );

    if (convResult.rows.length === 0) {
      return res.status(404).json({ error: 'Conversa não encontrada' });
    }

    const { chat_id, sessao_waha, setor_atual } = convResult.rows[0];

    if (req.user.role !== 'admin' && setor_atual !== req.user.setor_padrao) {
      return res.status(403).json({ error: 'Acesso negado para responder nesta fila' });
    }

    let wahaId = null;
    try {
      const response = await fetch(`${WAHA_URL}/api/sendVoice`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Api-Key': WAHA_API_KEY,
        },
        body: JSON.stringify({
          session: sessao_waha,
          chatId: chat_id,
          file: {
            data: audioBase64,
            mimetype: mimetype || 'audio/ogg; codecs=opus',
          },
        }),
      });

      if (response.ok) {
        const data = await response.json();
        wahaId = data?.id;
      } else {
        const errText = await response.text();
        console.warn('[WAHA sendVoice Warning]:', errText);
      }
    } catch (wErr) {
      console.error('[WAHA sendVoice Error]:', wErr.message);
    }

    const msgResult = await pool.query(
      `INSERT INTO mensagens (conversa_id, direcao, operador_id, tipo, conteudo, waha_message_id, lida)
       VALUES ($1, 'outbound', $2, 'audio', '[Mensagem de Voz]', $3, TRUE)
       RETURNING *`,
      [id, req.user.id, wahaId]
    );

    await pool.query(
      `UPDATE conversas_whatsapp 
       SET ultima_mensagem_preview = '[Mensagem de Voz]', ultima_mensagem_at = CURRENT_TIMESTAMP,
           status_atendimento = CASE WHEN status_atendimento = 'triagem' THEN 'em_atendimento' ELSE status_atendimento END,
           atendente_id = COALESCE(atendente_id, $2)
       WHERE id = $3`,
      [req.user.id, id]
    );

    const novaMensagem = msgResult.rows[0];
    novaMensagem.operador_nome = req.user.nome;
    return res.status(201).json(novaMensagem);
  } catch (err) {
    console.error('[Send Audio Error]:', err);
    return res.status(500).json({ error: 'Erro ao enviar mensagem de voz' });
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
// 4. ROTAS DO QUADRO KANBAN (Demandas & Tarefas + Colunas/Status Editáveis)
// ------------------------------------------------------------------------------

function gerarSlugColunaKanban(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 50);
}

// Listar colunas/status do Kanban
app.get('/api/kanban/colunas', authMiddleware, async (req, res) => {
  try {
    const incluirInativas = req.query.incluir_inativas === 'true' && ['admin', 'gestor'].includes(req.user?.role || req.user?.perfil);
    const where = incluirInativas ? '' : 'WHERE ativo = TRUE';
    const result = await pool.query(
      `SELECT id, slug, titulo, cor, ordem, is_conclusao, ativo, created_at, updated_at
       FROM kanban_colunas
       ${where}
       ORDER BY ordem ASC, id ASC`
    );
    return res.json(result.rows);
  } catch (err) {
    console.error('[Kanban Colunas List Error]:', err);
    return res.status(500).json({ error: 'Erro ao listar colunas do Kanban' });
  }
});

// Criar nova coluna/status do Kanban (Admin/Gestor)
app.post('/api/kanban/colunas', authMiddleware, async (req, res) => {
  if (!['admin', 'gestor'].includes(req.user?.role || req.user?.perfil)) {
    return res.status(403).json({ error: 'Apenas administradores ou gestores podem gerenciar colunas do Kanban.' });
  }
  const { titulo, slug, cor, is_conclusao } = req.body || {};
  if (!titulo || !String(titulo).trim()) {
    return res.status(400).json({ error: 'O título da coluna é obrigatório.' });
  }
  const slugBase = gerarSlugColunaKanban(slug || titulo);
  if (!slugBase) {
    return res.status(400).json({ error: 'Não foi possível gerar um identificador válido para a coluna.' });
  }
  const coresPermitidas = ['amber', 'blue', 'sky', 'emerald', 'violet', 'rose', 'orange', 'slate'];
  const corFinal = coresPermitidas.includes(cor) ? cor : 'amber';

  try {
    // Auto-desambiguação de slug: permite criar "CONCLUÍDO" mesmo se uma coluna antiga renomeada ainda usar slug "concluido"
    let slugFinal = slugBase;
    let sufixo = 2;
    while (true) {
      const existsRes = await pool.query('SELECT 1 FROM kanban_colunas WHERE slug = $1', [slugFinal]);
      if (existsRes.rows.length === 0) break;
      slugFinal = `${slugBase}_${sufixo++}`;
    }

    const maxRes = await pool.query('SELECT COALESCE(MAX(ordem), 0) AS max_ordem FROM kanban_colunas');
    const novaOrdem = parseInt(maxRes.rows[0]?.max_ordem || 0, 10) + 1;

    const result = await pool.query(
      `INSERT INTO kanban_colunas (slug, titulo, cor, ordem, is_conclusao, ativo)
       VALUES ($1, $2, $3, $4, $5, TRUE)
       RETURNING *`,
      [slugFinal, String(titulo).trim(), corFinal, novaOrdem, Boolean(is_conclusao)]
    );
    return res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Já existe uma coluna com este identificador (slug).' });
    }
    console.error('[Kanban Coluna Create Error]:', err);
    return res.status(500).json({ error: 'Erro ao criar coluna do Kanban' });
  }
});

// Reordenar colunas do Kanban (Admin/Gestor)
app.put('/api/kanban/colunas/reordenar', authMiddleware, async (req, res) => {
  if (!['admin', 'gestor'].includes(req.user?.role || req.user?.perfil)) {
    return res.status(403).json({ error: 'Apenas administradores ou gestores podem reordenar colunas.' });
  }
  const { ordens } = req.body || {};
  if (!Array.isArray(ordens) || ordens.length === 0) {
    return res.status(400).json({ error: 'Lista de ordens inválida.' });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const item of ordens) {
      await client.query(
        'UPDATE kanban_colunas SET ordem = $1, updated_at = NOW() WHERE id = $2',
        [parseInt(item.ordem, 10) || 0, parseInt(item.id, 10)]
      );
    }
    await client.query('COMMIT');
    const result = await pool.query('SELECT * FROM kanban_colunas ORDER BY ordem ASC, id ASC');
    return res.json(result.rows);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[Kanban Colunas Reorder Error]:', err);
    return res.status(500).json({ error: 'Erro ao reordenar colunas do Kanban' });
  } finally {
    client.release();
  }
});

// Editar coluna/status do Kanban (Admin/Gestor)
app.put('/api/kanban/colunas/:id', authMiddleware, async (req, res) => {
  if (!['admin', 'gestor'].includes(req.user?.role || req.user?.perfil)) {
    return res.status(403).json({ error: 'Apenas administradores ou gestores podem editar colunas.' });
  }
  const id = parseInt(req.params.id, 10);
  const { titulo, cor, ordem, is_conclusao, ativo } = req.body || {};
  const coresPermitidas = ['amber', 'blue', 'sky', 'emerald', 'violet', 'rose', 'orange', 'slate'];

  try {
    const curRes = await pool.query('SELECT * FROM kanban_colunas WHERE id = $1', [id]);
    if (curRes.rows.length === 0) {
      return res.status(404).json({ error: 'Coluna não encontrada.' });
    }
    const cur = curRes.rows[0];
    const novoTitulo = titulo !== undefined && String(titulo).trim() ? String(titulo).trim() : cur.titulo;
    const novaCor = cor !== undefined && coresPermitidas.includes(cor) ? cor : cur.cor;
    const novaOrdem = ordem !== undefined ? parseInt(ordem, 10) : cur.ordem;
    const novoIsConclusao = is_conclusao !== undefined ? Boolean(is_conclusao) : cur.is_conclusao;
    const novoAtivo = ativo !== undefined ? Boolean(ativo) : cur.ativo;

    const result = await pool.query(
      `UPDATE kanban_colunas
       SET titulo = $1, cor = $2, ordem = $3, is_conclusao = $4, ativo = $5, updated_at = NOW()
       WHERE id = $6
       RETURNING *`,
      [novoTitulo, novaCor, novaOrdem, novoIsConclusao, novoAtivo, id]
    );
    return res.json(result.rows[0]);
  } catch (err) {
    console.error('[Kanban Coluna Update Error]:', err);
    return res.status(500).json({ error: 'Erro ao atualizar coluna do Kanban' });
  }
});

// Excluir coluna/status do Kanban (Admin/Gestor) — migra cards existentes com segurança
app.delete('/api/kanban/colunas/:id', authMiddleware, async (req, res) => {
  if (!['admin', 'gestor'].includes(req.user?.role || req.user?.perfil)) {
    return res.status(403).json({ error: 'Apenas administradores ou gestores podem excluir colunas.' });
  }
  const id = parseInt(req.params.id, 10);
  const { mover_para_slug } = req.body || {};

  try {
    const todasRes = await pool.query('SELECT * FROM kanban_colunas ORDER BY ordem ASC, id ASC');
    const alvo = todasRes.rows.find(c => c.id === id);
    if (!alvo) {
      return res.status(404).json({ error: 'Coluna não encontrada.' });
    }
    const restantesAtivas = todasRes.rows.filter(c => c.id !== id && c.ativo);
    if (restantesAtivas.length === 0) {
      return res.status(400).json({ error: 'Não é possível excluir a última coluna ativa do Kanban.' });
    }

    const destinoSlug = (mover_para_slug && restantesAtivas.some(c => c.slug === mover_para_slug))
      ? mover_para_slug
      : restantesAtivas[0].slug;

    // Migra eventuais cards que estavam nesta coluna para a coluna de destino
    const moved = await pool.query(
      'UPDATE demandas_kanban SET status_coluna = $1, updated_at = CURRENT_TIMESTAMP WHERE status_coluna = $2',
      [destinoSlug, alvo.slug]
    );

    await pool.query('DELETE FROM kanban_colunas WHERE id = $1', [id]);
    return res.json({
      deleted: true,
      slug_removido: alvo.slug,
      cards_migrados: moved.rowCount || 0,
      migrado_para: destinoSlug
    });
  } catch (err) {
    console.error('[Kanban Coluna Delete Error]:', err);
    return res.status(500).json({ error: 'Erro ao excluir coluna do Kanban' });
  }
});

// Helper [VITA-DEM-08]: Verifica se a demanda pré-requisito (ex: PGR -> PCMSO) já foi concluída
async function verificarTravaDependenciaKanban(dependeDeId) {
  if (!dependeDeId) return { bloqueado: false };
  const depRes = await pool.query(
    'SELECT id, titulo, status_coluna FROM demandas_kanban WHERE id = $1',
    [dependeDeId]
  );
  if (depRes.rows.length === 0) return { bloqueado: false };
  const dep = depRes.rows[0];
  if (dep.status_coluna !== 'concluido') {
    return {
      bloqueado: true,
      depende_de_id: dep.id,
      depende_de_titulo: dep.titulo,
      depende_de_status: dep.status_coluna
    };
  }
  return { bloqueado: false, depende_de_titulo: dep.titulo, depende_de_status: dep.status_coluna };
}

// Listar demandas do Kanban
app.get('/api/kanban', authMiddleware, async (req, res) => {
  const { setor } = req.query;

  try {
    let query = `
      SELECT d.*, 
             e.razao_social as empresa_nome, e.cnpj as empresa_cnpj,
             o.nome as responsavel_nome,
             dep.titulo as depende_de_titulo,
             dep.status_coluna as depende_de_status,
             (d.depende_de_id IS NOT NULL AND COALESCE(dep.status_coluna, 'triagem') <> 'concluido') as bloqueado_por_dependencia
      FROM demandas_kanban d
      LEFT JOIN empresas_clientes e ON d.empresa_id = e.id
      LEFT JOIN operadores o ON d.responsavel_id = o.id
      LEFT JOIN demandas_kanban dep ON d.depende_de_id = dep.id
      WHERE 1=1
        AND (
          e.id IS NULL OR (
            COALESCE(LOWER(e.status), 'ativo') <> 'inativo'
            AND COALESCE(e.pasta_dell, '') NOT ILIKE '%INATIV%'
          )
        )
    `;
    const params = [];

    // Kanban Universal: todos os departamentos têm visibilidade geral do quadro
    // (filtro por setor é aplicado apenas quando solicitado explicitamente na barra)
    if (setor && setor !== 'todos') {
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
  const { titulo, descricao, empresa_id, conversa_origem_id, setor, prioridade, prazo_limite, tipo_demanda, depende_de_id } = req.body;

  if (!titulo) {
    return res.status(400).json({ error: 'Título é obrigatório' });
  }

  // Operadores só criam demandas no seu próprio setor
  const setorFinal = req.user.role === 'admin' ? (setor || 'comercial') : req.user.setor_padrao;

  try {
    const result = await pool.query(
      `INSERT INTO demandas_kanban 
       (titulo, descricao, empresa_id, conversa_origem_id, setor, prioridade, prazo_limite, tipo_demanda, responsavel_id, status_coluna, depende_de_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'triagem', $10)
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
        depende_de_id || null,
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
              c_orig.numero_destino as conversa_numero, c_orig.nome_contato as conversa_cliente,
              dep.titulo as depende_de_titulo,
              dep.status_coluna as depende_de_status,
              (d.depende_de_id IS NOT NULL AND COALESCE(dep.status_coluna, 'triagem') <> 'concluido') as bloqueado_por_dependencia
       FROM demandas_kanban d
       LEFT JOIN empresas_clientes e ON d.empresa_id = e.id
       LEFT JOIN operadores o ON d.responsavel_id = o.id
       LEFT JOIN conversas_whatsapp c_orig ON d.conversa_origem_id = c_orig.id
       LEFT JOIN demandas_kanban dep ON d.depende_de_id = dep.id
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

// Edição completa da Demanda Kanban (título, descrição, prioridade, setor, responsável, prazo, coluna, dependência PGR->PCMSO)
app.put('/api/kanban/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const { titulo, descricao, setor, prioridade, status_coluna, responsavel_id, prazo_limite, tipo_demanda, depende_de_id } = req.body;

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

    const depIdEfetivo = depende_de_id !== undefined ? (depende_de_id || null) : atual.depende_de_id;
    if (depIdEfetivo && depIdEfetivo === id) {
      return res.status(400).json({ error: 'Uma demanda não pode depender de si mesma.' });
    }

    // Trava PGR -> PCMSO [VITA-DEM-08]: bloqueia conclusão enquanto pré-requisito não estiver concluído
    if (status_coluna === 'concluido' && depIdEfetivo) {
      const trava = await verificarTravaDependenciaKanban(depIdEfetivo);
      if (trava.bloqueado) {
        return res.status(409).json({
          error: `Trava PGR → PCMSO ativa: conclua primeiro a demanda pré-requisito "${trava.depende_de_titulo}" antes de finalizar esta demanda.`,
          trava
        });
      }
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

    if (depende_de_id !== undefined) {
      values.push(depende_de_id || null);
      fields.push(`depende_de_id = $${values.length}`);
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
    const cardCheck = await pool.query('SELECT setor, depende_de_id FROM demandas_kanban WHERE id = $1', [id]);
    if (cardCheck.rows.length === 0) return res.status(404).json({ error: 'Demanda não encontrada' });

    // Isolamento de Setor: Operador só altera cards do seu setor
    if (req.user.role !== 'admin' && cardCheck.rows[0].setor !== req.user.setor_padrao) {
      return res.status(403).json({ error: 'Acesso negado: você só pode atualizar demandas do seu setor' });
    }

    // Trava PGR -> PCMSO [VITA-DEM-08]: bloqueia concluir no Drag&Drop enquanto pré-requisito estiver aberto
    if (status_coluna === 'concluido' && cardCheck.rows[0].depende_de_id) {
      const trava = await verificarTravaDependenciaKanban(cardCheck.rows[0].depende_de_id);
      if (trava.bloqueado) {
        return res.status(409).json({
          error: `Trava PGR → PCMSO ativa: conclua primeiro a demanda pré-requisito "${trava.depende_de_titulo}" antes de finalizar esta demanda.`,
          trava
        });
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

// Excluir cartão/demanda do Kanban permanentemente
app.delete('/api/kanban/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  try {
    const exists = await pool.query('SELECT id, titulo FROM demandas_kanban WHERE id = $1', [id]);
    if (!exists.rows.length) {
      return res.status(404).json({ error: 'Cartão não encontrado no Kanban.' });
    }
    await pool.query('UPDATE demandas_kanban SET depende_de_id = NULL WHERE depende_de_id = $1', [id]);
    await pool.query('DELETE FROM demandas_comentarios WHERE demanda_id = $1', [id]).catch(() => {});
    await pool.query('DELETE FROM demandas_kanban WHERE id = $1', [id]);
    return res.json({ deleted: true, id, titulo: exists.rows[0].titulo });
  } catch (err) {
    console.error('[Kanban Delete Error]:', err);
    return res.status(500).json({ error: 'Erro ao excluir cartão do Kanban.' });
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

// Proxy de Consulta Automática de CNPJ (BrasilAPI com User-Agent)
app.get('/api/cnpj/:cnpj', authMiddleware, async (req, res) => {
  const { cnpj } = req.params;
  const cleanCnpj = (cnpj || '').replace(/\D/g, '');
  if (cleanCnpj.length !== 14) {
    return res.status(400).json({ error: 'CNPJ inválido (deve conter 14 dígitos)' });
  }

  try {
    const response = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cleanCnpj}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36'
      }
    });

    if (!response.ok) {
      return res.status(response.status).json({ error: 'CNPJ não localizado na base da Receita Federal' });
    }

    const data = await response.json();
    return res.json({
      cnpj: data.cnpj,
      razao_social: data.razao_social,
      nome_fantasia: data.nome_fantasia || data.razao_social,
      cnae_fiscal: data.cnae_fiscal,
      cnae_fiscal_descricao: data.cnae_fiscal_descricao,
      email: data.email,
      telefone: data.ddd_telefone_1 || data.telefone,
      municipio: data.municipio,
      uf: data.uf,
      logradouro: data.logradouro,
      numero: data.numero,
      cep: data.cep
    });
  } catch (err) {
    console.error('[CNPJ Proxy Error]:', err.message);
    return res.status(500).json({ error: 'Falha ao consultar CNPJ na Receita' });
  }
});

// Cadastrar Nova Empresa Cliente
app.post('/api/clientes', authMiddleware, async (req, res) => {
  const {
    razao_social,
    nome_fantasia,
    cnpj,
    telefone_whatsapp,
    email_contato,
    responsavel_rh,
    grau_risco = 1,
    observacoes,
    pgr_vencimento,
    pcmso_vencimento,
    conversa_id_origem,
    criar_acesso_rh
  } = req.body;

  if (!razao_social || !razao_social.trim()) {
    return res.status(400).json({ error: 'Razão Social é obrigatória' });
  }
  if (!cnpj || !cnpj.trim()) {
    return res.status(400).json({ error: 'CNPJ é obrigatório' });
  }

  const cleanCnpj = cnpj.replace(/\D/g, '');
  let cnpjFormatado = cnpj.trim();
  if (cleanCnpj.length === 14) {
    cnpjFormatado = cleanCnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  }

  try {
    // Verifica se já existe CNPJ cadastrado
    const cnpjCheck = await pool.query(
      `SELECT id, razao_social FROM empresas_clientes 
       WHERE regexp_replace(cnpj, '[^0-9]', '', 'g') = $1`,
      [cleanCnpj]
    );
    if (cnpjCheck.rows.length > 0) {
      return res.status(400).json({ 
        error: `Já existe uma empresa cadastrada com este CNPJ: "${cnpjCheck.rows[0].razao_social}"` 
      });
    }

    const insertRes = await pool.query(
      `INSERT INTO empresas_clientes 
       (razao_social, nome_fantasia, cnpj, telefone_whatsapp, email_contato, responsavel_rh, grau_risco, observacoes, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ativo')
       RETURNING *`,
      [
        razao_social.trim(),
        (nome_fantasia || razao_social).trim(),
        cnpjFormatado,
        telefone_whatsapp ? telefone_whatsapp.trim() : null,
        email_contato ? email_contato.trim() : null,
        responsavel_rh ? responsavel_rh.trim() : null,
        Math.min(Math.max(parseInt(grau_risco) || 1, 1), 4),
        observacoes ? observacoes.trim() : null
      ]
    );

    const novaEmpresa = insertRes.rows[0];

    // Se informou PGR inicial
    if (pgr_vencimento) {
      const dtVenc = new Date(pgr_vencimento);
      if (!isNaN(dtVenc.getTime())) {
        const dtEmissao = new Date(dtVenc);
        dtEmissao.setFullYear(dtEmissao.getFullYear() - 1);
        const diffDays = Math.ceil((dtVenc - new Date()) / (1000 * 60 * 60 * 24));
        let statusAlerta = 'normal';
        if (diffDays < 0) statusAlerta = 'vencido';
        else if (diffDays <= 15) statusAlerta = 'alerta_15d';
        else if (diffDays <= 30) statusAlerta = 'alerta_30d';
        else if (diffDays <= 60) statusAlerta = 'alerta_60d';

        await pool.query(
          `INSERT INTO vencimentos_documentos 
           (empresa_id, tipo_documento, numero_laudo, data_emissao, data_vencimento, status_alerta)
           VALUES ($1, 'PGR', $2, $3, $4, $5)`,
          [
            novaEmpresa.id,
            `PGR_${(novaEmpresa.nome_fantasia || novaEmpresa.razao_social).replace(/[^a-zA-Z0-9]/g, '_')}.pdf`,
            dtEmissao.toISOString().split('T')[0],
            dtVenc.toISOString().split('T')[0],
            statusAlerta
          ]
        );
      }
    }

    // Se informou PCMSO inicial
    if (pcmso_vencimento) {
      const dtVenc = new Date(pcmso_vencimento);
      if (!isNaN(dtVenc.getTime())) {
        const dtEmissao = new Date(dtVenc);
        dtEmissao.setFullYear(dtEmissao.getFullYear() - 1);
        const diffDays = Math.ceil((dtVenc - new Date()) / (1000 * 60 * 60 * 24));
        let statusAlerta = 'normal';
        if (diffDays < 0) statusAlerta = 'vencido';
        else if (diffDays <= 15) statusAlerta = 'alerta_15d';
        else if (diffDays <= 30) statusAlerta = 'alerta_30d';
        else if (diffDays <= 60) statusAlerta = 'alerta_60d';

        await pool.query(
          `INSERT INTO vencimentos_documentos 
           (empresa_id, tipo_documento, numero_laudo, data_emissao, data_vencimento, status_alerta)
           VALUES ($1, 'PCMSO', $2, $3, $4, $5)`,
          [
            novaEmpresa.id,
            `PCMSO_${(novaEmpresa.nome_fantasia || novaEmpresa.razao_social).replace(/[^a-zA-Z0-9]/g, '_')}.pdf`,
            dtEmissao.toISOString().split('T')[0],
            dtVenc.toISOString().split('T')[0],
            statusAlerta
          ]
        );
      }
    }

    // Se originado de uma conversa do WhatsApp, amarra na hora!
    if (conversa_id_origem) {
      await pool.query('UPDATE conversas_whatsapp SET empresa_id = $1 WHERE id = $2', [novaEmpresa.id, conversa_id_origem]);
    }

    // Se marcou para criar acesso ao Portal RH
    let acessoRH = null;
    if (criar_acesso_rh && (email_contato || responsavel_rh)) {
      const emailRH = (email_contato || `rh@${cleanCnpj}.com.br`).trim();
      const salt = await bcrypt.genSalt(10);
      const senhaPadrao = 'VitaCare@2026!';
      const hash = await bcrypt.hash(senhaPadrao, salt);

      await pool.query(
        `INSERT INTO usuarios_empresas 
         (empresa_id, nome, email, senha_hash, cargo_rh, telefone_whatsapp, ativo)
         VALUES ($1, $2, $3, $4, 'Gestor RH', $5, TRUE)
         ON CONFLICT (email) DO UPDATE SET senha_hash = $4, ativo = TRUE`,
        [novaEmpresa.id, responsavel_rh || 'Gestor RH', emailRH, hash, telefone_whatsapp || null]
      );
      acessoRH = { email: emailRH, senha: senhaPadrao };
    }

    return res.status(201).json({
      message: 'Empresa cliente cadastrada com sucesso!',
      empresa: novaEmpresa,
      acesso_rh: acessoRH
    });
  } catch (err) {
    console.error('[Criar Empresa Error]:', err);
    return res.status(500).json({ error: 'Erro ao cadastrar empresa cliente: ' + err.message });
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

    // Eventos do Calendário
    let eventosRows = [];
    try {
      const eventosRes = await pool.query(
        'SELECT * FROM eventos_calendario WHERE empresa_id = $1 ORDER BY data_evento ASC, hora_evento ASC NULLS LAST',
        [id]
      );
      eventosRows = eventosRes.rows;
    } catch (e) {
      console.warn('Aviso ao buscar eventos_calendario:', e.message);
    }

    return res.json({
      empresa,
      laudos: laudosRes.rows,
      conversas: conversasRes.rows,
      colaboradores: colabRes.rows,
      demandas: demandasRes.rows,
      eventos: eventosRows
    });
  } catch (err) {
    console.error('Erro ao buscar detalhes do cliente:', err);
    return res.status(500).json({ error: 'Erro ao buscar detalhes do cliente' });
  }
});

// Atualizar Dados da Empresa Cliente
app.put('/api/clientes/:id', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const {
    razao_social,
    nome_fantasia,
    cnpj,
    telefone_whatsapp,
    email_contato,
    responsavel_rh,
    grau_risco,
    status,
    observacoes
  } = req.body || {};

  if (!razao_social || !razao_social.trim()) {
    return res.status(400).json({ error: 'Razão Social é obrigatória' });
  }
  if (!cnpj || !cnpj.trim()) {
    return res.status(400).json({ error: 'CNPJ é obrigatório' });
  }

  const grauNum = Math.min(4, Math.max(1, parseInt(grau_risco, 10) || 1));
  const statusVal = ['ativo', 'inativo', 'pendente', 'bloqueado'].includes((status || 'ativo').toLowerCase())
    ? status.toLowerCase()
    : 'ativo';

  try {
    const result = await pool.query(
      `UPDATE empresas_clientes
       SET razao_social = $1,
           nome_fantasia = $2,
           cnpj = $3,
           telefone_whatsapp = $4,
           email_contato = $5,
           responsavel_rh = $6,
           grau_risco = $7,
           status = $8,
           observacoes = $9,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $10
       RETURNING *`,
      [
        razao_social.trim(),
        nome_fantasia ? nome_fantasia.trim() : null,
        cnpj.trim(),
        telefone_whatsapp ? telefone_whatsapp.trim() : null,
        email_contato ? email_contato.trim() : null,
        responsavel_rh ? responsavel_rh.trim() : null,
        grauNum,
        statusVal,
        observacoes ? observacoes.trim() : null,
        id
      ]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Empresa cliente não encontrada' });
    }
    return res.json({ empresa: result.rows[0] });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Já existe outra empresa cadastrada com este CNPJ' });
    }
    console.error('Erro ao atualizar empresa cliente:', err);
    return res.status(500).json({ error: 'Erro ao atualizar empresa cliente' });
  }
});

// Inativar empresa cliente e mover pasta no Servidor Dell para "1-CLIENTES INATIVOS"
app.patch('/api/clientes/:id/inativar', authMiddleware, async (req, res) => {
  const { id } = req.params;
  try {
    const empRes = await pool.query(
      'SELECT id, razao_social, nome_fantasia, pasta_dell, status_ativo FROM empresas_clientes WHERE id = $1',
      [id]
    );
    if (!empRes.rows.length) {
      return res.status(404).json({ error: 'Empresa cliente não encontrada.' });
    }
    const emp = empRes.rows[0];
    let pastaMovida = false;
    let novoCaminhoDell = emp.pasta_dell || null;
    let aviso = null;

    if (emp.pasta_dell && !String(emp.pasta_dell).toUpperCase().startsWith('1-CLIENTES INATIVOS')) {
      try {
        const fsLocal = require('fs');
        const resolved = resolverCaminhoDellSeguro('clientes', emp.pasta_dell);
        const dirInativos = path.join(DELL_MOUNT_ROOT, 'clientes', '1-CLIENTES INATIVOS');
        if (resolved && fsLocal.existsSync(resolved.fullPath) && fsLocal.existsSync(dirInativos)) {
          const nomePasta = path.basename(resolved.cleanSub);
          const destPath = path.join(dirInativos, nomePasta);
          if (!fsLocal.existsSync(destPath)) {
            fsLocal.renameSync(resolved.fullPath, destPath);
            pastaMovida = true;
            novoCaminhoDell = `1-CLIENTES INATIVOS/${nomePasta}`;
          } else {
            aviso = `Já existe uma pasta "${nomePasta}" dentro de 1-CLIENTES INATIVOS.`;
          }
        } else {
          aviso = 'Pasta no Servidor Dell não localizada ou VPN offline no momento.';
        }
      } catch (fsErr) {
        console.error('[Inativar Empresa Dell Move Error]:', fsErr.message);
        aviso = 'Empresa inativada no sistema, mas houve erro ao mover pasta no Dell: ' + fsErr.message;
      }
    }

    await pool.query(
      `UPDATE empresas_clientes
       SET status = 'inativo',
           status_ativo = FALSE,
           pasta_dell = COALESCE($1, pasta_dell),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $2`,
      [novoCaminhoDell, id]
    );

    await pool.query(
      `UPDATE demandas_kanban
       SET status_coluna = 'arquivado',
           updated_at = CURRENT_TIMESTAMP
       WHERE empresa_id = $1
         AND status_coluna NOT IN ('concluido', 'arquivado')`,
      [id]
    ).catch(() => {});

    return res.json({
      ok: true,
      pasta_movida: pastaMovida,
      novo_caminho_dell: novoCaminhoDell,
      aviso
    });
  } catch (err) {
    console.error('[Inativar Empresa Error]:', err);
    return res.status(500).json({ error: 'Erro ao inativar empresa cliente.' });
  }
});

// CRUD Colaboradores da Empresa (Operador Central)
app.post('/api/clientes/:id/colaboradores', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const {
    nome, cpf, matricula, cargo, setor,
    data_admissao, data_nascimento, genero,
    email, telefone, tipo_ultimo_aso, data_ultimo_aso,
    status_aptidao, data_proximo_periodico
  } = req.body || {};

  if (!nome || !nome.trim()) {
    return res.status(400).json({ error: 'Nome do colaborador é obrigatório' });
  }

  try {
    const result = await pool.query(
      `INSERT INTO colaboradores (
        empresa_id, nome, cpf, matricula, cargo, setor,
        data_admissao, data_nascimento, genero,
        email, telefone, tipo_ultimo_aso, data_ultimo_aso,
        status_aptidao, data_proximo_periodico, ativo
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,true)
      RETURNING *`,
      [
        id,
        nome.trim(),
        cpf ? cpf.trim() : null,
        matricula ? matricula.trim() : null,
        cargo ? cargo.trim() : null,
        setor ? setor.trim() : null,
        data_admissao || null,
        data_nascimento || null,
        genero || null,
        email ? email.trim() : null,
        telefone ? telefone.trim() : null,
        tipo_ultimo_aso || 'Periódico',
        data_ultimo_aso || null,
        status_aptidao || 'Apto',
        data_proximo_periodico || null
      ]
    );
    return res.status(201).json({ colaborador: result.rows[0] });
  } catch (err) {
    console.error('Erro ao cadastrar colaborador:', err);
    return res.status(500).json({ error: 'Erro ao cadastrar colaborador' });
  }
});

app.put('/api/clientes/:id/colaboradores/:colabId', authMiddleware, async (req, res) => {
  const { id, colabId } = req.params;
  const {
    nome, cpf, matricula, cargo, setor,
    data_admissao, data_nascimento, genero,
    email, telefone, tipo_ultimo_aso, data_ultimo_aso,
    status_aptidao, data_proximo_periodico, ativo
  } = req.body || {};

  if (!nome || !nome.trim()) {
    return res.status(400).json({ error: 'Nome do colaborador é obrigatório' });
  }

  try {
    const result = await pool.query(
      `UPDATE colaboradores
       SET nome = $1, cpf = $2, matricula = $3, cargo = $4, setor = $5,
           data_admissao = $6, data_nascimento = $7, genero = $8,
           email = $9, telefone = $10, tipo_ultimo_aso = $11, data_ultimo_aso = $12,
           status_aptidao = $13, data_proximo_periodico = $14,
           ativo = COALESCE($15, ativo),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $16 AND empresa_id = $17
       RETURNING *`,
      [
        nome.trim(),
        cpf ? cpf.trim() : null,
        matricula ? matricula.trim() : null,
        cargo ? cargo.trim() : null,
        setor ? setor.trim() : null,
        data_admissao || null,
        data_nascimento || null,
        genero || null,
        email ? email.trim() : null,
        telefone ? telefone.trim() : null,
        tipo_ultimo_aso || 'Periódico',
        data_ultimo_aso || null,
        status_aptidao || 'Apto',
        data_proximo_periodico || null,
        typeof ativo === 'boolean' ? ativo : null,
        colabId,
        id
      ]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Colaborador não encontrado' });
    }
    return res.json({ colaborador: result.rows[0] });
  } catch (err) {
    console.error('Erro ao atualizar colaborador:', err);
    return res.status(500).json({ error: 'Erro ao atualizar colaborador' });
  }
});

app.delete('/api/clientes/:id/colaboradores/:colabId', authMiddleware, async (req, res) => {
  const { id, colabId } = req.params;
  try {
    const result = await pool.query(
      'DELETE FROM colaboradores WHERE id = $1 AND empresa_id = $2 RETURNING id',
      [colabId, id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Colaborador não encontrado' });
    }
    return res.json({ success: true, id: colabId });
  } catch (err) {
    console.error('Erro ao excluir colaborador:', err);
    return res.status(500).json({ error: 'Erro ao excluir colaborador' });
  }
});

app.post('/api/clientes/:id/colaboradores/importar', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const { colaboradores } = req.body || {};
  if (!Array.isArray(colaboradores) || colaboradores.length === 0) {
    return res.status(400).json({ error: 'Nenhum colaborador válido enviado para importação' });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let inseridos = 0;
    for (const c of colaboradores) {
      if (!c.nome || !String(c.nome).trim()) continue;
      await client.query(
        `INSERT INTO colaboradores (
          empresa_id, nome, cpf, cargo, setor, tipo_ultimo_aso, data_ultimo_aso, status_aptidao, data_proximo_periodico, ativo
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,true)`,
        [
          id,
          String(c.nome).trim(),
          c.cpf ? String(c.cpf).trim() : null,
          c.cargo ? String(c.cargo).trim() : null,
          c.setor ? String(c.setor).trim() : null,
          c.tipo_ultimo_aso || 'Periódico',
          c.data_ultimo_aso || null,
          c.status_aptidao || 'Apto',
          c.data_proximo_periodico || null
        ]
      );
      inseridos++;
    }
    await client.query('COMMIT');
    return res.status(201).json({ success: true, inseridos });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Erro ao importar colaboradores:', err);
    return res.status(500).json({ error: 'Erro ao importar colaboradores' });
  } finally {
    client.release();
  }
});

// CRUD Eventos do Calendário & Prazos da Empresa
app.get('/api/clientes/:id/eventos', authMiddleware, async (req, res) => {
  const { id } = req.params;
  try {
    const result = await pool.query(
      'SELECT * FROM eventos_calendario WHERE empresa_id = $1 ORDER BY data_evento ASC, hora_evento ASC NULLS LAST',
      [id]
    );
    return res.json({ eventos: result.rows });
  } catch (err) {
    console.error('Erro ao listar eventos:', err);
    return res.status(500).json({ error: 'Erro ao listar eventos do calendário' });
  }
});

app.post('/api/clientes/:id/eventos', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const { titulo, tipo, data_evento, hora_evento, status, responsavel, observacoes } = req.body || {};
  if (!titulo || !titulo.trim()) {
    return res.status(400).json({ error: 'Título do evento é obrigatório' });
  }
  if (!data_evento) {
    return res.status(400).json({ error: 'Data do evento é obrigatória' });
  }
  const statusVal = ['previsto', 'concluido', 'cancelado'].includes(status) ? status : 'previsto';
  try {
    const result = await pool.query(
      `INSERT INTO eventos_calendario (
        empresa_id, titulo, tipo, data_evento, hora_evento, status, responsavel, observacoes, criado_por
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      RETURNING *`,
      [
        id,
        titulo.trim(),
        tipo || 'reuniao',
        data_evento,
        hora_evento ? hora_evento.trim() : null,
        statusVal,
        responsavel ? responsavel.trim() : null,
        observacoes ? observacoes.trim() : null,
        req.user?.id || null
      ]
    );
    return res.status(201).json({ evento: result.rows[0] });
  } catch (err) {
    console.error('Erro ao criar evento:', err);
    return res.status(500).json({ error: 'Erro ao criar evento no calendário' });
  }
});

app.put('/api/clientes/:id/eventos/:eventoId', authMiddleware, async (req, res) => {
  const { id, eventoId } = req.params;
  const { titulo, tipo, data_evento, hora_evento, status, responsavel, observacoes } = req.body || {};
  if (!titulo || !titulo.trim()) {
    return res.status(400).json({ error: 'Título do evento é obrigatório' });
  }
  if (!data_evento) {
    return res.status(400).json({ error: 'Data do evento é obrigatória' });
  }
  const statusVal = ['previsto', 'concluido', 'cancelado'].includes(status) ? status : 'previsto';
  try {
    const result = await pool.query(
      `UPDATE eventos_calendario
       SET titulo = $1, tipo = $2, data_evento = $3, hora_evento = $4,
           status = $5, responsavel = $6, observacoes = $7,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $8 AND empresa_id = $9
       RETURNING *`,
      [
        titulo.trim(),
        tipo || 'reuniao',
        data_evento,
        hora_evento ? hora_evento.trim() : null,
        statusVal,
        responsavel ? responsavel.trim() : null,
        observacoes ? observacoes.trim() : null,
        eventoId,
        id
      ]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Evento não encontrado' });
    }
    return res.json({ evento: result.rows[0] });
  } catch (err) {
    console.error('Erro ao atualizar evento:', err);
    return res.status(500).json({ error: 'Erro ao atualizar evento' });
  }
});

app.delete('/api/clientes/:id/eventos/:eventoId', authMiddleware, async (req, res) => {
  const { id, eventoId } = req.params;
  try {
    const result = await pool.query(
      'DELETE FROM eventos_calendario WHERE id = $1 AND empresa_id = $2 RETURNING id',
      [eventoId, id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Evento não encontrado' });
    }
    return res.json({ success: true, id: eventoId });
  } catch (err) {
    console.error('Erro ao excluir evento:', err);
    return res.status(500).json({ error: 'Erro ao excluir evento' });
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
  const { busca, limite } = req.query;
  const maxRows = Math.min(2000, Math.max(1, parseInt(limite, 10) || 1000));
  try {
    let query = 'SELECT id, razao_social, nome_fantasia, cnpj, responsavel_rh, telefone_whatsapp FROM empresas_clientes WHERE status = $1';
    const params = ['ativo'];

    if (busca) {
      params.push(`%${busca}%`);
      query += ` AND (razao_social ILIKE $2 OR nome_fantasia ILIKE $2 OR cnpj ILIKE $2)`;
    }

    params.push(maxRows);
    query += ` ORDER BY COALESCE(NULLIF(TRIM(nome_fantasia), ''), razao_social) ASC LIMIT $${params.length}`;
    const result = await pool.query(query, params);
    return res.json(result.rows);
  } catch (err) {
    return res.status(500).json({ error: 'Erro ao buscar empresas' });
  }
});

// ------------------------------------------------------------------------------
// WHITE LABEL & IDENTIDADE VISUAL POR CLIENTE
// ------------------------------------------------------------------------------
// Obter dados de White Label de uma empresa
app.get('/api/empresas/:id/white-label', authMiddleware, async (req, res) => {
  const { id } = req.params;
  try {
    const result = await pool.query(
      `SELECT id, razao_social, nome_fantasia, cnpj,
              white_label_ativo, logo_url, cor_primaria, cor_secundaria,
              nome_marca, mensagem_portal
       FROM empresas_clientes
       WHERE id = $1`,
      [id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Empresa não encontrada' });
    }
    const emp = result.rows[0];
    return res.json({
      empresa_id: emp.id,
      razao_social: emp.razao_social,
      nome_fantasia: emp.nome_fantasia,
      white_label_ativo: Boolean(emp.white_label_ativo),
      logo_url: emp.logo_url || '',
      cor_primaria: emp.cor_primaria || '#0071e3',
      cor_secundaria: emp.cor_secundaria || '#f5f5f7',
      nome_marca: emp.nome_marca || emp.nome_fantasia || emp.razao_social,
      mensagem_portal: emp.mensagem_portal || ''
    });
  } catch (err) {
    console.error('❌ [WhiteLabel GET Error]:', err.message);
    return res.status(500).json({ error: 'Erro ao buscar configurações de white label' });
  }
});

// Atualizar dados de White Label de uma empresa
app.put('/api/empresas/:id/white-label', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const {
    white_label_ativo,
    logo_url,
    cor_primaria,
    cor_secundaria,
    nome_marca,
    mensagem_portal
  } = req.body;

  try {
    const corPrimariaLimpa = (cor_primaria && /^#[0-9A-Fa-f]{6}$/.test(cor_primaria.trim())) 
      ? cor_primaria.trim() 
      : '#0071e3';

    const corSecundariaLimpa = (cor_secundaria && /^#[0-9A-Fa-f]{6}$/.test(cor_secundaria.trim())) 
      ? cor_secundaria.trim() 
      : '#f5f5f7';

    const result = await pool.query(
      `UPDATE empresas_clientes
       SET white_label_ativo = $1,
           logo_url = $2,
           cor_primaria = $3,
           cor_secundaria = $4,
           nome_marca = $5,
           mensagem_portal = $6,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $7
       RETURNING id, razao_social, nome_fantasia, white_label_ativo, logo_url, cor_primaria, cor_secundaria, nome_marca, mensagem_portal`,
      [
        Boolean(white_label_ativo),
        logo_url ? logo_url.trim() : null,
        corPrimariaLimpa,
        corSecundariaLimpa,
        nome_marca ? nome_marca.trim() : null,
        mensagem_portal ? mensagem_portal.trim() : null,
        id
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Empresa não encontrada' });
    }

    const atualizada = result.rows[0];
    return res.json({
      ok: true,
      empresa: atualizada
    });
  } catch (err) {
    console.error('❌ [WhiteLabel PUT Error]:', err.message);
    return res.status(500).json({ error: 'Erro ao salvar personalização white label' });
  }
});

// ------------------------------------------------------------------------------
// WHITE LABEL DA EMPRESA CONTRATANTE (IDENTIDADE GLOBAL DA PLATAFORMA)
// ------------------------------------------------------------------------------
// Obter identidade visual ativa da plataforma (Pública/Autenticada)
app.get('/api/plataforma/white-label', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT tenant_id, nome_plataforma, slogan, razao_social, cnpj,
              logo_url, logo_dark_url, favicon_url, cor_primaria, cor_secundaria, cor_accent,
              email_suporte, telefone_suporte, texto_rodape
       FROM plataforma_white_label
       WHERE tenant_id = 'default'
       LIMIT 1`
    );
    if (result.rows.length === 0) {
      return res.json({
        nome_plataforma: 'VitaCare Ocupacional',
        slogan: 'Central Multiatendente & Gestão Integrada de SST',
        razao_social: 'VitaCare Medicina e Segurança Ocupacional Ltda',
        cnpj: '37.960.400/0001-59',
        logo_url: 'img/logo-vitacare.png',
        cor_primaria: '#0071e3',
        cor_secundaria: '#f5f5f7',
        cor_accent: '#f89301',
        email_suporte: 'suporte@vitacare.com.br',
        telefone_suporte: '(11) 4002-8922',
        texto_rodape: 'VitaCare Ocupacional • Todos os direitos reservados'
      });
    }
    return res.json(result.rows[0]);
  } catch (err) {
    console.error('❌ [Plataforma WhiteLabel GET Error]:', err.message);
    return res.status(500).json({ error: 'Erro ao buscar identidade da plataforma' });
  }
});

// Atualizar identidade visual da plataforma contratante (Apenas Diretoria/Admin)
app.put('/api/plataforma/white-label', authMiddleware, adminMiddleware, async (req, res) => {
  const {
    nome_plataforma,
    slogan,
    razao_social,
    cnpj,
    logo_url,
    logo_dark_url,
    favicon_url,
    cor_primaria,
    cor_secundaria,
    cor_accent,
    email_suporte,
    telefone_suporte,
    texto_rodape
  } = req.body;

  try {
    const corPrimariaLimpa = (cor_primaria && /^#[0-9A-Fa-f]{6}$/.test(cor_primaria.trim())) 
      ? cor_primaria.trim() 
      : '#0071e3';

    const corSecundariaLimpa = (cor_secundaria && /^#[0-9A-Fa-f]{6}$/.test(cor_secundaria.trim())) 
      ? cor_secundaria.trim() 
      : '#f5f5f7';

    const corAccentLimpa = (cor_accent && /^#[0-9A-Fa-f]{6}$/.test(cor_accent.trim())) 
      ? cor_accent.trim() 
      : '#f89301';

    const result = await pool.query(
      `INSERT INTO plataforma_white_label (
         tenant_id, nome_plataforma, slogan, razao_social, cnpj,
         logo_url, logo_dark_url, favicon_url, cor_primaria, cor_secundaria, cor_accent,
         email_suporte, telefone_suporte, texto_rodape, atualizado_em
       )
       VALUES ('default', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NOW())
       ON CONFLICT (tenant_id) DO UPDATE SET
         nome_plataforma = EXCLUDED.nome_plataforma,
         slogan = EXCLUDED.slogan,
         razao_social = EXCLUDED.razao_social,
         cnpj = EXCLUDED.cnpj,
         logo_url = EXCLUDED.logo_url,
         logo_dark_url = EXCLUDED.logo_dark_url,
         favicon_url = EXCLUDED.favicon_url,
         cor_primaria = EXCLUDED.cor_primaria,
         cor_secundaria = EXCLUDED.cor_secundaria,
         cor_accent = EXCLUDED.cor_accent,
         email_suporte = EXCLUDED.email_suporte,
         telefone_suporte = EXCLUDED.telefone_suporte,
         texto_rodape = EXCLUDED.texto_rodape,
         atualizado_em = NOW()
       RETURNING *`,
      [
        String(nome_plataforma || 'VitaCare Ocupacional').trim(),
        String(slogan || '').trim(),
        String(razao_social || '').trim(),
        String(cnpj || '').trim(),
        String(logo_url || 'img/logo-vitacare.png').trim(),
        logo_dark_url ? String(logo_dark_url).trim() : null,
        favicon_url ? String(favicon_url).trim() : null,
        corPrimariaLimpa,
        corSecundariaLimpa,
        corAccentLimpa,
        String(email_suporte || '').trim(),
        String(telefone_suporte || '').trim(),
        String(texto_rodape || '').trim()
      ]
    );

    return res.json({
      ok: true,
      config: result.rows[0]
    });
  } catch (err) {
    console.error('❌ [Plataforma WhiteLabel PUT Error]:', err.message);
    return res.status(500).json({ error: 'Erro ao salvar identidade da plataforma: ' + err.message });
  }
});

// Upload de logotipo próprio da empresa contratante (PNG, SVG, JPG, WEBP)
app.post('/api/plataforma/white-label/logo', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const fsLocal = require('fs');
    const { nome_arquivo, conteudo_base64 } = req.body || {};
    if (!conteudo_base64 || typeof conteudo_base64 !== 'string') {
      return res.status(400).json({ error: 'Arquivo de logotipo não fornecido.' });
    }

    const matchMime = conteudo_base64.match(/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,/i);
    let ext = '';
    if (matchMime) {
      const m = matchMime[1].toLowerCase();
      ext = m === 'svg+xml' ? '.svg' : (m === 'jpeg' ? '.jpg' : '.' + m);
    } else if (nome_arquivo) {
      const e = path.extname(String(nome_arquivo)).toLowerCase();
      if (['.png', '.jpg', '.jpeg', '.webp', '.svg'].includes(e)) {
        ext = e === '.jpeg' ? '.jpg' : e;
      }
    }

    if (!ext) {
      return res.status(400).json({ error: 'Formato inválido. Envie PNG, SVG, JPG ou WEBP.' });
    }

    const rawBase64 = conteudo_base64.includes(',') ? conteudo_base64.split(',')[1] : conteudo_base64;
    const buffer = Buffer.from(rawBase64, 'base64');
    if (!buffer.length) {
      return res.status(400).json({ error: 'Arquivo vazio.' });
    }
    if (buffer.length > 5 * 1024 * 1024) {
      return res.status(400).json({ error: 'Logotipo excede o limite de 5 MB.' });
    }

    const uploadsDir = path.join(__dirname, 'public', 'img', 'uploads');
    if (!fsLocal.existsSync(uploadsDir)) {
      fsLocal.mkdirSync(uploadsDir, { recursive: true });
    }

    const fileName = `logo-contratante-${Date.now()}${ext}`;
    const destPath = path.join(uploadsDir, fileName);
    fsLocal.writeFileSync(destPath, buffer);

    const logoUrl = `img/uploads/${fileName}`;

    await pool.query(
      `UPDATE plataforma_white_label
       SET logo_url = $1, atualizado_em = NOW()
       WHERE tenant_id = 'default'`,
      [logoUrl]
    );

    console.log(`🎨 [WhiteLabel Logo Upload] ${req.user.email} enviou novo logotipo: ${logoUrl} (${buffer.length} bytes)`);
    return res.status(201).json({ ok: true, logo_url: logoUrl });
  } catch (err) {
    console.error('❌ [Plataforma WhiteLabel Logo Upload Error]:', err.message);
    return res.status(500).json({ error: 'Erro ao salvar logotipo: ' + err.message });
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
// CHAT INTERNO DA EQUIPE VITACARE [VITA-ATA-03]
// ------------------------------------------------------------------------------
app.get('/api/chat-interno/canais', authMiddleware, async (req, res) => {
  try {
    const ops = await pool.query(
      'SELECT id, nome, email, setor_padrao, role, avatar_url FROM operadores WHERE ativo = TRUE ORDER BY nome ASC'
    );
    const canais = [
      { id: 'geral', nome: 'Geral (Toda Equipe)', tipo: 'canal', descricao: 'Avisos e alinhamentos gerais da VitaCare' },
      { id: 'comercial', nome: 'Comercial', tipo: 'canal', descricao: 'Propostas, renovações e vendas' },
      { id: 'agendamento', nome: 'Agendamento & RH', tipo: 'canal', descricao: 'Exames ASO, clínicas e recepção' },
      { id: 'tecnico', nome: 'Técnico SST & Medicina', tipo: 'canal', descricao: 'PGR, PCMSO, laudos e eSocial' },
    ];
    return res.json({
      canais,
      colegas: ops.rows.filter(o => o.id !== req.user.id),
      meu_id: req.user.id
    });
  } catch (err) {
    console.error('[Chat Interno Canais Error]:', err);
    return res.status(500).json({ error: 'Erro ao carregar canais do chat interno' });
  }
});

app.get('/api/chat-interno/mensagens', authMiddleware, async (req, res) => {
  const canal = String(req.query.canal || 'geral').trim().slice(0, 120);
  try {
    const result = await pool.query(
      `SELECT m.id, m.canal, m.remetente_id, m.remetente_nome, m.remetente_setor, m.conteudo, m.mencoes, m.created_at,
              o.avatar_url AS remetente_avatar
         FROM mensagens_chat_interno m
         LEFT JOIN operadores o ON o.id = m.remetente_id
        WHERE m.canal = $1
        ORDER BY m.created_at ASC
        LIMIT 150`,
      [canal]
    );
    return res.json(result.rows);
  } catch (err) {
    console.error('[Chat Interno Get Error]:', err);
    return res.status(500).json({ error: 'Erro ao carregar mensagens do chat interno' });
  }
});

app.post('/api/chat-interno/mensagens', authMiddleware, async (req, res) => {
  const canal = String(req.body?.canal || 'geral').trim().slice(0, 120);
  const conteudo = String(req.body?.conteudo || '').trim();
  const mencoes = Array.isArray(req.body?.mencoes) ? req.body.mencoes : [];
  if (!conteudo) {
    return res.status(400).json({ error: 'Digite uma mensagem para enviar.' });
  }
  try {
    const result = await pool.query(
      `INSERT INTO mensagens_chat_interno (canal, remetente_id, remetente_nome, remetente_setor, conteudo, mencoes)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)
       RETURNING *`,
      [canal, req.user.id || null, req.user.nome || 'Operador', req.user.setor_padrao || 'geral', conteudo, JSON.stringify(mencoes)]
    );
    return res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('[Chat Interno Post Error]:', err);
    return res.status(500).json({ error: 'Erro ao enviar mensagem no chat interno' });
  }
});

app.get('/api/chat-interno/mencoes-recentes', authMiddleware, async (req, res) => {
  const desde = req.query.desde || new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  try {
    const result = await pool.query(
      `SELECT id, canal, remetente_nome, conteudo, created_at
         FROM mensagens_chat_interno
        WHERE remetente_id IS DISTINCT FROM $1
          AND created_at > $2
          AND (
            mencoes @> jsonb_build_array(jsonb_build_object('id', $1::text))
            OR mencoes @> '[{"id":"todos"}]'::jsonb
          )
        ORDER BY created_at DESC
        LIMIT 20`,
      [req.user.id, desde]
    );
    return res.json(result.rows);
  } catch (err) {
    return res.status(500).json({ error: 'Erro ao buscar menções' });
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
      let avatarFinal = avatar_url;
      if (typeof avatar_url === 'string' && avatar_url.startsWith('data:image/')) {
        const fsLocal = require('fs');
        const matchMime = avatar_url.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i);
        const m = matchMime ? matchMime[1].toLowerCase() : 'jpg';
        const ext = m === 'jpeg' ? '.jpg' : '.' + m;
        const rawBase64 = avatar_url.split(',')[1] || '';
        const buffer = Buffer.from(rawBase64, 'base64');
        const uploadsDir = path.join(__dirname, 'public', 'img', 'uploads');
        if (!fsLocal.existsSync(uploadsDir)) {
          fsLocal.mkdirSync(uploadsDir, { recursive: true });
        }
        const safeUserId = String(req.user.id).replace(/[^a-zA-Z0-9_-]/g, '');
        const fileName = `avatar-${safeUserId}-${Date.now()}${ext}`;
        fsLocal.writeFileSync(path.join(uploadsDir, fileName), buffer);
        avatarFinal = `img/uploads/${fileName}`;
      }
      values.push(avatarFinal);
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
const WAHA_SESSION_CONFIG = {
  client: {
    deviceName: 'macOS',
    browserName: 'Chrome'
  },
  noweb: {
    markOnline: true,
    store: { enabled: true, fullSync: true }
  },
  webhooks: [{ url: 'http://vitacare-app:3000/webhook/waha', events: ['message', 'message.any'] }]
};

app.get('/api/waha/sessions', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const response = await fetch(`${WAHA_URL}/api/sessions?all=true`, {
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

    await new Promise(r => setTimeout(r, 600));

    const response = await fetch(`${WAHA_URL}/api/sessions/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': WAHA_API_KEY },
      body: JSON.stringify({
        name: session,
        config: WAHA_SESSION_CONFIG,
      }),
    });
    const data = await response.json();
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/waha/sessions/:session/reset', authMiddleware, adminMiddleware, async (req, res) => {
  const { session } = req.params;
  try {
    await fetch(`${WAHA_URL}/api/sessions/${session}/logout`, {
      method: 'POST',
      headers: { 'X-Api-Key': WAHA_API_KEY },
    }).catch(() => {});

    await fetch(`${WAHA_URL}/api/sessions/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': WAHA_API_KEY },
      body: JSON.stringify({ name: session }),
    }).catch(() => {});

    await new Promise(r => setTimeout(r, 800));

    const response = await fetch(`${WAHA_URL}/api/sessions/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': WAHA_API_KEY },
      body: JSON.stringify({
        name: session,
        config: WAHA_SESSION_CONFIG,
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
    let sessionsRes = await fetch(`${WAHA_URL}/api/sessions?all=true`, {
      headers: { 'X-Api-Key': WAHA_API_KEY },
    });
    let sessionsList = sessionsRes.ok ? await sessionsRes.json() : [];
    let curr = Array.isArray(sessionsList) ? sessionsList.find(s => s.name === session) : null;

    if (!curr || curr.status === 'STOPPED' || curr.status === 'FAILED') {
      await fetch(`${WAHA_URL}/api/sessions/stop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Api-Key': WAHA_API_KEY },
        body: JSON.stringify({ name: session }),
      }).catch(() => {});

      await new Promise(r => setTimeout(r, 500));

      await fetch(`${WAHA_URL}/api/sessions/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Api-Key': WAHA_API_KEY },
        body: JSON.stringify({
          name: session,
          config: WAHA_SESSION_CONFIG,
        }),
      });

      for (let i = 0; i < 8; i++) {
        await new Promise(r => setTimeout(r, 500));
        let checkRes = await fetch(`${WAHA_URL}/api/sessions?all=true`, {
          headers: { 'X-Api-Key': WAHA_API_KEY },
        });
        if (checkRes.ok) {
          let list = await checkRes.json();
          let s = Array.isArray(list) ? list.find(item => item.name === session) : null;
          if (s && s.status === 'SCAN_QR_CODE') break;
        }
      }
    }

    let response = await fetch(`${WAHA_URL}/api/${session}/auth/qr`, {
      headers: { 'X-Api-Key': WAHA_API_KEY },
    });

    if (!response.ok) {
      return res.status(404).json({ error: 'QR Code indisponível ou sessão já conectada' });
    }

    const contentType = response.headers.get('content-type') || 'image/png';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const buffer = await response.arrayBuffer();
    return res.send(Buffer.from(buffer));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ==============================================================================
// 9. PORTAL DO CLIENTE (RH DA EMPRESA) & MOTOR DE ALERTAS WHATSAPP
// ==============================================================================

// Rota estática direta para o Portal do Cliente
app.get([
  '/portal',
  '/portal/',
  '/vitacare/portal',
  '/vitacare/portal/',
  '/vita',
  '/vita/',
  '/vitacare/vita',
  '/vitacare/vita/'
], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'portal.html'));
});

// --- AUTENTICAÇÃO DO CLIENTE NO PORTAL ---
app.post('/api/portal/auth/login', async (req, res) => {
  const { email, senha, cnpj } = req.body;
  if (!email || !senha) {
    return res.status(400).json({ error: 'E-mail e senha são obrigatórios' });
  }

  try {
    let query = `
      SELECT u.*, 
             e.razao_social, e.nome_fantasia, e.cnpj as empresa_cnpj, e.grau_risco, 
             e.telefone_whatsapp as empresa_whatsapp, e.email_contato as empresa_email
      FROM usuarios_empresas u
      JOIN empresas_clientes e ON u.empresa_id = e.id
      WHERE LOWER(u.email) = LOWER($1) AND e.status = 'ativo'
    `;
    const params = [email.trim()];

    if (cnpj && cnpj.trim()) {
      const cleanCnpj = cnpj.replace(/[^0-9]/g, '');
      if (cleanCnpj) {
        params.push(`%${cleanCnpj}%`);
        query += ` AND regexp_replace(e.cnpj, '[^0-9]', '', 'g') LIKE $${params.length}`;
      }
    }

    const result = await pool.query(query, params);
    if (result.rows.length === 0) {
      // Fallback para administradores/supervisores acessarem o Portal RH
      const opRes = await pool.query(
        "SELECT * FROM operadores WHERE LOWER(email) = LOWER($1) AND role IN ('admin', 'supervisor') AND ativo = TRUE",
        [email.trim()]
      );
      if (opRes.rows.length > 0) {
        const op = opRes.rows[0];
        const match = await bcrypt.compare(String(senha).trim(), op.senha_hash);
        if (match) {
          // Busca a empresa solicitada pelo CNPJ ou a primeira empresa ativa
          let empQuery = "SELECT * FROM empresas_clientes WHERE status = 'ativo'";
          const empParams = [];
          if (cnpj && cnpj.trim()) {
            const cleanCnpj = cnpj.replace(/[^0-9]/g, '');
            if (cleanCnpj) {
              empParams.push(`%${cleanCnpj}%`);
              empQuery += ` AND regexp_replace(cnpj, '[^0-9]', '', 'g') LIKE $1`;
            }
          }
          empQuery += " ORDER BY id ASC LIMIT 1";
          const empRes = await pool.query(empQuery, empParams);
          if (empRes.rows.length > 0) {
            const empresa = empRes.rows[0];
            const token = jwt.sign(
              {
                id: op.id,
                empresa_id: empresa.id,
                nome: op.nome,
                email: op.email,
                tipo: 'portal_cliente',
                role: 'admin',
                is_admin_impersonating: true
              },
              JWT_SECRET,
              { expiresIn: '7d' }
            );
            return res.json({
              token,
              usuario: {
                id: op.id,
                nome: op.nome,
                email: op.email,
                cargo_rh: 'Administrador VitaCare',
                telefone_whatsapp: '',
                role: 'admin',
                is_admin_impersonating: true,
                empresa: {
                  id: empresa.id,
                  razao_social: empresa.razao_social,
                  nome_fantasia: empresa.nome_fantasia,
                  cnpj: empresa.cnpj,
                  grau_risco: empresa.grau_risco,
                  telefone_whatsapp: empresa.telefone_whatsapp
                }
              }
            });
          }
        }
      }
      return res.status(401).json({ error: 'Credenciais inválidas ou empresa não localizada.' });
    }

    const usuario = result.rows[0];
    if (!usuario.ativo) {
      return res.status(403).json({ error: 'Acesso do usuário desativado. Contate o suporte da VitaCare.' });
    }

    const match = await bcrypt.compare(String(senha).trim(), usuario.senha_hash);
    if (!match) {
      return res.status(401).json({ error: 'E-mail ou senha incorretos.' });
    }

    const token = jwt.sign(
      {
        id: usuario.id,
        empresa_id: usuario.empresa_id,
        nome: usuario.nome,
        email: usuario.email,
        tipo: 'portal_cliente',
        role: 'cliente'
      },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    await pool.query('UPDATE usuarios_empresas SET ultimo_login_at = CURRENT_TIMESTAMP WHERE id = $1', [usuario.id]);

    return res.json({
      token,
      usuario: {
        id: usuario.id,
        nome: usuario.nome,
        email: usuario.email,
        cargo_rh: usuario.cargo_rh,
        telefone_whatsapp: usuario.telefone_whatsapp,
        empresa: {
          id: usuario.empresa_id,
          razao_social: usuario.razao_social,
          nome_fantasia: usuario.nome_fantasia,
          cnpj: usuario.empresa_cnpj,
          grau_risco: usuario.grau_risco,
          telefone_whatsapp: usuario.empresa_whatsapp
        }
      }
    });
  } catch (err) {
    console.error('[Portal Login Error]:', err);
    return res.status(500).json({ error: 'Erro interno ao realizar login no portal.' });
  }
});

// Dados do Usuário Ativo
app.get('/api/portal/auth/me', clienteAuthMiddleware, async (req, res) => {
  try {
    if (req.cliente.is_admin_impersonating || req.cliente.role === 'admin') {
      const empRes = await pool.query('SELECT * FROM empresas_clientes WHERE id = $1', [req.cliente.empresa_id]);
      if (empRes.rows.length === 0) return res.status(404).json({ error: 'Empresa não encontrada' });
      const emp = empRes.rows[0];
      return res.json({
        id: req.cliente.id,
        nome: req.cliente.nome,
        email: req.cliente.email,
        cargo_rh: 'Administrador VitaCare (Visualização Corporativa)',
        telefone_whatsapp: '',
        role: 'admin',
        is_admin_impersonating: true,
        ultimo_login_at: new Date().toISOString(),
        empresa: {
          id: emp.id,
          razao_social: emp.razao_social,
          nome_fantasia: emp.nome_fantasia,
          cnpj: emp.cnpj,
          grau_risco: emp.grau_risco,
          telefone_whatsapp: emp.telefone_whatsapp,
          email_contato: emp.email_contato,
          white_label: {
            ativo: Boolean(emp.white_label_ativo),
            logo_url: emp.logo_url || null,
            cor_primaria: emp.cor_primaria || '#0071e3',
            cor_secundaria: emp.cor_secundaria || '#f5f5f7',
            nome_marca: emp.nome_marca || emp.nome_fantasia || emp.razao_social,
            mensagem_portal: emp.mensagem_portal || null
          }
        }
      });
    }

    const result = await pool.query(
      `SELECT u.id, u.nome, u.email, u.cargo_rh, u.telefone_whatsapp, u.ultimo_login_at,
              e.id as empresa_id, e.razao_social, e.nome_fantasia, e.cnpj, e.grau_risco,
              e.telefone_whatsapp as empresa_whatsapp, e.email_contato as empresa_email,
              e.white_label_ativo, e.logo_url, e.cor_primaria, e.cor_secundaria, e.nome_marca, e.mensagem_portal
       FROM usuarios_empresas u
       JOIN empresas_clientes e ON u.empresa_id = e.id
       WHERE u.id = $1 AND u.ativo = TRUE`,
      [req.cliente.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Usuário não encontrado' });
    }

    const row = result.rows[0];
    return res.json({
      id: row.id,
      nome: row.nome,
      email: row.email,
      cargo_rh: row.cargo_rh,
      telefone_whatsapp: row.telefone_whatsapp,
      ultimo_login_at: row.ultimo_login_at,
      empresa: {
        id: row.empresa_id,
        razao_social: row.razao_social,
        nome_fantasia: row.nome_fantasia,
        cnpj: row.cnpj,
        grau_risco: row.grau_risco,
        telefone_whatsapp: row.empresa_whatsapp,
        email_contato: row.empresa_email,
        white_label: {
          ativo: Boolean(row.white_label_ativo),
          logo_url: row.logo_url || null,
          cor_primaria: row.cor_primaria || '#0071e3',
          cor_secundaria: row.cor_secundaria || '#f5f5f7',
          nome_marca: row.nome_marca || row.nome_fantasia || row.razao_social,
          mensagem_portal: row.mensagem_portal || null
        }
      }
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Impersonar empresa a partir da Central Multiatendente
app.post('/api/portal/impersonar/:empresaId', authMiddleware, async (req, res) => {
  try {
    if (!['admin', 'supervisor'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Apenas administradores ou supervisores podem impersonar empresas.' });
    }
    const { empresaId } = req.params;
    const empRes = await pool.query('SELECT * FROM empresas_clientes WHERE id = $1 AND status = $2', [empresaId, 'ativo']);
    if (empRes.rows.length === 0) {
      return res.status(404).json({ error: 'Empresa ativa não encontrada.' });
    }
    const empresa = empRes.rows[0];
    const token = jwt.sign(
      {
        id: req.user.id,
        empresa_id: empresa.id,
        nome: req.user.nome,
        email: req.user.email,
        tipo: 'portal_cliente',
        role: 'admin',
        is_admin_impersonating: true
      },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    return res.json({
      success: true,
      token,
      portal_url: `/vitacare/portal?impersonate_token=${token}`,
      empresa: {
        id: empresa.id,
        razao_social: empresa.razao_social,
        nome_fantasia: empresa.nome_fantasia,
        cnpj: empresa.cnpj
      }
    });
  } catch (err) {
    console.error('[Impersonar Error]:', err);
    return res.status(500).json({ error: 'Erro ao gerar token de impersonação' });
  }
});

// Listar empresas disponíveis para o switcher de admin no portal
app.get('/api/portal/empresas-disponiveis', clienteAuthMiddleware, async (req, res) => {
  try {
    if (!req.cliente.is_admin_impersonating && req.cliente.role !== 'admin') {
      return res.status(403).json({ error: 'Acesso restrito a administradores.' });
    }
    const result = await pool.query(
      "SELECT id, razao_social, nome_fantasia, cnpj FROM empresas_clientes WHERE status = 'ativo' ORDER BY COALESCE(nome_fantasia, razao_social) ASC"
    );
    return res.json(result.rows);
  } catch (err) {
    return res.status(500).json({ error: 'Erro ao listar empresas' });
  }
});

// Alternar empresa no portal (admin switcher)
app.post('/api/portal/alternar-empresa', clienteAuthMiddleware, async (req, res) => {
  try {
    if (!req.cliente.is_admin_impersonating && req.cliente.role !== 'admin') {
      return res.status(403).json({ error: 'Acesso restrito a administradores.' });
    }
    const { empresa_id } = req.body;
    if (!empresa_id) return res.status(400).json({ error: 'empresa_id é obrigatório' });

    const empRes = await pool.query('SELECT * FROM empresas_clientes WHERE id = $1 AND status = $2', [empresa_id, 'ativo']);
    if (empRes.rows.length === 0) {
      return res.status(404).json({ error: 'Empresa ativa não encontrada.' });
    }
    const empresa = empRes.rows[0];

    const token = jwt.sign(
      {
        id: req.cliente.id,
        empresa_id: empresa.id,
        nome: req.cliente.nome,
        email: req.cliente.email,
        tipo: 'portal_cliente',
        role: 'admin',
        is_admin_impersonating: true
      },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    return res.json({
      success: true,
      token,
      empresa: {
        id: empresa.id,
        razao_social: empresa.razao_social,
        nome_fantasia: empresa.nome_fantasia,
        cnpj: empresa.cnpj
      }
    });
  } catch (err) {
    return res.status(500).json({ error: 'Erro ao alternar empresa' });
  }
});

// --- DASHBOARD DO CLIENTE RH ---
app.get('/api/portal/dashboard', clienteAuthMiddleware, async (req, res) => {
  const empresaId = req.cliente.empresa_id;

  try {
    // 1. Dados da Empresa
    const empRes = await pool.query('SELECT * FROM empresas_clientes WHERE id = $1', [empresaId]);
    if (empRes.rows.length === 0) return res.status(404).json({ error: 'Empresa não encontrada' });
    const empresa = empRes.rows[0];

    // 2. Laudos Vigentes
    const laudosRes = await pool.query(
      'SELECT * FROM vencimentos_documentos WHERE empresa_id = $1 ORDER BY data_vencimento ASC',
      [empresaId]
    );

    // 3. Contadores de Colaboradores
    const colabStats = await pool.query(
      `SELECT 
         COUNT(*) as total,
         COUNT(*) FILTER (WHERE status_aptidao = 'Apto') as aptos,
         COUNT(*) FILTER (WHERE status_aptidao != 'Apto' OR status_aptidao IS NULL) as pendentes,
         COUNT(*) FILTER (WHERE data_proximo_periodico IS NOT NULL AND data_proximo_periodico <= CURRENT_DATE + INTERVAL '30 days') as vencendo_30d
       FROM colaboradores
       WHERE empresa_id = $1 AND ativo = TRUE`,
      [empresaId]
    );

    // 4. Próximos Exames Periódicos (60 dias)
    const periodicosRes = await pool.query(
      `SELECT id, nome, cpf, cargo, setor, data_ultimo_aso, tipo_ultimo_aso, status_aptidao, data_proximo_periodico
       FROM colaboradores
       WHERE empresa_id = $1 AND ativo = TRUE AND data_proximo_periodico IS NOT NULL
       ORDER BY data_proximo_periodico ASC
       LIMIT 10`,
      [empresaId]
    );

    // 5. Solicitações de Agendamento em Andamento (Kanban)
    const solicitacoesRes = await pool.query(
      `SELECT id, titulo, descricao, prioridade, status_coluna, created_at, prazo_limite
       FROM demandas_kanban
       WHERE empresa_id = $1
       ORDER BY created_at DESC
       LIMIT 10`,
      [empresaId]
    );

    return res.json({
      empresa: {
        id: empresa.id,
        razao_social: empresa.razao_social,
        nome_fantasia: empresa.nome_fantasia,
        cnpj: empresa.cnpj,
        grau_risco: empresa.grau_risco,
        telefone_whatsapp: empresa.telefone_whatsapp,
        email_contato: empresa.email_contato
      },
      kpis: colabStats.rows[0] || { total: 0, aptos: 0, pendentes: 0, vencendo_30d: 0 },
      laudos: laudosRes.rows,
      proximos_periodicos: periodicosRes.rows,
      solicitacoes_exames: solicitacoesRes.rows
    });
  } catch (err) {
    console.error('[Portal Dashboard Error]:', err);
    return res.status(500).json({ error: 'Erro ao carregar dados do dashboard do portal' });
  }
});

// --- GESTÃO DE COLABORADORES PELO CLIENTE ---
app.get('/api/portal/colaboradores', clienteAuthMiddleware, async (req, res) => {
  const empresaId = req.cliente.empresa_id;
  const { busca, setor, status_aptidao } = req.query;

  try {
    let query = 'SELECT * FROM colaboradores WHERE empresa_id = $1 AND ativo = TRUE';
    const params = [empresaId];

    if (busca && busca.trim()) {
      params.push(`%${busca.trim()}%`);
      query += ` AND (nome ILIKE $${params.length} OR cpf ILIKE $${params.length} OR cargo ILIKE $${params.length})`;
    }

    if (setor && setor !== 'todos') {
      params.push(setor);
      query += ` AND setor = $${params.length}`;
    }

    if (status_aptidao && status_aptidao !== 'todos') {
      params.push(status_aptidao);
      query += ` AND status_aptidao = $${params.length}`;
    }

    query += ' ORDER BY nome ASC';

    const result = await pool.query(query, params);
    return res.json(result.rows);
  } catch (err) {
    console.error('[Portal Colaboradores Error]:', err);
    return res.status(500).json({ error: 'Erro ao consultar colaboradores' });
  }
});

// Cadastro Individual
app.post('/api/portal/colaboradores', clienteAuthMiddleware, async (req, res) => {
  const empresaId = req.cliente.empresa_id;
  const { 
    nome, cpf, matricula, cargo, setor, data_nascimento, data_admissao,
    tipo_ultimo_aso, data_ultimo_aso, status_aptidao, email, telefone, genero 
  } = req.body;

  if (!nome || !nome.trim()) {
    return res.status(400).json({ error: 'O nome do colaborador é obrigatório' });
  }

  try {
    // Calcula próximo periódico (+1 ano por padrão)
    let proximoPeriodico = null;
    if (data_ultimo_aso) {
      const dt = new Date(data_ultimo_aso);
      if (!isNaN(dt.getTime())) {
        dt.setFullYear(dt.getFullYear() + 1);
        proximoPeriodico = dt.toISOString().split('T')[0];
      }
    }

    const query = `
      INSERT INTO colaboradores 
      (empresa_id, nome, cpf, matricula, cargo, setor, data_nascimento, data_admissao,
       tipo_ultimo_aso, data_ultimo_aso, status_aptidao, data_proximo_periodico, email, telefone, genero, ativo)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, TRUE)
      RETURNING *
    `;
    const values = [
      empresaId,
      nome.trim(),
      cpf ? cpf.trim() : null,
      matricula ? matricula.trim() : null,
      cargo ? cargo.trim() : 'Geral',
      setor ? setor.trim() : 'Operacional',
      data_nascimento || null,
      data_admissao || null,
      tipo_ultimo_aso || 'Admissional',
      data_ultimo_aso || null,
      status_aptidao || 'Apto',
      proximoPeriodico,
      email ? email.trim() : null,
      telefone ? telefone.trim() : null,
      genero || null
    ];

    const result = await pool.query(query, values);
    return res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('[Portal Colaborador Insert Error]:', err);
    return res.status(500).json({ error: 'Erro ao cadastrar colaborador' });
  }
});

// Edição de Colaborador
app.put('/api/portal/colaboradores/:id', clienteAuthMiddleware, async (req, res) => {
  const empresaId = req.cliente.empresa_id;
  const { id } = req.params;
  const { 
    nome, cpf, matricula, cargo, setor, data_nascimento, data_admissao,
    tipo_ultimo_aso, data_ultimo_aso, status_aptidao, email, telefone, genero 
  } = req.body;

  try {
    let proximoPeriodico = null;
    if (data_ultimo_aso) {
      const dt = new Date(data_ultimo_aso);
      if (!isNaN(dt.getTime())) {
        dt.setFullYear(dt.getFullYear() + 1);
        proximoPeriodico = dt.toISOString().split('T')[0];
      }
    }

    const query = `
      UPDATE colaboradores 
      SET nome = COALESCE($1, nome),
          cpf = COALESCE($2, cpf),
          matricula = COALESCE($3, matricula),
          cargo = COALESCE($4, cargo),
          setor = COALESCE($5, setor),
          data_nascimento = COALESCE($6, data_nascimento),
          data_admissao = COALESCE($7, data_admissao),
          tipo_ultimo_aso = COALESCE($8, tipo_ultimo_aso),
          data_ultimo_aso = COALESCE($9, data_ultimo_aso),
          status_aptidao = COALESCE($10, status_aptidao),
          data_proximo_periodico = COALESCE($11, data_proximo_periodico),
          email = COALESCE($12, email),
          telefone = COALESCE($13, telefone),
          genero = COALESCE($14, genero),
          updated_at = CURRENT_TIMESTAMP
      WHERE id = $15 AND empresa_id = $16
      RETURNING *
    `;

    const values = [
      nome ? nome.trim() : null,
      cpf ? cpf.trim() : null,
      matricula ? matricula.trim() : null,
      cargo ? cargo.trim() : null,
      setor ? setor.trim() : null,
      data_nascimento || null,
      data_admissao || null,
      tipo_ultimo_aso || null,
      data_ultimo_aso || null,
      status_aptidao || null,
      proximoPeriodico,
      email ? email.trim() : null,
      telefone ? telefone.trim() : null,
      genero || null,
      id,
      empresaId
    ];

    const result = await pool.query(query, values);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Colaborador não encontrado' });
    }

    return res.json(result.rows[0]);
  } catch (err) {
    console.error('[Portal Colaborador Update Error]:', err);
    return res.status(500).json({ error: 'Erro ao atualizar colaborador' });
  }
});

// Exclusão / Desativação
app.delete('/api/portal/colaboradores/:id', clienteAuthMiddleware, async (req, res) => {
  const empresaId = req.cliente.empresa_id;
  const { id } = req.params;

  try {
    const result = await pool.query(
      'UPDATE colaboradores SET ativo = FALSE WHERE id = $1 AND empresa_id = $2 RETURNING id',
      [id, empresaId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Colaborador não encontrado' });
    }

    return res.json({ message: 'Colaborador desativado com sucesso' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Importação em Lote (CSV / Array JSON)
app.post('/api/portal/colaboradores/importar', clienteAuthMiddleware, async (req, res) => {
  const empresaId = req.cliente.empresa_id;
  const { colaboradores } = req.body;

  if (!Array.isArray(colaboradores) || colaboradores.length === 0) {
    return res.status(400).json({ error: 'Lista de colaboradores inválida ou vazia' });
  }

  let importados = 0;
  let erros = [];

  for (let i = 0; i < colaboradores.length; i++) {
    const c = colaboradores[i];
    if (!c.nome || !c.nome.trim()) {
      erros.push(`Linha ${i + 1}: Nome é obrigatório`);
      continue;
    }

    try {
      let proximo = null;
      if (c.data_ultimo_aso) {
        const dt = new Date(c.data_ultimo_aso);
        if (!isNaN(dt.getTime())) {
          dt.setFullYear(dt.getFullYear() + 1);
          proximo = dt.toISOString().split('T')[0];
        }
      }

      await pool.query(
        `INSERT INTO colaboradores 
         (empresa_id, nome, cpf, matricula, cargo, setor, data_nascimento, data_admissao,
          tipo_ultimo_aso, data_ultimo_aso, status_aptidao, data_proximo_periodico, email, telefone, ativo)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, TRUE)`,
        [
          empresaId,
          c.nome.trim(),
          c.cpf ? c.cpf.trim() : null,
          c.matricula ? c.matricula.trim() : null,
          c.cargo ? c.cargo.trim() : 'Geral',
          c.setor ? c.setor.trim() : 'Operacional',
          c.data_nascimento || null,
          c.data_admissao || null,
          c.tipo_ultimo_aso || 'Periódico',
          c.data_ultimo_aso || null,
          c.status_aptidao || 'Apto',
          proximo,
          c.email || null,
          c.telefone || null
        ]
      );
      importados++;
    } catch (rowErr) {
      erros.push(`Linha ${i + 1} (${c.nome}): ${rowErr.message}`);
    }
  }

  return res.json({
    message: `${importados} colaboradores importados com sucesso!`,
    total_enviados: colaboradores.length,
    importados,
    erros
  });
});

// ==============================================================================
// 10. MOTOR DE AGENDAMENTO CLÍNICO DE ASO (GRADE DO GESTOR & SLOTS DO PORTAL)
// ==============================================================================

// Helper para gerar slots de 30 min entre hora_inicio e hora_fim
function gerarSlotsHorarios(inicioStr, fimStr, intervaloMin = 30) {
  if (!inicioStr || !fimStr) return [];
  const slots = [];
  const [hIni, mIni] = inicioStr.split(':').map(Number);
  const [hFim, mFim] = fimStr.split(':').map(Number);
  
  let curMin = hIni * 60 + mIni;
  const endMin = hFim * 60 + mFim;

  while (curMin <= endMin) {
    const hh = String(Math.floor(curMin / 60)).padStart(2, '0');
    const mm = String(curMin % 60).padStart(2, '0');
    slots.push(`${hh}:${mm}`);
    curMin += intervaloMin;
  }
  return slots;
}

// 1. Obter configuração semanal da clínica (Dono/Gestor e Central)
app.get('/api/agenda/config', authMiddleware, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM agenda_disponibilidade_config ORDER BY dia_semana ASC');
    return res.json(result.rows);
  } catch (err) {
    return res.status(500).json({ error: 'Erro ao carregar grade de horários' });
  }
});

// 2. Atualizar configuração semanal de horários da clínica
app.put('/api/agenda/config', authMiddleware, async (req, res) => {
  try {
    if (!['admin', 'supervisor'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Apenas administradores podem alterar a grade de horários.' });
    }
    const { dias } = req.body;
    if (!Array.isArray(dias)) {
      return res.status(400).json({ error: 'Lista de dias inválida.' });
    }

    for (const d of dias) {
      await pool.query(
        `UPDATE agenda_disponibilidade_config 
         SET ativo = $1, 
             atende_manha = $2,
             hora_inicio_manha = $3, 
             hora_fim_manha = $4, 
             atende_tarde = $5,
             hora_inicio_tarde = $6, 
             hora_fim_tarde = $7, 
             capacidade_por_bloco = $8, 
             updated_at = CURRENT_TIMESTAMP
         WHERE dia_semana = $9`,
        [
          d.ativo,
          d.atende_manha !== false,
          d.hora_inicio_manha || null,
          d.hora_fim_manha || null,
          d.atende_tarde === true,
          d.hora_inicio_tarde || null,
          d.hora_fim_tarde || null,
          parseInt(d.capacidade_por_bloco, 10) || 3,
          d.dia_semana
        ]
      );
    }

    return res.json({ message: 'Grade de horários atualizada com sucesso!' });
  } catch (err) {
    console.error('[Update Agenda Config Error]:', err);
    return res.status(500).json({ error: 'Erro ao salvar grade de horários' });
  }
});

// 3. Bloqueios de Calendário (Feriados / Dias sem atendimento)
app.get('/api/agenda/bloqueios', authMiddleware, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM agenda_bloqueios ORDER BY data_bloqueio ASC');
    return res.json(result.rows);
  } catch (err) {
    return res.status(500).json({ error: 'Erro ao listar bloqueios' });
  }
});

app.post('/api/agenda/bloqueios', authMiddleware, async (req, res) => {
  try {
    const { data_bloqueio, motivo } = req.body;
    if (!data_bloqueio || !motivo) {
      return res.status(400).json({ error: 'Data e motivo do bloqueio são obrigatórios.' });
    }
    const result = await pool.query(
      `INSERT INTO agenda_bloqueios (data_bloqueio, motivo, criado_por_id) VALUES ($1, $2, $3) RETURNING *`,
      [data_bloqueio, motivo.trim(), req.user.id]
    );
    return res.status(201).json(result.rows[0]);
  } catch (err) {
    return res.status(500).json({ error: 'Erro ao criar bloqueio de agenda' });
  }
});

app.delete('/api/agenda/bloqueios/:id', authMiddleware, async (req, res) => {
  try {
    await pool.query('DELETE FROM agenda_bloqueios WHERE id = $1', [req.params.id]);
    return res.json({ message: 'Bloqueio removido com sucesso' });
  } catch (err) {
    return res.status(500).json({ error: 'Erro ao excluir bloqueio' });
  }
});

// 4. Consulta de Slots Disponíveis para o Portal do Cliente RH
app.get('/api/portal/agenda/slots', async (req, res) => {
  // Aceita token de cliente ou operador
  let empresaId = null;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const decoded = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
      empresaId = decoded.empresa_id || null;
    } catch (_) {}
  }

  const { data } = req.query;
  if (!data || !/^\d{4}-\d{2}-\d{2}$/.test(data)) {
    return res.status(400).json({ error: 'Data no formato AAAA-MM-DD é obrigatória.' });
  }

  try {
    const [ano, mes, dia] = data.split('-').map(Number);
    const dt = new Date(ano, mes - 1, dia, 12, 0, 0); // Meio-dia para evitar fuso
    const diaSemana = dt.getDay(); // 0=Domingo, 1=Segunda, etc.

    // 1. Verifica se a data é anterior ao dia atual
    const hojeStr = new Date().toISOString().split('T')[0];
    if (data < hojeStr) {
      return res.json({
        disponivel: false,
        motivo_bloqueio: 'Não é possível agendar em datas passadas.',
        slots: []
      });
    }

    // 2. Verifica se a data está bloqueada
    const bloqRes = await pool.query('SELECT motivo FROM agenda_bloqueios WHERE data_bloqueio = $1', [data]);
    if (bloqRes.rows.length > 0) {
      return res.json({
        disponivel: false,
        motivo_bloqueio: `Clínica fechada nesta data: ${bloqRes.rows[0].motivo}`,
        slots: []
      });
    }

    // 3. Consulta a grade do dia da semana
    const cfgRes = await pool.query('SELECT * FROM agenda_disponibilidade_config WHERE dia_semana = $1', [diaSemana]);
    if (cfgRes.rows.length === 0 || !cfgRes.rows[0].ativo) {
      return res.json({
        disponivel: false,
        motivo_bloqueio: 'A clínica não realiza atendimentos neste dia da semana.',
        slots: []
      });
    }

    const cfg = cfgRes.rows[0];
    const capPorBloco = cfg.capacidade_por_bloco || 3;
    const intervalo = cfg.intervalo_minutos || 30;

    // Gera lista bruta de horários respeitando os turnos ativos (Normalmente apenas manhã)
    const rawManha = (cfg.atende_manha !== false) ? gerarSlotsHorarios(cfg.hora_inicio_manha, cfg.hora_fim_manha, intervalo) : [];
    const rawTarde = (cfg.atende_tarde === true) ? gerarSlotsHorarios(cfg.hora_inicio_tarde, cfg.hora_fim_tarde, intervalo) : [];

    // Consulta agendamentos já confirmados nesta data
    const ocupRes = await pool.query(
      `SELECT to_char(hora_agendamento, 'HH24:MI') as hora, COUNT(*) as total
       FROM agendamentos_aso 
       WHERE data_agendamento = $1 AND status != 'cancelado'
       GROUP BY hora_agendamento`,
      [data]
    );
    const mapaOcupacao = {};
    ocupRes.rows.forEach(r => { mapaOcupacao[r.hora] = parseInt(r.total, 10); });

    const processarSlot = (hora, turno) => {
      const ocupados = mapaOcupacao[hora] || 0;
      const vagasRestantes = Math.max(0, capPorBloco - ocupados);
      return {
        hora,
        turno,
        capacidade: capPorBloco,
        ocupados,
        vagas_restantes: vagasRestantes,
        disponivel: vagasRestantes > 0
      };
    };

    const slots = [
      ...rawManha.map(h => processarSlot(h, 'manha')),
      ...rawTarde.map(h => processarSlot(h, 'tarde'))
    ];

    return res.json({
      disponivel: true,
      data,
      dia_semana: diaSemana,
      dia_nome: cfg.dia_nome,
      capacidade_por_bloco: capPorBloco,
      total_slots: slots.length,
      slots_disponiveis: slots.filter(s => s.disponivel).length,
      slots
    });
  } catch (err) {
    console.error('[Slots Error]:', err);
    return res.status(500).json({ error: 'Erro ao calcular horários disponíveis' });
  }
});

// 5. SOLICITAÇÃO REAL DE AGENDAMENTO DE ASO PELO RH (PIPELINE DE 3 DESTINOS)
app.post('/api/portal/solicitar-exame', clienteAuthMiddleware, async (req, res) => {
  const empresaId = req.cliente.empresa_id;
  const { 
    colaborador_id, 
    tipo_exame, 
    data_agendamento, 
    hora_agendamento, 
    turno, 
    observacoes,
    local_atendimento,
    requer_jejum,
    requer_repouso_acustico
  } = req.body;

  if (!tipo_exame) {
    return res.status(400).json({ error: 'Tipo de exame é obrigatório.' });
  }
  if (!data_agendamento || !hora_agendamento) {
    return res.status(400).json({ error: 'Data e horário do agendamento são obrigatórios.' });
  }

  try {
    // 1. Dados do Colaborador
    let colabNome = 'Novo Colaborador';
    let colabCpf = '';
    let colabCargo = 'Geral';
    let colabTel = '';
    if (colaborador_id) {
      const colabRes = await pool.query(
        'SELECT nome, cpf, cargo, telefone FROM colaboradores WHERE id = $1 AND empresa_id = $2',
        [colaborador_id, empresaId]
      );
      if (colabRes.rows.length > 0) {
        colabNome = colabRes.rows[0].nome;
        colabCpf = colabRes.rows[0].cpf || '';
        colabCargo = colabRes.rows[0].cargo || 'Geral';
        colabTel = colabRes.rows[0].telefone || '';
      }
    }

    // 2. Dados da Empresa
    const empRes = await pool.query('SELECT razao_social, nome_fantasia, telefone_whatsapp FROM empresas_clientes WHERE id = $1', [empresaId]);
    const empNome = empRes.rows[0]?.nome_fantasia || empRes.rows[0]?.razao_social || 'Cliente';
    const empWhatsapp = empRes.rows[0]?.telefone_whatsapp || '';

    // 3. Validação de Vagas no Bloco
    const [ano, mes, dia] = data_agendamento.split('-').map(Number);
    const dt = new Date(ano, mes - 1, dia, 12, 0, 0);
    const cfgRes = await pool.query('SELECT capacidade_por_bloco FROM agenda_disponibilidade_config WHERE dia_semana = $1', [dt.getDay()]);
    const capPorBloco = cfgRes.rows[0]?.capacidade_por_bloco || 3;

    const countRes = await pool.query(
      `SELECT COUNT(*) as total FROM agendamentos_aso 
       WHERE data_agendamento = $1 AND hora_agendamento = $2 AND status != 'cancelado'`,
      [data_agendamento, hora_agendamento]
    );
    if (parseInt(countRes.rows[0].total, 10) >= capPorBloco) {
      return res.status(409).json({ error: 'Este horário acabou de ser preenchido por outro cliente. Por favor, escolha outro bloco de horário.' });
    }

    // 4. Gera Número da Guia de Encaminhamento
    const cleanDate = data_agendamento.replace(/[^0-9]/g, '');
    const randSuffix = Math.floor(1000 + Math.random() * 9000);
    const guiaNumero = `VTC-${cleanDate}-${randSuffix}`;

    const localFinal = local_atendimento || 'Clínica VitaCare (Sede Central)';

    // DESTINO 1: Tabela de Agendamentos Clínicos ASO
    const agendamentoRes = await pool.query(
      `INSERT INTO agendamentos_aso (
        empresa_id, colaborador_id, colaborador_nome, colaborador_cpf, colaborador_cargo,
        tipo_exame, data_agendamento, hora_agendamento, turno, status,
        local_atendimento, requer_jejum, requer_repouso_acustico, observacoes,
        solicitante_nome, solicitante_email, guia_numero
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'agendado', $10, $11, $12, $13, $14, $15, $16)
      RETURNING *`,
      [
        empresaId,
        colaborador_id || null,
        colabNome,
        colabCpf,
        colabCargo,
        tipo_exame,
        data_agendamento,
        hora_agendamento,
        turno || 'manha',
        localFinal,
        !!requer_jejum,
        !!requer_repouso_acustico,
        observacoes || null,
        req.cliente.nome || 'Gestor RH',
        req.cliente.email || null,
        guiaNumero
      ]
    );
    const agendamento = agendamentoRes.rows[0];

    // DESTINO 2: Fila do Kanban (Setor Agendamento / Triagem)
    const tituloKanban = `[ASO ${tipo_exame.toUpperCase()}] ${colabNome} • ${data_agendamento} às ${hora_agendamento} (${empNome})`;
    const descricaoKanban = [
      `📅 Agendamento de Exame Clínico Ocupacional`,
      `• Colaborador: ${colabNome} (CPF: ${colabCpf || 'Não informado'})`,
      `• Cargo: ${colabCargo}`,
      `• Empresa: ${empNome}`,
      `• Data/Hora: ${data_agendamento} às ${hora_agendamento} (${localFinal})`,
      `• Guia de Encaminhamento: ${guiaNumero}`,
      requer_jejum ? '⚠️ Exige Jejum de 8h para exames laboratoriais' : '',
      requer_repouso_acustico ? '⚠️ Exige Repouso Acústico de 14h para Audiometria' : '',
      observacoes ? `• Observações do RH: ${observacoes}` : ''
    ].filter(Boolean).join('\n');

    const kanbanRes = await pool.query(
      `INSERT INTO demandas_kanban (
        titulo, descricao, empresa_id, setor, prioridade, status_coluna, tipo_demanda, prazo_limite
      )
      VALUES ($1, $2, $3, 'agendamento', 'alta', 'triagem', 'agendamento_aso', $4)
      RETURNING id`,
      [tituloKanban, descricaoKanban, empresaId, data_agendamento]
    );
    const demandaId = kanbanRes.rows[0]?.id;

    if (demandaId) {
      await pool.query('UPDATE agendamentos_aso SET demanda_id = $1 WHERE id = $2', [demandaId, agendamento.id]);
    }

    // DESTINO 3: Calendário Unificado da Plataforma (eventos_calendario)
    try {
      await pool.query(
        `INSERT INTO eventos_calendario (
          empresa_id, titulo, observacoes, data_evento, hora_evento, tipo, status
        )
        VALUES ($1, $2, $3, $4, $5, 'exame_aso', 'previsto')`,
        [
          empresaId,
          `Exame ASO ${tipo_exame} — ${colabNome}`,
          `Guia ${guiaNumero} • ${localFinal}`,
          data_agendamento,
          hora_agendamento
        ]
      );
    } catch (eCal) {
      console.warn('[Calendario Event Insert Warning]:', eCal.message);
    }

    return res.status(201).json({
      success: true,
      message: 'Agendamento de ASO confirmado com sucesso!',
      agendamento,
      guia_numero: guiaNumero
    });
  } catch (err) {
    console.error('[Solicitar Exame Error]:', err);
    return res.status(500).json({ error: 'Erro ao registrar agendamento de exame: ' + err.message });
  }
});

// 6. Visão da Recepção da Clínica (Central / Gestão)
app.get('/api/agenda/recepcao', authMiddleware, async (req, res) => {
  const { data } = req.query;
  const targetDate = data || new Date().toISOString().split('T')[0];

  try {
    const result = await pool.query(
      `SELECT a.*, 
              e.razao_social as empresa_nome, e.cnpj as empresa_cnpj, e.telefone_whatsapp as empresa_whatsapp,
              c.cpf as colab_cpf_cadastrado, c.setor as colab_setor
       FROM agendamentos_aso a
       JOIN empresas_clientes e ON a.empresa_id = e.id
       LEFT JOIN colaboradores c ON a.colaborador_id = c.id
       WHERE a.data_agendamento = $1
       ORDER BY a.hora_agendamento ASC, a.created_at ASC`,
      [targetDate]
    );
    return res.json({
      data: targetDate,
      total: result.rows.length,
      agendamentos: result.rows
    });
  } catch (err) {
    console.error('[Recepção Error]:', err);
    return res.status(500).json({ error: 'Erro ao carregar fila da recepção' });
  }
});

// 7. Atualizar Status do Atendimento na Recepção (Confirmado / Compareceu / Ausente / Concluído)
app.patch('/api/agenda/agendamentos/:id/status', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;
  const validStatus = ['agendado', 'confirmado', 'compareceu', 'em_atendimento', 'concluido', 'ausente', 'cancelado'];

  if (!validStatus.includes(status)) {
    return res.status(400).json({ error: `Status inválido. Use: ${validStatus.join(', ')}` });
  }

  try {
    const result = await pool.query(
      `UPDATE agendamentos_aso 
       SET status = $1, updated_at = CURRENT_TIMESTAMP 
       WHERE id = $2 
       RETURNING *`,
      [status, id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Agendamento não encontrado' });
    }

    const agendamento = result.rows[0];
    // Se compareceu, confirmou ou concluiu, atualiza a coluna do Kanban correspondente se existir
    if (agendamento.demanda_id) {
      let novaColuna = null;
      if (status === 'confirmado') novaColuna = 'em_agendamento';
      if (status === 'compareceu' || status === 'em_atendimento') novaColuna = 'aguardando_exame';
      if (status === 'concluido') novaColuna = 'concluido';
      if (novaColuna) {
        await pool.query('UPDATE demandas_kanban SET status_coluna = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [novaColuna, agendamento.demanda_id]);
      }
    }

    return res.json({ success: true, agendamento });
  } catch (err) {
    return res.status(500).json({ error: 'Erro ao atualizar status do agendamento' });
  }
});

// 8. Listar Todos os Requerimentos de Agendamento (Fila da Equipe de Agendamento)
app.get('/api/agenda/requerimentos', authMiddleware, async (req, res) => {
  const { status, limit } = req.query;

  try {
    let query = `
      SELECT a.*, 
             e.razao_social as empresa_nome, e.nome_fantasia as empresa_fantasia, e.cnpj as empresa_cnpj, e.telefone_whatsapp as empresa_whatsapp,
             c.cpf as colab_cpf_cadastrado, c.setor as colab_setor,
             d.titulo as demanda_titulo, d.status_coluna as demanda_status
      FROM agendamentos_aso a
      JOIN empresas_clientes e ON a.empresa_id = e.id
      LEFT JOIN colaboradores c ON a.colaborador_id = c.id
      LEFT JOIN demandas_kanban d ON a.demanda_id = d.id
      WHERE 1=1
    `;
    const params = [];
    if (status && status !== 'todos') {
      params.push(status);
      query += ` AND a.status = $${params.length}`;
    }
    query += ` ORDER BY a.created_at DESC, a.data_agendamento ASC LIMIT ${parseInt(limit, 10) || 100}`;

    const result = await pool.query(query, params);
    return res.json({
      total: result.rows.length,
      requerimentos: result.rows
    });
  } catch (err) {
    console.error('[Requerimentos Error]:', err);
    return res.status(500).json({ error: 'Erro ao carregar requerimentos de agendamento' });
  }
});

// 9. Dados Completos da Guia de Encaminhamento ASO (Impressão e Emissão)
app.get('/api/agenda/agendamentos/:id/guia', authMiddleware, async (req, res) => {
  const { id } = req.params;
  try {
    const result = await pool.query(
      `SELECT a.*, 
              e.razao_social as empresa_nome, e.nome_fantasia as empresa_fantasia, e.cnpj as empresa_cnpj, e.telefone_whatsapp as empresa_whatsapp,
              c.cpf as colab_cpf_cadastrado, c.setor as colab_setor, c.data_nascimento as colab_nascimento
       FROM agendamentos_aso a
       JOIN empresas_clientes e ON a.empresa_id = e.id
       LEFT JOIN colaboradores c ON a.colaborador_id = c.id
       WHERE a.id = $1`,
      [id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Guia de agendamento não encontrada' });
    }
    return res.json(result.rows[0]);
  } catch (err) {
    console.error('[Guia Error]:', err);
    return res.status(500).json({ error: 'Erro ao carregar guia de agendamento' });
  }
});

// --- ADMINISTRAÇÃO: GERAR ACESSO AO PORTAL RH ---
app.post('/api/clientes/:id/gerar-acesso-rh', authMiddleware, async (req, res) => {
  const { id } = req.params;
  const { nome, email, senha, cargo_rh, telefone_whatsapp } = req.body;

  if (!email || !senha) {
    return res.status(400).json({ error: 'E-mail e senha são obrigatórios' });
  }

  try {
    const empCheck = await pool.query('SELECT id, razao_social, telefone_whatsapp FROM empresas_clientes WHERE id = $1', [id]);
    if (empCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Empresa não encontrada' });
    }

    const salt = await bcrypt.genSalt(10);
    const senhaHash = await bcrypt.hash(senha.trim(), salt);

    // Se a empresa não tiver WhatsApp registrado, aproveita o do RH
    if (telefone_whatsapp && !empCheck.rows[0].telefone_whatsapp) {
      await pool.query('UPDATE empresas_clientes SET telefone_whatsapp = $1 WHERE id = $2', [telefone_whatsapp.trim(), id]);
    }

    const userCheck = await pool.query('SELECT id FROM usuarios_empresas WHERE LOWER(email) = LOWER($1)', [email.trim()]);
    let usuarioFinal;

    if (userCheck.rows.length > 0) {
      // Atualiza usuário existente
      const upd = await pool.query(
        `UPDATE usuarios_empresas 
         SET nome = $1, senha_hash = $2, cargo_rh = $3, telefone_whatsapp = $4, ativo = TRUE, empresa_id = $5
         WHERE id = $6 RETURNING id, nome, email, cargo_rh, telefone_whatsapp`,
        [nome ? nome.trim() : 'Gestor RH', senhaHash, cargo_rh || 'RH', telefone_whatsapp || null, id, userCheck.rows[0].id]
      );
      usuarioFinal = upd.rows[0];
    } else {
      // Cria novo usuário
      const ins = await pool.query(
        `INSERT INTO usuarios_empresas (empresa_id, nome, email, senha_hash, cargo_rh, telefone_whatsapp, ativo)
         VALUES ($1, $2, $3, $4, $5, $6, TRUE)
         RETURNING id, nome, email, cargo_rh, telefone_whatsapp`,
        [id, nome ? nome.trim() : 'Gestor RH', email.trim(), senhaHash, cargo_rh || 'RH', telefone_whatsapp || null]
      );
      usuarioFinal = ins.rows[0];
    }

    return res.json({
      message: 'Acesso ao Portal do Cliente configurado com sucesso!',
      usuario: usuarioFinal,
      portal_url: 'https://shinkosos.com.br/vitacare/portal'
    });
  } catch (err) {
    console.error('[Gerar Acesso RH Error]:', err);
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/clientes/:id/usuarios-rh', authMiddleware, async (req, res) => {
  const { id } = req.params;
  try {
    const result = await pool.query(
      `SELECT id, nome, email, cargo_rh, telefone_whatsapp, ativo, ultimo_login_at, created_at
       FROM usuarios_empresas
       WHERE empresa_id = $1
       ORDER BY created_at DESC`,
      [id]
    );
    return res.json(result.rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// --- MOTOR DE ALERTAS WHATSAPP: VARREDURA INTELIGENTE & CRON ---
async function executarVarreduraAlertasWhatsApp({ enviarMensagens = false } = {}) {
  const relatorio = {
    data_execucao: new Date().toISOString(),
    empresas_analisadas: 0,
    alertas_laudos_gerados: 0,
    alertas_periodicos_gerados: 0,
    mensagens_disparadas: 0,
    detalhes: []
  };

  try {
    // 1. Busca todas as empresas ativas com telefone ou usuário cadastrado
    const empresasRes = await pool.query(`
      SELECT e.id, e.razao_social, e.nome_fantasia, e.cnpj, e.telefone_whatsapp,
             u.telefone_whatsapp as rh_whatsapp, u.nome as rh_nome
      FROM empresas_clientes e
      LEFT JOIN usuarios_empresas u ON u.empresa_id = e.id AND u.ativo = TRUE
      WHERE e.status = 'ativo'
    `);

    relatorio.empresas_analisadas = empresasRes.rows.length;

    for (const emp of empresasRes.rows) {
      const telefoneDestino = emp.rh_whatsapp || emp.telefone_whatsapp;
      if (!telefoneDestino) continue;

      const cleanPhone = telefoneDestino.replace(/[^0-9]/g, '');
      if (cleanPhone.length < 10) continue;

      const chatId = cleanPhone.includes('@') ? cleanPhone : `${cleanPhone.startsWith('55') ? cleanPhone : '55' + cleanPhone}@c.us`;

      // a) Laudos a vencer nos próximos 60 dias ou vencidos
      const laudosVencendo = await pool.query(
        `SELECT id, tipo_documento, numero_laudo, data_vencimento, status_alerta
         FROM vencimentos_documentos
         WHERE empresa_id = $1 
           AND data_vencimento <= CURRENT_DATE + INTERVAL '60 days'`,
        [emp.id]
      );

      // b) Colaboradores com periódico a vencer nos próximos 30 dias
      const periodicosVencendo = await pool.query(
        `SELECT id, nome, cargo, setor, data_proximo_periodico
         FROM colaboradores
         WHERE empresa_id = $1 AND ativo = TRUE 
           AND data_proximo_periodico <= CURRENT_DATE + INTERVAL '30 days'
         ORDER BY data_proximo_periodico ASC`,
        [emp.id]
      );

      // Se houver laudos ou periódicos a vencer, monta mensagem consolidada
      if (laudosVencendo.rows.length > 0 || periodicosVencendo.rows.length > 0) {
        // Verifica se já enviamos alerta para essa empresa nos últimos 7 dias
        const logCheck = await pool.query(
          `SELECT id FROM alertas_whatsapp_log 
           WHERE empresa_id = $1 AND created_at >= CURRENT_DATE - INTERVAL '7 days'
           LIMIT 1`,
          [emp.id]
        );

        if (logCheck.rows.length > 0) {
          continue; // Já notificado recentemente nesta semana
        }

        let texto = `*VitaCare SST — Acompanhamento de Prazos & Validades* 🩺\n`;
        texto += `Olá, ${emp.rh_nome || 'Gestor RH'} da *${emp.nome_fantasia || emp.razao_social}*!\n\n`;

        if (laudosVencendo.rows.length > 0) {
          relatorio.alertas_laudos_gerados += laudosVencendo.rows.length;
          texto += `📄 *Documentos & Laudos Técnicos a Vencer / Vencidos:*\n`;
          laudosVencendo.rows.forEach(l => {
            const dt = new Date(l.data_vencimento).toLocaleDateString('pt-BR');
            texto += `• *${l.tipo_documento}*: Vencimento em ${dt} (${l.status_alerta.toUpperCase()})\n`;
          });
          texto += `\n`;
        }

        if (periodicosVencendo.rows.length > 0) {
          relatorio.alertas_periodicos_gerados += periodicosVencendo.rows.length;
          texto += `👥 *Exames Periódicos de Colaboradores a Renovar (Próximos 30 dias):*\n`;
          periodicosVencendo.rows.slice(0, 5).forEach(c => {
            const dt = new Date(c.data_proximo_periodico).toLocaleDateString('pt-BR');
            texto += `• *${c.nome}* (${c.cargo || 'Operacional'}): Vence em ${dt}\n`;
          });
          if (periodicosVencendo.rows.length > 5) {
            texto += `_... e mais ${periodicosVencendo.rows.length - 5} colaborador(es)._\n`;
          }
          texto += `\n`;
        }

        texto += `Acesse seu Portal do Cliente para consultar os laudos ou solicitar o agendamento em 1 clique:\n`;
        texto += `🔗 https://shinkosos.com.br/vitacare/portal`;

        let msgId = null;
        if (enviarMensagens) {
          try {
            const resp = await fetch(`${WAHA_URL}/api/sendText`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-Api-Key': WAHA_API_KEY },
              body: JSON.stringify({
                session: 'sessao_agendamento',
                chatId: chatId,
                text: texto
              })
            });
            const dataWaha = await resp.json();
            msgId = dataWaha?.id || 'waha_sent';
            relatorio.mensagens_disparadas++;
          } catch (sendErr) {
            console.warn(`[WAHA Alerta Error]: ${emp.razao_social}:`, sendErr.message);
          }
        }

        // Registra log
        await pool.query(
          `INSERT INTO alertas_whatsapp_log 
           (empresa_id, tipo_alerta, numero_destino, mensagem_enviada, status_envio, waha_message_id)
           VALUES ($1, 'consolidado_semanal', $2, $3, $4, $5)`,
          [emp.id, cleanPhone, texto, enviarMensagens ? 'enviado' : 'simulado', msgId]
        );

        relatorio.detalhes.push({
          empresa: emp.razao_social,
          telefone: cleanPhone,
          laudos: laudosVencendo.rows.length,
          periodicos: periodicosVencendo.rows.length,
          status: enviarMensagens ? 'disparado' : 'simulado_ok'
        });
      }
    }
  } catch (err) {
    console.error('[Varredura Alertas Error]:', err);
    relatorio.erro = err.message;
  }

  return relatorio;
}

// Endpoint para acionar varredura manualmente
app.post('/api/admin/alertas/executar-varredura', authMiddleware, adminMiddleware, async (req, res) => {
  const { enviar_whatsapp } = req.body;
  const relatorio = await executarVarreduraAlertasWhatsApp({ enviarMensagens: !!enviar_whatsapp });
  return res.json(relatorio);
});

// Histórico de Alertas
app.get('/api/admin/alertas/historico', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT a.*, e.razao_social as empresa_nome, e.cnpj as empresa_cnpj
       FROM alertas_whatsapp_log a
       LEFT JOIN empresas_clientes e ON a.empresa_id = e.id
       ORDER BY a.created_at DESC
       LIMIT 50`
    );
    return res.json(result.rows);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Scheduler Nativo sem dependência extra (roda a cada 30min e executa às 08:00 BRT = 11:00 UTC)
let ultimoDiaExecutado = '';
setInterval(async () => {
  const agora = new Date();
  const diaAtual = agora.toISOString().split('T')[0];
  const horaUTC = agora.getUTCHours(); // 11 UTC = 08:00 Horário de Brasília (BRT)

  if (horaUTC === 11 && ultimoDiaExecutado !== diaAtual) {
    ultimoDiaExecutado = diaAtual;
    console.log(`[Cron Alertas WhatsApp]: Iniciando varredura diária das 08:00 BRT (${diaAtual})...`);
    // Se AUTO_RESPOSTA_ATIVA for true ou configurado, dispara real; senão simula/registra
    const resCron = await executarVarreduraAlertasWhatsApp({ enviarMensagens: AUTO_RESPOSTA_ATIVA });
    console.log(`[Cron Alertas WhatsApp]: Concluído. Empresas alertadas: ${resCron.detalhes?.length || 0}`);
  }
}, 30 * 60 * 1000); // Checa a cada 30 min


// ==============================================================================
// [VTC-SAV-01] MÓDULO DE INSPEÇÃO EM CAMPO & CHECKLIST SST (PGR/LTCAT + AEP)
// ==============================================================================
function calcularMetricasInspecao(payload = {}) {
  const L = (payload && payload.L) || {};
  const ctl = Array.isArray(L.ctl) ? L.ctl : [];
  const qui = Array.isArray(L.qui) ? L.qui : [];
  const rsc = Array.isArray(L.rsc) ? L.rsc : [];
  const aep = Array.isArray(L.aep) ? L.aep : [];
  const pendenciasCtl = ctl.filter(c => c && c.pend === 'RE solicita à empresa').length;
  const pendenciasQui = qui.filter(q => q && q.fds === 'Não, RE solicita').length;
  return {
    total_pendencias: pendenciasCtl + pendenciasQui,
    total_riscos: rsc.length,
    total_postos_aep: aep.length
  };
}

// Página dedicada de inspeção em campo (interna via JWT ou externa via token temporário)
app.get(['/inspecao', '/vitacare/inspecao', '/inspecao/:token', '/vitacare/inspecao/:token'], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'inspecao.html'));
});

// Listar todas as inspeções (interno autenticado)
app.get('/api/inspecoes', authMiddleware, async (req, res) => {
  try {
    const { empresa_id, status, q } = req.query;
    const conds = [];
    const params = [];
    if (empresa_id) {
      params.push(empresa_id);
      conds.push(`i.empresa_id = $${params.length}`);
    }
    if (status && status !== 'todos') {
      params.push(status);
      conds.push(`i.status = $${params.length}`);
    }
    if (q && q.trim()) {
      params.push(`%${q.trim()}%`);
      conds.push(`(i.empresa_nome ILIKE $${params.length} OR COALESCE(i.cnpj,'') ILIKE $${params.length} OR COALESCE(i.responsavel_inspecao,'') ILIKE $${params.length})`);
    }
    const whereSql = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const { rows } = await pool.query(`
      SELECT i.id, i.empresa_id, i.empresa_nome, i.cnpj, i.unidade_endereco,
             i.data_visita, i.responsavel_inspecao, i.acompanhante_empresa,
             i.status, i.modo_relatorio, i.total_pendencias, i.total_riscos,
             i.total_postos_aep, i.kanban_demanda_id, i.criado_por_nome,
             i.acesso_token, i.acesso_expira_em, i.acesso_perito_nome,
             i.created_at, i.updated_at,
             COALESCE(jsonb_array_length(i.payload->'L'->'ghe'), 0) AS total_ghes
      FROM inspecoes_campo i
      ${whereSql}
      ORDER BY i.updated_at DESC
      LIMIT 200
    `, params);
    res.json({ inspecoes: rows });
  } catch (err) {
    console.error('[VTC-SAV-01] Erro ao listar inspeções:', err.message);
    res.status(500).json({ error: 'Erro ao listar inspeções de campo' });
  }
});

// Obter inspeção completa por ID (interno autenticado)
app.get('/api/inspecoes/:id', authMiddleware, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM inspecoes_campo WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Inspeção não encontrada' });
    res.json({ inspecao: rows[0] });
  } catch (err) {
    console.error('[VTC-SAV-01] Erro ao buscar inspeção:', err.message);
    res.status(500).json({ error: 'Erro ao carregar inspeção' });
  }
});

// Criar nova inspeção vinculada ou avulsa (interno autenticado)
app.post('/api/inspecoes', authMiddleware, async (req, res) => {
  try {
    let {
      empresa_id, empresa_nome, cnpj, unidade_endereco,
      data_visita, responsavel_inspecao, acompanhante_empresa,
      modo_relatorio, payload
    } = req.body || {};

    if (empresa_id) {
      const empRes = await pool.query(
        'SELECT id, razao_social, nome_fantasia, cnpj, responsavel_rh FROM empresas_clientes WHERE id = $1',
        [empresa_id]
      );
      if (empRes.rows.length) {
        const emp = empRes.rows[0];
        if (!empresa_nome) empresa_nome = emp.nome_fantasia || emp.razao_social;
        if (!cnpj) cnpj = emp.cnpj;
        if (!acompanhante_empresa && emp.responsavel_rh) acompanhante_empresa = emp.responsavel_rh;
      }
    }

    empresa_nome = (empresa_nome || '').trim() || 'Nova Inspeção em Campo';
    const hoje = new Date().toISOString().slice(0, 10);
    data_visita = data_visita || hoje;
    responsavel_inspecao = responsavel_inspecao || req.user.nome || '';

    const initialPayload = (payload && typeof payload === 'object' && Object.keys(payload).length)
      ? payload
      : {
          meta: {
            empresa: empresa_nome,
            cnpj: cnpj || '',
            unid: unidade_endereco || '',
            data: data_visita,
            resp: responsavel_inspecao,
            acomp: acompanhante_empresa || '',
            obs: ''
          },
          L: { ghe: [], rsc: [], qui: [], maq: [], ctl: [], aep: [] },
          fx: {}
        };

    const m = calcularMetricasInspecao(initialPayload);
    const { rows } = await pool.query(`
      INSERT INTO inspecoes_campo (
        empresa_id, empresa_nome, cnpj, unidade_endereco, data_visita,
        responsavel_inspecao, acompanhante_empresa, status, modo_relatorio,
        payload, total_pendencias, total_riscos, total_postos_aep,
        criado_por_id, criado_por_nome
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,'em_andamento',$8,$9,$10,$11,$12,$13,$14)
      RETURNING *
    `, [
      empresa_id || null,
      empresa_nome,
      cnpj || null,
      unidade_endereco || null,
      data_visita,
      responsavel_inspecao,
      acompanhante_empresa || null,
      modo_relatorio || 'all',
      JSON.stringify(initialPayload),
      m.total_pendencias,
      m.total_riscos,
      m.total_postos_aep,
      req.user.id || null,
      req.user.nome || req.user.email || 'Operador'
    ]);

    res.status(201).json({ inspecao: rows[0] });
  } catch (err) {
    console.error('[VTC-SAV-01] Erro ao criar inspeção:', err.message);
    res.status(500).json({ error: 'Erro ao criar inspeção de campo' });
  }
});

// Atualizar inspeção (interno autenticado)
app.put('/api/inspecoes/:id', authMiddleware, async (req, res) => {
  try {
    const { payload, status, modo_relatorio, empresa_id } = req.body || {};
    const curRes = await pool.query('SELECT * FROM inspecoes_campo WHERE id = $1', [req.params.id]);
    if (!curRes.rows.length) return res.status(404).json({ error: 'Inspeção não encontrada' });
    const cur = curRes.rows[0];

    const nextPayload = (payload && typeof payload === 'object') ? payload : cur.payload;
    const meta = (nextPayload && nextPayload.meta) || {};
    const m = calcularMetricasInspecao(nextPayload);

    const { rows } = await pool.query(`
      UPDATE inspecoes_campo SET
        empresa_id = COALESCE($1, empresa_id),
        empresa_nome = COALESCE(NULLIF($2, ''), empresa_nome),
        cnpj = COALESCE($3, cnpj),
        unidade_endereco = COALESCE($4, unidade_endereco),
        data_visita = COALESCE(NULLIF($5, '')::date, data_visita),
        responsavel_inspecao = COALESCE($6, responsavel_inspecao),
        acompanhante_empresa = COALESCE($7, acompanhante_empresa),
        status = COALESCE($8, status),
        modo_relatorio = COALESCE($9, modo_relatorio),
        payload = $10,
        total_pendencias = $11,
        total_riscos = $12,
        total_postos_aep = $13,
        updated_at = NOW()
      WHERE id = $14
      RETURNING *
    `, [
      empresa_id !== undefined ? (empresa_id || null) : null,
      meta.empresa || cur.empresa_nome,
      meta.cnpj !== undefined ? meta.cnpj : cur.cnpj,
      meta.unid !== undefined ? meta.unid : cur.unidade_endereco,
      meta.data || null,
      meta.resp !== undefined ? meta.resp : cur.responsavel_inspecao,
      meta.acomp !== undefined ? meta.acomp : cur.acompanhante_empresa,
      status || cur.status,
      modo_relatorio || cur.modo_relatorio,
      JSON.stringify(nextPayload),
      m.total_pendencias,
      m.total_riscos,
      m.total_postos_aep,
      req.params.id
    ]);

    res.json({ inspecao: rows[0] });
  } catch (err) {
    console.error('[VTC-SAV-01] Erro ao atualizar inspeção:', err.message);
    res.status(500).json({ error: 'Erro ao salvar inspeção de campo' });
  }
});

// Excluir inspeção (interno autenticado)
app.delete('/api/inspecoes/:id', authMiddleware, async (req, res) => {
  try {
    const r = await pool.query('DELETE FROM inspecoes_campo WHERE id = $1 RETURNING id', [req.params.id]);
    if (!r.rows.length) return res.status(404).json({ error: 'Inspeção não encontrada' });
    res.json({ ok: true, id: req.params.id });
  } catch (err) {
    console.error('[VTC-SAV-01] Erro ao excluir inspeção:', err.message);
    res.status(500).json({ error: 'Erro ao excluir inspeção' });
  }
});

// Gerar link temporário para perito/técnico externo (Zero acesso ao resto do sistema)
app.post('/api/inspecoes/:id/gerar-link-perito', authMiddleware, async (req, res) => {
  try {
    const validadeHoras = Math.min(Math.max(parseInt(req.body?.validade_horas || 72, 10) || 72, 1), 720);
    const peritoNome = (req.body?.perito_nome || '').trim() || null;
    const token = crypto.randomBytes(24).toString('hex');

    const { rows } = await pool.query(`
      UPDATE inspecoes_campo
      SET acesso_token = $1,
          acesso_expira_em = NOW() + ($2 || ' hours')::interval,
          acesso_perito_nome = COALESCE($3, acesso_perito_nome),
          updated_at = NOW()
      WHERE id = $4
      RETURNING id, empresa_nome, acesso_token, acesso_expira_em, acesso_perito_nome
    `, [token, String(validadeHoras), peritoNome, req.params.id]);

    if (!rows.length) return res.status(404).json({ error: 'Inspeção não encontrada' });
    res.json({
      token: rows[0].acesso_token,
      expira_em: rows[0].acesso_expira_em,
      perito_nome: rows[0].acesso_perito_nome,
      url: `https://shinkosos.com.br/vitacare/inspecao/${rows[0].acesso_token}`
    });
  } catch (err) {
    console.error('[VTC-SAV-01] Erro ao gerar link de perito:', err.message);
    res.status(500).json({ error: 'Erro ao gerar link temporário' });
  }
});

// Revogar link temporário de perito
app.post('/api/inspecoes/:id/revogar-link-perito', authMiddleware, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      UPDATE inspecoes_campo
      SET acesso_token = NULL, acesso_expira_em = NULL, updated_at = NOW()
      WHERE id = $1
      RETURNING id
    `, [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Inspeção não encontrada' });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao revogar link' });
  }
});

// Enviar pendências "RE solicita" direto para o Kanban Técnico
app.post('/api/inspecoes/:id/enviar-kanban', authMiddleware, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM inspecoes_campo WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Inspeção não encontrada' });
    const insp = rows[0];
    if (insp.kanban_demanda_id) {
      return res.json({ already_linked: true, kanban_demanda_id: insp.kanban_demanda_id });
    }

    const L = (insp.payload && insp.payload.L) || {};
    const pendCtl = (L.ctl || []).filter(c => c && c.pend === 'RE solicita à empresa')
      .map(c => `- [Controle/${c.tipo || 'EPI/EPC'}] ${c.funcao || 'Geral'}: ${c.desc || 'Comprovação pendente'}`);
    const pendQui = (L.qui || []).filter(q => q && q.fds === 'Não, RE solicita')
      .map(q => `- [FDS Químico] ${q.nome || 'Produto'} (${q.funcao || 'Geral'}): Solicitar FDS à empresa`);

    const listaPend = [...pendCtl, ...pendQui];
    const descLines = [
      `Vistoria de Campo SST (PGR/LTCAT + AEP) — ${insp.empresa_nome}`,
      `CNPJ: ${insp.cnpj || 'Não informado'} | Data da visita: ${insp.data_visita ? String(insp.data_visita).slice(0,10) : '-'}`,
      `Responsável técnico: ${insp.responsavel_inspecao || '-'}`,
      `Resumo: ${(L.ghe || []).length} GHEs | ${insp.total_riscos} riscos | ${insp.total_postos_aep} postos AEP | ${listaPend.length} pendência(s) "RE solicita"`,
      '',
      listaPend.length ? 'Pendências a solicitar à empresa:\n' + listaPend.join('\n') : 'Sem pendências "RE solicita" marcadas — seguir para elaboração técnica PGR/LTCAT/AEP.'
    ].join('\n');

    const titulo = `Vistoria SST: ${insp.empresa_nome}${listaPend.length ? ` (${listaPend.length} pendência${listaPend.length > 1 ? 's' : ''})` : ''}`.slice(0, 250);
    const prioridade = listaPend.length > 0 ? 'alta' : 'media';

    const kRes = await pool.query(`
      INSERT INTO demandas_kanban (
        titulo, descricao, empresa_id, origem, tipo_demanda,
        setor, status, status_coluna, prioridade, responsavel_id, solicitante_nome
      ) VALUES ($1,$2,$3,'inspecao_campo','inspecao_sst','tecnico','triagem','triagem',$4,$5,$6)
      RETURNING id
    `, [titulo, descLines, insp.empresa_id || null, prioridade, req.user.id || null, insp.responsavel_inspecao || req.user.nome || 'Técnico SST']);

    const demandaId = kRes.rows[0].id;
    await pool.query(
      `UPDATE inspecoes_campo SET kanban_demanda_id = $1, status = 'enviada_kanban', updated_at = NOW() WHERE id = $2`,
      [demandaId, insp.id]
    );

    res.status(201).json({ ok: true, kanban_demanda_id: demandaId });
  } catch (err) {
    console.error('[VTC-SAV-01] Erro ao enviar para Kanban:', err.message);
    res.status(500).json({ error: 'Erro ao criar card no Kanban Técnico' });
  }
});

// Acesso Público Isolado (Fail-Closed) para Perito/Técnico Externo via Token Temporário
app.get('/api/inspecao-publica/:token', async (req, res) => {
  try {
    const token = (req.params.token || '').trim();
    if (!token || token.length < 20) return res.status(403).json({ error: 'Link de acesso inválido.' });
    const { rows } = await pool.query(`
      SELECT id, empresa_nome, cnpj, unidade_endereco, data_visita,
             responsavel_inspecao, acompanhante_empresa, status, modo_relatorio,
             payload, total_pendencias, total_riscos, total_postos_aep,
             acesso_expira_em, acesso_perito_nome, updated_at
      FROM inspecoes_campo
      WHERE acesso_token = $1 AND acesso_expira_em > NOW()
    `, [token]);
    if (!rows.length) return res.status(403).json({ error: 'Este link temporário expirou ou foi revogado pela VitaCare.' });
    res.json({ inspecao: rows[0] });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao validar acesso temporário' });
  }
});

app.put('/api/inspecao-publica/:token', async (req, res) => {
  try {
    const token = (req.params.token || '').trim();
    if (!token || token.length < 20) return res.status(403).json({ error: 'Link de acesso inválido.' });
    const curRes = await pool.query(
      'SELECT * FROM inspecoes_campo WHERE acesso_token = $1 AND acesso_expira_em > NOW()',
      [token]
    );
    if (!curRes.rows.length) return res.status(403).json({ error: 'Este link temporário expirou ou foi revogado.' });
    const cur = curRes.rows[0];
    const { payload, status, modo_relatorio } = req.body || {};
    const nextPayload = (payload && typeof payload === 'object') ? payload : cur.payload;
    const meta = (nextPayload && nextPayload.meta) || {};
    const m = calcularMetricasInspecao(nextPayload);
    const allowedStatus = ['em_andamento', 'concluida'].includes(status) ? status : cur.status;

    const { rows } = await pool.query(`
      UPDATE inspecoes_campo SET
        unidade_endereco = COALESCE($1, unidade_endereco),
        data_visita = COALESCE(NULLIF($2, '')::date, data_visita),
        responsavel_inspecao = COALESCE($3, responsavel_inspecao),
        acompanhante_empresa = COALESCE($4, acompanhante_empresa),
        status = $5,
        modo_relatorio = COALESCE($6, modo_relatorio),
        payload = $7,
        total_pendencias = $8,
        total_riscos = $9,
        total_postos_aep = $10,
        updated_at = NOW()
      WHERE id = $11
      RETURNING id, empresa_nome, status, total_pendencias, total_riscos, total_postos_aep, updated_at
    `, [
      meta.unid !== undefined ? meta.unid : cur.unidade_endereco,
      meta.data || null,
      meta.resp !== undefined ? meta.resp : cur.responsavel_inspecao,
      meta.acomp !== undefined ? meta.acomp : cur.acompanhante_empresa,
      allowedStatus,
      modo_relatorio || cur.modo_relatorio,
      JSON.stringify(nextPayload),
      m.total_pendencias,
      m.total_riscos,
      m.total_postos_aep,
      cur.id
    ]);
    res.json({ ok: true, inspecao: rows[0] });
  } catch (err) {
    console.error('[VTC-SAV-01] Erro ao salvar inspeção externa:', err.message);
    res.status(500).json({ error: 'Erro ao salvar dados da inspeção' });
  }
});


// ==============================================================================
// [VTC-OUTLOOK-01] CONECTOR IMAP/SMTP, MONITOR DE SLAs & WEBMAIL INTEGRADO
// ==============================================================================
const outlookWorker = require('./outlook_sla_worker');

function getOutlookEncKey() {
  return crypto.createHash('sha256').update(String(JWT_SECRET) + ':vtc-outlook-v1').digest();
}

function encryptOutlookSecret(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getOutlookEncKey(), iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

function decryptOutlookSecret(blob) {
  if (!blob || !String(blob).includes(':')) return '';
  const [ivHex, tagHex, dataHex] = String(blob).split(':');
  const decipher = crypto.createDecipheriv('aes-256-gcm', getOutlookEncKey(), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8');
}

async function garantirSchemaEmailCorporativo() {
  try {
    await pool.query(`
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
        whatsapp_alerta VARCHAR(30) DEFAULT NULL,
        assinatura_html TEXT,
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
      ALTER TABLE outlook_config ADD COLUMN IF NOT EXISTS assinatura_html TEXT;
      UPDATE outlook_config SET assinatura_html = $$
<div data-vita-sig="1" style="margin-top:16px;padding-top:12px;border-top:1px solid #e5e5ea;font-family:Helvetica,Arial,sans-serif;font-size:12px;color:#1d1d1f;line-height:1.5;">
  <strong style="font-size:13px;">VitaCare Ocupacional</strong><br>
  Medicina do Trabalho · Saúde Ocupacional · Segurança do Trabalho<br>
  <span style="color:#6e6e73;">Este e-mail e seus anexos são confidenciais e destinados exclusivamente ao seu destinatário. Se você o recebeu por engano, por favor, notifique o remetente e apague-o.</span>
</div>
$$ WHERE id = 1 AND (assinatura_html IS NULL OR assinatura_html = '');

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
    `);
    console.log('✅ [VTC-OUTLOOK-01] Schema IMAP/SMTP, Webmail e outlook_caixa_operadores pronto');
  } catch (err) {
    console.error('❌ [VTC-OUTLOOK-01] Erro ao inicializar schema de e-mail:', err.message);
  }
}

function setoresEquivalentesEmail(setor) {
  const s = String(setor || '').toLowerCase().trim();
  if (!s) return [];
  if (s === 'agendamento' || s === 'atendimento') return ['agendamento', 'atendimento'];
  return [s];
}

async function listarCaixasComOperadores(apenasOperadorId = null, setorFallback = null) {
  const params = [];
  let joinFilter = '';
  if (apenasOperadorId) {
    params.push(apenasOperadorId);
    const setores = setoresEquivalentesEmail(setorFallback);
    if (setores.length > 0) {
      params.push(setores);
      joinFilter = `WHERE c.ativo = true AND (EXISTS (SELECT 1 FROM outlook_caixa_operadores x WHERE x.caixa_id = c.id AND x.operador_id = $1) OR LOWER(c.setor) = ANY($2))`;
    } else {
      joinFilter = `WHERE c.ativo = true AND EXISTS (SELECT 1 FROM outlook_caixa_operadores x WHERE x.caixa_id = c.id AND x.operador_id = $1)`;
    }
  }
  const { rows } = await pool.query(`
    SELECT
      c.id, c.email, c.nome_exibicao, c.setor, c.sla_minutos, c.ativo,
      (c.imap_password_enc IS NOT NULL AND c.imap_password_enc <> '') AS has_password,
      c.imap_host, c.imap_port, c.smtp_host, c.smtp_port,
      c.ultimo_sync_em, c.ultimo_status_ok, c.ultimo_erro, c.created_at,
      COALESCE(
        (SELECT json_agg(
          json_build_object(
            'id', o.id,
            'nome', o.nome,
            'email', o.email,
            'setor_padrao', o.setor_padrao,
            'role', o.role,
            'papel', co.papel
          ) ORDER BY CASE WHEN co.papel = 'titular' THEN 0 ELSE 1 END, o.nome
        )
        FROM outlook_caixa_operadores co
        JOIN operadores o ON o.id = co.operador_id
        WHERE co.caixa_id = c.id),
        '[]'::json
      ) AS operadores
    FROM outlook_caixas c
    ${joinFilter}
    ORDER BY c.setor, c.email
  `, params);
  return rows;
}

async function verificarAcessoCaixaWebmail(reqUser, caixaId) {
  const caixaRes = await pool.query('SELECT * FROM outlook_caixas WHERE id = $1 AND ativo = true', [caixaId]);
  const caixa = caixaRes.rows[0];
  if (!caixa) return { allowed: false, status: 404, error: 'Caixa postal não encontrada ou inativa.' };

  if (reqUser.role === 'admin' || reqUser.role === 'supervisor') {
    return { allowed: true, caixa };
  }

  const linkRes = await pool.query(
    'SELECT papel FROM outlook_caixa_operadores WHERE caixa_id = $1 AND operador_id = $2',
    [caixaId, reqUser.id]
  );
  if (linkRes.rows.length) {
    return { allowed: true, caixa, papel: linkRes.rows[0].papel };
  }

  const setoresUser = setoresEquivalentesEmail(reqUser.setor_padrao);
  if (setoresUser.includes(String(caixa.setor || '').toLowerCase().trim())) {
    return { allowed: true, caixa, papel: 'setor' };
  }

  return { allowed: false, status: 403, error: 'Você não está associado a esta caixa postal.' };
}

// Configuração & Caixas Monitoradas (Admin)
app.get('/api/outlook/config', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const cfgRes = await pool.query('SELECT * FROM outlook_config WHERE id = 1');
    const cfg = cfgRes.rows[0] || {};
    const caixas = await listarCaixasComOperadores(null);
    const opsRes = await pool.query(
      'SELECT id, nome, email, setor_padrao, role, ativo FROM operadores WHERE ativo = true ORDER BY nome ASC'
    );
    res.json({
      config: {
        modo_conexao: cfg.modo_conexao || 'imap',
        imap_host: cfg.imap_host || 'imap.email.com.br',
        imap_port: cfg.imap_port || 993,
        imap_tls: cfg.imap_tls !== false,
        smtp_host: cfg.smtp_host || 'smtps.email.com.br',
        smtp_port: cfg.smtp_port || 465,
        smtp_secure: cfg.smtp_secure !== false,
        tenant_id: cfg.tenant_id || '',
        client_id: cfg.client_id || '',
        has_client_secret: Boolean(cfg.client_secret_enc),
        horario_inicio: cfg.horario_inicio || '08:00',
        horario_fim: cfg.horario_fim || '18:00',
        dias_uteis: cfg.dias_uteis || '1,2,3,4,5',
        whatsapp_alerta: cfg.whatsapp_alerta || '',
        assinatura_html: cfg.assinatura_html || '',
        ativo: Boolean(cfg.ativo),
        ultimo_teste_em: cfg.ultimo_teste_em || null,
        ultimo_teste_ok: cfg.ultimo_teste_ok,
        ultimo_teste_msg: cfg.ultimo_teste_msg || null,
        ultima_varredura_em: cfg.ultima_varredura_em || null
      },
      caixas,
      operadores_disponiveis: opsRes.rows
    });
  } catch (err) {
    console.error('[VTC-OUTLOOK-01] Erro GET config:', err.message);
    res.status(500).json({ error: 'Erro ao carregar configuração de E-mail/Outlook' });
  }
});

app.put('/api/outlook/config', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const {
      modo_conexao, imap_host, imap_port, imap_tls,
      smtp_host, smtp_port, smtp_secure,
      tenant_id, client_id, client_secret,
      horario_inicio, horario_fim, dias_uteis,
      whatsapp_alerta, assinatura_html, ativo
    } = req.body || {};

    const curRes = await pool.query('SELECT * FROM outlook_config WHERE id = 1');
    const cur = curRes.rows[0] || {};
    const nextSecretEnc = (client_secret && String(client_secret).trim())
      ? encryptOutlookSecret(String(client_secret).trim())
      : (cur.client_secret_enc || null);

    const { rows } = await pool.query(`
      UPDATE outlook_config SET
        modo_conexao = COALESCE(NULLIF($1,''), modo_conexao),
        imap_host = COALESCE(NULLIF($2,''), imap_host),
        imap_port = COALESCE($3, imap_port),
        imap_tls = COALESCE($4, imap_tls),
        smtp_host = COALESCE(NULLIF($5,''), smtp_host),
        smtp_port = COALESCE($6, smtp_port),
        smtp_secure = COALESCE($7, smtp_secure),
        tenant_id = $8,
        client_id = $9,
        client_secret_enc = $10,
        horario_inicio = COALESCE(NULLIF($11,''), horario_inicio),
        horario_fim = COALESCE(NULLIF($12,''), horario_fim),
        dias_uteis = COALESCE(NULLIF($13,''), dias_uteis),
        whatsapp_alerta = $14,
        assinatura_html = CASE WHEN $16::boolean THEN $15::TEXT ELSE assinatura_html END,
        ativo = COALESCE($17, ativo),
        updated_at = NOW()
      WHERE id = 1
      RETURNING modo_conexao, imap_host, imap_port, imap_tls, smtp_host, smtp_port, smtp_secure,
                horario_inicio, horario_fim, dias_uteis, whatsapp_alerta, assinatura_html, ativo, updated_at
    `, [
      modo_conexao ? String(modo_conexao).trim() : '',
      imap_host ? String(imap_host).trim() : '',
      imap_port ? parseInt(imap_port, 10) : null,
      typeof imap_tls === 'boolean' ? imap_tls : null,
      smtp_host ? String(smtp_host).trim() : '',
      smtp_port ? parseInt(smtp_port, 10) : null,
      typeof smtp_secure === 'boolean' ? smtp_secure : null,
      tenant_id !== undefined ? String(tenant_id).trim() : (cur.tenant_id || ''),
      client_id !== undefined ? String(client_id).trim() : (cur.client_id || ''),
      nextSecretEnc,
      horario_inicio || '',
      horario_fim || '',
      dias_uteis || '',
      whatsapp_alerta !== undefined ? (String(whatsapp_alerta).trim() ? String(whatsapp_alerta).replace(/\D/g, '') : null) : (cur.whatsapp_alerta || null),
      assinatura_html !== undefined ? String(assinatura_html) : null,
      assinatura_html !== undefined,
      typeof ativo === 'boolean' ? ativo : null
    ]);
    res.json({ ok: true, config: rows[0] });
  } catch (err) {
    console.error('[VTC-OUTLOOK-01] Erro PUT config:', err.message);
    res.status(500).json({ error: 'Erro ao salvar configuração de E-mail/Outlook' });
  }
});

// Teste 100% REAL de conexão IMAP + SMTP em todas as caixas configuradas
app.post('/api/outlook/testar-conexao', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const cfgRes = await pool.query('SELECT * FROM outlook_config WHERE id = 1');
    const cfg = cfgRes.rows[0] || {};
    const caixasRes = await pool.query('SELECT * FROM outlook_caixas WHERE ativo = true ORDER BY email');
    const caixasComSenha = caixasRes.rows.filter(c => Boolean(c.imap_password_enc));

    if (!caixasComSenha.length) {
      return res.status(400).json({
        ok: false,
        error: 'Nenhuma caixa postal possui senha IMAP cadastrada. Informe a senha nas caixas monitoradas antes de testar.'
      });
    }

    const resultados = [];
    for (const cx of caixasComSenha) {
      try {
        const conn = outlookWorker.resolveCaixaConexao(cx, cfg, decryptOutlookSecret);
        const r = await outlookWorker.testarConexaoCaixa(conn);
        await pool.query(
          'UPDATE outlook_caixas SET ultimo_status_ok = $1, ultimo_erro = $2 WHERE id = $3',
          [r.ok, r.error, cx.id]
        );
        resultados.push({ email: cx.email, ...r });
      } catch (e) {
        await pool.query(
          'UPDATE outlook_caixas SET ultimo_status_ok = false, ultimo_erro = $1 WHERE id = $2',
          [e.message, cx.id]
        );
        resultados.push({ email: cx.email, ok: false, imapOk: false, smtpOk: false, error: e.message });
      }
    }

    const okCount = resultados.filter(r => r.ok).length;
    const allOk = okCount === resultados.length;
    const msg = allOk
      ? `IMAP (993/SSL) + SMTP (465/SSL) validados com sucesso em ${okCount}/${resultados.length} caixa(s).`
      : `${okCount}/${resultados.length} caixa(s) conectada(s). Falhas: ${resultados.filter(r => !r.ok).map(r => `${r.email} (${r.error})`).join('; ')}`.slice(0, 350);

    await pool.query(
      'UPDATE outlook_config SET ultimo_teste_em = NOW(), ultimo_teste_ok = $1, ultimo_teste_msg = $2, updated_at = NOW() WHERE id = 1',
      [allOk, msg]
    );
    return res.status(allOk ? 200 : 422).json({ ok: allOk, message: msg, resultados });
  } catch (err) {
    console.error('[VTC-OUTLOOK-01] Erro testar-conexao:', err.message);
    res.status(500).json({ ok: false, error: 'Erro ao testar conexão IMAP/SMTP: ' + err.message });
  }
});

// Teste 100% REAL de uma única caixa postal (IMAP + SMTP)
app.post('/api/outlook/caixas/:id/testar', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const cfgRes = await pool.query('SELECT * FROM outlook_config WHERE id = 1');
    const cfg = cfgRes.rows[0] || {};
    const cxRes = await pool.query('SELECT * FROM outlook_caixas WHERE id = $1', [req.params.id]);
    const cx = cxRes.rows[0];
    if (!cx) return res.status(404).json({ ok: false, error: 'Caixa não encontrada.' });
    if (!cx.imap_password_enc) return res.status(400).json({ ok: false, error: 'Cadastre a senha IMAP desta caixa antes de testar.' });

    const conn = outlookWorker.resolveCaixaConexao(cx, cfg, decryptOutlookSecret);
    const r = await outlookWorker.testarConexaoCaixa(conn);
    await pool.query(
      'UPDATE outlook_caixas SET ultimo_status_ok = $1, ultimo_erro = $2 WHERE id = $3',
      [r.ok, r.error, cx.id]
    );
    res.status(r.ok ? 200 : 422).json({
      ok: r.ok,
      message: r.ok
        ? `Conexão IMAP + SMTP validada para ${cx.email} (${r.foldersCount} pastas, Enviados: ${r.sentFolder || 'auto'}).`
        : `Falha em ${cx.email}: ${r.error}`,
      detalhes: r
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// CRUD de Caixas Postais Monitoradas (com senha IMAP criptografada AES-256)
app.post('/api/outlook/caixas', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const nome_exibicao = String(req.body?.nome_exibicao || '').trim() || email.split('@')[0];
    const setoresValidos = ['comercial', 'tecnico', 'agendamento', 'atendimento', 'financeiro', 'gestao'];
    const setor = setoresValidos.includes(req.body?.setor) ? req.body.setor : 'comercial';
    const sla_minutos = Math.min(Math.max(parseInt(req.body?.sla_minutos || 120, 10) || 120, 15), 2880);
    const imap_password = req.body?.imap_password ? String(req.body.imap_password).trim() : '';
    const encPass = imap_password ? encryptOutlookSecret(imap_password) : null;

    if (!email || !email.includes('@')) return res.status(400).json({ error: 'Informe um endereço de e-mail corporativo válido.' });

    const { rows } = await pool.query(`
      INSERT INTO outlook_caixas (email, nome_exibicao, setor, sla_minutos, ativo, imap_password_enc)
      VALUES ($1,$2,$3,$4,true,$5)
      ON CONFLICT (email) DO UPDATE SET
        nome_exibicao = EXCLUDED.nome_exibicao,
        setor = EXCLUDED.setor,
        sla_minutos = EXCLUDED.sla_minutos,
        imap_password_enc = COALESCE(EXCLUDED.imap_password_enc, outlook_caixas.imap_password_enc),
        ativo = true
      RETURNING id, email, nome_exibicao, setor, sla_minutos, ativo,
                (imap_password_enc IS NOT NULL AND imap_password_enc <> '') AS has_password
    `, [email, nome_exibicao, setor, sla_minutos, encPass]);
    res.status(201).json({ caixa: rows[0] });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao cadastrar caixa postal: ' + err.message });
  }
});

app.put('/api/outlook/caixas/:id', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const { nome_exibicao, setor, sla_minutos, ativo, imap_password, imap_host, imap_port, smtp_host, smtp_port } = req.body || {};
    const encPass = (imap_password && String(imap_password).trim())
      ? encryptOutlookSecret(String(imap_password).trim())
      : null;

    const { rows } = await pool.query(`
      UPDATE outlook_caixas SET
        nome_exibicao = COALESCE(NULLIF($1,''), nome_exibicao),
        setor = COALESCE(NULLIF($2,''), setor),
        sla_minutos = COALESCE($3, sla_minutos),
        ativo = COALESCE($4, ativo),
        imap_password_enc = COALESCE($5, imap_password_enc),
        imap_host = COALESCE(NULLIF($6,''), imap_host),
        imap_port = COALESCE($7, imap_port),
        smtp_host = COALESCE(NULLIF($8,''), smtp_host),
        smtp_port = COALESCE($9, smtp_port)
      WHERE id = $10
      RETURNING id, email, nome_exibicao, setor, sla_minutos, ativo,
                (imap_password_enc IS NOT NULL AND imap_password_enc <> '') AS has_password,
                ultimo_sync_em, ultimo_status_ok, ultimo_erro
    `, [
      nome_exibicao || '',
      setor || '',
      sla_minutos ? parseInt(sla_minutos, 10) : null,
      typeof ativo === 'boolean' ? ativo : null,
      encPass,
      imap_host || '',
      imap_port ? parseInt(imap_port, 10) : null,
      smtp_host || '',
      smtp_port ? parseInt(smtp_port, 10) : null,
      req.params.id
    ]);
    if (!rows.length) return res.status(404).json({ error: 'Caixa não encontrada' });
    res.json({ caixa: rows[0] });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao atualizar caixa postal: ' + err.message });
  }
});

// Associação N:N entre Caixa Postal e Operadores do Sistema (Titular + Co-responsáveis)
app.put('/api/outlook/caixas/:id/operadores', authMiddleware, adminMiddleware, async (req, res) => {
  const client = await pool.connect();
  try {
    const caixaId = req.params.id;
    const lista = Array.isArray(req.body?.operadores) ? req.body.operadores : [];

    const cxCheck = await client.query('SELECT id FROM outlook_caixas WHERE id = $1', [caixaId]);
    if (!cxCheck.rows.length) {
      return res.status(404).json({ error: 'Caixa postal não encontrada.' });
    }

    await client.query('BEGIN');
    await client.query('DELETE FROM outlook_caixa_operadores WHERE caixa_id = $1', [caixaId]);

    for (const item of lista) {
      const opId = typeof item === 'string' ? item : item?.operador_id;
      if (!opId) continue;
      const papel = (item?.papel === 'titular') ? 'titular' : 'co_responsavel';
      await client.query(
        `INSERT INTO outlook_caixa_operadores (caixa_id, operador_id, papel)
         VALUES ($1, $2, $3)
         ON CONFLICT (caixa_id, operador_id) DO UPDATE SET papel = EXCLUDED.papel`,
        [caixaId, opId, papel]
      );
    }
    await client.query('COMMIT');

    const caixas = await listarCaixasComOperadores(null);
    const atualizada = caixas.find(c => c.id === caixaId);
    res.json({ ok: true, caixa: atualizada });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[VTC-OUTLOOK-01] Erro PUT operadores da caixa:', err.message);
    res.status(500).json({ error: 'Erro ao salvar associação de operadores: ' + err.message });
  } finally {
    client.release();
  }
});

app.delete('/api/outlook/caixas/:id', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const r = await pool.query('DELETE FROM outlook_caixas WHERE id = $1 RETURNING id', [req.params.id]);
    if (!r.rows.length) return res.status(404).json({ error: 'Caixa não encontrada' });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao remover caixa postal' });
  }
});

// Dashboard Real do Monitor de SLAs Outlook / IMAP
app.get('/api/outlook/dashboard', authMiddleware, async (req, res) => {
  try {
    const { setor, status_sla } = req.query;
    const isGestor = req.user.role === 'admin' || req.user.role === 'supervisor';
    const cfgRes = await pool.query(`
      SELECT modo_conexao, imap_host, imap_port, smtp_host, smtp_port,
             horario_inicio, horario_fim, whatsapp_alerta, ativo,
             ultimo_teste_em, ultimo_teste_ok, ultimo_teste_msg, ultima_varredura_em
      FROM outlook_config WHERE id = 1
    `);
    const cfg = cfgRes.rows[0] || {};
    const caixas = await listarCaixasComOperadores(isGestor ? null : req.user.id, isGestor ? null : req.user.setor_padrao);
    const caixasComSenha = caixas.filter(c => c.has_password).length;

    const conds = [];
    const params = [];
    if (!isGestor) {
      params.push(req.user.id);
      conds.push(`EXISTS (SELECT 1 FROM outlook_caixa_operadores co WHERE co.caixa_id = c.id AND co.operador_id = $${params.length})`);
    }
    if (setor && setor !== 'todos') {
      params.push(setor);
      conds.push(`c.setor = $${params.length}`);
    }
    if (status_sla && status_sla !== 'todos') {
      params.push(status_sla);
      conds.push(`e.status_sla = $${params.length}`);
    }
    const whereSql = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const evRes = await pool.query(`
      SELECT e.*, c.email AS caixa_email, c.nome_exibicao AS caixa_nome, c.setor AS caixa_setor,
        COALESCE(
          (SELECT string_agg(o.nome, ', ' ORDER BY CASE WHEN co.papel = 'titular' THEN 0 ELSE 1 END, o.nome)
           FROM outlook_caixa_operadores co JOIN operadores o ON o.id = co.operador_id
           WHERE co.caixa_id = c.id),
          ''
        ) AS responsaveis_nomes
      FROM outlook_sla_eventos e
      JOIN outlook_caixas c ON c.id = e.caixa_id
      ${whereSql}
      ORDER BY e.recebido_em DESC
      LIMIT 100
    `, params);

    const kpiParams = [];
    const kpiFilter = isGestor
      ? ''
      : (kpiParams.push(req.user.id), `AND EXISTS (SELECT 1 FROM outlook_caixa_operadores co WHERE co.caixa_id = outlook_sla_eventos.caixa_id AND co.operador_id = $1)`);

    const kpiRes = await pool.query(`
      SELECT
        COUNT(*)::int AS total_eventos,
        COUNT(*) FILTER (WHERE status_sla = 'estourado')::int AS estourados,
        COUNT(*) FILTER (WHERE status_sla = 'aguardando')::int AS aguardando,
        COUNT(*) FILTER (WHERE status_sla IN ('respondido_no_prazo', 'no_prazo'))::int AS no_prazo,
        COUNT(*) FILTER (WHERE status_sla = 'respondido_com_atraso')::int AS respondidos_atraso,
        COALESCE(ROUND(AVG(tempo_resposta_minutos) FILTER (WHERE tempo_resposta_minutos IS NOT NULL)), 0)::int AS tempo_medio_min
      FROM outlook_sla_eventos
      WHERE recebido_em >= NOW() - INTERVAL '30 days'
      ${kpiFilter}
    `, kpiParams);
    const k = kpiRes.rows[0] || { total_eventos: 0, estourados: 0, aguardando: 0, no_prazo: 0, respondidos_atraso: 0, tempo_medio_min: 0 };
    const avaliados = k.no_prazo + k.estourados + k.respondidos_atraso;
    k.taxa_cumprimento_pct = avaliados > 0 ? Math.round((k.no_prazo / avaliados) * 100) : null;

    res.json({
      configurado: caixasComSenha > 0,
      caixas_com_senha: caixasComSenha,
      ativo: Boolean(cfg.ativo),
      status_conexao: {
        modo_conexao: cfg.modo_conexao || 'imap',
        imap_host: cfg.imap_host || 'imap.email.com.br',
        smtp_host: cfg.smtp_host || 'smtps.email.com.br',
        ultimo_teste_em: cfg.ultimo_teste_em || null,
        ultimo_teste_ok: cfg.ultimo_teste_ok,
        ultimo_teste_msg: cfg.ultimo_teste_msg || null,
        ultima_varredura_em: cfg.ultima_varredura_em || null,
        horario_comercial: `${cfg.horario_inicio || '08:00'} às ${cfg.horario_fim || '18:00'}`,
        whatsapp_alerta: cfg.whatsapp_alerta || ''
      },
      kpis: k,
      caixas,
      eventos: evRes.rows
    });
  } catch (err) {
    console.error('[VTC-OUTLOOK-01] Erro GET dashboard:', err.message);
    res.status(500).json({ error: 'Erro ao carregar Monitor de SLAs de E-mail' });
  }
});

// Disparar varredura manual do Monitor IMAP (Admin)
app.post('/api/outlook/executar-varredura', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const resultado = await outlookWorker.executarVarreduraOutlook(pool, decryptOutlookSecret, {
      wahaUrl: WAHA_URL,
      wahaApiKey: WAHA_API_KEY
    });
    res.json(resultado);
  } catch (err) {
    console.error('[VTC-OUTLOOK-01] Erro executar-varredura:', err.message);
    res.status(500).json({ executada: false, error: err.message });
  }
});

// ==============================================================================
// [VTC-WEBMAIL-01] WEBMAIL CORPORATIVO INTEGRADO (IMAP LEITURA + SMTP ENVIO)
// ==============================================================================

// Lista apenas as caixas associadas ao operador logado (ou todas para admin/supervisor)
app.get('/api/webmail/caixas', authMiddleware, async (req, res) => {
  try {
    const isGestor = req.user.role === 'admin' || req.user.role === 'supervisor';
    const caixas = await listarCaixasComOperadores(isGestor ? null : req.user.id, isGestor ? null : req.user.setor_padrao);
    res.json({
      caixas: caixas.filter(c => c.ativo),
      is_gestor: isGestor
    });
  } catch (err) {
    console.error('[VTC-WEBMAIL-01] Erro listar caixas:', err.message);
    res.status(500).json({ error: 'Erro ao carregar caixas de e-mail vinculadas.' });
  }
});

// Lista mensagens reais via IMAP de uma caixa autorizada
app.get('/api/webmail/caixas/:caixaId/mensagens', authMiddleware, async (req, res) => {
  try {
    const acesso = await verificarAcessoCaixaWebmail(req.user, req.params.caixaId);
    if (!acesso.allowed) return res.status(acesso.status).json({ error: acesso.error });

    const cfgRes = await pool.query('SELECT * FROM outlook_config WHERE id = 1');
    const cfg = cfgRes.rows[0] || {};
    const conn = outlookWorker.resolveCaixaConexao(acesso.caixa, cfg, decryptOutlookSecret);

    const data = await outlookWorker.listarMensagensImap(conn, {
      folder: req.query.folder || 'INBOX',
      limit: req.query.limit || 30,
      search: req.query.q || ''
    });
    res.json(data);
  } catch (err) {
    console.error('[VTC-WEBMAIL-01] Erro listar mensagens IMAP:', err.message);
    res.status(500).json({ error: 'Erro ao consultar IMAP: ' + (err.responseText || err.message) });
  }
});

// Lê uma mensagem completa via IMAP (texto + HTML + lista de anexos)
app.get('/api/webmail/caixas/:caixaId/mensagens/:uid', authMiddleware, async (req, res) => {
  try {
    const acesso = await verificarAcessoCaixaWebmail(req.user, req.params.caixaId);
    if (!acesso.allowed) return res.status(acesso.status).json({ error: acesso.error });

    const cfgRes = await pool.query('SELECT * FROM outlook_config WHERE id = 1');
    const cfg = cfgRes.rows[0] || {};
    const conn = outlookWorker.resolveCaixaConexao(acesso.caixa, cfg, decryptOutlookSecret);

    const mensagem = await outlookWorker.lerMensagemImap(conn, {
      folder: req.query.folder || 'INBOX',
      uid: req.params.uid
    });
    res.json({ mensagem });
  } catch (err) {
    console.error('[VTC-WEBMAIL-01] Erro ler mensagem IMAP:', err.message);
    res.status(500).json({ error: 'Erro ao abrir e-mail: ' + (err.responseText || err.message) });
  }
});

// Download real de anexo de e-mail via IMAP
app.get('/api/webmail/caixas/:caixaId/mensagens/:uid/anexos/:index', authMiddleware, async (req, res) => {
  try {
    const acesso = await verificarAcessoCaixaWebmail(req.user, req.params.caixaId);
    if (!acesso.allowed) return res.status(acesso.status).json({ error: acesso.error });

    const cfgRes = await pool.query('SELECT * FROM outlook_config WHERE id = 1');
    const cfg = cfgRes.rows[0] || {};
    const conn = outlookWorker.resolveCaixaConexao(acesso.caixa, cfg, decryptOutlookSecret);

    const att = await outlookWorker.baixarAnexoImap(conn, {
      folder: req.query.folder || 'INBOX',
      uid: req.params.uid,
      index: req.params.index
    });
    res.setHeader('Content-Type', att.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(att.filename)}"`);
    res.send(att.content);
  } catch (err) {
    console.error('[VTC-WEBMAIL-01] Erro baixar anexo IMAP:', err.message);
    res.status(500).json({ error: 'Erro ao baixar anexo: ' + err.message });
  }
});

// Envia novo e-mail ou resposta real via SMTP + sincroniza pasta Sent + atualiza SLA
app.post('/api/webmail/caixas/:caixaId/enviar', authMiddleware, async (req, res) => {
  try {
    const acesso = await verificarAcessoCaixaWebmail(req.user, req.params.caixaId);
    if (!acesso.allowed) return res.status(acesso.status).json({ error: acesso.error });

    const cfgRes = await pool.query('SELECT * FROM outlook_config WHERE id = 1');
    const cfg = cfgRes.rows[0] || {};
    const conn = outlookWorker.resolveCaixaConexao(acesso.caixa, cfg, decryptOutlookSecret);

    const { to, cc, subject, text, html, in_reply_to, references, reply_folder, reply_uid } = req.body || {};
    const result = await outlookWorker.enviarEmailSmtp(conn, {
      to, cc, subject, text, html,
      assinaturaHtml: cfg.assinatura_html || '',
      inReplyTo: in_reply_to,
      references,
      replyFolder: reply_folder,
      replyUid: reply_uid,
      operatorName: req.user.nome || req.user.email
    });

    // Atualiza SLA em tempo real se for resposta a um evento monitorado
    if (in_reply_to) {
      const evRes = await pool.query(
        'SELECT id, recebido_em, sla_minutos_alvo FROM outlook_sla_eventos WHERE caixa_id = $1 AND message_id = $2',
        [acesso.caixa.id, in_reply_to]
      );
      if (evRes.rows.length) {
        const ev = evRes.rows[0];
        const agora = new Date();
        const tempoMin = outlookWorker.calcularMinutosUteis(
          ev.recebido_em, agora, cfg.horario_inicio, cfg.horario_fim, cfg.dias_uteis
        );
        const st = tempoMin <= (ev.sla_minutos_alvo || 120) ? 'respondido_no_prazo' : 'respondido_com_atraso';
        await pool.query(
          'UPDATE outlook_sla_eventos SET respondido_em = $1, tempo_resposta_minutos = $2, status_sla = $3, updated_at = NOW() WHERE id = $4',
          [agora, tempoMin, st, ev.id]
        );
      }
    }

    res.json(result);
  } catch (err) {
    console.error('[VTC-WEBMAIL-01] Erro enviar SMTP:', err.message);
    res.status(500).json({ error: 'Erro ao enviar e-mail via SMTP: ' + (err.response || err.message) });
  }
});

// Converte qualquer e-mail em card no Kanban atribuído ao titular da caixa
app.post('/api/webmail/caixas/:caixaId/criar-demanda', authMiddleware, async (req, res) => {
  try {
    const acesso = await verificarAcessoCaixaWebmail(req.user, req.params.caixaId);
    if (!acesso.allowed) return res.status(acesso.status).json({ error: acesso.error });

    const { assunto, remetente_nome, remetente_email, resumo, prioridade } = req.body || {};
    if (!assunto) return res.status(400).json({ error: 'Assunto do e-mail é obrigatório.' });

    // Mapeia setor da caixa para os 3 setores canônicos do Kanban
    const setorMap = {
      comercial: 'comercial',
      financeiro: 'comercial',
      tecnico: 'tecnico',
      agendamento: 'agendamento',
      atendimento: 'agendamento'
    };
    const setorKanban = setorMap[acesso.caixa.setor] || 'comercial';
    const prio = ['baixa', 'media', 'alta', 'urgente'].includes(prioridade) ? prioridade : 'media';

    // Titular da caixa ou operador atual
    const titRes = await pool.query(
      `SELECT operador_id FROM outlook_caixa_operadores WHERE caixa_id = $1 ORDER BY CASE WHEN papel = 'titular' THEN 0 ELSE 1 END LIMIT 1`,
      [acesso.caixa.id]
    );
    const responsavelId = titRes.rows[0]?.operador_id || req.user.id;

    const descricao = [
      `Origem: Webmail (${acesso.caixa.email})`,
      `Remetente: ${remetente_nome || ''} <${remetente_email || ''}>`,
      '',
      String(resumo || '').slice(0, 2000)
    ].join('\n');

    const { rows } = await pool.query(`
      INSERT INTO demandas_kanban (
        titulo, descricao, origem, tipo_demanda, setor, status, prioridade,
        responsavel_id, solicitante_nome, solicitante_contato
      )
      VALUES ($1, $2, 'email_outlook', 'conector_outlook', $3, 'triagem', $4, $5, $6, $7)
      RETURNING *
    `, [
      `[E-mail] ${String(assunto).slice(0, 230)}`,
      descricao,
      setorKanban,
      prio,
      responsavelId,
      String(remetente_nome || remetente_email || 'Cliente').slice(0, 140),
      String(remetente_email || '').slice(0, 50)
    ]);

    res.status(201).json({ demanda: rows[0] });
  } catch (err) {
    console.error('[VTC-WEBMAIL-01] Erro criar demanda do e-mail:', err.message);
    res.status(500).json({ error: 'Erro ao criar demanda no Kanban: ' + err.message });
  }
});

// ------------------------------------------------------------------------------
// CALENDÁRIO INTEGRADO POR USUÁRIO (MATRIZ + INDIVIDUAL + SLA + TRAVA + COMPARTILHAMENTO)
// [VITA-DEM-06]
// ------------------------------------------------------------------------------
function calcularSlaStatus(dataRefIso, statusItem) {
  if (statusItem === 'concluido' || statusItem === 'realizado') return 'concluido';
  if (!dataRefIso) return 'em_dia';
  const hoje = new Date();
  const hojeStr = hoje.toISOString().slice(0, 10);
  const refStr = String(dataRefIso).slice(0, 10);
  if (refStr < hojeStr) return 'atrasado';
  if (refStr === hojeStr) return 'hoje';
  return 'em_dia';
}

function horarioParaMinutos(hhmm, fallbackMin) {
  if (!hhmm || typeof hhmm !== 'string' || !hhmm.includes(':')) return fallbackMin;
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return fallbackMin;
  return h * 60 + m;
}

async function verificarConflitoTravaAgenda({ operadorId, dataEvento, horaInicio, horaFim, ignorarId = null }) {
  if (!operadorId || !dataEvento) return null;
  const params = [operadorId, dataEvento];
  let sql = `
    SELECT id, titulo, hora_evento, hora_fim, trava_agenda
    FROM eventos_calendario
    WHERE operador_id = $1
      AND data_evento = $2
      AND status <> 'cancelado'
      AND trava_agenda = TRUE
  `;
  if (ignorarId) {
    params.push(ignorarId);
    sql += ` AND id <> $3`;
  }
  const { rows } = await pool.query(sql, params);
  if (rows.length === 0) return null;

  const novoIni = horarioParaMinutos(horaInicio, 0);
  const novoFim = horarioParaMinutos(horaFim, novoIni + 60);

  for (const ev of rows) {
    // Trava de dia inteiro (sem hora_evento definida) bloqueia qualquer agendamento no dia
    if (!ev.hora_evento) return ev;
    const evIni = horarioParaMinutos(ev.hora_evento, 0);
    const evFim = horarioParaMinutos(ev.hora_fim, evIni + 60);
    if (novoIni < evFim && evIni < novoFim) {
      return ev;
    }
  }
  return null;
}

app.get('/api/calendario', authMiddleware, async (req, res) => {
  try {
    const now = new Date();
    const mesParam = /^\d{4}-\d{2}$/.test(req.query.mes || '')
      ? req.query.mes
      : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    const [anoNum, mesNum] = mesParam.split('-').map(Number);
    const inicioMes = `${mesParam}-01`;
    const ultimoDia = new Date(anoNum, mesNum, 0).getDate();
    const fimMes = `${mesParam}-${String(ultimoDia).padStart(2, '0')}`;

    const escopo = req.query.escopo === 'meu' ? 'meu' : 'matriz';
    const filtroOperadorId = req.query.operador_id || '';
    const filtroEmpresaId = req.query.empresa_id || '';
    const filtroTipo = req.query.tipo || 'todos';
    const filtroSla = req.query.sla || 'todos';

    const [evRes, kanbanRes, asoRes, vencRes, opsRes] = await Promise.all([
      pool.query(`
        SELECT e.*,
               ec.nome_fantasia AS empresa_nome,
               op.nome AS operador_nome
        FROM eventos_calendario e
        LEFT JOIN empresas_clientes ec ON ec.id = e.empresa_id
        LEFT JOIN operadores op ON op.id = e.operador_id
        WHERE e.data_evento BETWEEN $1 AND $2
          AND e.status <> 'cancelado'
        ORDER BY e.data_evento ASC, e.hora_evento ASC NULLS LAST
      `, [inicioMes, fimMes]),
      pool.query(`
        SELECT d.id, d.titulo, d.descricao, d.setor, d.status, d.prioridade, d.tipo_demanda,
               d.empresa_id, d.responsavel_id, d.sla_limite, d.prazo_limite, d.created_at,
               ec.nome_fantasia AS empresa_nome,
               op.nome AS operador_nome
        FROM demandas_kanban d
        LEFT JOIN empresas_clientes ec ON ec.id = d.empresa_id
        LEFT JOIN operadores op ON op.id = d.responsavel_id
        WHERE d.status <> 'cancelado'
          AND COALESCE(d.sla_limite, d.prazo_limite, d.created_at)::date BETWEEN $1 AND $2
        ORDER BY COALESCE(d.sla_limite, d.prazo_limite, d.created_at) ASC
      `, [inicioMes, fimMes]),
      pool.query(`
        SELECT a.id, a.colaborador_nome, a.tipo_exame, a.data_exame, a.horario_slot, a.status,
               a.empresa_id, ec.nome_fantasia AS empresa_nome
        FROM agendamentos_aso a
        LEFT JOIN empresas_clientes ec ON ec.id = a.empresa_id
        WHERE a.data_exame BETWEEN $1 AND $2
          AND a.status <> 'cancelado'
        ORDER BY a.data_exame ASC, a.horario_slot ASC
      `, [inicioMes, fimMes]).catch(() => ({ rows: [] })),
      pool.query(`
        SELECT v.id, v.empresa_id, v.tipo_documento, v.data_vencimento, v.status_alerta, v.observacoes,
               COALESCE(ec.nome_fantasia, ec.razao_social) AS empresa_nome
        FROM vencimentos_documentos v
        JOIN empresas_clientes ec ON ec.id = v.empresa_id
        WHERE v.data_vencimento BETWEEN $1 AND $2
          AND COALESCE(v.status_alerta, 'normal') <> 'renovado'
        ORDER BY v.data_vencimento ASC
      `, [inicioMes, fimMes]),
      pool.query(`
        SELECT id, nome, email, role, setor_padrao
        FROM operadores
        WHERE ativo = TRUE
        ORDER BY nome ASC
      `)
    ]);

    const opsMap = new Map(opsRes.rows.map(o => [o.id, o.nome]));
    let atividades = [];

    for (const e of evRes.rows) {
      const dataIso = e.data_evento instanceof Date ? e.data_evento.toISOString().slice(0, 10) : String(e.data_evento).slice(0, 10);
      const slaRef = e.sla_limite ? new Date(e.sla_limite).toISOString().slice(0, 10) : dataIso;
      const compartilhados = Array.isArray(e.compartilhado_com) ? e.compartilhado_com : [];
      atividades.push({
        id: e.id,
        origem: 'evento',
        titulo: e.titulo,
        tipo: e.trava_agenda ? 'trava' : (e.tipo || 'reuniao'),
        data: dataIso,
        hora_inicio: e.hora_evento || '',
        hora_fim: e.hora_fim || '',
        status: e.status || 'previsto',
        operador_id: e.operador_id || e.criado_por || null,
        operador_nome: e.operador_nome || e.responsavel || 'Equipe',
        compartilhado_com: compartilhados,
        compartilhado_nomes: compartilhados.map(uid => opsMap.get(uid)).filter(Boolean),
        empresa_id: e.empresa_id || null,
        empresa_nome: e.empresa_nome || null,
        trava_agenda: Boolean(e.trava_agenda),
        sla_limite: e.sla_limite || null,
        sla_status: calcularSlaStatus(slaRef, e.status),
        observacoes: e.observacoes || ''
      });
    }

    for (const d of kanbanRes.rows) {
      const dtBase = d.sla_limite || d.prazo_limite || d.created_at;
      const dataIso = dtBase instanceof Date ? dtBase.toISOString().slice(0, 10) : String(dtBase).slice(0, 10);
      atividades.push({
        id: d.id,
        origem: 'kanban',
        titulo: d.titulo,
        tipo: 'kanban',
        data: dataIso,
        hora_inicio: d.sla_limite ? new Date(d.sla_limite).toISOString().slice(11, 16) : '',
        hora_fim: '',
        status: d.status,
        prioridade: d.prioridade,
        setor: d.setor,
        operador_id: d.responsavel_id || null,
        operador_nome: d.operador_nome || `Fila ${d.setor || 'geral'}`,
        compartilhado_com: [],
        compartilhado_nomes: [],
        empresa_id: d.empresa_id || null,
        empresa_nome: d.empresa_nome || null,
        trava_agenda: false,
        sla_limite: d.sla_limite || d.prazo_limite || null,
        sla_status: calcularSlaStatus(dataIso, d.status),
        observacoes: d.descricao || ''
      });
    }

    for (const a of asoRes.rows) {
      const dataIso = a.data_exame instanceof Date ? a.data_exame.toISOString().slice(0, 10) : String(a.data_exame).slice(0, 10);
      atividades.push({
        id: a.id,
        origem: 'aso',
        titulo: `ASO ${(a.tipo_exame || 'Clínico').toUpperCase()} — ${a.colaborador_nome || 'Colaborador'}`,
        tipo: 'aso',
        data: dataIso,
        hora_inicio: a.horario_slot || '',
        hora_fim: '',
        status: a.status || 'agendado',
        operador_id: null,
        operador_nome: 'Recepção ASO',
        compartilhado_com: [],
        compartilhado_nomes: [],
        empresa_id: a.empresa_id || null,
        empresa_nome: a.empresa_nome || null,
        trava_agenda: false,
        sla_limite: null,
        sla_status: calcularSlaStatus(dataIso, a.status === 'concluido' ? 'concluido' : 'previsto'),
        observacoes: ''
      });
    }

    for (const v of vencRes.rows) {
      if (!v.data_vencimento) continue;
      const dtVenc = v.data_vencimento instanceof Date ? v.data_vencimento.toISOString().slice(0, 10) : String(v.data_vencimento).slice(0, 10);
      const tipoDoc = v.tipo_documento || 'Laudo';
      atividades.push({
        id: `venc-${v.id}`,
        origem: 'vencimento',
        titulo: `Vencimento ${tipoDoc} — ${v.empresa_nome}`,
        tipo: 'vencimento',
        data: dtVenc,
        hora_inicio: '',
        hora_fim: '',
        status: 'previsto',
        operador_id: null,
        operador_nome: tipoDoc === 'PCMSO' ? 'Medicina do Trabalho' : 'Técnico SST',
        compartilhado_com: [],
        compartilhado_nomes: [],
        empresa_id: v.empresa_id,
        empresa_nome: v.empresa_nome,
        trava_agenda: false,
        sla_limite: dtVenc,
        sla_status: calcularSlaStatus(dtVenc, 'previsto'),
        observacoes: v.observacoes || `Renovação preventiva de ${tipoDoc} (${v.status_alerta || 'normal'}).`
      });
    }

    // Aplicação de filtros
    if (escopo === 'meu') {
      const uid = req.user.id;
      atividades = atividades.filter(a =>
        a.operador_id === uid ||
        (Array.isArray(a.compartilhado_com) && a.compartilhado_com.includes(uid))
      );
    } else if (filtroOperadorId) {
      atividades = atividades.filter(a =>
        a.operador_id === filtroOperadorId ||
        (Array.isArray(a.compartilhado_com) && a.compartilhado_com.includes(filtroOperadorId))
      );
    }

    if (filtroEmpresaId) {
      atividades = atividades.filter(a => a.empresa_id === filtroEmpresaId);
    }
    if (filtroTipo && filtroTipo !== 'todos') {
      atividades = atividades.filter(a => a.tipo === filtroTipo);
    }
    if (filtroSla && filtroSla !== 'todos') {
      atividades = atividades.filter(a => a.sla_status === filtroSla);
    }

    atividades.sort((a, b) => (a.data + (a.hora_inicio || '99:99')).localeCompare(b.data + (b.hora_inicio || '99:99')));

    const kpis = {
      total: atividades.length,
      atrasados: atividades.filter(a => a.sla_status === 'atrasado').length,
      hoje: atividades.filter(a => a.sla_status === 'hoje').length,
      em_dia: atividades.filter(a => a.sla_status === 'em_dia').length,
      concluidos: atividades.filter(a => a.sla_status === 'concluido').length,
      travas: atividades.filter(a => a.trava_agenda).length
    };

    res.json({ mes: mesParam, escopo, kpis, atividades, operadores: opsRes.rows });
  } catch (err) {
    console.error('[Calendário Integrado Error]:', err);
    res.status(500).json({ error: 'Erro ao carregar calendário integrado' });
  }
});

app.post('/api/calendario/eventos', authMiddleware, async (req, res) => {
  try {
    const {
      titulo, tipo, data_evento, hora_evento, hora_fim,
      operador_id, empresa_id, sla_limite, trava_agenda,
      compartilhado_com, observacoes
    } = req.body || {};

    if (!titulo || !titulo.trim() || !data_evento) {
      return res.status(400).json({ error: 'Título e data do compromisso são obrigatórios.' });
    }

    const targetOperadorId = operador_id || req.user.id;
    const conflito = await verificarConflitoTravaAgenda({
      operadorId: targetOperadorId,
      dataEvento: data_evento,
      horaInicio: hora_evento,
      horaFim: hora_fim
    });
    if (conflito) {
      return res.status(409).json({
        error: `Trava de agenda ativa: o profissional já possui bloqueio "${conflito.titulo}" (${conflito.hora_evento || 'dia inteiro'}${conflito.hora_fim ? ' às ' + conflito.hora_fim : ''}) nesta data.`,
        conflito
      });
    }

    const opRes = await pool.query('SELECT nome FROM operadores WHERE id = $1', [targetOperadorId]);
    const respNome = opRes.rows[0]?.nome || req.user.nome;
    const sharedArray = Array.isArray(compartilhado_com)
      ? compartilhado_com.filter(u => typeof u === 'string' && u.length > 10 && u !== targetOperadorId)
      : [];

    const { rows } = await pool.query(`
      INSERT INTO eventos_calendario (
        empresa_id, titulo, tipo, data_evento, hora_evento, hora_fim,
        status, responsavel, operador_id, sla_limite, trava_agenda,
        compartilhado_com, observacoes, criado_por
      )
      VALUES ($1, $2, $3, $4, $5, $6, 'previsto', $7, $8, $9, $10, $11::uuid[], $12, $13)
      RETURNING *
    `, [
      empresa_id || null,
      titulo.trim(),
      tipo || (trava_agenda ? 'trava' : 'reuniao'),
      data_evento,
      hora_evento || null,
      hora_fim || null,
      respNome,
      targetOperadorId,
      sla_limite || null,
      Boolean(trava_agenda),
      sharedArray,
      observacoes || null,
      req.user.id
    ]);

    res.status(201).json(rows[0]);
  } catch (err) {
    console.error('[Criar Evento Calendário Error]:', err);
    res.status(500).json({ error: 'Erro ao criar compromisso no calendário' });
  }
});

app.put('/api/calendario/eventos/:id', authMiddleware, async (req, res) => {
  try {
    const { id } = req.params;
    const {
      titulo, tipo, data_evento, hora_evento, hora_fim, status,
      operador_id, empresa_id, sla_limite, trava_agenda,
      compartilhado_com, observacoes
    } = req.body || {};

    const curRes = await pool.query('SELECT * FROM eventos_calendario WHERE id = $1', [id]);
    if (curRes.rows.length === 0) {
      return res.status(404).json({ error: 'Evento não encontrado.' });
    }
    const cur = curRes.rows[0];
    const nextOpId = operador_id !== undefined ? (operador_id || null) : cur.operador_id;
    const nextData = data_evento || (cur.data_evento instanceof Date ? cur.data_evento.toISOString().slice(0, 10) : cur.data_evento);
    const nextHoraIni = hora_evento !== undefined ? hora_evento : cur.hora_evento;
    const nextHoraFim = hora_fim !== undefined ? hora_fim : cur.hora_fim;
    const nextStatus = status || cur.status;

    if (nextStatus !== 'cancelado' && nextOpId) {
      const conflito = await verificarConflitoTravaAgenda({
        operadorId: nextOpId,
        dataEvento: nextData,
        horaInicio: nextHoraIni,
        horaFim: nextHoraFim,
        ignorarId: id
      });
      if (conflito) {
        return res.status(409).json({
          error: `Trava de agenda ativa: conflito com "${conflito.titulo}" (${conflito.hora_evento || 'dia inteiro'}).`,
          conflito
        });
      }
    }

    const sharedArray = Array.isArray(compartilhado_com)
      ? compartilhado_com.filter(u => typeof u === 'string' && u.length > 10 && u !== nextOpId)
      : cur.compartilhado_com || [];

    const { rows } = await pool.query(`
      UPDATE eventos_calendario
      SET titulo = COALESCE($1, titulo),
          tipo = COALESCE($2, tipo),
          data_evento = $3,
          hora_evento = $4,
          hora_fim = $5,
          status = $6,
          operador_id = $7,
          empresa_id = $8,
          sla_limite = $9,
          trava_agenda = $10,
          compartilhado_com = $11::uuid[],
          observacoes = $12,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = $13
      RETURNING *
    `, [
      titulo ? titulo.trim() : cur.titulo,
      tipo || cur.tipo,
      nextData,
      nextHoraIni || null,
      nextHoraFim || null,
      nextStatus,
      nextOpId,
      empresa_id !== undefined ? (empresa_id || null) : cur.empresa_id,
      sla_limite !== undefined ? (sla_limite || null) : cur.sla_limite,
      trava_agenda !== undefined ? Boolean(trava_agenda) : cur.trava_agenda,
      sharedArray,
      observacoes !== undefined ? observacoes : cur.observacoes,
      id
    ]);

    res.json(rows[0]);
  } catch (err) {
    console.error('[Atualizar Evento Calendário Error]:', err);
    res.status(500).json({ error: 'Erro ao atualizar compromisso' });
  }
});

app.delete('/api/calendario/eventos/:id', authMiddleware, async (req, res) => {
  try {
    const { rowCount } = await pool.query('DELETE FROM eventos_calendario WHERE id = $1', [req.params.id]);
    if (rowCount === 0) return res.status(404).json({ error: 'Evento não encontrado.' });
    res.json({ ok: true });
  } catch (err) {
    console.error('[Excluir Evento Calendário Error]:', err);
    res.status(500).json({ error: 'Erro ao excluir compromisso' });
  }
});

// ------------------------------------------------------------------------------
// EXPLORADOR ON-DEMAND DO SERVIDOR DELL (VPN PPTP + SMB — ZERO DUPLICAÇÃO LGPD)
// [VITA-DEM-05] Leitura, Visualização Inline e Upload Direto no Servidor Dell
// ------------------------------------------------------------------------------
const fs = require('fs');
const DELL_MOUNT_ROOT = process.env.DELL_MOUNT_ROOT || '/mnt/dell';
const DELL_RAIZES_PERMITIDAS = ['clientes', 'propostas', 'contratos'];

function decodificarNomeCifs(buf) {
  const utf8 = buf.toString('utf8');
  if (!utf8.includes('\uFFFD')) return utf8;
  return buf.toString('latin1');
}

function normalizarNomeComparacao(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
}

function juntarCaminhoBuf(base, seg) {
  const b1 = Buffer.isBuffer(base) ? base : Buffer.from(base);
  const b2 = Buffer.isBuffer(seg) ? seg : Buffer.from(seg);
  return Buffer.concat([b1, Buffer.from(path.sep), b2]);
}

function resolverCaminhoDellSeguro(raiz, subpath = '') {
  if (!DELL_RAIZES_PERMITIDAS.includes(raiz)) return null;
  const baseDir = path.resolve(DELL_MOUNT_ROOT, raiz);
  const cleanSub = String(subpath || '').replace(/^\/+/, '').replace(/\\/g, '/');
  if (cleanSub.split('/').some(seg => seg === '..')) return null;

  let fullPath = path.resolve(baseDir, cleanSub);
  if (fullPath !== baseDir && !fullPath.startsWith(baseDir + path.sep)) {
    return null; // Bloqueia path traversal
  }

  // Se o caminho exato UTF-8 não existir (ex: pasta com acento em Latin-1 no CIFS), resolve segmento a segmento
  if (cleanSub && !fs.existsSync(fullPath) && fs.existsSync(baseDir)) {
    const segs = cleanSub.split('/').filter(Boolean);
    let atualBuf = Buffer.from(baseDir);
    let encontrou = true;
    for (const seg of segs) {
      // 1. Tentar direto como UTF-8
      const diretoUtf8 = juntarCaminhoBuf(atualBuf, Buffer.from(seg, 'utf8'));
      if (fs.existsSync(diretoUtf8)) {
        atualBuf = diretoUtf8;
        continue;
      }
      // 2. Tentar direto como Latin-1
      const diretoLatin1 = juntarCaminhoBuf(atualBuf, Buffer.from(seg, 'latin1'));
      if (fs.existsSync(diretoLatin1)) {
        atualBuf = diretoLatin1;
        continue;
      }
      // 3. Varrer readdirSync em Buffer buscando por correspondência decodificada ou normalizada
      try {
        const rawList = fs.readdirSync(atualBuf, { encoding: 'buffer' });
        const alvoNorm = normalizarNomeComparacao(seg);
        const matchBuf = rawList.find(b => {
          const dec = decodificarNomeCifs(b);
          return dec === seg || normalizarNomeComparacao(dec) === alvoNorm;
        });
        if (matchBuf) {
          atualBuf = juntarCaminhoBuf(atualBuf, matchBuf);
        } else {
          encontrou = false;
          break;
        }
      } catch (_) {
        encontrou = false;
        break;
      }
    }
    if (encontrou && fs.existsSync(atualBuf)) {
      fullPath = atualBuf;
    }
  }

  return { baseDir, fullPath, cleanSub };
}

function mimePorExtensao(nome) {
  const ext = path.extname(String(nome || '')).toLowerCase();
  const map = {
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.txt': 'text/plain; charset=utf-8',
    '.csv': 'text/csv; charset=utf-8',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.xls': 'application/vnd.ms-excel',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.doc': 'application/msword'
  };
  return map[ext] || 'application/octet-stream';
}

app.get('/api/arquivos/dell', authMiddleware, async (req, res) => {
  try {
    const raiz = String(req.query.raiz || 'clientes').toLowerCase();
    const subpath = String(req.query.subpath || '');
    const busca = String(req.query.busca || '').trim().toLowerCase();

    const resolved = resolverCaminhoDellSeguro(raiz, subpath);
    if (!resolved) {
      return res.status(400).json({ error: 'Caminho inválido ou não permitido.' });
    }

    if (!fs.existsSync(resolved.fullPath)) {
      return res.status(404).json({
        error: 'Pasta não encontrada no Servidor Dell.',
        conectado: fs.existsSync(resolved.baseDir)
      });
    }

    const rawEntries = fs.readdirSync(resolved.fullPath, { encoding: 'buffer' });
    let itens = [];

    for (const rawName of rawEntries) {
      const nome = decodificarNomeCifs(rawName);
      if (nome.startsWith('.') || nome === 'Thumbs.db' || nome === 'desktop.ini') continue;
      if (busca && !nome.toLowerCase().includes(busca)) continue;

      const itemFull = Buffer.isBuffer(resolved.fullPath)
        ? Buffer.concat([resolved.fullPath, Buffer.from(path.sep), rawName])
        : Buffer.concat([Buffer.from(resolved.fullPath + path.sep), rawName]);

      const relPath = resolved.cleanSub ? `${resolved.cleanSub}/${nome}` : nome;
      let tamanho = 0;
      let modificado_em = null;
      let isDir = false;
      try {
        const st = fs.statSync(itemFull);
        isDir = st.isDirectory();
        tamanho = st.size;
        modificado_em = st.mtime.toISOString();
      } catch (_) {}

      itens.push({
        nome,
        tipo: isDir ? 'pasta' : 'arquivo',
        subpath: relPath,
        tamanho,
        modificado_em,
        extensao: isDir ? '' : path.extname(nome).toLowerCase().replace('.', '')
      });
    }

    itens.sort((a, b) => {
      if (a.tipo !== b.tipo) return a.tipo === 'pasta' ? -1 : 1;
      return a.nome.localeCompare(b.nome, 'pt-BR');
    });

    res.json({
      conectado: true,
      raiz,
      subpath: resolved.cleanSub,
      total: itens.length,
      itens
    });
  } catch (err) {
    console.error('[Dell SMB List Error]:', err.message);
    res.status(500).json({ error: 'Erro ao listar arquivos do Servidor Dell: ' + err.message });
  }
});

// Visualizar arquivo inline (PDF, imagens) direto do Servidor Dell
app.get('/api/arquivos/dell/visualizar', authMiddleware, async (req, res) => {
  try {
    const raiz = String(req.query.raiz || 'clientes').toLowerCase();
    const subpath = String(req.query.subpath || '');
    const resolved = resolverCaminhoDellSeguro(raiz, subpath);
    if (!resolved || !resolved.cleanSub) {
      return res.status(400).json({ error: 'Arquivo inválido.' });
    }
    const st = fs.statSync(resolved.fullPath);
    if (!st || !st.isFile()) {
      return res.status(404).json({ error: 'Arquivo não encontrado no Servidor Dell.' });
    }
    const nome = path.basename(resolved.cleanSub);
    const asciiNome = nome.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
    res.setHeader('Content-Type', mimePorExtensao(nome));
    res.setHeader('Content-Length', st.size);
    res.setHeader('Content-Disposition', `inline; filename="${asciiNome}"; filename*=UTF-8''${encodeURIComponent(nome)}`);
    fs.createReadStream(resolved.fullPath).pipe(res);
  } catch (err) {
    console.error('[Dell SMB Preview Error]:', err.message);
    res.status(404).json({ error: 'Arquivo não encontrado no Servidor Dell.' });
  }
});

app.get('/api/arquivos/dell/download', authMiddleware, async (req, res) => {
  try {
    const raiz = String(req.query.raiz || 'clientes').toLowerCase();
    const subpath = String(req.query.subpath || '');
    const resolved = resolverCaminhoDellSeguro(raiz, subpath);
    if (!resolved || !resolved.cleanSub) {
      return res.status(400).json({ error: 'Arquivo inválido.' });
    }
    const st = fs.statSync(resolved.fullPath);
    if (!st || !st.isFile()) {
      return res.status(404).json({ error: 'Arquivo não encontrado no Servidor Dell.' });
    }
    const nome = path.basename(resolved.cleanSub);
    const asciiNome = nome.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
    res.setHeader('Content-Type', mimePorExtensao(nome));
    res.setHeader('Content-Length', st.size);
    res.setHeader('Content-Disposition', `attachment; filename="${asciiNome}"; filename*=UTF-8''${encodeURIComponent(nome)}`);
    fs.createReadStream(resolved.fullPath).pipe(res);
  } catch (err) {
    console.error('[Dell SMB Download Error]:', err.message);
    res.status(500).json({ error: 'Erro ao baixar arquivo do Servidor Dell.' });
  }
});

// Upload direto de novo arquivo para o Servidor Dell (sem duplicar na VPS)
app.post('/api/arquivos/dell/upload', authMiddleware, async (req, res) => {
  try {
    const { raiz = 'clientes', subpath = '', nome_arquivo, conteudo_base64 } = req.body || {};
    if (!nome_arquivo || !conteudo_base64) {
      return res.status(400).json({ error: 'Nome do arquivo e conteúdo são obrigatórios.' });
    }
    const safeFileName = path.basename(String(nome_arquivo)).replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim();
    if (!safeFileName) {
      return res.status(400).json({ error: 'Nome de arquivo inválido.' });
    }

    const resolvedDir = resolverCaminhoDellSeguro(String(raiz).toLowerCase(), subpath);
    if (!resolvedDir) {
      return res.status(400).json({ error: 'Destino inválido ou não permitido.' });
    }

    if (!fs.existsSync(resolvedDir.fullPath)) {
      fs.mkdirSync(resolvedDir.fullPath, { recursive: true });
    }

    const rawBase64 = String(conteudo_base64).includes(',')
      ? String(conteudo_base64).split(',')[1]
      : String(conteudo_base64);
    const buffer = Buffer.from(rawBase64, 'base64');

    const destPath = Buffer.isBuffer(resolvedDir.fullPath)
      ? Buffer.concat([resolvedDir.fullPath, Buffer.from(path.sep + safeFileName)])
      : path.join(resolvedDir.fullPath, safeFileName);

    fs.writeFileSync(destPath, buffer);
    console.log(`📁 [Dell SMB Upload] ${req.user.nome} gravou "${safeFileName}" (${buffer.length} bytes) em ${raiz}/${resolvedDir.cleanSub}`);

    res.status(201).json({
      ok: true,
      nome: safeFileName,
      tamanho: buffer.length,
      subpath: resolvedDir.cleanSub ? `${resolvedDir.cleanSub}/${safeFileName}` : safeFileName
    });
  } catch (err) {
    console.error('[Dell SMB Upload Error]:', err.message);
    res.status(500).json({ error: 'Erro ao gravar arquivo no Servidor Dell: ' + err.message });
  }
});

// Criar nova subpasta direto no Servidor Dell
app.post('/api/arquivos/dell/pasta', authMiddleware, async (req, res) => {
  try {
    const { raiz = 'clientes', subpath = '', nome_pasta } = req.body || {};
    const safeFolder = path.basename(String(nome_pasta || '')).replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim();
    if (!safeFolder) {
      return res.status(400).json({ error: 'Nome da pasta é obrigatório.' });
    }
    const resolvedDir = resolverCaminhoDellSeguro(String(raiz).toLowerCase(), subpath);
    if (!resolvedDir || !fs.existsSync(resolvedDir.fullPath)) {
      return res.status(400).json({ error: 'Diretório pai não encontrado no Servidor Dell.' });
    }
    const destDir = Buffer.isBuffer(resolvedDir.fullPath)
      ? Buffer.concat([resolvedDir.fullPath, Buffer.from(path.sep + safeFolder)])
      : path.join(resolvedDir.fullPath, safeFolder);

    fs.mkdirSync(destDir, { recursive: true });
    res.status(201).json({ ok: true, nome: safeFolder });
  } catch (err) {
    console.error('[Dell SMB Mkdir Error]:', err.message);
    res.status(500).json({ error: 'Erro ao criar pasta no Servidor Dell: ' + err.message });
  }
});

// ------------------------------------------------------------------------------
// COPILOTO VITINHO — IA OPERACIONAL & GROUNDING EM CLIENTES
// ------------------------------------------------------------------------------
const vitinhoEngine = require('./vitinho_engine');

app.post('/api/vitinho/chat', authMiddleware, async (req, res) => {
  const { mensagem, empresa_id, historico } = req.body;
  if (!mensagem || !mensagem.trim()) {
    return res.status(400).json({ error: 'Mensagem é obrigatória' });
  }

  try {
    const resultado = await vitinhoEngine.responderVitinho(pool, {
      mensagem,
      empresa_id: empresa_id || null,
      historico: Array.isArray(historico) ? historico : []
    });
    return res.json(resultado);
  } catch (err) {
    console.error('❌ [Vitinho Chat Error]:', err.message);
    return res.status(500).json({ error: 'Erro ao processar consulta do Vitinho: ' + err.message });
  }
});

const { gerarPdfDocumento, formatarDataHojeBR } = require('./pdf_generator');
const { gerarPdfProfissional } = require('./gotenberg_engine');

// ------------------------------------------------------------------------------
// NOTIFICAÇÕES EM TEMPO REAL POR USUÁRIO LOGADO E SETOR (ZERO MOCK DATA)
// ------------------------------------------------------------------------------
app.get('/api/notificacoes', authMiddleware, async (req, res) => {
  try {
    const userId = req.user.id;
    const setor = req.user.setor_padrao || 'comercial';
    const isAdmin = req.user.role === 'admin';

    const notificacoes = [];

    // 1. Demandas do Kanban atribuídas ao usuário ou pendentes no seu setor
    const demQuery = isAdmin
      ? `SELECT d.id, d.titulo, d.setor, d.prioridade, d.status_coluna, d.prazo_limite, d.responsavel_id,
                COALESCE(e.nome_fantasia, e.razao_social) as empresa_nome
         FROM demandas_kanban d
         LEFT JOIN empresas_clientes e ON e.id = d.empresa_id
         WHERE COALESCE(d.status_coluna, 'triagem') <> 'concluido'
         ORDER BY CASE d.prioridade WHEN 'urgente' THEN 1 WHEN 'alta' THEN 2 WHEN 'media' THEN 3 ELSE 4 END, d.created_at DESC
         LIMIT 8`
      : `SELECT d.id, d.titulo, d.setor, d.prioridade, d.status_coluna, d.prazo_limite, d.responsavel_id,
                COALESCE(e.nome_fantasia, e.razao_social) as empresa_nome
         FROM demandas_kanban d
         LEFT JOIN empresas_clientes e ON e.id = d.empresa_id
         WHERE COALESCE(d.status_coluna, 'triagem') <> 'concluido'
           AND (d.responsavel_id = $1 OR d.setor = $2)
         ORDER BY (CASE WHEN d.responsavel_id = $1 THEN 0 ELSE 1 END),
                  CASE d.prioridade WHEN 'urgente' THEN 1 WHEN 'alta' THEN 2 WHEN 'media' THEN 3 ELSE 4 END,
                  d.created_at DESC
         LIMIT 8`;

    const demRes = await pool.query(demQuery, isAdmin ? [] : [userId, setor]);
    demRes.rows.forEach(d => {
      const paraMim = d.responsavel_id === userId;
      notificacoes.push({
        id: `kanban-${d.id}`,
        tipo: 'kanban',
        nivel: d.prioridade === 'urgente' ? 'urgente' : (d.prioridade === 'alta' ? 'alerta' : 'info'),
        titulo: paraMim ? `Atribuída a você: ${d.titulo}` : `[${(d.setor || setor).toUpperCase()}] ${d.titulo}`,
        descricao: `${d.empresa_nome ? d.empresa_nome + ' • ' : ''}Status: ${(d.status_coluna || 'triagem').replace(/_/g, ' ')}`,
        destino_aba: 'kanban',
        alvo_id: d.id
      });
    });

    // 2. Conversas WhatsApp aguardando na fila do setor (ou todas para admin)
    const waQuery = isAdmin
      ? `SELECT id, contato_nome, telefone_cliente, setor_atual, updated_at
         FROM conversas_whatsapp
         WHERE status IN ('aguardando', 'em_atendimento')
         ORDER BY updated_at DESC LIMIT 5`
      : `SELECT id, contato_nome, telefone_cliente, setor_atual, updated_at
         FROM conversas_whatsapp
         WHERE status IN ('aguardando', 'em_atendimento') AND setor_atual = $1
         ORDER BY updated_at DESC LIMIT 5`;

    const waRes = await pool.query(waQuery, isAdmin ? [] : [setor]);
    waRes.rows.forEach(c => {
      notificacoes.push({
        id: `wa-${c.id}`,
        tipo: 'whatsapp',
        nivel: 'info',
        titulo: `WhatsApp (${(c.setor_atual || setor).toUpperCase()}): ${c.contato_nome || c.telefone_cliente}`,
        descricao: 'Conversa ativa aguardando acompanhamento na fila do setor.',
        destino_aba: 'chat',
        alvo_id: c.id
      });
    });

    // 3. Laudos vencendo nos próximos 30 dias (relevante para técnico, agendamento e admin)
    if (isAdmin || ['tecnico', 'agendamento'].includes(setor)) {
      const vencRes = await pool.query(`
        SELECT v.id, v.tipo_documento, v.data_vencimento,
               COALESCE(e.nome_fantasia, e.razao_social) as empresa_nome
        FROM vencimentos_documentos v
        JOIN empresas_clientes e ON e.id = v.empresa_id
        WHERE v.data_vencimento >= CURRENT_DATE
          AND v.data_vencimento <= CURRENT_DATE + INTERVAL '30 days'
          AND COALESCE(v.status_alerta, 'normal') <> 'renovado'
        ORDER BY v.data_vencimento ASC
        LIMIT 5
      `);
      vencRes.rows.forEach(v => {
        const dt = String(v.data_vencimento).slice(0, 10).split('-').reverse().join('-');
        notificacoes.push({
          id: `venc-${v.id}`,
          tipo: 'laudo',
          nivel: 'alerta',
          titulo: `Laudo ${v.tipo_documento} vence em ${dt}`,
          descricao: v.empresa_nome || 'Empresa cliente',
          destino_aba: 'empresas',
          alvo_id: v.id
        });
      });
    }

    return res.json({
      setor,
      is_admin: isAdmin,
      total: notificacoes.length,
      itens: notificacoes
    });
  } catch (err) {
    console.error('❌ [Notificações Error]:', err.message);
    return res.status(500).json({ error: 'Erro ao carregar notificações' });
  }
});

app.get('/api/vitinho/panorama', authMiddleware, async (req, res) => {
  try {
    const panorama = await vitinhoEngine.obterPanoramaGeral(pool);
    return res.json(panorama);
  } catch (err) {
    console.error('❌ [Vitinho Panorama Error]:', err.message);
    return res.status(500).json({ error: 'Erro ao obter panorama: ' + err.message });
  }
});

// 1. Monta rascunho editável de PDF a partir dos dados reais do cliente no PostgreSQL
app.post('/api/vitinho/pdf/rascunho', authMiddleware, async (req, res) => {
  const { tipo = 'situacao_documental', empresa_id } = req.body || {};
  try {
    const ctx = empresa_id ? await vitinhoEngine.obterContextoEmpresa(pool, empresa_id) : null;
    const emp = ctx?.empresa || null;
    const nomeEmp = emp ? (emp.nome_fantasia || emp.razao_social) : 'Cliente VitaCare';
    const nomeSlug = nomeEmp.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
    const hojeIso = new Date().toISOString().slice(0, 10);
    const hojeBR = formatarDataHojeBR();

    let titulo = `Relatório de Situação Documental — ${nomeEmp}`;
    let subtitulo = 'Acompanhamento de Laudos SST (PGR, PCMSO, LTCAT e eSocial)';
    let resumo = `Apresentamos a posição atualizada dos documentos de Segurança e Saúde do Trabalho (SST) da empresa ${emp ? emp.razao_social : nomeEmp}, conforme registros ativos na base VitaCare Ocupacional em ${hojeBR}.`;
    let colunas_header = ['Documento / Laudo', 'Observação / Escopo', 'Vencimento', 'Status'];
    let itens = [];
    let observacoes = '';
    let nome_arquivo = `${hojeIso}_Situacao_Documental_${nomeSlug}.pdf`;
    let raiz_dell_sugerida = 'clientes';
    let pasta_dell_sugerida = emp?.pasta_dell || '';

    // Pré-preenchimento inteligente das Observações pelo Vitinho com base nos dados reais do cliente
    const obsLinhas = [];
    if (emp) {
      const hojeMs = Date.now();
      const vencidos = (ctx?.vencimentos || []).filter(v => v.data_vencimento && new Date(v.data_vencimento).getTime() < hojeMs);
      const aVencer60 = (ctx?.vencimentos || []).filter(v => {
        if (!v.data_vencimento) return false;
        const diffDias = (new Date(v.data_vencimento).getTime() - hojeMs) / 86400000;
        return diffDias >= 0 && diffDias <= 60;
      });
      const bloqueadas = (ctx?.demandas || []).filter(d => d.depende_de_id && d.status_bloqueador && d.status_bloqueador !== 'concluido');
      const abertas = (ctx?.demandas || []).filter(d => d.status_coluna !== 'concluido');

      if (vencidos.length > 0) {
        obsLinhas.push(`• ATENÇÃO PRIORITÁRIA: Foram identificados ${vencidos.length} documento(s) vencido(s) (${vencidos.map(v => v.tipo_documento).join(', ')}). Recomenda-se regularização imediata para evitar passivos junto ao eSocial (S-2220/S-2240).`);
      }
      if (aVencer60.length > 0) {
        obsLinhas.push(`• RENOVAÇÃO PROGRAMADA: ${aVencer60.length} laudo(s) vencem nos próximos 60 dias (${aVencer60.map(v => v.tipo_documento).join(', ')}). Sugerimos agendar a visita técnica com antecedência.`);
      }
      if (bloqueadas.length > 0) {
        obsLinhas.push(`• TRAVA TÉCNICA PGR → PCMSO: Há ${bloqueadas.length} demanda(s) aguardando a conclusão prévia do PGR para liberação do PCMSO.`);
      }
      if (abertas.length > 0 && bloqueadas.length === 0) {
        obsLinhas.push(`• OPERAÇÃO ATIVA: A conta possui ${abertas.length} demanda(s) em andamento na equipe VitaCare e ${ctx?.total_colaboradores || 0} colaborador(es) vinculados (Grau de Risco ${emp.grau_risco || 1}).`);
      }
      if (obsLinhas.length === 0) {
        obsLinhas.push(`• CONFORMIDADE EM DIA: Não foram detectados laudos vencidos ou bloqueios críticos para ${nomeEmp} na data de emissão (${hojeBR}). Manter o monitoramento contínuo de exames periódicos e eventos eSocial.`);
      }
      if (emp.observacoes && String(emp.observacoes).trim()) {
        obsLinhas.push(`• NOTA CADASTRAL: ${String(emp.observacoes).trim()}`);
      }
    } else {
      obsLinhas.push('• Selecione uma empresa cliente ativa para que o Vitinho preencha automaticamente alertas de vencimento, bloqueios PGR → PCMSO e recomendações técnicas personalizadas.');
    }
    observacoes = obsLinhas.join('\n');

    if (tipo === 'raio_x_cliente') {
      titulo = `Raio-X Executivo — ${nomeEmp}`;
      subtitulo = `Panorama Cadastral, Laudos e Demandas Operacionais (${ctx?.total_colaboradores || 0} colaboradores)`;
      resumo = `Relatório executivo consolidado da conta ${emp ? emp.razao_social : nomeEmp} (Grau de Risco ${emp?.grau_risco || 1}), reunindo situação documental e demandas em andamento no fluxo operacional da VitaCare.`;
      colunas_header = ['Frente / Demanda', 'Tipo / Detalhe', 'Prioridade / Prazo', 'Status Atual'];
      nome_arquivo = `${hojeIso}_RaioX_Executivo_${nomeSlug}.pdf`;

      if (ctx?.vencimentos?.length) {
        ctx.vencimentos.forEach(v => {
          const dt = v.data_vencimento ? String(v.data_vencimento).slice(0, 10).split('-').reverse().join('-') : '—';
          itens.push({
            col1: `Laudo ${v.tipo_documento}`,
            col2: v.observacoes || 'Documento SST vigente/monitorado',
            col3: dt,
            col4: (v.status_alerta || 'normal').toUpperCase()
          });
        });
      }
      if (ctx?.demandas?.length) {
        ctx.demandas.forEach(d => {
          itens.push({
            col1: d.titulo,
            col2: d.tipo_demanda || 'Demanda operacional',
            col3: (d.prioridade || 'media').toUpperCase(),
            col4: (d.status_coluna || 'triagem').toUpperCase()
          });
        });
      }
    } else if (tipo === 'proposta_comercial') {
      titulo = `Proposta Comercial de Renovação SST — ${nomeEmp}`;
      subtitulo = 'PGR (NR-01) • PCMSO (NR-07) • Gestão eSocial (S-2220 / S-2240)';
      resumo = `A VitaCare Ocupacional apresenta proposta técnica e comercial para elaboração, renovação e gestão contínua dos programas de Segurança e Saúde do Trabalho para ${emp ? emp.razao_social : nomeEmp}, em conformidade com as Normas Regulamentadoras vigentes.`;
      colunas_header = ['Serviço / Programa', 'Escopo Técnico', 'Periodicidade', 'Investimento'];
      nome_arquivo = `${hojeIso}_Proposta_Comercial_${nomeSlug}.pdf`;
      raiz_dell_sugerida = 'propostas';
      pasta_dell_sugerida = '';
      itens = [
        { col1: 'PGR — Programa de Gerenciamento de Riscos (NR-01)', col2: 'Levantamento de perigos, inventário de riscos e plano de ação', col3: 'Anual', col4: 'A definir' },
        { col1: 'PCMSO — Programa de Controle Médico (NR-07)', col2: 'Coordenação médica ocupacional e grade de exames', col3: 'Anual', col4: 'A definir' },
        { col1: 'Gestão de Eventos eSocial (SST)', col2: 'Mensageria S-2210, S-2220 e S-2240', col3: 'Mensal', col4: 'Incluso' }
      ];
      observacoes = 'Proposta válida por 15 dias a partir da data de emissão. Valores e condições de faturamento podem ser ajustados conforme número final de colaboradores ativos.';
    } else {
      // situacao_documental
      if (ctx?.vencimentos?.length) {
        itens = ctx.vencimentos.map(v => {
          const dt = v.data_vencimento ? String(v.data_vencimento).slice(0, 10).split('-').reverse().join('-') : '—';
          return {
            col1: v.tipo_documento || 'Laudo SST',
            col2: v.observacoes || 'Monitoramento contínuo VitaCare',
            col3: dt,
            col4: (v.status_alerta || 'normal').toUpperCase()
          };
        });
      }
    }

    if (itens.length === 0) {
      itens.push({
        col1: 'Nenhum registro pendente',
        col2: 'Adicione ou edite itens manualmente antes de gerar o PDF final',
        col3: hojeBR,
        col4: 'OK'
      });
    }

    return res.json({
      tipo,
      empresa_id: emp?.id || null,
      empresa_nome: emp ? (emp.razao_social || emp.nome_fantasia) : nomeEmp,
      cnpj: emp?.cnpj || '',
      destinatario: emp?.responsavel_rh || 'Departamento de RH / Diretoria',
      data_emissao: hojeBR,
      titulo,
      subtitulo,
      resumo,
      colunas_header,
      itens,
      observacoes,
      nome_arquivo,
      raiz_dell_sugerida,
      pasta_dell_sugerida
    });
  } catch (err) {
    console.error('❌ [Vitinho PDF Rascunho Error]:', err.message);
    return res.status(500).json({ error: 'Erro ao montar rascunho de PDF: ' + err.message });
  }
});

// 2. Gera PDF em memória via Gotenberg 8 (HTML A4 Vivo ou Modelo Word Oficial .docx)
app.post('/api/vitinho/pdf/preview', authMiddleware, async (req, res) => {
  try {
    const dados = req.body || {};
    const { pdfBuffer, motor } = await gerarPdfProfissional(dados);
    const nomeSeguro = String(dados.nome_arquivo || 'Relatorio_VitaCare.pdf')
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .replace(/\.pdf$/i, '') + '.pdf';

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-VitaCare-PDF-Engine', motor);
    res.setHeader('Content-Disposition', `inline; filename="${nomeSeguro}"`);
    return res.send(pdfBuffer);
  } catch (err) {
    console.error('❌ [Vitinho PDF Preview Error]:', err.message);
    return res.status(500).json({ error: 'Erro ao gerar prévia do PDF: ' + err.message });
  }
});

// 3. Salva o PDF APENAS COMO NOVO ARQUIVO no Servidor Dell (nunca altera/sobrescreve existentes)
app.post('/api/vitinho/pdf/salvar-dell', authMiddleware, async (req, res) => {
  try {
    const { dados, raiz = 'clientes', subpath = '', nome_arquivo } = req.body || {};
    if (!dados) return res.status(400).json({ error: 'Dados do documento são obrigatórios.' });

    const dirResolved = resolverCaminhoDellSeguro(raiz, subpath);
    if (!dirResolved || !fs.existsSync(dirResolved) || !fs.statSync(dirResolved).isDirectory()) {
      return res.status(404).json({ error: 'Pasta de destino não encontrada no Servidor Dell.' });
    }

    let baseNome = String(nome_arquivo || dados.nome_arquivo || 'Relatorio_VitaCare.pdf')
      .replace(/[\/\\:*?"<>|]/g, '_')
      .trim();
    if (!baseNome.toLowerCase().endsWith('.pdf')) baseNome += '.pdf';

    // Proteção estrita: NUNCA sobrescrever arquivo existente no servidor Dell
    let destinoFinal = path.join(dirResolved, baseNome);
    if (fs.existsSync(destinoFinal)) {
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      baseNome = baseNome.replace(/\.pdf$/i, `_${stamp}.pdf`);
      destinoFinal = path.join(dirResolved, baseNome);
    }

    const { pdfBuffer, docxBuffer, motor } = await gerarPdfProfissional(dados);
    // flag 'wx' garante a nível de sistema operacional que só cria arquivo novo
    fs.writeFileSync(destinoFinal, pdfBuffer, { flag: 'wx' });

    // Se veio do Modelo Word Oficial (.docx), salva também a versão .docx editável com mesmo nome base
    let docxRelativo = null;
    if (docxBuffer) {
      const nomeDocx = baseNome.replace(/\.pdf$/i, '.docx');
      const destinoDocx = path.join(dirResolved, nomeDocx);
      if (!fs.existsSync(destinoDocx)) {
        fs.writeFileSync(destinoDocx, docxBuffer, { flag: 'wx' });
        docxRelativo = subpath ? `${subpath.replace(/\/+$/, '')}/${nomeDocx}` : nomeDocx;
      }
    }

    const caminhoRelativo = subpath ? `${subpath.replace(/\/+$/, '')}/${baseNome}` : baseNome;
    return res.status(201).json({
      ok: true,
      motor,
      raiz,
      nome_arquivo: baseNome,
      caminho_relativo: caminhoRelativo,
      docx_relativo: docxRelativo
    });
  } catch (err) {
    if (err.code === 'EEXIST') {
      return res.status(409).json({ error: 'Arquivo já existe no servidor Dell. Altere o nome para salvar como novo arquivo.' });
    }
    console.error('❌ [Vitinho PDF Salvar Dell Error]:', err.message);
    return res.status(500).json({ error: 'Erro ao salvar novo PDF no Servidor Dell: ' + err.message });
  }
});

// Fallback para SPA
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Inicialização
async function garantirSchemaCalendarioEPgrPcmso() {
  try {
    await pool.query(`
      ALTER TABLE eventos_calendario ALTER COLUMN empresa_id DROP NOT NULL;
      ALTER TABLE eventos_calendario
        ADD COLUMN IF NOT EXISTS operador_id UUID REFERENCES operadores(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS hora_fim VARCHAR(10),
        ADD COLUMN IF NOT EXISTS sla_limite TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS trava_agenda BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS compartilhado_com UUID[] NOT NULL DEFAULT '{}'::uuid[];
      CREATE INDEX IF NOT EXISTS idx_eventos_calendario_operador ON eventos_calendario(operador_id);
      ALTER TABLE demandas_kanban
        ADD COLUMN IF NOT EXISTS depende_de_id UUID REFERENCES demandas_kanban(id) ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS idx_demandas_kanban_depende_de ON demandas_kanban(depende_de_id);
    `);
    console.log('✅ [VITA-DEM-06/08] Schema de Calendário Integrado + Dependência PGR->PCMSO pronto');
  } catch (err) {
    console.error('❌ [VITA-DEM-06/08] Erro ao inicializar schema:', err.message);
  }
}

async function garantirTabelaTransferenciasSeletivas() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS transferencias_seletivas (
        id SERIAL PRIMARY KEY,
        conversa_id UUID NOT NULL REFERENCES conversas_whatsapp(id) ON DELETE CASCADE,
        setor_origem VARCHAR(50) NOT NULL,
        setor_destino VARCHAR(50) NOT NULL,
        operador_id UUID REFERENCES operadores(id) ON DELETE SET NULL,
        modo_historico VARCHAR(20) NOT NULL DEFAULT 'seletivo',
        mensagens_liberadas_ids UUID[] NOT NULL DEFAULT '{}',
        nota_interna TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_transf_seletivas_conv_setor
        ON transferencias_seletivas (conversa_id, setor_destino, created_at DESC);
    `);
    console.log('✅ [VTC-ROUTING-01] Tabela transferencias_seletivas (UUID) pronta');
  } catch (err) {
    console.error('❌ [VTC-ROUTING-01] Erro ao inicializar transferencias_seletivas:', err.message);
  }
}

// Agendador automático de varredura IMAP de SLA a cada 15 minutos quando ativo=true
let varreduraEmAndamento = false;
function iniciarAgendadorOutlook() {
  setInterval(async () => {
    if (varreduraEmAndamento) return;
    try {
      const cfgRes = await pool.query('SELECT ativo FROM outlook_config WHERE id = 1');
      if (!cfgRes.rows[0]?.ativo) return;
      varreduraEmAndamento = true;
      const r = await outlookWorker.executarVarreduraOutlook(pool, decryptOutlookSecret, {
        wahaUrl: WAHA_URL,
        wahaApiKey: WAHA_API_KEY
      });
      if (r.executada) {
        console.log(`📬 [VTC-OUTLOOK-01] Varredura automática: ${r.caixas_processadas} caixa(s), ${r.eventos_atualizados} threads, ${r.alertas_enviados} alertas WAHA.`);
      }
    } catch (err) {
      console.error('❌ [VTC-OUTLOOK-01] Erro no agendador automático:', err.message);
    } finally {
      varreduraEmAndamento = false;
    }
  }, 15 * 60 * 1000);
}

async function garantirTabelaKanbanColunas() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS kanban_colunas (
        id SERIAL PRIMARY KEY,
        slug VARCHAR(60) UNIQUE NOT NULL,
        titulo VARCHAR(100) NOT NULL,
        cor VARCHAR(30) NOT NULL DEFAULT 'amber',
        ordem INTEGER NOT NULL DEFAULT 0,
        is_conclusao BOOLEAN NOT NULL DEFAULT FALSE,
        ativo BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const countRes = await pool.query('SELECT COUNT(*)::int AS total FROM kanban_colunas');
    if ((countRes.rows[0]?.total || 0) === 0) {
      await pool.query(`
        INSERT INTO kanban_colunas (slug, titulo, cor, ordem, is_conclusao, ativo)
        VALUES
          ('triagem', 'Triagem / Novas', 'amber', 1, FALSE, TRUE),
          ('em_agendamento', 'Em Agendamento', 'blue', 2, FALSE, TRUE),
          ('aguardando_exame', 'Aguardando Exame / Laudo', 'sky', 3, FALSE, TRUE),
          ('concluido', 'Concluído', 'emerald', 4, TRUE, TRUE)
        ON CONFLICT (slug) DO NOTHING;
      `);
    }
    console.log('✅ [VTC-KANBAN-CUSTOM] Tabela kanban_colunas pronta');
  } catch (err) {
    console.error('❌ [VTC-KANBAN-CUSTOM] Erro ao inicializar kanban_colunas:', err.message);
  }
}

// Garante o índice único que sustenta o ON CONFLICT do WhatsApp e limpa duplicatas já gravadas
async function garantirDedupWhatsApp() {
  try {
    // Mensagens duplicadas (mesmo waha_message_id): mantém a mais antiga, preferindo a que tem operador
    const dup = await pool.query(`
      DELETE FROM mensagens m USING (
        SELECT id, ROW_NUMBER() OVER (
          PARTITION BY waha_message_id
          ORDER BY (operador_id IS NULL), created_at, id) AS rn
        FROM mensagens WHERE waha_message_id IS NOT NULL
      ) d WHERE m.id = d.id AND d.rn > 1`);
    if (dup.rowCount) console.log(`[WhatsApp Dedup]: ${dup.rowCount} mensagens duplicadas removidas`);
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_mensagens_waha_id_unico
                        ON mensagens (waha_message_id) WHERE waha_message_id IS NOT NULL`);

    // Conversas duplicadas @s.whatsapp.net x @c.us e com/sem 9º dígito: funde (@lid é resolvido no webhook)
    const convs = await pool.query(`SELECT id, chat_id, sessao_waha FROM conversas_whatsapp ORDER BY created_at`);
    const grupos = new Map();
    for (const c of convs.rows) {
      const norm = normalizarChatId(c.chat_id);
      const m = /^(55\d{2})9?(\d{8})@c\.us$/.exec(norm);
      const chave = `${c.sessao_waha}|${m ? m[1] + m[2] : norm}`;
      if (!grupos.has(chave)) grupos.set(chave, []);
      grupos.get(chave).push(c);
    }
    for (const lista of grupos.values()) {
      if (lista.length < 2) continue;
      await mesclarConversas(lista[0].id, lista.slice(1).map(c => c.id));
      console.log(`[WhatsApp Dedup]: ${lista.length} conversas de ${lista[0].chat_id} fundidas`);
    }
  } catch (err) {
    console.error('❌ [WhatsApp Dedup] Erro:', err.message);
  }
}

app.listen(PORT, '0.0.0.0', async () => {
  console.log(`[VitaCare Central Atendimento] Rodando na porta ${PORT}`);
  console.log(`[Soberano Mode]: Conectado ao PostgreSQL em ${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || '5432'}`);
  await garantirTabelaTransferenciasSeletivas();
  await garantirDedupWhatsApp();
  await garantirSchemaEmailCorporativo();
  await garantirSchemaCalendarioEPgrPcmso();
  await garantirTabelaKanbanColunas();
  iniciarAgendadorOutlook();
});
