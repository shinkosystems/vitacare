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
const fs = require('fs');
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
// FUNÇÕES UTILITÁRIAS DE MÍDIA & IDENTIFICADORES WAHA
// ------------------------------------------------------------------------------
function extrairChaveWaha(rawId) {
  if (!rawId) return null;
  const parts = String(rawId).split('_');
  return parts[parts.length - 1];
}

function detectarMimeTypeAudio(buffer) {
  if (!buffer || buffer.length < 12) return 'audio/mp4';
  // ISO Base Media (MP4/M4A/AAC do Safari/iOS): 'ftyp' at offset 4
  if (buffer.toString('utf8', 4, 8) === 'ftyp') return 'audio/mp4';
  // WebM / Matroska: 1A 45 DF A3 (Chrome / Firefox)
  if (buffer[0] === 0x1A && buffer[1] === 0x45 && buffer[2] === 0xDF && buffer[3] === 0xA3) return 'audio/webm';
  // Ogg / Opus: OggS (4F 67 67 53)
  if (buffer[0] === 0x4F && buffer[1] === 0x67 && buffer[2] === 0x67 && buffer[3] === 0x53) return 'audio/ogg';
  // MP3: ID3 or sync word FF FB / FF F3
  if (buffer.toString('utf8', 0, 3) === 'ID3' || (buffer[0] === 0xFF && (buffer[1] & 0xE0) === 0xE0)) return 'audio/mpeg';
  return 'audio/mp4';
}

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
const VISOES_PERMITIDAS = ['admin', 'comercial', 'agendamento', 'tecnico'];

const authMiddleware = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token de autenticação não fornecido' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;

    // Seletor de cargo (modo de visualização): honrado SOMENTE se o token pertence a um
    // operador com a permissão pode_alternar_visao. Para os demais, o header é ignorado.
    const visaoSolicitada = (req.headers['x-view-as'] || '').toString().toLowerCase();
    if (decoded.pode_alternar_visao === true && VISOES_PERMITIDAS.includes(visaoSolicitada)) {
      req.user = visaoSolicitada === 'admin'
        ? { ...decoded, role: 'admin' }
        : { ...decoded, role: 'operador', setor_padrao: visaoSolicitada };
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
// PROXY DE MÍDIA / ARQUIVOS DO WAHA (Áudios, Imagens e Documentos)
// ------------------------------------------------------------------------------
app.get('/api/arquivos/:session/:filename', async (req, res) => {
  const { session, filename } = req.params;
  try {
    const wahaRes = await fetch(`${WAHA_URL}/api/files/${session}/${filename}`, {
      headers: { 'X-Api-Key': WAHA_API_KEY },
    });

    if (!wahaRes.ok) {
      return res.status(wahaRes.status).send('Arquivo não encontrado no WAHA');
    }

    const ext = path.extname(filename).toLowerCase();
    let contentType = wahaRes.headers.get('content-type') || 'application/octet-stream';
    if (ext === '.oga' || ext === '.ogg') {
      contentType = 'audio/ogg; codecs=opus';
    } else if (ext === '.mp3') {
      contentType = 'audio/mpeg';
    } else if (ext === '.mp4' || ext === '.m4a') {
      contentType = 'audio/mp4';
    } else if (ext === '.webm') {
      contentType = 'audio/webm; codecs=opus';
    }

    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    const buffer = await wahaRes.arrayBuffer();
    return res.send(Buffer.from(buffer));
  } catch (err) {
    console.error('[Media Proxy Error]:', err.message);
    return res.status(500).send('Erro ao carregar arquivo de mídia');
  }
});

// Servir Áudios Locais com Headers Estritos de Áudio e Suporte a Ranges para Safari/iOS
app.get(['/vitacare/uploads/audios/:filename', '/uploads/audios/:filename'], (req, res) => {
  const filePath = path.join(__dirname, 'public', 'uploads', 'audios', req.params.filename);
  if (!fs.existsSync(filePath)) {
    return res.status(404).send('Áudio não encontrado');
  }
  const ext = path.extname(req.params.filename).toLowerCase();
  let contentType = 'audio/ogg; codecs=opus';
  if (ext === '.mp4' || ext === '.m4a') contentType = 'audio/mp4';
  if (ext === '.mp3') contentType = 'audio/mpeg';
  if (ext === '.webm') contentType = 'audio/webm; codecs=opus';
  if (ext === '.ogg' || ext === '.oga') contentType = 'audio/ogg; codecs=opus';

  res.setHeader('Content-Type', contentType);
  res.setHeader('Accept-Ranges', 'bytes');
  return res.sendFile(filePath);
});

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
// 2. WEBHOOK INBOUND & OUTBOUND: RECEBIMENTO DO WAHA (Espelhamento Bidirecional)
// ------------------------------------------------------------------------------
app.post('/webhook/waha', async (req, res) => {
  const { event, session, payload } = req.body;

  // Responde imediatamente com 200 OK para o WAHA
  res.status(200).json({ status: 'received' });

  try {
    if ((event === 'message' || event === 'message.any') && payload) {
      const isFromMe = payload.fromMe === true;

      // Se foi enviado pelo número (fromMe: true), o destinatário é o cliente
      // Se foi recebido (fromMe: false), o remetente é o cliente
      const chatId = isFromMe 
        ? (payload.to || payload._data?.key?.remoteJid || payload.from)
        : payload.from;

      if (!chatId || chatId === 'status@broadcast') return;

      const rawWahaMsgId = payload.id 
        || (payload._data?.key ? `${payload._data.key.fromMe ? 'true' : 'false'}_${payload._data.key.remoteJid}_${payload._data.key.id}` : null) 
        || payload._data?.key?.id 
        || null;
      const chaveWaha = extrairChaveWaha(rawWahaMsgId);

      const mediaUrl = payload.media?.url 
        ? payload.media.url.replace(/^https?:\/\/[^\/]+\/api\/files\//, '/vitacare/api/arquivos/') 
        : null;

      // Evita duplicidade se a mensagem já foi salva previamente (por ID completo ou por chave pura)
      if (rawWahaMsgId || chaveWaha) {
        const existing = await pool.query(
          `SELECT id, midia_url FROM mensagens 
           WHERE waha_message_id = $1 
              OR ($2::text IS NOT NULL AND (waha_message_id = $2 OR waha_message_id LIKE '%' || $2))
           LIMIT 1`,
          [rawWahaMsgId, chaveWaha]
        );
        if (existing.rows.length > 0) {
          if (mediaUrl && !existing.rows[0].midia_url) {
            await pool.query('UPDATE mensagens SET midia_url = $1 WHERE id = $2', [mediaUrl, existing.rows[0].id]);
          }
          return;
        }
      }

      const pushName = payload._data?.pushName || payload._data?.notifyName || payload.pushName;
      const remoteJidAlt = payload._data?.key?.remoteJidAlt;
      let corpoMensagem = payload.body || '';

      // Determina tipo de mensagem
      let tipoMsg = 'texto';
      if (payload.hasMedia) {
        const isAudio = payload._data?.message?.audioMessage || payload.media?.mimetype?.includes('audio') || payload.media?.filename?.endsWith('.oga');
        const isImage = payload._data?.message?.imageMessage || payload.media?.mimetype?.includes('image');
        tipoMsg = isAudio ? 'audio' : (isImage ? 'imagem' : 'documento');
        if (!corpoMensagem) {
          corpoMensagem = isAudio ? '[Mensagem de Voz]' : '[Mídia / Anexo]';
        }
      }

      if (!corpoMensagem && !payload.hasMedia) return;

      // Mapeia a sessão para o setor padrão inicial
      let setorInicial = 'comercial';
      if (session === 'sessao_agendamento') setorInicial = 'agendamento';
      if (session === 'sessao_tecnico') setorInicial = 'tecnico';

      // 1. Localiza ou cria a conversa
      let conversaResult = await pool.query(
        'SELECT id, setor_atual, status_atendimento, empresa_id, nome_contato FROM conversas_whatsapp WHERE chat_id = $1 AND sessao_waha = $2',
        [chatId, session]
      );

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
           RETURNING id`,
          [chatId, nomeCriacao, session, session, setorInicial, corpoMensagem.substring(0, 200), empresaMatchId]
        );
        conversaId = novaConversa.rows[0].id;
      }

      const direcao = isFromMe ? 'outbound' : 'inbound';

      // Se for outbound, checa se é uma mensagem recém-enviada pelo operador que ainda não tinha o ID vinculado
      if (isFromMe) {
        const recentOut = await pool.query(
          `SELECT id FROM mensagens 
           WHERE conversa_id = $1 
             AND direcao = 'outbound' 
             AND (
               waha_message_id IS NULL 
               OR waha_message_id = $2 
               OR ($3::text IS NOT NULL AND waha_message_id LIKE '%' || $3)
               OR (created_at >= NOW() - INTERVAL '45 seconds' AND tipo = $4)
             )
           ORDER BY created_at DESC LIMIT 1`,
          [conversaId, rawWahaMsgId, chaveWaha, tipoMsg]
        );

        if (recentOut.rows.length > 0) {
          await pool.query(
            'UPDATE mensagens SET waha_message_id = COALESCE($1, waha_message_id), midia_url = COALESCE(midia_url, $2) WHERE id = $3',
            [rawWahaMsgId, mediaUrl, recentOut.rows[0].id]
          );
          return;
        }
      }

      await pool.query(
        `INSERT INTO mensagens (conversa_id, direcao, tipo, conteudo, waha_message_id, midia_url, lida)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [conversaId, direcao, tipoMsg, corpoMensagem, rawWahaMsgId, mediaUrl, isFromMe]
      );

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

      const isFromMe = m.fromMe === true;
      const direcao = isFromMe ? 'outbound' : 'inbound';
      let tipo = 'texto';
      if (m.hasMedia) {
        const isAudio = m._data?.message?.audioMessage || m.media?.mimetype?.includes('audio') || m.media?.filename?.endsWith('.oga');
        const isImage = m._data?.message?.imageMessage || m.media?.mimetype?.includes('image');
        tipo = isAudio ? 'audio' : (isImage ? 'imagem' : 'documento');
      }
      const corpo = m.body || (m.hasMedia ? (tipo === 'audio' ? '[Mensagem de Voz]' : '[Mídia / Anexo]') : '');
      if (!corpo && !m.hasMedia) continue;

      let mediaUrl = null;
      if (m.media?.url) {
        try {
          const uploadDir = path.join(__dirname, 'public', 'uploads', 'waha');
          if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
          const ext = m.media.filename ? path.extname(m.media.filename) : (tipo === 'audio' ? '.oga' : (tipo === 'imagem' ? '.png' : ''));
          const safeName = `${sessao_waha}_${(m.id || Date.now().toString()).replace(/[^a-zA-Z0-9_-]/g, '_')}${ext}`;
          const filePath = path.join(uploadDir, safeName);
          if (!fs.existsSync(filePath)) {
            const dlRes = await fetch(m.media.url.replace('localhost:3000', 'vitacare-waha:3000'), {
              headers: { 'X-Api-Key': WAHA_API_KEY },
            });
            if (dlRes.ok) {
              const buf = await dlRes.arrayBuffer();
              fs.writeFileSync(filePath, Buffer.from(buf));
              mediaUrl = `/vitacare/uploads/waha/${safeName}`;
            }
          } else {
            mediaUrl = `/vitacare/uploads/waha/${safeName}`;
          }
        } catch (dlErr) {
          console.warn('[WAHA Cache Media Warning]:', dlErr.message);
        }
        if (!mediaUrl) {
          mediaUrl = m.media.url.replace(/^https?:\/\/[^\/]+\/api\/files\//, '/vitacare/api/arquivos/');
        }
      }
      const dataEnvio = m.timestamp ? new Date(m.timestamp * 1000) : new Date();

      const existing = await pool.query('SELECT id FROM mensagens WHERE waha_message_id = $1', [m.id]);
      if (existing.rows.length > 0) {
        if (mediaUrl) {
          await pool.query('UPDATE mensagens SET midia_url = $1 WHERE id = $2 AND midia_url IS NULL', [mediaUrl, existing.rows[0].id]);
        }
      } else {
        let matchedRecent = false;
        if (isFromMe) {
          const recentOut = await pool.query(
            `SELECT id FROM mensagens 
             WHERE conversa_id = $1 
               AND direcao = 'outbound' 
               AND (waha_message_id IS NULL OR waha_message_id = $2)
               AND created_at >= $3::timestamptz - INTERVAL '60 seconds'
               AND created_at <= $3::timestamptz + INTERVAL '60 seconds'
             ORDER BY created_at DESC LIMIT 1`,
            [conversaId, m.id, dataEnvio]
          );

          if (recentOut.rows.length > 0) {
            await pool.query(
              'UPDATE mensagens SET waha_message_id = $1, midia_url = COALESCE($2, midia_url), tipo = COALESCE(NULLIF(tipo, \'texto\'), $3) WHERE id = $4',
              [m.id, mediaUrl, tipo, recentOut.rows[0].id]
            );
            matchedRecent = true;
          }
        }

        if (!matchedRecent) {
          await pool.query(
            `INSERT INTO mensagens (conversa_id, direcao, tipo, conteudo, waha_message_id, midia_url, lida, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7)`,
            [conversaId, direcao, tipo, corpo, m.id, mediaUrl, dataEnvio]
          );
        }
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
        wahaId = data?.id || (data?.key ? `${data.key.fromMe ? 'true' : 'false'}_${data.key.remoteJid}_${data.key.id}` : null) || data?.key?.id || null;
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
    let responseData = null;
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
        responseData = await response.json();
        wahaId = responseData?.id || (responseData?.key ? `${responseData.key.fromMe ? 'true' : 'false'}_${responseData.key.remoteJid}_${responseData.key.id}` : null) || responseData?.key?.id || null;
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

    // Salva cópia local permanente para renderização instantânea sem expirar
    let localMediaUrl = null;
    try {
      const uploadDir = path.join(__dirname, 'public', 'uploads', 'anexos');
      if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
      const safeFilename = `${id}_${Date.now()}_${filename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const filePath = path.join(uploadDir, safeFilename);
      fs.writeFileSync(filePath, Buffer.from(fileBase64, 'base64'));
      localMediaUrl = `/vitacare/uploads/anexos/${safeFilename}`;
    } catch (saveErr) {
      console.warn('[Local Attachment Save Warning]:', saveErr.message);
      localMediaUrl = (wahaId && responseData?.key?.id) ? `/vitacare/api/arquivos/${sessao_waha}/${responseData.key.id}${path.extname(filename) || ''}` : null;
    }

    const msgResult = await pool.query(
      `INSERT INTO mensagens (conversa_id, direcao, operador_id, tipo, conteudo, waha_message_id, midia_url, lida)
       VALUES ($1, 'outbound', $2, $3, $4, $5, $6, TRUE)
       RETURNING *`,
      [id, req.user.id, tipo, textoMsg, wahaId, localMediaUrl]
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

    const audioBuffer = Buffer.from(audioBase64, 'base64');
    const mimeReal = detectarMimeTypeAudio(audioBuffer);

    let wahaId = null;
    let responseData = null;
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
            mimetype: mimeReal,
          },
          convert: true, // Aciona o pipeline ffmpeg nativo do WAHA para converter qualquer áudio em Opus 48kHz mono
        }),
      });

      if (response.ok) {
        responseData = await response.json();
        wahaId = responseData?.id || (responseData?.key ? `${responseData.key.fromMe ? 'true' : 'false'}_${responseData.key.remoteJid}_${responseData.key.id}` : null) || responseData?.key?.id || null;
      } else {
        const errText = await response.text();
        console.warn('[WAHA sendVoice Warning]:', errText);
      }
    } catch (wErr) {
      console.error('[WAHA sendVoice Error]:', wErr.message);
    }

    // Prioriza o áudio oficial convertido pelo WAHA (.oga / Opus 48kHz)
    let keyId = responseData?.key?.id || null;
    let localAudioUrl = null;

    if (keyId) {
      localAudioUrl = `/vitacare/api/arquivos/${sessao_waha}/${keyId}.oga`;
      // Salva também cópia local de contingência em disco
      try {
        const uploadDir = path.join(__dirname, 'public', 'uploads', 'audios');
        if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
        const safeFilename = `${id}_${Date.now()}.oga`;
        setTimeout(async () => {
          try {
            const dlRes = await fetch(`${WAHA_URL}/api/files/${sessao_waha}/${keyId}.oga`, {
              headers: { 'X-Api-Key': WAHA_API_KEY },
            });
            if (dlRes.ok) {
              const buf = await dlRes.arrayBuffer();
              fs.writeFileSync(path.join(uploadDir, safeFilename), Buffer.from(buf));
            }
          } catch (e) {}
        }, 500);
      } catch (saveErr) {}
    } else {
      try {
        const uploadDir = path.join(__dirname, 'public', 'uploads', 'audios');
        if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
        const ext = mimeReal === 'audio/webm' ? '.webm' : (mimeReal === 'audio/ogg' ? '.ogg' : '.mp4');
        const safeFilename = `${id}_${Date.now()}${ext}`;
        const filePath = path.join(uploadDir, safeFilename);
        fs.writeFileSync(filePath, audioBuffer);
        localAudioUrl = `/vitacare/uploads/audios/${safeFilename}`;
      } catch (saveErr) {
        console.warn('[Local Audio Save Warning]:', saveErr.message);
      }
    }

    const msgResult = await pool.query(
      `INSERT INTO mensagens (conversa_id, direcao, operador_id, tipo, conteudo, waha_message_id, midia_url, lida)
       VALUES ($1, 'outbound', $2, 'audio', '[Mensagem de Voz]', $3, $4, TRUE)
       RETURNING *`,
      [id, req.user.id, wahaId, localAudioUrl]
    );

    await pool.query(
      `UPDATE conversas_whatsapp 
       SET ultima_mensagem_preview = '[Mensagem de Voz]', ultima_mensagem_at = CURRENT_TIMESTAMP,
           status_atendimento = CASE WHEN status_atendimento = 'triagem' THEN 'em_atendimento' ELSE status_atendimento END,
           atendente_id = COALESCE(atendente_id, $1)
       WHERE id = $2`,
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
app.get(['/portal', '/vitacare/portal'], (req, res) => {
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
      return res.status(401).json({ error: 'Credenciais inválidas ou empresa não localizada.' });
    }

    const usuario = result.rows[0];
    if (!usuario.ativo) {
      return res.status(403).json({ error: 'Acesso do usuário desativado. Contate o suporte da VitaCare.' });
    }

    const match = await bcrypt.compare(senha, usuario.senha_hash);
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
    const result = await pool.query(
      `SELECT u.id, u.nome, u.email, u.cargo_rh, u.telefone_whatsapp, u.ultimo_login_at,
              e.id as empresa_id, e.razao_social, e.nome_fantasia, e.cnpj, e.grau_risco,
              e.telefone_whatsapp as empresa_whatsapp, e.email_contato as empresa_email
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
        email_contato: row.empresa_email
      }
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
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

// --- SOLICITAÇÃO DE AGENDAMENTO DE EXAME PELO RH (ALIMENTA O KANBAN) ---
app.post('/api/portal/solicitar-exame', clienteAuthMiddleware, async (req, res) => {
  const empresaId = req.cliente.empresa_id;
  const { colaborador_id, tipo_exame, data_preferencial, turno_preferencial, observacoes } = req.body;

  if (!tipo_exame) {
    return res.status(400).json({ error: 'Tipo de exame é obrigatório' });
  }

  try {
    let colabNome = 'Novo Colaborador';
    let colabCargo = '';
    if (colaborador_id) {
      const colabRes = await pool.query('SELECT nome, cargo FROM colaboradores WHERE id = $1 AND empresa_id = $2', [colaborador_id, empresaId]);
      if (colabRes.rows.length > 0) {
        colabNome = colabRes.rows[0].nome;
        colabCargo = colabRes.rows[0].cargo || '';
      }
    }

    const empRes = await pool.query('SELECT razao_social, nome_fantasia FROM empresas_clientes WHERE id = $1', [empresaId]);
    const empNome = empRes.rows[0]?.nome_fantasia || empRes.rows[0]?.razao_social || 'Cliente';

    const titulo = `Solicitação ASO ${tipo_exame.toUpperCase()} — ${colabNome} (${empNome})`;
    const descricao = `Solicitação aberta pelo RH (${req.cliente.nome}) via Portal do Cliente.
Colaborador: ${colabNome}
Cargo: ${colabCargo || 'A definir'}
Tipo de Exame: ${tipo_exame}
Data Preferencial: ${data_preferencial || 'A combinar'}
Turno: ${turno_preferencial || 'Manhã'}
Observações RH: ${observacoes || 'Nenhuma'}`;

    const insertRes = await pool.query(
      `INSERT INTO demandas_kanban
       (titulo, descricao, empresa_id, setor, prioridade, status_coluna, tipo_demanda, prazo_limite)
       VALUES ($1, $2, $3, 'agendamento', 'media', 'triagem', 'agendamento_aso', $4)
       RETURNING *`,
      [titulo, descricao, empresaId, data_preferencial || null]
    );

    return res.status(201).json({
      message: 'Solicitação de exame enviada com sucesso para a equipe de agendamento da VitaCare!',
      demanda: insertRes.rows[0]
    });
  } catch (err) {
    console.error('[Solicitar Exame Error]:', err);
    return res.status(500).json({ error: 'Erro ao registrar solicitação de exame' });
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

// Fallback para SPA
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Inicialização
app.listen(PORT, '0.0.0.0', () => {
  console.log(`[VitaCare Central Atendimento] Rodando na porta ${PORT}`);
  console.log(`[Soberano Mode]: Conectado ao PostgreSQL em ${process.env.PGHOST || '127.0.0.1'}:${process.env.PGPORT || '5432'}`);
});
