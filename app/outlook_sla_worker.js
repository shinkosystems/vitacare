/**
 * ==============================================================================
 * [VTC-OUTLOOK-01] MOTOR IMAP/SMTP & WEBMAIL INTEGRADO — VITACARE OCUPACIONAL
 * ==============================================================================
 * Conector 100% real para caixas corporativas via IMAP (993/SSL) + SMTP (465/SSL)
 * com cálculo de SLA em minutos úteis, alertas WAHA e operações de Webmail.
 */

const { ImapFlow } = require('imapflow');
const nodemailer = require('nodemailer');
const { simpleParser } = require('mailparser');

const TZ_OFFSET_MIN = -180; // America/Sao_Paulo (UTC-3)

function normalizeSubject(subj) {
  return String(subj || '')
    .replace(/^(\s*(re|res|enc|fwd|fw|aw|sv)\s*:\s*)+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function parseHm(hm, fallbackH, fallbackM) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hm || '').trim());
  if (!m) return fallbackH * 60 + fallbackM;
  return Math.min(23, parseInt(m[1], 10)) * 60 + Math.min(59, parseInt(m[2], 10));
}

function calcularMinutosUteis(inicioDate, fimDate, horarioInicio = '08:00', horarioFim = '18:00', diasUteisStr = '1,2,3,4,5') {
  const startMs = new Date(inicioDate).getTime();
  const endMs = new Date(fimDate).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return 0;

  const diasSet = new Set(
    String(diasUteisStr || '1,2,3,4,5')
      .split(',')
      .map(s => parseInt(s.trim(), 10))
      .filter(n => !Number.isNaN(n))
  );
  if (diasSet.size === 0) [1, 2, 3, 4, 5].forEach(d => diasSet.add(d));

  const workStartMin = parseHm(horarioInicio, 8, 0);
  const workEndMin = Math.max(workStartMin + 1, parseHm(horarioFim, 18, 0));

  // Converte para "tempo local BRT" deslocando o epoch em -180 min e usando métodos UTC
  const offsetMs = TZ_OFFSET_MIN * 60 * 1000;
  const sLocal = startMs + offsetMs;
  const eLocal = endMs + offsetMs;

  const dayMs = 86400000;
  let curDay = Math.floor(sLocal / dayMs) * dayMs;
  const lastDay = Math.floor(eLocal / dayMs) * dayMs;
  let totalMin = 0;

  // Limite de segurança de 90 dias
  let guard = 0;
  while (curDay <= lastDay && guard < 90) {
    guard++;
    const dow = new Date(curDay).getUTCDay(); // 0=Dom, 1=Seg ... 6=Sab
    if (diasSet.has(dow)) {
      const winStart = curDay + workStartMin * 60000;
      const winEnd = curDay + workEndMin * 60000;
      const effStart = Math.max(sLocal, winStart);
      const effEnd = Math.min(eLocal, winEnd);
      if (effEnd > effStart) {
        totalMin += (effEnd - effStart) / 60000;
      }
    }
    curDay += dayMs;
  }

  return Math.round(totalMin);
}

function resolveCaixaConexao(caixa, cfg, decryptFn) {
  const pass = decryptFn(caixa.imap_password_enc);
  if (!pass) {
    throw new Error(`Senha IMAP não cadastrada para a caixa ${caixa.email}.`);
  }
  const imapHost = (caixa.imap_host || cfg.imap_host || 'imap.email.com.br').trim();
  const imapPort = parseInt(caixa.imap_port || cfg.imap_port || 993, 10);
  const imapTls = cfg.imap_tls !== false;

  const smtpHost = (caixa.smtp_host || cfg.smtp_host || 'smtps.email.com.br').trim();
  const smtpPort = parseInt(caixa.smtp_port || cfg.smtp_port || 465, 10);
  const smtpSecure = smtpPort === 465 ? true : Boolean(cfg.smtp_secure);

  return {
    email: caixa.email,
    nomeExibicao: caixa.nome_exibicao || caixa.email.split('@')[0],
    imap: {
      host: imapHost,
      port: imapPort,
      secure: imapTls,
      auth: { user: caixa.email, pass },
      logger: false,
      connectionTimeout: 12000,
      greetingTimeout: 10000,
      socketTimeout: 25000
    },
    smtp: {
      host: smtpHost,
      port: smtpPort,
      secure: smtpSecure,
      auth: { user: caixa.email, pass },
      connectionTimeout: 12000,
      greetingTimeout: 10000,
      socketTimeout: 20000
    }
  };
}

async function withImapClient(imapOpts, fn) {
  const client = new ImapFlow(imapOpts);
  client.on('error', (err) => {
    console.error('[VTC-IMAP] Client error:', err.message);
  });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    try { await client.logout(); } catch (_) { try { client.close(); } catch (__) {} }
  }
}

async function detectarPastaEnviados(client) {
  const list = await client.list();
  const byFlag = list.find(m => m.specialUse === '\\Sent');
  if (byFlag) return byFlag.path;
  const byName = list.find(m =>
    /^(sent|enviados|itens enviados|sent items|sent messages|inbox\.sent|inbox\.enviados)$/i.test(m.path) ||
    /sent|enviad/i.test(m.name || '')
  );
  return byName ? byName.path : null;
}

async function testarConexaoCaixa(conn) {
  let imapOk = false;
  let smtpOk = false;
  let folders = [];
  let sentFolder = null;
  let errorMsg = '';

  try {
    await withImapClient(conn.imap, async (client) => {
      const list = await client.list();
      folders = list.map(m => ({ path: m.path, name: m.name, specialUse: m.specialUse || null }));
      sentFolder = await detectarPastaEnviados(client);
      imapOk = true;
    });
  } catch (err) {
    errorMsg = `IMAP: ${err.responseText || err.message}`;
  }

  try {
    const transporter = nodemailer.createTransport(conn.smtp);
    await transporter.verify();
    smtpOk = true;
  } catch (err) {
    errorMsg += (errorMsg ? ' | ' : '') + `SMTP: ${err.response || err.message}`;
  }

  return {
    ok: imapOk && smtpOk,
    imapOk,
    smtpOk,
    sentFolder,
    foldersCount: folders.length,
    error: errorMsg || null
  };
}

function extractAddressList(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.map(a => ({
    name: a.name || '',
    address: (a.address || '').toLowerCase()
  })).filter(a => a.address);
}

function isAutomatedSender(email, ownEmail) {
  const e = String(email || '').toLowerCase();
  if (!e || e === String(ownEmail || '').toLowerCase()) return true;
  return /^(no-?reply|nao-?responda|mailer-daemon|postmaster|bounce|notifications?@)/i.test(e);
}

async function listarMensagensImap(conn, { folder = 'INBOX', limit = 30, search = '' } = {}) {
  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 30, 5), 80);
  return withImapClient(conn.imap, async (client) => {
    let targetFolder = folder || 'INBOX';
    const allFolders = await client.list();
    const sentPath = await detectarPastaEnviados(client);
    if (targetFolder === '__SENT__') {
      targetFolder = sentPath || 'Sent';
    }

    const lock = await client.getMailboxLock(targetFolder);
    try {
      const total = client.mailbox.exists || 0;
      if (total === 0) {
        return { folder: targetFolder, sentFolder: sentPath, total: 0, mensagens: [] };
      }

      let uids = [];
      const q = String(search || '').trim();
      if (q) {
        const found = await client.search({
          or: [{ subject: q }, { from: q }, { to: q }, { text: q }]
        }, { uid: true });
        uids = (found || []).slice(-safeLimit).reverse();
      } else {
        const startSeq = Math.max(1, total - safeLimit + 1);
        const range = `${startSeq}:${total}`;
        const list = [];
        for await (const msg of client.fetch(range, { uid: true, envelope: true, flags: true, bodyStructure: true, size: true })) {
          list.push(msg);
        }
        list.sort((a, b) => new Date(b.envelope?.date || 0) - new Date(a.envelope?.date || 0));
        return {
          folder: targetFolder,
          sentFolder: sentPath,
          total,
          folders: allFolders.map(f => ({ path: f.path, name: f.name, specialUse: f.specialUse || null })),
          mensagens: list.map(formatEnvelopeMsg)
        };
      }

      if (!uids.length) {
        return {
          folder: targetFolder,
          sentFolder: sentPath,
          total,
          folders: allFolders.map(f => ({ path: f.path, name: f.name, specialUse: f.specialUse || null })),
          mensagens: []
        };
      }

      const list = [];
      for await (const msg of client.fetch(uids, { uid: true, envelope: true, flags: true, bodyStructure: true, size: true }, { uid: true })) {
        list.push(msg);
      }
      list.sort((a, b) => new Date(b.envelope?.date || 0) - new Date(a.envelope?.date || 0));
      return {
        folder: targetFolder,
        sentFolder: sentPath,
        total,
        folders: allFolders.map(f => ({ path: f.path, name: f.name, specialUse: f.specialUse || null })),
        mensagens: list.map(formatEnvelopeMsg)
      };
    } finally {
      lock.release();
    }
  });
}

function hasAttachmentInStructure(node) {
  if (!node) return false;
  if (node.disposition && String(node.disposition).toLowerCase() === 'attachment') return true;
  if (Array.isArray(node.childNodes)) {
    return node.childNodes.some(hasAttachmentInStructure);
  }
  return false;
}

function formatEnvelopeMsg(msg) {
  const env = msg.envelope || {};
  const flags = msg.flags ? Array.from(msg.flags) : [];
  const fromList = extractAddressList(env.from);
  const toList = extractAddressList(env.to);
  return {
    uid: msg.uid,
    message_id: env.messageId || `uid-${msg.uid}`,
    in_reply_to: env.inReplyTo || null,
    subject: env.subject || '(Sem assunto)',
    from: fromList[0] || { name: '', address: '' },
    to: toList,
    date: env.date ? new Date(env.date).toISOString() : null,
    seen: flags.includes('\\Seen'),
    answered: flags.includes('\\Answered'),
    flagged: flags.includes('\\Flagged'),
    has_attachments: hasAttachmentInStructure(msg.bodyStructure),
    size: msg.size || 0
  };
}

async function lerMensagemImap(conn, { folder = 'INBOX', uid }) {
  const numUid = parseInt(uid, 10);
  if (!numUid || numUid <= 0) throw new Error('UID da mensagem inválido.');

  return withImapClient(conn.imap, async (client) => {
    let targetFolder = folder || 'INBOX';
    if (targetFolder === '__SENT__') {
      targetFolder = (await detectarPastaEnviados(client)) || 'Sent';
    }
    const lock = await client.getMailboxLock(targetFolder);
    try {
      const msg = await client.fetchOne(numUid, { uid: true, flags: true, envelope: true, source: true }, { uid: true });
      if (!msg || !msg.source) throw new Error('Mensagem não encontrada nesta pasta.');

      const parsed = await simpleParser(msg.source);

      // Marca como lida se ainda não estiver
      if (msg.flags && !msg.flags.has('\\Seen')) {
        try { await client.messageFlagsAdd(numUid, ['\\Seen'], { uid: true }); } catch (_) {}
      }

      const attachments = (parsed.attachments || []).map((att, idx) => ({
        index: idx,
        filename: att.filename || `anexo-${idx + 1}`,
        contentType: att.contentType || 'application/octet-stream',
        size: att.size || (att.content ? att.content.length : 0)
      }));

      return {
        uid: msg.uid,
        folder: targetFolder,
        message_id: parsed.messageId || msg.envelope?.messageId || `uid-${msg.uid}`,
        in_reply_to: parsed.inReplyTo || msg.envelope?.inReplyTo || null,
        references: Array.isArray(parsed.references) ? parsed.references : (parsed.references ? [parsed.references] : []),
        subject: parsed.subject || msg.envelope?.subject || '(Sem assunto)',
        from: parsed.from?.value?.[0] || extractAddressList(msg.envelope?.from)[0] || { name: '', address: '' },
        to: parsed.to?.value || extractAddressList(msg.envelope?.to),
        cc: parsed.cc?.value || extractAddressList(msg.envelope?.cc),
        replyTo: parsed.replyTo?.value?.[0] || null,
        date: (parsed.date || msg.envelope?.date || new Date()).toISOString(),
        seen: true,
        answered: msg.flags ? msg.flags.has('\\Answered') : false,
        text: parsed.text || '',
        html: typeof parsed.html === 'string' ? parsed.html : '',
        attachments
      };
    } finally {
      lock.release();
    }
  });
}

async function baixarAnexoImap(conn, { folder = 'INBOX', uid, index = 0 }) {
  const numUid = parseInt(uid, 10);
  const attIdx = parseInt(index, 10) || 0;
  return withImapClient(conn.imap, async (client) => {
    let targetFolder = folder || 'INBOX';
    if (targetFolder === '__SENT__') {
      targetFolder = (await detectarPastaEnviados(client)) || 'Sent';
    }
    const lock = await client.getMailboxLock(targetFolder);
    try {
      const msg = await client.fetchOne(numUid, { source: true }, { uid: true });
      if (!msg || !msg.source) throw new Error('Mensagem não encontrada.');
      const parsed = await simpleParser(msg.source);
      const att = (parsed.attachments || [])[attIdx];
      if (!att) throw new Error('Anexo não encontrado.');
      return {
        filename: att.filename || `anexo-${attIdx + 1}`,
        contentType: att.contentType || 'application/octet-stream',
        content: att.content
      };
    } finally {
      lock.release();
    }
  });
}

async function enviarEmailSmtp(conn, { to, cc, subject, text, html, inReplyTo, references, replyFolder, replyUid, operatorName }) {
  if (!to || !String(to).trim()) throw new Error('Destinatário (Para) é obrigatório.');
  if (!subject || !String(subject).trim()) throw new Error('Assunto é obrigatório.');
  if ((!text || !String(text).trim()) && (!html || !String(html).trim())) {
    throw new Error('Conteúdo da mensagem é obrigatório.');
  }

  const fromHeader = conn.nomeExibicao
    ? `"${conn.nomeExibicao.replace(/"/g, '')}" <${conn.email}>`
    : conn.email;

  const mailOptions = {
    from: fromHeader,
    to: String(to).trim(),
    cc: cc && String(cc).trim() ? String(cc).trim() : undefined,
    subject: String(subject).trim(),
    text: text || undefined,
    html: html || undefined,
    inReplyTo: inReplyTo || undefined,
    references: references || undefined,
    headers: operatorName ? { 'X-VitaCare-Operador': operatorName } : undefined
  };

  // Gera o RFC822 bruto para podermos gravar na pasta Sent via IMAP também
  const MailComposer = require('nodemailer/lib/mail-composer');
  const rawMessage = await new MailComposer(mailOptions).compile().build();

  const transporter = nodemailer.createTransport(conn.smtp);
  const info = await transporter.sendMail(mailOptions);

  // Sincroniza na pasta Enviados do servidor IMAP + marca original como \Answered
  try {
    await withImapClient(conn.imap, async (client) => {
      const sentPath = await detectarPastaEnviados(client);
      if (sentPath) {
        await client.append(sentPath, rawMessage, ['\\Seen']);
      }
      if (replyUid && parseInt(replyUid, 10) > 0) {
        const folder = replyFolder && replyFolder !== '__SENT__' ? replyFolder : 'INBOX';
        const lock = await client.getMailboxLock(folder);
        try {
          await client.messageFlagsAdd(parseInt(replyUid, 10), ['\\Answered', '\\Seen'], { uid: true });
        } finally {
          lock.release();
        }
      }
    });
  } catch (syncErr) {
    console.warn('[VTC-WEBMAIL] E-mail enviado via SMTP, mas falha ao sincronizar pasta Sent/Answered:', syncErr.message);
  }

  return {
    ok: true,
    messageId: info.messageId,
    accepted: info.accepted || [],
    rejected: info.rejected || []
  };
}

async function enviarAlertaWaha(wahaUrl, wahaApiKey, telefone, texto) {
  if (!telefone) return false;
  const digits = String(telefone).replace(/\D/g, '');
  if (digits.length < 10) return false;
  const chatId = `${digits}@c.us`;
  const headers = { 'Content-Type': 'application/json' };
  if (wahaApiKey) headers['X-Api-Key'] = wahaApiKey;

  // Tenta nas sessões ativas do WAHA da VitaCare
  const sessoes = ['sessao_comercial', 'sessao_agendamento', 'sessao_tecnico', 'default'];
  for (const session of sessoes) {
    try {
      const resp = await fetch(`${wahaUrl}/api/sendText`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ session, chatId, text: texto })
      });
      if (resp.ok) return true;
    } catch (_) {}
  }
  return false;
}

async function executarVarreduraOutlook(pool, decryptFn, opts = {}) {
  const cfgRes = await pool.query('SELECT * FROM outlook_config WHERE id = 1');
  const cfg = cfgRes.rows[0];
  if (!cfg) {
    return { executada: false, motivo: 'Configuração de e-mail não encontrada.' };
  }

  const caixasRes = await pool.query(`
    SELECT c.*,
      COALESCE(
        (SELECT json_agg(json_build_object('id', o.id, 'nome', o.nome, 'email', o.email, 'whatsapp', o.whatsapp, 'papel', co.papel) ORDER BY CASE WHEN co.papel = 'titular' THEN 0 ELSE 1 END, o.nome)
         FROM outlook_caixa_operadores co
         JOIN operadores o ON o.id = co.operador_id
         WHERE co.caixa_id = c.id),
        '[]'::json
      ) AS operadores
    FROM outlook_caixas c
    WHERE c.ativo = true
    ORDER BY c.setor, c.email
  `);

  const caixas = caixasRes.rows.filter(c => Boolean(c.imap_password_enc));
  if (!caixas.length) {
    return {
      executada: false,
      motivo: 'Nenhuma caixa postal ativa possui senha IMAP cadastrada. Cadastre a senha nas caixas monitoradas.'
    };
  }

  const sinceDate = new Date(Date.now() - 14 * 86400000);
  let caixasProcessadas = 0;
  let eventosAtualizados = 0;
  let alertasEnviados = 0;
  const erros = [];

  for (const caixa of caixas) {
    try {
      const conn = resolveCaixaConexao(caixa, cfg, decryptFn);
      const { inbound, sent } = await withImapClient(conn.imap, async (client) => {
        const sentPath = await detectarPastaEnviados(client);
        const inboundList = [];
        const sentList = [];

        // 1. Ler INBOX (últimos 14 dias, até 50 mensagens mais recentes)
        const inboxLock = await client.getMailboxLock('INBOX');
        try {
          const uids = await client.search({ since: sinceDate }, { uid: true });
          const recentUids = (uids || []).slice(-50);
          if (recentUids.length) {
            for await (const msg of client.fetch(recentUids, { uid: true, envelope: true, flags: true }, { uid: true })) {
              const env = msg.envelope || {};
              const from = extractAddressList(env.from)[0];
              if (!from || isAutomatedSender(from.address, caixa.email)) continue;
              inboundList.push({
                uid: msg.uid,
                messageId: env.messageId || `imap-${caixa.id}-${msg.uid}`,
                subject: env.subject || '(Sem assunto)',
                normSubject: normalizeSubject(env.subject),
                fromName: from.name || from.address,
                fromEmail: from.address,
                date: env.date ? new Date(env.date) : new Date(),
                answered: msg.flags ? msg.flags.has('\\Answered') : false
              });
            }
          }
        } finally {
          inboxLock.release();
        }

        // 2. Ler Enviados (últimos 14 dias, até 80 mensagens) para cruzar respostas reais
        if (sentPath) {
          const sentLock = await client.getMailboxLock(sentPath);
          try {
            const uids = await client.search({ since: sinceDate }, { uid: true });
            const recentUids = (uids || []).slice(-80);
            if (recentUids.length) {
              for await (const msg of client.fetch(recentUids, { uid: true, envelope: true }, { uid: true })) {
                const env = msg.envelope || {};
                const toAddrs = extractAddressList(env.to).concat(extractAddressList(env.cc)).map(a => a.address);
                sentList.push({
                  messageId: env.messageId || '',
                  inReplyTo: env.inReplyTo || '',
                  normSubject: normalizeSubject(env.subject),
                  toAddrs,
                  date: env.date ? new Date(env.date) : new Date()
                });
              }
            }
          } finally {
            sentLock.release();
          }
        }

        return { inbound: inboundList, sent: sentList };
      });

      const agora = new Date();
      const slaAlvo = parseInt(caixa.sla_minutos || 120, 10);
      const responsaveisNomes = (caixa.operadores || []).map(o => o.nome).join(', ');

      for (const item of inbound) {
        // Procura primeira resposta real na pasta Enviados
        const matchingReplies = sent
          .filter(s => s.date >= item.date)
          .filter(s => {
            if (s.inReplyTo && item.messageId && s.inReplyTo === item.messageId) return true;
            if (item.normSubject && s.normSubject === item.normSubject && s.toAddrs.includes(item.fromEmail)) return true;
            return false;
          })
          .sort((a, b) => a.date - b.date);

        const reply = matchingReplies[0] || null;
        const respondidoEm = reply ? reply.date : null;
        const tempoMin = calcularMinutosUteis(
          item.date,
          respondidoEm || agora,
          cfg.horario_inicio,
          cfg.horario_fim,
          cfg.dias_uteis
        );

        let statusSla = 'aguardando';
        if (respondidoEm) {
          statusSla = tempoMin <= slaAlvo ? 'respondido_no_prazo' : 'respondido_com_atraso';
        } else if (item.answered) {
          statusSla = tempoMin <= slaAlvo ? 'respondido_no_prazo' : 'respondido_com_atraso';
        } else if (tempoMin > slaAlvo) {
          statusSla = 'estourado';
        }

        const convKey = String(item.messageId || `imap-${caixa.id}-${item.uid}`).slice(0, 250);
        const upsertRes = await pool.query(`
          INSERT INTO outlook_sla_eventos (
            caixa_id, conversation_id, message_id, assunto, remetente_nome, remetente_email,
            recebido_em, respondido_em, sla_minutos_alvo, tempo_resposta_minutos, status_sla, updated_at
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())
          ON CONFLICT (caixa_id, conversation_id) DO UPDATE SET
            respondido_em = COALESCE(EXCLUDED.respondido_em, outlook_sla_eventos.respondido_em),
            tempo_resposta_minutos = EXCLUDED.tempo_resposta_minutos,
            status_sla = EXCLUDED.status_sla,
            updated_at = NOW()
          RETURNING id, alerta_waha_enviado_em
        `, [
          caixa.id,
          convKey,
          convKey,
          item.subject.slice(0, 300),
          item.fromName.slice(0, 200),
          item.fromEmail.slice(0, 200),
          item.date,
          respondidoEm,
          slaAlvo,
          tempoMin,
          statusSla
        ]);

        eventosAtualizados++;

        // Disparo de alerta WAHA quando estoura SLA (apenas uma vez por e-mail e se houver telefone de alerta)
        const evRow = upsertRes.rows[0];
        if (statusSla === 'estourado' && evRow && !evRow.alerta_waha_enviado_em && opts.wahaUrl && cfg.whatsapp_alerta) {
          const msgWaha = [
            `⚠️ *ALERTA DE SLA DE E-MAIL — VITACARE*`,
            `📬 *Caixa:* ${caixa.email} (${caixa.setor})`,
            responsaveisNomes ? `👤 *Responsável(is):* ${responsaveisNomes}` : null,
            `✉️ *De:* ${item.fromName} <${item.fromEmail}>`,
            `📝 *Assunto:* ${item.subject.slice(0, 120)}`,
            `⏱️ *Tempo decorrido:* ${tempoMin} min úteis (SLA alvo: ${slaAlvo} min)`
          ].filter(Boolean).join('\n');

          const sentOk = await enviarAlertaWaha(opts.wahaUrl, opts.wahaApiKey, cfg.whatsapp_alerta, msgWaha);
          if (sentOk) {
            await pool.query('UPDATE outlook_sla_eventos SET alerta_waha_enviado_em = NOW() WHERE id = $1', [evRow.id]);
            alertasEnviados++;
          }
        }
      }

      await pool.query(
        'UPDATE outlook_caixas SET ultimo_sync_em = NOW(), ultimo_status_ok = true, ultimo_erro = NULL WHERE id = $1',
        [caixa.id]
      );
      caixasProcessadas++;
    } catch (err) {
      const msg = (err.responseText || err.message || 'Erro IMAP').slice(0, 300);
      erros.push({ email: caixa.email, erro: msg });
      await pool.query(
        'UPDATE outlook_caixas SET ultimo_status_ok = false, ultimo_erro = $2 WHERE id = $1',
        [caixa.id, msg]
      ).catch(() => {});
    }
  }

  await pool.query('UPDATE outlook_config SET ultima_varredura_em = NOW(), updated_at = NOW() WHERE id = 1').catch(() => {});

  return {
    executada: true,
    caixas_processadas: caixasProcessadas,
    total_caixas: caixas.length,
    eventos_atualizados: eventosAtualizados,
    alertas_enviados: alertasEnviados,
    erros
  };
}

module.exports = {
  calcularMinutosUteis,
  resolveCaixaConexao,
  testarConexaoCaixa,
  listarMensagensImap,
  lerMensagemImap,
  baixarAnexoImap,
  enviarEmailSmtp,
  executarVarreduraOutlook
};
