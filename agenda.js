// =====================================
// INTEGRAÇÃO COM A AGENDA DE AVALIAÇÃO FÍSICA (Planeta Corpo — Supabase)
// =====================================
const AGENDA_SUPABASE_URL = process.env.AGENDA_SUPABASE_URL;
const AGENDA_ANON_KEY = process.env.AGENDA_ANON_KEY;
const AGENDA_LOGIN_NOME = process.env.AGENDA_LOGIN_NOME;
const AGENDA_LOGIN_SENHA = process.env.AGENDA_LOGIN_SENHA;

// =====================================
// CORTE PARA O GYMFIT
// =====================================
// A avaliação física está sendo absorvida pelo GymFit (portal do aluno). A chave do corte vive no GymFit
// (avaliacao_config.portal_ativo) e o Chatboot só pergunta: desligada = tudo como sempre foi (Agenda); ligada = as
// leituras e gravações abaixo vão para o GymFit, com as MESMAS formas de resposta, então o resto do chatbot não muda.
// Fica na memória por 1 minuto; se o GymFit não responder, vale o último valor conhecido (começa em "Agenda").
// O que ainda é da Agenda mesmo depois do corte: MQV (respostas e link), bioimpedância e o cadastro do aluno (clients) que o MQV usa.
const { gymfitRequest, GymfitNaoEncontrado } = require('./gymfit');
// Dois cortes independentes, lidos da mesma resposta: no_gymfit (agenda) e mqv_no_gymfit (MQV, ligado depois da cópia do MQV).
let corteAvaliacao = { valor: false, mqv: false, ate: 0 };
async function lerCorteAvaliacao() {
    if (Date.now() < corteAvaliacao.ate) return corteAvaliacao;
    try {
        const r = await gymfitRequest('GET', '/integrations/chatbot/avaliacao/config');
        corteAvaliacao = { valor: r?.no_gymfit === true, mqv: r?.mqv_no_gymfit === true, ate: Date.now() + 60 * 1000 };
    } catch (_) {
        corteAvaliacao = { ...corteAvaliacao, ate: Date.now() + 15 * 1000 };
    }
    return corteAvaliacao;
}
async function avaliacaoNoGymfit() {
    return (await lerCorteAvaliacao()).valor;
}
// MQV no GymFit: o aluno responde pelo link do GymFit e a cobrança lê de lá. Desligado, tudo segue como era (Agenda).
async function mqvNoGymfit() {
    return (await lerCorteAvaliacao()).mqv;
}
const PREFIXO_GYMFIT_AVALIACAO = '/integrations/chatbot/avaliacao';

// Resolve o e-mail interno da conta a partir do "nome" de login (Supabase
// Auth exige e-mail, mas esse sistema loga por nome — confirmado ao vivo:
// find_user_email_by_name devolve a string do e-mail direto, sem wrapper)
// e autentica na sequência. Chamado do zero a cada varredura (a varredura
// roda no máximo 1x/dia + cliques manuais — bem mais espaçado que o TTL de
// ~1h do token — então não vale a complexidade de cachear/renovar via
// refresh_token; login novo a cada chamada é mais simples e igualmente barato).
async function agendaLogin() {
    if (!AGENDA_SUPABASE_URL || !AGENDA_ANON_KEY || !AGENDA_LOGIN_NOME || !AGENDA_LOGIN_SENHA) {
        throw new Error('Integração Agenda de Avaliação não configurada (faltam variáveis de ambiente AGENDA_*).');
    }

    const resEmail = await fetch(`${AGENDA_SUPABASE_URL}/rest/v1/rpc/find_user_email_by_name`, {
        method: 'POST',
        headers: { apikey: AGENDA_ANON_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ _name: AGENDA_LOGIN_NOME })
    });
    if (!resEmail.ok) throw new Error(`Falha ao resolver e-mail da conta ${AGENDA_LOGIN_NOME} (HTTP ${resEmail.status}).`);
    const email = await resEmail.json();
    if (!email || typeof email !== 'string') throw new Error(`Não foi possível resolver o e-mail da conta ${AGENDA_LOGIN_NOME}.`);

    const resLogin = await fetch(`${AGENDA_SUPABASE_URL}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: { apikey: AGENDA_ANON_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: AGENDA_LOGIN_SENHA })
    });
    if (!resLogin.ok) throw new Error(`Falha no login da Agenda de Avaliação (HTTP ${resLogin.status}).`);
    const dados = await resLogin.json();
    if (!dados.access_token) throw new Error('Login na Agenda de Avaliação não retornou access_token.');
    return dados.access_token;
}

// Busca as avaliações agendadas de um dia (padrão: hoje, fuso America/Sao_Paulo,
// status "agendado,confirmado" — os únicos que ainda fazem sentido confirmar).
async function buscarAgendaDoDia({ date, status } = {}) {
    if (await avaliacaoNoGymfit()) {
        const q = new URLSearchParams();
        if (date) q.set('date', date);
        if (status) q.set('status', status);
        return gymfitRequest('GET', `${PREFIXO_GYMFIT_AVALIACAO}/dia?${q}`);
    }
    const accessToken = await agendaLogin();
    const url = new URL(`${AGENDA_SUPABASE_URL}/functions/v1/chatbot-agenda-do-dia`);
    if (date) url.searchParams.set('date', date);
    if (status) url.searchParams.set('status', status);
    const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (!res.ok) {
        let mensagem = `Falha ao buscar agenda do dia (HTTP ${res.status}).`;
        try {
            const corpo = await res.json();
            if (corpo?.message) mensagem = corpo.message;
        } catch (_) {}
        throw new Error(mensagem);
    }
    return res.json();
}

// Muda o status de UM agendamento direto na tabela appointments (PostgREST)
// — a conta do robô é admin na Agenda (enxerga a agenda de todos os
// professores na função de leitura acima, o que só admin consegue), e a
// política "Admins full access appointments" já libera o UPDATE; updated_at
// é atualizado sozinho por trigger do lado de lá. Só mexe em quem ainda está
// "agendado" ou "confirmado": um agendamento já realizado/cancelado/faltou
// nunca é sobrescrito por uma resposta atrasada do aluno. Devolve a linha
// atualizada, ou null quando nada bateu (status já mudou, id sumiu, ou a
// conta perdeu a permissão — o RLS não dá erro, só não atualiza nada).
async function atualizarStatusAgendamento(appointmentId, novoStatus) {
    if (await avaliacaoNoGymfit()) {
        // mesma regra: só muda quem ainda está agendado/confirmado; null quando nada bateu
        const r = await gymfitRequest('POST', `${PREFIXO_GYMFIT_AVALIACAO}/agendamentos/${encodeURIComponent(appointmentId)}/status`, { status: novoStatus });
        return r?.atualizado ? r.agendamento : null;
    }
    const accessToken = await agendaLogin();
    const url = new URL(`${AGENDA_SUPABASE_URL}/rest/v1/appointments`);
    url.searchParams.set('id', `eq.${appointmentId}`);
    url.searchParams.set('status', 'in.(agendado,confirmado)');
    const res = await fetch(url, {
        method: 'PATCH',
        headers: {
            apikey: AGENDA_ANON_KEY,
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
        },
        body: JSON.stringify({ status: novoStatus }),
    });
    if (!res.ok) {
        let mensagem = `Falha ao atualizar o agendamento na Agenda (HTTP ${res.status}).`;
        try {
            const corpo = await res.json();
            if (corpo?.message) mensagem = corpo.message;
        } catch (_) {}
        throw new Error(mensagem);
    }
    const linhas = await res.json();
    return Array.isArray(linhas) && linhas.length > 0 ? linhas[0] : null;
}

// GET simples no PostgREST da Agenda com o token de quem chama — usado pela
// cobrança do MQV, que faz duas leituras seguidas e reaproveita um login só.
async function agendaGet(accessToken, tabela, params) {
    const url = new URL(`${AGENDA_SUPABASE_URL}/rest/v1/${tabela}`);
    Object.entries(params).forEach(([chave, valor]) => url.searchParams.set(chave, valor));
    const res = await fetch(url, { headers: { apikey: AGENDA_ANON_KEY, Authorization: `Bearer ${accessToken}` } });
    if (!res.ok) {
        let mensagem = `Falha ao ler ${tabela} na Agenda (HTTP ${res.status}).`;
        try {
            const corpo = await res.json();
            if (corpo?.message) mensagem = corpo.message;
        } catch (_) {}
        throw new Error(mensagem);
    }
    return res.json();
}

// MQVs respondidos desde `desdeIso`, com a matrícula e o WhatsApp do
// cadastro da Avaliação Física (clients) de cada um — o MQV é ligado a esse
// cadastro, não ao aluno da agenda (profiles); quem chama cruza os dois pela
// matrícula/WhatsApp, igual a própria Agenda faz (src/lib/agenda-match.ts).
async function buscarMQVsRecentes(desdeIso, accessToken = null) {
    if (await mqvNoGymfit()) {
        const r = await gymfitRequest('GET', `${PREFIXO_GYMFIT_AVALIACAO}/mqvs?desde=${encodeURIComponent(desdeIso)}`);
        return (r?.mqvs || []).map(m => ({ created_at: m.created_at, matricula: m.matricula ?? null, whatsapp: m.whatsapp ?? null }));
    }
    const token = accessToken || await agendaLogin();
    const linhas = await agendaGet(token, 'mqv_responses', {
        select: 'created_at,client:clients(pacto_matricula,whatsapp)',
        created_at: `gte.${desdeIso}`,
        order: 'created_at.desc',
        limit: '2000',
    });
    return (linhas || []).map(r => ({
        created_at: r.created_at,
        matricula: r.client?.pacto_matricula ?? null,
        whatsapp: r.client?.whatsapp ?? null,
    }));
}

// Status/data/hora ATUAIS de alguns agendamentos — a lista local só é
// atualizada de hora em hora, e um cancelamento/remarcação feito na Agenda
// nesse meio tempo não pode receber cobrança.
async function buscarAgendamentosPorIds(ids, accessToken = null) {
    if (!ids.length) return [];
    if (await avaliacaoNoGymfit()) {
        const r = await gymfitRequest('GET', `${PREFIXO_GYMFIT_AVALIACAO}/agendamentos?ids=${ids.map(encodeURIComponent).join(',')}`);
        return r?.agendamentos || [];
    }
    const token = accessToken || await agendaLogin();
    return agendaGet(token, 'appointments', { select: 'id,status,date,time', id: `in.(${ids.join(',')})` });
}

const semZerosMatricula = (v) => String(v ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');

// Garante que o aluno tem cadastro na Agenda (login = primeiro nome + matrícula
// como senha, igual ao "Novo Aluno" da tela Alunos) e no cadastro da Avaliação
// Física (clients — é por ele que o link do MQV acha o aluno pela matrícula).
// Quem já existe (mesma matrícula, com ou sem zeros à esquerda) nunca é
// recriado. `matricula` é a MESMA string que vai na mensagem pro aluno: é a
// senha dele. Devolve { criado, userId }; erro de rede/permissão sobe pro
// chamador decidir (aluno sem cadastro não consegue entrar).
async function garantirAlunoNaAgenda({ primeiroNome, nomeCompleto, matricula, whatsapp, nascimento }) {
    const matriculaDigitos = String(matricula ?? '').replace(/\D/g, '');
    const chave = semZerosMatricula(matriculaDigitos);
    if (!chave) throw new Error('Matrícula inválida para cadastrar na Agenda.');
    const token = await agendaLogin();

    const existentes = await agendaGet(token, 'profiles', {
        select: 'user_id,name,matricula',
        matricula: `ilike.*${chave}`,
        limit: '20',
    });
    const jaTem = (existentes || []).find(p => semZerosMatricula(p.matricula) === chave);

    let userId = jaTem?.user_id ?? null;
    let criado = false;
    if (!jaTem) {
        if (!primeiroNome) throw new Error('Sem nome do aluno para cadastrar na Agenda.');
        const res = await fetch(`${AGENDA_SUPABASE_URL}/functions/v1/admin-create-user`, {
            method: 'POST',
            headers: { apikey: AGENDA_ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: primeiroNome, password: matriculaDigitos, role: 'aluno', matricula: matriculaDigitos, whatsapp: whatsapp || null }),
        });
        const corpo = await res.json().catch(() => ({}));
        const resultado = corpo?.results?.[0];
        if (!res.ok || corpo?.error || !resultado?.success) {
            throw new Error(corpo?.error || resultado?.error || `Falha ao cadastrar o aluno na Agenda (HTTP ${res.status}).`);
        }
        userId = resultado.user_id ?? null;
        criado = true;
    }

    // Cadastro da Avaliação Física (MQV): cria só se não existir — nunca
    // sobrescreve um cadastro que a equipe já preencheu. Falha aqui não
    // impede o aluno de agendar, então não derruba o cadastro acima.
    try {
        const clientes = await agendaGet(token, 'clients', { select: 'id,pacto_matricula', pacto_matricula: `ilike.*${chave}`, limit: '20' });
        if (!(clientes || []).some(c => semZerosMatricula(c.pacto_matricula) === chave)) {
            const url = new URL(`${AGENDA_SUPABASE_URL}/rest/v1/clients`);
            const resCli = await fetch(url, {
                method: 'POST',
                headers: { apikey: AGENDA_ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
                body: JSON.stringify({
                    full_name: nomeCompleto || primeiroNome,
                    birth_date: nascimento || null,
                    whatsapp: whatsapp || null,
                    pacto_matricula: String(matricula).padStart(6, '0'),
                }),
            });
            if (!resCli.ok) console.error(`⚠️ Agenda: aluno cadastrado mas o cadastro da Avaliação Física (MQV) falhou (HTTP ${resCli.status}).`);
        }
    } catch (e) {
        console.error('⚠️ Agenda: falha ao garantir o cadastro da Avaliação Física (MQV):', e.message);
    }
    // nomeLogin/matriculaLogin = o que o aluno precisa digitar na Agenda: pro
    // cadastro que já existia, o que está gravado lá; pro novo, o que acabou de
    // ser gravado.
    return {
        criado,
        userId,
        nomeLogin: jaTem?.name?.trim() || primeiroNome,
        matriculaLogin: jaTem ? String(jaTem.matricula).replace(/\D/g, '') : matriculaDigitos,
    };
}

// Situação do aluno na Agenda pela matrícula (só leitura), pra IA responder sem enrolar: se já tem cadastro (login = primeiro nome + matrícula), a próxima
// avaliação agendada/confirmada (com professor) e a última realizada. Cadastro duplicado (mesma matrícula) conta junto.
async function consultarAlunoNaAgenda(matricula) {
    const chave = semZerosMatricula(matricula);
    if (!chave) return null;
    if (await avaliacaoNoGymfit()) {
        // sem cadastro à parte: o aluno entra no portal do GymFit com matrícula e CPF (noPortal avisa quem monta o texto da IA)
        try {
            const r = await gymfitRequest('GET', `/integrations/chatbot/alunos/${encodeURIComponent(chave)}/avaliacao`);
            return { cadastrado: true, noPortal: true, nomeLogin: null, proxima: r?.proxima || null, ultimaRealizada: r?.ultima_realizada || null };
        } catch (e) {
            if (e instanceof GymfitNaoEncontrado) return null;
            throw e;
        }
    }
    const token = await agendaLogin();
    const perfis = (await agendaGet(token, 'profiles', { select: 'user_id,name,matricula', matricula: `ilike.*${chave}`, limit: '20' }))
        .filter(p => semZerosMatricula(p.matricula) === chave);
    if (!perfis.length) return { cadastrado: false, nomeLogin: null, proxima: null, ultimaRealizada: null };
    const ids = perfis.map(p => p.user_id);
    const ags = await agendaGet(token, 'appointments', { select: 'date,time,status,professor_id', student_id: `in.(${ids.join(',')})`, order: 'date.desc,time.desc', limit: '30' });
    const hoje = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10); // data de Brasília
    const futuras = ags.filter(a => ['agendado', 'confirmado'].includes(a.status) && a.date >= hoje).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
    const realizada = ags.find(a => a.status === 'realizado') || null;
    const profIds = [...new Set([futuras[0]?.professor_id, realizada?.professor_id].filter(Boolean))];
    const profs = profIds.length ? await agendaGet(token, 'profiles', { select: 'user_id,name', user_id: `in.(${profIds.join(',')})` }) : [];
    const nomeProf = (id) => profs.find(p => p.user_id === id)?.name || null;
    const fmt = (a) => a && { data: a.date, hora: String(a.time).slice(0, 5), status: a.status, professor: nomeProf(a.professor_id) };
    return { cadastrado: true, nomeLogin: perfis[0].name, proxima: fmt(futuras[0]), ultimaRealizada: fmt(realizada) };
}

// Print da bioimpedância (Fitdays) mandado pelo aluno no WhatsApp: grava no bucket privado "bioimpedancia" da Agenda e
// registra para a próxima avaliação física do aluno (a IA lê o print quando o professor abre a Nova Avaliação).
// O aluno é achado pelo WhatsApp do cadastro da Avaliação Física. Devolve { nome } ou null se nenhum cadastro tem o número
// (aí o arquivo enviado é apagado). Erro com a mensagem da Agenda (ex.: limite de 5 prints por dia).
const EXTENSAO_IMAGEM = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
async function enviarBioimpedanciaParaAgenda({ telefone, buffer, mimeType }) {
    const ext = EXTENSAO_IMAGEM[mimeType];
    if (!ext) throw new Error(`Formato de imagem não aceito (${mimeType}).`);
    const token = await agendaLogin();
    const caminho = `whatsapp/${String(telefone).replace(/\D/g, '')}/${Date.now()}.${ext}`;
    const cabecalhos = { apikey: AGENDA_ANON_KEY, Authorization: `Bearer ${token}` };

    const resUp = await fetch(`${AGENDA_SUPABASE_URL}/storage/v1/object/bioimpedancia/${caminho}`, {
        method: 'POST',
        headers: { ...cabecalhos, 'Content-Type': mimeType, 'x-upsert': 'false' },
        body: buffer,
    });
    if (!resUp.ok) throw new Error(`Falha ao gravar o print na Agenda (HTTP ${resUp.status}): ${(await resUp.text()).slice(0, 200)}`);

    const resRpc = await fetch(`${AGENDA_SUPABASE_URL}/rest/v1/rpc/chatboot_registrar_bioimpedancia`, {
        method: 'POST',
        headers: { ...cabecalhos, 'Content-Type': 'application/json' },
        body: JSON.stringify({ _whatsapp: String(telefone), _imagem_path: caminho }),
    });
    const corpo = await resRpc.json().catch(() => null);
    if (!resRpc.ok || !corpo) {
        // sem cadastro (null) ou recusado: o print não fica guardado à toa
        await fetch(`${AGENDA_SUPABASE_URL}/storage/v1/object/bioimpedancia/${caminho}`, { method: 'DELETE', headers: cabecalhos }).catch(() => {});
        if (!resRpc.ok) throw new Error(corpo?.message || `Falha ao registrar a bioimpedância na Agenda (HTTP ${resRpc.status}).`);
        return null;
    }
    return { nome: corpo.nome || null };
}

// O aluno com esse WhatsApp tem avaliação física hoje (não cancelada)? Pergunta à Agenda (chatboot_tem_avaliacao_hoje).
async function temAvaliacaoHojeNaAgenda(telefone) {
    if (await avaliacaoNoGymfit()) {
        const r = await gymfitRequest('GET', `${PREFIXO_GYMFIT_AVALIACAO}/tem-hoje?telefone=${encodeURIComponent(String(telefone))}`);
        return r?.tem === true;
    }
    const token = await agendaLogin();
    const res = await fetch(`${AGENDA_SUPABASE_URL}/rest/v1/rpc/chatboot_tem_avaliacao_hoje`, {
        method: 'POST',
        headers: { apikey: AGENDA_ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ _whatsapp: String(telefone) }),
    });
    const corpo = await res.json().catch(() => null);
    if (!res.ok) throw new Error(corpo?.message || `Falha ao consultar a agenda do dia (HTTP ${res.status}).`);
    return corpo === true;
}

module.exports = { avaliacaoNoGymfit, mqvNoGymfit, consultarAlunoNaAgenda, agendaLogin, buscarAgendaDoDia, atualizarStatusAgendamento, buscarMQVsRecentes, buscarAgendamentosPorIds, garantirAlunoNaAgenda, enviarBioimpedanciaParaAgenda, temAvaliacaoHojeNaAgenda };
