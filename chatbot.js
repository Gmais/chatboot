// =====================================

// PATCH (deve rodar ANTES de qualquer require do whatsapp-web.js)

// Ignora erro "already exists" ao registrar funções do Puppeteer.

// Ocorre quando whatsapp-web.js reexpõe os mesmos bindings (ex: onAddMessageEvent,
// onAuthAppStateChangedEvent) durante reinicializações internas do Store.
//
// Já tentamos duas variações "mais espertas" disso (upsert viaconfiro
// removeExposedFunction) — uma causou crash loop, outra quebrou o pareamento
// (celular linkava mas o robô nunca recebia o evento). Esta é a versão
// ORIGINAL, simples, que comprovadamente funcionou (conectou e trocou
// mensagens de verdade). Fica como está — não mexer sem motivo forte.
// =====================================
try {
    const wwebPup = require('./node_modules/whatsapp-web.js/src/util/Puppeteer');
    const _orig = wwebPup.exposeFunctionIfAbsent;
    wwebPup.exposeFunctionIfAbsent = async (page, name, func) => {
        try {
            await _orig(page, name, func);
        } catch (e) {
            if (!e.message || !e.message.includes('already exists')) throw e;
            // Ignora silenciosamente - binding da sessão anterior ainda funciona para receber eventos
        }
    };
    console.log('✅ Patch aplicado (removeBinding via CDP).');
} catch (_) { }

// =====================================
// PATCH 2 — CAUSA RAIZ do "conecta mas para de receber mensagem depois de um tempo"
// whatsapp-web.js religa os listeners (attachEventListeners, incluindo
// onAddMessageEvent) toda vez que a própria página dispara 'framenavigated' E
// o contexto injetado (window.WWebJS) sumiu — ver Client.js `inject()`, gate
// `if (!injected)`. Duas religações correndo ao mesmo tempo competem pelo
// mesmo binding no Puppeteer (uma remove/recria por cima da outra) e podem
// deixar o robô sem NENHUM listener funcional de mensagem — sem erro, sem
// log, só silêncio. Serializa attachEventListeners (só uma execução por vez,
// a próxima chamada concorrente espera a mesma promise em vez de disparar
// outra em paralelo) SEM bloquear reanexações depois que a anterior já
// terminou — essas reanexações não são redundantes: o próprio whatsapp-web.js
// só pede de novo quando window.WWebJS realmente sumiu da página (reload de
// verdade do contexto), e nesse caso o listener antigo morreu junto — recusar
// religar é exatamente o mesmo "sem erro, sem log, só silêncio" que esse
// patch existe pra evitar, só que causado por ele mesmo. Bug real visto ao
// vivo em 07/08: client.getState() (usado pelo watchdog de runtime) lê
// window.require('WAWebSocketModel').Socket.state direto — não depende de
// window.WWebJS nem desses listeners — por isso o painel seguia "conectado"
// e o watchdog de runtime nunca detectava, enquanto nenhuma mensagem nova
// chegava havia mais de 90min.
// =====================================
try {
    const ClientClass = require('./node_modules/whatsapp-web.js/src/Client');
    const _origAttach = ClientClass.prototype.attachEventListeners;
    ClientClass.prototype.attachEventListeners = async function (...args) {
        if (this._attachEventListenersEmAndamento) {
            return this._attachEventListenersEmAndamento;
        }
        this._attachEventListenersEmAndamento = (async () => {
            try {
                await _origAttach.apply(this, args);
            } catch (e) {
                console.error('🧨 [attachEventListeners falhou]', e.message);
                throw e;
            } finally {
                this._attachEventListenersEmAndamento = null;
            }
        })();
        return this._attachEventListenersEmAndamento;
    };
    console.log('✅ Patch 2 aplicado (attachEventListeners serializado, sem travar reanexação legítima).');
} catch (_) { }

// =====================================
// IMPORTAÇÕES
// =====================================
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const http = require('http');
const https = require('https');
const pdfParse = require('pdf-parse');
const { Server } = require('socket.io');
const path = require('path');
const os = require('os');
const qrcode = require('qrcode');
const fs = require('fs');
const sqlite3 = require('sqlite3');
const { open } = require('sqlite');
const multer = require('multer');
const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const OpenAI = require('openai');
const Anthropic = require('@anthropic-ai/sdk').default;
const moment = require('moment-timezone');
// Tudo que era da Pacto agora vem do GymFit: consultas (aluno, parcelas, contratos, operações), matrícula de aluno novo e Pix de parcela.
const { escolherPagarAtraso, escolherRenegociarAtraso } = require('./gymfit');
const { obterExAlunosParaReativar, registrarReativacaoAluno, registrarRenovacaoAluno, atualizarResponsavelAluno, atualizarCpfAluno, atualizarEmailAluno, obterAlunosContratoSemAssinar, obterLinkAssinaturaContrato, buscarAlunoPorMatricula, obterParcelasEmAberto, obterSituacaoFinanceira, obterContratosPorMatricula, obterDetalheContrato, obterOperacoesContrato, obterOrcamentoMatricula, obterPlanosVigentes, matricularAlunoNovo, gerarPixParcela, obterAlertasCrm, GymfitErroDefinitivo } = require('./gymfit');
const { graphRequest, enviarMensagemInstagram, obterNomeUsuarioInstagram, verificarAssinaturaWebhook, reagirMensagemInstagram, obterPerfilInstagram } = require('./instagram');
const { lerStories } = require('./instagramStories');
const { enviarMensagemWhatsappCloud, enviarTemplateWhatsappCloud, enviarBotoesWhatsappCloud, enviarArquivoWhatsappCloud, criarTemplateWhatsappCloud, listarTemplatesWhatsappCloud, custoTemplatesWhatsappCloud, custoTotalWabaWhatsappCloud, moedaWabaWhatsappCloud, ativarEstatisticasTemplatesWhatsappCloud, copiarTemplateParaWabaWhatsappCloud, trocarCodigoPorAccessTokenWhatsappCloud, inscreverWebhookWabaWhatsappCloud, consultarStatusNumeroWhatsappCloud, listarNumerosWabaWhatsappCloud, baixarMidiaWhatsappCloud } = require('./whatsappCloudApi');
const { avaliacaoNoGymfit, mqvNoGymfit, consultarAlunoNaAgenda, agendaLogin, buscarAgendaDoDia, atualizarStatusAgendamento, buscarMQVsRecentes, buscarAgendamentosPorIds, enviarBioimpedanciaParaAgenda, temAvaliacaoHojeNaAgenda } = require('./agenda');

// Descobre se um Template aprovado pela Meta REALMENTE tem um componente de
// cabeçalho com imagem — sem isso, os 3 pontos que montam headerImageUrl (automação,
// reenvio manual, disparo) decidiam isso só por "essa mensagem tem media_path
// no nosso banco?", que é uma pergunta diferente e pode divergir do que foi
// de fato aprovado no Business Manager. Incidente confirmado (08/09): mensagem
// "Confirmação de agendamento" tem foto anexada aqui, mas o template
// aprovado (confirmacao_agendamento_1) só tem BODY, sem HEADER nenhum — mandar
// o parâmetro de imagem mesmo assim faz a Meta recusar com "(#132018) issue
// with the parameters in your template", e isso derrubava a mensagem inteira
// (corpo incluso), não só a imagem. Cache com TTL curto: a lista de templates
// quase nunca muda (só quando alguém cria/edita um no Business Manager), não
// vale a pena 1 chamada à Graph API por envio.
const TEMPLATE_HEADER_CACHE_MS = 10 * 60 * 1000;
let templatesCache = null;
let templatesCacheEm = 0;
async function obterTemplatesAprovados(config) {
    const agora = Date.now();
    if (!templatesCache || (agora - templatesCacheEm) > TEMPLATE_HEADER_CACHE_MS) {
        const templates = await listarTemplatesWhatsappCloud(config);
        templatesCache = new Map(templates.map(t => [t.name, t]));
        templatesCacheEm = agora;
    }
    return templatesCache;
}
async function templateTemHeaderImagem(nomeTemplate, config) {
    const template = (await obterTemplatesAprovados(config)).get(nomeTemplate);
    return (template?.components || []).some(c => c.type === 'HEADER' && c.format === 'IMAGE');
}

// Corpo do Template aprovado com os parâmetros no lugar de {{1}}, {{2}}… — é o
// que o contato recebe de verdade quando o envio sai pelo Template. Sem isso o
// Bate Papo ao Vivo mostrava o texto livre que NÃO foi mandado (07/10: resumo
// do Gympulse aparecia "Resumo do seu treino" e o aluno tinha recebido
// "Resumo do seu cárdio" do Template). null quando não dá pra saber (Template
// fora da lista, Graph API fora) — quem chama fica com o texto que tinha.
async function textoEnviadoPeloTemplate(nomeTemplate, parametros, config) {
    try {
        const template = (await obterTemplatesAprovados(config)).get(nomeTemplate);
        const corpo = (template?.components || []).find(c => c.type === 'BODY')?.text;
        if (!corpo) return null;
        return corpo.replace(/\{\{(\d+)\}\}/g, (marcador, n) => parametros?.[Number(n) - 1] ?? marcador);
    } catch (e) {
        console.log(`ℹ️ Não deu pra montar o texto do Template "${nomeTemplate}" pro Bate Papo (${e.message}).`);
        return null;
    }
}

// Matrículas da carteira da consultora Juliana, extraídas de um relatório
// exportado do Pacto (consultora_juliana_matriculas.json). Usado só pra
// exibir o nome da consultora responsável no relatório de "Erros de Número
// de WhatsApp" — ver /api/relatorio/erros-whatsapp. Quem não está nessa
// lista é tratado como carteira da consultora Isadora (regra combinada com
// o usuário: essa lista só cobre a Juliana, o resto cai pra Isadora).
const CONSULTOR_JULIANA = 'Juliana De Fatima Da Luz De Oliveira';
const CONSULTOR_PADRAO = 'Isadora';
const matriculasJuliana = new Set(
    require('./consultora_juliana_matriculas.json').map(m => parseInt(m, 10)).filter(n => !isNaN(n))
);

// Atualização do WhatsApp Web (jul/2026) renomeou o getter interno do id
// serializado de id._serialized pra id.$1 — a whatsapp-web.js (rodando via
// github:pedroslopez/whatsapp-web.js, sem versão fixa) ainda não acompanhou
// essa mudança (ver wwebjs/whatsapp-web.js#201833). Um ponto isolado do
// código já tinha esse contorno só pra mensagem recebida — achado ao vivo
// que o problema é BEM mais amplo: client.sendMessage() também devolve id
// sem _serialized, então TODA mensagem enviada pelo sistema (webhook do
// Gympulse, automação, disparo, envio manual) ficava sem id de verdade —
// sem isso, não tinha como confirmar entrega real (msg_id sempre nulo) nem
// rastrear ack (✓/✓✓/✓✓azul), que foi exatamente o "chatbot mostra como
// enviado mas não confirma nada" visto num incidente real. Centralizado
// aqui pra cobrir todo mundo que precisa do id — client.sendMessage(),
// message_create, message_ack, mensagem recebida.
function idSerializado(msgOuId) {
    const id = msgOuId?.id ?? msgOuId; // aceita tanto a Message inteira quanto o .id direto
    if (!id) return null;
    if (id._serialized) return id._serialized;
    if (id.$1) return id.$1;
    return null;
}

// =====================================
// REDE DE SEGURANÇA — exceção não tratada nunca derruba o servidor inteiro
// =====================================
// Já aconteceu de verdade: um erro de rede (Pacto devolveu HTML de erro onde
// o código esperava JSON) virou uma exceção não capturada dentro de um
// callback assíncrono (res.on('end', ...)) — isso não é "erro tratado" nem
// vira rejeição de Promise, é uma exceção de verdade que sobe até o topo do
// processo Node e mata TUDO, inclusive a sessão do WhatsApp e o servidor
// HTTP, no meio de uma varredura de inadimplentes. Mesma filosofia do fix
// anterior pro crash do Puppeteer (site não pode cair por causa de UM erro
// pontual em UMA operação) — aqui é a versão genérica disso, pra qualquer
// bug futuro parecido não derrubar o site de novo. Loga bem alto e segue
// vivo; o correto é sempre corrigir a causa raiz (como fizemos no pacto.js),
// isso aqui é só o último cinto de segurança.
process.on('uncaughtException', (err) => {
    console.error('🧨🧨🧨 [UNCAUGHT EXCEPTION] O processo quase caiu por isso:', err);
});
process.on('unhandledRejection', (reason) => {
    console.error('🧨🧨🧨 [UNHANDLED REJECTION] Promise rejeitada sem tratamento:', reason);
});

// =====================================
// CONFIGURAÇÃO DO SERVIDOR WEB E SOCKET.IO
// =====================================
const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));
// Webhooks da Meta (Instagram e WhatsApp Business API) precisam do corpo CRU
// pra validar a assinatura (X-Hub-Signature-256) — cada um já usa seu próprio
// express.raw() na rota (ver /webhook/instagram e /webhook/whatsapp-cloud).
// Um express.json() global rodando ANTES deles consumia o corpo primeiro e
// entregava req.body já como objeto parseado pro raw() (que aí não tinha
// mais nada pra ler) — verificarAssinaturaWebhook então recebia um Object em
// vez de Buffer/string e quebrava com "The 'data' argument must be of type
// string or an instance of Buffer..." em TODA mensagem recebida por esses
// dois webhooks, silenciosamente, desde que cada um foi criado. Excluir
// esses dois caminhos aqui é o que deixa o express.raw() de cada rota
// realmente pegar o corpo cru primeiro.
app.use((req, res, next) => {
    if (req.path === '/webhook/instagram' || req.path === '/webhook/whatsapp-cloud') return next();
    express.json()(req, res, next);
});

// Upload de Mídia (Multer)
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, path.join(__dirname, 'public', 'uploads')),
    filename: (req, file, cb) => {
        const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
        cb(null, unique + path.extname(file.originalname));
    }
});
const upload = multer({ storage, limits: { fileSize: 50 * 1024 * 1024 } }); // 50MB
// Importação de contatos via planilha CSV — fica só em memória, nunca salva no disco
const uploadCsv = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

// =====================================
// BANCO DE DADOS (SQLite)
// =====================================
let db;
let stats = { received: 0, sent: 0, leads: 0 };
const leadsSet = new Set();

// IDs de mensagens que o próprio sistema já enviou e registrou em "conversas"
// (bot, dashboard). Usado pelo listener message_create pra distinguir
// isso de mensagens mandadas direto pelo celular/WhatsApp Web vinculado, que
// também precisam aparecer no Bate Papo ao Vivo mas ainda não foram salvas.
const idsMensagensDoSistema = new Set();
// Fallback pro caso de client.sendMessage() devolver undefined mesmo quando a
// mensagem FOI entregue de verdade (bug conhecido do WhatsApp Web, já visto
// no download de mídia) — sem um id de verdade pra marcar, o message_create
// dessa mesma mensagem não batia com nada em idsMensagensDoSistema e acabava
// sendo tratado como "eco do celular", duplicando a mensagem na conversa
// (mesma mensagem, texto idêntico, ts a poucos milissegundos de diferença).
// telefone+texto como chave é bem mais grosseiro que o id de verdade, mas só
// entra em jogo quando o id não veio mesmo.
const conteudosMensagensDoSistema = new Set();
function marcarMensagemComoDoSistema(msgId, telefone = null, texto = null) {
    if (msgId) {
        idsMensagensDoSistema.add(msgId);
        // O message_create correspondente chega quase instantaneamente — 60s de
        // janela é sobra, evita a Set crescer pra sempre.
        setTimeout(() => idsMensagensDoSistema.delete(msgId), 60000);
    }
    if (telefone && texto) {
        const chave = `${telefone}|${texto}`;
        conteudosMensagensDoSistema.add(chave);
        setTimeout(() => conteudosMensagensDoSistema.delete(chave), 60000);
    }
}

// Retry automático via Template quando um resumo do Gympulse mandado como
// texto livre é ACEITO pela Meta na hora do envio (sem exceção, por isso o
// fallback síncrono pro Template não roda) mas falha de verdade DEPOIS, de
// forma assíncrona (ver processarStatusWhatsappCloud) — caso real e
// recorrente: aluno "morno" nossa contagem, mas fora da janela de 24h pra
// Meta ("Re-engagement message"), incidente visto em 05,06,08 e 09/09.
// Chave = wamid da tentativa em texto livre; TTL generoso porque o status
// de falha da Meta pode demorar a chegar.
const GYMPULSE_RETRY_TEMPLATE_TTL_MS = 6 * 60 * 60 * 1000;
const gympulseRetryTemplatePorWamid = new Map();
function agendarRetryTemplateGympulse(wamid, retry) {
    if (!wamid) return;
    gympulseRetryTemplatePorWamid.set(wamid, retry);
    setTimeout(() => gympulseRetryTemplatePorWamid.delete(wamid), GYMPULSE_RETRY_TEMPLATE_TTL_MS);
}

// Em produção (Railway), aponta para o volume persistente; localmente, usa a pasta do projeto.
const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || __dirname;
const DB_PATH = path.join(DATA_DIR, 'database.sqlite');

// public/uploads fica DENTRO da imagem do container — em todo deploy novo ele
// volta a ser só o .gitkeep do repositório, apagando qualquer mídia enviada
// (Regras, Automação). Guarda os arquivos de verdade no volume
// persistente e troca public/uploads por um link simbólico pra lá — assim todo
// o resto do código (que já espera path.join(__dirname,'public','uploads',...)
// e URLs /uploads/...) continua funcionando sem precisar mudar nada.
(function garantirUploadsPersistentes() {
    const uploadsReal = path.join(DATA_DIR, 'uploads');
    const uploadsLink = path.join(__dirname, 'public', 'uploads');
    fs.mkdirSync(uploadsReal, { recursive: true });
    try {
        if (fs.lstatSync(uploadsLink).isSymbolicLink()) return; // já está linkado
        fs.rmSync(uploadsLink, { recursive: true, force: true });
    } catch (e) { /* uploadsLink ainda não existe — segue pro symlink */ }
    try {
        fs.symlinkSync(uploadsReal, uploadsLink, 'dir');
        console.log('📎 public/uploads agora aponta pro volume persistente.');
    } catch (e) {
        console.error('⚠️ Não foi possível persistir uploads:', e.message);
    }
})();

const DEFAULT_RESPONSE_TEXT = `{saudacao}! 👋\n\nEssa mensagem foi enviada automaticamente pelo robô 🤖\n\nNa versão PRO você vai além: desbloqueie tudo!.\n\n✍️ Envio de textos\n🎙️ Áudios\n🖼️ Imagens\n🎥 Vídeos\n📂 Arquivos\n\n💡 Simulação de "digitando..." e "gravando áudio"\n🚀 Envio de mensagens em massa\n📇 Captura automática de contatos\n💻 Aprenda como deixar o robô funcionando 24 hrs, com o PC desligado\n✅ E 3 Bônus exclusivos\n\n🔥 Adquira a versão PRO agora: https://pay.kiwify.com.br/FkTOhRZ?src=pro`;

// Corrige duplicatas de leads.telefone — telefone é PRIMARY KEY, mas pelo
// menos 3 contatos acabaram com 2 linhas pro mesmo número (uma origem
// 'whatsapp', outra 'pacto'), provavelmente de uma corrida entre o import
// do Pacto e uma mensagem real chegando ao mesmo tempo (ver upsert em
// processarImportacaoPactoContatos). Mescla os dados na linha com mais
// mensagens recebidas (a mais "real"/ativa; empate desempata pela mais
// antiga) e apaga a(s) outra(s). Idempotente — não faz nada se não houver
// duplicata. Roda no início E fica exposta em
// POST /api/admin/mesclar-leads-duplicados pra rodar sob demanda.
async function mesclarLeadsDuplicados() {
    const relatorio = [];
    try {
        const linhasLeads = await db.all('SELECT rowid, telefone, nome, matricula, data_nascimento, data_captura, mensagens_recebidas FROM leads');
        // Agrupa pelo telefone totalmente normalizado (mesma função usada no
        // resto do sistema: tira sufixo @c.us/@lid E resolve a variação do
        // 9º dígito do celular) — as linhas duplicadas não tinham telefone
        // idêntico de verdade (isso violaria a PRIMARY KEY); eram variações
        // válidas e diferentes do MESMO número (com/sem sufixo, com/sem o
        // 9), que /api/contatos e o resto do sistema já tratam como o mesmo
        // contato, por isso pareciam duplicadas na tela.
        const porTelefone = new Map();
        linhasLeads.forEach(l => {
            const chave = normalizarTelefoneBR(l.telefone);
            if (!porTelefone.has(chave)) porTelefone.set(chave, []);
            porTelefone.get(chave).push(l);
        });
        for (const [telefoneDuplicado, grupo] of porTelefone) {
            if (grupo.length < 2) continue;
            grupo.sort((a, b) => (b.mensagens_recebidas - a.mensagens_recebidas) || (new Date(a.data_captura) - new Date(b.data_captura)));
            const manter = grupo[0];
            const outras = grupo.slice(1);
            const nome = manter.nome || outras.find(o => o.nome)?.nome || null;
            const matricula = manter.matricula || outras.find(o => o.matricula)?.matricula || null;
            const dataNascimento = manter.data_nascimento || outras.find(o => o.data_nascimento)?.data_nascimento || null;
            const totalMensagens = grupo.reduce((soma, l) => soma + (l.mensagens_recebidas || 0), 0);
            await db.run(
                'UPDATE leads SET nome = ?, matricula = ?, data_nascimento = ?, mensagens_recebidas = ? WHERE rowid = ?',
                [nome, matricula, dataNascimento, totalMensagens, manter.rowid]
            );
            for (const o of outras) await db.run('DELETE FROM leads WHERE rowid = ?', o.rowid);
            console.log(`🔧 Mesclado(s) ${outras.length} registro(s) duplicado(s) de leads pro telefone ${telefoneDuplicado} (mantido rowid ${manter.rowid}).`);
            relatorio.push({ telefone: telefoneDuplicado, apagados: outras.length, rowidMantido: manter.rowid });
        }
    } catch (e) {
        console.error('Erro ao mesclar leads duplicados:', e.message);
    }
    return relatorio;
}

// Mesmo problema de raiz do mesclarLeadsDuplicados (variação do 9º dígito),
// mas pro HISTÓRICO da conversa em si — sem normalizar o remetente ao
// receber mensagem (ver processarMensagemWhatsappCloud), um cliente que já
// tinha conversa aberta com o número certo (com o 9, ex: via campanha) abria
// uma SEGUNDA conversa do zero ao responder, porque a Meta reportou o número
// sem o 9 nesse webhook — a resposta dela sumia da conversa que a consultora
// já estava vendo (achado ao vivo, 06/09: "Natiele Neumann Da Cruz"
// 5542999835537 x "Nathy Neumann" 554299835537, mesma pessoa). Corrige o
// código pra não acontecer de novo (normaliza antes de gravar) — essa função
// só limpa duplicata que JÁ existe no banco. Idempotente. Roda no boot E fica
// exposta em POST /api/admin/mesclar-conversas-duplicadas pra rodar sob demanda.
async function mesclarConversasDuplicadas() {
    const relatorio = [];
    try {
        const tabelasComTelefone = ['conversas', 'conversas_status', 'conversas_humano', 'contato_etiquetas', 'contato_automacao_estado', 'vinculo_pacto', 'mensagens_enviadas'];
        const telefones = new Set();
        for (const tabela of tabelasComTelefone) {
            const rows = await db.all(`SELECT DISTINCT telefone FROM ${tabela}`);
            rows.forEach(r => r.telefone && telefones.add(r.telefone));
        }
        const variantesPorCanonico = new Map();
        for (const telefone of telefones) {
            const canonico = normalizarTelefoneBR(telefone);
            if (canonico === telefone) continue; // já está no formato certo
            if (!variantesPorCanonico.has(canonico)) variantesPorCanonico.set(canonico, []);
            variantesPorCanonico.get(canonico).push(telefone);
        }
        for (const [canonico, variantes] of variantesPorCanonico) {
            for (const variante of variantes) {
                try {
                    await db.run('UPDATE conversas SET telefone = ? WHERE telefone = ?', [canonico, variante]);
                    await db.run('UPDATE mensagens_enviadas SET telefone = ? WHERE telefone = ?', [canonico, variante]);
                    // Chave única em telefone — só migra se o canônico ainda não
                    // tiver linha; senão descarta a duplicata (mantém a do canônico).
                    for (const tabela of ['conversas_status', 'conversas_humano', 'conversas_robo_ativo', 'conversas_pendentes', 'vinculo_pacto']) {
                        const existeCanonico = await db.get(`SELECT 1 FROM ${tabela} WHERE telefone = ?`, canonico);
                        if (existeCanonico) await db.run(`DELETE FROM ${tabela} WHERE telefone = ?`, variante);
                        else await db.run(`UPDATE ${tabela} SET telefone = ? WHERE telefone = ?`, [canonico, variante]);
                    }
                    // Chave composta (telefone + outra coluna) — migra linha por
                    // linha, ignora quem já existe no canônico.
                    const etiquetas = await db.all('SELECT etiqueta_id FROM contato_etiquetas WHERE telefone = ?', variante);
                    for (const e of etiquetas) await db.run('INSERT OR IGNORE INTO contato_etiquetas (telefone, etiqueta_id) VALUES (?, ?)', [canonico, e.etiqueta_id]);
                    await db.run('DELETE FROM contato_etiquetas WHERE telefone = ?', variante);

                    const estados = await db.all('SELECT * FROM contato_automacao_estado WHERE telefone = ?', variante);
                    for (const a of estados) {
                        await db.run(
                            'INSERT OR IGNORE INTO contato_automacao_estado (telefone, automacao_id, etapa_atual, entrou_em, proxima_execucao_em, mensagem_id, ultimo_erro, ultimo_erro_em, falhas_consecutivas) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                            [canonico, a.automacao_id, a.etapa_atual, a.entrou_em, a.proxima_execucao_em, a.mensagem_id, a.ultimo_erro, a.ultimo_erro_em, a.falhas_consecutivas]
                        );
                    }
                    await db.run('DELETE FROM contato_automacao_estado WHERE telefone = ?', variante);

                    console.log(`🔧 Conversa duplicada mesclada: ${variante} → ${canonico}.`);
                    relatorio.push({ variante, canonico });
                } catch (e) {
                    console.error(`Erro ao mesclar conversa duplicada ${variante} → ${canonico}:`, e.message);
                }
            }
        }
    } catch (e) {
        console.error('Erro ao mesclar conversas duplicadas:', e.message);
    }
    return relatorio;
}

// Liga cada Mensagem Personalizada das 9 campanhas ao template aprovado
// correspondente na Meta (mesmo texto, variáveis {placeholder} viram {{n}}
// posicionais). "variaveis" é a ORDEM exata usada na hora de criar o
// template — dispararMensagensDaAutomacao/webhook do Gympulse usam essa
// ordem pra montar os parâmetros do envio. Só marca quem AINDA não tem
// template_whatsapp definido (idempotente — não sobrescreve se o usuário
// desvincular um manualmente depois).
async function seedTemplatesWhatsappCloud() {
    if (!db) return;
    const mapa = {
        2: { nome: 'aniversario_1', variaveis: ['nome'] },
        3: { nome: 'aniversario_2', variaveis: ['nome'] },
        5: { nome: 'aniversario_3', variaveis: ['nome'] },
        6: { nome: 'aniversario_4', variaveis: ['nome'] },
        7: { nome: 'aniversario_5', variaveis: ['nome'] },
        8: { nome: 'cobranca_1', variaveis: ['nome_completo', 'matricula', 'parcelas', 'valor', 'dias_atrasados'] },
        9: { nome: 'cobranca_2', variaveis: ['nome_completo', 'matricula', 'valor', 'dias_atrasados'] },
        10: { nome: 'cobranca_3', variaveis: ['nome_completo', 'matricula', 'valor', 'dias_atrasados'] },
        11: { nome: 'cobranca_4', variaveis: ['nome_completo', 'matricula', 'valor', 'dias_atrasados'] },
        12: { nome: 'cobranca_5', variaveis: ['nome_completo', 'matricula', 'valor', 'dias_atrasados'] },
        13: { nome: 'ex_aluno_1', variaveis: ['nome'] },
        57: { nome: 'resgate_exalunos', variaveis: ['nome'] },
        19: { nome: 'confirmacao_agendamento_1', variaveis: ['nome', 'dia', 'horario', 'professor'] },
        20: { nome: 'parcela_atrasada_1', variaveis: ['nome', 'dias_atrasados', 'valor'] },
        21: { nome: 'parcela_atrasada_1', variaveis: ['nome', 'dias_atrasados', 'valor'] },
        22: { nome: 'vence_hoje_1', variaveis: ['nome', 'valor'] },
        23: { nome: 'pos_venda_1_1', variaveis: ['nome'] },
        24: { nome: 'pos_venda_1_2', variaveis: ['nome'] },
        25: { nome: 'pos_venda_1_3', variaveis: ['nome'] },
        26: { nome: 'pos_venda_2_1', variaveis: ['nome'] },
        27: { nome: 'pos_venda_2_2', variaveis: ['nome'] },
        31: { nome: 'pos_venda_1_4', variaveis: ['nome'] },
        32: { nome: 'pos_venda_2_3', variaveis: ['nome'] },
        33: { nome: 'pos_venda_2_4', variaveis: ['nome'] },
        // Boas Vindas (14-18, alunos-novos) ficam de fora de propósito: os
        // templates delas têm cabeçalho de documento (PDF), que precisa do
        // link da mídia reenviado a cada envio — não implementado ainda
        // nessa 1ª versão. Continuam só com fallback texto → número principal.
    };
    try {
        for (const [id, info] of Object.entries(mapa)) {
            await db.run(
                'UPDATE mensagens_personalizadas SET template_whatsapp = ? WHERE id = ? AND template_whatsapp IS NULL',
                [JSON.stringify(info), Number(id)]
            );
        }
    } catch (e) {
        console.error('Erro ao vincular templates do WhatsApp Business API:', e.message);
    }
}

// =====================================
// CRIAÇÃO AUTOMÁTICA DE TEMPLATE NA META
// =====================================
// Pedido do usuário (27/08): TODA Mensagem Personalizada deve ter template
// aprovado pela Meta, não só as 9 campanhas de cima (vinculadas manualmente a
// templates já existentes). Motivo: texto livre pelo WhatsApp Web sozinho
// falha cronicamente pra contato "frio" (sem conversa anterior — ver "Lid is
// missing in chat table", bug ainda sem correção da própria whatsapp-web.js,
// incidente de 26/08) e não tem NENHUM fallback fora da janela de 24h na
// Cloud API. Template aprovado tira a dependência dessas duas fragilidades.

// Mesmo conjunto de placeholders de substituirPlaceholdersPessoais — a ORDEM
// de primeira ocorrência no texto vira a ordem de {{1}}, {{2}}... do
// template, e fica guardada em mensagens_personalizadas.template_whatsapp
// (campo "variaveis") pra dispararMensagensDaAutomacao/webhook do Gympulse
// montarem os parâmetros do envio depois — mesmo formato dos 9 já existentes.
function extrairVariaveisDoTexto(texto) {
    const variaveis = [];
    const regex = /[{[](saudacao|nome_completo|nome|matricula|dias_atrasados|parcelas|valor|horario|professor|dia|link_contrato|dias_vencido)[\]}]/gi;
    let m;
    while ((m = regex.exec(texto || ''))) {
        const chave = m[1].toLowerCase();
        if (!variaveis.includes(chave)) variaveis.push(chave);
    }
    return variaveis;
}
function montarCorpoTemplate(texto, variaveis) {
    let corpo = texto || '';
    variaveis.forEach((chave, i) => {
        corpo = corpo
            .replace(new RegExp(`\\{${chave}\\}`, 'gi'), `{{${i + 1}}}`)
            .replace(new RegExp(`\\[${chave}\\]`, 'gi'), `{{${i + 1}}}`);
    });
    return corpo;
}
// Nome do template precisa ser único por WABA+idioma e só aceita minúsculas/
// números/underscore — deriva do nome da Mensagem Personalizada + id (nunca
// muda, evita colisão entre duas mensagens com nome igual como as duas
// "Orientação" que já existem) sem precisar guardar em coluna nova: dá pra
// recalcular o nome esperado a qualquer momento a partir de nome+id.
function slugifyNomeTemplate(nome, id) {
    const base = (nome || '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40);
    return `${base || 'mensagem'}_${id}`;
}
// Categorias que já eram tratadas como transacional/UTILITY nos 9 templates
// vinculados manualmente (cobrança/parcela atrasada/vence hoje/confirmação de
// agendamento — ver mapa em seedTemplatesWhatsappCloud) — o resto vira
// MARKETING por padrão, mais seguro pro tipo de conteúdo comum aqui
// (reengajamento, promoção, indicação, feedback). Categoria errada é motivo
// comum de rejeição na Meta.
const CATEGORIAS_META_UTILITY = new Set(['inadimplentes', 'parcelas-atrasadas', 'vence-hoje', 'confirmacao-agendamento', 'assinatura-contrato', 'cadastro-responsavel']);
function categoriaMetaParaMensagem(categoriaLocal) {
    return CATEGORIAS_META_UTILITY.has(categoriaLocal) ? 'UTILITY' : 'MARKETING';
}

// Submete UMA Mensagem Personalizada pra aprovação — usado tanto no backfill
// de quem já existia sem template quanto (daqui pra frente) na criação de
// mensagem nova, ver POST /api/mensagens-personalizadas. Mídia fica de fora
// por enquanto: template com cabeçalho de mídia precisa de um upload
// separado (resumable upload API) pra virar um "header_handle" — mesmo
// motivo que já deixava as Boas Vindas de fora do vínculo manual (ver
// comentário em seedTemplatesWhatsappCloud). Nunca lança erro pra quem chama
// — submissão é best-effort, a mensagem continua funcionando por texto
// livre/fallback normalmente enquanto não aprova.
async function submeterMensagemParaAprovacaoMeta(msgRow) {
    if (msgRow.media_path) return { pulou: 'mídia ainda não suportada na submissão automática' };
    if (msgRow.template_whatsapp) return { pulou: 'já tem template' };
    try {
        const configWhatsappCloud = await obterConfigWhatsappCloud();
        if (!configWhatsappCloud.accessToken || !configWhatsappCloud.wabaId) return { pulou: 'WhatsApp Business API não configurado' };
        const variaveis = extrairVariaveisDoTexto(msgRow.texto);
        const corpo = montarCorpoTemplate(msgRow.texto, variaveis);
        const nomeTemplate = slugifyNomeTemplate(msgRow.nome, msgRow.id);
        const categoryMeta = categoriaMetaParaMensagem(msgRow.categoria);
        await criarTemplateWhatsappCloud(nomeTemplate, categoryMeta, corpo, variaveis, configWhatsappCloud);
        // Grava o nome REAL usado agora — sincronizarTemplatesAprovados lê esse
        // valor depois, não recalcula do nome atual (ver comentário na coluna).
        await db.run('UPDATE mensagens_personalizadas SET template_submetido_nome = ? WHERE id = ?', [nomeTemplate, msgRow.id]);
        console.log(`📨 Template "${nomeTemplate}" (${categoryMeta}) submetido pra aprovação da Meta — mensagem "${msgRow.nome}" (#${msgRow.id}).`);
        return { submetido: nomeTemplate };
    } catch (e) {
        console.error(`Erro ao submeter template pra mensagem #${msgRow.id} (${msgRow.nome}):`, e.message);
        return { erro: e.message };
    }
}

// Roda 1x só (flag em `configuracoes` — resubmeter a MESMA mensagem toda
// hora só empilharia erro "já existe" nos logs à toa) pra colocar as
// mensagens que já existiam ANTES desse recurso existir na fila de
// aprovação. Mensagens criadas DEPOIS já submetem sozinhas na hora da
// criação (ver POST /api/mensagens-personalizadas).
async function submeterBacklogTemplatesFaltantes() {
    if (!db) return;
    try {
        const jaRodou = await db.get(`SELECT valor FROM configuracoes WHERE chave = 'templates_backfill_27_08_executado'`);
        if (jaRodou) return;
        const pendentes = await db.all(`SELECT * FROM mensagens_personalizadas WHERE template_whatsapp IS NULL AND (media_path IS NULL OR media_path = '')`);
        for (const msg of pendentes) {
            await submeterMensagemParaAprovacaoMeta(msg);
            await delay(1000); // não estoura rate limit da Graph API submetendo tudo de uma vez só
        }
        await db.run(`INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES ('templates_backfill_27_08_executado', '1')`);
        console.log(`📨 Backfill de templates concluído: ${pendentes.length} mensagem(ns) submetida(s) pra aprovação da Meta.`);
    } catch (e) {
        console.error('Erro no backfill de templates pra Meta:', e.message);
    }
}

// Confere quais templates SUBMETIDOS (pelo backfill ou por uma mensagem
// nova) já foram aprovados e vincula (template_whatsapp) só quando aprovar —
// a Meta não avisa sozinha nesse fluxo (sem webhook de status configurado),
// só dá pra saber perguntando. Roda 1x/hora; nome esperado vem de
// template_submetido_nome (gravado no momento da submissão) — NÃO recalcula
// de nome+id aqui, porque o nome da mensagem pode ter mudado desde então
// (editar o nome não resubmete outro template, então recalcular aqui faria a
// sincronização procurar por um nome que a Meta nunca recebeu e travar pra
// sempre em "aguardando", mesmo com o template original já aprovado).
// Fallback pro cálculo antigo só cobre submissões de antes dessa coluna existir.
async function sincronizarTemplatesAprovados() {
    if (!db) return;
    try {
        const configWhatsappCloud = await obterConfigWhatsappCloud();
        if (!configWhatsappCloud.accessToken || !configWhatsappCloud.wabaId) return;
        const templates = await listarTemplatesWhatsappCloud(configWhatsappCloud);
        const statusPorNome = new Map(templates.map(t => [t.name, t.status]));
        await vincularTemplatesBotoesAFAprovados(statusPorNome);
        await registrarAprovacaoTemplateCobrancaMQV(statusPorNome);
        await registrarAprovacaoTemplateAtrasoBotoes(statusPorNome);
        const pendentes = await db.all(`SELECT * FROM mensagens_personalizadas WHERE template_whatsapp IS NULL AND (media_path IS NULL OR media_path = '')`);
        let aprovados = 0;
        for (const msg of pendentes) {
            const nomeEsperado = msg.template_submetido_nome || slugifyNomeTemplate(msg.nome, msg.id);
            if (statusPorNome.get(nomeEsperado) === 'APPROVED') {
                const variaveis = extrairVariaveisDoTexto(msg.texto);
                await db.run('UPDATE mensagens_personalizadas SET template_whatsapp = ? WHERE id = ?', [JSON.stringify({ nome: nomeEsperado, variaveis }), msg.id]);
                aprovados++;
            }
        }
        if (aprovados > 0) console.log(`✅ ${aprovados} template(s) aprovado(s) pela Meta e vinculado(s) automaticamente.`);
    } catch (e) {
        console.error('Erro ao sincronizar status de templates da Meta:', e.message);
    }
}

// Agenda de Avaliação: a confirmação ganha os botões "Confirmar" / "Preciso
// remarcar" (ver tratarRespostaConfirmacaoAF). Template aprovado não ganha
// botão editando — precisa de um template NOVO, com o mesmo texto, pra cada
// mensagem da categoria confirmacao-agendamento. Submete 1x só (a chave em
// `configuracoes` guarda o que ficou aguardando aprovação); enquanto a Meta
// não aprova, a mensagem continua saindo pelo template antigo, sem botão
// (o "sim" digitado já funciona nesse meio tempo). Mídia fica de fora pelo
// mesmo motivo de submeterMensagemParaAprovacaoMeta — o template antigo
// (confirmacao_agendamento_1) também não tem cabeçalho.
const BOTOES_TEMPLATE_CONFIRMACAO_AF = ['Confirmar', 'Preciso remarcar'];
async function submeterTemplatesConfirmacaoAFComBotoes() {
    if (!db) return;
    try {
        const jaRodou = await db.get(`SELECT valor FROM configuracoes WHERE chave = 'af_template_botoes_pendentes'`);
        if (jaRodou) return;
        const configWhatsappCloud = await obterConfigWhatsappCloud();
        if (!configWhatsappCloud.accessToken || !configWhatsappCloud.wabaId) return;
        const mensagens = await db.all(`SELECT * FROM mensagens_personalizadas WHERE categoria = 'confirmacao-agendamento'`);
        const pendentes = {};
        for (const msg of mensagens) {
            const variaveis = extrairVariaveisDoTexto(msg.texto);
            const nomeTemplate = `confirmacao_avaliacao_botoes_${msg.id}`;
            try {
                await criarTemplateWhatsappCloud(nomeTemplate, 'UTILITY', montarCorpoTemplate(msg.texto, variaveis), variaveis, configWhatsappCloud, BOTOES_TEMPLATE_CONFIRMACAO_AF);
                pendentes[msg.id] = { nome: nomeTemplate, variaveis };
                console.log(`📨 Template "${nomeTemplate}" (com botões Confirmar/Preciso remarcar) submetido pra aprovação da Meta — mensagem "${msg.nome}" (#${msg.id}).`);
            } catch (e) {
                console.error(`Erro ao submeter template com botões pra mensagem #${msg.id} (${msg.nome}):`, e.message);
            }
            await delay(1000);
        }
        // Nada submetido (ex: falha de rede) com mensagem pra submeter: não
        // grava a chave, tenta de novo no próximo boot.
        if (mensagens.length > 0 && Object.keys(pendentes).length === 0) return;
        await db.run(`INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES ('af_template_botoes_pendentes', ?)`, JSON.stringify(pendentes));
    } catch (e) {
        console.error('Erro ao submeter templates com botões da Agenda de Avaliação:', e.message);
    }
}

// Chamado de dentro de sincronizarTemplatesAprovados (1x/hora, reaproveita a
// mesma listagem): quando o template com botões aprova, troca o template da
// mensagem pra ele — botoes_agenda_af avisa o disparo pra mandar o id do
// agendamento como payload de cada botão.
async function vincularTemplatesBotoesAFAprovados(statusPorNome) {
    const row = await db.get(`SELECT valor FROM configuracoes WHERE chave = 'af_template_botoes_pendentes'`);
    if (!row?.valor) return;
    const pendentes = JSON.parse(row.valor);
    let mudou = false;
    for (const [mensagemId, info] of Object.entries(pendentes)) {
        const status = statusPorNome.get(info.nome);
        if (status === 'APPROVED') {
            await db.run('UPDATE mensagens_personalizadas SET template_whatsapp = ? WHERE id = ?',
                [JSON.stringify({ nome: info.nome, variaveis: info.variaveis, botoes_agenda_af: true }), Number(mensagemId)]);
            console.log(`✅ Template com botões "${info.nome}" aprovado pela Meta — mensagem #${mensagemId} passa a sair com Confirmar/Preciso remarcar.`);
        } else if (status === 'REJECTED') {
            console.log(`⛔ Template com botões "${info.nome}" foi REJEITADO pela Meta — mensagem #${mensagemId} continua no template antigo, sem botões.`);
        } else {
            continue;
        }
        delete pendentes[mensagemId];
        mudou = true;
    }
    if (mudou) await db.run(`UPDATE configuracoes SET valor = ? WHERE chave = 'af_template_botoes_pendentes'`, JSON.stringify(pendentes));
}

// Template da cobrança do MQV (texto fixo, sem variáveis) — submetido 1x;
// até aprovar, a cobrança tenta texto livre (ver enviarCobrancaMQV).
// Dois templates: o antigo (link da Agenda, já submetido) segue para a cobrança com o MQV na Agenda; o novo (link do GymFit) é
// submetido 1x com o MQV no GymFit. Cada um tem a sua chave de aprovação, então um não mexe no outro.
// Função (e não constante) porque os nomes e links são declarados mais abaixo neste arquivo.
function templatesCobrancaMQV() {
    return [
        { nome: NOME_TEMPLATE_COBRANCA_MQV, submetido: 'mqv_template_submetido', aprovado: 'mqv_template_aprovado', texto: () => textoCobrancaMQV(LINK_MQV_AGENDA) },
        { nome: NOME_TEMPLATE_COBRANCA_MQV_GYMFIT, submetido: 'mqv_template_gymfit_submetido', aprovado: 'mqv_template_gymfit_aprovado', texto: () => textoCobrancaMQV(LINK_MQV_GYMFIT) },
    ];
}

async function submeterTemplateCobrancaMQV() {
    if (!db) return;
    for (const t of templatesCobrancaMQV()) {
        try {
            if (await db.get(`SELECT 1 FROM configuracoes WHERE chave = ?`, [t.submetido])) continue;
            const configWhatsappCloud = await obterConfigWhatsappCloud();
            if (!configWhatsappCloud.accessToken || !configWhatsappCloud.wabaId) return;
            await criarTemplateWhatsappCloud(t.nome, 'UTILITY', t.texto(), [], configWhatsappCloud);
            await db.run(`INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, '1')`, [t.submetido]);
            console.log(`📨 Template "${t.nome}" (cobrança do MQV) submetido pra aprovação da Meta.`);
        } catch (e) {
            console.error(`Erro ao submeter o template "${t.nome}" da cobrança do MQV:`, e.message);
        }
    }
}

// Mensagem de atraso com os botões Pagar e Renegociar: o GymFit pede pelo botão "Enviar mensagem" da esteira "Alunos com pagamento atrasado" do CRM
// (POST /api/gymfit/atraso). Template próprio, com o texto de "Atraso no Pagamento 1" e dois botões de resposta rápida, submetido 1x à Meta. O payload de
// cada botão leva o código do envio, que volta no webhook (tratarBotaoAtraso): o GymFit devolve o Pix ou o link da página de renegociação.
const NOME_TEMPLATE_ATRASO_BOTOES = 'atraso_pagamento_botoes';
const textoAtrasoBotoes = (nome, dias, valor) => `Oi ${nome}!\nConsta uma parcela em aberto há ${dias} no valor de ${valor} reais.\nEscolha uma opção abaixo:`;
const BOTOES_ATRASO = ['Pagar', 'Renegociar'];

// Situação do template na Meta ('APPROVED', 'PENDING', 'REJECTED'...). Se ainda não existe, submete (e responde 'PENDING'). A aprovação fica guardada
// (atraso_botoes_template_aprovado) e a sincronização de hora em hora a desfaz se a Meta tirar.
async function statusTemplateAtrasoBotoes(config) {
    if ((await db.get(`SELECT valor FROM configuracoes WHERE chave = 'atraso_botoes_template_aprovado'`))?.valor === '1') return 'APPROVED';
    const t = (await listarTemplatesWhatsappCloud(config)).find(x => x.name === NOME_TEMPLATE_ATRASO_BOTOES);
    if (!t) {
        await criarTemplateWhatsappCloud(NOME_TEMPLATE_ATRASO_BOTOES, 'UTILITY', textoAtrasoBotoes('{{1}}', '{{2}}', '{{3}}'), ['nome', 'dias_em_atraso', 'valor_em_reais'], config, BOTOES_ATRASO);
        await db.run(`INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES ('atraso_botoes_template_submetido', '1')`);
        console.log(`📨 Template "${NOME_TEMPLATE_ATRASO_BOTOES}" (atraso com os botões Pagar e Renegociar) submetido pra aprovação da Meta.`);
        return 'PENDING';
    }
    if (t.status === 'APPROVED') await db.run(`INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES ('atraso_botoes_template_aprovado', '1')`);
    return t.status;
}

// Na subida: submete o template se ainda não existe, para a aprovação já ir andando antes do primeiro envio.
async function submeterTemplateAtrasoBotoes() {
    if (!db) return;
    try {
        const config = await obterConfigWhatsappCloud();
        if (!config.accessToken || !config.wabaId) return;
        const status = await statusTemplateAtrasoBotoes(config);
        if (status !== 'APPROVED') console.log(`⏳ Template "${NOME_TEMPLATE_ATRASO_BOTOES}": ${status}.`);
    } catch (e) {
        console.error(`Erro ao conferir/submeter o template "${NOME_TEMPLATE_ATRASO_BOTOES}":`, e.message);
    }
}

async function registrarAprovacaoTemplateAtrasoBotoes(statusPorNome) {
    const aprovado = statusPorNome.get(NOME_TEMPLATE_ATRASO_BOTOES) === 'APPROVED';
    const atual = (await db.get(`SELECT valor FROM configuracoes WHERE chave = 'atraso_botoes_template_aprovado'`))?.valor === '1';
    if (aprovado === atual) return;
    await db.run(`INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES ('atraso_botoes_template_aprovado', ?)`, [aprovado ? '1' : '0']);
    console.log(aprovado
        ? `✅ Template "${NOME_TEMPLATE_ATRASO_BOTOES}" aprovado pela Meta.`
        : `⚠️ Template "${NOME_TEMPLATE_ATRASO_BOTOES}" deixou de estar aprovado (${statusPorNome.get(NOME_TEMPLATE_ATRASO_BOTOES) || 'não encontrado'}).`);
}

async function registrarAprovacaoTemplateCobrancaMQV(statusPorNome) {
    for (const t of templatesCobrancaMQV()) {
        const aprovado = statusPorNome.get(t.nome) === 'APPROVED';
        const atual = (await db.get(`SELECT valor FROM configuracoes WHERE chave = ?`, [t.aprovado]))?.valor === '1';
        if (aprovado === atual) continue;
        await db.run(`INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)`, [t.aprovado, aprovado ? '1' : '0']);
        console.log(aprovado
            ? `✅ Template "${t.nome}" aprovado pela Meta.`
            : `⚠️ Template "${t.nome}" deixou de estar aprovado (${statusPorNome.get(t.nome) || 'não encontrado'}).`);
    }
}

async function initDB() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    db = await open({ filename: DB_PATH, driver: sqlite3.Database });

    await db.exec(`
        CREATE TABLE IF NOT EXISTS leads (
            telefone TEXT PRIMARY KEY,
            data_captura DATETIME DEFAULT CURRENT_TIMESTAMP,
            mensagens_recebidas INTEGER DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS stats (
            id INTEGER PRIMARY KEY,
            sent INTEGER DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS mensagens_enviadas (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            telefone TEXT NOT NULL,
            texto TEXT NOT NULL,
            ts DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS respostas (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            keywords TEXT NOT NULL,
            resposta TEXT NOT NULL,
            ativo INTEGER DEFAULT 1,
            ordem INTEGER DEFAULT 99,
            enviar_audio INTEGER DEFAULT 0,
            media_path TEXT DEFAULT NULL,
            media_tipo TEXT DEFAULT NULL
        );
        CREATE TABLE IF NOT EXISTS configuracoes (
            chave TEXT PRIMARY KEY,
            valor TEXT
        );
        CREATE TABLE IF NOT EXISTS vinculo_pacto (
            telefone TEXT PRIMARY KEY,
            codigo_cliente INTEGER NOT NULL,
            codigo_pessoa INTEGER NOT NULL,
            matricula TEXT,
            nome TEXT,
            data_vinculo DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS conversas (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            telefone TEXT NOT NULL,
            nome TEXT,
            direcao TEXT NOT NULL,
            texto TEXT,
            tipo TEXT DEFAULT 'text',
            ts DATETIME DEFAULT CURRENT_TIMESTAMP,
            lida INTEGER DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_conversas_tel ON conversas(telefone, ts);
        CREATE INDEX IF NOT EXISTS idx_conversas_ts ON conversas(ts DESC);
        CREATE TABLE IF NOT EXISTS horarios_atendimento (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            dias TEXT NOT NULL,
            inicio TEXT NOT NULL,
            fim TEXT NOT NULL,
            modo TEXT NOT NULL DEFAULT 'robo'
        );
        CREATE TABLE IF NOT EXISTS etiquetas (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nome TEXT NOT NULL UNIQUE,
            cor TEXT NOT NULL DEFAULT '#25D366'
        );
        CREATE TABLE IF NOT EXISTS contato_etiquetas (
            telefone TEXT NOT NULL,
            etiqueta_id INTEGER NOT NULL,
            PRIMARY KEY (telefone, etiqueta_id)
        );
        CREATE INDEX IF NOT EXISTS idx_contato_etiquetas_telefone ON contato_etiquetas(telefone);
        CREATE TABLE IF NOT EXISTS conversas_humano (
            telefone TEXT PRIMARY KEY,
            assumida_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS conversas_status (
            telefone TEXT PRIMARY KEY,
            status TEXT NOT NULL DEFAULT 'aberta',
            atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS conversas_robo_ativo (
            telefone TEXT PRIMARY KEY,
            ativado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS automacoes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nome TEXT NOT NULL,
            etiqueta_id INTEGER NOT NULL,
            ativo INTEGER DEFAULT 1,
            criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS automacao_etapas (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            automacao_id INTEGER NOT NULL,
            ordem INTEGER NOT NULL,
            texto TEXT,
            media_path TEXT,
            media_tipo TEXT,
            dias_proxima_etapa INTEGER DEFAULT 1
        );
        CREATE INDEX IF NOT EXISTS idx_automacao_etapas_automacao ON automacao_etapas(automacao_id, ordem);
        CREATE TABLE IF NOT EXISTS automacao_etapa_grupos (
            etapa_id INTEGER NOT NULL,
            etiqueta_id INTEGER NOT NULL,
            PRIMARY KEY (etapa_id, etiqueta_id)
        );
        CREATE TABLE IF NOT EXISTS automacao_etapa_mensagens (
            etapa_id INTEGER NOT NULL,
            mensagem_id INTEGER NOT NULL,
            PRIMARY KEY (etapa_id, mensagem_id)
        );
        CREATE TABLE IF NOT EXISTS contato_automacao_estado (
            telefone TEXT NOT NULL,
            automacao_id INTEGER NOT NULL,
            etapa_atual INTEGER NOT NULL DEFAULT 1,
            entrou_em DATETIME DEFAULT CURRENT_TIMESTAMP,
            proxima_execucao_em DATETIME,
            PRIMARY KEY (telefone, automacao_id)
        );
        CREATE INDEX IF NOT EXISTS idx_contato_automacao_proxima ON contato_automacao_estado(proxima_execucao_em);
        -- Histórico de envios já efetivados por uma automação. contato_automacao_estado
        -- é a FILA (quem ainda vai receber) e perde a linha assim que manda com sucesso
        -- (ver dispararMensagensDaAutomacao) — esse log é só pra mostrar "quem já
        -- recebeu, quando e qual mensagem" na tela de acompanhamento, sem mexer em
        -- nenhuma contagem/lógica existente da fila.
        CREATE TABLE IF NOT EXISTS automacao_envios_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            automacao_id INTEGER NOT NULL,
            telefone TEXT NOT NULL,
            nome TEXT,
            mensagem_nome TEXT,
            enviado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_automacao_envios_log_automacao ON automacao_envios_log(automacao_id, enviado_em);
        CREATE TABLE IF NOT EXISTS automacao_envios_erros_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            automacao_id INTEGER NOT NULL,
            telefone TEXT NOT NULL,
            erro TEXT NOT NULL,
            ocorrido_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_automacao_envios_erros_log_telefone ON automacao_envios_erros_log(telefone);
        CREATE TABLE IF NOT EXISTS mensagens_personalizadas (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nome TEXT NOT NULL,
            texto TEXT NOT NULL,
            media_path TEXT,
            media_tipo TEXT,
            horario_envio TEXT NOT NULL DEFAULT '09:00',
            ativo INTEGER DEFAULT 1,
            total_enviados INTEGER DEFAULT 0,
            criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS mensagem_personalizada_enviada (
            mensagem_id INTEGER NOT NULL,
            telefone TEXT NOT NULL,
            ano INTEGER NOT NULL,
            enviado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (mensagem_id, telefone, ano)
        );
        CREATE TABLE IF NOT EXISTS pacto_inadimplentes (
            telefone TEXT PRIMARY KEY,
            nome TEXT,
            matricula TEXT,
            qtd_parcelas_atrasadas INTEGER,
            valor_total_atrasado REAL,
            dias_atraso_mais_antiga INTEGER,
            atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS pacto_vencem_hoje (
            telefone TEXT PRIMARY KEY,
            nome TEXT,
            matricula TEXT,
            qtd_parcelas INTEGER,
            valor_total REAL,
            atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS pacto_contratos_anuais (
            telefone TEXT PRIMARY KEY,
            nome TEXT,
            matricula TEXT,
            descricao_plano TEXT,
            vigencia_ate DATETIME,
            marco INTEGER,
            atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS pacto_alunos_ativos (
            telefone TEXT PRIMARY KEY,
            nome TEXT,
            matricula TEXT,
            atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS agenda_avaliacoes_hoje (
            appointment_id TEXT PRIMARY KEY,
            telefone TEXT,
            nome TEXT,
            matricula TEXT,
            horario TEXT,
            professor TEXT,
            atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS resgate_exalunos_sorteios (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            telefone TEXT NOT NULL,
            nome TEXT,
            matricula TEXT,
            sorteado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_resgate_exalunos_sorteios_telefone ON resgate_exalunos_sorteios(telefone);
        CREATE TABLE IF NOT EXISTS ia_uso_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            telefone TEXT,
            provedor TEXT NOT NULL,
            modelo TEXT NOT NULL,
            prompt_tokens INTEGER DEFAULT 0,
            completion_tokens INTEGER DEFAULT 0,
            total_tokens INTEGER DEFAULT 0,
            ts DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_ia_uso_log_ts ON ia_uso_log(ts);
        CREATE TABLE IF NOT EXISTS conexao_eventos_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tipo TEXT NOT NULL,
            motivo TEXT,
            ts DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_conexao_eventos_log_ts ON conexao_eventos_log(ts);
        CREATE TABLE IF NOT EXISTS disparo_envios_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            telefone TEXT NOT NULL,
            sucesso INTEGER NOT NULL,
            erro TEXT,
            enviado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_disparo_envios_log_ts ON disparo_envios_log(enviado_em);
        -- Um resumo por EXECUÇÃO de disparo em massa (uma linha por lista
        -- inteira, não por contato — diferente de disparo_envios_log, que é
        -- por contato). Alimenta o card "Disparos de hoje" no painel:
        -- descrição do tipo + total/enviados/falhas + quando terminou, pra
        -- não precisar reconstruir isso a partir do log por contato.
        CREATE TABLE IF NOT EXISTS disparo_execucoes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            descricao TEXT,
            total INTEGER NOT NULL,
            enviados INTEGER NOT NULL,
            falhas INTEGER NOT NULL,
            iniciado_em DATETIME,
            concluido_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_disparo_execucoes_concluido ON disparo_execucoes(concluido_em);
        -- Relatório "Contratos Sem Assinar": lista importada de um PDF do Pacto
        -- (um link por consultora), com checkbox "Assinado" que tira da lista.
        -- UNIQUE(consultora, matricula) permite reimportar a mesma lista sem
        -- duplicar quem já está lá (idempotente) nem perder quem já foi marcado.
        CREATE TABLE IF NOT EXISTS contratos_sem_assinar (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            consultora TEXT NOT NULL,
            nome TEXT NOT NULL,
            matricula TEXT NOT NULL,
            telefone TEXT,
            assinado INTEGER DEFAULT 0,
            assinado_em DATETIME,
            criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(consultora, matricula)
        );
        CREATE INDEX IF NOT EXISTS idx_contratos_sem_assinar_consultora ON contratos_sem_assinar(consultora, assinado);
        -- Dedup de reações (client.on('message_reaction')) — o WhatsApp Web
        -- reenvia reações "antigas" toda vez que a sessão resincroniza (mesmo
        -- comportamento de backlog já visto em mensagens normais), e sem essa
        -- tabela a MESMA reação virava uma linha nova na conversa a cada
        -- reconexão/redeploy, se acumulando pra sempre (encontrado uma reação
        -- com 11 cópias idênticas na conversa de uma aluna).
        CREATE TABLE IF NOT EXISTS reacoes_processadas (
            chave TEXT PRIMARY KEY,
            processado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        -- Números de WhatsApp extras, dedicados só a mandar Disparos em massa
        -- (nunca respondem ninguém) — reduz o risco de o número principal ser
        -- banido pelo alto volume de envio. Cada linha vira uma sessão própria
        -- do whatsapp-web.js (LocalAuth clientId = client_id), independente da
        -- sessão do número principal.
        CREATE TABLE IF NOT EXISTS disparo_numeros (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nome TEXT NOT NULL,
            client_id TEXT NOT NULL UNIQUE,
            ativo INTEGER DEFAULT 1,
            criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        -- Qual(is) número(s) do pool de Disparo mandam cada campanha (mesma
        -- chave de CAMPANHAS_INFO / mensagens_personalizadas.categoria).
        -- numeros_ids é um CSV de disparo_numeros.id: 1 id = exclusivo desse
        -- número; 2+ ids = revezam (round-robin) só entre eles. Sem linha pra
        -- uma campanha = usa todos os números do pool conectados.
        CREATE TABLE IF NOT EXISTS disparo_roteamento (
            campanha_chave TEXT PRIMARY KEY,
            numeros_ids TEXT NOT NULL
        );
        -- Contador de envios por Automação (coluna da tela Roteamento): uma linha por
        -- mensagem aceita, com o canal que saiu — 'api' (API Oficial), 'coex'
        -- (Coexistência) ou 'principal' (WhatsApp Web). chave = id da automação ou
        -- 'gympulse'. Conta a partir do deploy (não há histórico de antes).
        CREATE TABLE IF NOT EXISTS automacao_envios (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            chave TEXT NOT NULL,
            canal TEXT NOT NULL,
            ts DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_automacao_envios_ts ON automacao_envios (ts);
        CREATE TABLE IF NOT EXISTS programacoes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nome TEXT NOT NULL,
            dias TEXT NOT NULL,
            horario TEXT NOT NULL,
            ativo INTEGER DEFAULT 1,
            ultima_execucao_em TEXT,
            criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS programacao_acoes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            programacao_id INTEGER NOT NULL,
            automacao_id INTEGER NOT NULL,
            ordem INTEGER DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_programacao_acoes_prog ON programacao_acoes(programacao_id);
        CREATE TABLE IF NOT EXISTS disparos_agendados (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            descricao TEXT,
            total INTEGER,
            data TEXT NOT NULL,
            horario TEXT NOT NULL,
            job_json TEXT NOT NULL,
            executado INTEGER DEFAULT 0,
            criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS integracao_programacoes (
            chave TEXT PRIMARY KEY,
            dias TEXT NOT NULL,
            horario TEXT NOT NULL,
            ativo INTEGER DEFAULT 1,
            ultima_execucao_em TEXT
        );
        CREATE TABLE IF NOT EXISTS relatorio_dispensados (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tipo TEXT NOT NULL,
            telefone TEXT NOT NULL,
            dispensado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(tipo, telefone)
        );
        CREATE TABLE IF NOT EXISTS ia_exemplos_consultoras (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            telefone TEXT,
            pergunta_cliente TEXT NOT NULL,
            resposta_consultora TEXT NOT NULL,
            embedding TEXT NOT NULL,
            origem_conversa_id INTEGER,
            criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_ia_exemplos_criado ON ia_exemplos_consultoras(criado_em);
        -- Índice único parcial: só entra em conflito quando origem_conversa_id
        -- vem preenchido (backfill histórico) — evita reimportar a mesma
        -- mensagem se o botão "Importar Histórico" for clicado de novo. As
        -- indexações em tempo real (registrarMensagemEnviada) deixam essa
        -- coluna NULL, e SQLite permite múltiplos NULL num índice único.
        CREATE UNIQUE INDEX IF NOT EXISTS idx_ia_exemplos_origem ON ia_exemplos_consultoras(origem_conversa_id) WHERE origem_conversa_id IS NOT NULL;
        -- Temporário: marca "Pendente" do Bate Papo, independente do status (aberta/fechada). Só sai pelo botão "Tirar de Pendente".
        CREATE TABLE IF NOT EXISTS conversas_pendentes (
            telefone TEXT PRIMARY KEY,
            marcado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
    `);
    // A primeira versão da aba gravava "pendente" como status da conversa: passa pra marca própria e devolve o status "aberta".
    try {
        await db.run("INSERT OR IGNORE INTO conversas_pendentes (telefone) SELECT telefone FROM conversas_status WHERE status = 'pendente'");
        await db.run("UPDATE conversas_status SET status = 'aberta' WHERE status = 'pendente'");
    } catch (e) { console.error('⚠️ Migração das conversas pendentes:', e.message); }
    try { await db.exec(`ALTER TABLE programacao_acoes ADD COLUMN intervalo_depois_segundos INTEGER DEFAULT 60`); } catch (e) { }
    // "automacao" = roda Importar Lista (sincroniza a fila com quem tem a
    // etiqueta agora); "disparo" = roda Disparar Mensagens (manda pra quem já
    // está na fila). Default 'disparo' preserva o comportamento das
    // programações criadas antes dessa distinção existir (só disparavam).
    try { await db.exec(`ALTER TABLE programacao_acoes ADD COLUMN tipo TEXT DEFAULT 'disparo'`); } catch (e) { }
    // Chave da Campanha Rápida (ex: 'aniversariantes') quando a ação foi
    // escolhida pelo atalho "Disparo" — só pra reabrir o seletor certo ao
    // editar; a automação-alvo em si já está resolvida em automacao_id.
    try { await db.exec(`ALTER TABLE programacao_acoes ADD COLUMN campanha_chave TEXT DEFAULT NULL`); } catch (e) { }
    // Nome do número do pool de Disparo que mandou aquela mensagem (não o id
    // — assim o relatório continua mostrando quem mandou mesmo se o número
    // for removido do pool depois). NULL pros envios antigos, de antes dessa
    // feature existir.
    try { await db.exec(`ALTER TABLE disparo_envios_log ADD COLUMN numero_envio TEXT DEFAULT NULL`); } catch (e) { }
    // Descrição do que foi disparado (nome da Mensagem Personalizada usada, ou
    // um resumo do texto quando digitado na hora) — disparo_envios_log nunca
    // guardou o texto/mídia enviado de verdade, só telefone e sucesso/erro;
    // sem isso não tinha como saber, olhando o histórico depois, do que se
    // tratava aquele envio. NULL pros envios antigos, de antes dessa feature existir.
    try { await db.exec(`ALTER TABLE disparo_envios_log ADD COLUMN descricao TEXT DEFAULT NULL`); } catch (e) { }
    // Canal de origem do contato/mensagem ('whatsapp' ou 'instagram') — leads
    // e conversas continuam com a mesma chave opaca (telefone ou IGSID do
    // Instagram), só ganham essa coluna a mais pra saber por onde falar com
    // esse contato e pra filtrar relatórios/limpezas específicas de canal.
    try { await db.exec(`ALTER TABLE leads ADD COLUMN canal TEXT DEFAULT 'whatsapp'`); } catch (e) { }
    try { await db.exec(`ALTER TABLE conversas ADD COLUMN canal TEXT DEFAULT 'whatsapp'`); } catch (e) { }
    // ID da mensagem de verdade no WhatsApp — sem isso não tinha como editar
    // ou excluir depois uma mensagem já enviada (precisa desse id pra achar a
    // mensagem de novo no WhatsApp Web e chamar edit()/delete() nela). Só fica
    // populado pra mensagens enviadas DEPOIS dessa coluna existir — histórico
    // antigo não tem como ganhar editar/excluir retroativamente.
    try { await db.exec(`ALTER TABLE conversas ADD COLUMN msg_id TEXT DEFAULT NULL`); } catch (e) { }
    // Confirmação REAL de entrega, direto do WhatsApp (ver client.on('message_ack')
    // mais abaixo) — mesmo modelo do próprio app: 1 = ✓ (saiu pro servidor),
    // 2 = ✓✓ cinza (chegou no aparelho), 3 = ✓✓ azul (lida), -1 = erro real de
    // entrega. Sem isso não tinha NENHUMA forma confiável de saber se uma
    // mensagem "sem erro" de fato chegou — client.sendMessage(waitUntilMsgSent)
    // resolvendo sem lançar erro NÃO é garantia de entrega de verdade (achado
    // ao vivo num incidente real: mensagem "enviada com sucesso" só descoberta
    // como nunca entregue quando a aluna confirmou que não recebeu nada).
    try { await db.exec(`ALTER TABLE conversas ADD COLUMN ack INTEGER DEFAULT NULL`); } catch (e) { }
    // Motivo que a Meta devolveu quando a entrega falhou (ack=-1), já traduzido
    // pro operador (ver descreverFalhaMeta). Antes a bolha só mostrava ⚠️ sem
    // dizer o porquê, e uma semana de recusas por PAGAMENTO (27/11–03/12/26)
    // passou como "falha qualquer" até alguém ir ler os logs.
    try { await db.exec(`ALTER TABLE conversas ADD COLUMN erro_envio TEXT DEFAULT NULL`); } catch (e) { }
    // Mensagem disparada (automação/campanha/reenvio de falhas) nasce oculta do
    // Bate Papo ao Vivo — foi mandada de verdade pro WhatsApp, só não aparece na
    // tela até o aluno responder (pedido do usuário: disparo não é conversa até
    // virar uma). Quando chega uma mensagem 'in' desse telefone, salvarNaConversa
    // revela (oculto=0) todo o histórico oculto dele ANTES de gravar a resposta,
    // pra consultora ver o contexto completo (o que foi mandado + a resposta).
    try { await db.exec(`ALTER TABLE conversas ADD COLUMN oculto INTEGER DEFAULT 0`); } catch (e) { }
    // Dedup de mensagens do webhook do Instagram — a Meta não garante entrega
    // única, pode reenviar o MESMO evento se a resposta demorar/falhar. Sem
    // isso, uma reentrega processava a mensagem de novo (lead duplicado,
    // robô respondendo duas vezes). Fica numa tabela (não só em memória)
    // porque o processo reinicia com frequência (deploys).
    try {
        await db.exec(`CREATE TABLE IF NOT EXISTS instagram_mensagens_processadas (
            mid TEXT PRIMARY KEY,
            processado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        )`);
    } catch (e) { console.error('Erro ao criar tabela de dedup do Instagram:', e.message); }
    // Mesmo motivo/padrão acima, só que pro webhook do WhatsApp Business Cloud
    // API — a Meta reenvia o mesmo evento (wamid) se a resposta demorar/falhar.
    try {
        await db.exec(`CREATE TABLE IF NOT EXISTS whatsapp_cloud_mensagens_processadas (
            wamid TEXT PRIMARY KEY,
            processado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        )`);
    } catch (e) { console.error('Erro ao criar tabela de dedup do WhatsApp Business API:', e.message); }
    // Por qual número da API Oficial (phone_number_id) cada contato falou por
    // último — com a Coexistência ativa chegam webhooks de DOIS números (o
    // 8411 configurado e o do WhatsApp Business App do celular), e a resposta
    // precisa sair pelo mesmo número, senão a Meta recusa com "Re-engagement
    // message" (o contato nunca falou com o outro número, sem janela de 24h).
    try {
        await db.exec(`CREATE TABLE IF NOT EXISTS whatsapp_cloud_rota (
            telefone TEXT PRIMARY KEY,
            phone_number_id TEXT NOT NULL,
            atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        )`);
    } catch (e) { console.error('Erro ao criar tabela de rota do WhatsApp Business API:', e.message); }

    // Semeia as programações automáticas que antes eram horários fixos no
    // código (Situação Financeira às 06:05, dias úteis) — agora editável em
    // Integração → "Criar Programação". Só roda se a chave ainda não
    // existir, pra não sobrescrever o que o usuário já configurou.
    // "Importar Contatos do Pacto" não tinha automático antes, então não
    // ganha semente — fica sem programação até o usuário criar uma. Agenda
    // de Avaliação também não ganha mais semente: virou ciclo automático
    // próprio de hora em hora (ver setInterval em processarAgendaAvaliacao),
    // então uma programação diária fixa aqui só duplicaria esforço à toa.
    try {
        await db.run(`INSERT OR IGNORE INTO integracao_programacoes (chave, dias, horario, ativo) VALUES ('situacao_financeira', '1,2,3,4,5', '06:05', 1)`);
        // Todos os dias da semana (não só úteis, diferente da Situação
        // Financeira) — cada aluno só bate um marco (30/20/10 dias) por vez, e
        // pular um sábado/domingo faria perder o marco de quem vence naquele
        // dia. Horário de madrugada porque a varredura é sequencial (rate limit
        // de 1 req/s da Pacto nesse endpoint) e leva mais de 1h pra base atual.
        await db.run(`INSERT OR IGNORE INTO integracao_programacoes (chave, dias, horario, ativo) VALUES ('contratos_anuais', '0,1,2,3,4,5,6', '04:00', 1)`);
    } catch (e) { console.error('Erro ao semear programações de integração:', e.message); }

    // relatorio_dispensados ganhou uma coluna "motivo" (cada relatório passou
    // a ter 2 checkboxes independentes em vez de 1) — SQLite não deixa alterar
    // UNIQUE via ALTER TABLE, então recria a tabela (rename → cria nova →
    // copia o que já existia como motivo 'corrigido' → apaga a antiga).
    try {
        const colsRelatorio = await db.all("PRAGMA table_info(relatorio_dispensados)");
        const jaTemMotivo = colsRelatorio.some(c => c.name === 'motivo');
        if (!jaTemMotivo) {
            await db.exec(`ALTER TABLE relatorio_dispensados RENAME TO relatorio_dispensados_old`);
            await db.exec(`
                CREATE TABLE relatorio_dispensados (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    tipo TEXT NOT NULL,
                    motivo TEXT NOT NULL,
                    telefone TEXT NOT NULL,
                    dispensado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE(tipo, motivo, telefone)
                )
            `);
            await db.run(`INSERT INTO relatorio_dispensados (tipo, motivo, telefone, dispensado_em) SELECT tipo, 'corrigido', telefone, dispensado_em FROM relatorio_dispensados_old`);
            await db.exec(`DROP TABLE relatorio_dispensados_old`);
        }
    } catch (e) { console.error('Erro na migração de relatorio_dispensados:', e.message); }

    // Migração única: contato_automacao_estado.ultimo_erro é apagado sempre que
    // o contato sai da fila (sucesso no reenvio, automação pausada, etiqueta
    // removida etc) — não serve de histórico permanente. Copia os erros que
    // estão na fila HOJE pro log persistente (automacao_envios_erros_log) uma
    // única vez, pra quem já aparece no Relatório de Erros não sumir da lista
    // quando o relatório passar a ler só do log novo.
    try {
        const jaMigrouErros = await db.get("SELECT valor FROM configuracoes WHERE chave = 'automacao_erros_log_migrado'");
        if (!jaMigrouErros) {
            await db.run(`
                INSERT INTO automacao_envios_erros_log (automacao_id, telefone, erro, ocorrido_em)
                SELECT automacao_id, telefone, ultimo_erro, ultimo_erro_em FROM contato_automacao_estado WHERE ultimo_erro IS NOT NULL
            `);
            await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['automacao_erros_log_migrado', 'true']);
        }
    } catch (e) { console.error('Erro ao migrar erros de automação existentes pro log persistente:', e.message); }

    // Migração única: agenda_avaliacoes_hoje tinha telefone como chave, o que
    // significava que agendamento SEM WhatsApp válido nunca era salvo (não tem
    // chave pra salvar) — ficava invisível na tela, sem jeito de corrigir o
    // número antes de automatizar. A chave vira appointment_id (sempre existe,
    // venha ou não WhatsApp junto) e telefone passa a ser um campo comum, editável.
    try {
        const colsAgenda = await db.all("PRAGMA table_info(agenda_avaliacoes_hoje)");
        const telefoneEhChave = colsAgenda.some(c => c.name === 'telefone' && c.pk === 1);
        if (telefoneEhChave) {
            await db.exec(`ALTER TABLE agenda_avaliacoes_hoje RENAME TO agenda_avaliacoes_hoje_old`);
            await db.exec(`
                CREATE TABLE agenda_avaliacoes_hoje (
                    appointment_id TEXT PRIMARY KEY,
                    telefone TEXT,
                    nome TEXT,
                    matricula TEXT,
                    horario TEXT,
                    professor TEXT,
                    atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP
                )
            `);
            await db.run(`
                INSERT OR IGNORE INTO agenda_avaliacoes_hoje (appointment_id, telefone, nome, matricula, horario, professor, atualizado_em)
                SELECT COALESCE(appointment_id, telefone), telefone, nome, matricula, horario, professor, atualizado_em FROM agenda_avaliacoes_hoje_old
            `);
            await db.exec(`DROP TABLE agenda_avaliacoes_hoje_old`);
        }
    } catch (e) { console.error('Erro na migração de agenda_avaliacoes_hoje:', e.message); }

    // Corrige duplicatas de leads.telefone (telefone é PRIMARY KEY, mas
    // algumas escaparam disso — ver mesclarLeadsDuplicados). Roda toda vez
    // no início — é barato (uma leitura da tabela toda) e não faz nada se
    // não houver duplicata, então serve de rede de segurança permanente.
    // Também exposta em POST /api/admin/mesclar-leads-duplicados pra rodar
    // sob demanda, sem depender de um restart do processo.
    await mesclarLeadsDuplicados();
    await mesclarConversasDuplicadas();

    // Rede de segurança do Horário de Funcionamento (robô assume depois de N
    // segundos sem resposta humana): liga por padrão com 180s na primeira vez
    // que o servidor sobe com essa feature — pedido explícito do usuário pra
    // já valer sem precisar abrir Configurações e marcar o checkbox à toa.
    // INSERT OR IGNORE: só define o padrão se a chave nunca existiu; depois
    // disso, quem decide é o usuário salvando o formulário normalmente.
    try {
        await db.run("INSERT OR IGNORE INTO configuracoes (chave, valor) VALUES ('horario_fallback_ativo', 'true')");
        await db.run("INSERT OR IGNORE INTO configuracoes (chave, valor) VALUES ('horario_fallback_segundos', '180')");
    } catch (e) { console.error('Erro ao definir padrão da rede de segurança de horário:', e.message); }

    // Adiciona colunas novas se migrando de versão anterior
    // 'whatsapp_web' (sessão via QR/pareamento, padrão de sempre) ou
    // 'cloud_api' (WhatsApp Business Cloud API — sem sessão de navegador,
    // sempre pronto assim que Token de Acesso + Phone Number ID estiverem
    // salvos em Configurações). Ver singleton logo abaixo de reidratarPoolNaInicializacao().
    try { await db.exec(`ALTER TABLE disparo_numeros ADD COLUMN tipo TEXT NOT NULL DEFAULT 'whatsapp_web'`); } catch (e) { }
    // Só existe na linha 'cloud_api' (a de "WhatsApp Business API" em Números de
    // Envio) — checkbox "Habilitar a API como Bate Papo" (pedido do usuário,
    // 04/09): quando ligado, uma resposta MANUAL pelo Bate Papo pra um contato
    // do número Principal usa essa API como rede de segurança se o Principal
    // estiver desconectado no momento, em vez de simplesmente falhar (ver
    // POST /api/conversas/:telefone/enviar). Desligado por padrão — número
    // físico diferente do que o aluno está acostumado a falar, então é opt-in.
    try { await db.exec(`ALTER TABLE disparo_numeros ADD COLUMN bate_papo_fallback INTEGER DEFAULT 0`); } catch (e) { }
    // Nome do template aprovado na Meta pra essa mensagem + ordem das variáveis
    // (JSON: { nome, variaveis: ['nome','matricula',...] }) — usado como 2ª
    // tentativa via WhatsApp Business API quando o texto livre falha (contato
    // fora da janela de 24h). NULL = mensagem sem template (cai direto pro
    // número principal se o texto livre falhar). Ver seedTemplatesWhatsappCloud.
    try { await db.exec(`ALTER TABLE mensagens_personalizadas ADD COLUMN template_whatsapp TEXT DEFAULT NULL`); } catch (e) { }
    // Nome REAL do template como foi submetido pra Meta (slugifyNomeTemplate
    // calculado uma única vez, na hora da submissão) — sincronizarTemplatesAprovados
    // usa esse valor gravado em vez de recalcular a partir do nome ATUAL da
    // mensagem toda vez. Sem isso, editar o nome de uma mensagem ainda
    // "aguardando aprovação" mudava o nome esperado do template e a
    // sincronização nunca mais achava o template certo (travava pra sempre em
    // "aguardando", mesmo com o template original já aprovado na Meta pelo
    // nome antigo). Também usado pra travar a edição do nome nesse meio-tempo
    // (ver PUT /api/mensagens-personalizadas/:id).
    try { await db.exec(`ALTER TABLE mensagens_personalizadas ADD COLUMN template_submetido_nome TEXT DEFAULT NULL`); } catch (e) { }
    try { await db.exec(`ALTER TABLE respostas ADD COLUMN media_path TEXT DEFAULT NULL`); } catch (e) { }
    try { await db.exec(`ALTER TABLE respostas ADD COLUMN media_tipo TEXT DEFAULT NULL`); } catch (e) { }
    try { await db.exec(`ALTER TABLE respostas ADD COLUMN etiqueta_id INTEGER DEFAULT NULL`); } catch (e) { }
    // Nome do contato importado via planilha (antes de ele mandar a primeira mensagem)
    try { await db.exec(`ALTER TABLE leads ADD COLUMN nome TEXT DEFAULT NULL`); } catch (e) { }
    try { await db.exec(`ALTER TABLE leads ADD COLUMN origem TEXT DEFAULT NULL`); } catch (e) { }
    // Matrícula editada manualmente na Audiência — separada de vinculo_pacto (que
    // exige codigo_cliente/codigo_pessoa) pra permitir contato sem vínculo formal
    // com o Pacto ainda assim ter uma matrícula cadastrada (mesmo padrão do nome).
    try { await db.exec(`ALTER TABLE leads ADD COLUMN matricula TEXT DEFAULT NULL`); } catch (e) { }
    try { await db.exec(`ALTER TABLE leads ADD COLUMN data_nascimento TEXT DEFAULT NULL`); } catch (e) { }
    // Se a etapa tem mensagens da biblioteca (Mensagens Personalizadas) anexadas
    // e mais de uma, manda uma diferente por contato em vez de sempre a mesma.
    try { await db.exec(`ALTER TABLE automacao_etapas ADD COLUMN envio_aleatorio INTEGER DEFAULT 0`); } catch (e) { }
    // Mensagem sorteada (de entre as anexadas nas etapas da automação) que
    // esse contato específico vai receber quando o disparo dessa automação
    // rodar em Disparos — cada contato recebe UMA, escolhida na hora do
    // disparo se ainda não tiver uma atribuída, e mantém a mesma depois.
    try { await db.exec(`ALTER TABLE contato_automacao_estado ADD COLUMN mensagem_id INTEGER DEFAULT NULL`); } catch (e) { }
    // Guarda o motivo da última falha de envio (ex: "número não tem WhatsApp",
    // timeout) pra mostrar na tela de acompanhamento — antes só ficava no log
    // do servidor, staff não tinha como saber por que um contato específico
    // nunca recebe a mensagem sem pedir pra checar o Railway.
    try { await db.exec(`ALTER TABLE contato_automacao_estado ADD COLUMN ultimo_erro TEXT DEFAULT NULL`); } catch (e) { }
    try { await db.exec(`ALTER TABLE contato_automacao_estado ADD COLUMN ultimo_erro_em DATETIME DEFAULT NULL`); } catch (e) { }
    // Conta falhas SEGUIDAS desse contato nessa automação (zera implicitamente
    // ao sair da fila, seja por sucesso ou por desistência — a linha some).
    // Sem isso, um número permanentemente inválido ("sem WhatsApp", "Lid is
    // missing") ficava sendo tentado todo santo dia pra sempre: foi o que
    // acumulou 93 contatos travados desde dias atrás na automação Resgate
    // Ex-Aluno até alguém limpar na mão.
    try { await db.exec(`ALTER TABLE contato_automacao_estado ADD COLUMN falhas_consecutivas INTEGER DEFAULT 0`); } catch (e) { }
    // Janela de horário permitida pra automação mandar mensagem (HH:mm) — vazio = sem restrição
    try { await db.exec(`ALTER TABLE automacoes ADD COLUMN horario_inicio TEXT DEFAULT NULL`); } catch (e) { }
    try { await db.exec(`ALTER TABLE automacoes ADD COLUMN horario_fim TEXT DEFAULT NULL`); } catch (e) { }
    // Se, ao concluir a última etapa, a etiqueta que disparou a automação some do contato (padrão: sim)
    try { await db.exec(`ALTER TABLE automacoes ADD COLUMN remove_etiqueta_ao_concluir INTEGER DEFAULT 1`); } catch (e) { }
    // Contador histórico de quantos contatos já terminaram a automação inteira
    try { await db.exec(`ALTER TABLE automacoes ADD COLUMN total_concluidos INTEGER DEFAULT 0`); } catch (e) { }
    // Unidade do "Aguardar X" de cada etapa — 'dias' (produção) ou 'horas' (testar rápido)
    try { await db.exec(`ALTER TABLE automacao_etapas ADD COLUMN unidade_tempo TEXT DEFAULT 'dias'`); } catch (e) { }
    // Distingue mensagem enviada pelo robô (regra/IA/automação) de mensagem
    // digitada por um atendente humano (dashboard ou direto no celular vinculado)
    // — mostra o rótulo certo ("🤖 Bot" vs "👤 Atendente") no Bate Papo ao Vivo.
    try { await db.exec(`ALTER TABLE conversas ADD COLUMN manual INTEGER DEFAULT 0`); } catch (e) { }
    // Caminho do arquivo (imagem/documento/vídeo/figurinha) salvo em
    // public/uploads pra poder ser aberto clicando na bolha do Bate Papo ao
    // Vivo — antes a mídia recebida nunca era baixada, só o rótulo do tipo.
    try { await db.exec(`ALTER TABLE conversas ADD COLUMN media_path TEXT DEFAULT NULL`); } catch (e) { }
    // Etiqueta temporária (ex: "Desafio 30 dias"): duracao_dias define quanto
    // tempo ela dura DESDE QUE APLICADA em CADA contato — a etiqueta em si
    // nunca "acaba" (continua existindo pra aplicar em gente nova), só a
    // vinculação com aquele contato específico expira sozinha. NULL = etiqueta
    // permanente (comportamento de sempre, sem mudança pra etiquetas atuais).
    try { await db.exec(`ALTER TABLE etiquetas ADD COLUMN duracao_dias INTEGER DEFAULT NULL`); } catch (e) { }
    try { await db.exec(`ALTER TABLE contato_etiquetas ADD COLUMN expira_em DATETIME DEFAULT NULL`); } catch (e) { }
    // "Mensagens Personalizadas" vira biblioteca de VÁRIAS campanhas (não só
    // aniversário) — categoria identifica qual "Campanha Rápida" (Aniversariantes,
    // Inadimplentes, etc) a mensagem pertence. Migração "importa" as que já
    // existiam pelo padrão do NOME (não joga tudo em "aniversariantes" cego —
    // já existiam mensagens de cobrança/ex-aluno na mesma tabela, misturar
    // categoria errada faria elas somem do filtro certo e apareçam no errado).
    // Só mexe em quem ainda não tem categoria nenhuma; o que não reconhece
    // pelo nome fica sem categoria (nunca chuta errado).
    try {
        await db.exec(`ALTER TABLE mensagens_personalizadas ADD COLUMN categoria TEXT DEFAULT NULL`);
        await db.run(`UPDATE mensagens_personalizadas SET categoria = 'aniversariantes' WHERE categoria IS NULL AND nome LIKE 'Aniversário%'`);
        await db.run(`UPDATE mensagens_personalizadas SET categoria = 'inadimplentes' WHERE categoria IS NULL AND nome LIKE 'Cobrança%'`);
        await db.run(`UPDATE mensagens_personalizadas SET categoria = 'ex-alunos' WHERE categoria IS NULL AND (nome LIKE 'Ex Aluno%' OR nome LIKE 'Ex-Aluno%')`);
    } catch (e) { }
    // Ordem escolhida pelo operador na tela de Mensagens (arrastar / ▲▼) — é a
    // ordem do menu "/" do Bate Papo e dos selects de Disparos/Automação.
    // Migração parte da ordem que já aparecia antes (mais nova primeiro), com
    // posições únicas (PUT /api/mensagens-personalizadas/ordem depende disso).
    try {
        await db.exec(`ALTER TABLE mensagens_personalizadas ADD COLUMN ordem INTEGER`);
        await db.run(`UPDATE mensagens_personalizadas SET ordem = (
            SELECT COUNT(*) FROM mensagens_personalizadas m2
             WHERE m2.criado_em > mensagens_personalizadas.criado_em
                OR (m2.criado_em = mensagens_personalizadas.criado_em AND m2.id > mensagens_personalizadas.id)
        )`);
    } catch (e) { }
    await seedTemplatesWhatsappCloud();
    await submeterBacklogTemplatesFaltantes();
    setInterval(sincronizarTemplatesAprovados, 60 * 60 * 1000); // checa aprovação da Meta 1x/hora
    sincronizarTemplatesAprovados();
    setInterval(replicarTemplatesDasAutomacoesParaCoex, 60 * 60 * 1000); // garante os templates na WABA do número em Coexistência
    setTimeout(replicarTemplatesDasAutomacoesParaCoex, 60 * 1000);
    // Agenda de Avaliação Física virou uma janela rolante de 24h (ver
    // processarAgendaAvaliacao) em vez de "hoje" fixo — precisa saber a DATA
    // de cada agendamento (não só o horário) pra combinar as duas e filtrar
    // certo, já que agora um agendamento de amanhã também pode aparecer aqui.
    try { await db.exec(`ALTER TABLE agenda_avaliacoes_hoje ADD COLUMN data TEXT DEFAULT NULL`); } catch (e) { }
    // Marca quando a confirmação desse agendamento específico já foi pedida —
    // de-dup por appointment_id (não por dia civil): sem isso, um agendamento
    // de amanhã visto hoje à noite E de novo amanhã de manhã (ainda dentro da
    // janela de 24h) tomaria confirmação duplicada.
    try { await db.exec(`ALTER TABLE agenda_avaliacoes_hoje ADD COLUMN confirmacao_solicitada_em DATETIME DEFAULT NULL`); } catch (e) { }
    // Resposta do aluno à confirmação (ver tratarRespostaConfirmacaoAF):
    // confirmacao_enviada_em = a mensagem saiu de fato (solicitada_em é só
    // "entrou na fila" — pode esperar a janela de horário); resposta_aluno =
    // null | 'confirmado' | 'remarcar_pendente'; resposta_erro = falha ao
    // gravar na Agenda, pra aparecer na tela.
    try { await db.exec(`ALTER TABLE agenda_avaliacoes_hoje ADD COLUMN confirmacao_enviada_em DATETIME DEFAULT NULL`); } catch (e) { }
    try { await db.exec(`ALTER TABLE agenda_avaliacoes_hoje ADD COLUMN resposta_aluno TEXT DEFAULT NULL`); } catch (e) { }
    try { await db.exec(`ALTER TABLE agenda_avaliacoes_hoje ADD COLUMN resposta_em DATETIME DEFAULT NULL`); } catch (e) { }
    try { await db.exec(`ALTER TABLE agenda_avaliacoes_hoje ADD COLUMN resposta_erro TEXT DEFAULT NULL`); } catch (e) { }
    await submeterTemplatesConfirmacaoAFComBotoes();
    // Cobrança do MQV (ver processarCobrancaMQV): mqv_respondido_em = data do
    // MQV que vale pra essa avaliação (null = não respondeu); mqv_ultimo_slot
    // = último horário de cobrança já tratado (de-dup entre ciclos).
    try { await db.exec(`ALTER TABLE agenda_avaliacoes_hoje ADD COLUMN mqv_respondido_em TEXT DEFAULT NULL`); } catch (e) { }
    try { await db.exec(`ALTER TABLE agenda_avaliacoes_hoje ADD COLUMN mqv_enviados INTEGER DEFAULT 0`); } catch (e) { }
    try { await db.exec(`ALTER TABLE agenda_avaliacoes_hoje ADD COLUMN mqv_ultimo_slot TEXT DEFAULT NULL`); } catch (e) { }
    try { await db.exec(`ALTER TABLE agenda_avaliacoes_hoje ADD COLUMN mqv_ultimo_envio_em DATETIME DEFAULT NULL`); } catch (e) { }
    await submeterTemplateCobrancaMQV();
    await submeterTemplateAtrasoBotoes();
    // Feature "Fluxos" (Flow Builder visual) removida a pedido — limpeza única
    // das tabelas que sobraram de quando ela existia.
    try { await db.exec(`DROP TABLE IF EXISTS fluxos`); } catch (e) { }
    try { await db.exec(`DROP TABLE IF EXISTS contato_estado_fluxo`); } catch (e) { }
    // Garante tabela conversas em instalações antigas
    try { await db.exec(`CREATE TABLE IF NOT EXISTS conversas (id INTEGER PRIMARY KEY AUTOINCREMENT, telefone TEXT NOT NULL, nome TEXT, direcao TEXT NOT NULL, texto TEXT, tipo TEXT DEFAULT 'text', ts DATETIME DEFAULT CURRENT_TIMESTAMP, lida INTEGER DEFAULT 0)`); } catch (e) { }
    try { await db.exec(`CREATE INDEX IF NOT EXISTS idx_conversas_tel ON conversas(telefone, ts)`); } catch (e) { }
    try { await db.exec(`CREATE INDEX IF NOT EXISTS idx_conversas_ts ON conversas(ts DESC)`); } catch (e) { }
    // Limpa contatos falsos de canais/listas de transmissão (@broadcast) que
    // entraram antes do filtro cobrir esse padrão — poluíam a lista de Conversas.
    try { await db.exec(`DELETE FROM conversas WHERE telefone LIKE '%@broadcast'`); } catch (e) { }
    try { await db.exec(`DELETE FROM leads WHERE telefone LIKE '%@broadcast'`); } catch (e) { }

    // stats.sent reflete a contagem real de mensagens registradas em mensagens_enviadas,
    // não mais um contador solto — assim o número do dashboard sempre bate com o histórico exibido.
    const sentCountRow = await db.get('SELECT COUNT(*) as count FROM mensagens_enviadas');
    stats.sent = sentCountRow.count;

    const leadsRows = await db.all('SELECT telefone, mensagens_recebidas FROM leads');
    leadsRows.forEach(row => { leadsSet.add(row.telefone); stats.received += row.mensagens_recebidas; });
    stats.leads = leadsSet.size;

    const respostasCount = await db.get('SELECT COUNT(*) as count FROM respostas');
    if (respostasCount.count === 0) {
        await db.run('INSERT INTO respostas (keywords, resposta, ativo, ordem, enviar_audio) VALUES (?, ?, 1, 1, 1)',
            ['oi,olá,ola,menu,bom dia,boa tarde,boa noite', DEFAULT_RESPONSE_TEXT]);
        console.log('✅ Regra padrão de resposta criada no banco.');
    }

    console.log(`📦 Banco de dados carregado. Leads: ${stats.leads}`);
}

// Cache de nomes de contatos para evitar chamadas repetidas ao WhatsApp
const nomeContatos = new Map();

async function resolverNomeContato(telefone) {
    const num = telefone.replace('@c.us', '').replace('@lid', '');
    if (nomeContatos.has(num)) return nomeContatos.get(num);
    try {
        const vinculo = await db.get('SELECT nome FROM vinculo_pacto WHERE telefone LIKE ?', [`%${num}%`]);
        if (vinculo?.nome) { nomeContatos.set(num, vinculo.nome); return vinculo.nome; }
    } catch (_) { }
    try {
        // Contato criado manualmente ou importado por planilha — nunca mandou
        // mensagem, então não tem pushname nem entrada em vinculo_pacto, mas já
        // tem nome cadastrado em leads (mesma fonte usada na tela de Contatos).
        const lead = await db.get(
            'SELECT nome FROM leads WHERE telefone = ? OR telefone = ? OR telefone = ?',
            [num, `${num}@c.us`, `${num}@lid`]
        );
        if (lead?.nome) { nomeContatos.set(num, lead.nome); return lead.nome; }
    } catch (_) { }
    return num;
}

// Matrícula do aluno, pro placeholder {matricula} em Regras/Automação —
// vem do mesmo vínculo com o CRM Pacto usado na coluna Matrícula de Contatos.
// Sem vínculo (contato que nunca se matriculou/nunca conversou sobre isso),
// devolve string vazia — o placeholder some da mensagem em vez de mostrar "null".
// Cache com validade: antes ele nunca expirava e guardava também o "sem matrícula", então quem foi consultado ANTES do GymFit mandar a matrícula
// (ou antes de alguém digitá-la em Contatos) ficava sem o #matrícula no Bate Papo até o servidor reiniciar. Agora o vazio vale poucos segundos,
// a matrícula alguns minutos, e toda gravação de matrícula (GymFit, Contatos, importações) zera o cache — qualquer caminho esquecido se corrige sozinho.
// Matrícula como o ALUNO a conhece e digita (Agenda, recepção): 4 dígitos, sem os zeros extras que o GymFit/Pacto guardam ("006666" → "6666";
// "000123" → "0123"; 5+ dígitos ficam como estão). Só pra texto que vai pro aluno — banco, chaves e consultas continuam com a forma completa.
function matriculaParaAluno(m) {
    const d = String(m ?? '').replace(/\D/g, '');
    if (!d) return '';
    return d.replace(/^0+(?=\d)/, '').padStart(4, '0');
}
const matriculaContatos = new Map(); // num -> { matricula, ate }
const MATRICULA_CACHE_OK_MS = 5 * 60 * 1000;
const MATRICULA_CACHE_VAZIO_MS = 15 * 1000;
function limparCacheMatriculas() { matriculaContatos.clear(); }
async function resolverMatriculaContato(telefone) {
    const num = telefone.replace('@c.us', '').replace('@lid', '');
    const emCache = matriculaContatos.get(num);
    if (emCache && emCache.ate > Date.now()) return emCache.matricula;
    const guardar = (matricula) => {
        matriculaContatos.set(num, { matricula, ate: Date.now() + (matricula ? MATRICULA_CACHE_OK_MS : MATRICULA_CACHE_VAZIO_MS) });
        return matricula;
    };
    try {
        // Matrícula digitada manualmente em Contatos tem prioridade (mesma regra
        // usada na coluna Matrícula da tela de Contatos); sem isso, cai pro vínculo
        // automático com o CRM Pacto.
        const lead = await db.get(
            'SELECT matricula FROM leads WHERE telefone = ? OR telefone = ? OR telefone = ?',
            [num, `${num}@c.us`, `${num}@lid`]
        );
        if (lead?.matricula && String(lead.matricula).trim()) return guardar(lead.matricula);
    } catch (_) { }
    try {
        // Reserva: aluno ativo que o GymFit mandou mas cujo contato não tem matrícula gravada em "leads".
        const ativo = await db.get('SELECT matricula FROM pacto_alunos_ativos WHERE (telefone = ? OR telefone = ? OR telefone = ?) AND matricula IS NOT NULL AND TRIM(matricula) != \'\'', [num, `${num}@c.us`, `${num}@lid`]);
        if (ativo?.matricula) return guardar(ativo.matricula);
    } catch (_) { }
    try {
        const vinculo = await db.get('SELECT matricula FROM vinculo_pacto WHERE telefone LIKE ?', [`%${num}%`]);
        return guardar(vinculo?.matricula || '');
    } catch (_) { return ''; }
}

// Substitui {nome}/{nome_completo}/{matricula}/{saudacao}/{parcelas}/{valor}/
// {dias_atrasados}/{horario}/{professor}/{dia} (e a forma com colchetes) por
// dados reais do contato — usado tanto quando o ROBÔ dispara uma regra
// automaticamente quanto no envio manual pelo Bate Papo ao Vivo e em Disparos
// em massa. Sem isso no envio manual, digitar {nome} na caixa de texto manda
// a chave crua pro cliente em vez do nome dele (foi exatamente o bug
// relatado). {parcelas}/{valor}/{dias_atrasados}/{horario}/{professor}/{dia}
// vêm das mesmas tabelas de integração usadas no disparo de automação
// (pacto_inadimplentes/pacto_vencem_hoje/agenda_avaliacoes_hoje) — antes só
// existiam ali, então mandar um template com {horario}/{professor} manualmente
// saía com a chave crua em vez do valor (bug relatado: confirmação de
// avaliação sem hora nem professor). {dia} resolve "hoje"/"amanhã" comparando
// a data do agendamento com a data atual NO MOMENTO DO ENVIO (não da
// varredura) — a Agenda de Avaliação traz compromissos de hoje E de amanhã
// na mesma janela de 24h, e o template tinha "hoje" fixo no texto, então uma
// avaliação de amanhã saía confirmando "hoje" (bug relatado).
// {link_contrato}: link pra o aluno assinar o contrato pelo celular, gerado no GymFit NA HORA do envio (cada link novo cancela o anterior em aberto,
// por isso só é pedido quando a mensagem realmente usa o placeholder). Sem link (aluno sem matrícula vinculada, sem contrato pra assinar ou GymFit
// fora) LANÇA ERRO em vez de devolver vazio: mandar "clique no link: " sem link é pior que não mandar.
const PADRAO_LINK_CONTRATO = /[{[]link_contrato[\]}]/i;
async function resolverLinkContrato(telefone) {
    const matricula = await resolverMatriculaContato(telefone.replace('@c.us', '').replace('@lid', ''));
    if (!matricula) throw new Error(`Contato ${telefone} sem matrícula vinculada — não dá pra gerar o link do contrato.`);
    const link = await obterLinkAssinaturaContrato(matricula);
    if (!link) throw new Error(`Contato ${telefone} → matrícula ${matricula}: GymFit não devolveu link (ver o 404 acima).`);
    return link;
}

// {dias_vencido}: há quantos dias o plano do ex-aluno venceu (esteira "Ex-alunos para reativar"). Vem da fila da reativação (plano_fim guardado na
// sincronização com o GymFit) e é recalculado a cada envio; contato fora da fila → vazio.
const PADRAO_DIAS_VENCIDO = /[{[]dias_vencido[\]}]/i;
async function resolverDiasVencido(telefone) {
    try {
        const num = String(telefone).replace('@c.us', '').replace('@lid', '');
        await garantirTabelaReativacao();
        const linha = await db.get('SELECT plano_fim FROM reativacao_exalunos WHERE telefone = ? OR substr(telefone, -8) = substr(?, -8)', [num, num]);
        if (!linha) return '';
        const dias = moment.tz('America/Sao_Paulo').startOf('day').diff(moment.tz(linha.plano_fim, 'YYYY-MM-DD', 'America/Sao_Paulo'), 'days');
        return dias > 0 ? String(dias) : '';
    } catch (e) {
        console.error(`⚠️ {dias_vencido}: não consegui calcular (${e.message}).`);
        return '';
    }
}

async function substituirPlaceholdersPessoais(texto, telefone) {
    const hora = moment.tz('America/Sao_Paulo').hours();
    const saudacao = hora >= 5 && hora < 12 ? 'Bom dia' : hora >= 12 && hora < 18 ? 'Boa tarde' : 'Boa noite';
    const num = telefone.replace('@c.us', '').replace('@lid', '');
    const nomeContato = await resolverNomeContato(num);
    const nomeExibir = (nomeContato && nomeContato !== num) ? nomeContato.split(' ')[0] : '';
    const nomeCompletoExibir = (nomeContato && nomeContato !== num) ? nomeContato : '';
    const matriculaExibir = matriculaParaAluno(await resolverMatriculaContato(num));
    const inadimplente = await db.get(
        'SELECT * FROM pacto_inadimplentes WHERE telefone = ? OR telefone = ? OR telefone = ?',
        [num, `${num}@c.us`, `${num}@lid`]
    );
    const venceHoje = !inadimplente ? await db.get(
        'SELECT * FROM pacto_vencem_hoje WHERE telefone = ? OR telefone = ? OR telefone = ?',
        [num, `${num}@c.us`, `${num}@lid`]
    ) : null;
    const parcelasExibir = inadimplente ? String(inadimplente.qtd_parcelas_atrasadas)
        : venceHoje ? String(venceHoje.qtd_parcelas) : '';
    const valorExibir = inadimplente ? new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(inadimplente.valor_total_atrasado)
        : venceHoje ? new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(venceHoje.valor_total) : '';
    const diasAtrasadosExibir = inadimplente ? String(inadimplente.dias_atraso_mais_antiga) : '';
    const agendamentoAF = await db.get(
        'SELECT * FROM agenda_avaliacoes_hoje WHERE telefone = ? OR telefone = ? OR telefone = ?',
        [num, `${num}@c.us`, `${num}@lid`]
    );
    const horarioExibir = agendamentoAF?.horario || '';
    const professorExibir = agendamentoAF?.professor || '';
    const hojeYMD = moment.tz('America/Sao_Paulo').format('YYYY-MM-DD');
    const amanhaYMD = moment.tz('America/Sao_Paulo').add(1, 'day').format('YYYY-MM-DD');
    const diaExibir = !agendamentoAF ? '' : agendamentoAF.data === hojeYMD ? 'hoje' : agendamentoAF.data === amanhaYMD ? 'amanhã' : '';
    const linkContratoExibir = PADRAO_LINK_CONTRATO.test(texto) ? await resolverLinkContrato(telefone) : '';
    const diasVencidoExibir = PADRAO_DIAS_VENCIDO.test(texto) ? await resolverDiasVencido(telefone) : '';
    return texto
        .replace(/\[dias_vencido\]/gi, diasVencidoExibir).replace(/{dias_vencido}/gi, diasVencidoExibir)
        .replace(/{saudacao}/gi, saudacao)
        .replace(/\[nome\]/gi, nomeExibir || '')
        .replace(/{nome}/gi, nomeExibir || '')
        .replace(/\[nome_completo\]/gi, nomeCompletoExibir || '')
        .replace(/{nome_completo}/gi, nomeCompletoExibir || '')
        .replace(/\[matricula\]/gi, matriculaExibir || '')
        .replace(/{matricula}/gi, matriculaExibir || '')
        .replace(/\[link_contrato\]/gi, () => linkContratoExibir).replace(/{link_contrato}/gi, () => linkContratoExibir)
        .replace(/\[parcelas\]/gi, parcelasExibir).replace(/{parcelas}/gi, parcelasExibir)
        .replace(/\[valor\]/gi, valorExibir).replace(/{valor}/gi, valorExibir)
        .replace(/\[dias_atrasados\]/gi, diasAtrasadosExibir).replace(/{dias_atrasados}/gi, diasAtrasadosExibir)
        .replace(/\[horario\]/gi, horarioExibir).replace(/{horario}/gi, horarioExibir)
        .replace(/\[professor\]/gi, professorExibir).replace(/{professor}/gi, professorExibir)
        .replace(/\[dia\]/gi, diaExibir).replace(/{dia}/gi, diaExibir);
}

// SQLite CURRENT_TIMESTAMP grava 'YYYY-MM-DD HH:MM:SS' em UTC mas sem indicador
// de fuso — se mandar essa string crua pro navegador, o JS interpreta como hora
// LOCAL (não UTC) e o horário mostrado fica adiantado (no Brasil, 3h a mais).
// Usa isso em toda coluna DATETIME lida direto do banco antes de mandar pro front.
function sqliteTsParaIso(ts) {
    if (!ts) return ts;
    return ts.includes('T') ? ts : ts.replace(' ', 'T') + 'Z';
}

// Lista branca de tipos de mensagem "de verdade" (conversa real) — qualquer
// msg.type fora daqui é ruído de protocolo do WhatsApp (sincronização entre
// aparelhos, notificação de criptografia, mensagem que falhou ao decifrar,
// etc.) e nunca deve virar conversa no Bate Papo ao Vivo. Whitelist em vez de
// blacklist: mais seguro, não depende de prever cada tipo novo de ruído.
const TIPOS_MSG_VALIDOS = new Set(['chat', 'image', 'video', 'audio', 'ptt', 'document', 'sticker', 'location', 'vcard', 'multi_vcard']);

// Detecta o tipo de uma mensagem do whatsapp-web.js a partir de msg.type.
// Compartilhado entre o handler de recebidas e o de enviadas (message_create).
function detectarTipoMsg(msg) {
    if (msg.type === 'image') return 'image';
    if (msg.type === 'audio' || msg.type === 'ptt') return 'audio';
    if (msg.type === 'video') return 'video';
    if (msg.type === 'document') return 'document';
    if (msg.type === 'sticker') return 'sticker';
    if (msg.type === 'location') return 'location';
    if (msg.type === 'vcard' || msg.type === 'multi_vcard') return 'contact';
    return 'text';
}

// Texto de exibição quando a mensagem não tem corpo (msg.body vazio) — evita
// mostrar o placeholder cru "[text]" pra tipos que a gente não trata melhor.
const TIPO_LABEL_FALLBACK = {
    image: '[imagem]', audio: '[áudio]', video: '[vídeo]', document: '[documento]',
    sticker: '[figurinha]', location: '[localização]', contact: '[contato compartilhado]',
    text: '[mensagem sem texto]'
};

// Salva mensagem na tabela de conversas (in ou out) e emite evento Socket.IO
// tsReal (opcional): timestamp de verdade do WhatsApp (msg.timestamp, em
// segundos) — quando informado, usa esse em vez de "agora". Sem isso, uma
// mensagem sincronizada em lote (ex: reconexão trazendo histórico) fica com
// o horário de quando o robô processou, não o horário real da mensagem.
async function salvarNaConversa(telefone, nome, direcao, texto, tipo = 'text', tsReal = null, manual = false, mediaPath = null, canal = 'whatsapp', msgId = null, oculto = false) {
    const num = telefone.replace('@c.us', '').replace('@lid', '');
    // Aluno respondeu — revela pro Bate Papo todo o histórico de disparo que
    // estava oculto desse telefone (na ordem em que foi mandado) ANTES de
    // gravar a resposta dele, senão a resposta aparece "solta", sem o disparo
    // que a motivou.
    if (direcao === 'in') await revelarHistoricoOculto(num);
    const ts = tsReal ? new Date(tsReal * 1000).toISOString() : new Date().toISOString();
    const lida = direcao === 'out' ? 1 : 0;
    // Toda mensagem 'out' só chega aqui DEPOIS de um envio que não lançou
    // erro — ou seja, o WhatsApp já aceitou pra envio de verdade, mesmo que
    // o msg_id não tenha vindo (whatsapp-web.js às vezes devolve undefined
    // mesmo em envio bem-sucedido). Nasce com ack=1 (✓ Enviado) em vez de
    // NULL ("sem confirmação"), pra não aparecer como se não tivesse sido
    // entregue quando na real já foi. Upgrade pra 2/3 (✓✓/✓✓✓) continua
    // vindo depois via message_ack, quando o msg_id é conhecido.
    const ackInicial = direcao === 'out' ? 1 : null;

    // Guarda primária: mesmo msg_id (id real do WhatsApp) já salvo antes.
    // Sessão instável faz o WhatsApp Web reconectar várias vezes seguidas e,
    // em cada reconexão, reenviar via client.on('message')/message_create o
    // mesmo lote de mensagens recentes como se fossem novas — sem checar o id
    // de verdade, cada reconexão duplicava um balão inteiro (ex: "Oi" 4x =
    // 4 reconexões reenviando a mesma mensagem).
    if (msgId) {
        const msgIdJaSalvo = await db.get('SELECT 1 FROM conversas WHERE msg_id = ? LIMIT 1', msgId);
        if (msgIdJaSalvo) {
            console.log(`⚠️ Mensagem duplicada descartada por msg_id já existente (${num}, ${direcao}): ${msgId}`);
            return null;
        }
    }

    // Guarda secundária (sem msg_id disponível): a MESMA mensagem (mesmo
    // telefone, direção e texto) chegando aqui de novo é quase certamente o
    // mesmo envio processado duas vezes (double-submit do formulário, eco do
    // celular não reconhecido, automação disparando duas vezes, ou o mesmo
    // reenvio de histórico do caso acima quando o msg.id não veio).
    // Com tsReal informado, o "ts" gravado é o horário de VERDADE da mensagem
    // (pode ser de minutos/horas atrás) — comparar contra datetime('now') não
    // pega reenvios, já que o segundo reenvio chega bem depois da janela de
    // "-2 seconds" só porque o RELÓGIO andou, não porque a mensagem é outra.
    // Nesse caso a checagem certa é bater o ts exato (reenvio da mesma
    // mensagem carrega o mesmíssimo timestamp original). Sem tsReal (mensagem
    // gerada agora, ts = new Date().toISOString()), mantém a janela de 2s.
    // Mídia da API Oficial fica só na guarda primária (o wamid é sempre
    // único, e o webhook já descarta reentrega pelo mesmo wamid): o texto
    // dela costuma ser só o selo do tipo ("[imagem]"), igual pra toda foto
    // sem legenda — duas fotos seguidas (ex: comprovante + print) cairiam
    // aqui como "duplicata". No Principal continua valendo: lá essa guarda
    // também segura o eco de mídia mandada pelo painel quando o
    // whatsapp-web.js não devolveu o id no envio.
    const midiaCloudComId = canal === 'whatsapp_cloud' && msgId && tipo !== 'text';
    if (texto && !midiaCloudComId) {
        // ts é gravado em ISO 8601 ("...T...Z"), formato diferente do que
        // datetime('now') devolve ("AAAA-MM-DD HH:MM:SS", com espaço em vez
        // de T) — comparar os dois direto (>=) é comparação de string pura
        // (TEXT affinity, sem parsing de data), e 'T' (0x54) sempre vence
        // espaço (0x20) no 11º caractere, fazendo QUALQUER ts do mesmo dia
        // bater como "recente" independente do horário real. Envolver os
        // dois lados em datetime(...) normaliza o formato antes de comparar.
        const duplicataRecente = tsReal
            ? await db.get(
                `SELECT 1 FROM conversas WHERE telefone = ? AND direcao = ? AND texto = ? AND datetime(ts) = datetime(?) LIMIT 1`,
                [num, direcao, texto, ts]
            )
            : await db.get(
                `SELECT 1 FROM conversas WHERE telefone = ? AND direcao = ? AND texto = ? AND datetime(ts) >= datetime('now', '-2 seconds') LIMIT 1`,
                [num, direcao, texto]
            );
        if (duplicataRecente) {
            console.log(`⚠️ Mensagem duplicada descartada (${num}, ${direcao}): "${texto.slice(0, 40)}"`);
            return null;
        }
    }
    const resultado = await db.run(
        'INSERT INTO conversas (telefone, nome, direcao, texto, tipo, ts, lida, manual, media_path, canal, msg_id, ack, oculto) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [num, nome || num, direcao, texto, tipo, ts, lida, manual ? 1 : 0, mediaPath, canal, msgId, ackInicial, oculto ? 1 : 0]
    );

    // Mensagem oculta (disparo ainda sem resposta) não deve aparecer no Bate
    // Papo nem reabrir uma conversa fechada — pro atendente ela simplesmente
    // não existe ainda. Continua contando pra "Mensagens Enviadas"/estatísticas
    // normalmente (foi mandada de verdade), só não entra na UI da conversa.
    if (oculto) return resultado.lastID;

    // Conta não lidas deste telefone
    const naoLidas = await db.get('SELECT COUNT(*) as c FROM conversas WHERE telefone=? AND lida=0 AND direcao="in"', num);
    // matricula precisa vir junto aqui: quando esse telefone ainda não estava
    // carregado no mapa de contatos do front (conversa nova, ou revelada de
    // oculto agora mesmo — ver revelarHistoricoOculto), o contato é criado só
    // com o que vier neste evento. Sem a matrícula aqui, cabeçalho e lista do
    // Bate Papo ficam sem "#matrícula" até a página ser recarregada (aí sim
    // /api/conversas resolve certo).
    const matriculaEvento = await resolverMatriculaContato(num);
    io.emit('nova_mensagem', { id: resultado.lastID, telefone: num, nome: nome || num, texto, direcao, tipo, ts, nao_lidas: naoLidas.c, manual, media_path: mediaPath, canal, ack: ackInicial, matricula: matriculaEvento });

    // ALERTA CRM: o aluno escreveu AGORA (mensagens antigas reenviadas pelo WhatsApp na reconexão não contam) e está pendente numa esteira do CRM
    // do GymFit — o painel mostra o aviso amarelo. Em segundo plano: nunca atrasa nem derruba o recebimento da mensagem.
    if (direcao === 'in' && (!tsReal || (Date.now() - tsReal * 1000) < 5 * 60 * 1000)) {
        alertasCrmDoContato(num).then(alertas => {
            if (alertas.length) io.emit('crm_alerta', { telefone: num, nome: nome || num, alertas });
        }).catch(() => { });
    }

    // Qualquer mensagem nova (do cliente OU pro cliente — bot, automação,
    // envio manual) reabre a conversa se ela tinha sido finalizada. "Finalizada"
    // significa "não precisa mais de atenção agora"; uma interação nova, em
    // qualquer direção, contraria isso.
    const statusAtual = await db.get('SELECT status FROM conversas_status WHERE telefone = ?', num);
    if (statusAtual?.status === 'fechada') {
        await db.run(
            "INSERT INTO conversas_status (telefone, status, atualizado_em) VALUES (?, 'aberta', CURRENT_TIMESTAMP) ON CONFLICT(telefone) DO UPDATE SET status = 'aberta', atualizado_em = CURRENT_TIMESTAMP",
            num
        );
        io.emit('conversa_status_atualizada', { telefone: num, status: 'aberta' });
    }
    return resultado.lastID;
}

// Aluno respondeu a um telefone que tinha disparo(s) oculto(s) — revela pro
// Bate Papo tudo que estava escondido (oculto=0), na ordem em que foi mandado,
// emitindo 'nova_mensagem' pra cada um (mesmo evento usado por uma mensagem
// normal, o front já sabe lidar: atualiza a lista e, se a conversa já estiver
// aberta na tela, adiciona a bolha). Chamado ANTES de gravar a resposta em si,
// pra ela aparecer DEPOIS do que a motivou, na ordem certa.
async function revelarHistoricoOculto(telefone) {
    const ocultas = await db.all('SELECT * FROM conversas WHERE telefone = ? AND oculto = 1 ORDER BY ts ASC', telefone);
    if (ocultas.length === 0) return;
    await db.run('UPDATE conversas SET oculto = 0 WHERE telefone = ? AND oculto = 1', telefone);
    // Telefone que só tinha mensagem oculta (disparo sem resposta) nunca
    // apareceu em /api/conversas, então não existe ainda no mapa de contatos
    // do front — precisa vir com matrícula aqui, senão o contato nasce sem
    // ela até a página ser recarregada.
    const matricula = await resolverMatriculaContato(telefone);
    for (const m of ocultas) {
        io.emit('nova_mensagem', {
            id: m.id, telefone, nome: m.nome, texto: m.texto, direcao: m.direcao, tipo: m.tipo, ts: m.ts,
            nao_lidas: 0, manual: !!m.manual, media_path: m.media_path, canal: m.canal, ack: m.ack, matricula,
        });
    }
}

// "Finalizada" = o operador encerrou o atendimento. O robô/IA só responde
// conversa que está aberta no Bate Papo ao Vivo: cliente que escreve numa
// conversa finalizada (o "muito obrigada!", "até amanhã" depois do
// encerramento) reabre a conversa pro atendente ver (salvarNaConversa), mas
// essa mensagem fica sem resposta automática. Exceção: disparo/automação
// oculto esperando resposta — aí o cliente está respondendo a esse disparo,
// não ao atendimento encerrado, e o robô atende normal. Precisa ser chamada
// ANTES de salvarNaConversa, que reabre a conversa e revela o oculto.
async function clienteEscreveuEmConversaFinalizada(telefone) {
    const status = await db.get('SELECT status FROM conversas_status WHERE telefone = ?', telefone);
    if (status?.status !== 'fechada') return false;
    const disparoOculto = await db.get('SELECT 1 FROM conversas WHERE telefone = ? AND oculto = 1 LIMIT 1', telefone);
    return !disparoOculto;
}

// Rechecagem na hora de ENVIAR uma resposta automática: entre decidir
// responder e enviar passam de alguns segundos (chamada da IA) a ~1min
// (Delay configurável + simulação de digitação). Se nesse meio tempo o
// operador assumiu ou finalizou a conversa, o robô não manda mais nada —
// checar só no início do processamento da mensagem não basta.
// "Robô nesta conversa" (botão do cabeçalho do Bate Papo) e "conversa
// assumida" são excludentes: quem assume/finaliza desliga o robô da conversa.
async function desligarRoboNaConversa(telefone) {
    const r = await db.run('DELETE FROM conversas_robo_ativo WHERE telefone = ?', telefone);
    if (r.changes > 0) io.emit('conversa_robo', { telefone, ativo: false });
}

async function motivoCancelarRespostaAutomatica(telefone) {
    if (await db.get('SELECT 1 FROM conversas_humano WHERE telefone = ?', telefone)) return 'foi assumida por humano';
    const status = await db.get('SELECT status FROM conversas_status WHERE telefone = ?', telefone);
    if (status?.status === 'fechada') return 'foi finalizada';
    return null;
}

// =====================================
// IA — APRENDER COM RESPOSTAS REAIS DAS CONSULTORAS (RAG, sem fine-tuning)
// =====================================
// Toda vez que uma consultora responde manualmente pelo Bate Papo ao Vivo,
// guardamos o par (pergunta do cliente, resposta dela) com um embedding da
// pergunta. Na hora da IA responder, buscamos os exemplos mais parecidos com
// a mensagem atual e colocamos como referência de tom/estilo no prompt — sem
// nenhum retreinamento de modelo, só cresce sozinho a cada resposta manual.

// Redação básica de PII (best-effort — pega CPF/e-mail/sequências longas de
// dígitos em formato comum, não é uma garantia de anonimização completa).
function redigirPII(texto) {
    if (!texto) return texto;
    return texto
        .replace(/\d{3}\.?\d{3}\.?\d{3}-?\d{2}/g, '[dado removido]')
        .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[dado removido]')
        .replace(/\b\d{10,11}\b/g, '[dado removido]');
}

// Embeddings SEMPRE usam a API da OpenAI (Groq não tem endpoint de
// embeddings) — chave PRÓPRIA e separada (ia_embeddings_api_key), não
// reaproveita openai_api_key: esse campo só é editável na tela quando o
// provider de chat está em "OpenAI", então se o provider está em "Groq" (como
// neste projeto) o campo openai_api_key pode estar com um valor antigo/errado
// sem ninguém perceber — foi exatamente o que aconteceu aqui (tinha uma
// chave do Groq salva nesse campo por engano).
async function gerarEmbeddingsEmLote(textos) {
    if (!Array.isArray(textos) || textos.length === 0) return [];
    const row = await db.get("SELECT valor FROM configuracoes WHERE chave = 'ia_embeddings_api_key'");
    const apiKey = row?.valor;
    if (!apiKey) return [];
    const openai = new OpenAI({ apiKey });
    const resultado = await openai.embeddings.create({ model: 'text-embedding-3-small', input: textos });
    return resultado.data.map(d => d.embedding);
}
async function gerarEmbedding(texto) {
    const [embedding] = await gerarEmbeddingsEmLote([texto]);
    return embedding || null;
}

function similaridadeCosseno(a, b) {
    if (!a || !b || a.length !== b.length) return 0;
    let dot = 0, normA = 0, normB = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        normA += a[i] * a[i];
        normB += b[i] * b[i];
    }
    if (normA === 0 || normB === 0) return 0;
    return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

// O filtro de tamanho só vale pra RESPOSTA da consultora (é o que a IA vai
// imitar — "ok"/"👍"/"de nada" não ensinam nada de tom/estilo). A pergunta do
// cliente serve só de contexto e em conversa real é comum ser curta ("4170",
// "sim", um emoji) — exigir 15 caracteres nela também descartava quase tudo
// (confirmado ao vivo: 217 conversas revisadas, 0 indexadas, porque a
// pergunta anterior era um número de matrícula ou um "obrigada" curto).
const IA_EXEMPLO_RESPOSTA_TAMANHO_MINIMO = 15;
const IA_EXEMPLO_PERGUNTA_TAMANHO_MINIMO = 2;

// Fire-and-forget: chamada dentro de registrarMensagemEnviada quando
// manual===true. Nunca deve derrubar o envio real da mensagem — qualquer
// erro aqui só loga e segue.
async function indexarExemploConsultora(telefone, respostaTexto) {
    try {
        const configRow = await db.get("SELECT valor FROM configuracoes WHERE chave = 'ia_aprender_com_consultoras'");
        if (configRow?.valor !== 'true') return;
        if (!respostaTexto || respostaTexto.trim().length < IA_EXEMPLO_RESPOSTA_TAMANHO_MINIMO) return;

        const numLimpo = telefone.replace('@c.us', '').replace('@lid', '');
        const ultimaPergunta = await db.get(
            "SELECT texto FROM conversas WHERE telefone = ? AND direcao = 'in' ORDER BY ts DESC LIMIT 1",
            numLimpo
        );
        if (!ultimaPergunta?.texto || ultimaPergunta.texto.trim().length < IA_EXEMPLO_PERGUNTA_TAMANHO_MINIMO) return;

        const perguntaLimpa = redigirPII(ultimaPergunta.texto.trim());
        const respostaLimpa = redigirPII(respostaTexto.trim());
        const embedding = await gerarEmbedding(perguntaLimpa);
        if (!embedding) return;

        await db.run(
            'INSERT INTO ia_exemplos_consultoras (telefone, pergunta_cliente, resposta_consultora, embedding) VALUES (?, ?, ?, ?)',
            [numLimpo, perguntaLimpa, respostaLimpa, JSON.stringify(embedding)]
        );
    } catch (e) {
        console.error('Erro ao indexar exemplo de consultora:', e.message);
    }
}

// Busca os exemplos mais parecidos com a mensagem atual do cliente — carrega
// a tabela inteira e compara em JS (sem extensão de vetor no SQLite);
// tranquilo no volume esperado. Devolve [] sem custo se o recurso estiver
// desligado ou não tiver chave OpenAI configurada.
const IA_EXEMPLOS_SIMILARIDADE_MINIMA = 0.75;
async function buscarExemplosRelevantes(textoCliente, topK = 3) {
    try {
        const configRow = await db.get("SELECT valor FROM configuracoes WHERE chave = 'ia_aprender_com_consultoras'");
        if (configRow?.valor !== 'true') return [];
        if (!textoCliente || textoCliente.trim().length < 5) return [];

        const embeddingAtual = await gerarEmbedding(textoCliente);
        if (!embeddingAtual) return [];

        const exemplos = await db.all('SELECT pergunta_cliente, resposta_consultora, embedding FROM ia_exemplos_consultoras');
        if (exemplos.length === 0) return [];

        const parecidos = exemplos
            .map(e => {
                let vetor;
                try { vetor = JSON.parse(e.embedding); } catch (_) { return null; }
                return { pergunta_cliente: e.pergunta_cliente, resposta_consultora: e.resposta_consultora, similaridade: similaridadeCosseno(embeddingAtual, vetor) };
            })
            .filter(e => e && e.similaridade >= IA_EXEMPLOS_SIMILARIDADE_MINIMA)
            .sort((a, b) => b.similaridade - a.similaridade);
        return filtrarExemplosUteis(parecidos, exemplos).slice(0, topK);
    } catch (e) {
        console.error('Erro ao buscar exemplos relevantes de consultoras:', e.message);
        return [];
    }
}

// Registra no histórico permanente cada mensagem realmente enviada pelo robô.
// É a única fonte da contagem "Mensagens Enviadas" — se está no contador, está nesta tabela.
async function registrarMensagemEnviada(telefone, texto, nome, msgId = null, manual = false, tipo = 'text', mediaPath = null, canal = 'whatsapp', oculto = false) {
    const numeroLimpo = telefone.replace('@c.us', '').replace('@lid', '');
    marcarMensagemComoDoSistema(msgId, numeroLimpo, texto);
    await db.run('INSERT INTO mensagens_enviadas (telefone, texto) VALUES (?, ?)', [numeroLimpo, texto]);
    stats.sent++;
    await salvarNaConversa(numeroLimpo, nome, 'out', texto, tipo, null, manual, mediaPath, canal, msgId, oculto);
    io.emit('message_out', { to: numeroLimpo, text: texto, ts: Date.now() });
    io.emit('stats', stats);
    if (manual) indexarExemploConsultora(numeroLimpo, texto).catch(e => console.error('Erro ao indexar exemplo (fire-and-forget):', e.message));
}

// Conta 1 envio de automação no canal que saiu ('api' | 'coex' | 'principal').
// Nunca derruba o envio: se o insert falhar, só registra no log.
async function contarEnvio(chave, canal) {
    try { await db.run('INSERT INTO automacao_envios (chave, canal) VALUES (?, ?)', [String(chave), canal]); }
    catch (e) { console.error('Erro ao contar envio da automação:', e.message); }
}

// Canal de um envio pela API Oficial: 'coex' se o phone_number_id é o do celular em
// Coexistência, senão 'api'. A rota do Bate Papo devolve a config sem o flag viaCoex.
async function canalCloudDaConfig(config) {
    if (config?.viaCoex) return 'coex';
    const coex = await obterConfigCoex();
    return coex.ativa && coex.phoneNumberId && config?.phoneNumberId === coex.phoneNumberId ? 'coex' : 'api';
}

async function registerLead(telefone, canal = 'whatsapp') {
    stats.received++;
    if (!leadsSet.has(telefone)) {
        leadsSet.add(telefone);
        stats.leads++;
        await db.run('INSERT INTO leads (telefone, canal) VALUES (?, ?)', [telefone, canal]);
        io.emit('new_lead', { telefone, data_captura: new Date().toISOString() });
    } else {
        await db.run('UPDATE leads SET mensagens_recebidas = mensagens_recebidas + 1 WHERE telefone = ?', telefone);
    }
    io.emit('stats', stats);
}

// =====================================
// INTEGRAÇÃO COM INSTAGRAM (DMs via Meta Graph API)
// =====================================
// Token/App Secret/Verify Token ficam em `configuracoes` (tela de
// Configurações), não em variável de ambiente — dá pra trocar sem redeploy.
async function obterConfigInstagram() {
    const rows = await db.all("SELECT chave, valor FROM configuracoes WHERE chave LIKE 'instagram_%'");
    const config = {};
    rows.forEach(r => config[r.chave] = r.valor);
    return {
        pageAccessToken: config.instagram_page_access_token || null,
        appSecret: config.instagram_app_secret || null,
        verifyToken: config.instagram_verify_token || null,
    };
}

// Handshake de verificação do webhook — a Meta chama essa rota (GET) uma
// vez ao salvar a configuração no painel de desenvolvedor dela.
app.get('/webhook/instagram', async (req, res) => {
    try {
        const { verifyToken } = await obterConfigInstagram();
        const modo = req.query['hub.mode'];
        const tokenRecebido = req.query['hub.verify_token'];
        if (modo === 'subscribe' && verifyToken && tokenRecebido === verifyToken) {
            console.log('✅ Webhook do Instagram verificado pela Meta.');
            return res.status(200).send(req.query['hub.challenge']);
        }
        res.sendStatus(403);
    } catch (e) {
        console.error('Erro na verificação do webhook do Instagram:', e.message);
        res.sendStatus(500);
    }
});

// Evento de verdade (nova mensagem etc). `express.raw` só nessa rota — a
// assinatura (X-Hub-Signature-256) precisa ser calculada sobre o corpo CRU,
// antes de qualquer JSON.parse; o `express.json()` global do resto do app
// já teria consumido/parseado o corpo antes da gente conseguir os bytes crus.
app.post('/webhook/instagram', express.raw({ type: 'application/json' }), async (req, res) => {
    // Responde 200 JÁ — a Meta reenvia agressivamente se demorar ou não
    // receber 200 (mesmo padrão "responde na hora, processa depois" já
    // usado em /api/broadcast/start).
    res.sendStatus(200);
    try {
        const { appSecret } = await obterConfigInstagram();
        const assinatura = req.headers['x-hub-signature-256'];
        // Dois apps podem mandar para cá: o BotPro Planeta Corpo (via Página) e o ChatbootPro (conexão direta).
        const segredos = [appSecret, process.env.INSTAGRAM_LOGIN_APP_SECRET, process.env.WA_APP_SECRET].filter(Boolean);
        if (!segredos.some(seg => verificarAssinaturaWebhook(req.body, assinatura, seg))) {
            console.error('⚠️ Webhook do Instagram: assinatura inválida — evento ignorado.');
            return;
        }
        const payload = JSON.parse(req.body.toString('utf8'));
        await processarWebhookInstagram(payload);
    } catch (e) {
        console.error('Erro ao processar webhook do Instagram:', e.message);
    }
});

async function processarWebhookInstagram(payload) {
    if (payload?.object !== 'instagram') return;
    const eventos = (payload.entry || []).reduce((n, e) => n + (e.messaging || []).length, 0);
    console.log(`📩 Webhook do Instagram recebido: ${eventos} evento(s) de mensagem.`);
    for (const entry of payload.entry || []) {
        for (const evento of entry.messaging || []) {
            try {
                await processarMensagemInstagram(evento);
            } catch (e) {
                console.error('Erro ao processar mensagem do Instagram:', e.message);
            }
        }
    }
}

// Espelha, pro Instagram, o mesmo fluxo do client.on('message') do WhatsApp
// (registerLead → salvarNaConversa → conversas_humano → modo humano/robô),
// só que a entrega final passa por enviarRespostaCanal em vez de
// enviarResposta(msg,...) direto — ver seção "DESPACHO DE RESPOSTA POR CANAL".
// =====================================
// MARCAÇÃO DA ACADEMIA NO STORY → ❤️ + REPOST
// =====================================
// Quando alguém marca a academia no Story, o Instagram manda uma mensagem com um anexo "story_mention" (link
// temporário da foto/vídeo). Aqui: (1) reage com ❤️ à menção; (2) baixa a mídia na hora (o link expira) para
// public/uploads; (3) registra no Bate Papo; (4) chama o Instagran (/api/zernio?acao=repost-mencao), que publica
// a mesma mídia como Story da Academia marcando a pessoa. O "Adicionar ao seu story" nativo não existe na API.
// Ligar/pausar e histórico: painel do Instagran (aba Academia). Chave compartilhada: REPOST_MENCAO_KEY (Railway e Vercel).
// Sem limite por dia nem horário (decisão do Gilson, 30/11/2026). Qualquer falha fica no log; não afeta o robô.
const INSTAGRAN_URL = process.env.INSTAGRAN_URL || 'https://redes-sociais-gilt-alpha.vercel.app';
// Conexão direta (Instagram Login) quando existir; senão o token da Página (caminho antigo).
async function acessoInstagramParaMencao() {
    const direta = await obterConfigInstagramLogin();
    if (direta.token) return { token: direta.token, host: 'graph.instagram.com' };
    const { pageAccessToken } = await obterConfigInstagram();
    return { token: pageAccessToken, host: undefined };
}
async function tratarMencaoStoryInstagram(evento, anexo) {
    const igsid = evento.sender?.id;
    const mid = evento.message?.mid;
    if (!igsid || !mid) return;
    const jaProcessado = await db.get('SELECT 1 FROM instagram_mensagens_processadas WHERE mid = ?', mid);
    if (jaProcessado) return; // reentrega do mesmo evento
    await db.run('INSERT OR IGNORE INTO instagram_mensagens_processadas (mid) VALUES (?)', mid);

    const acesso = await acessoInstagramParaMencao();
    const perfil = await obterPerfilInstagram(igsid, acesso.token, acesso.host);
    try {
        await reagirMensagemInstagram(igsid, mid, acesso.token, acesso.host);
    } catch (e) {
        console.log(`ℹ️ Menção no Story (${perfil.username || igsid}): não deu pra reagir com ❤️ (${e.message}).`);
    }

    let mediaPath = null;
    let tipo = 'image';
    try {
        const r = await fetch(anexo.payload.url, { signal: AbortSignal.timeout(60000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const mime = (r.headers.get('content-type') || 'image/jpeg').split(';')[0];
        tipo = mime.startsWith('video/') ? 'video' : 'image';
        const nomeArquivo = `mencao_${Date.now()}_${Math.round(Math.random() * 1e9)}.${extensaoPorMimetype(mime)}`;
        fs.writeFileSync(path.join(__dirname, 'public', 'uploads', nomeArquivo), Buffer.from(await r.arrayBuffer()));
        mediaPath = '/uploads/' + nomeArquivo;
    } catch (e) {
        console.error(`❌ Menção no Story (${perfil.username || igsid}): não consegui baixar a mídia (${e.message}).`);
    }

    await salvarNaConversa(igsid, perfil.nome, 'in', '📸 Marcou a academia no Story', tipo, null, false, mediaPath, 'instagram');
    io.emit('message_in', { from: igsid, nome: perfil.nome, text: '📸 Marcou a academia no Story', ts: Date.now() });

    if (!mediaPath) return;
    const chave = process.env.REPOST_MENCAO_KEY;
    const dominio = process.env.RAILWAY_PUBLIC_DOMAIN;
    if (!chave || !dominio) { console.log('ℹ️ Menção no Story: REPOST_MENCAO_KEY ou RAILWAY_PUBLIC_DOMAIN não configurados — repost desligado.'); return; }
    try {
        const resp = await fetch(`${INSTAGRAN_URL}/api/zernio?acao=repost-mencao`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-repost-key': chave },
            body: JSON.stringify({ mid, url: `https://${dominio}${mediaPath}`, tipo, username: perfil.username, nome: perfil.nome }),
            signal: AbortSignal.timeout(110000),
        });
        const j = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(j.error || `HTTP ${resp.status}`);
        console.log(`🔁 Menção no Story de ${perfil.username ? '@' + perfil.username : igsid}: ${j.duplicado ? 'já repostada' : j.status === 'pausado' ? 'repost pausado no painel' : 'repostada no Story da academia'}.`);
    } catch (e) {
        console.error(`❌ Menção no Story (${perfil.username || igsid}): repost falhou (${e.message}).`);
    }
}

async function processarMensagemInstagram(evento) {
    // Ignora eco (mensagem que a própria Página mandou, ecoada de volta) e
    // qualquer evento sem texto de verdade (read/delivery receipt, postback).
    if (evento.message?.is_echo) return;
    // Alguém marcou a academia no Story: reage com ❤️ e reposta como Story da Academia (tratarMencaoStoryInstagram).
    const mencaoStory = (evento.message?.attachments || []).find(a => a?.type === 'story_mention' && a.payload?.url);
    if (mencaoStory) { await tratarMencaoStoryInstagram(evento, mencaoStory); return; }
    // Direct comum: o robô só entra se estiver ligado (configuracoes.instagram_robo_direct = '1').
    // Desligado por padrão desde 03/12/2026: o webhook foi religado na Meta para o repost das marcações,
    // e o Direct da academia nunca tinha passado pelo robô (respondido só pelo app do Instagram).
    if (!(await roboDirectInstagramLigado())) return;
    const igsid = evento.sender?.id;
    const texto = evento.message?.text;
    const mid = evento.message?.mid;
    if (!igsid || !texto) return;

    if (mid) {
        const jaProcessado = await db.get('SELECT 1 FROM instagram_mensagens_processadas WHERE mid = ?', mid);
        if (jaProcessado) return; // reentrega do mesmo evento — Meta não garante entrega única
        await db.run('INSERT OR IGNORE INTO instagram_mensagens_processadas (mid) VALUES (?)', mid);
    }

    const { pageAccessToken } = await obterConfigInstagram();
    const nomeContato = await obterNomeUsuarioInstagram(igsid, pageAccessToken);
    const textoNormalizado = texto.trim().toLowerCase();

    registerLead(igsid, 'instagram').catch(e => console.error('Erro ao registrar lead do Instagram:', e.message));
    const estavaFinalizada = await clienteEscreveuEmConversaFinalizada(igsid);
    await salvarNaConversa(igsid, nomeContato, 'in', texto, 'text', null, false, null, 'instagram');
    io.emit('message_in', { from: igsid, nome: nomeContato, text: texto, ts: Date.now() });

    const assumidaPorHumano = await db.get('SELECT 1 FROM conversas_humano WHERE telefone = ?', igsid);
    if (assumidaPorHumano) return;
    if (estavaFinalizada) {
        console.log(`🔕 ${igsid} escreveu numa conversa finalizada — reaberta pro atendente, robô não responde.`);
        return;
    }

    // Shim: processarComoRobo/agendarFallbackHumano só leem UMA propriedade
    // do objeto "msg" (msg.body) — tudo o mais que fariam com um Message de
    // verdade do whatsapp-web.js passa pelo despachante de canal, não pelo
    // shim. Ver comentário em cima de enviarRespostaCanal.
    const msgShim = { body: texto };

    const { modo, mensagemHumano, timezone } = await obterModoAtual(igsid);
    if (modo === 'humano') {
        const hoje = moment.tz(timezone || 'America/Sao_Paulo').format('YYYY-MM-DD');
        if (mensagemHumano && ultimaMsgModoHumano.get(igsid) !== hoje) {
            const mensagemHumanoFinal = await substituirPlaceholdersPessoais(mensagemHumano, igsid);
            const sentHumano = await enviarRespostaCanal('instagram', msgShim, igsid, mensagemHumanoFinal);
            if (sentHumano) {
                ultimaMsgModoHumano.set(igsid, hoje);
                await registrarMensagemEnviada(igsid, mensagemHumanoFinal, nomeContato, null, false, 'text', null, 'instagram');
            }
        }
        await agendarFallbackHumano(msgShim, igsid, textoNormalizado, igsid, nomeContato, 'instagram');
        return;
    }

    await processarComoRobo(msgShim, igsid, textoNormalizado, igsid, nomeContato, 'instagram');
}

// =====================================
// INTEGRAÇÃO COM WHATSAPP BUSINESS CLOUD API (API oficial da Meta)
// =====================================
// Mesmo padrão do Instagram acima: credenciais em `configuracoes` (tela de
// Configurações), webhook com handshake GET + eventos POST assinados. Canal
// próprio ('whatsapp_cloud'), sem depender de whatsapp-web.js/QR Code — por
// isso não tem risco de banimento por automação, ao custo de só aceitar
// texto livre dentro da janela de 24h desde a última mensagem do cliente
// (fora disso, só mensagem de template aprovado — não suportado nessa 1ª
// versão, mesma limitação que o Instagram já tem hoje).
async function obterConfigWhatsappCloud() {
    const rows = await db.all("SELECT chave, valor FROM configuracoes WHERE chave LIKE 'whatsapp_cloud_%'");
    const config = {};
    rows.forEach(r => config[r.chave] = r.valor);
    return {
        accessToken: config.whatsapp_cloud_access_token || null,
        phoneNumberId: config.whatsapp_cloud_phone_number_id || null,
        wabaId: config.whatsapp_cloud_waba_id || null,
        appSecret: config.whatsapp_cloud_app_secret || null,
        verifyToken: config.whatsapp_cloud_verify_token || null,
    };
}

// Coexistência (WhatsApp Business App do celular + Cloud API no mesmo número).
// O phone_number_id do número em CoEx é aprendido sozinho pelo webhook (ver
// processarWebhookWhatsappCloud) — é qualquer número que mande evento e não
// seja o whatsapp_cloud_phone_number_id principal. Ativa por padrão.
async function obterConfigCoex() {
    const rows = await db.all("SELECT chave, valor FROM configuracoes WHERE chave LIKE 'whatsapp_coex_%'");
    const config = {};
    rows.forEach(r => config[r.chave] = r.valor);
    return {
        ativa: config.whatsapp_coex_ativa !== '0',
        phoneNumberId: config.whatsapp_coex_phone_number_id || null,
        displayPhoneNumber: config.whatsapp_coex_display_phone_number || null,
    };
}

// Config de envio pra UM contato: sai pelo mesmo número por onde ele falou
// por último (whatsapp_cloud_rota). Sem isso, resposta pra contato que
// chegou pelo número em Coexistência saía pelo número principal e a Meta
// recusava ("Re-engagement message"). Com a Coexistência desligada, volta
// sempre pro principal.
async function obterConfigWhatsappCloudPara(telefone) {
    const config = await obterConfigWhatsappCloud();
    const rota = await db.get('SELECT phone_number_id FROM whatsapp_cloud_rota WHERE telefone = ?', telefone);
    if (!rota || rota.phone_number_id === config.phoneNumberId) return config;
    const coex = await obterConfigCoex();
    if (!coex.ativa) return config;
    return { ...config, phoneNumberId: rota.phone_number_id };
}

// Config pra mandar pelo número em Coexistência (mesmo token da API Oficial,
// phone_number_id do celular). null se a Coexistência estiver desligada ou
// sem número detectado.
async function configCoexParaEnvio() {
    const coex = await obterConfigCoex();
    if (!coex.ativa || !coex.phoneNumberId) return null;
    const principal = await obterConfigWhatsappCloud();
    if (!principal.accessToken) return null;
    const wabaCoex = (await db.get("SELECT valor FROM configuracoes WHERE chave = 'whatsapp_coex_waba_id'"))?.valor || null;
    return { ...principal, phoneNumberId: coex.phoneNumberId, wabaId: wabaCoex || principal.wabaId, viaCoex: true };
}

async function registrarRotaWhatsappCloud(telefone, phoneNumberId) {
    if (!telefone || !phoneNumberId) return;
    await db.run(
        `INSERT INTO whatsapp_cloud_rota (telefone, phone_number_id, atualizado_em) VALUES (?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(telefone) DO UPDATE SET phone_number_id = excluded.phone_number_id, atualizado_em = CURRENT_TIMESTAMP`,
        [telefone, phoneNumberId]
    );
}

// Devolve a config da API Oficial só se o checkbox "Habilitar a API como Bate
// Papo" estiver ligado E o Token/Phone Number ID estiverem preenchidos —
// null nos dois casos (usado como "pode usar de rede de segurança?" pelo
// envio manual do Bate Papo quando o número Principal está desconectado, ver
// POST /api/conversas/:telefone/enviar).
async function obterFallbackBatePapoCloudApi() {
    const row = await db.get("SELECT bate_papo_fallback FROM disparo_numeros WHERE tipo = 'cloud_api' LIMIT 1");
    if (!row?.bate_papo_fallback) return null;
    const config = await obterConfigWhatsappCloud();
    if (!config.accessToken || !config.phoneNumberId) return null;
    return config;
}

// A API Oficial conta como "número de disparo disponível" por si só, mesmo
// sem nenhum número do pool (whatsapp-web.js) nem o Principal conectados —
// usada pelos guards de início de Disparo (manual e agendado) pra não
// bloquear um disparo já roteado 100% pra ela só porque o Principal caiu
// (mesmo bug corrigido em dispararAutomacaoComGuardas — incidente 04/09: o
// Principal ficou preso em loop de QR e travou disparo que nem dependia dele).
async function cloudApiDisponivelParaDisparo() {
    const row = await db.get("SELECT 1 FROM disparo_numeros WHERE tipo = 'cloud_api' AND ativo = 1 LIMIT 1");
    if (!row) return false;
    const config = await obterConfigWhatsappCloud();
    return !!(config.accessToken && config.phoneNumberId);
}

// Diferente do Disparo manual (proximoClienteDoPool — "nenhum marcado = usa
// todos os números conectados", convite antigo pra nunca travar um envio
// que o operador clicou pra mandar AGORA), a Automação automática precisa do
// oposto: sem regra marcada pra essa categoria em "Roteamento por Campanha",
// significa que o usuário NÃO quer essa campanha saindo pela API Oficial —
// só tenta quando o id do número "WhatsApp Business API" está
// explicitamente marcado ali. Categoria vem de mensagens_personalizadas.categoria.
async function campanhaUsaWhatsappCloud(categoria) {
    if (!categoria) return false;
    const regra = await db.get('SELECT numeros_ids FROM disparo_roteamento WHERE campanha_chave = ?', categoria);
    if (!regra?.numeros_ids) return false;
    const rowCloudApi = await db.get("SELECT id FROM disparo_numeros WHERE tipo = 'cloud_api' LIMIT 1");
    if (!rowCloudApi) return false;
    const ids = regra.numeros_ids.split(',').filter(Boolean).map(Number);
    return ids.includes(rowCloudApi.id);
}

// Mesma tabela (disparo_roteamento), mesma lógica — só a chave muda: id da
// Automação (como string) em vez de categoria de Mensagem Personalizada. A
// tela "Roteamento por Campanha" agora lista as Automações de verdade
// (dinâmico, puxado de /api/automacoes) em vez de uma lista fixa de
// "categorias" no código que ficava desatualizada toda vez que nascia uma
// automação nova (pedido do usuário 31/08: "essa lista é somente das
// mensagens automatizadas... sempre que uma nova mensagem automatizada for
// criada ela vá para essa lista"). campanhaUsaWhatsappCloud continua existindo
// só pro Disparo manual, que não está necessariamente ligado a nenhuma automação.
// Id "virtual" gravado em disparo_roteamento (campanha_chave = id da automação) pra marcar
// "mandar pelo número em Coexistência" (o do celular da recepção, WABA própria) — não é uma
// linha de disparo_numeros; a tela de Roteamento por Automação mostra como um checkbox à parte.
const ROTEAMENTO_COEX_ID = -1;

async function automacaoUsaWhatsappCloud(automacaoId) {
    if (!automacaoId) return false;
    const regra = await db.get('SELECT numeros_ids FROM disparo_roteamento WHERE campanha_chave = ?', String(automacaoId));
    if (!regra?.numeros_ids) return false;
    const ids = regra.numeros_ids.split(',').filter(Boolean).map(Number);
    if (ids.includes(ROTEAMENTO_COEX_ID)) return true;
    const rowCloudApi = await db.get("SELECT id FROM disparo_numeros WHERE tipo = 'cloud_api' LIMIT 1");
    if (!rowCloudApi) return false;
    return ids.includes(rowCloudApi.id);
}

// Configs de envio (em ordem de tentativa) de UMA mensagem da automação:
// - marcada pra Coexistência: 1º o número em CoEx (phone_number_id e WABA dele; mesmo token) e, se ele
//   falhar (template ainda não aprovado na WABA dele, Coexistência desligada, erro da Meta...), cai
//   AUTOMATICAMENTE pra API Oficial — mesmo que o checkbox da API não esteja marcado;
// - só API Oficial marcada: só ela. Lista vazia = sem rota pra API Oficial.
async function configsEnvioCloudDaAutomacao(automacaoId) {
    const regra = await db.get('SELECT numeros_ids FROM disparo_roteamento WHERE campanha_chave = ?', String(automacaoId));
    if (!regra?.numeros_ids) return [];
    return configsEnvioCloudPorIds(regra.numeros_ids.split(',').filter(Boolean).map(Number));
}

// Mesma regra de configsEnvioCloudDaAutomacao, a partir da lista de ids já lida
// (usada também pelo roteamento por Mensagem Personalizada).
async function configsEnvioCloudPorIds(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return [];
    const rowCloudApi = await db.get("SELECT id FROM disparo_numeros WHERE tipo = 'cloud_api' AND ativo = 1 LIMIT 1");
    const usaApi = !!rowCloudApi && ids.includes(rowCloudApi.id);
    const usaCoex = ids.includes(ROTEAMENTO_COEX_ID);
    const principal = await obterConfigWhatsappCloud();
    const configs = [];
    if (usaCoex) {
        const coex = await obterConfigCoex();
        const wabaCoex = (await db.get("SELECT valor FROM configuracoes WHERE chave = 'whatsapp_coex_waba_id'"))?.valor || null;
        if (coex.ativa && coex.phoneNumberId && wabaCoex) configs.push({ ...principal, phoneNumberId: coex.phoneNumberId, wabaId: wabaCoex, viaCoex: true });
    }
    if ((usaApi || usaCoex) && rowCloudApi) configs.push({ ...principal, viaCoex: false });
    return configs;
}

// Roteamento por Mensagem Personalizada (lista "Mensagens Personalizadas" na
// tela Painel de Controle): mesma tabela disparo_roteamento, chave "msg:<id>".
// Vale pro Disparo manual (tem prioridade sobre a regra antiga por categoria)
// e pro menu "/" do Bate Papo ao Vivo (contato fora da janela de 24h).
function chaveRoteamentoMensagem(mensagemId) {
    return `msg:${Number(mensagemId)}`;
}

async function idsRoteamentoDaMensagem(mensagemId) {
    if (!mensagemId) return null;
    const regra = await db.get('SELECT numeros_ids FROM disparo_roteamento WHERE campanha_chave = ?', chaveRoteamentoMensagem(mensagemId));
    const ids = (regra?.numeros_ids || '').split(',').filter(Boolean).map(Number);
    return ids.length ? ids : null;
}

// Bate Papo: mensagem escolhida no menu "/" (sem edição) pra contato FORA da
// janela de 24h. Texto livre aí sempre volta "Re-engagement message" (caso
// real, 30/11: "Agendamento+MQV" pro Gerson falhou 2x pelo painel) — se a
// mensagem tem Template aprovado e está marcada pra API/Coexistência, manda
// o Template pelo número marcado (Coexistência primeiro, API Oficial de
// reserva). Devolve false quando não se aplica ou tudo falhou — aí quem
// chama segue com o texto livre de sempre.
async function enviarMensagemPersonalizadaComoTemplate(telefone, mensagemId, textoFinal, nome) {
    const msgRow = await db.get('SELECT nome, template_whatsapp, media_path FROM mensagens_personalizadas WHERE id = ?', Number(mensagemId));
    let template = null;
    try { template = JSON.parse(msgRow?.template_whatsapp || 'null'); } catch (_) { }
    if (!template?.nome) return false;
    const configs = await configsEnvioCloudPorIds(await idsRoteamentoDaMensagem(mensagemId));
    if (configs.length === 0) return false;
    const parametros = [];
    for (const chave of template.variaveis || []) parametros.push(await resolverValorPlaceholder(chave, telefone));
    for (const config of configs) {
        try {
            const headerImageUrl = (msgRow.media_path && await templateTemHeaderImagem(template.nome, config))
                ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}${msgRow.media_path}` : null;
            const resultado = await enviarTemplateWhatsappCloud(telefone, template.nome, parametros, config, headerImageUrl);
            await contarEnvio(chaveRoteamentoMensagem(mensagemId), await canalCloudDaConfig(config));
            await registrarMensagemEnviada(telefone, textoFinal, nome, resultado?.messages?.[0]?.id || null, true, 'text', null, 'whatsapp_cloud');
            console.log(`✅ Bate Papo: "${msgRow.nome}" enviada como template "${template.nome}" pra ${telefone} (fora da janela de 24h) via ${config.viaCoex ? 'Coexistência' : 'API Oficial'}.`);
            return true;
        } catch (e) {
            console.log(`ℹ️ Bate Papo: template "${template.nome}" falhou via ${config.viaCoex ? 'Coexistência' : 'API Oficial'} pra ${telefone} (${e.message}).`);
        }
    }
    return false;
}

// O Template já está APROVADO na WABA do número em Coexistência? (cache curto — a lista quase não muda).
// Se a consulta falhar, devolve true: aí é o próprio envio que decide (e cai pra API Oficial se der erro).
const templatesCoexCache = { em: 0, aprovados: null };
async function templateAprovadoNaCoex(nomeTemplate, configCoex) {
    try {
        if (!templatesCoexCache.aprovados || Date.now() - templatesCoexCache.em > 5 * 60 * 1000) {
            const lista = await listarTemplatesWhatsappCloud(configCoex);
            templatesCoexCache.aprovados = new Set(lista.filter(t => t.status === 'APPROVED').map(t => t.name));
            templatesCoexCache.em = Date.now();
        }
        return templatesCoexCache.aprovados.has(nomeTemplate);
    } catch (_) { return true; }
}

// Templates são por WABA. O número em Coexistência fica numa WABA própria (sem templates), então
// copia pra lá, com o mesmo nome, os templates APROVADOS na WABA principal que as automações marcadas
// pra Coexistência usam. Idempotente: o que já existe lá é pulado. A Meta revisa a cópia (minutos a horas);
// até aprovar, o envio por Coexistência falha e o contato continua na fila.
let replicandoTemplatesCoex = false; // evita duas cópias ao mesmo tempo (botão + arranque) criando o mesmo template
async function replicarTemplatesDasAutomacoesParaCoex() {
    if (!db || replicandoTemplatesCoex) return;
    replicandoTemplatesCoex = true;
    try {
        const principal = await obterConfigWhatsappCloud();
        const wabaCoex = (await db.get("SELECT valor FROM configuracoes WHERE chave = 'whatsapp_coex_waba_id'"))?.valor;
        if (!principal.accessToken || !principal.wabaId || !wabaCoex || wabaCoex === principal.wabaId) return;
        const regras = await db.all('SELECT campanha_chave, numeros_ids FROM disparo_roteamento');
        const marcadaCoex = r => r.numeros_ids.split(',').map(Number).includes(ROTEAMENTO_COEX_ID);
        const automacoes = regras.filter(r => /^\d+$/.test(r.campanha_chave) && marcadaCoex(r));
        // Mensagens Personalizadas marcadas pra Coexistência (chave "msg:<id>") também.
        const mensagensMarcadas = regras.filter(r => /^msg:\d+$/.test(r.campanha_chave) && marcadaCoex(r));
        const gympulseCoex = regras.some(r => r.campanha_chave === 'gympulse' && marcadaCoex(r));
        if (automacoes.length === 0 && mensagensMarcadas.length === 0 && !gympulseCoex) return;
        const nomes = new Set();
        for (const r of automacoes) {
            for (const msg of await poolMensagensDaAutomacao(Number(r.campanha_chave))) {
                try { const t = JSON.parse(msg.template_whatsapp || 'null'); if (t?.nome) nomes.add(t.nome); } catch (_) { }
            }
        }
        for (const r of mensagensMarcadas) {
            const msg = await db.get('SELECT template_whatsapp FROM mensagens_personalizadas WHERE id = ?', Number(r.campanha_chave.slice(4)));
            try { const t = JSON.parse(msg?.template_whatsapp || 'null'); if (t?.nome) nomes.add(t.nome); } catch (_) { }
        }
        if (gympulseCoex) TEMPLATES_GYMPULSE_CUSTO.forEach(n => nomes.add(n));
        if (nomes.size === 0) return;
        const daPrincipal = new Map((await listarTemplatesWhatsappCloud(principal)).map(t => [t.name, t]));
        const daCoex = new Set((await listarTemplatesWhatsappCloud({ accessToken: principal.accessToken, wabaId: wabaCoex })).map(t => t.name));
        for (const nome of nomes) {
            if (daCoex.has(nome)) continue;
            const origem = daPrincipal.get(nome);
            if (!origem || origem.status !== 'APPROVED') { console.log(`ℹ️ Coexistência: template "${nome}" não está aprovado na WABA principal — não copiado.`); continue; }
            try {
                await copiarTemplateParaWabaWhatsappCloud(origem, { accessToken: principal.accessToken, wabaId: wabaCoex });
                console.log(`📨 Coexistência: template "${nome}" copiado pra WABA do número em CoEx (aguardando aprovação da Meta).`);
            } catch (e) {
                console.error(`Erro ao copiar o template "${nome}" pra WABA do número em CoEx:`, e.message);
            }
            await delay(1000);
        }
    } catch (e) {
        console.error('Erro ao replicar templates pra Coexistência:', e.message);
    } finally {
        replicandoTemplatesCoex = false;
    }
}

// Handshake de verificação do webhook — mesmo mecanismo GET que todo
// produto da Meta usa (Instagram, WhatsApp, Messenger).
app.get('/webhook/whatsapp-cloud', async (req, res) => {
    try {
        const { verifyToken } = await obterConfigWhatsappCloud();
        const modo = req.query['hub.mode'];
        const tokenRecebido = req.query['hub.verify_token'];
        if (modo === 'subscribe' && verifyToken && tokenRecebido === verifyToken) {
            console.log('✅ Webhook do WhatsApp Business API verificado pela Meta.');
            return res.status(200).send(req.query['hub.challenge']);
        }
        res.sendStatus(403);
    } catch (e) {
        console.error('Erro na verificação do webhook do WhatsApp Business API:', e.message);
        res.sendStatus(500);
    }
});

// Evento de verdade (nova mensagem etc). `express.raw` só nessa rota — mesmo
// motivo do webhook do Instagram: a assinatura precisa do corpo CRU.
app.post('/webhook/whatsapp-cloud', express.raw({ type: 'application/json' }), async (req, res) => {
    // Responde 200 JÁ — a Meta reenvia agressivamente se demorar ou não
    // receber 200 (mesmo padrão já usado no webhook do Instagram).
    res.sendStatus(200);
    try {
        const { appSecret } = await obterConfigWhatsappCloud();
        const assinatura = req.headers['x-hub-signature-256'];
        if (!verificarAssinaturaWebhook(req.body, assinatura, appSecret)) {
            console.error('⚠️ Webhook do WhatsApp Business API: assinatura inválida — evento ignorado.');
            return;
        }
        const payload = JSON.parse(req.body.toString('utf8'));
        await processarWebhookWhatsappCloud(payload);
    } catch (e) {
        console.error('Erro ao processar webhook do WhatsApp Business API:', e.message);
    }
});

// Formato do payload é DIFERENTE do Instagram/Messenger: mensagens vêm em
// entry[].changes[].value.messages[], não em entry[].messaging[]. O mesmo
// "value" também pode trazer statuses[] (confirmação de entrega/leitura das
// mensagens que A GENTE mandou), tratado separadamente logo abaixo
// (processarStatusWhatsappCloud) — não é mensagem recebida de verdade, mas
// deixou de ser ignorado (ver comentário na função).
// Meta manda status de entrega ('sent'/'delivered'/'read'/'failed') pro
// mesmo id (wamid) que já guardamos em conversas.msg_id pros envios via API
// Oficial (ver registrarMensagemEnviada(..., resultado?.messages?.[0]?.id,
// ..., 'whatsapp_cloud')). Sem processar isso, não tinha NENHUMA forma de
// saber se uma mensagem "enviada com sucesso" pela API de fato chegou —
// mesmo problema já resolvido pro canal normal via client.on('message_ack'),
// só que ali é nativo do whatsapp-web.js; aqui a Meta manda por webhook e
// esse valor.statuses[] vinha sendo ignorado por completo. Mesma escala de
// ack usada em todo o resto do sistema (1=✓ saiu, 2=✓✓ chegou, 3=✓✓ azul
// lida, -1=falha real).
const ACK_POR_STATUS_CLOUD = { sent: 1, delivered: 2, read: 3, failed: -1 };
// Falha confirmada pela Meta (ex: "Re-engagement message" — contato fora da
// janela de 24h) NÃO cai pro número Principal automaticamente: reenviar em
// massa por ali é justamente o tipo de padrão (muita gente fria de uma vez)
// que arrisca bloqueio do número principal de verdade. Fica só registrado
// como falha real (ack=-1) — reenvio pro Principal, se for o caso, é decisão
// manual. A ÚNICA exceção automática é o retry via Template do Gympulse
// (tentarRetryTemplateGympulse, agendado em agendarRetryTemplateGympulse) —
// sempre pela própria Cloud API, nunca pelo Principal, então sem esse risco.
async function processarStatusWhatsappCloud(status, phoneNumberId = null) {
    const wamid = status?.id;
    const ack = ACK_POR_STATUS_CLOUD[status?.status];
    if (!wamid || ack === undefined || !db) return;
    const falha = ack < 0 ? descreverFalhaMeta(status.errors?.[0]) : null;
    await db.run('UPDATE conversas SET ack = ?, erro_envio = ? WHERE msg_id = ?', [ack, falha?.texto || null, wamid]);
    const linha = await db.get('SELECT id, telefone FROM conversas WHERE msg_id = ?', wamid);
    if (linha) io.emit('mensagem_ack', { id: linha.id, telefone: linha.telefone, ack, erro: falha?.texto || null });
    if (falha) {
        console.error(`❌ [ACK_ERRO] WhatsApp Business API confirmou falha de entrega real pra ${status.recipient_id}: wamid=${wamid} — ${falha.original}`);
        if (falha.pagamento) await registrarFalhaPagamentoMeta(phoneNumberId);
        await tentarRetryTemplateGympulse(wamid);
    } else if (ack > 0 && statusDeMensagemPaga(status)) {
        // Mensagem COBRADA saiu/chegou por essa conta = a cobrança voltou a
        // funcionar nela; o alerta some sozinho, sem ninguém precisar clicar.
        await limparAlertaPagamentoMeta(phoneNumberId, 'mensagem paga entregue');
    }
}

// Erros de entrega da Cloud API (webhook statuses[].errors[]) que já
// apareceram aqui, traduzidos pro que o operador precisa saber/fazer. Código
// fora da lista mostra o título original da Meta.
const MOTIVO_FALHA_META = {
    131042: 'Pagamento recusado na conta da Meta — resolva em Cobrança e pagamentos → Contas de mensagens',
    131047: 'Fora da janela de 24h — mande pelo celular ou por uma mensagem do menu "/"',
    131026: 'Número não recebe (sem WhatsApp, app desatualizado ou termos da Meta não aceitos)',
    131049: 'A Meta segurou: limite de mensagens de marketing para essa pessoa',
    131048: 'Limite de spam atingido: muitas mensagens bloqueadas ou denunciadas',
    130472: 'Contato em teste da Meta: não recebe marketing',
    131050: 'O contato bloqueou mensagens de marketing da empresa',
    131051: 'Tipo de mensagem não suportado pelo WhatsApp',
    131052: 'A Meta não conseguiu baixar a mídia enviada',
    131053: 'A Meta não aceitou a mídia (formato ou tamanho)',
};

function descreverFalhaMeta(erro) {
    const codigo = Number(erro?.code) || null;
    const original = [erro?.title, erro?.error_data?.details].filter(Boolean).join(' — ')
        || erro?.message || 'motivo não informado pela Meta';
    const traduzido = codigo ? MOTIVO_FALHA_META[codigo] : null;
    return {
        codigo,
        original,
        texto: traduzido ? `${traduzido} [${codigo}]` : `${original}${codigo ? ` [${codigo}]` : ''}`,
        pagamento: codigo === 131042 || /payment/i.test(erro?.title || ''),
    };
}

// Status de entrega traz pricing desde o modelo por mensagem da Meta:
// type 'regular' = cobrada; 'free_customer_service'/'free_entry_point' =
// grátis. billable é o campo antigo (sem type).
function statusDeMensagemPaga(status) {
    const p = status?.pricing;
    if (!p) return false;
    if (p.type) return p.type === 'regular';
    return p.billable === true;
}

// Alerta de PAGAMENTO por conta (API Oficial / Coexistência): a Meta recusa
// toda mensagem cobrada (templates, automações fora das 24h) e o operador só
// via ⚠️ soltos no Bate Papo. Fica em configuracoes ('alerta_pagamento_meta',
// JSON por conta) até chegar uma mensagem paga entregue por aquela conta ou
// alguém clicar "Já resolvi" no Painel de Controle. Fila em memória: vários
// webhooks chegam juntos e o contador é leitura-e-escrita.
let filaAlertaPagamentoMeta = Promise.resolve();
function naFilaAlertaPagamento(fn) {
    const proxima = filaAlertaPagamentoMeta.then(fn, fn);
    filaAlertaPagamentoMeta = proxima.catch(() => { });
    return proxima;
}

async function lerAlertaPagamentoMeta() {
    const linha = await db.get("SELECT valor FROM configuracoes WHERE chave = 'alerta_pagamento_meta'");
    try { return JSON.parse(linha?.valor || '{}') || {}; } catch (_) { return {}; }
}

async function gravarAlertaPagamentoMeta(estado) {
    await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['alerta_pagamento_meta', JSON.stringify(estado)]);
}

async function contaDoNumeroCloud(phoneNumberId) {
    if (!phoneNumberId) return 'desconhecida';
    const { phoneNumberId: principal } = await obterConfigWhatsappCloud();
    return phoneNumberId === principal ? 'principal' : 'coexistencia';
}

function alertaPagamentoParaPainel(estado) {
    const ROTULOS = { principal: 'API Oficial', coexistencia: 'Coexistência (celular da recepção)', desconhecida: 'Conta não identificada' };
    const contas = Object.entries(estado || {}).map(([conta, d]) => ({ conta, rotulo: ROTULOS[conta] || conta, ...d }));
    return { ativo: contas.length > 0, contas };
}

function registrarFalhaPagamentoMeta(phoneNumberId) {
    return naFilaAlertaPagamento(async () => {
        const conta = await contaDoNumeroCloud(phoneNumberId);
        const estado = await lerAlertaPagamentoMeta();
        const agora = new Date().toISOString();
        const novo = !estado[conta];
        estado[conta] = { primeiro_em: estado[conta]?.primeiro_em || agora, ultimo_em: agora, total: (estado[conta]?.total || 0) + 1 };
        await gravarAlertaPagamentoMeta(estado);
        if (novo) console.error(`🚨 [PAGAMENTO_META] A Meta começou a recusar mensagens pagas por problema de PAGAMENTO na conta "${conta}" — conferir Cobrança e pagamentos → Contas de mensagens.`);
        io.emit('alerta_pagamento_meta', { ...alertaPagamentoParaPainel(estado), novo });
    });
}

function limparAlertaPagamentoMeta(phoneNumberId, motivo) {
    return naFilaAlertaPagamento(async () => {
        const estado = await lerAlertaPagamentoMeta();
        const contas = phoneNumberId === undefined ? Object.keys(estado) : [await contaDoNumeroCloud(phoneNumberId)];
        const limpar = contas.filter(c => estado[c]);
        if (!limpar.length) return;
        for (const c of limpar) {
            console.log(`✅ [PAGAMENTO_META] Alerta de pagamento da conta "${c}" encerrado (${motivo}) — ${estado[c].total} recusa(s) desde ${estado[c].primeiro_em}.`);
            delete estado[c];
        }
        await gravarAlertaPagamentoMeta(estado);
        io.emit('alerta_pagamento_meta', { ...alertaPagamentoParaPainel(estado), novo: false });
    });
}

// Só dispara quando agendarRetryTemplateGympulse guardou um Template
// aplicável pra esse wamid (ver POST /webhooks/gympulse-daily-report) — pra
// qualquer outra mensagem (automação, Bate Papo manual etc.) o Map não tem
// entrada e isso não faz nada. Tenta uma única vez (delete antes de tentar,
// não depois) — se o Template também falhar, fica só como falha registrada,
// sem loop de retry.
async function tentarRetryTemplateGympulse(wamid) {
    const retry = gympulseRetryTemplatePorWamid.get(wamid);
    if (!retry) {
        console.log(`ℹ️ [Gympulse] Falha assíncrona sem retry agendado pra wamid=${wamid} (não era um resumo do Gympulse com Template aplicável, ou o TTL de 6h já expirou).`);
        return;
    }
    gympulseRetryTemplatePorWamid.delete(wamid);
    if (!(await gympulseMensagensAtivas())) {
        console.log(`⏸️ [Gympulse] Retry via template cancelado pra ${retry.telefone} — mensagens do Gympulse desligadas no Painel.`);
        return;
    }
    console.log(`🔁 [Gympulse] Disparando retry via template "${retry.template}" pra ${retry.telefone} (wamid original=${wamid}).`);
    try {
        const config = await obterConfigWhatsappCloud();
        const resultado = await enviarTemplateWhatsappCloud(retry.telefone, retry.template, retry.parametros, config);
        const textoEnviado = (await textoEnviadoPeloTemplate(retry.template, retry.parametros, config)) || retry.mensagem;
        await registrarMensagemEnviada(retry.telefone, textoEnviado, retry.nomeExibir, resultado?.messages?.[0]?.id || null, false, 'text', null, 'whatsapp_cloud');
        console.log(`✅ [Gympulse] Reenvio via template "${retry.template}" deu certo pra ${retry.telefone} (a tentativa em texto livre tinha falhado assíncrono).`);
    } catch (e) {
        console.log(`ℹ️ [Gympulse] Reenvio via template "${retry.template}" também falhou pra ${retry.telefone}: ${e.message}`);
    }
}

async function processarWebhookWhatsappCloud(payload) {
    if (payload?.object !== 'whatsapp_business_account') return;
    const { phoneNumberId: phoneNumberIdPrincipal } = await obterConfigWhatsappCloud();
    for (const entry of payload.entry || []) {
        for (const change of entry.changes || []) {
            const valor = change.value;
            // Qual número nosso recebeu/mandou esse evento. Qualquer um
            // diferente do principal é o número em Coexistência (a WABA dele
            // também está inscrita no webhook do app) — guarda o id sozinho
            // pra tela de Configurações e pro envio sair pelo número certo.
            const phoneNumberIdDestino = valor?.metadata?.phone_number_id || null;
            const viaCoex = !!(phoneNumberIdDestino && phoneNumberIdPrincipal && phoneNumberIdDestino !== phoneNumberIdPrincipal);
            if (viaCoex) {
                const coex = await obterConfigCoex();
                if (coex.phoneNumberId !== phoneNumberIdDestino) {
                    await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['whatsapp_coex_phone_number_id', phoneNumberIdDestino]);
                    console.log(`📱 Coexistência: número detectado pelo webhook — phone_number_id=${phoneNumberIdDestino} (${valor?.metadata?.display_phone_number || '?'})`);
                }
                // entry.id do webhook = id da WABA dona desse número. É nela que os Templates do número em Coexistência precisam existir/ser aprovados.
                if (entry.id) {
                    const jaSalvo = await db.get("SELECT valor FROM configuracoes WHERE chave = 'whatsapp_coex_waba_id'");
                    if (jaSalvo?.valor !== String(entry.id)) {
                        await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['whatsapp_coex_waba_id', String(entry.id)]);
                        console.log(`📱 Coexistência: WABA do número detectada pelo webhook — waba_id=${entry.id}`);
                    }
                }
                if (valor?.metadata?.display_phone_number && coex.displayPhoneNumber !== valor.metadata.display_phone_number) {
                    await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['whatsapp_coex_display_phone_number', valor.metadata.display_phone_number]);
                }
                // Desligada no botão de Configurações: ignora mensagens e ecos
                // desse número (nem Bate Papo, nem robô). Status de entrega
                // continua sendo processado — é só ack de algo que já saiu.
                if (!coex.ativa) {
                    for (const status of valor?.statuses || []) {
                        try { await processarStatusWhatsappCloud(status, phoneNumberIdDestino); } catch (e) { console.error('Erro ao processar status de entrega do WhatsApp Business API:', e.message); }
                    }
                    continue;
                }
            }
            for (const mensagem of valor?.messages || []) {
                try {
                    await processarMensagemWhatsappCloud(mensagem, valor, { phoneNumberIdDestino });
                } catch (e) {
                    console.error('Erro ao processar mensagem do WhatsApp Business API:', e.message);
                }
            }
            for (const status of valor?.statuses || []) {
                try {
                    await processarStatusWhatsappCloud(status, phoneNumberIdDestino);
                } catch (e) {
                    console.error('Erro ao processar status de entrega do WhatsApp Business API:', e.message);
                }
            }
            // Modo Coexistência: mensagem mandada pela recepcionista direto no
            // WhatsApp Business App do celular (não pelo BotPro) — Meta manda
            // esse evento separado (campo "smb_message_echoes") só pra manter o
            // histórico sincronizado. Sem isso, uma conversa respondida pelo
            // celular ficava faltando no Bate Papo, como se ninguém tivesse
            // respondido.
            for (const echo of valor?.message_echoes || []) {
                try {
                    await processarEchoWhatsappCloud(echo, phoneNumberIdDestino);
                } catch (e) {
                    console.error('Erro ao processar eco do WhatsApp Business App (coexistência):', e.message);
                }
            }
        }
    }
}

async function processarEchoWhatsappCloud(echo, phoneNumberIdDestino) {
    const numLimpo = normalizarTelefoneBR(echo?.to);
    const wamid = echo?.id;
    if (!numLimpo || !wamid) return;

    const jaProcessado = await db.get('SELECT 1 FROM whatsapp_cloud_mensagens_processadas WHERE wamid = ?', wamid);
    if (jaProcessado) return;
    await db.run('INSERT OR IGNORE INTO whatsapp_cloud_mensagens_processadas (wamid) VALUES (?)', wamid);

    // Texto e mídia (foto, documento, áudio... mandados pelo celular).
    // "revoke"/"edit" (mensagem apagada/editada no celular) fica pra uma
    // próxima.
    let texto = null;
    let tipo = 'text';
    let mediaPath = null;
    if (echo.type === 'text') {
        texto = echo.text?.body;
        if (!texto) return;
    } else if (TIPOS_MIDIA_WHATSAPP_CLOUD.has(echo.type) && echo[echo.type]?.id) {
        const midia = echo[echo.type];
        tipo = echo.type;
        // Baixa antes de gravar (não em background como na recebida):
        // registrarMensagemEnviada não devolve o id da linha pra atualizar
        // depois. Se falhar, a bolha entra só com o selo do tipo.
        mediaPath = await salvarMidiaWhatsappCloud(midia.id);
        texto = midia.caption?.trim() || (tipo === 'document' && midia.filename) || TIPO_LABEL_FALLBACK[tipo];
    } else {
        console.log(`ℹ️ Coexistência: eco tipo "${echo.type}" (${numLimpo}) — tipo não suportado, ignorado.`);
        return;
    }

    await registrarRotaWhatsappCloud(numLimpo, phoneNumberIdDestino);
    const nomeContato = await resolverNomeContato(numLimpo);
    await registrarMensagemEnviada(numLimpo, texto, nomeContato, wamid, true, tipo, mediaPath, 'whatsapp_cloud');
    console.log(`📱 Coexistência: mensagem enviada pelo WhatsApp Business App do celular pra ${numLimpo} — sincronizada no Bate Papo.`);
}

// Tipos de mídia do webhook da API Oficial — o objeto da mídia vem numa
// chave com o mesmo nome do tipo (ex: mensagem.image.id), e os nomes já
// batem com os tipos usados no Bate Papo (conversas.tipo).
const TIPOS_MIDIA_WHATSAPP_CLOUD = new Set(['image', 'document', 'audio', 'video', 'sticker']);

// Mesmo fluxo do processarMensagemInstagram (registerLead → salvarNaConversa
// → conversas_humano → modo humano/robô, entrega via enviarRespostaCanal).
// Diferença: o nome do contato já vem no próprio payload do webhook
// (value.contacts[].profile.name) — não precisa de uma chamada extra à API
// como obterNomeUsuarioInstagram faz pro Instagram.
async function processarMensagemWhatsappCloud(mensagem, valor, { phoneNumberIdDestino = null } = {}) {
    // mensagem.from já vem em E.164 sem "+" (ex: "5542999998888"), mas a Meta
    // às vezes reporta o remetente SEM o 9º dígito do celular — normaliza
    // antes de usar, senão vira uma conversa nova e separada da que a
    // consultora já estava vendo (mesmo contato, mesmo WhatsApp, achado ao
    // vivo em produção: "Natiele Neumann" 5542999835537 x "Nathy Neumann"
    // 554299835537 respondendo — ver mesclarConversasDuplicadas pro histórico
    // que já tinha se fragmentado antes desse fix).
    const numLimpo = normalizarTelefoneBR(mensagem.from);
    const wamid = mensagem.id;
    if (!numLimpo || !wamid) return;

    const jaProcessado = await db.get('SELECT 1 FROM whatsapp_cloud_mensagens_processadas WHERE wamid = ?', wamid);
    if (jaProcessado) return; // reentrega do mesmo evento — Meta não garante entrega única
    await db.run('INSERT OR IGNORE INTO whatsapp_cloud_mensagens_processadas (wamid) VALUES (?)', wamid);
    await registrarRotaWhatsappCloud(numLimpo, phoneNumberIdDestino);

    // Texto, e toque em botão — de template ("button": payload + texto do
    // botão) ou de mensagem interativa ("interactive"/button_reply: id +
    // título). O botão entra no Bate Papo como o texto dele e, se não for da
    // confirmação de avaliação, segue pro robô como texto normal. Mídia
    // (imagem, documento, áudio, vídeo, figurinha) entra com o anexo — antes
    // era descartada, e comprovante de pagamento mandado por foto sumia sem
    // aparecer no Bate Papo. Localização, contato compartilhado etc. ainda
    // não são suportados.
    let texto = null;
    let botaoId = null;
    let midia = null;
    if (mensagem.type === 'text') {
        texto = mensagem.text?.body;
    } else if (mensagem.type === 'button') {
        texto = mensagem.button?.text;
        botaoId = mensagem.button?.payload || null;
    } else if (mensagem.type === 'interactive' && mensagem.interactive?.type === 'button_reply') {
        texto = mensagem.interactive.button_reply?.title;
        botaoId = mensagem.interactive.button_reply?.id || null;
    } else if (TIPOS_MIDIA_WHATSAPP_CLOUD.has(mensagem.type) && mensagem[mensagem.type]?.id) {
        midia = mensagem[mensagem.type];
        // Legenda vai pro robô como texto — igual no Principal, onde msg.body
        // de uma foto já é a legenda.
        texto = midia.caption?.trim() || null;
    } else {
        console.log(`ℹ️ WhatsApp Business API: mensagem tipo "${mensagem.type}" de ${numLimpo} — tipo não suportado, ignorada.`);
        return;
    }
    if (!texto && !midia) return;
    const ehBotao = mensagem.type === 'button' || mensagem.type === 'interactive';

    const nomeContato = valor?.contacts?.[0]?.profile?.name || numLimpo;

    registerLead(numLimpo, 'whatsapp_cloud').catch(e => console.error('Erro ao registrar lead do WhatsApp Business API:', e.message));
    const estavaFinalizada = await clienteEscreveuEmConversaFinalizada(numLimpo);
    if (midia) {
        const tipo = mensagem.type; // mesmos nomes de tipo que o Bate Papo já usa
        let mediaPath = null;
        // Áudio baixa antes de gravar, pra transcrever e o robô responder pelo
        // texto (mesmo que o Principal faz). O resto baixa em background
        // depois de gravar, pra mensagem não esperar o download pra aparecer.
        if (tipo === 'audio') {
            mediaPath = await salvarMidiaWhatsappCloud(midia.id);
            const groqKey = mediaPath ? (await db.get("SELECT valor FROM configuracoes WHERE chave = 'groq_api_key'"))?.valor : null;
            if (groqKey) {
                try {
                    texto = await transcreverArquivoAudio(path.join(__dirname, 'public', mediaPath), groqKey);
                } catch (e) {
                    console.error('❌ Erro ao transcrever áudio:', e.message);
                }
            }
        }
        const textoExibir = tipo === 'audio' && texto
            ? `🎤 ${texto}`
            : (texto || (tipo === 'document' && midia.filename) || TIPO_LABEL_FALLBACK[tipo]);
        const idConversa = await salvarNaConversa(numLimpo, nomeContato, 'in', textoExibir, tipo, null, false, mediaPath, 'whatsapp_cloud', wamid);
        if (idConversa === null) return;
        const promessaMidia = tipo !== 'audio' ? baixarMidiaCloudEAtualizarEmBackground(midia.id, idConversa, numLimpo) : null;
        io.emit('message_in', { from: numLimpo, nome: nomeContato, text: textoExibir, ts: Date.now() });
        // Print da bioimpedância (Fitdays): vai para a Agenda e o robô não responde a legenda.
        if (tipo === 'image' && await ehPrintBioimpedancia(numLimpo, texto)) {
            const comAtendente = !!(await db.get('SELECT 1 FROM conversas_humano WHERE telefone = ?', numLimpo));
            receberPrintBioimpedancia({ numLimpo, nomeContato, promessaMidia, silencioso: comAtendente });
            return;
        }
        // Imagem de quem tem avaliação hoje: a IA confere se é o print de uma bioimpedância. Sem legenda, em background (o robô
        // não tem o que responder mesmo). Com legenda que não bateu acima ("segue", "meu resultado", a palavra escrita de outro
        // jeito): espera a IA antes de o robô responder a legenda — se for o print, ele vai para a Agenda e a legenda não vira conversa.
        if (tipo === 'image' && promessaMidia) {
            if (!texto) talvezPrintBioimpedancia({ numLimpo, nomeContato, promessaMidia, legenda: null });
            else if (await talvezPrintBioimpedancia({ numLimpo, nomeContato, promessaMidia, legenda: texto })) return;
        }
        // Sem legenda nem transcrição não tem o que o robô responder — fica
        // só no Bate Papo pro atendente (mesmo comportamento do Principal).
        if (!texto) return;
    } else {
        await salvarNaConversa(numLimpo, nomeContato, 'in', texto, 'text', null, false, null, 'whatsapp_cloud');
        io.emit('message_in', { from: numLimpo, nome: nomeContato, text: texto, ts: Date.now() });
    }
    const textoNormalizado = texto.trim().toLowerCase();

    // "#aplicativo": link do app na hora, antes de conversa assumida/finalizada e de Modo Humano (ver tratarComandoAplicativo).
    if (await tratarComandoAplicativo({ canal: 'whatsapp_cloud', msg: { body: texto }, texto: textoNormalizado, numLimpo, telefoneReal: numLimpo, nomeContato })) return;

    const assumidaPorHumano = await db.get('SELECT 1 FROM conversas_humano WHERE telefone = ?', numLimpo);
    // Resposta à confirmação da avaliação física vem antes do robô e do
    // horário de atendimento (o aluno pode responder à noite) — ver
    // tratarRespostaConfirmacaoAF pra quando um atendente assumiu a conversa.
    if (await tratarRespostaConfirmacaoAF({ numLimpo, texto, botaoId, ehBotao, nomeContato, assumidaPorHumano: !!assumidaPorHumano })) return;
    // Toque em Pagar / Renegociar da mensagem de atraso do CRM do GymFit: Pix ou link da renegociação na hora (vale também com atendente na conversa).
    if (await tratarBotaoAtraso({ numLimpo, botaoId, nomeContato })) return;
    // Responsável de aluno menor respondendo o pedido de nome e CPF: grava no GymFit (vale também fora do horário do robô).
    if (!assumidaPorHumano && await tratarRespostaResponsavel({ numLimpo, texto, nomeContato })) return;
    // Aluno respondendo "Atualização CPF" / "Atualização Email": grava no GymFit (com atendente na conversa, grava sem responder).
    if (await tratarRespostaAtualizacaoCadastral({ numLimpo, texto, nomeContato, silencioso: !!assumidaPorHumano })) return;
    // Aluno respondendo o pedido de @ do WhatsApp do ranking: grava no GymPulse (com atendente na conversa, grava sem responder).
    if (await tratarRespostaArrobaRanking({ numLimpo, texto, nomeContato, silencioso: !!assumidaPorHumano })) return;
    // "Quer que te mande o link de pagamento?" → confirma nome e matrícula → gera o Pix no GymFit.
    if (!assumidaPorHumano && await tratarFluxoPagamentoPix({ numLimpo, texto, nomeContato })) return;
    // "Vou mandar minha bioimpedância": pede o print do Fitdays (a próxima imagem vai para a Agenda).
    if (!assumidaPorHumano && await tratarPedidoBioimpedancia({ numLimpo, texto, nomeContato })) return;
    // Ex-aluno que recebeu a mensagem de reativação: depois da conversa assentar, a IA registra negociação, tratativa e interesse no CRM do GymFit
    // (vale também quando uma atendente assumiu a conversa).
    agendarAnaliseReativacao(numLimpo);
    // Aluno com plano vencendo que recebeu o aviso do GymFit: registra o contato e agenda a análise da renovação (também com atendente na conversa).
    agendarAnaliseRenovacao(numLimpo);
    if (assumidaPorHumano) return;
    if (estavaFinalizada) {
        console.log(`🔕 ${numLimpo} escreveu numa conversa finalizada — reaberta pro atendente, robô não responde.`);
        return;
    }

    // Shim: ver comentário equivalente em processarMensagemInstagram — só
    // msg.body é lido por processarComoRobo/agendarFallbackHumano.
    const msgShim = { body: texto };

    const { modo, mensagemHumano, timezone } = await obterModoAtual(numLimpo);
    if (modo === 'humano') {
        const hoje = moment.tz(timezone || 'America/Sao_Paulo').format('YYYY-MM-DD');
        if (mensagemHumano && ultimaMsgModoHumano.get(numLimpo) !== hoje) {
            const mensagemHumanoFinal = await substituirPlaceholdersPessoais(mensagemHumano, numLimpo);
            const sentHumano = await enviarRespostaCanal('whatsapp_cloud', msgShim, numLimpo, mensagemHumanoFinal);
            if (sentHumano) {
                ultimaMsgModoHumano.set(numLimpo, hoje);
                await registrarMensagemEnviada(numLimpo, mensagemHumanoFinal, nomeContato, null, false, 'text', null, 'whatsapp_cloud');
            }
        }
        await agendarFallbackHumano(msgShim, numLimpo, textoNormalizado, numLimpo, nomeContato, 'whatsapp_cloud');
        return;
    }

    await processarComoRobo(msgShim, numLimpo, textoNormalizado, numLimpo, nomeContato, 'whatsapp_cloud');
}

// =====================================
// OVERRIDE MANUAL — BOTÃO "ATIVAR ROBÔ"
// =====================================
// Permite à recepcionista assumir manualmente por um tempo (ex: foi ao banheiro,
// foi ao mercado) e devolver o atendimento ao robô sem mexer nas faixas de
// horário configuradas. Tem prioridade sobre qualquer faixa/modo padrão.
async function obterOverrideRobo() {
    const rows = await db.all("SELECT * FROM configuracoes WHERE chave IN ('override_robo_ate','override_robo_indeterminado')");
    const config = {};
    rows.forEach(r => config[r.chave] = r.valor);
    const indeterminado = config.override_robo_indeterminado === 'true';
    const ate = config.override_robo_ate ? Number(config.override_robo_ate) : null;
    const ativo = indeterminado || (ate !== null && Date.now() < ate);
    return { ativo, indeterminado: ativo && indeterminado, ate: (ativo && !indeterminado) ? ate : null };
}

// =====================================
// HORÁRIO DE FUNCIONAMENTO
// =====================================
// Define, por faixa de horário, quem atende: "robo" (resposta automática) ou
// "humano" (mensagem só fica registrada em Conversas, para responder na mão).
// Usa moment-timezone porque o servidor (Railway) roda fisicamente nos EUA —
// comparar com a hora local do processo (new Date()) daria o horário errado.
const ultimaMsgModoHumano = new Map(); // telefone -> data (YYYY-MM-DD) do último aviso enviado

// Uma faixa "cobre" o momento atual mesmo quando cruza a meia-noite (ex: 21:00-07:00):
// nesse caso ela pertence ao dia em que COMEÇA, então também precisa valer nas
// primeiras horas do dia seguinte.
function faixaCobreAgora(faixa, diaAtual, diaAnterior, minutoAtual) {
    const dias = faixa.dias.split(',').filter(Boolean).map(Number);
    const [hIni, mIni] = faixa.inicio.split(':').map(Number);
    const [hFim, mFim] = faixa.fim.split(':').map(Number);
    const minutoIni = hIni * 60 + mIni;
    const minutoFim = hFim * 60 + mFim;
    if (minutoIni < minutoFim) {
        return dias.includes(diaAtual) && minutoAtual >= minutoIni && minutoAtual < minutoFim;
    }
    return (dias.includes(diaAtual) && minutoAtual >= minutoIni) ||
        (dias.includes(diaAnterior) && minutoAtual < minutoFim);
}

// Resolve quem deve atender agora: o override manual manda mais que tudo; na
// ausência dele, consulta as faixas cadastradas e cai no modo padrão se nenhuma bater.
async function obterModoAtual(telefone) {
    const override = await obterOverrideRobo();
    if (override.ativo) return { modo: 'robo', mensagemHumano: '' };

    // Botão "Robô" do cabeçalho do Bate Papo: liga o robô só pra essa conversa,
    // mesmo fora do horário dele — o override global acima vale pra todas.
    if (telefone && await db.get('SELECT 1 FROM conversas_robo_ativo WHERE telefone = ?', telefone)) {
        return { modo: 'robo', mensagemHumano: '' };
    }

    const confRows = await db.all('SELECT * FROM configuracoes');
    const config = {};
    confRows.forEach(r => config[r.chave] = r.valor);

    const mensagemHumano = config.horario_mensagem_humano || '';
    if (config.horario_ativo !== 'true') return { modo: 'robo', mensagemHumano: '' };

    const timezone = config.horario_timezone || 'America/Sao_Paulo';
    const modoPadrao = config.horario_modo_padrao === 'humano' ? 'humano' : 'robo';

    const agora = moment.tz(timezone);
    const diaAtual = agora.day();
    const diaAnterior = (diaAtual + 6) % 7;
    const minutoAtual = agora.hours() * 60 + agora.minutes();

    const faixas = await db.all('SELECT * FROM horarios_atendimento');
    let modo = null;
    for (const faixa of faixas) {
        if (!faixaCobreAgora(faixa, diaAtual, diaAnterior, minutoAtual)) continue;
        if (faixa.modo === 'humano') { modo = 'humano'; break; } // humano tem prioridade sobre robô em caso de sobreposição
        modo = 'robo';
    }
    return { modo: modo || modoPadrao, mensagemHumano, timezone };
}

// =====================================
// API REST — CRM COLABORADORES
// =====================================
app.get('/api/respostas', async (req, res) => {
    const r = await db.all('SELECT * FROM respostas ORDER BY ordem ASC');
    res.json(r);
});

app.post('/api/respostas', async (req, res) => {
    const { keywords, resposta, ordem, enviar_audio, media_path, media_tipo, etiqueta_id } = req.body;
    if (!keywords || !resposta) return res.status(400).json({ error: 'Campos obrigatórios.' });
    const result = await db.run(
        'INSERT INTO respostas (keywords, resposta, ativo, ordem, enviar_audio, media_path, media_tipo, etiqueta_id) VALUES (?, ?, 1, ?, ?, ?, ?, ?)',
        [keywords, resposta, ordem || 99, enviar_audio ? 1 : 0, media_path || null, media_tipo || null, etiqueta_id || null]
    );
    const nova = await db.get('SELECT * FROM respostas WHERE id = ?', result.lastID);
    io.emit('respostas_updated');
    res.json(nova);
});

app.put('/api/respostas/:id', async (req, res) => {
    const { id } = req.params;
    const { keywords, resposta, ativo, ordem, enviar_audio, media_path, media_tipo, etiqueta_id } = req.body;
    await db.run(
        'UPDATE respostas SET keywords=?, resposta=?, ativo=?, ordem=?, enviar_audio=?, media_path=?, media_tipo=?, etiqueta_id=? WHERE id=?',
        [keywords, resposta, ativo !== undefined ? ativo : 1, ordem || 99, enviar_audio ? 1 : 0, media_path || null, media_tipo || null, etiqueta_id || null, id]
    );
    const atualizada = await db.get('SELECT * FROM respostas WHERE id = ?', id);
    io.emit('respostas_updated');
    res.json(atualizada);
});

app.delete('/api/respostas/:id', async (req, res) => {
    const { id } = req.params;
    const regra = await db.get('SELECT * FROM respostas WHERE id = ?', id);
    // Remove o arquivo de mídia se existir
    if (regra && regra.media_path) {
        const fullPath = path.join(__dirname, 'public', regra.media_path.replace('/uploads/', 'uploads/'));
        if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    }
    await db.run('DELETE FROM respostas WHERE id = ?', id);
    io.emit('respostas_updated');
    res.json({ success: true });
});

// =====================================
// API REST — CONFIGURAÇÕES (genérico, chave/valor)
// =====================================
// Essa rota não tem autenticação e virou um dump genérico usado por várias
// telas que não têm nada a ver com IA (Delay de resposta, intervalo de
// Automação, etc.) — por isso as chaves de API NUNCA voltam aqui, senão
// qualquer um com a URL do painel conseguiria ler a chave da OpenAI/Groq
// em texto puro. Quem realmente precisa da chave (tela Inteligência
// Artificial, pra mostrar/editar o que já está salvo) usa /api/ia/config.
const CONFIG_CHAVES_SENSIVEIS = ['openai_api_key', 'groq_api_key', 'instagram_page_access_token', 'instagram_app_secret', 'instagram_verify_token', 'whatsapp_cloud_access_token', 'whatsapp_cloud_app_secret', 'whatsapp_cloud_verify_token', 'whatsapp_cloud_phone_number_id', 'whatsapp_cloud_waba_id', 'gympulse_webhook_key'];
// Além da lista fixa, qualquer chave com cara de credencial (ex:
// ia_embeddings_api_key, que ficou de fora da lista e vazava aqui em 30/09).
function ehChaveSensivel(chave) {
    return CONFIG_CHAVES_SENSIVEIS.includes(chave) || /(api_key|_token|_secret|webhook_key)$/.test(chave);
}

// Valor mascarado por mascararSegredo (ver abaixo) voltando no Salvar de
// alguma tela — nunca pode sobrescrever a credencial real.
function ehValorMascarado(valor) {
    return typeof valor === 'string' && valor.includes('••••');
}

// Consulta somente leitura para o GymFit (indicador "Grupo de risco": alunos sem contato nos últimos N dias).
// Protegida por chave (GYMFIT_API_KEY no ambiente, enviada como "Authorization: Bearer ..."); sem a variável a rota fica desligada.
// Devolve, por telefone, o último contato: mensagem da recepção (manual = painel ou celular pareado) ou disparo automático respondido pelo aluno. Sem o texto das mensagens.
function autorizadoGymfit(req, res) {
    const chave = process.env.GYMFIT_API_KEY;
    const recebida = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!chave) { res.status(503).json({ error: 'GYMFIT_API_KEY não configurada' }); return false; }
    const a = Buffer.from(recebida), b = Buffer.from(chave);
    if (a.length !== b.length || !require('crypto').timingSafeEqual(a, b)) { res.status(401).json({ error: 'não autorizado' }); return false; }
    return true;
}

// Leads do GymFit: números que perguntaram de valores ou planos. Devolve, por telefone, o dia da PRIMEIRA pergunta (de todo o histórico).
// Critério (mais rígido, para não trazer quem só conversa sobre contrato, catraca, ticket etc.): a mensagem recebida precisa ter a PALAVRA INTEIRA
// valor(es), preço(s), plano(s), mensalidade(s) ou "quanto custa/fica/sai", NÃO pode tratar de assunto de quem já é aluno (contrato, catraca, ticket, boleto,
// cancelamento, transferência, pagamento, renovação...) e não pode ser um textão (mais de 400 caracteres). O número só entra se tiver ao menos uma mensagem assim.
const LEAD_INTENCAO_PRECO = /\b(quanto\s+(custa|fica|sai|cobram|cobra)|valor(es)?|preco(s)?|mensalidade(s)?|plano(s)?)\b/;
const LEAD_ASSUNTO_DE_ALUNO = /\b(contrato(s)?|ticket(s)?|catraca|cancel\w*|transfer\w*|boleto(s)?|fatura(s)?|parcela(s)?|pagamento(s)?|cobranca(s)?|renov\w*|reembolso|estorno|nota\s+fiscal|segunda\s+via|trancar|trancamento|acesso)\b/;
function mensagemEhPerguntaDeValores(texto) {
    const t = String(texto || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    return t.length <= 400 && LEAD_INTENCAO_PRECO.test(t) && !LEAD_ASSUNTO_DE_ALUNO.test(t);
}
let leadsTotalNoLog = null; // total do último registro (só números: nunca nome nem telefone no log)
app.get('/api/gymfit/leads', async (req, res) => {
    if (!autorizadoGymfit(req, res)) return;
    try {
        const msgs = await db.all(
            `SELECT telefone, nome, texto, ts
             FROM conversas
             WHERE direcao = 'in' AND tipo = 'text' AND canal IN ('whatsapp', 'whatsapp_cloud')
               AND (texto LIKE '%valor%' OR texto LIKE '%pre_o%' OR texto LIKE '%plano%' OR texto LIKE '%mensalidade%' OR texto LIKE '%quanto custa%' OR texto LIKE '%quanto fica%' OR texto LIKE '%quanto sai%' OR texto LIKE '%quanto cobra%')`
        );
        const porTelefone = new Map();
        for (const m of msgs) {
            if (!mensagemEhPerguntaDeValores(m.texto)) continue;
            const cur = porTelefone.get(m.telefone);
            if (!cur) porTelefone.set(m.telefone, { telefone: m.telefone, nome: m.nome || null, primeira_pergunta: m.ts });
            else {
                if (m.ts < cur.primeira_pergunta) cur.primeira_pergunta = m.ts;
                if (!cur.nome && m.nome) cur.nome = m.nome;
            }
        }
        const rows = [...porTelefone.values()];
        // Total zerado com muitas mensagens no filtro = regra quebrada (foi assim de 06/11 a 30/12/2026, sem ninguém ver): registra quando o total muda.
        if (rows.length !== leadsTotalNoLog) {
            leadsTotalNoLog = rows.length;
            console.log(`[LEADS] ${rows.length} número(s) perguntaram valores, em ${msgs.length} mensagem(ns) com essas palavras`);
        }
        res.json({ total: rows.length, perguntas: rows });
    } catch (e) {
        res.status(500).json({ error: 'falha ao consultar conversas' });
    }
});

app.get('/api/gymfit/contatos', async (req, res) => {
    if (!autorizadoGymfit(req, res)) return;
    const dias = Math.min(Math.max(parseInt(req.query.dias, 10) || 15, 1), 90);
    try {
        const rows = await db.all(
            // Conta como contato: mensagem manual da recepção OU disparo automático que o aluno respondeu depois (texto/mídia; reação não vale).
            `SELECT o.telefone, MAX(o.ts) AS ultimo_contato, COUNT(*) AS mensagens
             FROM conversas o
             WHERE o.direcao = 'out' AND o.tipo != 'reaction' AND datetime(o.ts) >= datetime('now', ?)
               AND (o.manual = 1 OR EXISTS (
                 SELECT 1 FROM conversas i
                 WHERE i.telefone = o.telefone AND i.direcao = 'in' AND i.tipo != 'reaction' AND datetime(i.ts) >= datetime(o.ts)))
             GROUP BY o.telefone`,
            [`-${dias} days`]
        );
        res.json({ dias, total: rows.length, contatos: rows });
    } catch (e) {
        res.status(500).json({ error: 'falha ao consultar conversas' });
    }
});

// Histórico da conversa de um número, para o GymFit (roteiro "Leads sem atendimento": botão WhatsApp). Somente leitura, mesma chave.
// Devolve as últimas mensagens em ordem cronológica: direcao 'in' (do contato) ou 'out' (do bot ou da recepção; manual = recepção). Mensagens ocultas ficam de fora.
app.get('/api/gymfit/conversa/:telefone', async (req, res) => {
    if (!autorizadoGymfit(req, res)) return;
    const telefone = String(req.params.telefone || '').replace(/\D/g, '');
    if (telefone.length < 8 || telefone.length > 15) return res.status(400).json({ error: 'telefone inválido' });
    const limite = Math.min(Math.max(parseInt(req.query.limite, 10) || 100, 1), 300);
    try {
        const desc = await db.all(
            `SELECT ts, direcao, tipo, texto, manual FROM conversas WHERE telefone = ? AND oculto = 0 ORDER BY ts DESC LIMIT ?`,
            [telefone, limite]
        );
        res.json({ telefone, mensagens: desc.reverse().map(m => ({ ...m, manual: !!m.manual })) });
    } catch (e) {
        res.status(500).json({ error: 'falha ao consultar conversas' });
    }
});

// Envio de UMA cobrança pedido pelo GymFit (meta "Alunos com pagamento atrasado", botão "Enviar Cobrança"): manda a Mensagem Personalizada
// "Cobrança N" (N de 1 a 5, escolhida pelo GymFit) para o número, pelo mesmo caminho dos Disparos (pool de números, template aprovado, placeholders).
// Responde assim que o envio entra na fila; falha de entrega fica em disparo_envios_log como em qualquer disparo.
app.post('/api/gymfit/cobranca', async (req, res) => {
    if (!autorizadoGymfit(req, res)) return;
    const telefone = String(req.body?.telefone || '').replace(/\D/g, '');
    const sequencia = parseInt(req.body?.sequencia, 10);
    if (telefone.length < 10 || telefone.length > 15) return res.status(400).json({ error: 'telefone inválido' });
    if (!(sequencia >= 1 && sequencia <= 5)) return res.status(400).json({ error: 'sequencia deve ser de 1 a 5' });
    try {
        const msg = await db.get('SELECT id, nome, texto, categoria FROM mensagens_personalizadas WHERE nome = ?', `Cobrança ${sequencia}`);
        if (!msg) return res.status(404).json({ error: `Mensagem "Cobrança ${sequencia}" não encontrada em Mensagens Personalizadas` });
        const algumPoolConectado = [...poolClients.values()].some(e => e.status === 'connected');
        if (!algumPoolConectado && !isConnected && !(await cloudApiDisponivelParaDisparo())) {
            return res.status(503).json({ error: 'Nenhum número de disparo conectado no Chatboot.' });
        }
        const dadosJob = montarJobDisparo({ body: { numeros: telefone, mensagem: msg.texto, categoria: msg.categoria || 'inadimplentes', descricao: msg.nome, mensagemId: msg.id, delay_ms: 2000 } });
        const { listaNumeros, mensagem, delay_ms, delay_modo, delay_velocidade, categoria, mensagemId, descricaoFinal } = dadosJob;
        const { numerosPermitidosIds, templateWhatsapp, templateMediaPath } = await resolverRoteamentoETemplate(categoria, mensagemId);
        const job = { listaNumeros, mensagem, mediaFile: null, delay_ms, delay_modo, delay_velocidade, numerosPermitidosIds, descricao: descricaoFinal, templateWhatsapp, templateMediaPath, mensagemId };
        if (broadcastRunning) {
            filaDisparos.push(job);
            io.emit('broadcast_fila_atualizada', { tamanho: filaDisparos.length });
            return res.json({ ok: true, queued: true, mensagem: msg.nome });
        }
        iniciarBroadcast(job);
        res.json({ ok: true, queued: false, mensagem: msg.nome });
    } catch (e) {
        res.status(500).json({ error: 'falha ao enviar a cobrança' });
    }
});

// Mensagem de atraso com os botões Pagar e Renegociar, pedida pelo GymFit (CRM > "Alunos com pagamento atrasado" > "Enviar mensagem"). Vai direto pela API
// Oficial (número principal, onde o template existe), na hora: botão de resposta só existe nela. Enquanto a Meta não aprova o template, responde 409 e
// o GymFit mostra o motivo; nada sai pelo WhatsApp Web. O `token` volta no payload dos botões (ver tratarBotaoAtraso).
app.post('/api/gymfit/atraso', async (req, res) => {
    if (!autorizadoGymfit(req, res)) return;
    const telefone = normalizarTelefoneBR(req.body?.telefone);
    const token = String(req.body?.token || '');
    const nome = String(req.body?.nome || '').trim().slice(0, 60);
    const dias = String(req.body?.dias || '').trim().slice(0, 30);
    const valor = String(req.body?.valor || '').trim().slice(0, 30);
    if (telefone.length < 12 || telefone.length > 15) return res.status(400).json({ error: 'telefone inválido' });
    if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return res.status(400).json({ error: 'código inválido' });
    if (!nome || !dias || !valor) return res.status(400).json({ error: 'faltam nome, dias ou valor' });
    try {
        const config = await obterConfigWhatsappCloud();
        if (!config.accessToken || !config.phoneNumberId || !config.wabaId) return res.status(503).json({ error: 'A API Oficial do WhatsApp não está configurada no Chatboot.' });
        const status = await statusTemplateAtrasoBotoes(config);
        if (status !== 'APPROVED') {
            return res.status(409).json({ error: status === 'REJECTED'
                ? `a Meta recusou o modelo "${NOME_TEMPLATE_ATRASO_BOTOES}" (mensagem com os botões Pagar e Renegociar). Fale com o suporte do sistema.`
                : `o modelo "${NOME_TEMPLATE_ATRASO_BOTOES}" (mensagem com os botões Pagar e Renegociar) ainda está aguardando a aprovação da Meta (${status}). Tente de novo mais tarde.` });
        }
        const resultado = await enviarTemplateWhatsappCloud(telefone, NOME_TEMPLATE_ATRASO_BOTOES, [nome, dias, valor], config, null, BOTOES_ATRASO.map((_, i) => `atraso_${i === 0 ? 'pagar' : 'renegociar'}:${token}`));
        const nomeContato = await resolverNomeContato(telefone);
        await registrarMensagemEnviada(telefone, `${textoAtrasoBotoes(nome, dias, valor)}\n[ Pagar ]  [ Renegociar ]`, nomeContato, resultado?.messages?.[0]?.id || null, false, 'text', null, 'whatsapp_cloud');
        console.log(`💸 Mensagem de atraso com botões enviada pra ${telefone} (pedido do GymFit).`);
        res.json({ ok: true });
    } catch (e) {
        console.error(`❌ Mensagem de atraso com botões pra ${telefone} falhou: ${e.message}`);
        res.status(502).json({ error: `a Meta não aceitou o envio (${e.message})` });
    }
});

// Quem já recebeu mensagem de ANIVERSÁRIO (automação "Aniversariante" ou mensagens "Aniversário N") nos últimos dias, para o GymFit (CRM > Aniversariantes:
// o aluno que recebeu fica verde como realizado). Somente leitura, mesma chave. Sem o texto das mensagens: só telefone, nome da mensagem e horário (UTC).
app.get('/api/gymfit/aniversarios', async (req, res) => {
    if (!autorizadoGymfit(req, res)) return;
    const dias = Math.min(Math.max(parseInt(req.query.dias, 10) || 3, 1), 31);
    try {
        const envios = await db.all(
            `SELECT l.telefone, l.mensagem_nome, l.enviado_em
             FROM automacao_envios_log l LEFT JOIN automacoes a ON a.id = l.automacao_id
             WHERE datetime(l.enviado_em) >= datetime('now', ?)
               AND (a.nome LIKE '%Aniversari%' OR l.mensagem_nome LIKE 'Aniversário%' OR l.mensagem_nome LIKE 'Aniversario%')
             ORDER BY l.enviado_em DESC`,
            [`-${dias} days`]
        );
        res.json({ dias, total: envios.length, envios });
    } catch (e) {
        res.status(500).json({ error: 'falha ao consultar os envios' });
    }
});

// Aluno do GymFit -> base do Chatboot. O GymFit é a fonte dos alunos (a Pacto não alimenta mais): a cada alteração de cadastro, contrato ou afastamento
// (aluno novo, rematrícula, cancelamento, desistência, férias, troca de telefone...) ele manda o estado atual do aluno e aqui o contato é criado/atualizado
// NA HORA (nome, matrícula, nascimento) e recebe a etiqueta Ativo ou Ex-Aluno. Idempotente: repetir o mesmo envio não muda nada.
// Regras: Ativo = situação "ativo" (suspenso e inativo viram Ex-Aluno, como na varredura de ativos); a etiqueta vale para TODOS os contatos com a matrícula
// (o aluno pode ter mais de um número); telefone já ligado a OUTRA matrícula (número compartilhado) não é alterado.
app.post('/api/gymfit/aluno', async (req, res) => {
    if (!autorizadoGymfit(req, res)) return;
    const matriculaNum = parseInt(req.body?.matricula, 10);
    if (!(matriculaNum > 0)) return res.status(400).json({ error: 'matricula inválida' });
    const situacao = String(req.body?.situacao || '');
    if (!['ativo', 'suspenso', 'inativo'].includes(situacao)) return res.status(400).json({ error: 'situacao deve ser ativo, suspenso ou inativo' });
    const nome = String(req.body?.nome || '').trim() || null;
    const telefone = req.body?.telefone ? normalizarTelefoneImportado(String(req.body.telefone)) : null;
    const nascimento = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.data_nascimento || '')) ? String(req.body.data_nascimento) : null;
    try {
        const matricula = String(matriculaNum).padStart(6, '0');
        const alvos = new Set((await db.all(
            "SELECT telefone FROM leads WHERE matricula IS NOT NULL AND TRIM(matricula) != '' AND CAST(matricula AS INTEGER) = ?", matriculaNum
        )).map(l => l.telefone));
        let criado = false, compartilhado = false;
        if (telefone) {
            const existente = await db.get('SELECT telefone, matricula FROM leads WHERE telefone = ? OR telefone = ? OR telefone = ?', [telefone, `${telefone}@c.us`, `${telefone}@lid`]);
            if (!existente) {
                await db.run(
                    `INSERT INTO leads (telefone, nome, origem, matricula, data_nascimento) VALUES (?, ?, 'gymfit', ?, ?) ON CONFLICT(telefone) DO NOTHING`,
                    [telefone, nome, matricula, nascimento]
                );
                leadsSet.add(telefone);
                stats.leads++;
                criado = true;
                alvos.add(telefone);
                if (nome && situacao === 'ativo') enfileirarRenomeioContatoWhatsApp(telefone, nome);
            } else if (!existente.matricula || !String(existente.matricula).trim() || parseInt(existente.matricula, 10) === matriculaNum) {
                alvos.add(existente.telefone);
            } else {
                compartilhado = true; // número já é de outro aluno: não mexe nele
            }
        }
        const ativoId = await garantirEtiquetaAtivo();
        const exAlunoId = await garantirEtiquetaExAluno();
        const tem = async (tel, etiquetaId) => !!(await db.get('SELECT 1 FROM contato_etiquetas WHERE telefone = ? AND etiqueta_id = ?', [normalizarTelefoneBR(String(tel).replace('@c.us', '').replace('@lid', '')), etiquetaId]));
        let atualizados = 0;
        for (const tel of alvos) {
            await db.run(
                'UPDATE leads SET nome = COALESCE(?, nome), matricula = ?, data_nascimento = COALESCE(?, data_nascimento) WHERE telefone = ?',
                [nome, matricula, nascimento, tel]
            );
            const quer = situacao === 'ativo' ? ativoId : exAlunoId;
            const nao = situacao === 'ativo' ? exAlunoId : ativoId;
            if (!(await tem(tel, quer))) await aplicarEtiquetaContato(tel, quer);
            if (await tem(tel, nao)) await removerEtiquetaContato(tel, nao);
            if (situacao === 'ativo') {
                await db.run(
                    `INSERT INTO pacto_alunos_ativos (telefone, nome, matricula, atualizado_em) VALUES (?, ?, ?, CURRENT_TIMESTAMP)
                         ON CONFLICT(telefone) DO UPDATE SET nome = excluded.nome, matricula = excluded.matricula, atualizado_em = CURRENT_TIMESTAMP`,
                    [tel, nome, matricula]
                );
            } else {
                await db.run('DELETE FROM pacto_alunos_ativos WHERE telefone = ?', tel);
            }
            atualizados++;
        }
        limparCacheMatriculas();
        // Bate Papo aberto atualiza o "#matrícula" na hora, sem recarregar a página.
        for (const tel of alvos) io.emit('matricula_atualizada', { telefone: String(tel).replace('@c.us', '').replace('@lid', ''), matricula });
        if (criado) io.emit('stats', stats);
        res.json({ ok: true, criado, atualizados, compartilhado });
    } catch (e) {
        console.error('Erro ao receber aluno do GymFit:', e.message);
        res.status(500).json({ error: 'falha ao atualizar o aluno' });
    }
});

// Envio de UMA Mensagem Personalizada pedido pelo GymFit (CRM > Pós Vendas: botões "WhatsApp" = Orientação e "Avaliação Física"/"MQV" = Agendamento+MQV; Faltosos: botão "Enviar Mensagem" = Mensagem Faltosos 2).
// Só aceita os nomes da lista abaixo (a chave do GymFit não dispara qualquer mensagem). Mesmo caminho dos Disparos: pool, template aprovado, placeholders.
const MENSAGENS_PERMITIDAS_GYMFIT = new Set(['Orientação', 'Agendamento+MQV', 'Apreciação', 'Mensagem faltosos 2', 'Mensagem Faltosos 2', 'A Vencer 30 Dias', 'A Vencer 20 Dias', 'A Vencer 10 Dias', 'A vencer 30 dias', 'A vencer 20 dias', 'A vencer 10 dias', 'Atualização do Responsável', 'Atualizacao do Responsavel',
    'Atualização CPF', 'Atualização Email', 'Atualização de CPF', 'Atualização de E-mail',
    // Campanha Black 2026 (esteiras "Black 2026 Inativos" e "Black 2026 Ativos" do CRM do GymFit): uma vez por aluno, das 7h às 15h.
    'Black 2026', 'Black 2026 Ativos']);
// O GymFit chama as mensagens de atualização cadastral com "de" ("Atualização de CPF"); em Mensagens Personalizadas elas se chamam sem ("Atualização CPF").
const NOMES_ALTERNATIVOS_GYMFIT = { 'Atualização de CPF': 'Atualização CPF', 'Atualização de E-mail': 'Atualização Email' };
app.post('/api/gymfit/enviar-mensagem', async (req, res) => {
    if (!autorizadoGymfit(req, res)) return;
    const telefone = String(req.body?.telefone || '').replace(/\D/g, '');
    const nome = String(req.body?.nome || '');
    if (telefone.length < 10 || telefone.length > 15) return res.status(400).json({ error: 'telefone inválido' });
    if (!MENSAGENS_PERMITIDAS_GYMFIT.has(nome)) return res.status(400).json({ error: 'mensagem não permitida para o GymFit' });
    try {
        const msg = await db.get('SELECT id, nome, texto, categoria FROM mensagens_personalizadas WHERE nome = ?', nome)
            || (NOMES_ALTERNATIVOS_GYMFIT[nome] ? await db.get('SELECT id, nome, texto, categoria FROM mensagens_personalizadas WHERE nome = ?', NOMES_ALTERNATIVOS_GYMFIT[nome]) : null);
        if (!msg) return res.status(404).json({ error: `Mensagem "${nome}" não encontrada em Mensagens Personalizadas` });
        const algumPoolConectado = [...poolClients.values()].some(e => e.status === 'connected');
        if (!algumPoolConectado && !isConnected && !(await cloudApiDisponivelParaDisparo())) {
            return res.status(503).json({ error: 'Nenhum número de disparo conectado no Chatboot.' });
        }
        // Esteira "Plano vencendo": guarda o envio pra registrar o contato e analisar a resposta no CRM do GymFit (nunca bloqueia o envio).
        await registrarEnvioRenovacao({ telefone, matricula: req.body?.matricula, esteira: req.body?.esteira });
        const dadosJob = montarJobDisparo({ body: { numeros: telefone, mensagem: msg.texto, categoria: msg.categoria || '', descricao: msg.nome, mensagemId: msg.id, delay_ms: 2000 } });
        const { listaNumeros, mensagem, delay_ms, delay_modo, delay_velocidade, categoria, mensagemId, descricaoFinal } = dadosJob;
        const { numerosPermitidosIds, templateWhatsapp, templateMediaPath } = await resolverRoteamentoETemplate(categoria, mensagemId);
        const job = { listaNumeros, mensagem, mediaFile: null, delay_ms, delay_modo, delay_velocidade, numerosPermitidosIds, descricao: descricaoFinal, templateWhatsapp, templateMediaPath, mensagemId };
        if (broadcastRunning) {
            filaDisparos.push(job);
            io.emit('broadcast_fila_atualizada', { tamanho: filaDisparos.length });
            return res.json({ ok: true, queued: true, mensagem: msg.nome });
        }
        iniciarBroadcast(job);
        res.json({ ok: true, queued: false, mensagem: msg.nome });
    } catch (e) {
        res.status(500).json({ error: 'falha ao enviar a mensagem' });
    }
});

// Texto do GymFit com o LINK DE ASSINATURA DO CONTRATO (cada link é único, então não dá para ser uma Mensagem Personalizada fixa): o GymFit manda o texto pronto e ele
// sai pelo mesmo caminho dos Disparos (pool de números, delay, fila). Só aceita texto que traga um link /assinar/<código> e de tamanho normal: a chave do GymFit
// não serve para mandar qualquer mensagem a qualquer número.
const LINK_ASSINATURA_GYMFIT = /https?:\/\/[^\s]+\/assinar\/[A-Za-z0-9_-]{20,}/;
app.post('/api/gymfit/enviar-texto', async (req, res) => {
    if (!autorizadoGymfit(req, res)) return;
    const telefone = String(req.body?.telefone || '').replace(/\D/g, '');
    const texto = String(req.body?.texto || '').trim();
    if (telefone.length < 10 || telefone.length > 15) return res.status(400).json({ error: 'telefone inválido' });
    if (!texto || texto.length > 1200 || !LINK_ASSINATURA_GYMFIT.test(texto)) return res.status(400).json({ error: 'texto não permitido para o GymFit (só mensagem com o link de assinatura do contrato)' });
    try {
        const algumPoolConectado = [...poolClients.values()].some(e => e.status === 'connected');
        if (!algumPoolConectado && !isConnected && !(await cloudApiDisponivelParaDisparo())) {
            return res.status(503).json({ error: 'Nenhum número de disparo conectado no Chatboot.' });
        }
        const dadosJob = montarJobDisparo({ body: { numeros: telefone, mensagem: texto, categoria: '', descricao: 'Contrato para assinar (GymFit)', delay_ms: 2000 } });
        const { listaNumeros, mensagem, delay_ms, delay_modo, delay_velocidade, categoria, mensagemId, descricaoFinal } = dadosJob;
        const { numerosPermitidosIds, templateWhatsapp, templateMediaPath } = await resolverRoteamentoETemplate(categoria, mensagemId);
        const job = { listaNumeros, mensagem, mediaFile: null, delay_ms, delay_modo, delay_velocidade, numerosPermitidosIds, descricao: descricaoFinal, templateWhatsapp, templateMediaPath, mensagemId };
        if (broadcastRunning) {
            filaDisparos.push(job);
            io.emit('broadcast_fila_atualizada', { tamanho: filaDisparos.length });
            return res.json({ ok: true, queued: true });
        }
        iniciarBroadcast(job);
        res.json({ ok: true, queued: false });
    } catch (e) {
        res.status(500).json({ error: 'falha ao enviar o texto' });
    }
});

app.get('/api/configuracoes', async (req, res) => {
    const rows = await db.all('SELECT * FROM configuracoes');
    const config = {};
    rows.forEach(r => { if (!ehChaveSensivel(r.chave)) config[r.chave] = r.valor; });
    res.json(config);
});

app.put('/api/configuracoes', async (req, res) => {
    const keys = Object.keys(req.body);
    for (const key of keys) {
        if (ehValorMascarado(req.body[key])) continue;
        await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', [key, String(req.body[key])]);
    }
    res.json({ success: true });
});

// Config da tela Inteligência Artificial. Credenciais saem mascaradas (só os
// últimos 4 caracteres) — o painel não tem login, e essa rota devolvia todas
// as chaves (OpenAI, Groq, Instagram, Gympulse...) em texto puro pra qualquer
// um com o link. O Salvar da tela reenvia o valor mascarado quando a chave
// não foi editada, e o PUT acima ignora (ehValorMascarado).
app.get('/api/ia/config', async (req, res) => {
    const rows = await db.all('SELECT * FROM configuracoes');
    const config = {};
    rows.forEach(r => { config[r.chave] = ehChaveSensivel(r.chave) ? mascararSegredo(r.valor) : r.valor; });
    config.anthropic_api_key_no_railway = !!process.env.ANTHROPIC_API_KEY;
    res.json(config);
});

// Config do Instagram (token/secret/verify token em texto puro) — só pra
// tela de Configurações, que precisa mostrar/editar o que já foi salvo.
// Mesma separação de /api/ia/config: a rota genérica /api/configuracoes
// nunca devolve essas chaves.
app.get('/api/instagram/config', async (req, res) => {
    const rows = await db.all("SELECT chave, valor FROM configuracoes WHERE chave LIKE 'instagram_%'");
    const config = {};
    rows.forEach(r => config[r.chave] = r.valor);
    res.json({
        page_access_token: mascararSegredo(config.instagram_page_access_token || ''),
        app_secret: mascararSegredo(config.instagram_app_secret || ''),
        verify_token: config.instagram_verify_token || '',
    });
});

app.put('/api/instagram/config', async (req, res) => {
    let { page_access_token, app_secret, verify_token } = req.body;
    if (ehValorMascarado(page_access_token)) page_access_token = undefined;
    if (ehValorMascarado(app_secret)) app_secret = undefined;
    if (page_access_token !== undefined) await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['instagram_page_access_token', page_access_token]);
    if (app_secret !== undefined) await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['instagram_app_secret', app_secret]);
    if (verify_token !== undefined) await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['instagram_verify_token', verify_token]);
    res.json({ success: true });
});

// =====================================
// INSTAGRAM: INSCRIÇÃO DO WEBHOOK NA META (verificar e corrigir)
// =====================================
// A Meta só manda Direct e marcação no Story (story_mention) para /webhook/instagram quando:
// (1) o app da Meta tem a assinatura do objeto "instagram" com o campo "messages" apontando para este
//     servidor (/{app-id}/subscriptions, com o token do app = app-id|app-secret);
// (2) a Página ligada ao Instagram da academia está inscrita no app (/{page-id}/subscribed_apps).
// Em 03/12/2026 os logs HTTP do Railway mostraram zero POST /webhook/instagram em 2 dias (WhatsApp: 366)
// e nenhuma conversa do Instagram no Bate Papo: por isso o repost de quem marca a academia nunca rodou.
// GET /api/instagram/webhook-status só lê; POST /api/instagram/webhook-assinar corrige o que faltar.
// Nenhuma das duas devolve token ou secret.
async function roboDirectInstagramLigado() {
    const r = await db.get("SELECT valor FROM configuracoes WHERE chave = 'instagram_robo_direct'");
    return !!r && r.valor === '1';
}

async function passoGraph(nome, fn, erros) {
    try { return await fn(); } catch (e) { erros.push(`${nome}: ${e.message}`); return null; }
}

async function statusWebhookInstagram() {
    const { pageAccessToken, appSecret, verifyToken } = await obterConfigInstagram();
    if (!pageAccessToken || !appSecret) throw new Error('Instagram não configurado (falta o Page Access Token ou o App Secret).');
    const dominio = process.env.RAILWAY_PUBLIC_DOMAIN;
    const erros = [];
    const appMeta = await passoGraph('app do token', () => graphRequest('GET', 'app', { accessToken: pageAccessToken }), erros);
    const appToken = appMeta ? `${appMeta.id}|${appSecret}` : null;
    // Tipo e permissões do token salvo (PAGE, USER...). Só o resumo: o token nunca sai daqui.
    const dbg = appToken ? await passoGraph('debug do token', () => graphRequest('GET', 'debug_token', { params: { input_token: pageAccessToken }, accessToken: appToken }), erros) : null;
    const infoToken = dbg?.data ? {
        tipo: dbg.data.type || null,
        valido: !!dbg.data.is_valid,
        expira: dbg.data.expires_at ? new Date(dbg.data.expires_at * 1000).toISOString() : 'nunca',
        escopos: dbg.data.scopes || [],
        perfil_id: dbg.data.profile_id || null,
    } : null;
    const eu = await passoGraph('dono do token', () => graphRequest('GET', 'me', { params: { fields: 'id,name' }, accessToken: pageAccessToken }), erros);
    // Página ligada ao Instagram: o próprio token, se for de Página; senão, as Páginas que o usuário administra.
    let pagina = null;
    let tokenPagina = null;
    let paginasVisiveis = [];
    if (infoToken?.tipo === 'PAGE' && eu) {
        const ig = await passoGraph('Instagram da página', () => graphRequest('GET', eu.id, { params: { fields: 'instagram_business_account{id,username}' }, accessToken: pageAccessToken }), erros);
        pagina = { ...eu, instagram_business_account: ig?.instagram_business_account || null };
        tokenPagina = pageAccessToken;
    } else if (eu) {
        const contas = await passoGraph('páginas do usuário', () => graphRequest('GET', 'me/accounts', { params: { fields: 'id,name,access_token,instagram_business_account{id,username},connected_instagram_account{id,username}', limit: '50' }, accessToken: pageAccessToken }), erros);
        const lista = contas?.data || [];
        paginasVisiveis = lista.map(p => ({ id: p.id, nome: p.name || null, instagram: p.instagram_business_account?.username || null, instagram_conectado: p.connected_instagram_account?.username || null, tem_token: !!p.access_token }));
        // Sem Página com Instagram ligado: com uma só Página, usa ela mesmo assim (a inscrição fica pronta
        // para quando o Instagram for ligado a ela), e avisa.
        const comIg = lista.find(p => p.instagram_business_account) || (lista.length === 1 ? lista[0] : null);
        if (comIg) { pagina = comIg; tokenPagina = comIg.access_token || null; }
        if (!lista.some(p => p.instagram_business_account)) erros.push(`nenhuma Página com Instagram ligado entre as ${lista.length} que o token enxerga`);
    }
    const inscricoes = pagina && tokenPagina ? await passoGraph('inscrições da página', () => graphRequest('GET', `${pagina.id}/subscribed_apps`, { accessToken: tokenPagina }), erros) : null;
    const paginaNoApp = appMeta && inscricoes ? ((inscricoes.data || []).find(a => String(a.id) === String(appMeta.id)) || null) : null;
    const assinaturas = appToken ? await passoGraph('assinaturas do app', () => graphRequest('GET', `${appMeta.id}/subscriptions`, { accessToken: appToken }), erros) : null;
    const ig = assinaturas ? ((assinaturas.data || []).find(s => s.object === 'instagram') || null) : null;
    const camposIg = ig ? (ig.fields || []).map(f => f.name || f) : [];
    const callbackEsperado = dominio ? `https://${dominio}/webhook/instagram` : null;

    const problemas = [];
    if (!dominio) problemas.push('RAILWAY_PUBLIC_DOMAIN não configurado');
    if (!verifyToken) problemas.push('falta o Verify Token do Instagram (Configurações)');
    if (infoToken && !infoToken.valido) problemas.push('o token salvo está inválido ou expirado');
    if (infoToken && infoToken.tipo !== 'PAGE') problemas.push(`o token salvo é do tipo ${infoToken.tipo}, não de Página: o ❤️ e o @ da menção (me/messages) precisam do token da Página`);
    if (inscricoes && !paginaNoApp) problemas.push('a Página não está inscrita no app (subscribed_apps)');
    if (pagina && !pagina.instagram_business_account) problemas.push(`a Página ${pagina.name || pagina.id} não tem conta do Instagram ligada: sem isso a Meta não manda Direct nem marcação no Story`);
    if (assinaturas && !ig) problemas.push('o app não tem webhook do objeto "instagram"');
    if (ig && !ig.active) problemas.push('o webhook "instagram" do app está inativo');
    if (ig && callbackEsperado && ig.callback_url !== callbackEsperado) problemas.push(`o webhook "instagram" aponta para ${ig.callback_url}, não para este servidor`);
    if (ig && !camposIg.includes('messages')) problemas.push('o webhook "instagram" não recebe o campo "messages" (Direct e marcação no Story)');

    return {
        ok: !erros.length && !problemas.length,
        app: appMeta ? { id: appMeta.id, nome: appMeta.name || null } : null,
        token: infoToken,
        dono_do_token: eu ? { id: eu.id, nome: eu.name || null } : null,
        token_salvo_e_de_pagina: infoToken?.tipo === 'PAGE',
        paginas_visiveis: paginasVisiveis,
        pagina: pagina ? { id: pagina.id, nome: pagina.name || null, instagram: pagina.instagram_business_account?.username || null } : null,
        pagina_inscrita_no_app: !!paginaNoApp,
        campos_da_pagina: paginaNoApp ? (paginaNoApp.subscribed_fields || []) : [],
        webhook_instagram: ig ? { ativo: !!ig.active, callback: ig.callback_url, campos: camposIg } : null,
        callback_esperado: callbackEsperado,
        robo_responde_direct: await roboDirectInstagramLigado(),
        problemas,
        erros,
        _interno: { appToken, paginaId: pagina?.id || null, pageAccessToken: tokenPagina, verifyToken, camposIg, paginaNoApp },
    };
}

function semInterno(status) {
    const { _interno, ...publico } = status;
    return publico;
}

// Quem é dono do app da Meta e da Página que o robô usa (só leitura): para achar o login do Facebook
// que administra os dois quando ele não é o que está no navegador (03/12/2026).
app.get('/api/instagram/donos', async (req, res) => {
    try {
        const { pageAccessToken, appSecret } = await obterConfigInstagram();
        if (!pageAccessToken || !appSecret) return res.status(400).json({ error: 'Instagram não configurado.' });
        const erros = [];
        const appMeta = await passoGraph('app do token', () => graphRequest('GET', 'app', { accessToken: pageAccessToken }), erros);
        const appToken = appMeta ? `${appMeta.id}|${appSecret}` : null;
        const appInfo = appToken ? await passoGraph('dados do app', () => graphRequest('GET', appMeta.id, { params: { fields: 'name,contact_email,company,link' }, accessToken: appToken }), erros) : null;
        const papeis = appToken ? await passoGraph('funções do app', () => graphRequest('GET', `${appMeta.id}/roles`, { accessToken: appToken }), erros) : null;
        const funcoes = [];
        for (const p of (papeis?.data || [])) {
            const nome = await passoGraph(`nome do usuário ${p.user}`, () => graphRequest('GET', String(p.user), { params: { fields: 'name' }, accessToken: appToken }), erros);
            funcoes.push({ usuario: p.user, nome: nome?.name || null, funcao: p.role });
        }
        const pagina = await passoGraph('dados da Página', () => graphRequest('GET', 'me', { params: { fields: 'id,name,username,link,business{id,name}' }, accessToken: pageAccessToken }), erros);
        res.json({
            app: appInfo ? { id: appMeta.id, nome: appInfo.name || null, email_contato: appInfo.contact_email || null, empresa: appInfo.company || null, portfolio_dono: appInfo.owner_business || null } : (appMeta ? { id: appMeta.id, nome: appMeta.name || null } : null),
            funcoes_no_app: funcoes,
            pagina: pagina ? { id: pagina.id, nome: pagina.name || null, usuario: pagina.username || null, portfolio_dono: pagina.business || null } : null,
            erros,
        });
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
});

// Quem administra o portfólio dono da Página do robô (só leitura), usando os tokens que o robô já tem.
// E-mails saem mascarados: a rota não tem login (03/12/2026).
function mascararEmail(email) {
    if (!email || !email.includes('@')) return email || null;
    const [local, dominio] = email.split('@');
    return `${local.slice(0, 3)}${'•'.repeat(Math.max(1, local.length - 3))}@${dominio}`;
}

app.get('/api/instagram/portfolio', async (req, res) => {
    try {
        const ig = await obterConfigInstagram();
        const wa = await obterConfigWhatsappCloud();
        const linhaBiz = await db.get("SELECT valor FROM configuracoes WHERE chave = 'whatsapp_cloud_business_id'");
        const erros = [];
        const pagina = ig.pageAccessToken ? await passoGraph('Página', () => graphRequest('GET', 'me', { params: { fields: 'id,name,business{id,name}' }, accessToken: ig.pageAccessToken }), erros) : null;
        const businessId = req.query.business || pagina?.business?.id || linhaBiz?.valor || null;
        const tokens = [];
        for (const [nome, tok] of [['whatsapp', wa.accessToken], ['instagram', ig.pageAccessToken]]) {
            if (!tok) continue;
            const dbg = await passoGraph(`tipo do token ${nome}`, () => graphRequest('GET', 'debug_token', { params: { input_token: tok }, accessToken: tok }), erros);
            const d = dbg?.data || {};
            const eu = await passoGraph(`dono do token ${nome}`, () => graphRequest('GET', 'me', { params: { fields: 'id,name' }, accessToken: tok }), erros);
            tokens.push({ nome, tipo: d.type || null, app: d.app_id || null, app_nome: d.application || null, valido: d.is_valid ?? null, escopos: d.scopes || [], dono: eu ? { id: eu.id, nome: eu.name || null } : null, _tok: tok });
        }
        let portfolio = null;
        if (businessId) {
            for (const t of tokens) {
                const info = await passoGraph(`portfólio via token ${t.nome}`, () => graphRequest('GET', businessId, { params: { fields: 'id,name' }, accessToken: t._tok }), erros);
                if (!info) continue;
                const pessoas = await passoGraph(`pessoas via token ${t.nome}`, () => graphRequest('GET', `${businessId}/business_users`, { params: { fields: 'id,name,email,role', limit: '50' }, accessToken: t._tok }), erros);
                const convites = await passoGraph(`convites via token ${t.nome}`, () => graphRequest('GET', `${businessId}/pending_users`, { params: { fields: 'id,email,role,status', limit: '50' }, accessToken: t._tok }), erros);
                const sistema = await passoGraph(`usuários do sistema via token ${t.nome}`, () => graphRequest('GET', `${businessId}/system_users`, { params: { fields: 'id,name,role', limit: '50' }, accessToken: t._tok }), erros);
                const igs = await passoGraph(`Instagram do portfólio via token ${t.nome}`, () => graphRequest('GET', `${businessId}/instagram_accounts`, { params: { fields: 'id,username', limit: '50' }, accessToken: t._tok }), erros);
                portfolio = {
                    id: info.id, nome: info.name || null, lido_com: t.nome,
                    pessoas: (pessoas?.data || []).map(p => ({ nome: p.name || null, email: mascararEmail(p.email), funcao: p.role || null })),
                    convites_pendentes: (convites?.data || []).map(c => ({ email: mascararEmail(c.email), funcao: c.role || null, status: c.status || null })),
                    usuarios_do_sistema: (sistema?.data || []).map(s => ({ id: s.id, nome: s.name || null, funcao: s.role || null })),
                    instagram: (igs?.data || []).map(i => ({ id: i.id, usuario: i.username || null })),
                };
                if (pessoas) break;
            }
        }
        res.json({ pagina, business_id: businessId, tokens: tokens.map(({ _tok, ...t }) => t), portfolio, erros });
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
});

app.get('/api/instagram/webhook-status', async (req, res) => {
    try {
        res.json(semInterno(await statusWebhookInstagram()));
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
});

app.post('/api/instagram/webhook-assinar', async (req, res) => {
    try {
        const antes = await statusWebhookInstagram();
        const { appToken, paginaId, pageAccessToken, verifyToken, camposIg, paginaNoApp } = antes._interno;
        const feitos = [];
        const erros = [];
        if (!appToken || !paginaId) return res.status(400).json({ error: 'Não deu para identificar o app ou a Página pelo token.', antes: semInterno(antes) });
        if (!antes.callback_esperado || !verifyToken) return res.status(400).json({ error: 'Falta RAILWAY_PUBLIC_DOMAIN ou o Verify Token.', antes: semInterno(antes) });

        // (1) Webhook "instagram" do app apontando para cá, com "messages" (mantém os campos que já tinha).
        // A Meta chama GET /webhook/instagram para confirmar o verify_token antes de aceitar.
        const wh = antes.webhook_instagram;
        if (!wh || !wh.ativo || wh.callback !== antes.callback_esperado || !camposIg.includes('messages')) {
            const campos = Array.from(new Set([...camposIg, 'messages']));
            await passoGraph('assinar webhook "instagram" no app', async () => {
                await graphRequest('POST', `${antes.app.id}/subscriptions`, {
                    params: { object: 'instagram', callback_url: antes.callback_esperado, fields: campos.join(','), verify_token: verifyToken, include_values: 'true' },
                    accessToken: appToken,
                });
                feitos.push(`webhook "instagram" do app -> ${antes.callback_esperado} (${campos.join(', ')})`);
            }, erros);
        }

        // (2) Página inscrita no app. "messages" é o campo do Direct; se a Meta recusar, tenta "feed".
        if (!paginaNoApp) {
            let inscrita = false;
            for (const campo of ['messages', 'feed']) {
                if (inscrita) break;
                await passoGraph(`inscrever a Página no app (${campo})`, async () => {
                    await graphRequest('POST', `${paginaId}/subscribed_apps`, { params: { subscribed_fields: campo }, accessToken: pageAccessToken });
                    inscrita = true;
                    feitos.push(`Página inscrita no app (${campo})`);
                }, erros);
            }
        }

        // (3) O robô usa me/messages (❤️ e @ da menção): precisa do token da Página, não do usuário do sistema.
        if (!antes.token_salvo_e_de_pagina && pageAccessToken) {
            await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['instagram_page_access_token', pageAccessToken]);
            feitos.push(`token da Página ${antes.pagina?.nome || paginaId} salvo no lugar do token do usuário do sistema`);
        }

        const depois = await statusWebhookInstagram();
        console.log(`📸 Webhook do Instagram: ${feitos.length ? feitos.join('; ') : 'nada a corrigir'}${erros.length ? ' | erros: ' + erros.join('; ') : ''}`);
        res.json({ feitos, erros, depois: semInterno(depois) });
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
});

// =====================================
// CONEXÃO DIRETA COM O INSTAGRAM (Instagram Login, app ChatbootPro) — 03/12/2026
// =====================================
// A Página "Planeta Corpo Club+" do app BotPro Planeta Corpo pertence a um portfólio a que nenhum login atual tem
// acesso, então o Instagram da academia nunca pôde ser ligado a ela e a Meta nunca mandou as marcações. Aqui o
// Instagram conecta direto no app ChatbootPro, sem Página: /instagram/conectar → login do Instagram →
// /instagram/callback guarda o token (60 dias, renovado sozinho) e inscreve a conta no webhook "messages", que chega
// no mesmo POST /webhook/instagram. Variáveis do Railway: INSTAGRAM_LOGIN_APP_ID e INSTAGRAM_LOGIN_APP_SECRET
// ("ID do app do Instagram" e "Chave secreta do app do Instagram" no painel da Meta: ChatbootPro → Instagram →
// Configuração da API com login do Instagram). Estado em GET /api/instagram/conexao-direta.
const IG_LOGIN_ESCOPOS = 'instagram_business_basic,instagram_business_manage_messages';
const IG_LOGIN_VALIDADE_PADRAO_S = 60 * 24 * 60 * 60;

function igLoginRedirectUri() {
    const dominio = process.env.RAILWAY_PUBLIC_DOMAIN;
    return dominio ? `https://${dominio}/instagram/callback` : null;
}

async function obterConfigInstagramLogin() {
    const rows = await db.all("SELECT chave, valor FROM configuracoes WHERE chave LIKE 'instagram_login_%'");
    const c = {};
    rows.forEach(r => c[r.chave] = r.valor);
    return {
        appId: process.env.INSTAGRAM_LOGIN_APP_ID || null,
        appSecret: process.env.INSTAGRAM_LOGIN_APP_SECRET || null,
        token: c.instagram_login_token || null,
        userId: c.instagram_login_user_id || null,
        username: c.instagram_login_username || null,
        expira: c.instagram_login_expira || null,
        renovado: c.instagram_login_renovado || null,
        estado: c.instagram_login_state_token || null,
    };
}

async function salvarConfigsInstagramLogin(pares) {
    for (const [chave, valor] of Object.entries(pares)) {
        await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', [chave, valor == null ? '' : String(valor)]);
    }
}

function paginaSimplesInstagram(titulo, texto) {
    const esc = (t) => String(t).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
    return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titulo)}</title></head>`
        + `<body style="font-family:system-ui,sans-serif;max-width:560px;margin:48px auto;padding:0 16px;line-height:1.5"><h1 style="font-size:22px">${esc(titulo)}</h1><p>${esc(texto)}</p></body></html>`;
}

async function igLoginFetchJson(url, opcoes = {}, etapa = '') {
    const r = await fetch(url, { ...opcoes, redirect: 'manual', signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(() => ({}));
    if (r.status >= 300 && r.status < 400) throw new Error(`${etapa}: a Meta redirecionou (HTTP ${r.status}) para ${r.headers.get('location') || '?'}`);
    if (!r.ok) throw new Error(`${etapa}: ${j.error_message || j.error?.message || `HTTP ${r.status}`}`);
    return j;
}

async function inscreverInstagramLoginNoWebhook(token) {
    return graphRequest('POST', 'me/subscribed_apps', { params: { subscribed_fields: 'messages' }, accessToken: token, host: 'graph.instagram.com' });
}

app.get('/instagram/conectar', async (req, res) => {
    try {
        const cfg = await obterConfigInstagramLogin();
        const redirect = igLoginRedirectUri();
        if (!cfg.appId || !cfg.appSecret || !redirect) {
            return res.status(503).send(paginaSimplesInstagram('Falta configurar', 'Faltam as variáveis INSTAGRAM_LOGIN_APP_ID e/ou INSTAGRAM_LOGIN_APP_SECRET no Railway.'));
        }
        const estado = `${Date.now()}.${require('crypto').randomBytes(16).toString('hex')}`;
        await salvarConfigsInstagramLogin({ instagram_login_state_token: estado });
        const url = new URL('https://www.instagram.com/oauth/authorize');
        url.searchParams.set('client_id', cfg.appId);
        url.searchParams.set('redirect_uri', redirect);
        url.searchParams.set('response_type', 'code');
        url.searchParams.set('scope', IG_LOGIN_ESCOPOS);
        url.searchParams.set('state', estado);
        res.redirect(url.toString());
    } catch (e) {
        res.status(500).send(paginaSimplesInstagram('Erro', e.message));
    }
});

app.get('/instagram/callback', async (req, res) => {
    try {
        const cfg = await obterConfigInstagramLogin();
        const { code, state } = req.query;
        if (req.query.error_description || req.query.error) throw new Error(String(req.query.error_description || req.query.error));
        const criadoEm = Number(String(state || '').split('.')[0]);
        if (!code || !state || state !== cfg.estado || !(Date.now() - criadoEm < 15 * 60 * 1000)) {
            throw new Error('Link expirado ou inválido. Abra /instagram/conectar de novo.');
        }
        await salvarConfigsInstagramLogin({ instagram_login_state_token: '' });

        // 1) código → token curto (1h)
        const curto = await igLoginFetchJson('https://api.instagram.com/oauth/access_token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                client_id: cfg.appId, client_secret: cfg.appSecret, grant_type: 'authorization_code',
                redirect_uri: igLoginRedirectUri(), code: String(code).replace(/#_$/, ''),
            }),
        }, 'troca do código');
        const tokenCurto = curto.access_token || curto.data?.[0]?.access_token;
        if (!tokenCurto) throw new Error('troca do código: a Meta não devolveu o token.');
        console.log(`📸 Conexão direta: código trocado (user_id ${curto.user_id || curto.data?.[0]?.user_id || '?'}, permissões: ${[].concat(curto.permissions || curto.data?.[0]?.permissions || []).join(',') || '?'}).`);

        // 2) token curto → token de 60 dias
        const urlLongo = new URL('https://graph.instagram.com/access_token');
        urlLongo.searchParams.set('grant_type', 'ig_exchange_token');
        urlLongo.searchParams.set('client_secret', cfg.appSecret);
        urlLongo.searchParams.set('access_token', tokenCurto);
        // Se a troca por 60 dias falhar, segue com o token curto (1h) só para registrar a conta e a inscrição.
        let longo;
        try {
            longo = await igLoginFetchJson(urlLongo, {}, 'token de 60 dias');
            if (!longo.access_token) throw new Error('token de 60 dias: resposta sem token');
        } catch (e) {
            console.error(`❌ Conexão direta: ${e.message}`);
            longo = { access_token: tokenCurto, expires_in: 3600, _aviso: e.message };
        }

        // 3) qual conta é (user_id = o id que vem nos webhooks)
        let eu;
        try {
            eu = await graphRequest('GET', 'me', { params: { fields: 'user_id,username' }, accessToken: longo.access_token, host: 'graph.instagram.com' });
        } catch (e) { throw new Error(`dados da conta (GET me): ${e.message}`); }
        await salvarConfigsInstagramLogin({
            instagram_login_token: longo.access_token,
            instagram_login_user_id: eu.user_id || eu.id || '',
            instagram_login_username: eu.username || '',
            instagram_login_expira: new Date(Date.now() + (longo.expires_in || IG_LOGIN_VALIDADE_PADRAO_S) * 1000).toISOString(),
            instagram_login_renovado: new Date().toISOString(),
        });

        // 4) inscreve a conta no webhook "messages" (Direct e marcação no Story)
        let inscricao = 'ok';
        try { await inscreverInstagramLoginNoWebhook(longo.access_token); } catch (e) { inscricao = `falhou: ${e.message}`; }
        console.log(`📸 Instagram @${eu.username} conectado direto (Instagram Login, app ChatbootPro). Inscrição em "messages": ${inscricao}`);
        res.send(paginaSimplesInstagram('Instagram conectado', `@${eu.username} está conectado ao robô. Inscrição nas mensagens: ${inscricao}.${longo._aviso ? ` Atenção: ${longo._aviso} (token vale só 1h).` : ''} Pode fechar esta página.`));
    } catch (e) {
        console.error('❌ Conexão direta do Instagram:', e.message);
        res.status(400).send(paginaSimplesInstagram('Não deu para conectar', e.message));
    }
});

// Token de 60 dias: renova quando faltam menos de 20 (a Meta só renova token com mais de 24h).
async function renovarTokenInstagramLogin() {
    const cfg = await obterConfigInstagramLogin();
    if (!cfg.token) return;
    const faltam = cfg.expira ? new Date(cfg.expira).getTime() - Date.now() : 0;
    const desdeUltima = cfg.renovado ? Date.now() - new Date(cfg.renovado).getTime() : Infinity;
    if (faltam > 20 * 86400000 || desdeUltima < 86400000) return;
    try {
        const url = new URL('https://graph.instagram.com/refresh_access_token');
        url.searchParams.set('grant_type', 'ig_refresh_token');
        url.searchParams.set('access_token', cfg.token);
        const j = await igLoginFetchJson(url);
        if (!j.access_token) throw new Error('resposta sem token');
        await salvarConfigsInstagramLogin({
            instagram_login_token: j.access_token,
            instagram_login_expira: new Date(Date.now() + (j.expires_in || IG_LOGIN_VALIDADE_PADRAO_S) * 1000).toISOString(),
            instagram_login_renovado: new Date().toISOString(),
        });
        console.log('🔄 Token da conexão direta do Instagram renovado.');
    } catch (e) {
        console.error('❌ Não consegui renovar o token da conexão direta do Instagram:', e.message);
    }
}
setInterval(() => renovarTokenInstagramLogin().catch(() => {}), 6 * 60 * 60 * 1000);

// Estado da conexão direta (só leitura; o token nunca sai daqui).
app.get('/api/instagram/conexao-direta', async (req, res) => {
    try {
        const cfg = await obterConfigInstagramLogin();
        const erros = [];
        const inscricao = cfg.token
            ? await passoGraph('inscrição no webhook', () => graphRequest('GET', 'me/subscribed_apps', { accessToken: cfg.token, host: 'graph.instagram.com' }), erros)
            : null;
        res.json({
            app_id_configurado: !!cfg.appId,
            app_secret_configurado: !!cfg.appSecret,
            redirect_uri: igLoginRedirectUri(),
            conectado: !!cfg.token,
            usuario: cfg.username,
            user_id: cfg.userId,
            expira: cfg.expira,
            inscricao,
            erros,
        });
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
});

// Stories no ar agora na conta da academia, para o módulo Instagram da TV Planeta Corpo (GymFit). Só leitura, com a chave do GymFit.
// Uma leitura por minuto, a mesma para todos; a que falhou não fica guardada.
let storiesGuardados = null;
app.get('/api/gymfit/stories', async (req, res) => {
    if (!autorizadoGymfit(req, res)) return;
    if (!storiesGuardados || Date.now() - storiesGuardados.em >= 60000) {
        const novo = { em: Date.now(), dados: obterConfigInstagramLogin().then((conexao) => lerStories(conexao)) };
        novo.dados.catch(() => { if (storiesGuardados === novo) storiesGuardados = null; });
        storiesGuardados = novo;
    }
    try {
        res.json(await storiesGuardados.dados);
    } catch (e) {
        res.status(e.semConexao ? 503 : 502).json({ error: e.message });
    }
});

// Refaz a inscrição da conta conectada no webhook "messages".
app.post('/api/instagram/conexao-direta/inscrever', async (req, res) => {
    try {
        const cfg = await obterConfigInstagramLogin();
        if (!cfg.token) return res.status(400).json({ error: 'Nenhum Instagram conectado direto. Abra /instagram/conectar.' });
        const r = await inscreverInstagramLoginNoWebhook(cfg.token);
        console.log(`📸 Conexão direta do Instagram: inscrição em "messages" refeita (${JSON.stringify(r)}).`);
        res.json({ ok: true, resposta: r });
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
});

// Essa rota não tem autenticação nenhuma (nem essa nem o resto do painel) —
// devolver access_token/app_secret em texto puro pra qualquer um que bater
// nessa URL era um vazamento de credencial real (achado em 09/09, ver
// [[project_whatsapp_coex_embedded_signup]]). Mascara mantendo só os
// últimos 4 caracteres — dá pra reconhecer QUAL token está salvo (útil pra
// conferir se bate com o que está no Meta) sem expor o valor de verdade. A
// tela de Configurações (public/app.js) só reenvia esses dois campos no
// Salvar quando o valor foi realmente editado, pra não sobrescrever o
// token real pela versão mascarada por engano.
function mascararSegredo(valor) {
    if (!valor) return '';
    if (valor.length <= 4) return '••••';
    return '•'.repeat(Math.min(24, valor.length - 4)) + valor.slice(-4);
}

// Config do WhatsApp Business Cloud API — a rota genérica /api/configuracoes
// nunca devolve essas chaves (mesma separação de /api/instagram/config).
app.get('/api/whatsapp-cloud/config', async (req, res) => {
    const rows = await db.all("SELECT chave, valor FROM configuracoes WHERE chave LIKE 'whatsapp_cloud_%'");
    const config = {};
    rows.forEach(r => config[r.chave] = r.valor);
    res.json({
        access_token: mascararSegredo(config.whatsapp_cloud_access_token || ''),
        phone_number_id: config.whatsapp_cloud_phone_number_id || '',
        waba_id: config.whatsapp_cloud_waba_id || '',
        app_secret: mascararSegredo(config.whatsapp_cloud_app_secret || ''),
        verify_token: config.whatsapp_cloud_verify_token || '',
    });
});

app.put('/api/whatsapp-cloud/config', async (req, res) => {
    let { access_token, phone_number_id, waba_id, app_secret, verify_token } = req.body;
    if (ehValorMascarado(access_token)) access_token = undefined;
    if (ehValorMascarado(app_secret)) app_secret = undefined;
    if (access_token !== undefined) await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['whatsapp_cloud_access_token', access_token]);
    if (phone_number_id !== undefined) await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['whatsapp_cloud_phone_number_id', phone_number_id]);
    if (waba_id !== undefined) await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['whatsapp_cloud_waba_id', waba_id]);
    if (app_secret !== undefined) await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['whatsapp_cloud_app_secret', app_secret]);
    if (verify_token !== undefined) await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['whatsapp_cloud_verify_token', verify_token]);
    res.json({ success: true });
});

// Botão "Ativar/Desativar Coexistência" (Configurações → WhatsApp Business).
// Desligar não mexe em nada na Meta (o app do celular continua funcionando
// normal) — só faz o BotPro ignorar as mensagens do número em Coexistência e
// responder tudo pelo número principal.
app.get('/api/whatsapp-cloud/coex', async (req, res) => {
    try {
        const coex = await obterConfigCoex();
        const contatos = coex.phoneNumberId
            ? (await db.get('SELECT COUNT(*) AS c FROM whatsapp_cloud_rota WHERE phone_number_id = ?', coex.phoneNumberId)).c
            : 0;
        res.json({ ativa: coex.ativa, phone_number_id: coex.phoneNumberId, display_phone_number: coex.displayPhoneNumber, contatos });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/whatsapp-cloud/coex', async (req, res) => {
    const ativa = !!req.body?.ativa;
    await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['whatsapp_coex_ativa', ativa ? '1' : '0']);
    console.log(`📱 Coexistência ${ativa ? 'ATIVADA' : 'DESATIVADA'} pela tela de Configurações.`);
    res.json({ success: true, ativa });
});

// =====================================
// EMBEDDED SIGNUP COM COEXISTÊNCIA (CoEx) — página /signup deixa a
// recepção conectar o WhatsApp Business App (celular) ao Cloud API sem
// desconectar o app do celular. As duas rotas abaixo são chamadas pelo
// JS da própria página (public/embedded-signup.html) e gravam direto nas
// MESMAS chaves de `configuracoes` que obterConfigWhatsappCloud() já lê
// pra mandar mensagem pela API Oficial — terminar esse fluxo já deixa o
// Cloud API funcionando, sem precisar preencher nada manualmente em
// Configurações depois.
app.get('/signup', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'embedded-signup.html'));
});

// O `code` do FB.login() expira em ~30s — por isso troca na hora, sem
// nenhuma fila/retry no meio do caminho.
app.post('/whatsapp/exchange-token', cors(), async (req, res) => {
    try {
        const { code } = req.body || {};
        if (!code) return res.status(400).json({ success: false, error: 'code é obrigatório.' });
        const resultado = await trocarCodigoPorAccessTokenWhatsappCloud(code, process.env.WA_APP_SECRET);
        if (!resultado?.access_token) throw new Error('A Meta não retornou access_token.');
        await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['whatsapp_cloud_access_token', resultado.access_token]);
        console.log('✅ [Embedded Signup] Access token obtido e salvo.');
        res.json({ success: true, access_token: resultado.access_token });
    } catch (err) {
        console.error('🧨 [Embedded Signup] Erro ao trocar code por access token:', err.message);
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/whatsapp/coex-assets', cors(), async (req, res) => {
    try {
        const { phone_number_id, waba_id, business_id } = req.body || {};
        if (!phone_number_id || !waba_id) return res.status(400).json({ success: false, error: 'phone_number_id e waba_id são obrigatórios.' });

        const { accessToken } = await obterConfigWhatsappCloud();
        if (!accessToken) return res.status(400).json({ success: false, error: 'Nenhum access token salvo ainda — chame /whatsapp/exchange-token antes.' });

        await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['whatsapp_cloud_phone_number_id', phone_number_id]);
        await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['whatsapp_cloud_waba_id', waba_id]);
        if (business_id) await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['whatsapp_cloud_business_id', business_id]);

        await inscreverWebhookWabaWhatsappCloud(waba_id, accessToken);
        console.log(`✅ [Embedded Signup] CoEx concluído — phone_number_id=${phone_number_id} waba_id=${waba_id}${business_id ? ` business_id=${business_id}` : ''}`);
        res.json({ success: true });
    } catch (err) {
        console.error('🧨 [Embedded Signup] Erro ao salvar assets do CoEx:', err.message);
        res.status(500).json({ success: false, error: err.message });
    }
});

// Consulta ao vivo na Meta o status do número configurado — não depende de
// nada salvo localmente. Criado pra responder com certeza "o CoEx está
// ativo?" sem precisar confiar só em log (o evento que confirma o CoEx do
// lado da Meta acontece no navegador do usuário, não chega aqui).
app.get('/api/whatsapp-cloud/status', async (req, res) => {
    try {
        const { accessToken, phoneNumberId } = await obterConfigWhatsappCloud();
        if (!accessToken || !phoneNumberId) return res.status(400).json({ error: 'WhatsApp Business API não configurado (falta access token ou phone_number_id).' });
        const status = await consultarStatusNumeroWhatsappCloud(phoneNumberId, accessToken);
        res.json(status);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Lista todos os números da WABA — dá pra ver se um número já apareceu do
// lado da Meta (ex: após um Embedded Signup) mesmo sem o phone_number_id
// dele estar salvo em `configuracoes` ainda.
app.get('/api/whatsapp-cloud/numeros', async (req, res) => {
    try {
        const { accessToken, wabaId } = await obterConfigWhatsappCloud();
        if (!accessToken || !wabaId) return res.status(400).json({ error: 'WhatsApp Business API não configurado (falta access token ou waba_id).' });
        const numeros = await listarNumerosWabaWhatsappCloud(wabaId, accessToken);
        res.json(numeros);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Monitor exclusivo da API Oficial (tela "Monitor API Oficial") — mesma
// tabela conversas de sempre, só filtrando canal='whatsapp_cloud' (cobre
// mensagem enviada pelo BotPro/automação E eco do WhatsApp Business App via
// Coexistência, que também grava com esse canal). resumoHoje agrega por
// direção/ack em SQL em vez de reprocessar no JS — mais barato e não
// depende do LIMIT da lista de mensagens.
app.get('/api/whatsapp-cloud/mensagens', async (req, res) => {
    try {
        const mensagens = await db.all(
            `SELECT id, telefone, nome, direcao, texto, tipo, ts, ack, manual, erro_envio
             FROM conversas WHERE canal = 'whatsapp_cloud'
             ORDER BY ts DESC LIMIT 300`
        );
        const linhasResumo = await db.all(
            `SELECT direcao, ack, COUNT(*) as c FROM conversas
             WHERE canal = 'whatsapp_cloud' AND date(ts) = date('now')
             GROUP BY direcao, ack`
        );
        const resumoHoje = { enviadas: 0, recebidas: 0, entregues: 0, lidas: 0, falhas: 0 };
        for (const linha of linhasResumo) {
            if (linha.direcao === 'in') { resumoHoje.recebidas += linha.c; continue; }
            resumoHoje.enviadas += linha.c;
            if (linha.ack === 2 || linha.ack === 3) resumoHoje.entregues += linha.c;
            if (linha.ack === 3) resumoHoje.lidas += linha.c;
            if (linha.ack === -1) resumoHoje.falhas += linha.c;
        }
        res.json({ resumoHoje, mensagens });
    } catch (e) {
        res.status(500).json({ erro: e.message });
    }
});

// Alerta de pagamento da Meta (ver registrarFalhaPagamentoMeta) — banner do
// Painel de Controle e menu piscando. "Já resolvi" limpa todas as contas; se
// a Meta recusar de novo, o alerta volta sozinho na próxima falha.
app.get('/api/whatsapp-cloud/alerta-pagamento', async (req, res) => {
    try {
        res.json(alertaPagamentoParaPainel(await lerAlertaPagamentoMeta()));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/whatsapp-cloud/alerta-pagamento/dispensar', async (req, res) => {
    try {
        await limparAlertaPagamentoMeta(undefined, 'dispensado no Painel de Controle');
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Status de aprovação de TODOS os templates na conta, direto da Meta — cobre
// tanto os vinculados a Mensagens Personalizadas (mensagens_personalizadas.
// template_whatsapp) quanto os que não têm nenhuma linha lá, como o
// "resumo_treino_diario" do Gympulse (nome hardcoded no webhook, nunca passou
// pelo fluxo de submissão automática). Usado pra investigar reclamação de
// "mas está aprovado" sem precisar confiar só no que o sistema já sabe.
app.get('/api/whatsapp-cloud/templates', async (req, res) => {
    try {
        const config = await obterConfigWhatsappCloud();
        const templates = await listarTemplatesWhatsappCloud(config);
        res.json(templates);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// =====================================
// INTEGRAÇÃO COM GYMPULSE (resumo diário de treino → WhatsApp do aluno)
// =====================================
// A chave fica salva em "configuracoes" (mesmo padrão do resto das
// integrações) em vez de variável de ambiente — assim dá pra ver/regerar
// pela tela de Integração sem precisar mexer no Railway. Gera sozinha na
// primeira vez que alguém pede a config, pra já vir com um valor pronto pra
// colar no Gympulse sem precisar de um passo manual de "criar senha".
async function obterConfigGympulse() {
    const row = await db.get("SELECT valor FROM configuracoes WHERE chave = 'gympulse_webhook_key'");
    if (row?.valor) return { webhookKey: row.valor };
    const novaChave = require('crypto').randomBytes(24).toString('hex');
    await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['gympulse_webhook_key', novaChave]);
    return { webhookKey: novaChave };
}

// Mascarada (painel sem login — ver /api/ia/config). A chave completa só
// aparece uma vez, na resposta do Regenerar abaixo, pra colar no Gympulse.
app.get('/api/gympulse/config', async (req, res) => {
    const { webhookKey } = await obterConfigGympulse();
    res.json({ webhook_key: mascararSegredo(webhookKey) });
});

// Regenerar invalida a chave antiga na hora — quem ainda usa a velha do lado
// do Gympulse passa a tomar 401 até atualizarem lá também.
app.put('/api/gympulse/config', async (req, res) => {
    const novaChave = require('crypto').randomBytes(24).toString('hex');
    await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['gympulse_webhook_key', novaChave]);
    res.json({ success: true, webhook_key: novaChave });
});

// Roteamento do Gympulse (linha "Gympulse" na lista de automações do Painel):
// chave 'gympulse' em disparo_roteamento, mesma regra das automações
// (Coexistência primeiro, API Oficial de reserva; nada marcado = direto pelo
// Principal). Sem linha ainda = herda o checkbox antigo
// gympulse_usa_whatsapp_cloud (ligado por padrão = só a API Oficial).
async function idsRoteamentoGympulse() {
    const regra = await db.get("SELECT numeros_ids FROM disparo_roteamento WHERE campanha_chave = 'gympulse'");
    if (regra?.numeros_ids) return regra.numeros_ids.split(',').filter(Boolean).map(Number);
    const legado = await db.get("SELECT valor FROM configuracoes WHERE chave = 'gympulse_usa_whatsapp_cloud'");
    if (legado?.valor === 'false') return [];
    const rowCloudApi = await db.get("SELECT id FROM disparo_numeros WHERE tipo = 'cloud_api' LIMIT 1");
    return rowCloudApi ? [rowCloudApi.id] : [];
}

// Liga/desliga geral das mensagens do Gympulse (botão no Painel de Controle) —
// ligado por padrão: ausência da chave = ligado, como sempre funcionou.
async function gympulseMensagensAtivas() {
    const row = await db.get("SELECT valor FROM configuracoes WHERE chave = 'gympulse_mensagens_ativas'");
    return row?.valor !== '0';
}

app.get('/api/gympulse/ativa', async (req, res) => {
    res.json({ ativa: await gympulseMensagensAtivas() });
});

app.put('/api/gympulse/ativa', async (req, res) => {
    const ativa = !!req.body?.ativa;
    await db.run("INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES ('gympulse_mensagens_ativas', ?)", ativa ? '1' : '0');
    console.log(`🏋️ Mensagens do Gympulse ${ativa ? 'LIGADAS' : 'DESLIGADAS'} pelo Painel de Controle.`);
    res.json({ ativa });
});

// "Dentro da janela de 24h" = teve pelo menos uma mensagem RECEBIDA (direcao
// 'in') nas últimas 24h — é a mesma regra que a Meta usa pra decidir se
// aceita texto livre ou exige Template aprovado. Usado pelo webhook do
// Gympulse pra decidir ANTES de enviar (não depois de falhar) — a Meta pode
// ACEITAR um texto livre pra contato frio na hora e só recusar a entrega de
// verdade depois, de forma assíncrona (ack=-1), quando já não dá mais pra
// reagir (incidente real, 05/09: resumo semanal "enviado" sem erro nenhum,
// confirmado como falha só minutos depois, sem nenhum fallback rodar).
async function contatoRespondeuNasUltimas24h(telefone) {
    const ultimaIn = await db.get(
        "SELECT 1 FROM conversas WHERE telefone = ? AND direcao = 'in' AND datetime(ts) >= datetime('now', '-24 hours') LIMIT 1",
        telefone
    );
    return !!ultimaIn;
}

// Chamado pelo Gympulse toda vez que um aluno termina o treino do dia.
// matricula é a chave de ligação entre os dois sistemas — o BotPro já
// conhece o telefone de cada aluno pela matrícula (mesmo cadastro usado em
// Regras/Automação/Relatório).
app.post('/webhooks/gympulse-daily-report', async (req, res) => {
    try {
        const { webhookKey } = await obterConfigGympulse();
        const auth = req.headers['authorization'] || '';
        const tokenRecebido = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length) : '';
        if (!webhookKey || tokenRecebido !== webhookKey) {
            return res.status(401).json({ error: 'Não autorizado.' });
        }
        // Botão "Mensagens do Gympulse" no Painel de Controle desligado: recebe
        // e não envia nada. Responde 200 pro Gympulse não ficar reenviando.
        if (!(await gympulseMensagensAtivas())) {
            console.log(`⏸️ Gympulse: mensagens desligadas no Painel — nada enviado (matrícula ${req.body?.matricula || '?'}, period=${req.body?.period || '?'}).`);
            return res.json({ success: true, ignorado: true, motivo: 'Mensagens do Gympulse desligadas no BotPro.' });
        }

        const { matricula, studentName, totalCalories, totalPoints, totalDurationMin, zoneData, message, period, vars, imageUrl } = req.body || {};
        if (!matricula) return res.status(400).json({ error: 'Campo "matricula" é obrigatório.' });

        // Mesmo padrão leading-zero-safe usado em /api/contatos/resolver-lista —
        // leads.matricula é TEXT e pode estar com ou sem zeros à esquerda
        // ("4284" vs "004284"), então compara tanto o texto quanto o número.
        const lead = await db.get(
            `SELECT telefone, nome FROM leads
             WHERE matricula IS NOT NULL AND TRIM(matricula) != '' AND (
                TRIM(matricula) = ?
                OR CAST(matricula AS INTEGER) = CAST(? AS INTEGER)
             )`,
            [String(matricula), String(matricula)]
        );
        if (!lead) return res.status(404).json({ error: 'Aluno não encontrado para esta matrícula.' });

        const telefoneLimpo = lead.telefone.replace('@c.us', '').replace('@lid', '');

        const nomeExibir = studentName || lead.nome || lead.telefone;
        const primeiroNome = (nomeExibir.split(' ')[0] || nomeExibir);

        // Se o GympulsePro já mandou o texto pronto, usa verbatim — cobre tanto
        // resumo de treino com cabeçalho/rodapé customizados quanto mensagens
        // de engajamento (period = inactive_7d, welcome, level_up etc.), que
        // não têm stats reais e por isso vêm com totalCalories/totalPoints/
        // totalDurationMin zerados e zoneData vazio de propósito — não dá pra
        // cair na composição abaixo nesses casos. Composição abaixo só roda
        // como fallback pra payloads antigos que não mandam "message".
        let mensagem;
        if (typeof message === 'string' && message.trim().length > 0) {
            mensagem = message;
        } else {
            mensagem = `Oi ${primeiroNome}! 💪 Resumo do seu cárdio de hoje:\n`;
            mensagem += `🔥 ${totalCalories ?? '-'} kcal\n`;
            mensagem += `🏆 ${totalPoints ?? '-'} pontos\n`;
            mensagem += `⏱️ ${totalDurationMin ?? '-'} min\n`;
            if (Array.isArray(zoneData) && zoneData.length > 0) {
                mensagem += `\n📊 Zonas de frequência:\n`;
                zoneData.forEach(z => {
                    mensagem += `• ${z.name}: ${z.minutes} min (${z.percent}%)\n`;
                });
            }
            mensagem += `\nContinue assim! 🎉`;
        }

        // Resumo de treino (diário e semanal) tenta sair pelo número de Disparo
        // via WhatsApp Business API primeiro — não passa pelo whatsapp-web.js
        // (client principal), então não compete com atendimento/robô nem conta
        // no limite de envio dele. Se falhar (não configurado, ou aluno fora da
        // janela de 24h desde a última mensagem dele — a Cloud API só aceita
        // texto livre dentro dela, sem template aprovado, não suportado nessa
        // 1ª versão), cai pro número principal em vez de nunca entregar (pedido
        // do usuário: "todos os disparos vão pela API Oficial, mas se falhar
        // vão pelo número principal"). Checkbox em Painel de Controle (chave
        // 'gympulse_usa_whatsapp_cloud') deixa desligar essa tentativa por
        // completo enquanto o template não estiver aprovado na Meta — nesse
        // caso já entra direto no número principal, sem tentar a Cloud API.
        let enviadoPelaCloudApi = false;
        // Números marcados na linha "Gympulse" do Roteamento: Coexistência
        // primeiro, API Oficial de reserva (configsEnvioCloudPorIds); nenhum
        // marcado = direto pelo número principal, como o checkbox antigo.
        const configsGympulse = await configsEnvioCloudPorIds(await idsRoteamentoGympulse());
        let configWhatsappCloud = configsGympulse[0] || null;
        // Mensagens de engajamento (period = inactive_7d/performance_drop/welcome/
        // points_milestone/level_up/fitcoins_100) já têm Template PRÓPRIO aprovado
        // na Meta pra cada uma (gympulse_inativo_7d, gympulse_fitcoins etc — vistos
        // e conferidos via GET /api/whatsapp-cloud/templates, corpo/variáveis batem
        // exatamente com o que a Meta aprovou). São propositalmente contatos "frios"
        // (inativo há dias, aluno sem interação recente) — texto livre SEMPRE falha
        // por "Re-engagement message" pra esse público, então o Template é o único
        // jeito real de entregar. `vars` vem do Gympulse com o valor cru de cada
        // placeholder (dias/queda/pontos/nivel/fitcoins), separado do texto já
        // pronto em "message" — sem isso não dá pra montar os parâmetros do Template
        // (incidente real, 04/09: nenhuma dessas 6 mensagens chegava, ficavam presas
        // só na tentativa de texto livre, apesar dos Templates já aprovados).
        const GYMPULSE_ENGAJAMENTO_TEMPLATES = {
            inactive_7d: { template: 'gympulse_inativo_7d', varKey: 'dias' },
            performance_drop: { template: 'gympulse_queda_desempenho', varKey: 'queda' },
            welcome: { template: 'gympulse_boas_vindas_engajamento', varKey: null },
            points_milestone: { template: 'gympulse_marco_pontos', varKey: 'pontos' },
            level_up: { template: 'gympulse_subiu_nivel', varKey: 'nivel' },
            fitcoins_100: { template: 'gympulse_fitcoins', varKey: 'fitcoins' },
        };
        const templateEngajamento = period && GYMPULSE_ENGAJAMENTO_TEMPLATES[period];
        // Ranking do GymPulse (semanal/mensal, disparado pelo ranking-export-instagran): Template
        // "gympulse_ranking" com IMAGEM no cabeçalho (a tela do ranking em que o aluno aparece, pra ele
        // repostar) e 4 variáveis: nome, período ("da semana de 23 a 28/11"), colocação e pontos.
        // Vai SEMPRE pelo Template primeiro (mesmo pra quem conversou nas últimas 24h), senão o aluno
        // receberia só texto, sem a imagem.
        const ehRanking = period === 'ranking';
        const templateRanking = ehRanking
            ? { template: 'gympulse_ranking', parametros: [primeiroNome, String(vars?.periodo ?? ''), String(vars?.colocacao ?? ''), String(vars?.pontos ?? '')], imagem: typeof imageUrl === 'string' && /^https:\/\//.test(imageUrl) ? imageUrl : null }
            : null;
        // Resumo de treino ("dia"/"semana") também já tem Template aprovado —
        // resumo_treino_diario/resumo_treino_semanal, aprovados pela Meta em
        // 06/09 (estavam pendentes quando os de engajamento acima foram
        // conferidos). Cobre exatamente cabeçalho fixo + bloco de stats — não
        // suporta a lista de zonas de frequência (tamanho variável), então
        // quando tem zoneData ele já sai incompleto (sem as zonas) — mas
        // continua sendo o candidato usado como fallback/retry. Sem isso,
        // resumo de cárdio (que É o caso mais comum de zoneData) nunca tinha
        // Template pra recorrer e ficava sem NENHUM caminho de recuperação
        // quando a Meta aceitava o texto livre na hora mas recusava a entrega
        // depois (incidente real, recorrente 05 a 11/09: Marli, Ilani — log
        // "templateCandidato=nenhum" confirmou essa causa). O texto fixo do
        // Template ("Continue assim! 🎉") pode diferir um pouco do
        // cabeçalho/rodapé customizado dessa academia — aceitável só quando é
        // a alternativa a não entregar nada (aluno frio ou texto livre já
        // tendo falhado).
        const templateResumoTreino = { template: period === 'semana' ? 'resumo_treino_semanal' : 'resumo_treino_diario', parametros: [primeiroNome, String(totalCalories ?? '-'), String(totalPoints ?? '-'), String(totalDurationMin ?? '-')] };
        const templateCandidato = templateRanking || (templateEngajamento
            ? { template: templateEngajamento.template, parametros: templateEngajamento.varKey ? [primeiroNome, String(vars?.[templateEngajamento.varKey] ?? '')] : [primeiroNome] }
            : templateResumoTreino);

        async function tentarTemplateGympulse() {
            if (!templateCandidato) return false;
            try {
                const resultadoTemplate = await enviarTemplateWhatsappCloud(telefoneLimpo, templateCandidato.template, templateCandidato.parametros, configWhatsappCloud, templateCandidato.imagem || null);
                await contarEnvio('gympulse', configWhatsappCloud.viaCoex ? 'coex' : 'api');
                const textoEnviado = (await textoEnviadoPeloTemplate(templateCandidato.template, templateCandidato.parametros, configWhatsappCloud)) || mensagem;
                await registrarMensagemEnviada(telefoneLimpo, textoEnviado, nomeExibir, resultadoTemplate?.messages?.[0]?.id || null, false, 'text', null, 'whatsapp_cloud');
                console.log(`✅ Gympulse: entregue via template "${templateCandidato.template}" pra ${telefoneLimpo}.`);
                return true;
            } catch (e) {
                console.log(`ℹ️ Gympulse: falha via template "${templateCandidato.template}" pra ${telefoneLimpo} (${e.message}).`);
                return false;
            }
        }

        for (const configTentativa of configsGympulse) {
            if (enviadoPelaCloudApi) break;
            configWhatsappCloud = configTentativa;
            if (!(configWhatsappCloud?.accessToken && configWhatsappCloud?.phoneNumberId)) continue;
            if (configWhatsappCloud.viaCoex) console.log(`📱 Gympulse: tentando pela Coexistência pra ${telefoneLimpo}.`);
            // Aluno frio (sem mensagem recebida nas últimas 24h) vai direto pro
            // Template, pulando o texto livre — pra esse público a Meta pode
            // aceitar o texto livre na hora e recusar a entrega de verdade só
            // depois (ver contatoRespondeuNasUltimas24h), quando já não dá mais
            // pra reagir. Só pula se já tiver um Template aplicável pra tentar.
            const alunoFrio = templateCandidato && (ehRanking || !(await contatoRespondeuNasUltimas24h(telefoneLimpo)));
            if (alunoFrio) enviadoPelaCloudApi = await tentarTemplateGympulse();

            if (!enviadoPelaCloudApi) {
                try {
                    const resultado = await enviarMensagemWhatsappCloud(telefoneLimpo, mensagem, configWhatsappCloud);
                    await contarEnvio('gympulse', configWhatsappCloud.viaCoex ? 'coex' : 'api');
                    const wamid = resultado?.messages?.[0]?.id || null;
                    await registrarMensagemEnviada(telefoneLimpo, mensagem, nomeExibir, wamid, false, 'text', null, 'whatsapp_cloud');
                    enviadoPelaCloudApi = true;
                    // A Meta pode aceitar o texto livre agora e recusar a entrega de
                    // verdade só depois (ack assíncrono, ver
                    // processarStatusWhatsappCloud/tentarRetryTemplateGympulse) — só
                    // agenda quando tem Template aplicável e ele ainda não foi
                    // tentado (alunoFrio já teria tentado antes de chegar aqui).
                    if (wamid && templateCandidato && !alunoFrio) {
                        agendarRetryTemplateGympulse(wamid, { telefone: telefoneLimpo, template: templateCandidato.template, parametros: templateCandidato.parametros, mensagem, nomeExibir });
                        console.log(`🔁 [Gympulse] Retry via template "${templateCandidato.template}" agendado pra ${telefoneLimpo} (wamid=${wamid}), caso a entrega em texto livre falhe assíncrono.`);
                    } else {
                        console.log(`ℹ️ [Gympulse] Sem retry agendado pra ${telefoneLimpo} (wamid=${wamid || 'sem wamid'}) — templateCandidato=${templateCandidato?.template || 'nenhum'}, alunoFrio=${alunoFrio}.`);
                    }
                } catch (e) {
                    console.log(`ℹ️ Gympulse: falha via texto livre pra ${telefoneLimpo} (${e.message}).`);
                    // Se já tentou o Template como aluno frio acima, não repete a
                    // mesma tentativa fadada a falhar de novo — só tenta aqui quem
                    // ainda não tinha passado por ele.
                    if (!alunoFrio) enviadoPelaCloudApi = await tentarTemplateGympulse();
                    if (!enviadoPelaCloudApi) console.log(`ℹ️ Gympulse: sem Template aplicável (ou também falhou) pra ${telefoneLimpo} — tentando pelo número principal.`);
                }
            }
        }

        if (!enviadoPelaCloudApi) {
            if (!PRINCIPAL_HABILITADO) {
                console.log(`ℹ️ Gympulse: falhou pela API Oficial e Principal está desabilitado — não entregue pra ${telefoneLimpo}.`);
                return res.status(502).json({ error: 'Falha ao enviar pela API Oficial (Principal está desabilitado, sem fallback).' });
            }
            let chatId;
            try {
                chatId = await resolverChatId(client, telefoneLimpo);
            } catch (e) {
                return res.status(422).json({ error: 'Aluno sem WhatsApp cadastrado.' });
            }
            // Marca ANTES de tentar (ver marcarMensagemComoDoSistema) — sem isso, o
            // eco otimista local do whatsapp-web.js (message_create) pode gravar a
            // mensagem como "mandada direto do celular" e duplicar no Bate Papo ao
            // Vivo, mesmo com o envio de fato saindo só uma vez.
            marcarMensagemComoDoSistema(null, telefoneLimpo, mensagem);
            const sentMsg = await sendMessageComRetryLid(client, chatId, mensagem, { waitUntilMsgSent: true });
            await registrarMensagemEnviada(telefoneLimpo, mensagem, nomeExibir, idSerializado(sentMsg));
            await contarEnvio('gympulse', 'principal');
        }

        res.json({ success: true });
    } catch (err) {
        console.error('Erro no webhook do Gympulse:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// =====================================
// INTEGRAÇÃO DE ENTREGAS (nova entrega → WhatsApp do entregador)
// =====================================
// Mesmo esquema de chave do Gympulse (gera sozinha, mascarada no GET, completa
// só na resposta do Regenerar), só que com chave própria — regenerar uma não
// derruba a outra.
async function obterChaveWebhookEntregas() {
    const row = await db.get("SELECT valor FROM configuracoes WHERE chave = 'entregas_webhook_key'");
    if (row?.valor) return row.valor;
    const novaChave = require('crypto').randomBytes(24).toString('hex');
    await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['entregas_webhook_key', novaChave]);
    return novaChave;
}

// Liga/desliga da tela — ligada por padrão (a integração já rodava antes do
// botão existir, então ausência da chave = ligada).
async function entregasAtiva() {
    const row = await db.get("SELECT valor FROM configuracoes WHERE chave = 'entregas_ativa'");
    return row?.valor !== '0';
}

app.get('/api/entregas/config', async (req, res) => {
    const webhookKey = await obterChaveWebhookEntregas();
    res.json({ webhook_key: mascararSegredo(webhookKey), ativa: await entregasAtiva() });
});

app.put('/api/entregas/config', async (req, res) => {
    const novaChave = require('crypto').randomBytes(24).toString('hex');
    await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['entregas_webhook_key', novaChave]);
    res.json({ success: true, webhook_key: novaChave });
});

app.put('/api/entregas/ativa', async (req, res) => {
    await db.run(`INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES ('entregas_ativa', ?)`, req.body?.ativa ? '1' : '0');
    console.log(`🛵 Integração de Entregas ${req.body?.ativa ? 'LIGADA' : 'DESLIGADA'} pela tela.`);
    res.json({ ativa: !!req.body?.ativa });
});

// Chamado pelo sistema de entregas quando entra uma entrega nova. Sai sempre
// pelo Template "nova_entrega_entregador" na API Oficial — o entregador é
// contato frio quase sempre (fora da janela de 24h), então texto livre não
// entregaria, e o Principal não faz disparo (PRINCIPAL_HABILITADO).
// Texto abaixo é cópia do corpo aprovado na Meta, só pra aparecer igual no
// Bate Papo ao Vivo — se o Template mudar lá, atualizar aqui também.
app.post('/webhooks/nova-entrega', async (req, res) => {
    try {
        const webhookKey = await obterChaveWebhookEntregas();
        const auth = req.headers['authorization'] || '';
        const tokenRecebido = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length) : '';
        if (!webhookKey || tokenRecebido !== webhookKey) {
            return res.status(401).json({ error: 'Não autorizado.' });
        }

        // Desligada na tela: responde 200 (chamada aceita, nada a reenviar) sem
        // mandar nada — a chave continua sendo conferida antes, pra não virar
        // um jeito de descobrir se a integração está ligada sem autenticar.
        if (!(await entregasAtiva())) {
            console.log('🛵 Entregas: aviso de nova entrega recebido com a integração desligada — não enviado.');
            return res.json({ success: true, enviado: false, motivo: 'Integração de Entregas desligada no BotPro.' });
        }

        const { telefone, valor, endereco, nome } = req.body || {};
        if (!telefone || valor == null || String(valor).trim() === '' || !endereco) {
            return res.status(400).json({ error: 'Campos obrigatórios: "telefone", "valor" e "endereco".' });
        }
        const telefoneLimpo = normalizarTelefoneImportado(telefone);
        if (!telefoneLimpo) return res.status(400).json({ error: 'Telefone inválido (esperado DDD + número, com ou sem 55).' });

        const configWhatsappCloud = await obterConfigWhatsappCloud();
        if (!configWhatsappCloud?.accessToken || !configWhatsappCloud?.phoneNumberId) {
            return res.status(503).json({ error: 'WhatsApp Business API não configurada no BotPro.' });
        }

        const mensagem = `🛵 Nova entrega disponível na Sorvetes Guri!\n\nValor da entrega: ${valor}\nEndereço: ${endereco}\n\nAbra o app do entregador para aceitar antes que outro entregador pegue.`;
        try {
            const resultado = await enviarTemplateWhatsappCloud(telefoneLimpo, 'nova_entrega_entregador', [valor, endereco], configWhatsappCloud);
            const wamid = resultado?.messages?.[0]?.id || null;
            await registrarMensagemEnviada(telefoneLimpo, mensagem, nome || telefoneLimpo, wamid, false, 'text', null, 'whatsapp_cloud');
            console.log(`✅ Entregas: "nova_entrega_entregador" enviado pra ${telefoneLimpo} (wamid=${wamid || 'sem wamid'}).`);
            res.json({ success: true, wamid });
        } catch (e) {
            console.log(`ℹ️ Entregas: falha ao enviar "nova_entrega_entregador" pra ${telefoneLimpo} (${e.message}).`);
            res.status(502).json({ error: `Falha ao enviar pela API Oficial: ${e.message}` });
        }
    } catch (err) {
        console.error('Erro no webhook de entregas:', err.message);
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/ia/exemplos/contagem', async (req, res) => {
    const row = await db.get('SELECT COUNT(*) AS total FROM ia_exemplos_consultoras');
    res.json({ total: row.total });
});

// Varredura única do histórico de conversas.out(manual=1) que ainda não foi
// indexado (via origem_conversa_id) — sem isso o recurso começa vazio e não
// ajuda em nada até acumular semanas de conversas novas. Roda em background,
// disparada manualmente (não automática no boot), mesmo padrão de progresso
// via socket usado pela varredura de Situação Financeira do CRM Pacto.
let iaExemplosImportacaoRunning = false;
let iaExemplosImportacaoProgress = { total: 0, processados: 0, indexados: 0, running: false };

async function importarHistoricoExemplosConsultoras() {
    try {
        const respostasManuais = await db.all(`
            SELECT id, telefone, texto, ts FROM conversas
            WHERE direcao = 'out' AND manual = 1
              AND id NOT IN (SELECT origem_conversa_id FROM ia_exemplos_consultoras WHERE origem_conversa_id IS NOT NULL)
            ORDER BY ts ASC
        `);
        iaExemplosImportacaoProgress.total = respostasManuais.length;
        io.emit('ia_exemplos_progress', iaExemplosImportacaoProgress);

        const TAMANHO_LOTE = 40; // reduz chamadas de embedding — a API aceita várias entradas por requisição
        for (let i = 0; i < respostasManuais.length; i += TAMANHO_LOTE) {
            const lote = respostasManuais.slice(i, i + TAMANHO_LOTE);
            const paresValidos = [];
            for (const r of lote) {
                iaExemplosImportacaoProgress.processados++;
                if (!r.texto || r.texto.trim().length < IA_EXEMPLO_RESPOSTA_TAMANHO_MINIMO) continue;
                const numLimpo = r.telefone.replace('@c.us', '').replace('@lid', '');
                const perguntaRow = await db.get(
                    "SELECT texto FROM conversas WHERE telefone = ? AND direcao = 'in' AND ts < ? ORDER BY ts DESC LIMIT 1",
                    [numLimpo, r.ts]
                );
                if (!perguntaRow?.texto || perguntaRow.texto.trim().length < IA_EXEMPLO_PERGUNTA_TAMANHO_MINIMO) continue;
                paresValidos.push({
                    conversaId: r.id,
                    telefone: numLimpo,
                    pergunta: redigirPII(perguntaRow.texto.trim()),
                    resposta: redigirPII(r.texto.trim()),
                });
            }
            if (paresValidos.length > 0) {
                const embeddings = await gerarEmbeddingsEmLote(paresValidos.map(p => p.pergunta));
                for (let j = 0; j < paresValidos.length; j++) {
                    if (!embeddings[j]) continue;
                    const p = paresValidos[j];
                    try {
                        await db.run(
                            'INSERT OR IGNORE INTO ia_exemplos_consultoras (telefone, pergunta_cliente, resposta_consultora, embedding, origem_conversa_id) VALUES (?, ?, ?, ?, ?)',
                            [p.telefone, p.pergunta, p.resposta, JSON.stringify(embeddings[j]), p.conversaId]
                        );
                        iaExemplosImportacaoProgress.indexados++;
                    } catch (e) {
                        console.error('Erro ao gravar exemplo do backfill:', e.message);
                    }
                }
            }
            io.emit('ia_exemplos_progress', iaExemplosImportacaoProgress);
        }
    } catch (e) {
        console.error('Erro no backfill de exemplos de consultoras:', e.message);
    } finally {
        iaExemplosImportacaoRunning = false;
        iaExemplosImportacaoProgress.running = false;
        io.emit('ia_exemplos_done', iaExemplosImportacaoProgress);
    }
}

app.post('/api/ia/exemplos/importar-historico', async (req, res) => {
    if (iaExemplosImportacaoRunning) return res.status(400).json({ error: 'Já tem uma importação em andamento.' });
    const row = await db.get("SELECT valor FROM configuracoes WHERE chave = 'ia_embeddings_api_key'");
    if (!row?.valor) return res.status(400).json({ error: 'Configure a chave da OpenAI pra embeddings (campo dedicado, abaixo de "Aprender com Consultoras") antes de importar.' });
    iaExemplosImportacaoRunning = true;
    iaExemplosImportacaoProgress = { total: 0, processados: 0, indexados: 0, running: true };
    res.json({ success: true });
    importarHistoricoExemplosConsultoras();
});

app.get('/api/ia/exemplos/status', (req, res) => res.json(iaExemplosImportacaoProgress));

// =====================================
// API REST — HORÁRIO DE FUNCIONAMENTO
// =====================================
app.get('/api/horarios', async (req, res) => {
    const confRows = await db.all("SELECT * FROM configuracoes WHERE chave LIKE 'horario_%'");
    const config = {};
    confRows.forEach(r => config[r.chave] = r.valor);
    const faixas = await db.all('SELECT * FROM horarios_atendimento ORDER BY id ASC');
    res.json({
        ativo: config.horario_ativo === 'true',
        modo_padrao: config.horario_modo_padrao === 'humano' ? 'humano' : 'robo',
        mensagem_humano: config.horario_mensagem_humano || '',
        fallback_ativo: config.horario_fallback_ativo === 'true',
        fallback_segundos: config.horario_fallback_segundos ? Number(config.horario_fallback_segundos) : 180,
        faixas: faixas.map(f => ({
            id: f.id,
            dias: f.dias.split(',').filter(Boolean).map(Number),
            inicio: f.inicio,
            fim: f.fim,
            modo: f.modo
        }))
    });
});

app.put('/api/horarios', async (req, res) => {
    const { ativo, modo_padrao, mensagem_humano, fallback_ativo, fallback_segundos, faixas } = req.body;
    await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['horario_ativo', ativo ? 'true' : 'false']);
    await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['horario_modo_padrao', modo_padrao === 'humano' ? 'humano' : 'robo']);
    await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['horario_mensagem_humano', mensagem_humano || '']);
    await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['horario_fallback_ativo', fallback_ativo ? 'true' : 'false']);
    const segundosNum = parseInt(fallback_segundos, 10);
    await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['horario_fallback_segundos', String(segundosNum > 0 ? segundosNum : 180)]);

    await db.run('DELETE FROM horarios_atendimento');
    for (const f of (Array.isArray(faixas) ? faixas : [])) {
        const dias = Array.isArray(f.dias) ? f.dias.join(',') : String(f.dias || '');
        if (!dias || !f.inicio || !f.fim) continue;
        await db.run(
            'INSERT INTO horarios_atendimento (dias, inicio, fim, modo) VALUES (?, ?, ?, ?)',
            [dias, f.inicio, f.fim, f.modo === 'humano' ? 'humano' : 'robo']
        );
    }
    res.json({ success: true });
});

// =====================================
// API REST — OVERRIDE MANUAL (BOTÃO "ATIVAR ROBÔ")
// =====================================
app.get('/api/robo-override', async (req, res) => {
    res.json(await obterOverrideRobo());
});

app.post('/api/robo-override', async (req, res) => {
    const minutos = Number(req.body.minutos);
    if (minutos > 0) {
        const ate = Date.now() + minutos * 60000;
        await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['override_robo_ate', String(ate)]);
        await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['override_robo_indeterminado', 'false']);
    } else {
        await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['override_robo_ate', '']);
        await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['override_robo_indeterminado', 'true']);
    }
    const estado = await obterOverrideRobo();
    io.emit('robo_override', estado);
    res.json(estado);
});

app.delete('/api/robo-override', async (req, res) => {
    await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['override_robo_ate', '']);
    await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['override_robo_indeterminado', 'false']);
    const estado = await obterOverrideRobo();
    io.emit('robo_override', estado);
    res.json(estado);
});

// Upload de Mídia para uma Regra
app.post('/api/upload', upload.single('media'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Nenhum arquivo enviado.' });
    const mimeType = req.file.mimetype;
    let tipo = 'file';
    if (mimeType.startsWith('image/')) tipo = 'image';
    else if (mimeType.startsWith('video/')) tipo = 'video';
    else if (mimeType.startsWith('audio/')) tipo = 'audio';
    res.json({ path: `/uploads/${req.file.filename}`, tipo, originalName: req.file.originalname });
});

app.delete('/api/upload', (req, res) => {
    const { filePath } = req.body;
    if (!filePath) return res.status(400).json({ error: 'filePath obrigatório.' });
    const fullPath = path.join(__dirname, 'public', filePath.replace('/uploads/', 'uploads/'));
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    res.json({ success: true });
});

// =====================================
// API REST — LEADS
// =====================================
app.get('/api/leads', async (req, res) => {
    const leads = await db.all('SELECT * FROM leads ORDER BY data_captura DESC');
    res.json(leads.map(l => ({ ...l, data_captura: sqliteTsParaIso(l.data_captura) })));
});

// Novos contatos por dia (horário de Brasília), pro gráfico do Painel de
// Controle. Sempre devolve um ponto por dia no período, mesmo com 0 leads.
app.get('/api/leads/por-dia', async (req, res) => {
    const dias = Math.min(parseInt(req.query.dias) || 14, 60);
    try {
        const desde = moment.tz('America/Sao_Paulo').subtract(dias - 1, 'days').startOf('day').utc().format('YYYY-MM-DD HH:mm:ss');
        const rows = await db.all('SELECT data_captura FROM leads WHERE data_captura >= ?', desde);

        const contagem = new Map();
        rows.forEach(r => {
            const dia = moment.utc(r.data_captura).tz('America/Sao_Paulo').format('YYYY-MM-DD');
            contagem.set(dia, (contagem.get(dia) || 0) + 1);
        });

        const resultado = [];
        for (let i = dias - 1; i >= 0; i--) {
            const m = moment.tz('America/Sao_Paulo').subtract(i, 'days');
            const chave = m.format('YYYY-MM-DD');
            resultado.push({ data: chave, diaMes: m.format('DD'), total: contagem.get(chave) || 0 });
        }
        res.json(resultado);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Estatísticas agregadas pro Painel de Controle: mensagens, atendimento,
// contatos e automações num período (7/30/90 dias). Período capado em 90 pra
// não pesar a subquery correlacionada de tempo médio de resposta.
app.get('/api/estatisticas', async (req, res) => {
    const dias = Math.min(parseInt(req.query.dias) || 30, 90);
    try {
        const desdeMoment = moment.tz('America/Sao_Paulo').subtract(dias - 1, 'days').startOf('day');
        const desdeSql = desdeMoment.utc().format('YYYY-MM-DD HH:mm:ss');

        // ---- Mensagens ----
        const totaisMsg = await db.get(`
            SELECT
                SUM(CASE WHEN direcao='in' THEN 1 ELSE 0 END) AS recebidas,
                SUM(CASE WHEN direcao='out' AND manual=1 THEN 1 ELSE 0 END) AS manuais,
                SUM(CASE WHEN direcao='out' AND manual=0 THEN 1 ELSE 0 END) AS automaticas
            FROM conversas WHERE ts >= ?
        `, desdeSql);

        const naoRespondidas = await db.get(`
            SELECT COUNT(*) AS n FROM (
                SELECT telefone,
                    MAX(CASE WHEN direcao='in' THEN ts END) AS ult_in,
                    MAX(CASE WHEN direcao='out' THEN ts END) AS ult_out
                FROM conversas WHERE ts >= ?
                GROUP BY telefone
            ) WHERE ult_in IS NOT NULL AND (ult_out IS NULL OR ult_out < ult_in)
        `, desdeSql);

        // Um ponto por dia — mesmo padrão de /api/leads/por-dia: agrupa em JS
        // convertendo UTC → America/Sao_Paulo, pra não errar o dia por fuso.
        const msgRows = await db.all('SELECT direcao, ts FROM conversas WHERE ts >= ?', desdeSql);
        const porDiaMap = new Map();
        msgRows.forEach(r => {
            const dia = moment.utc(r.ts).tz('America/Sao_Paulo').format('YYYY-MM-DD');
            if (!porDiaMap.has(dia)) porDiaMap.set(dia, { recebidas: 0, enviadas: 0 });
            const b = porDiaMap.get(dia);
            if (r.direcao === 'in') b.recebidas++;
            else if (r.direcao === 'out') b.enviadas++;
        });
        const porDia = [];
        for (let i = dias - 1; i >= 0; i--) {
            const m = moment.tz('America/Sao_Paulo').subtract(i, 'days');
            const chave = m.format('YYYY-MM-DD');
            const b = porDiaMap.get(chave) || { recebidas: 0, enviadas: 0 };
            porDia.push({ data: chave, diaMes: m.format('DD'), recebidas: b.recebidas, enviadas: b.enviadas });
        }

        // ---- Atendimento ----
        const porStatusRaw = await db.all(`
            SELECT COALESCE(cs.status, 'aberta') AS status, COUNT(*) AS n
            FROM (SELECT DISTINCT telefone FROM conversas) c
            LEFT JOIN conversas_status cs ON cs.telefone = c.telefone
            GROUP BY COALESCE(cs.status, 'aberta')
        `);
        const aguardandoHumano = await db.get('SELECT COUNT(*) AS n FROM conversas_humano');

        // Tempo médio de resposta: primeira mensagem "out" depois de cada "in"
        // dentro do período. idx_conversas_tel(telefone, ts) cobre a subquery.
        const tempoResp = await db.get(`
            SELECT AVG(diff) AS segundos FROM (
                SELECT (julianday(m2.ts) - julianday(m1.ts)) * 86400 AS diff
                FROM conversas m1
                JOIN conversas m2 ON m2.telefone = m1.telefone AND m2.direcao = 'out'
                    AND m2.ts = (
                        SELECT MIN(ts) FROM conversas x
                        WHERE x.telefone = m1.telefone AND x.direcao = 'out' AND x.ts > m1.ts
                    )
                WHERE m1.direcao = 'in' AND m1.ts >= ?
            ) WHERE diff BETWEEN 0 AND 86400
        `, desdeSql);

        // ---- Contatos ----
        const totalContatos = await db.get('SELECT COUNT(*) AS n FROM leads');
        const novosContatos = await db.get('SELECT COUNT(*) AS n FROM leads WHERE data_captura >= ?', desdeSql);
        const inativos = await db.get(`
            SELECT COUNT(*) AS n FROM leads l
            WHERE NOT EXISTS (
                SELECT 1 FROM conversas c WHERE c.telefone = l.telefone AND c.ts >= datetime('now', '-30 days')
            )
        `);
        const porEtiqueta = await db.all(`
            SELECT e.nome, e.cor, COUNT(ce.telefone) AS total
            FROM etiquetas e
            LEFT JOIN contato_etiquetas ce ON ce.etiqueta_id = e.id
            GROUP BY e.id
            ORDER BY total DESC
        `);

        // ---- Automação (mesmos campos de /api/automacoes) ----
        const fluxos = await db.all(`
            SELECT a.nome, a.ativo, e.nome AS etiqueta_nome, e.cor AS etiqueta_cor,
                   a.total_concluidos AS concluidos_total,
                   (SELECT COUNT(*) FROM contato_automacao_estado WHERE automacao_id = a.id) AS em_andamento
            FROM automacoes a
            LEFT JOIN etiquetas e ON e.id = a.etiqueta_id
            ORDER BY em_andamento DESC, a.criado_em DESC
        `);

        // ---- IA: uso e custo estimado (custoEstimadoIA/PRECO_POR_1K_TOKENS) ----
        const usoIaRows = await db.all('SELECT provedor, modelo, prompt_tokens, completion_tokens FROM ia_uso_log WHERE ts >= ?', desdeSql);
        let iaChamadas = 0, iaTokensTotais = 0, iaCustoTotal = 0;
        const porModeloMap = new Map();
        usoIaRows.forEach(r => {
            iaChamadas++;
            iaTokensTotais += (r.prompt_tokens || 0) + (r.completion_tokens || 0);
            const custo = custoEstimadoIA(r.provedor, r.modelo, r.prompt_tokens || 0, r.completion_tokens || 0);
            iaCustoTotal += custo;
            const chave = `${r.provedor}::${r.modelo}`;
            if (!porModeloMap.has(chave)) porModeloMap.set(chave, { provedor: r.provedor, modelo: r.modelo, chamadas: 0, custo_estimado_usd: 0 });
            const m = porModeloMap.get(chave);
            m.chamadas++;
            m.custo_estimado_usd += custo;
        });
        const iaPorModelo = [...porModeloMap.values()].map(m => ({ ...m, custo_estimado_usd: Math.round(m.custo_estimado_usd * 10000) / 10000 }));

        // ---- Conexão: desconexões/crashes no período + última desconexão ----
        // 'runtime_watchdog' (client.getState() travou/rejeitou com isConnected
        // ainda true — ver reiniciarClienteAposFalha) é uma 3ª categoria: nem
        // avisou desconexão, nem crashou a página, só parou de responder —
        // sem contar aqui, um Chrome morrendo em silêncio nunca aparece pra
        // ninguém investigar depois (foi exatamente o caso que motivou esse
        // watchdog existir). 'possivel_travamento' (watchdog de ATIVIDADE) é
        // uma 4ª: getState() responde normal, mas nenhuma mensagem passa —
        // mesmo motivo de contar aqui, só que esse não reinicia sozinho.
        const conexaoContagem = await db.all(`
            SELECT tipo, COUNT(*) AS n FROM conexao_eventos_log
            WHERE ts >= ? AND tipo IN ('desconectado', 'crash', 'runtime_watchdog', 'possivel_travamento')
            GROUP BY tipo
        `, desdeSql);
        const ultimaDesconexao = await db.get(`
            SELECT tipo, motivo, ts FROM conexao_eventos_log
            WHERE tipo IN ('desconectado', 'crash', 'runtime_watchdog', 'possivel_travamento') ORDER BY ts DESC LIMIT 1
        `);

        // ---- Disparos: entrega/falha com motivo ----
        const totaisDisparo = await db.get(`
            SELECT
                SUM(CASE WHEN sucesso = 1 THEN 1 ELSE 0 END) AS enviados,
                SUM(CASE WHEN sucesso = 0 THEN 1 ELSE 0 END) AS falhas
            FROM disparo_envios_log WHERE enviado_em >= ?
        `, desdeSql);
        const principaisErrosDisparo = await db.all(`
            SELECT erro, COUNT(*) AS n FROM disparo_envios_log
            WHERE sucesso = 0 AND enviado_em >= ? AND erro IS NOT NULL
            GROUP BY erro ORDER BY n DESC LIMIT 5
        `, desdeSql);

        res.json({
            periodo_dias: dias,
            mensagens: {
                recebidas: totaisMsg.recebidas || 0,
                enviadas: (totaisMsg.manuais || 0) + (totaisMsg.automaticas || 0),
                respostas_automaticas: totaisMsg.automaticas || 0,
                respostas_manuais: totaisMsg.manuais || 0,
                nao_respondidas: naoRespondidas.n || 0,
                por_dia: porDia,
            },
            atendimento: {
                por_status: porStatusRaw.map(r => ({ status: r.status, total: r.n })),
                aguardando_humano: aguardandoHumano.n || 0,
                tempo_medio_resposta_min: tempoResp.segundos ? Math.round(tempoResp.segundos / 60) : 0,
            },
            contatos: {
                total: totalContatos.n || 0,
                novos_periodo: novosContatos.n || 0,
                inativos_30d: inativos.n || 0,
                por_etiqueta: porEtiqueta,
            },
            automacao: { fluxos },
            ia: {
                chamadas: iaChamadas,
                tokens_totais: iaTokensTotais,
                custo_estimado_usd: Math.round(iaCustoTotal * 10000) / 10000,
                por_modelo: iaPorModelo,
            },
            conexao: {
                desconexoes_periodo: conexaoContagem.find(c => c.tipo === 'desconectado')?.n || 0,
                crashes_periodo: conexaoContagem.find(c => c.tipo === 'crash')?.n || 0,
                watchdog_periodo: conexaoContagem.find(c => c.tipo === 'runtime_watchdog')?.n || 0,
                travamentos_silenciosos_periodo: conexaoContagem.find(c => c.tipo === 'possivel_travamento')?.n || 0,
                ultima_desconexao: ultimaDesconexao ? { tipo: ultimaDesconexao.tipo, motivo: ultimaDesconexao.motivo, ts: sqliteTsParaIso(ultimaDesconexao.ts) } : null,
            },
            disparos: {
                enviados_periodo: totaisDisparo.enviados || 0,
                falhas_periodo: totaisDisparo.falhas || 0,
                taxa_entrega_pct: (totaisDisparo.enviados || totaisDisparo.falhas)
                    ? Math.round(((totaisDisparo.enviados || 0) / ((totaisDisparo.enviados || 0) + (totaisDisparo.falhas || 0))) * 100)
                    : 100,
                principais_erros: principaisErrosDisparo.map(e => ({ erro: e.erro, n: e.n })),
            },
        });
    } catch (err) {
        console.error('Erro ao calcular estatísticas:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// Export Leads como CSV
app.get('/api/leads/export', async (req, res) => {
    const leads = await db.all('SELECT telefone, data_captura, mensagens_recebidas FROM leads ORDER BY data_captura DESC');
    const csv = ['Telefone,Data de Captura,Mensagens Recebidas',
        ...leads.map(l => `${l.telefone.replace('@c.us', '').replace('@lid', '')},${l.data_captura},${l.mensagens_recebidas}`)
    ].join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="leads.csv"');
    res.send(csv);
});

// =====================================
// API REST — LISTA DE CONTATOS (SELEÇÃO PARA DISPAROS)
// =====================================
// Junta os leads capturados com o melhor nome conhecido de cada telefone
// (o nome mais recente salvo em "conversas"), pra montar uma lista de
// contatos com nome pra seleção manual nos disparos em massa.
// Roda a mesclagem de leads duplicados sob demanda (ver mesclarLeadsDuplicados)
// — não depende de esperar o processo reiniciar num deploy novo.
app.post('/api/admin/mesclar-leads-duplicados', async (req, res) => {
    try {
        const relatorio = await mesclarLeadsDuplicados();
        res.json({ success: true, gruposMesclados: relatorio.length, detalhe: relatorio });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Roda a mesclagem de conversas duplicadas sob demanda (ver mesclarConversasDuplicadas)
// — não depende de esperar o processo reiniciar num deploy novo.
app.post('/api/admin/mesclar-conversas-duplicadas', async (req, res) => {
    try {
        const relatorio = await mesclarConversasDuplicadas();
        res.json({ success: true, gruposMesclados: relatorio.length, detalhe: relatorio });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Reconsulta a Pacto por matrícula pra preencher data_nascimento de quem já
// foi importado sem ela (ex: import antigo que rodou antes da API devolver
// esse campo, ou matrículas que vieram sem telefone/data na 1ª tentativa).
// Só ATUALIZA quem está com data_nascimento NULL — nunca sobrescreve uma
// data já preenchida (manual ou de import anterior). Se o corpo não trouxer
// "matriculas", varre sozinho todo mundo com matrícula mas sem data.
app.post('/api/admin/preencher-datas-nascimento', async (req, res) => {
    try {
        let matriculas = Array.isArray(req.body?.matriculas) ? req.body.matriculas : null;
        if (!matriculas) {
            const linhas = await db.all("SELECT matricula FROM leads WHERE matricula IS NOT NULL AND TRIM(matricula) != '' AND data_nascimento IS NULL");
            matriculas = linhas.map(l => l.matricula);
        }

        const resultado = { total: matriculas.length, atualizados: 0, sem_data_na_pacto: 0, nao_encontrados: 0, erros: [] };
        const CONCORRENCIA = 5;

        async function processar(matriculaBruta) {
            const matricula = String(matriculaBruta).trim().padStart(6, '0');
            try {
                const aluno = await buscarAlunoPorMatricula(matricula);
                if (!aluno) { resultado.nao_encontrados++; return; }
                const dataNascimento = aluno.pessoa?.datanasc ? String(aluno.pessoa.datanasc).slice(0, 10) : null;
                if (!dataNascimento) { resultado.sem_data_na_pacto++; return; }
                // Mesma comparação dual (texto exato OU valor numérico) usada em
                // Importar Lista de Transmissão — cobre "4844" batendo com
                // "004844" salvo com zeros à esquerda.
                const r = await db.run(
                    `UPDATE leads SET data_nascimento = ?
                     WHERE data_nascimento IS NULL AND matricula IS NOT NULL AND TRIM(matricula) != '' AND (
                        TRIM(matricula) = ? OR CAST(matricula AS INTEGER) = CAST(? AS INTEGER)
                     )`,
                    [dataNascimento, String(matriculaBruta).trim(), String(matriculaBruta).trim()]
                );
                if (r.changes > 0) resultado.atualizados++;
            } catch (e) {
                resultado.erros.push({ matricula: matriculaBruta, erro: e.message });
            }
        }

        let indice = 0;
        while (indice < matriculas.length) {
            const lote = matriculas.slice(indice, indice + CONCORRENCIA);
            await Promise.all(lote.map(processar));
            indice += lote.length;
        }
        res.json(resultado);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/contatos', async (req, res) => {
    try {
        const leads = await db.all('SELECT telefone, nome, origem, matricula, data_nascimento, data_captura, mensagens_recebidas FROM leads ORDER BY data_captura DESC');
        const nomes = await db.all(`
            SELECT c.telefone, c.nome
            FROM conversas c
            INNER JOIN (SELECT telefone, MAX(ts) AS max_ts FROM conversas GROUP BY telefone) latest
                ON c.telefone = latest.telefone AND c.ts = latest.max_ts
        `);
        const nomePorTelefone = new Map(nomes.map(n => [n.telefone, n.nome]));

        const etiquetasPorTelefone = new Map();
        const etiquetasRows = await db.all(`
            SELECT ce.telefone, e.id, e.nome, e.cor
            FROM contato_etiquetas ce
            INNER JOIN etiquetas e ON e.id = ce.etiqueta_id
        `);
        etiquetasRows.forEach(r => {
            if (!etiquetasPorTelefone.has(r.telefone)) etiquetasPorTelefone.set(r.telefone, []);
            etiquetasPorTelefone.get(r.telefone).push({ id: r.id, nome: r.nome, cor: r.cor });
        });

        // Matrícula vem do vínculo com o CRM Pacto (feito no fluxo de cadastro/
        // matrícula pelo WhatsApp) — telefone lá é salvo em formatos inconsistentes,
        // por isso casa por "contém" em vez de igualdade exata, igual resolverNomeContato.
        const vinculos = await db.all('SELECT telefone, matricula FROM vinculo_pacto WHERE matricula IS NOT NULL');
        function matriculaDoTelefone(telefoneLimpo) {
            const v = vinculos.find(v => v.telefone.includes(telefoneLimpo) || telefoneLimpo.includes(v.telefone));
            return v?.matricula || null;
        }

        const contatos = leads.map(l => {
            const telefone = l.telefone.replace('@c.us', '').replace('@lid', '');
            return {
                telefone,
                // Nome editado manualmente na Audiência tem prioridade — senão o nome
                // vindo do WhatsApp (pushname salvo em "conversas") sempre ganhava.
                nome: l.nome || nomePorTelefone.get(telefone) || telefone,
                origem: l.origem || 'whatsapp',
                // Matrícula editada manualmente tem prioridade sobre a do vínculo Pacto.
                matricula: l.matricula || matriculaDoTelefone(telefone),
                data_nascimento: l.data_nascimento,
                data_captura: sqliteTsParaIso(l.data_captura),
                mensagens_recebidas: l.mensagens_recebidas,
                etiquetas: etiquetasPorTelefone.get(telefone) || []
            };
        });
        res.json(contatos);
    } catch (err) {
        console.error('Erro /api/contatos:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// =====================================
// API REST — RELATÓRIO (erros de WhatsApp + cadastro incompleto)
// =====================================
// Une as duas fontes de erro de envio que já existem no sistema — automação
// (automacao_envios_erros_log, log permanente — NUNCA ler de
// contato_automacao_estado.ultimo_erro aqui, esse campo é apagado assim que o
// contato sai da fila e faria o relatório zerar sozinho) e disparo em massa
// (disparo_envios_log) — numa lista só, com quem tem o erro mais recente.
// "Corrigido" (relatorio_dispensados) só esconde da lista, não mexe no
// histórico real; se o MESMO contato falhar de novo depois de já ter sido
// marcado corrigido, ele reaparece (compara o timestamp da dispensa com o do
// erro mais recente).
app.get('/api/relatorio/erros-whatsapp', async (req, res) => {
    try {
        const errosAutomacao = await db.all(`
            SELECT telefone, erro, ocorrido_em
            FROM automacao_envios_erros_log
        `);
        const errosDisparo = await db.all(`
            SELECT telefone, erro, enviado_em AS ocorrido_em
            FROM disparo_envios_log WHERE sucesso = 0
        `);

        // Esse relatório é "Erros de NÚMERO de WhatsApp" — só entra quem
        // realmente tem um número sem WhatsApp (a única mensagem gerada assim
        // no sistema inteiro é "O número X não tem WhatsApp.", de
        // resolverChatId). Falha de conectividade ("Nenhum número de disparo
        // conectado."), "Lid is missing" (sessão instável) e qualquer outro
        // erro técnico/transitório NÃO são problema do número do contato —
        // misturavam aqui e faziam aluno ativo com número certo parecer com
        // cadastro quebrado só porque a sessão caiu bem na hora daquele envio.
        const ehErroDeNumero = (erro) => /não tem whatsapp/i.test(erro || '');

        // Uma linha por telefone — fica só com a ocorrência mais recente entre
        // as duas fontes (comparação lexicográfica funciona porque as duas
        // colunas de origem são DATETIME no mesmo formato 'YYYY-MM-DD HH:MM:SS').
        const porTelefone = new Map();
        [...errosAutomacao, ...errosDisparo].filter(e => ehErroDeNumero(e.erro)).forEach(e => {
            if (!e.telefone) return;
            const telefoneLimpo = e.telefone.replace('@c.us', '').replace('@lid', '');
            const ocorridoEm = e.ocorrido_em || '';
            const atual = porTelefone.get(telefoneLimpo);
            if (!atual || ocorridoEm > atual.ocorrido_em) {
                porTelefone.set(telefoneLimpo, { telefone: telefoneLimpo, erro: e.erro, ocorrido_em: ocorridoEm });
            }
        });

        const nomes = await db.all(`
            SELECT c.telefone, c.nome FROM conversas c
            INNER JOIN (SELECT telefone, MAX(ts) AS max_ts FROM conversas GROUP BY telefone) latest
                ON c.telefone = latest.telefone AND c.ts = latest.max_ts
        `);
        const nomePorTelefone = new Map(nomes.map(n => [n.telefone, n.nome]));
        const leadsRows = await db.all('SELECT telefone, nome, matricula FROM leads');
        const leadPorTelefone = new Map(leadsRows.map(l => [l.telefone.replace('@c.us', '').replace('@lid', ''), l]));
        const vinculos = await db.all('SELECT telefone, matricula FROM vinculo_pacto WHERE matricula IS NOT NULL');
        function matriculaDoTelefone(telefoneLimpo) {
            const v = vinculos.find(v => v.telefone.includes(telefoneLimpo) || telefoneLimpo.includes(v.telefone));
            return v?.matricula || null;
        }

        // "Ativo" = matrícula presente na última varredura de alunos ativos do
        // Pacto (pacto_alunos_ativos, ver /api/pacto/ativos/importar) — mesma
        // fonte usada pra etiquetar "Ativo" x "Ex-Aluno" em Contatos. Compara
        // como número (leading-zero-safe, matrícula é TEXT e pode vir com ou
        // sem zeros à esquerda dos dois lados).
        const ativosRows = await db.all('SELECT matricula FROM pacto_alunos_ativos WHERE matricula IS NOT NULL');
        const matriculasAtivas = new Set(ativosRows.map(r => parseInt(r.matricula, 10)).filter(n => !isNaN(n)));

        // Dois checkboxes independentes ("Corrigido BotPro" e "Corrigido Pacto")
        // — só sai da lista quando os DOIS estiverem marcados. Cada um só conta
        // como válido se for mais recente que o erro (mesma regra de sempre: um
        // erro novo depois de marcado derruba a validade da marcação antiga).
        const dispensados = await db.all("SELECT telefone, motivo, dispensado_em FROM relatorio_dispensados WHERE tipo = 'erro_whatsapp'");
        const dispensadosPorTelefone = new Map();
        dispensados.forEach(d => {
            if (!dispensadosPorTelefone.has(d.telefone)) dispensadosPorTelefone.set(d.telefone, {});
            dispensadosPorTelefone.get(d.telefone)[d.motivo] = d.dispensado_em;
        });

        const resultado = [...porTelefone.values()]
            .map(e => {
                const dispensas = dispensadosPorTelefone.get(e.telefone) || {};
                const corrigidoBotpro = !!dispensas.botpro && dispensas.botpro >= e.ocorrido_em;
                const corrigidoPacto = !!dispensas.pacto && dispensas.pacto >= e.ocorrido_em;
                const lead = leadPorTelefone.get(e.telefone);
                const matricula = lead?.matricula || matriculaDoTelefone(e.telefone);
                const matriculaNum = matricula ? parseInt(matricula, 10) : NaN;
                return {
                    telefone: e.telefone,
                    nome: lead?.nome || nomePorTelefone.get(e.telefone) || e.telefone,
                    matricula,
                    ativo: !isNaN(matriculaNum) && matriculasAtivas.has(matriculaNum),
                    consultor: !isNaN(matriculaNum) && matriculasJuliana.has(matriculaNum) ? CONSULTOR_JULIANA : CONSULTOR_PADRAO,
                    erro: e.erro,
                    ocorrido_em: sqliteTsParaIso(e.ocorrido_em),
                    corrigido_botpro: corrigidoBotpro,
                    corrigido_pacto: corrigidoPacto,
                };
            })
            .filter(c => !(c.corrigido_botpro && c.corrigido_pacto))
            .sort((a, b) => (b.ocorrido_em || '').localeCompare(a.ocorrido_em || ''));
        res.json(resultado);
    } catch (err) {
        console.error('Erro /api/relatorio/erros-whatsapp:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// Contatos sem matrícula OU sem data de nascimento (falta qualquer uma das
// duas já entra na lista) — mesma resolução de matrícula usada em
// /api/contatos (prioriza leads.matricula, cai pro vínculo Pacto).
app.get('/api/relatorio/sem-cadastro', async (req, res) => {
    try {
        const leads = await db.all('SELECT telefone, nome, matricula, data_nascimento FROM leads');
        const nomes = await db.all(`
            SELECT c.telefone, c.nome FROM conversas c
            INNER JOIN (SELECT telefone, MAX(ts) AS max_ts FROM conversas GROUP BY telefone) latest
                ON c.telefone = latest.telefone AND c.ts = latest.max_ts
        `);
        const nomePorTelefone = new Map(nomes.map(n => [n.telefone, n.nome]));
        const vinculos = await db.all('SELECT telefone, matricula FROM vinculo_pacto WHERE matricula IS NOT NULL');
        function matriculaDoTelefone(telefoneLimpo) {
            const v = vinculos.find(v => v.telefone.includes(telefoneLimpo) || telefoneLimpo.includes(v.telefone));
            return v?.matricula || null;
        }
        // Aqui os dois checkboxes ("Corrigido" e "Não é aluno") são alternativos —
        // marcar QUALQUER um dos dois já tira da lista (não precisa dos dois).
        const dispensados = await db.all("SELECT telefone FROM relatorio_dispensados WHERE tipo = 'sem_cadastro'");
        const dispensadosSet = new Set(dispensados.map(d => d.telefone));

        const resultado = leads
            .map(l => {
                const telefone = l.telefone.replace('@c.us', '').replace('@lid', '');
                const matricula = l.matricula || matriculaDoTelefone(telefone);
                return {
                    telefone,
                    nome: l.nome || nomePorTelefone.get(telefone) || telefone,
                    falta_matricula: !matricula,
                    falta_nascimento: !l.data_nascimento,
                };
            })
            .filter(c => (c.falta_matricula || c.falta_nascimento) && !dispensadosSet.has(c.telefone));
        res.json(resultado);
    } catch (err) {
        console.error('Erro /api/relatorio/sem-cadastro:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// Motivos válidos por tipo de relatório — Erros de WhatsApp precisa dos DOIS
// marcados (botpro + pacto) pra sair da lista; Sem Cadastro sai com QUALQUER
// um dos dois (corrigido OU não é aluno). `checked: false` desmarca (apaga a
// dispensa), pro usuário poder desfazer um clique errado.
const RELATORIO_MOTIVOS_VALIDOS = {
    erro_whatsapp: ['botpro', 'pacto'],
    sem_cadastro: ['corrigido', 'nao_aluno'],
};
app.post('/api/relatorio/dispensar', async (req, res) => {
    const { tipo, telefone, motivo, checked } = req.body;
    if (!RELATORIO_MOTIVOS_VALIDOS[tipo]?.includes(motivo) || !telefone) {
        return res.status(400).json({ error: 'tipo/motivo/telefone inválidos.' });
    }
    try {
        if (checked === false) {
            await db.run('DELETE FROM relatorio_dispensados WHERE tipo = ? AND motivo = ? AND telefone = ?', [tipo, motivo, telefone]);
        } else {
            await db.run(
                `INSERT INTO relatorio_dispensados (tipo, motivo, telefone) VALUES (?, ?, ?)
                 ON CONFLICT(tipo, motivo, telefone) DO UPDATE SET dispensado_em = CURRENT_TIMESTAMP`,
                [tipo, motivo, telefone]
            );
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// =====================================
// RELATÓRIO — CONTRATOS SEM ASSINAR (importado de PDF do Pacto)
// =====================================
// Cada consultora tem seu próprio relatório "Sem Assinatura de Contrato" no
// Pacto, exportado como link de PDF temporário — ela cola esse link aqui e a
// gente baixa/lê o PDF sozinho, sem precisar digitar aluno por aluno.
//
// Usa pdf-parse@1.1.1 (não a versão mais nova da lib) DE PROPÓSITO: a v2
// depende de `process.getBuiltinModule`, uma API do Node só disponível a
// partir da v22.3 — funcionou perfeito no ambiente local (Node mais novo),
// mas derrubou o processo inteiro assim que subiu no Railway (Node mais
// antigo por lá), porque o require da lib já falha na hora de carregar,
// antes mesmo de processar qualquer PDF. A v1.1.1 é a versão clássica,
// usada há anos em produção, sem essa dependência de API recente.
const CONTRATOS_CONSULTORAS_VALIDAS = ['juliana', 'isadora'];

// Só aceita baixar PDF do próprio domínio do Pacto — sem essa checagem, esse
// endpoint vira um "baixador de URL genérico" que aceitaria qualquer link
// (risco de SSRF: alguém usar esse formulário pra fazer o servidor buscar uma
// URL arbitrária, inclusive endereços internos da rede do Railway).
const CONTRATOS_PDF_HOST_PERMITIDO = /(^|\.)pactosolucoes\.com\.br$/i;
const CONTRATOS_PDF_TAMANHO_MAX = 15 * 1024 * 1024; // 15MB — relatório é só texto, sobra bastante margem

function baixarPdfDoPacto(url) {
    return new Promise((resolve, reject) => {
        let parsed;
        try { parsed = new URL(url); } catch (_) { return reject(new Error('Link inválido.')); }
        if (parsed.protocol !== 'https:' || !CONTRATOS_PDF_HOST_PERMITIDO.test(parsed.hostname)) {
            return reject(new Error('Só aceito links do próprio pactosolucoes.com.br.'));
        }
        const req = https.get(parsed, { timeout: 20000 }, (res) => {
            if (res.statusCode < 200 || res.statusCode >= 300) {
                res.resume();
                return reject(new Error(`Pacto devolveu HTTP ${res.statusCode} pra esse link — confira se ele ainda não expirou.`));
            }
            const chunks = [];
            let tamanho = 0;
            res.on('data', (chunk) => {
                tamanho += chunk.length;
                if (tamanho > CONTRATOS_PDF_TAMANHO_MAX) {
                    req.destroy(new Error('Arquivo maior do que o esperado pra esse relatório.'));
                    return;
                }
                chunks.push(chunk);
            });
            res.on('end', () => resolve(Buffer.concat(chunks)));
        });
        req.on('error', reject);
        req.on('timeout', () => req.destroy(new Error('Demorou demais pra baixar o PDF do Pacto.')));
    });
}

// O relatório do Pacto vem no formato paisagem/rotacionado — o renderizador
// padrão do pdf-parse já devolve um item de texto por linha nesse caso
// (cada célula da tabela vira sua própria linha, na ordem de leitura), então
// dá pra reconstruir a tabela sem precisar mexer em coordenada/rotação: só
// reconhecendo os valores pelo formato (número sequencial = nova linha,
// primeiro all-digit = matrícula, o resto por padrão de conteúdo).
const CONTRATOS_CABECALHOS_TABELA = new Set(['#', 'Nome', 'Matrícula', 'Situação', 'CPF', 'Contrato', 'Plano', 'Duração', 'Telefone']);

// Remove cabeçalho/rodapé que se repete em toda página do relatório. O
// "Página X de Y" às vezes vem quebrado em duas linhas (o total de páginas cai
// numa linha própria, ex: "Página 1 de" + "4") — nesse caso a linha seguinte
// (um número curto solto) é lixo de rodapé também, não telefone/matrícula, e
// se não for removida junto gruda no fim do telefone do último contato da página.
function removerRuidoDePaginacaoPdf(linhasCru) {
    const out = [];
    for (let i = 0; i < linhasCru.length; i++) {
        const l = linhasCru[i];
        if (!l) continue;
        if (CONTRATOS_CABECALHOS_TABELA.has(l)) continue;
        if (/^Sem Assinatura De Contrato/.test(l)) continue;
        if (/^Academia /.test(l)) continue;
        if (/^Gerado dia/.test(l)) continue;
        if (/^Página \d+ de\b/i.test(l)) {
            if (i + 1 < linhasCru.length && /^\d{1,2}$/.test(linhasCru[i + 1])) i++;
            continue;
        }
        out.push(l);
    }
    return out;
}

// Telefone pode vir com vários números separados por ";" (aluno com vários
// contratos, cada um com seu telefone) e às vezes quebrado no meio pela quebra
// de linha do PDF. Só uma linha com "(" (parêntese do DDD) é sinal inequívoco
// de telefone nesse relatório — Contrato/Duração também são números soltos de
// 4-5 dígitos, então não dá pra confiar em "parece número" sozinho. Uma linha
// só de dígitos logo DEPOIS de uma linha com "(" é tratada como continuação do
// mesmo número (quebrou no meio); qualquer outra coisa encerra a sequência.
function extrairTelefoneDoBlocoContrato(linhasResto) {
    let atual = '';
    const runs = [];
    for (const linha of linhasResto) {
        if (linha.includes('(')) {
            if (atual) runs.push(atual);
            atual = linha;
        } else if (atual && /^[\d)]+$/.test(linha)) {
            atual += linha;
        } else {
            if (atual) runs.push(atual);
            atual = '';
        }
    }
    if (atual) runs.push(atual);
    for (const run of runs) {
        const candidatos = run.split(';').map(s => s.trim()).filter(Boolean);
        for (const candidato of candidatos) {
            const digitos = candidato.replace(/\D/g, '');
            // Quando o próprio relatório do Pacto exporta o número truncado
            // (acontece, é limitação da fonte, não do parser), fica sem
            // telefone em vez de inventar um número errado.
            if (digitos.length === 10 || digitos.length === 11) return digitos;
        }
    }
    return null;
}

function parsearContratosSemAssinarTexto(texto) {
    const linhas = removerRuidoDePaginacaoPdf(texto.split('\n').map(l => l.trim()));
    const contatos = [];
    let esperado = 1;
    let i = 0;
    while (i < linhas.length) {
        if (linhas[i] === String(esperado)) {
            const proximoIndice = String(esperado + 1);
            let j = i + 1;
            const bloco = [];
            while (j < linhas.length && linhas[j] !== proximoIndice) {
                bloco.push(linhas[j]);
                j++;
            }
            let k = 0;
            // Às vezes um fragmento de telefone/duração de OUTRO contrato do
            // aluno anterior (ex: "(42)999949098" ou "12" sozinho) sobra e cai
            // no início do bloco desse aluno, antes do nome de verdade — nome
            // sempre tem letra, então pula qualquer coisa sem letra ANTES de
            // começar a juntar o nome (esse lixo já não tem como ser
            // reatribuído com confiança a quem era, então só é descartado).
            while (k < bloco.length && !/[A-Za-zÀ-ÿ]/.test(bloco[k])) k++;
            const nomeLinhas = [];
            while (k < bloco.length && !/^\d{3,7}$/.test(bloco[k])) { nomeLinhas.push(bloco[k]); k++; }
            const matricula = bloco[k];
            const nome = nomeLinhas.join(' ').trim();
            if (nome && matricula) {
                const telefone = extrairTelefoneDoBlocoContrato(bloco.slice(k + 1));
                contatos.push({ nome, matricula, telefone });
            }
            esperado++;
            i = j;
        } else {
            i++;
        }
    }
    return contatos;
}

async function parsearContratosSemAssinarPdf(buffer) {
    const data = await pdfParse(buffer);
    return parsearContratosSemAssinarTexto(data.text);
}

app.post('/api/relatorio/contratos-sem-assinar/importar', async (req, res) => {
    const { consultora, url } = req.body;
    if (!CONTRATOS_CONSULTORAS_VALIDAS.includes(consultora)) return res.status(400).json({ error: 'Consultora inválida.' });
    if (!url) return res.status(400).json({ error: 'Cole o link do relatório antes de importar.' });
    try {
        const buffer = await baixarPdfDoPacto(url);
        const contatos = await parsearContratosSemAssinarPdf(buffer);
        if (contatos.length === 0) return res.status(400).json({ error: 'Não encontrei nenhum contato nesse PDF — confira se o link é do relatório certo.' });

        let semTelefone = 0;
        for (const c of contatos) {
            if (!c.telefone) semTelefone++;
            // ON CONFLICT + WHERE assinado=0: reimportar a mesma lista atualiza
            // nome/telefone de quem ainda está pendente, mas nunca "ressuscita"
            // quem já foi marcado como Assinado (a linha existe, o UPDATE só não
            // se aplica por causa do WHERE, então o assinado=1 nunca é mexido).
            await db.run(
                `INSERT INTO contratos_sem_assinar (consultora, nome, matricula, telefone) VALUES (?, ?, ?, ?)
                 ON CONFLICT(consultora, matricula) DO UPDATE SET nome = excluded.nome, telefone = excluded.telefone
                 WHERE contratos_sem_assinar.assinado = 0`,
                [consultora, c.nome, c.matricula, c.telefone]
            );
        }
        const totalAgora = await db.get('SELECT COUNT(*) AS n FROM contratos_sem_assinar WHERE consultora = ? AND assinado = 0', consultora);
        io.emit('contratos_sem_assinar_atualizados', { consultora });
        res.json({ success: true, total_no_pdf: contatos.length, sem_telefone: semTelefone, total_pendente: totalAgora.n });
    } catch (err) {
        console.error(`Erro ao importar Contratos Sem Assinar (${consultora}):`, err.message);
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/relatorio/contratos-sem-assinar', async (req, res) => {
    const { consultora } = req.query;
    if (!CONTRATOS_CONSULTORAS_VALIDAS.includes(consultora)) return res.status(400).json({ error: 'Consultora inválida.' });
    try {
        const lista = await db.all(
            'SELECT id, nome, matricula, telefone FROM contratos_sem_assinar WHERE consultora = ? AND assinado = 0 ORDER BY nome ASC',
            consultora
        );
        res.json(lista);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/relatorio/contratos-sem-assinar/:id/assinado', async (req, res) => {
    try {
        await db.run('UPDATE contratos_sem_assinar SET assinado = 1, assinado_em = CURRENT_TIMESTAMP WHERE id = ?', req.params.id);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Tira um contato da lista SEM marcar como assinado — pro caso de o parser ter
// pego alguém errado, ou de corrigir uma importação de teste sem "assinar" o
// contrato de ninguém à toa (assinado é uma afirmação de que o aluno realmente
// assinou, não um jeito de tirar da lista).
app.delete('/api/relatorio/contratos-sem-assinar/:id', async (req, res) => {
    try {
        await db.run('DELETE FROM contratos_sem_assinar WHERE id = ?', req.params.id);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Limpa a lista inteira de uma consultora (ex: importou uma lista de teste
// por engano) — apaga tudo dela, inclusive quem já tinha sido marcado como
// assinado, pra dar pra começar do zero com uma importação de verdade.
app.delete('/api/relatorio/contratos-sem-assinar', async (req, res) => {
    const { consultora } = req.query;
    if (!CONTRATOS_CONSULTORAS_VALIDAS.includes(consultora)) return res.status(400).json({ error: 'Consultora inválida.' });
    try {
        const resultado = await db.run('DELETE FROM contratos_sem_assinar WHERE consultora = ?', consultora);
        io.emit('contratos_sem_assinar_atualizados', { consultora });
        res.json({ success: true, removidos: resultado.changes });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Exclui um contato da Audiência — some da lista de Contatos, das etiquetas
// aplicadas e de qualquer automação em andamento. Não apaga o histórico de
// conversa (isso é outra ação, no Bate Papo ao Vivo).
app.delete('/api/contatos/:telefone', async (req, res) => {
    const { telefone } = req.params;
    const variantes = [telefone, `${telefone}@c.us`, `${telefone}@lid`];
    try {
        await db.run('DELETE FROM leads WHERE telefone = ? OR telefone = ? OR telefone = ?', variantes);
        await db.run('DELETE FROM contato_etiquetas WHERE telefone = ?', telefone);
        await db.run('DELETE FROM contato_automacao_estado WHERE telefone = ?', telefone);
        variantes.forEach(v => leadsSet.delete(v));
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Cria um contato manualmente (botão "+ Novo Contato" na tela de Contatos) —
// mesmo caminho de dados de quem chega pelo WhatsApp: fica disponível na hora
// pra Disparos e Automação.
app.post('/api/contatos', async (req, res) => {
    const { nome, telefone, matricula, data_nascimento, etiqueta_id } = req.body;
    if (!nome || !nome.trim()) return res.status(400).json({ error: 'Nome é obrigatório.' });
    const telefoneNormalizado = normalizarTelefoneImportado(telefone);
    if (!telefoneNormalizado) return res.status(400).json({ error: 'Telefone inválido. Informe com DDD (ex: 46999998888).' });
    try {
        const existente = await db.get(
            'SELECT telefone FROM leads WHERE telefone = ? OR telefone = ? OR telefone = ?',
            [telefoneNormalizado, `${telefoneNormalizado}@c.us`, `${telefoneNormalizado}@lid`]
        );
        if (existente) return res.status(400).json({ error: 'Já existe um contato com esse telefone.' });
        await db.run(
            'INSERT INTO leads (telefone, nome, origem, matricula, data_nascimento) VALUES (?, ?, ?, ?, ?)',
            [telefoneNormalizado, nome.trim(), 'manual', (matricula || '').toString().trim() || null, (data_nascimento || '').trim() || null]
        );
        leadsSet.add(telefoneNormalizado);
        stats.leads++;
        io.emit('stats', stats);
        if (etiqueta_id) await aplicarEtiquetaContato(telefoneNormalizado, etiqueta_id);
        res.json({ success: true, telefone: telefoneNormalizado });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Resolve uma lista de matrículas OU nomes pro telefone correspondente —
// alimenta o "Importar Lista de Transmissão" dos Disparos (usuário cola uma
// lista de matrícula/nome, sem precisar saber o telefone de cada um).
// Nunca adivinha: nome duplicado (2+ contatos com o mesmo nome) volta como
// "ambíguo" em vez de escolher um dos dois à toa — mandar mensagem pra pessoa
// errada é pior que pedir pra resolver na mão.
app.post('/api/contatos/resolver-lista', async (req, res) => {
    const { tipo, valores } = req.body;
    if (tipo !== 'matricula' && tipo !== 'nome') return res.status(400).json({ error: 'Tipo inválido — use "matricula" ou "nome".' });
    if (!Array.isArray(valores) || valores.length === 0) return res.status(400).json({ error: 'Lista vazia.' });

    const encontrados = [];
    const naoEncontrados = [];
    const ambiguos = [];
    const jaVistos = new Set(); // evita duplicar se a mesma matrícula/nome aparecer 2x na lista colada

    try {
        for (const valorBruto of valores) {
            const valor = String(valorBruto || '').trim();
            if (!valor || jaVistos.has(valor.toLowerCase())) continue;
            jaVistos.add(valor.toLowerCase());

            let linhas;
            if (tipo === 'matricula') {
                // Compara tanto o texto exato quanto o valor numérico (cobre
                // "4284" batendo com "004284" salvo com zeros à esquerda).
                linhas = await db.all(
                    `SELECT telefone, nome, matricula FROM leads
                     WHERE matricula IS NOT NULL AND TRIM(matricula) != '' AND (
                        TRIM(matricula) = ?
                        OR CAST(matricula AS INTEGER) = CAST(? AS INTEGER)
                     )`,
                    [valor, valor]
                );
            } else {
                linhas = await db.all(
                    `SELECT telefone, nome, matricula FROM leads WHERE LOWER(TRIM(nome)) = LOWER(?)`,
                    valor
                );
            }
            const unicos = [...new Map(linhas.map(l => [l.telefone, l])).values()];
            if (unicos.length === 0) naoEncontrados.push(valor);
            else if (unicos.length === 1) encontrados.push({ valor, telefone: unicos[0].telefone, nome: unicos[0].nome, matricula: unicos[0].matricula });
            else ambiguos.push({ valor, opcoes: unicos.map(u => ({ telefone: u.telefone, nome: u.nome, matricula: u.matricula })) });
        }
        res.json({ encontrados, nao_encontrados: naoEncontrados, ambiguos });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// =====================================
// MESCLAGEM DE CONTATOS DUPLICADOS (mesmo telefone, formatos diferentes)
// =====================================
// Caso real encontrado em produção: "554284014994" e "5542984014994" eram o
// MESMO Henrique — o segundo tem o "9" que todo celular brasileiro tem desde a
// migração pro formato de 9 dígitos, o primeiro não. Tratados como duas
// pessoas: duas conversas, duas etiquetas, duas automações. normalizarTelefoneBR
// (mais acima) já evita ISSO acontecer de novo dali pra frente; essas rotas
// resolvem os duplicados que já existem na base.

// Escolhe o "melhor" lead do grupo pra ser a fonte principal de dados: prioriza
// quem tem matrícula E data de nascimento (vínculo Pacto de verdade), depois
// quem tem mais mensagens recebidas, por último o cadastro mais antigo.
function escolherMelhorLead(leadsGrupo) {
    return [...leadsGrupo].sort((a, b) => {
        const aCompleto = (a.matricula && a.data_nascimento) ? 1 : 0;
        const bCompleto = (b.matricula && b.data_nascimento) ? 1 : 0;
        if (aCompleto !== bCompleto) return bCompleto - aCompleto;
        const aMsgs = a.mensagens_recebidas || 0;
        const bMsgs = b.mensagens_recebidas || 0;
        if (aMsgs !== bMsgs) return bMsgs - aMsgs;
        return new Date(a.data_captura || 0) - new Date(b.data_captura || 0);
    })[0];
}

// Tabela sem PK/UNIQUE em telefone (pode ter várias linhas por telefone) —
// só troca o valor, sem risco de conflito.
async function moverLinhaSimples(tabela, de, para) {
    await db.run(`UPDATE ${tabela} SET telefone = ? WHERE telefone = ?`, [para, de]);
}

// Tabela com PK(telefone) só — se o telefone-alvo já tem linha, a linha do
// alvo prevalece (é o "melhor" contato) e a de origem é descartada; senão,
// só migra a linha de origem pro telefone-alvo.
async function moverLinhaPkTelefone(tabela, de, para) {
    const jaExiste = await db.get(`SELECT 1 FROM ${tabela} WHERE telefone = ?`, para);
    if (jaExiste) {
        await db.run(`DELETE FROM ${tabela} WHERE telefone = ?`, de);
    } else {
        await db.run(`UPDATE ${tabela} SET telefone = ? WHERE telefone = ?`, [para, de]);
    }
}

// Tabela com PK composta (telefone, colunaExtra) — mesma lógica, mas por
// combinação de chave: só descarta a linha de origem se o alvo já tem uma
// linha PRA AQUELA MESMA colunaExtra (ex: mesma etiqueta_id, mesma automacao_id).
async function moverLinhasChaveComposta(tabela, colunaExtra, de, para) {
    const linhas = await db.all(`SELECT ${colunaExtra} AS chave FROM ${tabela} WHERE telefone = ?`, de);
    for (const { chave } of linhas) {
        const jaExiste = await db.get(`SELECT 1 FROM ${tabela} WHERE telefone = ? AND ${colunaExtra} = ?`, [para, chave]);
        if (jaExiste) {
            await db.run(`DELETE FROM ${tabela} WHERE telefone = ? AND ${colunaExtra} = ?`, [de, chave]);
        } else {
            await db.run(`UPDATE ${tabela} SET telefone = ? WHERE telefone = ? AND ${colunaExtra} = ?`, [para, de, chave]);
        }
    }
}

// mensagem_personalizada_enviada tem PK de 3 colunas (mensagem_id, telefone,
// ano) — caso especial, não cabe no helper de chave composta genérico acima.
async function moverMensagemPersonalizadaEnviada(de, para) {
    const linhas = await db.all('SELECT mensagem_id, ano FROM mensagem_personalizada_enviada WHERE telefone = ?', de);
    for (const { mensagem_id, ano } of linhas) {
        const jaExiste = await db.get(
            'SELECT 1 FROM mensagem_personalizada_enviada WHERE telefone = ? AND mensagem_id = ? AND ano = ?',
            [para, mensagem_id, ano]
        );
        if (jaExiste) {
            await db.run('DELETE FROM mensagem_personalizada_enviada WHERE telefone = ? AND mensagem_id = ? AND ano = ?', [de, mensagem_id, ano]);
        } else {
            await db.run('UPDATE mensagem_personalizada_enviada SET telefone = ? WHERE telefone = ? AND mensagem_id = ? AND ano = ?', [para, de, mensagem_id, ano]);
        }
    }
}

// relatorio_dispensados tem UNIQUE de 3 colunas (tipo, motivo, telefone) —
// mesmo caso especial de mensagem_personalizada_enviada acima.
async function moverRelatorioDispensado(de, para) {
    const linhas = await db.all('SELECT tipo, motivo FROM relatorio_dispensados WHERE telefone = ?', de);
    for (const { tipo, motivo } of linhas) {
        const jaExiste = await db.get(
            'SELECT 1 FROM relatorio_dispensados WHERE telefone = ? AND tipo = ? AND motivo = ?',
            [para, tipo, motivo]
        );
        if (jaExiste) {
            await db.run('DELETE FROM relatorio_dispensados WHERE telefone = ? AND tipo = ? AND motivo = ?', [de, tipo, motivo]);
        } else {
            await db.run('UPDATE relatorio_dispensados SET telefone = ? WHERE telefone = ? AND tipo = ? AND motivo = ?', [para, de, tipo, motivo]);
        }
    }
}

// Move TODAS as tabelas relacionadas (exceto leads) de um telefone pra outro
// — usado tanto na mesclagem de duplicados quanto na edição manual de
// telefone (editar contato). NUNCA mexe em leads: cada chamador decide se é
// rename simples (UPDATE) ou mesclagem de verdade (combinar 2 leads).
async function moverTodasTabelasDoTelefone(de, canonico) {
    await moverLinhaSimples('conversas', de, canonico);
    await moverLinhaSimples('mensagens_enviadas', de, canonico);
    await moverLinhaSimples('automacao_envios_log', de, canonico);
    await moverLinhaSimples('automacao_envios_erros_log', de, canonico);
    await moverLinhaSimples('agenda_avaliacoes_hoje', de, canonico);
    await moverLinhaSimples('ia_uso_log', de, canonico);
    await moverLinhaSimples('disparo_envios_log', de, canonico);
    await moverLinhaSimples('ia_exemplos_consultoras', de, canonico);
    await moverLinhaPkTelefone('vinculo_pacto', de, canonico);
    await moverLinhaPkTelefone('conversas_humano', de, canonico);
    await moverLinhaPkTelefone('conversas_robo_ativo', de, canonico);
    await moverLinhaPkTelefone('conversas_status', de, canonico);
    await moverLinhaPkTelefone('conversas_pendentes', de, canonico);
    await moverLinhaPkTelefone('pacto_inadimplentes', de, canonico);
    await moverLinhaPkTelefone('pacto_vencem_hoje', de, canonico);
    await moverLinhasChaveComposta('contato_etiquetas', 'etiqueta_id', de, canonico);
    await moverLinhasChaveComposta('contato_automacao_estado', 'automacao_id', de, canonico);
    await moverRelatorioDispensado(de, canonico);
    await moverMensagemPersonalizadaEnviada(de, canonico);
}

// Migra TODAS as tabelas de um grupo de telefones-duplicados pro telefone
// canônico (normalizado), preservando o máximo de dado possível e nunca
// duplicando linha em tabela nenhuma.
async function mesclarGrupoDeTelefones(canonico, leadsGrupo) {
    const melhor = escolherMelhorLead(leadsGrupo);
    const nomeFinal = melhor.nome || leadsGrupo.find(l => l.nome)?.nome || null;
    const origemFinal = melhor.origem || leadsGrupo.find(l => l.origem)?.origem || null;
    const matriculaFinal = melhor.matricula || leadsGrupo.find(l => l.matricula)?.matricula || null;
    const nascimentoFinal = melhor.data_nascimento || leadsGrupo.find(l => l.data_nascimento)?.data_nascimento || null;
    const mensagensSoma = leadsGrupo.reduce((soma, l) => soma + (l.mensagens_recebidas || 0), 0);
    const capturaMaisAntiga = leadsGrupo.reduce((min, l) => (!min || (l.data_captura && l.data_captura < min)) ? l.data_captura : min, null);

    const outros = leadsGrupo.map(l => l.telefone).filter(t => t !== canonico);
    for (const de of outros) {
        await moverTodasTabelasDoTelefone(de, canonico);
        await db.run('DELETE FROM leads WHERE telefone = ?', de);
    }

    const existeCanonico = await db.get('SELECT 1 FROM leads WHERE telefone = ?', canonico);
    if (existeCanonico) {
        await db.run(
            `UPDATE leads SET nome = ?, origem = ?, matricula = ?, data_nascimento = ?, mensagens_recebidas = ?, data_captura = ? WHERE telefone = ?`,
            [nomeFinal, origemFinal, matriculaFinal, nascimentoFinal, mensagensSoma, capturaMaisAntiga, canonico]
        );
    } else {
        await db.run(
            `INSERT INTO leads (telefone, nome, origem, matricula, data_nascimento, mensagens_recebidas, data_captura) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [canonico, nomeFinal, origemFinal, matriculaFinal, nascimentoFinal, mensagensSoma, capturaMaisAntiga]
        );
    }
}

// Agrupa todos os leads cujo telefone normaliza pro mesmo canônico — sem
// alterar nada, só pra revisar antes de mesclar de verdade.
app.get('/api/contatos/duplicados-telefone', async (req, res) => {
    try {
        const leads = await db.all('SELECT * FROM leads');
        const grupos = new Map();
        leads.forEach(l => {
            const canonico = normalizarTelefoneBR(l.telefone);
            if (!grupos.has(canonico)) grupos.set(canonico, []);
            grupos.get(canonico).push(l);
        });
        const duplicados = [...grupos.entries()]
            .filter(([, ls]) => ls.length > 1)
            .map(([canonico, contatos]) => ({ canonico, contatos }));
        res.json(duplicados);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Executa a mesclagem de verdade pra todos os grupos de duplicados encontrados.
app.post('/api/contatos/mesclar-duplicados', async (req, res) => {
    try {
        const leads = await db.all('SELECT * FROM leads');
        const grupos = new Map();
        leads.forEach(l => {
            const canonico = normalizarTelefoneBR(l.telefone);
            if (!grupos.has(canonico)) grupos.set(canonico, []);
            grupos.get(canonico).push(l);
        });
        // Também processa grupo de 1 lead só cujo telefone não bate com o
        // canônico — não é uma "duplicata" (nada pra mesclar), mas ainda tem
        // formato errado (ex: falta o 9º dígito) e precisa corrigir sozinho.
        // Sem isso, contato SEM duplicata nenhuma jamais tinha o telefone
        // corrigido — só quem tinha 2+ registros conflitantes era tratado.
        const gruposDuplicados = [...grupos.entries()].filter(([canonico, ls]) => ls.length > 1 || ls[0].telefone !== canonico);

        // Achado em produção: telefone compartilhado por FAMÍLIA (pai/mãe + filho,
        // irmãos) é comum nessa academia — cada um com matrícula própria e data de
        // nascimento diferente. 2+ contatos do grupo com matrícula PRÓPRIA é gente
        // DIFERENTE de verdade, não duplicata de formato — mesclar destruiria a
        // identidade de um dos alunos. Só mescla grupo com no máximo 1 matrícula.
        const mesclados = [];
        const pulados = [];
        for (const [canonico, leadsGrupo] of gruposDuplicados) {
            const comMatricula = leadsGrupo.filter(l => l.matricula).length;
            if (comMatricula >= 2) {
                pulados.push({ canonico, motivo: 'multiplas matriculas proprias no grupo — provavel familia compartilhando telefone, nao duplicata', contatos: leadsGrupo.map(l => ({ telefone: l.telefone, nome: l.nome, matricula: l.matricula })) });
                continue;
            }
            await mesclarGrupoDeTelefones(canonico, leadsGrupo);
            mesclados.push({ canonico, telefones_mesclados: leadsGrupo.map(l => l.telefone) });
        }
        io.emit('stats', stats);
        res.json({ success: true, grupos_mesclados: mesclados.length, grupos_pulados: pulados.length, detalhes: mesclados, pulados });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Edita um contato na Audiência (usado pela modal de edição). leads.telefone
// vem de fontes diferentes com formatos diferentes: mensagens do WhatsApp
// gravam com sufixo (@c.us/@lid), importação por planilha grava limpo — por
// isso o WHERE tenta todos os formatos, não só o número limpo que o front manda.
//
// Editar o telefone é mais que um UPDATE: ele é chave primária de leads e
// aparece em outras 17 tabelas (conversas, etiquetas, fila de automação
// etc) — reaproveita moverTodasTabelasDoTelefone (mesma lógica usada na
// mesclagem de duplicados) pra mover tudo antes de trocar a chave. Se o
// número novo já pertence a OUTRO contato, não mescla silenciosamente (typo
// aqui juntaria duas pessoas de verdade) — pede pra usar a mesclagem de
// duplicados de propósito.
app.put('/api/contatos/:telefone', async (req, res) => {
    const { telefone } = req.params;
    const { nome, matricula, data_nascimento, telefone: telefoneNovoBruto } = req.body;
    if (!nome || !nome.trim()) return res.status(400).json({ error: 'Nome é obrigatório.' });
    try {
        const atual = await db.get(
            'SELECT telefone FROM leads WHERE telefone = ? OR telefone = ? OR telefone = ?',
            [telefone, `${telefone}@c.us`, `${telefone}@lid`]
        );
        if (!atual) return res.status(404).json({ error: 'Contato não encontrado.' });

        let telefoneFinal = atual.telefone;
        if (telefoneNovoBruto !== undefined && telefoneNovoBruto !== null && telefoneNovoBruto !== '') {
            const telefoneNovo = normalizarTelefoneImportado(telefoneNovoBruto);
            if (!telefoneNovo) return res.status(400).json({ error: 'Telefone inválido. Informe com DDD (ex: 46999998888).' });
            const atualLimpo = atual.telefone.replace('@c.us', '').replace('@lid', '');
            if (telefoneNovo !== atualLimpo) {
                const conflito = await db.get(
                    'SELECT 1 FROM leads WHERE telefone = ? OR telefone = ? OR telefone = ?',
                    [telefoneNovo, `${telefoneNovo}@c.us`, `${telefoneNovo}@lid`]
                );
                if (conflito) {
                    return res.status(400).json({ error: 'Já existe outro contato com esse número. Use "Mesclar Duplicados" pra unir os dois de propósito.' });
                }
                await moverTodasTabelasDoTelefone(atual.telefone, telefoneNovo);
                await db.run('UPDATE leads SET telefone = ? WHERE telefone = ?', [telefoneNovo, atual.telefone]);
                telefoneFinal = telefoneNovo;
                // leadsSet cacheia quem já é lead pra registerLead() não tentar
                // INSERT duplicado quando essa pessoa mandar mensagem de verdade
                // — sem isso, a primeira mensagem dela depois da correção
                // colidiria com a PRIMARY KEY que acabamos de criar aqui.
                leadsSet.add(telefoneNovo);
                io.emit('stats', stats);
            }
        }

        await db.run(
            'UPDATE leads SET nome = ?, matricula = ?, data_nascimento = ? WHERE telefone = ?',
            [nome.trim(), (matricula || '').trim() || null, (data_nascimento || '').trim() || null, telefoneFinal]
        );
        limparCacheMatriculas();
        io.emit('matricula_atualizada', { telefone: telefoneFinal, matricula: (matricula || '').trim() });
        res.json({ success: true, telefone: telefoneFinal, nome: nome.trim(), matricula: (matricula || '').trim() || null, data_nascimento: (data_nascimento || '').trim() || null });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Modelo de planilha para o usuário baixar e preencher (Nome / Telefone / Etiqueta)
app.get('/api/contatos/modelo-planilha', (req, res) => {
    const csv = 'Nome;Telefone;Etiqueta\nJoão da Silva;46999998888;Interessado\nMaria Souza;46988887777;\n';
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="modelo-contatos.csv"');
    res.send('﻿' + csv); // BOM na frente pra abrir certo no Excel
});

// Faz o parse manual de um CSV simples (aceita separador ; ou ,), sem depender
// de biblioteca externa — evita puxar pacotes de terceiros só pra isso.
function parseCsv(texto) {
    const semBom = texto.replace(/^﻿/, '');
    const linhas = semBom.split(/\r\n|\n|\r/).filter(l => l.trim().length > 0);
    if (linhas.length === 0) return [];

    const separador = (linhas[0].match(/;/g) || []).length >= (linhas[0].match(/,/g) || []).length ? ';' : ',';

    function parseLinha(linha) {
        const campos = [];
        let atual = '';
        let dentroAspas = false;
        for (let i = 0; i < linha.length; i++) {
            const c = linha[i];
            if (c === '"') {
                if (dentroAspas && linha[i + 1] === '"') { atual += '"'; i++; }
                else dentroAspas = !dentroAspas;
            } else if (c === separador && !dentroAspas) {
                campos.push(atual.trim());
                atual = '';
            } else {
                atual += c;
            }
        }
        campos.push(atual.trim());
        return campos;
    }

    const cabecalho = parseLinha(linhas[0]).map(h => h.toLowerCase());
    const idxNome = cabecalho.findIndex(h => h.includes('nome'));
    const idxTelefone = cabecalho.findIndex(h => h.includes('telefone') || h.includes('celular') || h.includes('whatsapp') || h.includes('phone'));
    const idxEtiqueta = cabecalho.findIndex(h => h.includes('etiqueta') || h.includes('tag'));

    const linhasDeDados = linhas.slice(1);
    return linhasDeDados.map(linha => {
        const campos = parseLinha(linha);
        return {
            nome: idxNome >= 0 ? campos[idxNome] : '',
            telefone: idxTelefone >= 0 ? campos[idxTelefone] : '',
            etiqueta: idxEtiqueta >= 0 ? campos[idxEtiqueta] : ''
        };
    });
}

// Normaliza um telefone BR pro formato canônico (55 + DDD + 9 dígitos, quando é
// celular). Sem isso, o MESMO número físico vira dois contatos diferentes
// conforme a origem manda com ou sem o "9" que faz parte do celular brasileiro
// desde a migração pro formato de 9 dígitos — caso real visto em produção:
// "554284014994" (sem o 9) e "5542984014994" (com o 9) eram o MESMO Henrique,
// só que tratados como duas pessoas: duas conversas, duas etiquetas, duas
// automações separadas. Fixo (8 dígitos locais começando 2-5) nunca teve esse
// "9" — não mexe. Sempre retorna uma string (nunca null); qualquer coisa que
// não pareça um BR de 10-13 dígitos volta sem alteração (LID, garbage, etc).
function normalizarTelefoneBR(raw) {
    let digitos = String(raw || '').replace(/\D/g, '');
    if (digitos.length === 10 || digitos.length === 11) digitos = '55' + digitos;
    if (digitos.length === 12 && digitos.startsWith('55')) {
        const ddd = digitos.slice(2, 4);
        const local = digitos.slice(4);
        if (/^[6-9]/.test(local)) digitos = `55${ddd}9${local}`;
    }
    return digitos;
}

// Normaliza número para o mesmo formato usado nas outras tabelas (só dígitos, com DDI 55)
function normalizarTelefoneImportado(raw) {
    const digitos = normalizarTelefoneBR(raw);
    if (digitos.length < 12 || digitos.length > 13) return null;
    return digitos;
}

app.post('/api/contatos/importar', uploadCsv.single('planilha'), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Nenhum arquivo enviado.' });
    try {
        const texto = req.file.buffer.toString('utf8');
        const linhas = parseCsv(texto);

        let importados = 0, atualizados = 0, ignorados = 0;
        const etiquetaIdCache = new Map();

        for (const linha of linhas) {
            const telefone = normalizarTelefoneImportado(linha.telefone);
            if (!telefone) { ignorados++; continue; }

            const nome = (linha.nome || '').trim() || null;
            // leads.telefone pode estar salvo limpo (import anterior) ou com sufixo
            // @c.us/@lid (contato que já mandou mensagem pelo WhatsApp) — sem checar
            // os dois formatos, um contato que já existe vira duplicado no import.
            const existente = await db.get(
                'SELECT telefone FROM leads WHERE telefone = ? OR telefone = ? OR telefone = ?',
                [telefone, `${telefone}@c.us`, `${telefone}@lid`]
            );

            if (existente) {
                if (nome) await db.run('UPDATE leads SET nome = ? WHERE telefone = ?', [nome, existente.telefone]);
                atualizados++;
            } else {
                await db.run('INSERT INTO leads (telefone, nome, origem) VALUES (?, ?, ?)', [telefone, nome, 'planilha']);
                leadsSet.add(telefone);
                stats.leads++;
                importados++;
            }

            const nomeEtiqueta = (linha.etiqueta || '').trim();
            if (nomeEtiqueta) {
                let etiquetaId = etiquetaIdCache.get(nomeEtiqueta.toLowerCase());
                if (!etiquetaId) {
                    let row = await db.get('SELECT id FROM etiquetas WHERE LOWER(nome) = LOWER(?)', nomeEtiqueta);
                    if (!row) {
                        const cores = ['#25D366', '#128C7E', '#F59E0B', '#3B82F6', '#EF4444', '#8B5CF6'];
                        const cor = cores[Math.floor(Math.random() * cores.length)];
                        const result = await db.run('INSERT INTO etiquetas (nome, cor) VALUES (?, ?)', [nomeEtiqueta, cor]);
                        row = { id: result.lastID };
                    }
                    etiquetaId = row.id;
                    etiquetaIdCache.set(nomeEtiqueta.toLowerCase(), etiquetaId);
                }
                await aplicarEtiquetaContato(telefone, etiquetaId);
                // Se a etiqueta tiver automação vinculada, aplicá-la dispara uma
                // mensagem na hora — um respiro entre linhas evita um estouro de
                // envios simultâneos (risco de bloqueio) num import com muitos contatos.
                await delay(300);
            }
        }

        io.emit('stats', stats);
        if (etiquetaIdCache.size > 0) io.emit('etiquetas_atualizadas');
        res.json({ success: true, importados, atualizados, ignorados, total: linhas.length });
    } catch (err) {
        console.error('Erro /api/contatos/importar:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// =====================================
// API REST — ETIQUETAS
// =====================================
app.get('/api/etiquetas', async (req, res) => {
    const etiquetas = await db.all(`
        SELECT e.*, COUNT(ce.telefone) AS total_contatos
        FROM etiquetas e
        LEFT JOIN contato_etiquetas ce ON ce.etiqueta_id = e.id
        GROUP BY e.id
        ORDER BY e.nome ASC
    `);
    res.json(etiquetas);
});

app.post('/api/etiquetas', async (req, res) => {
    const { nome, cor, duracao_dias } = req.body;
    if (!nome || !nome.trim()) return res.status(400).json({ error: 'Nome da etiqueta é obrigatório.' });
    const duracaoNum = duracao_dias ? parseInt(duracao_dias) : null;
    try {
        const result = await db.run('INSERT INTO etiquetas (nome, cor, duracao_dias) VALUES (?, ?, ?)', [nome.trim(), cor || '#25D366', duracaoNum || null]);
        const nova = await db.get('SELECT *, 0 AS total_contatos FROM etiquetas WHERE id = ?', result.lastID);
        io.emit('etiquetas_atualizadas');
        res.json(nova);
    } catch (err) {
        res.status(400).json({ error: err.message.includes('UNIQUE') ? 'Já existe uma etiqueta com esse nome.' : err.message });
    }
});

app.put('/api/etiquetas/:id', async (req, res) => {
    const { id } = req.params;
    const { nome, cor, duracao_dias } = req.body;
    if (!nome || !nome.trim()) return res.status(400).json({ error: 'Nome da etiqueta é obrigatório.' });
    const duracaoNum = duracao_dias ? parseInt(duracao_dias) : null;
    try {
        await db.run('UPDATE etiquetas SET nome = ?, cor = ?, duracao_dias = ? WHERE id = ?', [nome.trim(), cor || '#25D366', duracaoNum || null, id]);
        const atualizada = await db.get(`
            SELECT e.*, COUNT(ce.telefone) AS total_contatos
            FROM etiquetas e LEFT JOIN contato_etiquetas ce ON ce.etiqueta_id = e.id
            WHERE e.id = ? GROUP BY e.id
        `, id);
        io.emit('etiquetas_atualizadas');
        res.json(atualizada);
    } catch (err) {
        res.status(400).json({ error: err.message.includes('UNIQUE') ? 'Já existe uma etiqueta com esse nome.' : err.message });
    }
});

app.delete('/api/etiquetas/:id', async (req, res) => {
    const { id } = req.params;
    await db.run('DELETE FROM contato_etiquetas WHERE etiqueta_id = ?', id);
    await db.run('UPDATE respostas SET etiqueta_id = NULL WHERE etiqueta_id = ?', id);
    // Etiqueta apagada não pode mais disparar nem sustentar nenhuma automação —
    // apaga em cascata as automações vinculadas, suas etapas e quem estava nelas.
    const automacoesLigadas = await db.all('SELECT id FROM automacoes WHERE etiqueta_id = ?', id);
    for (const a of automacoesLigadas) {
        await db.run('DELETE FROM contato_automacao_estado WHERE automacao_id = ?', a.id);
        await db.run('DELETE FROM automacao_etapas WHERE automacao_id = ?', a.id);
    }
    await db.run('DELETE FROM automacoes WHERE etiqueta_id = ?', id);
    await db.run('DELETE FROM etiquetas WHERE id = ?', id);
    io.emit('etiquetas_atualizadas');
    if (automacoesLigadas.length > 0) io.emit('automacoes_atualizadas');
    res.json({ success: true });
});

// Aplica uma etiqueta a um contato (idempotente). NÃO matricula em nenhuma
// automação sozinho — matrícula só acontece quando alguém clica "Importar
// Lista" no card da automação. Ponto único usado por toda aplicação de
// etiqueta no sistema (regras automáticas, import de planilha e aplicação
// manual).
async function aplicarEtiquetaContato(telefone, etiquetaId) {
    // normalizarTelefoneBR além de tirar @c.us/@lid — é o ponto mais usado do
    // sistema pra aplicar etiqueta; se algum chamador passar um número sem o
    // 9º dígito (import antigo, ver mesclarGrupoDeTelefones), aqui é onde
    // isso mais provavelmente criaria uma etiqueta/conversa fantasma separada
    // da conversa real do contato. Idempotente: número já certo não muda.
    const numLimpo = normalizarTelefoneBR(telefone.replace('@c.us', '').replace('@lid', ''));
    const etiqueta = await db.get('SELECT duracao_dias FROM etiquetas WHERE id = ?', etiquetaId);
    const expiraEm = etiqueta?.duracao_dias
        ? new Date(Date.now() + etiqueta.duracao_dias * 86400000).toISOString()
        : null;
    // Se já tinha a etiqueta e ela é temporária, reaplicar REINICIA a contagem
    // (ex: aluno começou outra rodada do desafio) — por isso é upsert, não
    // "ignora se já existe" como antes.
    const jaTinha = await db.get('SELECT 1 FROM contato_etiquetas WHERE telefone = ? AND etiqueta_id = ?', [numLimpo, etiquetaId]);
    await db.run(
        `INSERT INTO contato_etiquetas (telefone, etiqueta_id, expira_em) VALUES (?, ?, ?)
         ON CONFLICT(telefone, etiqueta_id) DO UPDATE SET expira_em = excluded.expira_em`,
        [numLimpo, etiquetaId, expiraEm]
    );
    io.emit('etiqueta_atualizada', { telefone: numLimpo });
    return { changes: jaTinha ? 0 : 1 };
}

// Remove uma etiqueta de um contato e cancela qualquer automação em andamento
// vinculada a ela — a etapa que ainda não foi cumprida não faz mais sentido.
async function removerEtiquetaContato(telefone, etiquetaId) {
    const numLimpo = normalizarTelefoneBR(telefone.replace('@c.us', '').replace('@lid', ''));
    await db.run('DELETE FROM contato_etiquetas WHERE telefone = ? AND etiqueta_id = ?', [numLimpo, etiquetaId]);
    io.emit('etiqueta_atualizada', { telefone: numLimpo });
    const automacoesLigadas = await db.all('SELECT id FROM automacoes WHERE etiqueta_id = ?', etiquetaId);
    for (const a of automacoesLigadas) {
        await db.run('DELETE FROM contato_automacao_estado WHERE telefone = ? AND automacao_id = ?', [numLimpo, a.id]);
    }
}

// Etiquetas aplicadas manualmente a um contato específico (tela de Conversas)
app.get('/api/contatos/:telefone/etiquetas', async (req, res) => {
    const { telefone } = req.params;
    const etiquetas = await db.all(`
        SELECT e.*, ce.expira_em FROM contato_etiquetas ce
        INNER JOIN etiquetas e ON e.id = ce.etiqueta_id
        WHERE ce.telefone = ?
        ORDER BY e.nome ASC
    `, telefone);
    res.json(etiquetas);
});

app.post('/api/contatos/:telefone/etiquetas', async (req, res) => {
    const { telefone } = req.params;
    const { etiqueta_id } = req.body;
    if (!etiqueta_id) return res.status(400).json({ error: 'etiqueta_id é obrigatório.' });
    await aplicarEtiquetaContato(telefone, etiqueta_id);
    res.json({ success: true });
});

app.delete('/api/contatos/:telefone/etiquetas/:etiquetaId', async (req, res) => {
    const { telefone, etiquetaId } = req.params;
    await removerEtiquetaContato(telefone, etiquetaId);
    res.json({ success: true });
});

// =====================================
// AUTOMAÇÃO (sequência de mensagens disparada por etiqueta, com dias de espera
// entre etapas — ex: etiqueta "Aluno Novo" dispara boas-vindas, manual, link de
// avaliação, feedback... e ao final remove a etiqueta automaticamente)
// =====================================

// Checa se agora (horário de Brasília) está dentro da janela de envio configurada
// na automação. Sem horario_inicio/horario_fim configurado = sem restrição.
function dentroDoHorarioAutomacao(automacao) {
    if (!automacao.horario_inicio || !automacao.horario_fim) return true;
    const [hIni, mIni] = automacao.horario_inicio.split(':').map(Number);
    const [hFim, mFim] = automacao.horario_fim.split(':').map(Number);
    const agora = moment.tz('America/Sao_Paulo');
    const minutosAgora = agora.hours() * 60 + agora.minutes();
    const minutosIni = hIni * 60 + mIni;
    const minutosFim = hFim * 60 + mFim;
    if (minutosIni <= minutosFim) return minutosAgora >= minutosIni && minutosAgora <= minutosFim;
    return minutosAgora >= minutosIni || minutosAgora <= minutosFim; // janela cruza a meia-noite
}

// Próximo horário (em UTC ISO, pro banco) em que a janela de envio da automação abre.
function proximoInicioJanela(automacao) {
    const [hIni, mIni] = automacao.horario_inicio.split(':').map(Number);
    const agora = moment.tz('America/Sao_Paulo');
    const candidato = agora.clone().hours(hIni).minutes(mIni).seconds(0).milliseconds(0);
    if (candidato.isSameOrBefore(agora)) candidato.add(1, 'day');
    return candidato.toISOString();
}

// true só quando a janela de hoje já FECHOU (passou do horario_fim) — nesse
// caso não faz sentido empurrar o envio pro dia seguinte (ex: mensagem de
// aniversário mandada um dia atrasado perde o sentido). Se a janela ainda nem
// abriu hoje (antes do horario_inicio), não conta como "fechada" — aí sim
// vale esperar abrir, ainda no mesmo dia.
function janelaFechouHoje(automacao) {
    if (!automacao.horario_inicio || !automacao.horario_fim) return false;
    const [hIni, mIni] = automacao.horario_inicio.split(':').map(Number);
    const [hFim, mFim] = automacao.horario_fim.split(':').map(Number);
    const minutosIni = hIni * 60 + mIni;
    const minutosFim = hFim * 60 + mFim;
    if (minutosIni > minutosFim) return false; // janela cruza a meia-noite, não "fecha" no dia civil
    const agora = moment.tz('America/Sao_Paulo');
    const minutosAgora = agora.hours() * 60 + agora.minutes();
    return minutosAgora > minutosFim;
}

// Espera entre um envio de automação e o próximo — mesma config ("Intervalo
// entre envios") usada na tela de Disparos. Evita que N contatos que vencem a
// etapa ao mesmo tempo (ex: todos fazem aniversário no mesmo dia) recebam a
// mensagem em rajada simultânea — risco real de bloqueio da conta no WhatsApp.
async function obterConfigDelayAutomacao() {
    const configRows = await db.all(
        "SELECT chave, valor FROM configuracoes WHERE chave IN ('automacao_delay_segundos', 'automacao_delay_modo', 'automacao_delay_velocidade')"
    );
    return Object.fromEntries(configRows.map(r => [r.chave, r.valor]));
}
// Um delay por chamada — no modo aleatório, sorteia de novo a cada contato
// (não reaproveita o mesmo valor). Usada tanto pro envio de verdade quanto
// pra estimativa de "horário previsto" (calcularDelayAutomacao abaixo), que
// antes usava a MÉDIA fixa da faixa pra todo mundo — dava uma lista de
// horários previstos com o mesmíssimo intervalo entre cada contato, parecendo
// "programado demais" mesmo com o modo aleatório configurado.
function calcularDelayAutomacao(configMap) {
    if (configMap.automacao_delay_modo !== 'aleatorio') return (parseInt(configMap.automacao_delay_segundos) || 5) * 1000;
    const [min, max] = FAIXAS_VELOCIDADE[configMap.automacao_delay_velocidade] || FAIXAS_VELOCIDADE.medio;
    return Math.floor(min + Math.random() * (max - min));
}
async function obterProximoDelayAutomacao() {
    return calcularDelayAutomacao(await obterConfigDelayAutomacao());
}

// Envia o conteúdo de uma etapa e decide o que vem a seguir: agenda a próxima
// etapa pra daqui a N dias, ou — se essa era a última — conclui a automação e
// remove a etiqueta que a disparou. Usada tanto pra matricular (etapa 1) quanto
// pra avançar (chamada pelo processarAutomacoesPendentes).
// Automação é só organizacional — NUNCA manda mensagem. Isso foi removido de
// propósito (não é uma trava de configuração, é estrutural) depois de um
// incidente real: a etapa mandava a mensagem e, sendo a última, removia a
// etiqueta ao concluir; 30min depois o robô que aplica a etiqueta
// "Aniversariante" via aniversário (Data de Nascimento) reaplicava porque a
// etiqueta tinha sumido, disparando a automação novamente — um contato
// chegou a receber a mesma mensagem ~10 vezes num loop antes de perceberem.
// Envio de mensagem de verdade agora é 100% manual, pela aba Disparos.
async function executarEtapaAutomacao(telefone, automacao, etapa) {
    const numLimpo = telefone.replace('@c.us', '').replace('@lid', '');
    await db.run(
        `INSERT INTO contato_automacao_estado (telefone, automacao_id, etapa_atual, entrou_em, proxima_execucao_em)
         VALUES (?, ?, ?, CURRENT_TIMESTAMP, NULL)
         ON CONFLICT(telefone, automacao_id) DO UPDATE SET etapa_atual = excluded.etapa_atual, entrou_em = excluded.entrou_em`,
        [numLimpo, automacao.id, etapa.ordem]
    );
    io.emit('automacoes_atualizadas');
}

// Pool de mensagens dessa automação: todas as "Mensagens Personalizadas"
// anexadas em qualquer etapa dela (via "Adicionar Mensagem" em Configurar
// Etapas) — não importa em qual etapa foram anexadas, contam pro mesmo pool.
async function poolMensagensDaAutomacao(automacaoId) {
    return db.all(
        `SELECT DISTINCT mp.* FROM automacao_etapas ae
         INNER JOIN automacao_etapa_mensagens aem ON aem.etapa_id = ae.id
         INNER JOIN mensagens_personalizadas mp ON mp.id = aem.mensagem_id
         WHERE ae.automacao_id = ?`,
        automacaoId
    );
}

let automacaoDisparoRodando = {};
// Sinal de pausa cooperativo — dispararMensagensDaAutomacao olha isso ANTES
// de cada contato e para no meio da fila sem terminar (contato atual só, os
// que ainda não foram tentados ficam intactos na fila pra um próximo disparo).
let automacaoDisparoPausado = {};

// Fila GLOBAL entre automações diferentes — automacaoDisparoRodando (acima)
// só trava a MESMA automação rodar 2x ao mesmo tempo, mas nada impedia
// automações DIFERENTES (ex: Cobrança e Aniversariante) de disparar ao mesmo
// tempo pro mesmo pool de números, intercalando tipos de mensagem entre os
// contatos em vez de terminar um tipo pra só depois começar o outro (bug
// relatado: "termina um tipo de mensagem e começa outro tipo não está
// acontecendo"). Isso acontece na prática porque Programações diferentes
// (ex: Cobrança 07:50, Aniversariante 08:00) podem cair perto o suficiente
// pra uma ainda estar no meio da fila (com delay entre contatos) quando a
// outra começa. Mesmo padrão de fila já usado em Disparos manuais
// (filaDisparos/iniciarBroadcast) — só que aqui por automação, não por job.
let automacaoDisparoGlobalAtivo = null; // id da automação disparando AGORA (null = livre)
let filaDisparosAutomacao = []; // [{ id, origem }, ...] aguardando a vez

function iniciarDisparoAutomacao(id, nome, origem) {
    automacaoDisparoGlobalAtivo = id;
    automacaoDisparoRodando[id] = true;
    automacaoDisparoPausado[id] = false; // reseta pausa de uma rodada anterior
    console.log(`🚀 Disparo da automação #${id} (${nome}) iniciado — origem: ${origem}`);
    io.emit('automacoes_atualizadas');
    dispararMensagensDaAutomacao(id)
        .catch(e => console.error('Erro ao disparar automação:', e.message))
        .finally(() => {
            automacaoDisparoRodando[id] = false;
            automacaoDisparoPausado[id] = false;
            automacaoDisparoGlobalAtivo = null;
            io.emit('automacoes_atualizadas');
            // Próxima da fila (se tiver) começa sozinha — mesmo padrão do broadcast manual.
            if (filaDisparosAutomacao.length > 0) {
                const proxima = filaDisparosAutomacao.shift();
                io.emit('automacoes_atualizadas');
                iniciarDisparoAutomacao(proxima.id, proxima.nome, proxima.origem);
            }
        });
}

// Depois de tentar mandar pra esse contato (nessa automação) e falhar por um
// erro DELE (não da sessão do WhatsApp) esse tanto de vezes seguidas, desiste
// e tira da fila — cada "vez" é um disparo em dia diferente, então 3 já é
// tempo suficiente pra confirmar que não é uma falha passageira de rede.
const LIMITE_FALHAS_CONSECUTIVAS_AUTOMACAO = 3;

// Disparo de verdade da automação: cada contato "em andamento" recebe UMA
// mensagem sorteada do pool (se ainda não tiver uma atribuída, sorteia agora
// e grava — assim uma tentativa que falhar tenta de novo com a MESMA
// mensagem, não sorteia outra à toa). Ao enviar com sucesso, sai da lista
// "em andamento" (conta como concluído) — não mexe em etiqueta nenhuma,
// essa continua sendo gerida só pelos robôs dedicados (Aniversariante,
// Inadimplente). Espaça os envios com o mesmo intervalo anti-bloqueio usado
// em Disparos e no restante do sistema.
async function dispararMensagensDaAutomacao(automacaoId) {
    const automacao = await db.get('SELECT * FROM automacoes WHERE id = ?', automacaoId);
    if (!automacao) return;
    const pool = await poolMensagensDaAutomacao(automacaoId);
    // ORDER BY entrou_em: fila FIFO, determinística — a tela de acompanhamento
    // usa a mesma ordem pra prever "quem é o próximo" e "horário previsto".
    const pendentes = await db.all('SELECT * FROM contato_automacao_estado WHERE automacao_id = ? ORDER BY entrou_em ASC', automacaoId);

    let primeiro = true;
    for (const estado of pendentes) {
        if (automacaoDisparoPausado[automacaoId]) {
            console.log(`⏸️ Disparo da automação #${automacaoId} pausado pelo usuário — parou antes de ${estado.telefone}, resto da fila intacto.`);
            break;
        }
        // "primeiro" precisa virar false ANTES de qualquer await — se o passo
        // de delay/sorteio de mensagem abaixo falhar (ver catch mais adiante),
        // o próximo contato da fila ainda precisa saber que não é mais o 1º.
        const ehPrimeiro = primeiro;
        primeiro = false;

        try {
            // O cálculo do delay e o sorteio/gravação da mensagem também entram
            // no try — antes ficavam FORA dele, e uma falha aqui (ex: erro
            // pontual de leitura no SQLite) derrubava a função inteira sem
            // exceção tratada, abandonando o resto da fila em silêncio: os
            // contatos seguintes ficavam sem mensagem sorteada E sem erro
            // registrado (foi exatamente o que aconteceu com a automação
            // Aniversariante: parou no meio, sem nenhum log do motivo).
            if (!ehPrimeiro) await delay(await obterProximoDelayAutomacao());

            let mensagemId = estado.mensagem_id;
            if (!mensagemId) {
                if (pool.length === 0) { io.emit('automacoes_atualizadas'); continue; } // nenhuma mensagem configurada nas etapas — nada pra mandar
                mensagemId = pool[Math.floor(Math.random() * pool.length)].id;
                await db.run('UPDATE contato_automacao_estado SET mensagem_id = ? WHERE telefone = ? AND automacao_id = ?', [mensagemId, estado.telefone, automacaoId]);
            }

            // client.sendMessage / resolverChatId (getNumberId) dependem do
            // WhatsApp Web via Puppeteer — se a página ficar num estado esquisito,
            // essas chamadas podem TRAVAR sem nunca resolver nem rejeitar (nem
            // sucesso, nem erro). Sem esse timeout, um único contato travado
            // parava a fila inteira pra sempre, silenciosamente, até reiniciar o
            // servidor (foi exatamente o que aconteceu com a automação
            // Aniversariante: 4 contatos ficaram com mensagem sorteada mas nenhum
            // foi enviado, o "disparo_ativo" ficou true pra sempre).
            await Promise.race([
                (async () => {
                    const msg = await db.get('SELECT * FROM mensagens_personalizadas WHERE id = ?', mensagemId);
                    if (!msg) return;
                    const numLimpo = estado.telefone;
                    // Canal do contato decide COMO entregar — resolverChatId/
                    // client.sendMessage são específicos do WhatsApp, então só
                    // roda esse lado pra quem é 'whatsapp' (o normal, canal
                    // default de quem já existia antes dessa coluna existir).
                    const leadRow = await db.get('SELECT canal FROM leads WHERE telefone = ?', numLimpo);
                    const canalContato = leadRow?.canal || 'whatsapp';
                    const nome = await resolverNomeContato(numLimpo);
                    const primeiroNome = (nome && nome !== numLimpo) ? nome.split(' ')[0] : '';
                    const nomeCompleto = (nome && nome !== numLimpo) ? nome : '';
                    const matricula = await resolverMatriculaContato(numLimpo);
                    const inadimplente = await db.get(
                        'SELECT * FROM pacto_inadimplentes WHERE telefone = ? OR telefone = ? OR telefone = ?',
                        [numLimpo, `${numLimpo}@c.us`, `${numLimpo}@lid`]
                    );
                    // {parcelas} e {valor} também precisam preencher pra quem está na
                    // lista "Vence Hoje" (pacto_vencem_hoje) — não só inadimplente/
                    // parcela atrasada. Sem isso, uma mensagem de campanha "Vence Hoje"
                    // que usa {valor} manda o placeholder vazio (foi o bug relatado:
                    // "Sua parcela no valor de  reais vence hoje", sem o valor).
                    const venceHoje = !inadimplente ? await db.get(
                        'SELECT * FROM pacto_vencem_hoje WHERE telefone = ? OR telefone = ? OR telefone = ?',
                        [numLimpo, `${numLimpo}@c.us`, `${numLimpo}@lid`]
                    ) : null;
                    const parcelasStr = inadimplente ? String(inadimplente.qtd_parcelas_atrasadas)
                        : venceHoje ? String(venceHoje.qtd_parcelas) : '';
                    const valorStr = inadimplente ? new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(inadimplente.valor_total_atrasado)
                        : venceHoje ? new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(venceHoje.valor_total) : '';
                    // {dias_atrasados} continua só pra inadimplente/parcela atrasada —
                    // "vence hoje" não está atrasado, não faz sentido ter dias de atraso.
                    const diasAtrasadosStr = inadimplente ? String(inadimplente.dias_atraso_mais_antiga) : '';
                    const agendamentoAF = await db.get(
                        'SELECT * FROM agenda_avaliacoes_hoje WHERE telefone = ? OR telefone = ? OR telefone = ?',
                        [numLimpo, `${numLimpo}@c.us`, `${numLimpo}@lid`]
                    );
                    const horarioStr = agendamentoAF?.horario || '';
                    const professorStr = agendamentoAF?.professor || '';
                    // {dia} resolve "hoje"/"amanhã" na hora do envio (não da varredura) —
                    // a Agenda de Avaliação traz compromissos de hoje E de amanhã na
                    // mesma janela de 24h (mesma lógica de substituirPlaceholdersPessoais).
                    const hojeYMD = moment.tz('America/Sao_Paulo').format('YYYY-MM-DD');
                    const amanhaYMD = moment.tz('America/Sao_Paulo').add(1, 'day').format('YYYY-MM-DD');
                    const diaStr = !agendamentoAF ? '' : agendamentoAF.data === hojeYMD ? 'hoje' : agendamentoAF.data === amanhaYMD ? 'amanhã' : '';
                    const linkContratoStr = PADRAO_LINK_CONTRATO.test(msg.texto || '') ? await resolverLinkContrato(numLimpo) : '';
                    const diasVencidoStr = PADRAO_DIAS_VENCIDO.test(msg.texto || '') ? await resolverDiasVencido(numLimpo) : '';
                    const texto = (msg.texto || '')
                        .replace(/\{dias_vencido\}/gi, diasVencidoStr).replace(/\[dias_vencido\]/gi, diasVencidoStr)
                        .replace(/\{link_contrato\}/gi, () => linkContratoStr).replace(/\[link_contrato\]/gi, () => linkContratoStr)
                        .replace(/\{nome\}/gi, primeiroNome).replace(/\[nome\]/gi, primeiroNome)
                        .replace(/\{nome_completo\}/gi, nomeCompleto).replace(/\[nome_completo\]/gi, nomeCompleto)
                        .replace(/\{matricula\}/gi, matricula).replace(/\[matricula\]/gi, matricula)
                        .replace(/\{parcelas\}/gi, parcelasStr).replace(/\[parcelas\]/gi, parcelasStr)
                        .replace(/\{valor\}/gi, valorStr).replace(/\[valor\]/gi, valorStr)
                        .replace(/\{dias_atrasados\}/gi, diasAtrasadosStr).replace(/\[dias_atrasados\]/gi, diasAtrasadosStr)
                        .replace(/\{horario\}/gi, horarioStr).replace(/\[horario\]/gi, horarioStr)
                        .replace(/\{professor\}/gi, professorStr).replace(/\[professor\]/gi, professorStr)
                        .replace(/\{dia\}/gi, diaStr).replace(/\[dia\]/gi, diaStr);

                    let sucesso = false;
                    if (canalContato === 'instagram') {
                        // Mídia ainda não é suportada pro Instagram nessa 1ª versão —
                        // pula a mídia, manda só o texto se tiver. Falha aqui (ex: fora
                        // da janela de 24h/7 dias da Meta) sobe pro catch de fora igual
                        // qualquer outro erro de envio.
                        if (msg.media_path && !texto) {
                            console.log(`ℹ️ Automação #${automacaoId}: mensagem só tem mídia (sem texto) e mídia ainda não é suportada pro Instagram — nada enviado pra ${numLimpo}.`);
                        } else if (texto) {
                            const { pageAccessToken } = await obterConfigInstagram();
                            const resultado = await enviarMensagemInstagram(numLimpo, texto, pageAccessToken);
                            await registrarMensagemEnviada(numLimpo, texto, nome, resultado?.message_id || null, false, 'text', null, 'instagram', true);
                            sucesso = true;
                        }
                    } else {
                        // WhatsApp (contato veio por número normal ou pela própria API
                        // Oficial): tenta a API Oficial primeiro SE essa AUTOMAÇÃO
                        // estiver marcada pra usá-la em "Roteamento por Campanha" — por
                        // automação, não por categoria da mensagem sorteada (uma
                        // automação pode ter mensagens sem categoria no pool, ex:
                        // "Falta 30/20/10", e ainda assim precisa rotear certo). Mídia
                        // nunca passa pela API Oficial (não suportada nessa 1ª versão),
                        // só o texto puro.
                        let enviadoPelaCloudApi = false;
                        if (texto && await automacaoUsaWhatsappCloud(automacaoId)) {
                            const configsEnvio = await configsEnvioCloudDaAutomacao(automacaoId);
                            for (const configWhatsappCloud of (configsEnvio.length ? configsEnvio : [await obterConfigWhatsappCloud()])) {
                            if (enviadoPelaCloudApi) break;
                            // Coexistência primeiro; se o Template dessa mensagem ainda não foi aprovado na WABA do número em CoEx, nem tenta (vai direto pra API Oficial).
                            if (configWhatsappCloud.viaCoex && msg.template_whatsapp) {
                                let nomeTemplateCoex = null;
                                try { nomeTemplateCoex = JSON.parse(msg.template_whatsapp)?.nome; } catch (_) { }
                                if (nomeTemplateCoex && !(await templateAprovadoNaCoex(nomeTemplateCoex, configWhatsappCloud))) {
                                    console.log(`ℹ️ Automação #${automacaoId}: template "${nomeTemplateCoex}" ainda não aprovado no número em Coexistência — enviando pela API Oficial.`);
                                    continue;
                                }
                            }
                            if (configWhatsappCloud.accessToken && configWhatsappCloud.phoneNumberId) {
                                if (msg.template_whatsapp) {
                                    // Mensagem tem Template aprovado vinculado — manda direto por
                                    // ele, sem tentar texto livre antes. Público frio (ex: Resgate
                                    // Ex-Aluno) sempre faria texto livre falhar ("Re-engagement
                                    // message", fora da janela de 24h da Meta) — e essa falha só
                                    // chega DEPOIS do envio (assíncrona, via webhook de status),
                                    // então nem dava pra confiar em cair pro template só quando
                                    // desse errado (mesmo motivo do fix já aplicado no Disparo
                                    // manual, ver iniciarBroadcast).
                                    try {
                                        const template = JSON.parse(msg.template_whatsapp);
                                        const valorPorPlaceholder = {
                                            nome: primeiroNome, nome_completo: nomeCompleto, matricula,
                                            parcelas: parcelasStr, valor: valorStr, dias_atrasados: diasAtrasadosStr,
                                            horario: horarioStr, professor: professorStr, dia: diaStr, link_contrato: linkContratoStr, dias_vencido: diasVencidoStr,
                                        };
                                        const parametros = template.variaveis.map(v => valorPorPlaceholder[v] ?? '');
                                        // ver comentário em templateTemHeaderImagem — só manda o parâmetro de
                                        // cabeçalho se o Template aprovado REALMENTE tiver HEADER de imagem;
                                        // media_path aqui é só "essa mensagem tem foto anexada no BotPro",
                                        // não prova nada sobre o que foi aprovado na Meta.
                                        const headerImageUrl = (msg.media_path && await templateTemHeaderImagem(template.nome, configWhatsappCloud))
                                            ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}${msg.media_path}` : null;
                                        // Botões Confirmar/Preciso remarcar levam o id do agendamento
                                        // de volta no webhook (ver tratarRespostaConfirmacaoAF).
                                        const payloadsBotoes = (template.botoes_agenda_af && agendamentoAF)
                                            ? [`af:confirmar:${agendamentoAF.appointment_id}`, `af:remarcar:${agendamentoAF.appointment_id}`] : null;
                                        const resultadoTemplate = await enviarTemplateWhatsappCloud(numLimpo, template.nome, parametros, configWhatsappCloud, headerImageUrl, payloadsBotoes);
                                        await contarEnvio(automacaoId, configWhatsappCloud.viaCoex ? 'coex' : 'api');
                                        await contarEnvio(chaveRoteamentoMensagem(msg.id), configWhatsappCloud.viaCoex ? 'coex' : 'api');
                                        await registrarMensagemEnviada(numLimpo, texto, nome, resultadoTemplate?.messages?.[0]?.id || null, false, 'text', null, 'whatsapp_cloud', true);
                                        if (configWhatsappCloud.viaCoex) await registrarRotaWhatsappCloud(numLimpo, configWhatsappCloud.phoneNumberId); // respostas/manual desse contato seguem pelo mesmo número
                                        sucesso = true;
                                        enviadoPelaCloudApi = true;
                                    } catch (e) {
                                        console.log(`ℹ️ Automação #${automacaoId}: falha via template pra ${numLimpo}${configWhatsappCloud.viaCoex ? ' pelo número em Coexistência' : ''} (${e.message}) — tentando ${configWhatsappCloud.viaCoex ? 'pela API Oficial' : 'pelo número principal'}.`);
                                    }
                                } else {
                                    try {
                                        const resultado = await enviarMensagemWhatsappCloud(numLimpo, texto, configWhatsappCloud);
                                        await contarEnvio(automacaoId, configWhatsappCloud.viaCoex ? 'coex' : 'api');
                                        await contarEnvio(chaveRoteamentoMensagem(msg.id), configWhatsappCloud.viaCoex ? 'coex' : 'api');
                                        await registrarMensagemEnviada(numLimpo, texto, nome, resultado?.messages?.[0]?.id || null, false, 'text', null, 'whatsapp_cloud', true);
                                        if (configWhatsappCloud.viaCoex) await registrarRotaWhatsappCloud(numLimpo, configWhatsappCloud.phoneNumberId);
                                        sucesso = true;
                                        enviadoPelaCloudApi = true;
                                    } catch (e) {
                                        console.log(`ℹ️ Automação #${automacaoId}: essa mensagem não tem template vinculado e o texto livre falhou pra ${numLimpo}${configWhatsappCloud.viaCoex ? ' pelo número em Coexistência' : ''} (${e.message}) — tentando ${configWhatsappCloud.viaCoex ? 'pela API Oficial' : 'pelo número principal'}.`);
                                    }
                                }
                            }
                            }
                        }
                        if (!enviadoPelaCloudApi) {
                            if (!PRINCIPAL_HABILITADO) {
                                throw new Error('Principal desabilitado — API Oficial falhou e não há fallback ativo');
                            }
                            const chatId = await resolverChatId(client, numLimpo);
                            if (msg.media_path) {
                                const mediaFullPath = path.join(__dirname, 'public', msg.media_path.replace(/^\//, ''));
                                if (fs.existsSync(mediaFullPath)) {
                                    const media = MessageMedia.fromFilePath(mediaFullPath);
                                    // waitUntilMsgSent:true — sem isso o sendMessage() resolve no eco
                                    // otimista local (antes de sair pela rede de verdade); com sessão
                                    // instável isso fazia a mesma mensagem ser gravada (e reenviada de
                                    // fato, já que o timeout/erro de rede fazia o contato voltar pra fila
                                    // pra tentar de novo) mais de uma vez — mesmo fix já aplicado no envio
                                    // manual (df28ae7) e no webhook de resumo de treino (515d56e), só
                                    // faltava aqui no disparo de automação.
                                    // Marca ANTES de tentar — ver explicação completa no webhook do Gympulse (marcarMensagemComoDoSistema).
                                    if (texto) marcarMensagemComoDoSistema(null, numLimpo, texto);
                                    const sent = await sendMessageComRetryLid(client, chatId, media, { ...(texto ? { caption: texto } : {}), waitUntilMsgSent: true });
                                    // client.sendMessage pode devolver undefined (sem lançar erro) mesmo
                                    // quando a mensagem FOI entregue de verdade — é um comportamento
                                    // conhecido do whatsapp-web.js: o envio em si acontece, só a
                                    // construção do objeto de retorno (wrapper local) que às vezes falha
                                    // por uma corrida interna da lib. Confirmado na prática: mensagem
                                    // marcada como "erro" aqui, mas o cliente recebeu normalmente. Por
                                    // isso só protege a leitura de .id (evita o crash de antes,
                                    // "Cannot read properties of undefined"), sem tratar como falha.
                                    const tipoMedia = msg.media_tipo === 'file' ? 'document' : (msg.media_tipo || 'document');
                                    await registrarMensagemEnviada(numLimpo, texto || '[mídia]', nome, idSerializado(sent), false, tipoMedia, msg.media_path, 'whatsapp', true);
                                    await contarEnvio(automacaoId, 'principal');
                                    await contarEnvio(chaveRoteamentoMensagem(msg.id), 'principal');
                                    sucesso = true;
                                } else {
                                    console.error(`Disparo automação #${automacaoId}: mídia não encontrada (${msg.media_path}) pra ${numLimpo}`);
                                }
                            } else if (texto) {
                                // waitUntilMsgSent:true — mesmo motivo do envio manual (df28ae7) e do
                                // resumo de treino (515d56e): sem isso, sessão instável podia fazer o
                                // mesmo contato receber a mensagem mais de uma vez (marcada como erro
                                // aqui por não confirmar a tempo, mas entregue de verdade, e reenviada
                                // de novo na próxima tentativa da fila).
                                // Marca ANTES de tentar — ver explicação completa no webhook do Gympulse (marcarMensagemComoDoSistema).
                                marcarMensagemComoDoSistema(null, numLimpo, texto);
                                const sent = await sendMessageComRetryLid(client, chatId, texto, { waitUntilMsgSent: true });
                                await registrarMensagemEnviada(numLimpo, texto, nome, idSerializado(sent), false, 'text', null, 'whatsapp', true);
                                await contarEnvio(automacaoId, 'principal');
                                    await contarEnvio(chaveRoteamentoMensagem(msg.id), 'principal');
                                sucesso = true;
                            }
                        }
                    }

                    if (sucesso) {
                        await db.run('DELETE FROM contato_automacao_estado WHERE telefone = ? AND automacao_id = ?', [numLimpo, automacaoId]);
                        await db.run('UPDATE automacoes SET total_concluidos = total_concluidos + 1 WHERE id = ?', automacaoId);
                        await db.run(
                            'INSERT INTO automacao_envios_log (automacao_id, telefone, nome, mensagem_nome) VALUES (?, ?, ?, ?)',
                            [automacaoId, numLimpo, nome, msg.nome]
                        );
                        // Automação da etiqueta "Agendamento AF": a partir daqui um "sim"/
                        // "não" digitado pelo aluno conta como resposta à confirmação.
                        if (agendamentoAF && automacao.etiqueta_id && automacao.etiqueta_id === await garantirEtiquetaAgendamentoAF()) {
                            await db.run('UPDATE agenda_avaliacoes_hoje SET confirmacao_enviada_em = CURRENT_TIMESTAMP WHERE appointment_id = ?', agendamentoAF.appointment_id);
                        }
                        // remove_etiqueta_ao_concluir (toggle "Ao enviar, remove a etiqueta do
                        // contato" na tela de etapas) era gravado no banco mas nunca lido em
                        // lugar nenhum — a etiqueta que disparou a automação nunca saía do
                        // contato depois do envio. No dia seguinte a Programação reimportava
                        // (importarContatosParaAutomacao) o mesmo contato pra fila só porque
                        // ele ainda tinha a etiqueta, reenviando a mesma mensagem (bug
                        // relatado: Resgate Ex-Alunos mandando pro mesmo contato dois dias seguidos).
                        if (automacao.remove_etiqueta_ao_concluir && automacao.etiqueta_id) {
                            await removerEtiquetaContato(numLimpo, automacao.etiqueta_id);
                        }
                    }
                })(),
                new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout de 45s — provável travamento no WhatsApp Web/Puppeteer')), 45000))
            ]);
        } catch (e) {
            console.error(`Erro ao disparar mensagem da automação #${automacaoId} pra ${estado.telefone}:`, e.message);
            // Mesmo gatilho de recuperação do envio manual (ver rota /enviar) —
            // "Timeout de 45s" (Promise.race acima) e timeout de protocolo são
            // sinal de Chrome travado de verdade, não falha pontual daquele
            // contato. Sem isso, uma automação inteira passava por todos os
            // contatos falhando um a um até o watchdog passivo (até 90min)
            // notar sozinho — foi exatamente o padrão visto na automação #14.
            // "Principal desabilitado" (ver PRINCIPAL_HABILITADO) entra no mesmo
            // grupo por analogia: também não é culpa do contato, é limitação
            // temporária do sistema — sem isso, contava como falha dele e podia
            // esgotar LIMITE_FALHAS_CONSECUTIVAS_AUTOMACAO e sair da fila à toa.
            const erroDeSessao = e.message.includes('Timeout de 45s') || e.message.includes('timed out') || e.message.includes('Protocol error') || e.message.includes('Principal desabilitado');
            if (!restartInProgress && erroDeSessao) {
                reiniciarClienteAposFalha('travamento_disparo_automacao', e.message);
            }
            // Log permanente, independente da fila — contato_automacao_estado.ultimo_erro
            // é apagado assim que o contato sai da fila (reenvio deu certo, automação
            // pausada, etiqueta removida), o que fazia o Relatório de Erros zerar sozinho
            // sem ninguém marcar "Corrigido". Esse log só é limpo pelo próprio Relatório.
            await db.run(
                'INSERT INTO automacao_envios_erros_log (automacao_id, telefone, erro) VALUES (?, ?, ?)',
                [automacaoId, estado.telefone, e.message]
            );
            if (erroDeSessao) {
                // Travamento de sessão não é culpa desse contato específico — não
                // conta pra desistência dele, só registra o erro (já feito acima).
                await db.run(
                    'UPDATE contato_automacao_estado SET ultimo_erro = ?, ultimo_erro_em = CURRENT_TIMESTAMP WHERE telefone = ? AND automacao_id = ?',
                    [e.message, estado.telefone, automacaoId]
                );
            } else {
                // Erro do PRÓPRIO contato (número sem WhatsApp, Lid sumido etc.) —
                // esse sim é permanente na prática, então conta: depois de
                // LIMITE_FALHAS_CONSECUTIVAS_AUTOMACAO tentativas em dias diferentes,
                // desiste e tira da fila em vez de tentar pra sempre. O erro já foi
                // logado acima, então continua visível/corrigível no Relatório de Erros.
                const atual = await db.get(
                    'SELECT falhas_consecutivas FROM contato_automacao_estado WHERE telefone = ? AND automacao_id = ?',
                    [estado.telefone, automacaoId]
                );
                const falhas = (atual?.falhas_consecutivas || 0) + 1;
                if (falhas >= LIMITE_FALHAS_CONSECUTIVAS_AUTOMACAO) {
                    await db.run('DELETE FROM contato_automacao_estado WHERE telefone = ? AND automacao_id = ?', [estado.telefone, automacaoId]);
                    console.log(`⛔ Automação #${automacaoId}: desistiu de ${estado.telefone} após ${falhas} falha(s) seguida(s) (${e.message}) — segue visível no Relatório de Erros.`);
                } else {
                    await db.run(
                        'UPDATE contato_automacao_estado SET ultimo_erro = ?, ultimo_erro_em = CURRENT_TIMESTAMP, falhas_consecutivas = ? WHERE telefone = ? AND automacao_id = ?',
                        [e.message, falhas, estado.telefone, automacaoId]
                    );
                }
            }
        }
        io.emit('automacoes_atualizadas');
    }
}

// Resolve o VALOR de um único placeholder reaproveitando
// substituirPlaceholdersPessoais (todos os lookups de inadimplente/vence
// hoje/agendamento já vivem lá) — pede só "{chave}" sozinho e usa o
// resultado, em vez de duplicar cada SELECT aqui de novo.
async function resolverValorPlaceholder(chave, telefone) {
    return substituirPlaceholdersPessoais(`{${chave}}`, telefone);
}

// Reenvia UMA mensagem pra UM telefone — mesma decisão de canal (API Oficial
// com template/texto livre, ou WhatsApp Web) que dispararMensagensDaAutomacao
// e o Disparo manual já usam, só que fora da fila com estado (usado pelo
// reenvio de falhas em massa, ver reenviarTodasAsFalhas). Lança erro pra
// quem chama decidir o que fazer (contar como falha de novo, não reinserir
// na fila, etc.) — nunca decide isso sozinha. `usaApi` já vem resolvido de
// quem chama (automacaoUsaWhatsappCloud pra falha de automação,
// campanhaUsaWhatsappCloud pra falha de disparo manual) — não recalcula aqui
// pra não divergir da decisão que já classificou o item em itensApi/itensWeb.
async function reenviarMensagemParaTelefone(telefone, msgRow, usaApi) {
    const textoFinal = await substituirPlaceholdersPessoais(msgRow.texto, telefone);
    const nome = await resolverNomeContato(telefone);
    if (usaApi) {
        const configWhatsappCloud = await obterConfigWhatsappCloud();
        if (!configWhatsappCloud.accessToken || !configWhatsappCloud.phoneNumberId) throw new Error('WhatsApp Business API não configurado.');
        if (msgRow.template_whatsapp) {
            const template = JSON.parse(msgRow.template_whatsapp);
            const parametros = [];
            for (const chave of template.variaveis || []) parametros.push(await resolverValorPlaceholder(chave, telefone));
            // ver comentário em templateTemHeaderImagem — só manda o cabeçalho se
            // o Template aprovado realmente tiver um.
            const headerImageUrl = (msgRow.media_path && await templateTemHeaderImagem(template.nome, configWhatsappCloud))
                ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}${msgRow.media_path}` : null;
            const resultado = await enviarTemplateWhatsappCloud(telefone, template.nome, parametros, configWhatsappCloud, headerImageUrl);
            await registrarMensagemEnviada(telefone, textoFinal, nome, resultado?.messages?.[0]?.id || null, false, 'text', null, 'whatsapp_cloud', true);
        } else {
            const resultado = await enviarMensagemWhatsappCloud(telefone, textoFinal, configWhatsappCloud);
            await registrarMensagemEnviada(telefone, textoFinal, nome, resultado?.messages?.[0]?.id || null, false, 'text', null, 'whatsapp_cloud', true);
        }
    } else {
        if (!isConnected) throw new Error('WhatsApp Web não está conectado.');
        const chatId = await resolverChatId(client, telefone);
        marcarMensagemComoDoSistema(null, telefone, textoFinal);
        if (msgRow.media_path) {
            const mediaFullPath = path.join(__dirname, 'public', msgRow.media_path.replace(/^\//, ''));
            if (fs.existsSync(mediaFullPath)) {
                const media = MessageMedia.fromFilePath(mediaFullPath);
                const sent = await sendMessageComRetryLid(client, chatId, media, { ...(textoFinal ? { caption: textoFinal } : {}), waitUntilMsgSent: true });
                const tipoMedia = msgRow.media_tipo === 'file' ? 'document' : (msgRow.media_tipo || 'document');
                await registrarMensagemEnviada(telefone, textoFinal || '[mídia]', nome, idSerializado(sent), false, tipoMedia, msgRow.media_path, 'whatsapp', true);
                return;
            }
        }
        const sent = await sendMessageComRetryLid(client, chatId, textoFinal, { waitUntilMsgSent: true });
        await registrarMensagemEnviada(telefone, textoFinal, nome, idSerializado(sent), false, 'text', null, 'whatsapp', true);
    }
}

// Reenvia SÓ quem ainda está de fato pendente — pedido do usuário (27/08)
// depois de descobrir que o header de imagem do resgate_exalunos vinha
// derrubando a campanha inteira pra WhatsApp Web sem ninguém perceber.
// Canal decide a estratégia: API Oficial aguenta concorrência numa boa (é a
// API oficial da Meta, sem risco de banimento por rajada) — manda tudo em
// PARALELO. WhatsApp Web já se provou frágil a rajada hoje (LOGOUT em
// cascata, sessão fantasma) — manda um de cada vez, 30s de intervalo.
//
// Automação: só entra quem AINDA está em contato_automacao_estado pra
// aquela automação — automacao_envios_erros_log é log permanente e nunca
// limpa sozinho, cheio de gente que já foi resolvida por uma tentativa
// automática POSTERIOR à falha registrada. Reenviar geral duplicaria
// mensagem real pra quem já recebeu. Sucesso aqui replica o mesmo efeito de
// dispararMensagensDaAutomacao (sai da fila, conta como concluído).
//
// Disparo manual: não tem fila/estado (é um envio único, sem retry
// automático) — a mensagem original não fica salva na tabela de log, só a
// "descricao" (nome da Mensagem Personalizada usada, quando uma foi
// selecionada). Só dá pra reenviar quem bate com um nome reconhecível; quem
// usou texto livre digitado na hora fica de fora (não tem como recuperar o
// texto exato) — entra em "pulados".
async function reenviarTodasAsFalhas() {
    const resultado = { api: { total: 0, sucesso: 0, falha: 0 }, web: { total: 0, sucesso: 0, falha: 0 }, pulados: 0 };
    const itensApi = [];
    const itensWeb = [];

    // --- falhas de AUTOMAÇÃO ainda pendentes de verdade ---
    const falhasAuto = await db.all(`
        SELECT DISTINCT l.automacao_id, l.telefone
        FROM automacao_envios_erros_log l
        INNER JOIN contato_automacao_estado c ON c.automacao_id = l.automacao_id AND c.telefone = l.telefone
    `);
    const poolCache = new Map();
    for (const f of falhasAuto) {
        if (!poolCache.has(f.automacao_id)) poolCache.set(f.automacao_id, await poolMensagensDaAutomacao(f.automacao_id));
        const pool = poolCache.get(f.automacao_id);
        if (pool.length === 0) { resultado.pulados++; continue; }
        const msgRow = pool[0]; // mesmo template pra qualquer mensagem do pool dessa automação
        const usaApi = await automacaoUsaWhatsappCloud(f.automacao_id);
        const item = {
            telefone: f.telefone, msgRow, usaApi,
            aoSucesso: async () => {
                await db.run('DELETE FROM contato_automacao_estado WHERE telefone = ? AND automacao_id = ?', [f.telefone, f.automacao_id]);
                await db.run('UPDATE automacoes SET total_concluidos = total_concluidos + 1 WHERE id = ?', f.automacao_id);
                await contarEnvio(f.automacao_id, usaApi ? 'api' : 'principal');
                await contarEnvio(chaveRoteamentoMensagem(msgRow.id), usaApi ? 'api' : 'principal');
            },
        };
        (usaApi ? itensApi : itensWeb).push(item);
    }

    // --- falhas de DISPARO manual recuperáveis pelo nome da mensagem ---
    const falhasDisparo = await db.all(`SELECT DISTINCT telefone, descricao FROM disparo_envios_log WHERE sucesso = 0`);
    const msgPorNomeCache = new Map();
    for (const f of falhasDisparo) {
        if (!f.descricao) { resultado.pulados++; continue; }
        if (!msgPorNomeCache.has(f.descricao)) msgPorNomeCache.set(f.descricao, await db.get('SELECT * FROM mensagens_personalizadas WHERE nome = ?', f.descricao));
        const msgRow = msgPorNomeCache.get(f.descricao);
        if (!msgRow) { resultado.pulados++; continue; }
        const usaApi = await campanhaUsaWhatsappCloud(msgRow.categoria);
        const item = { telefone: f.telefone, msgRow, usaApi, aoSucesso: null, contarMensagemId: msgRow.id };
        (usaApi ? itensApi : itensWeb).push(item);
    }

    resultado.api.total = itensApi.length;
    resultado.web.total = itensWeb.length;
    console.log(`📤 Reenvio de falhas iniciado: ${itensApi.length} via API Oficial (em paralelo), ${itensWeb.length} via WhatsApp Web (30s de intervalo entre cada), ${resultado.pulados} pulados (sem mensagem original recuperável).`);
    io.emit('reenvio_falhas_iniciado', resultado);

    async function processarItem(item) {
        await reenviarMensagemParaTelefone(item.telefone, item.msgRow, item.usaApi);
        if (item.aoSucesso) await item.aoSucesso();
        if (item.contarMensagemId) await contarEnvio(chaveRoteamentoMensagem(item.contarMensagemId), item.usaApi ? 'api' : 'principal');
    }

    await Promise.allSettled(itensApi.map(item =>
        processarItem(item)
            .then(() => { resultado.api.sucesso++; })
            .catch(e => { resultado.api.falha++; console.error(`Erro ao reenviar (API) pra ${item.telefone}:`, e.message); })
    ));

    for (const item of itensWeb) {
        try {
            await processarItem(item);
            resultado.web.sucesso++;
        } catch (e) {
            resultado.web.falha++;
            console.error(`Erro ao reenviar (WhatsApp Web) pra ${item.telefone}:`, e.message);
        }
        await delay(30000);
    }

    console.log(`✅ Reenvio de falhas concluído: API ${resultado.api.sucesso}/${resultado.api.total} ok, WhatsApp Web ${resultado.web.sucesso}/${resultado.web.total} ok, ${resultado.pulados} pulados.`);
    io.emit('reenvio_falhas_concluido', resultado);
    return resultado;
}

app.post('/api/reenviar-falhas', async (req, res) => {
    res.json({ success: true, iniciado: true });
    reenviarTodasAsFalhas().catch(e => console.error('Erro no reenvio de falhas:', e.message));
});

// Roda periodicamente: busca contatos cuja etapa atual já venceu (dias
// passaram) e avança pra próxima etapa da automação.
async function processarAutomacoesPendentes() {
    if (!db) return;
    try {
        const pendentes = await db.all(
            'SELECT * FROM contato_automacao_estado WHERE proxima_execucao_em IS NOT NULL AND proxima_execucao_em <= ?',
            new Date().toISOString()
        );
        // Se muitos contatos vencerem a etapa ao mesmo tempo (ex: todos entraram no
        // mesmo dia), manda um de cada vez com um respiro entre eles — evita um
        // estouro de mensagens simultâneas (risco de bloqueio no WhatsApp).
        let primeiro = true;
        for (const estado of pendentes) {
            if (!primeiro) await delay(await obterProximoDelayAutomacao());
            primeiro = false;
            const automacao = await db.get('SELECT * FROM automacoes WHERE id = ?', estado.automacao_id);
            if (!automacao || !automacao.ativo) {
                await db.run('DELETE FROM contato_automacao_estado WHERE telefone = ? AND automacao_id = ?', [estado.telefone, estado.automacao_id]);
                continue;
            }
            // Etiqueta removida manualmente no meio do caminho — cancela a automação.
            const aindaTemEtiqueta = await db.get(
                'SELECT 1 FROM contato_etiquetas WHERE telefone = ? AND etiqueta_id = ?',
                [estado.telefone, automacao.etiqueta_id]
            );
            if (!aindaTemEtiqueta) {
                await db.run('DELETE FROM contato_automacao_estado WHERE telefone = ? AND automacao_id = ?', [estado.telefone, estado.automacao_id]);
                continue;
            }
            const proximaEtapa = await db.get('SELECT * FROM automacao_etapas WHERE automacao_id = ? AND ordem = ?', [automacao.id, estado.etapa_atual + 1]);
            if (!proximaEtapa) {
                await db.run('DELETE FROM contato_automacao_estado WHERE telefone = ? AND automacao_id = ?', [estado.telefone, estado.automacao_id]);
                continue;
            }
            // Um erro num contato não pode travar o lote inteiro — os demais ficariam
            // esperando mais 30min à toa por causa de um só que deu problema.
            try {
                await executarEtapaAutomacao(estado.telefone, automacao, proximaEtapa);
            } catch (e) {
                console.error(`Erro ao processar etapa de ${estado.telefone} na automação #${automacao.id}:`, e.message);
            }
        }
    } catch (e) {
        console.error('Erro ao processar automações pendentes:', e.message);
    }
}
setInterval(processarAutomacoesPendentes, 30 * 60 * 1000); // checa a cada 30 minutos
// Também roda logo depois de subir — cada deploy reinicia o processo e some
// com a contagem do setInterval, então sem isso um contato que já venceu a
// etapa fica esperando até 30min a mais só porque o servidor reiniciou.
setTimeout(processarAutomacoesPendentes, 60 * 1000);

// Força uma checada imediata (fora da espera de 30min) — útil pra testar sem
// precisar esperar, e como válvula de escape se o servidor reiniciar bastante.
app.post('/api/automacoes/processar-agora', async (req, res) => {
    try {
        await processarAutomacoesPendentes();
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/automacoes', async (req, res) => {
    // total_concluidos é histórico (desde sempre) — "concluídos" na tela de
    // Disparos precisa ser SÓ do dia de hoje (horário de Brasília, UTC-3), não
    // acumulado, senão o card mostra "100" pra sempre mesmo que nada tenha sido
    // enviado hoje. Vem de automacao_envios_log (tem timestamp por envio).
    const automacoes = await db.all(`
        SELECT a.*, e.nome AS etiqueta_nome, e.cor AS etiqueta_cor,
               (SELECT COUNT(*) FROM automacao_etapas WHERE automacao_id = a.id) AS total_etapas,
               (SELECT COUNT(*) FROM contato_automacao_estado WHERE automacao_id = a.id) AS total_ativos,
               (SELECT COUNT(*) FROM automacao_envios_log
                  WHERE automacao_id = a.id
                    AND date(enviado_em, '-3 hours') = date('now', '-3 hours')) AS concluidos_hoje
        FROM automacoes a
        LEFT JOIN etiquetas e ON e.id = a.etiqueta_id
        ORDER BY a.criado_em DESC
    `);
    // disparo_ativo vem do estado em memória (automacaoDisparoRodando), não do
    // banco — é o mesmo flag que /progresso usa, só que aqui pra TODAS de uma
    // vez, pra dar pra filtrar "só disparando agora" na lista sem uma chamada
    // por automação.
    automacoes.forEach(a => {
        a.disparo_ativo = !!automacaoDisparoRodando[a.id];
        a.disparo_na_fila = filaDisparosAutomacao.some(j => j.id === a.id);
    });
    res.json(automacoes);
});

// =====================================
// MENSAGENS PERSONALIZADAS — aniversário automático
// =====================================
app.get('/api/mensagens-personalizadas', async (req, res) => {
    const { categoria } = req.query;
    const mensagens = categoria
        ? await db.all('SELECT * FROM mensagens_personalizadas WHERE categoria = ? ORDER BY ordem ASC, criado_em DESC', categoria)
        : await db.all('SELECT * FROM mensagens_personalizadas ORDER BY ordem ASC, criado_em DESC');
    res.json(mensagens);
});

// Reordenação da tela de Mensagens — recebe os ids na ordem nova. Pode ser só
// um pedaço da lista (filtro por campanha): redistribui entre eles as posições
// que esse pedaço já ocupava, sem mexer na posição das outras mensagens.
// Fica antes do PUT /:id pra "ordem" não ser lido como id.
app.put('/api/mensagens-personalizadas/ordem', async (req, res) => {
    const ids = Array.isArray(req.body.ids) ? req.body.ids.map(Number).filter(Number.isInteger) : [];
    if (ids.length === 0) return res.status(400).json({ error: 'Nenhuma mensagem pra ordenar.' });
    try {
        const linhas = await db.all(`SELECT id, ordem FROM mensagens_personalizadas WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
        if (linhas.length !== ids.length) return res.status(400).json({ error: 'A lista mudou enquanto você ordenava — recarregue a tela.' });
        const posicoes = linhas.map(l => l.ordem).sort((a, b) => a - b);
        for (let i = 0; i < ids.length; i++) {
            await db.run('UPDATE mensagens_personalizadas SET ordem = ? WHERE id = ?', [posicoes[i], ids[i]]);
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/mensagens-personalizadas', async (req, res) => {
    const { nome, texto, media_path, media_tipo, categoria } = req.body;
    if (!nome || !nome.trim()) return res.status(400).json({ error: 'Nome é obrigatório.' });
    if (!texto || !texto.trim()) return res.status(400).json({ error: 'Mensagem é obrigatória.' });
    try {
        // Mensagem nova entra no topo da lista (como já era antes de existir
        // ordem manual) — daí o operador arrasta pra onde quiser.
        const result = await db.run(
            `INSERT INTO mensagens_personalizadas (nome, texto, media_path, media_tipo, categoria, ordem)
             VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(MIN(ordem), 0) - 1 FROM mensagens_personalizadas))`,
            [nome.trim(), texto.trim(), media_path || null, media_tipo || null, categoria || null]
        );
        // Padrão adotado em 27/08: toda Mensagem Personalizada nova já entra
        // na fila de aprovação da Meta sozinha (sem mídia — ver comentário em
        // submeterMensagemParaAprovacaoMeta). Best-effort: se falhar (API não
        // configurada, rate limit, etc.) a mensagem continua criada normal,
        // só sem template ainda — sincronizarTemplatesAprovados tenta nunca
        // mais até aprovar, e dá pra reenviar depois se precisar.
        submeterMensagemParaAprovacaoMeta({ id: result.lastID, nome: nome.trim(), texto: texto.trim(), categoria: categoria || null, media_path: media_path || null });
        res.json({ success: true, id: result.lastID });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/mensagens-personalizadas/:id', async (req, res) => {
    const { id } = req.params;
    const { nome, texto, media_path, media_tipo, categoria } = req.body;
    if (!nome || !nome.trim()) return res.status(400).json({ error: 'Nome é obrigatório.' });
    if (!texto || !texto.trim()) return res.status(400).json({ error: 'Mensagem é obrigatória.' });
    try {
        // Nome já foi usado pra submeter um template (template_submetido_nome)
        // e a Meta ainda não aprovou (template_whatsapp ainda NULL) — trocar o
        // nome agora quebraria sincronizarTemplatesAprovados (ela ia procurar
        // pelo nome novo, que a Meta nunca recebeu). Texto/mídia/categoria
        // continuam editáveis à vontade, só o nome fica travado até aprovar.
        const atual = await db.get('SELECT nome, template_whatsapp, template_submetido_nome FROM mensagens_personalizadas WHERE id = ?', id);
        if (!atual) return res.status(404).json({ error: 'Mensagem não encontrada.' });
        const pendente = !!atual.template_submetido_nome && !atual.template_whatsapp;
        if (pendente && nome.trim() !== atual.nome) {
            return res.status(400).json({ error: 'O nome não pode ser alterado enquanto o template dessa mensagem ainda está aguardando aprovação da Meta — o texto pode ser editado normalmente.' });
        }
        const result = await db.run(
            'UPDATE mensagens_personalizadas SET nome = ?, texto = ?, media_path = ?, media_tipo = ?, categoria = ? WHERE id = ?',
            [nome.trim(), texto.trim(), media_path || null, media_tipo || null, categoria || null, id]
        );
        if (result.changes === 0) return res.status(404).json({ error: 'Mensagem não encontrada.' });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/mensagens-personalizadas/:id', async (req, res) => {
    const { id } = req.params;
    try {
        await db.run('DELETE FROM mensagens_personalizadas WHERE id = ?', id);
        await db.run('DELETE FROM mensagem_personalizada_enviada WHERE mensagem_id = ?', id);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Etiqueta "Aniversariante" — aplicada sozinha em quem faz aniversário hoje,
// removida sozinha assim que o dia vira (mesmo ciclo que dispara as mensagens
// de aniversário). Fica disponível pra filtrar Contatos ou disparar outras
// Automações vinculadas a ela.
const NOME_ETIQUETA_ANIVERSARIANTE = 'Aniversariante';

async function garantirEtiquetaAniversariante() {
    const existente = await db.get('SELECT id FROM etiquetas WHERE LOWER(nome) = LOWER(?)', NOME_ETIQUETA_ANIVERSARIANTE);
    if (existente) return existente.id;
    const result = await db.run('INSERT INTO etiquetas (nome, cor) VALUES (?, ?)', [NOME_ETIQUETA_ANIVERSARIANTE, '#EC4899']);
    return result.lastID;
}

async function processarEtiquetaAniversariantes() {
    if (!db) return;
    try {
        const etiquetaId = await garantirEtiquetaAniversariante();
        const hojeMD = moment.tz('America/Sao_Paulo').format('MM-DD');

        const aniversariantesHoje = await db.all(
            `SELECT telefone FROM leads WHERE data_nascimento IS NOT NULL AND strftime('%m-%d', data_nascimento) = ?`,
            hojeMD
        );
        // Respiro entre cada contato — não muda o envio (que agora só sai via
        // "Importar Lista" + "Disparar Mensagens"), mas evita um lote grande de
        // escritas simultâneas quando várias pessoas fazem aniversário no mesmo dia.
        let primeiro = true;
        for (const lead of aniversariantesHoje) {
            const numLimpo = lead.telefone.replace('@c.us', '').replace('@lid', '');
            const jaTem = await db.get('SELECT 1 FROM contato_etiquetas WHERE telefone = ? AND etiqueta_id = ?', [numLimpo, etiquetaId]);
            if (jaTem) continue;
            if (!primeiro) await delay(await obterProximoDelayAutomacao());
            primeiro = false;
            try {
                await aplicarEtiquetaContato(numLimpo, etiquetaId);
            } catch (e) {
                console.error(`Erro ao etiquetar aniversariante ${numLimpo}:`, e.message);
            }
        }

        // Some com a etiqueta de quem a tem mas não faz aniversário hoje — o dia virou.
        const comEtiqueta = await db.all('SELECT telefone FROM contato_etiquetas WHERE etiqueta_id = ?', etiquetaId);
        for (const c of comEtiqueta) {
            const lead = await db.get(
                'SELECT data_nascimento FROM leads WHERE telefone = ? OR telefone = ? OR telefone = ?',
                [c.telefone, `${c.telefone}@c.us`, `${c.telefone}@lid`]
            );
            const aniversarioHoje = lead?.data_nascimento && String(lead.data_nascimento).slice(5, 10) === hojeMD;
            if (!aniversarioHoje) await removerEtiquetaContato(c.telefone, etiquetaId);
        }
    } catch (e) {
        console.error('Erro ao processar etiqueta de aniversariantes:', e.message);
    }
}

// "Mensagens Personalizadas" é só uma biblioteca de conteúdo — quem manda de
// verdade é a Automação (campo "Adicionar Mensagem" na etapa, puxando daqui).
// Esse ciclo só cuida de etiquetar/desetiquetar aniversariantes; nada aqui
// envia mensagem diretamente.
setInterval(processarEtiquetaAniversariantes, 30 * 60 * 1000);
setTimeout(processarEtiquetaAniversariantes, 90 * 1000);

app.post('/api/mensagens-personalizadas/processar-agora', async (req, res) => {
    try {
        await processarEtiquetaAniversariantes();
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/automacoes', async (req, res) => {
    const { nome, etiqueta_id, horario_inicio, horario_fim } = req.body;
    if (!nome || !nome.trim()) return res.status(400).json({ error: 'Nome é obrigatório.' });
    if (!etiqueta_id) return res.status(400).json({ error: 'Selecione uma etiqueta.' });
    try {
        const result = await db.run(
            'INSERT INTO automacoes (nome, etiqueta_id, horario_inicio, horario_fim) VALUES (?, ?, ?, ?)',
            [nome.trim(), etiqueta_id, horario_inicio || null, horario_fim || null]
        );
        const nova = await db.get('SELECT a.*, e.nome AS etiqueta_nome, e.cor AS etiqueta_cor, 0 AS total_etapas, 0 AS total_ativos FROM automacoes a LEFT JOIN etiquetas e ON e.id = a.etiqueta_id WHERE a.id = ?', result.lastID);
        io.emit('automacoes_atualizadas');
        res.json(nova);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/automacoes/:id', async (req, res) => {
    const { id } = req.params;
    const { nome, etiqueta_id, ativo, horario_inicio, horario_fim, remove_etiqueta_ao_concluir } = req.body;
    // Update parcial: só mexe no campo que veio no body — assim o toggle "Ativa"
    // (que só manda { ativo }) não apaga a janela de horário configurada, e vice-versa.
    const sets = [];
    const params = [];
    if (nome !== undefined) { sets.push('nome = ?'); params.push(nome.trim()); }
    if (etiqueta_id !== undefined) { sets.push('etiqueta_id = ?'); params.push(etiqueta_id); }
    if (ativo !== undefined) { sets.push('ativo = ?'); params.push(ativo ? 1 : 0); }
    if (horario_inicio !== undefined) { sets.push('horario_inicio = ?'); params.push(horario_inicio || null); }
    if (horario_fim !== undefined) { sets.push('horario_fim = ?'); params.push(horario_fim || null); }
    if (remove_etiqueta_ao_concluir !== undefined) { sets.push('remove_etiqueta_ao_concluir = ?'); params.push(remove_etiqueta_ao_concluir ? 1 : 0); }
    if (sets.length === 0) return res.json({ success: true });
    try {
        params.push(id);
        await db.run(`UPDATE automacoes SET ${sets.join(', ')} WHERE id = ?`, params);
        io.emit('automacoes_atualizadas');
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/automacoes/:id', async (req, res) => {
    const { id } = req.params;
    await db.run('DELETE FROM contato_automacao_estado WHERE automacao_id = ?', id);
    await db.run('DELETE FROM automacao_etapas WHERE automacao_id = ?', id);
    await db.run('DELETE FROM automacoes WHERE id = ?', id);
    io.emit('automacoes_atualizadas');
    res.json({ success: true });
});

app.get('/api/automacoes/:id/etapas', async (req, res) => {
    const { id } = req.params;
    const etapas = await db.all('SELECT * FROM automacao_etapas WHERE automacao_id = ? ORDER BY ordem ASC', id);
    for (const etapa of etapas) {
        etapa.grupo_etiquetas = (await db.all('SELECT etiqueta_id FROM automacao_etapa_grupos WHERE etapa_id = ?', etapa.id)).map(r => r.etiqueta_id);
        etapa.mensagens = (await db.all('SELECT mensagem_id FROM automacao_etapa_mensagens WHERE etapa_id = ?', etapa.id)).map(r => r.mensagem_id);
    }
    res.json(etapas);
});

// Automação aqui só organiza contatos por etiqueta — não manda mensagem
// nenhuma (isso é papel de Disparos). "Importar" sincroniza a fila com quem
// tem a etiqueta AGORA: quem perdeu a etiqueta desde a última importação sai
// da fila (não faz sentido continuar numa automação de cobrança quem já
// pagou, por exemplo), e quem ganhou a etiqueta entra. A fila vira sempre um
// espelho exato de "quem tem essa etiqueta neste momento" — nunca acumula
// gente que não devia mais estar lá.
async function importarContatosParaAutomacao(automacaoId) {
    const automacao = await db.get('SELECT * FROM automacoes WHERE id = ?', automacaoId);
    if (!automacao) return { importados: 0, removidos: 0 };
    const contatos = await db.all('SELECT telefone FROM contato_etiquetas WHERE etiqueta_id = ?', automacao.etiqueta_id);
    const telefonesAtuais = contatos.map(c => c.telefone);

    const naFila = await db.all('SELECT telefone FROM contato_automacao_estado WHERE automacao_id = ?', automacaoId);
    let removidos = 0;
    for (const f of naFila) {
        if (!telefonesAtuais.includes(f.telefone)) {
            await db.run('DELETE FROM contato_automacao_estado WHERE telefone = ? AND automacao_id = ?', [f.telefone, automacaoId]);
            removidos++;
        }
    }

    // Importar Lista roda de novo várias vezes no mesmo dia (clique manual +
    // Programação de 5 em 5 min) — pra automação cuja etiqueta fica o dia
    // INTEIRO no contato (ex: Agendamento AF, que só sai quando a avaliação
    // deixa de estar na agenda de HOJE), um contato já enviado com sucesso
    // ainda "qualifica" (tem a etiqueta) e voltava pra fila sozinho a cada
    // reimportação, tomando uma segunda mensagem idêntica no mesmo dia. Antes
    // de readicionar, confere se já não foi enviado por essa automação hoje.
    const hojeInicio = moment.tz('America/Sao_Paulo').startOf('day').utc().format('YYYY-MM-DD HH:mm:ss');
    const hojeFim = moment.tz('America/Sao_Paulo').endOf('day').utc().format('YYYY-MM-DD HH:mm:ss');

    let importados = 0;
    for (const c of contatos) {
        const jaMatriculado = await db.get(
            'SELECT 1 FROM contato_automacao_estado WHERE telefone = ? AND automacao_id = ?',
            [c.telefone, automacaoId]
        );
        if (jaMatriculado) continue;
        const jaEnviadoHoje = await db.get(
            'SELECT 1 FROM automacao_envios_log WHERE automacao_id = ? AND telefone = ? AND enviado_em BETWEEN ? AND ?',
            [automacaoId, c.telefone, hojeInicio, hojeFim]
        );
        if (jaEnviadoHoje) continue;
        await db.run(
            `INSERT INTO contato_automacao_estado (telefone, automacao_id, etapa_atual, entrou_em, proxima_execucao_em)
             VALUES (?, ?, 0, CURRENT_TIMESTAMP, NULL)`,
            [c.telefone, automacaoId]
        );
        importados++;
    }
    return { importados, removidos };
}

app.post('/api/automacoes/:id/importar-contatos', async (req, res) => {
    const { id } = req.params;
    try {
        const resultado = await importarContatosParaAutomacao(id);
        io.emit('automacoes_atualizadas');
        res.json({ success: true, ...resultado });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Valida as mesmas guardas de sempre (WhatsApp conectado, automação ativa,
// dentro do horário configurado, sem outro disparo já rodando pra ela) e, se
// tudo certo, inicia o envio em background — usado tanto pelo disparo manual
// (POST /api/automacoes/:id/disparar) quanto pelo scheduler de Programação
// (checarProgramacoes). `origem` é só pro log, pra saber quem pediu.
async function dispararAutomacaoComGuardas(id, origem = 'manual') {
    id = Number(id);
    if (automacaoDisparoRodando[id] || filaDisparosAutomacao.some(j => j.id === id)) {
        return { ok: false, error: 'Já tem um disparo rodando (ou na fila) pra essa automação.' };
    }
    // Só exige o Principal conectado se essa automação NÃO estiver roteada pra
    // API Oficial em "Roteamento por Campanha" — quem já manda 100% pela API
    // Oficial só usa o Principal como rede de segurança POR CONTATO (ver
    // enviadoPelaCloudApi em dispararMensagensDaAutomacao), não precisa dele
    // de pé só pra COMEÇAR. Incidente real (04/09): o Principal caiu (preso em
    // loop de QR Code) e travou a tarde inteira até automação com Template
    // aprovado e roteamento 100% API Oficial — nenhuma sequer tentava, porque
    // esse guard vinha ANTES de checar o roteamento.
    if (!isConnected && !(await automacaoUsaWhatsappCloud(id))) {
        return { ok: false, error: 'WhatsApp não está conectado.' };
    }
    const automacao = await db.get('SELECT * FROM automacoes WHERE id = ?', id);
    if (!automacao) return { ok: false, error: 'Automação não encontrada.' };
    if (!automacao.ativo) return { ok: false, error: 'Essa automação está pausada — ative-a antes de disparar.' };
    if (!dentroDoHorarioAutomacao(automacao)) {
        return { ok: false, error: `Fora do horário configurado pra essa automação (${automacao.horario_inicio}–${automacao.horario_fim}).` };
    }
    // Outra automação (ID diferente) já está disparando agora — entra na fila
    // em vez de começar junto e intercalar tipos de mensagem pro mesmo pool.
    if (automacaoDisparoGlobalAtivo !== null) {
        filaDisparosAutomacao.push({ id, nome: automacao.nome, origem });
        console.log(`⏳ Disparo da automação #${id} (${automacao.nome}) enfileirado — automação #${automacaoDisparoGlobalAtivo} ainda disparando.`);
        io.emit('automacoes_atualizadas');
        return { ok: true, queued: true };
    }
    iniciarDisparoAutomacao(id, automacao.nome, origem);
    return { ok: true };
}

// Sinal cooperativo pro disparo em andamento parar antes do próximo contato —
// não cancela o envio que já está no meio (ver dispararMensagensDaAutomacao),
// só impede de começar o próximo. Fila continua intacta pra retomar depois.
app.post('/api/automacoes/:id/pausar', async (req, res) => {
    const { id } = req.params;
    if (!automacaoDisparoRodando[id]) return res.status(400).json({ error: 'Essa automação não está disparando agora.' });
    automacaoDisparoPausado[id] = true;
    console.log(`⏸️ Pausa solicitada pra automação #${id}.`);
    res.json({ success: true });
});

// Remove UM contato específico da fila "em andamento" — não manda mensagem
// nenhuma, só tira ele da lista (ex: cliente já pagou, quer excluir só esse).
app.delete('/api/automacoes/:id/contatos/:telefone', async (req, res) => {
    const { id, telefone } = req.params;
    try {
        const result = await db.run('DELETE FROM contato_automacao_estado WHERE telefone = ? AND automacao_id = ?', [telefone, id]);
        if (result.changes === 0) return res.status(404).json({ error: 'Contato não encontrado na fila dessa automação.' });
        io.emit('automacoes_atualizadas');
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Dispara de verdade os contatos "em andamento" dessa automação — cada um
// recebe a mensagem sorteada pra ele (ver dispararMensagensDaAutomacao).
// Roda em background (espaçado, pode levar minutos) — front acompanha pelo
// socket "automacoes_atualizadas", que já dispara a cada contato concluído.
app.post('/api/automacoes/:id/disparar', async (req, res) => {
    const resultado = await dispararAutomacaoComGuardas(req.params.id, 'manual');
    if (!resultado.ok) return res.status(400).json({ error: resultado.error });
    res.json({ success: true, queued: !!resultado.queued });
});

// =====================================
// API REST — PROGRAMAÇÃO (agenda dias/horário pra disparar automações sozinhas)
// =====================================
// Cada programação agrupa nome + dias da semana + horário + uma ou mais
// automações (programacao_acoes) — no horário configurado, dispara TODAS as
// automações da lista, em ordem, do mesmo jeito que o botão manual "Disparar
// Mensagens" já faz (ver dispararAutomacaoComGuardas). Não roda "Importar
// Lista" sozinha — só manda pra quem já está na fila de cada automação.
app.get('/api/programacoes', async (req, res) => {
    try {
        const programacoes = await db.all('SELECT * FROM programacoes ORDER BY criado_em DESC');
        const acoesRows = await db.all(`
            SELECT pa.programacao_id, pa.automacao_id, pa.ordem, pa.intervalo_depois_segundos, pa.tipo, pa.campanha_chave,
                   a.nome, a.ativo AS automacao_ativa, e.nome AS etiqueta_nome, e.cor AS etiqueta_cor
            FROM programacao_acoes pa
            INNER JOIN automacoes a ON a.id = pa.automacao_id
            LEFT JOIN etiquetas e ON e.id = a.etiqueta_id
            ORDER BY pa.programacao_id, pa.ordem ASC
        `);
        const resultado = programacoes.map(p => ({
            id: p.id,
            nome: p.nome,
            dias: p.dias.split(',').filter(Boolean).map(Number),
            horario: p.horario,
            ativo: !!p.ativo,
            ultima_execucao_em: p.ultima_execucao_em,
            acoes: acoesRows
                .filter(a => a.programacao_id === p.id)
                .map(a => ({
                    automacao_id: a.automacao_id, nome: a.nome, ativo: !!a.automacao_ativa,
                    etiqueta_nome: a.etiqueta_nome, etiqueta_cor: a.etiqueta_cor,
                    intervalo_depois_segundos: a.intervalo_depois_segundos ?? 60,
                    tipo: a.tipo || 'disparo', campanha_chave: a.campanha_chave || null,
                })),
        }));
        res.json(resultado);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

function validarPayloadProgramacao(body) {
    const { nome, dias, horario, acoes } = body;
    if (!nome || !nome.trim()) return 'Nome é obrigatório.';
    if (!Array.isArray(dias) || dias.length === 0) return 'Escolha pelo menos um dia da semana.';
    if (!horario || !/^\d{1,2}:\d{2}$/.test(horario)) return 'Horário inválido.';
    if (!Array.isArray(acoes) || acoes.length === 0) return 'Escolha pelo menos uma automação pra disparar.';
    return null;
}

app.post('/api/programacoes', async (req, res) => {
    const erro = validarPayloadProgramacao(req.body);
    if (erro) return res.status(400).json({ error: erro });
    const { nome, dias, horario, acoes, ativo } = req.body;
    try {
        const result = await db.run(
            'INSERT INTO programacoes (nome, dias, horario, ativo) VALUES (?, ?, ?, ?)',
            [nome.trim(), dias.join(','), horario, ativo === false ? 0 : 1]
        );
        const programacaoId = result.lastID;
        let ordem = 0;
        for (const acao of acoes) {
            await db.run(
                'INSERT INTO programacao_acoes (programacao_id, automacao_id, ordem, intervalo_depois_segundos, tipo, campanha_chave) VALUES (?, ?, ?, ?, ?, ?)',
                [programacaoId, acao.automacao_id, ordem++, parseInt(acao.intervalo_depois_segundos) || 60, acao.tipo === 'automacao' ? 'automacao' : 'disparo', acao.campanha_chave || null]
            );
        }
        res.json({ success: true, id: programacaoId });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/programacoes/:id', async (req, res) => {
    const { id } = req.params;
    const { nome, dias, horario, acoes, ativo } = req.body;
    // Update parcial nos campos simples — só mexe no que veio no body, mesmo
    // padrão de PUT /api/automacoes/:id (toggle de "Ativo" não deve apagar o resto).
    const sets = [];
    const params = [];
    if (nome !== undefined) { sets.push('nome = ?'); params.push(nome.trim()); }
    if (dias !== undefined) {
        if (!Array.isArray(dias) || dias.length === 0) return res.status(400).json({ error: 'Escolha pelo menos um dia da semana.' });
        sets.push('dias = ?'); params.push(dias.join(','));
    }
    if (horario !== undefined) { sets.push('horario = ?'); params.push(horario); }
    if (ativo !== undefined) { sets.push('ativo = ?'); params.push(ativo ? 1 : 0); }
    try {
        if (sets.length > 0) {
            params.push(id);
            await db.run(`UPDATE programacoes SET ${sets.join(', ')} WHERE id = ?`, params);
        }
        if (acoes !== undefined) {
            if (!Array.isArray(acoes) || acoes.length === 0) return res.status(400).json({ error: 'Escolha pelo menos uma automação pra disparar.' });
            await db.run('DELETE FROM programacao_acoes WHERE programacao_id = ?', id);
            let ordem = 0;
            for (const acao of acoes) {
                await db.run(
                    'INSERT INTO programacao_acoes (programacao_id, automacao_id, ordem, intervalo_depois_segundos, tipo, campanha_chave) VALUES (?, ?, ?, ?, ?, ?)',
                    [id, acao.automacao_id, ordem++, parseInt(acao.intervalo_depois_segundos) || 60, acao.tipo === 'automacao' ? 'automacao' : 'disparo', acao.campanha_chave || null]
                );
            }
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/programacoes/:id', async (req, res) => {
    const { id } = req.params;
    try {
        await db.run('DELETE FROM programacao_acoes WHERE programacao_id = ?', id);
        await db.run('DELETE FROM programacoes WHERE id = ?', id);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Lista quem já tem a etiqueta que dispara essa automação, com as etiquetas
// de cada um e se já está matriculado ou não — pra revisar antes de mandar
// matricular quem falta.
app.get('/api/automacoes/:id/contatos-com-etiqueta', async (req, res) => {
    const { id } = req.params;
    try {
        const automacao = await db.get('SELECT * FROM automacoes WHERE id = ?', id);
        if (!automacao) return res.status(404).json({ error: 'Automação não encontrada.' });
        const contatos = await db.all('SELECT telefone FROM contato_etiquetas WHERE etiqueta_id = ?', automacao.etiqueta_id);
        const resultado = [];
        for (const c of contatos) {
            const nome = await resolverNomeContato(c.telefone);
            const estado = await db.get('SELECT mensagem_id FROM contato_automacao_estado WHERE telefone = ? AND automacao_id = ?', [c.telefone, id]);
            const etiquetas = await db.all(
                `SELECT e.id, e.nome, e.cor FROM contato_etiquetas ce INNER JOIN etiquetas e ON e.id = ce.etiqueta_id WHERE ce.telefone = ?`,
                c.telefone
            );
            let mensagemNome = null;
            if (estado?.mensagem_id) {
                const msg = await db.get('SELECT nome FROM mensagens_personalizadas WHERE id = ?', estado.mensagem_id);
                mensagemNome = msg?.nome || null;
            }
            resultado.push({ telefone: c.telefone, nome: nome || c.telefone, matriculado: !!estado, mensagem_nome: mensagemNome, etiquetas });
        }
        res.json(resultado);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Limpeza pontual: cancela quem ficou "preso" esperando a janela de um dia
// que já passou (etapa_atual = 0 = nunca chegou a enviar nada) — resquício de
// antes da correção que parou de empurrar envio pra dia seguinte.
app.post('/api/automacoes/:id/cancelar-atrasados', async (req, res) => {
    const { id } = req.params;
    try {
        const result = await db.run('DELETE FROM contato_automacao_estado WHERE automacao_id = ? AND etapa_atual = 0', id);
        io.emit('automacoes_atualizadas');
        res.json({ success: true, removidos: result.changes });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Acompanhamento: quem está em andamento na automação agora, em que etapa cada
// um está e quando recebe a próxima mensagem — pra tela de Disparos monitorar.
app.get('/api/automacoes/:id/progresso', async (req, res) => {
    const { id } = req.params;
    try {
        const automacao = await db.get('SELECT * FROM automacoes WHERE id = ?', id);
        if (!automacao) return res.status(404).json({ error: 'Automação não encontrada.' });

        const totalEtapas = (await db.get('SELECT COUNT(*) AS c FROM automacao_etapas WHERE automacao_id = ?', id)).c;
        // Mesma ordem FIFO usada no disparo de verdade (dispararMensagensDaAutomacao)
        // — garante que "horário previsto" abaixo reflita quem é enviado primeiro.
        const estados = await db.all(
            'SELECT telefone, etapa_atual, entrou_em, mensagem_id, ultimo_erro FROM contato_automacao_estado WHERE automacao_id = ? ORDER BY entrou_em ASC',
            id
        );

        const nomePorTelefone = new Map();
        const nomesConversas = await db.all(`
            SELECT c.telefone, c.nome FROM conversas c
            INNER JOIN (SELECT telefone, MAX(ts) AS max_ts FROM conversas GROUP BY telefone) latest
                ON c.telefone = latest.telefone AND c.ts = latest.max_ts
        `);
        nomesConversas.forEach(n => nomePorTelefone.set(n.telefone, n.nome));
        const leadsComNome = await db.all('SELECT telefone, nome FROM leads WHERE nome IS NOT NULL');
        leadsComNome.forEach(l => nomePorTelefone.set(l.telefone.replace('@c.us', '').replace('@lid', ''), l.nome));

        // Nome da mensagem já sorteada pra cada contato (sorteio é lento — só
        // acontece quando o disparo passa por ele, ver dispararMensagensDaAutomacao)
        // — quem ainda não chegou nesse ponto mostra null (front exibe "será sorteada").
        const pool = await poolMensagensDaAutomacao(id);
        const nomeMensagemPorId = new Map(pool.map(m => [m.id, m.nome]));

        // "Horário previsto" só faz sentido enquanto o disparo está rodando de
        // verdade — sem isso, a fila pode ficar parada por dias esperando alguém
        // clicar em "Disparar Mensagens", e prever um horário seria enganoso.
        const disparoAtivo = !!automacaoDisparoRodando[id];
        const configDelay = disparoAtivo ? await obterConfigDelayAutomacao() : null;
        let acumuladoMs = 0;

        // Primeiro da fila é enviado quase na hora (o disparo real só espera
        // ANTES do 2º em diante — ver "if (!primeiro) await delay(...)" em
        // dispararMensagensDaAutomacao) — daí o acúmulo começar depois do 1º.
        // Sorteia um delay NOVO a cada contato (calcularDelayAutomacao) em vez
        // de repetir uma média fixa — no modo aleatório, a lista de horários
        // previstos varia contato a contato, igual o envio de verdade vai variar.
        const contatos = estados.map((e, i) => {
            if (disparoAtivo && i > 0) acumuladoMs += calcularDelayAutomacao(configDelay);
            return {
                telefone: e.telefone,
                nome: nomePorTelefone.get(e.telefone) || e.telefone,
                etapa_atual: e.etapa_atual,
                entrou_em: sqliteTsParaIso(e.entrou_em),
                mensagem_nome: e.mensagem_id ? (nomeMensagemPorId.get(e.mensagem_id) || null) : null,
                horario_previsto: disparoAtivo ? new Date(Date.now() + acumuladoMs).toISOString() : null,
                ultimo_erro: e.ultimo_erro || null
            };
        });

        const enviadasRaw = await db.all(
            'SELECT telefone, nome, mensagem_nome, enviado_em FROM automacao_envios_log WHERE automacao_id = ? ORDER BY enviado_em DESC LIMIT 50',
            id
        );
        const enviadas = enviadasRaw.map(e => ({ ...e, enviado_em: sqliteTsParaIso(e.enviado_em) }));

        res.json({
            total_etapas: totalEtapas,
            total_ativos: estados.length,
            total_concluidos: automacao.total_concluidos || 0,
            disparo_ativo: disparoAtivo,
            contatos,
            enviadas
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Substitui todas as etapas de uma automação de uma vez (o editor manda a lista
// inteira já na ordem final) — mais simples que expor create/update/reorder
// separados pra cada etapa individualmente.
app.put('/api/automacoes/:id/etapas', async (req, res) => {
    const { id } = req.params;
    const { etapas } = req.body;
    if (!Array.isArray(etapas) || etapas.length === 0) return res.status(400).json({ error: 'A automação precisa de pelo menos uma etapa.' });
    if (etapas.some(e => !e.texto?.trim() && !e.media_path && (!e.mensagens || e.mensagens.length === 0))) {
        return res.status(400).json({ error: 'Toda etapa precisa de uma mensagem, um arquivo anexado ou mensagens personalizadas selecionadas.' });
    }
    try {
        // Etapas são recriadas do zero a cada save (IDs novos) — limpa os vínculos
        // de grupo/mensagens das etapas antigas antes de apagá-las, senão sobra lixo.
        const etapasAntigas = await db.all('SELECT id FROM automacao_etapas WHERE automacao_id = ?', id);
        for (const ea of etapasAntigas) {
            await db.run('DELETE FROM automacao_etapa_grupos WHERE etapa_id = ?', ea.id);
            await db.run('DELETE FROM automacao_etapa_mensagens WHERE etapa_id = ?', ea.id);
        }
        await db.run('DELETE FROM automacao_etapas WHERE automacao_id = ?', id);
        let ordem = 1;
        for (const etapa of etapas) {
            const result = await db.run(
                'INSERT INTO automacao_etapas (automacao_id, ordem, texto, media_path, media_tipo, dias_proxima_etapa, unidade_tempo, envio_aleatorio) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                [id, ordem, etapa.texto || null, etapa.media_path || null, etapa.media_tipo || null, parseInt(etapa.dias_proxima_etapa) || 1, etapa.unidade_tempo === 'horas' ? 'horas' : 'dias', etapa.envio_aleatorio ? 1 : 0]
            );
            const etapaId = result.lastID;
            for (const etiquetaId of (etapa.grupo_etiquetas || [])) {
                await db.run('INSERT OR IGNORE INTO automacao_etapa_grupos (etapa_id, etiqueta_id) VALUES (?, ?)', [etapaId, etiquetaId]);
            }
            for (const mensagemId of (etapa.mensagens || [])) {
                await db.run('INSERT OR IGNORE INTO automacao_etapa_mensagens (etapa_id, mensagem_id) VALUES (?, ?)', [etapaId, mensagemId]);
            }
            ordem++;
        }
        io.emit('automacoes_atualizadas');
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// =====================================
// API REST — HISTÓRICO DE MENSAGENS ENVIADAS
// =====================================
app.get('/api/mensagens/enviadas', async (req, res) => {
    const limite = Math.min(parseInt(req.query.limit) || 200, 500);
    const mensagens = await db.all('SELECT * FROM mensagens_enviadas ORDER BY id DESC LIMIT ?', limite);
    res.json(mensagens);
});

// =====================================
// API REST — CONVERSAS (GERENCIADOR / BATE PAPO AO VIVO)
// =====================================

// Lista todas as conversas (uma por contato, com último texto, não lidas,
// status Aberta/Fechada e etiquetas) — usado tanto pela rota REST quanto
// pela carga inicial via Socket.IO, pra não duplicar a query em dois lugares.
async function listarConversasComEtiquetas() {
    // A "última mensagem" ideal pra prévia da lista é a última com conteúdo de
    // verdade — não um ruído de protocolo (tipo='text' com texto placeholder)
    // que às vezes fica registrado por cima do histórico real de um contato
    // (ver fix de causa raiz em client.on('message')). latest_real pega a mais
    // recente IGNORANDO esses placeholders; latest_any é o fallback pro raro
    // caso de um telefone cujo histórico inteiro seja placeholder (não deveria
    // sobrar depois da limpeza, mas evita o contato simplesmente sumir da lista).
    // O "nome" a mostrar não necessariamente vem da mesma linha da última
    // mensagem real: uma mensagem enviada pelo robô pode ter sido registrada
    // antes do nome do contato resolver (nome = telefone cru), enquanto uma
    // mensagem de sincronização posterior já tinha o pushname certo — sem essa
    // separação, o contato aparece na lista com o telefone no lugar do nome
    // (ex: Cleonice aparecia como "554299878939"). melhor_nome pega o nome
    // mais recente entre os que têm pelo menos uma letra (nome de verdade).
    const conversas = await db.all(`
        WITH latest_real AS (
            SELECT telefone, MAX(ts) AS max_ts
            FROM conversas
            WHERE NOT (tipo = 'text' AND texto IN ('[text]', '[mensagem sem texto]')) AND oculto = 0
            GROUP BY telefone
        ),
        latest_any AS (
            -- oculto=1 (disparo ainda sem resposta do aluno) não conta como
            -- conversa pro Bate Papo — um telefone só com mensagens ocultas
            -- some da lista até revelarHistoricoOculto tirar o oculto (aluno
            -- respondeu).
            SELECT telefone, MAX(ts) AS max_ts
            FROM conversas
            WHERE oculto = 0
            GROUP BY telefone
        ),
        melhor_nome AS (
            SELECT telefone, MAX(ts) AS max_ts
            FROM conversas
            WHERE nome GLOB '*[^0-9]*'
            GROUP BY telefone
        ),
        base AS (
            SELECT
                c.telefone,
                -- Nome cadastrado manualmente (tela de Contatos/Audiência) tem
                -- prioridade sobre o pushname do WhatsApp — mesma regra já
                -- aplicada em /api/contatos (ver comentário lá). Sem isso, um
                -- nome digitado à mão aqui no Bate Papo ao Vivo nunca aparecia:
                -- o pushname da própria pessoa no WhatsApp sempre ganhava.
                COALESCE(NULLIF(TRIM(ld.nome), ''), mn.nome, c.nome) AS nome,
                c.texto AS ultimo_texto,
                c.direcao AS ultima_direcao,
                c.tipo AS ultimo_tipo,
                c.ts AS ultimo_ts,
                (SELECT COUNT(*) FROM conversas WHERE telefone = c.telefone AND lida = 0 AND direcao = 'in') AS nao_lidas,
                (CASE WHEN ch.telefone IS NULL THEN 0 ELSE 1 END) AS assumida_humano,
                (CASE WHEN ra.telefone IS NULL THEN 0 ELSE 1 END) AS robo_ativo,
                COALESCE(cs.status, 'aberta') AS status,
                (CASE WHEN cp.telefone IS NULL THEN 0 ELSE 1 END) AS pendente,
                COALESCE(c.canal, 'whatsapp') AS canal
            FROM conversas c
            INNER JOIN (
                SELECT la.telefone, COALESCE(lr.max_ts, la.max_ts) AS max_ts
                FROM latest_any la
                LEFT JOIN latest_real lr ON lr.telefone = la.telefone
            ) latest ON c.telefone = latest.telefone AND c.ts = latest.max_ts
            LEFT JOIN (
                SELECT cn.telefone, cn.nome
                FROM conversas cn
                INNER JOIN melhor_nome mnn ON mnn.telefone = cn.telefone AND mnn.max_ts = cn.ts
                GROUP BY cn.telefone
            ) mn ON mn.telefone = c.telefone
            LEFT JOIN leads ld ON REPLACE(REPLACE(ld.telefone, '@c.us', ''), '@lid', '') = c.telefone
            LEFT JOIN conversas_humano ch ON ch.telefone = c.telefone
            LEFT JOIN conversas_robo_ativo ra ON ra.telefone = c.telefone
            LEFT JOIN conversas_status cs ON cs.telefone = c.telefone
            LEFT JOIN conversas_pendentes cp ON cp.telefone = c.telefone
            GROUP BY c.telefone
        )
        -- O corte de 200 só vale pras conversas JÁ FECHADAS (histórico, menos
        -- urgente) — uma "Aberta" nunca pode ficar de fora, senão ela some da
        -- lista pro atendente mesmo tendo mensagem não lida de verdade (foi
        -- exatamente o bug relatado: com mais de 200 conversas no total, mais
        -- da metade sumia da tela a cada refresh/reconexão, aberta ou não).
        -- Pendentes também nunca ficam de fora (mesmo finalizadas, continuam na aba Pendente).
        SELECT * FROM base WHERE status = 'aberta' OR pendente = 1
        UNION ALL
        SELECT * FROM (SELECT * FROM base WHERE status != 'aberta' AND pendente = 0 ORDER BY ultimo_ts DESC LIMIT 200)
        ORDER BY ultimo_ts DESC
    `);

    const etiquetasRows = await db.all(`
        SELECT ce.telefone, e.id, e.nome, e.cor
        FROM contato_etiquetas ce
        INNER JOIN etiquetas e ON e.id = ce.etiqueta_id
    `);
    const etiquetasPorTelefone = new Map();
    etiquetasRows.forEach(r => {
        if (!etiquetasPorTelefone.has(r.telefone)) etiquetasPorTelefone.set(r.telefone, []);
        etiquetasPorTelefone.get(r.telefone).push({ id: r.id, nome: r.nome, cor: r.cor });
    });

    // Matrícula pra mostrar do lado do nome na lista — mesma fonte/prioridade
    // já usada em Regras/Automação (resolverMatriculaContato, com cache).
    const comMatricula = await Promise.all(conversas.map(async c => ({
        ...c,
        matricula: await resolverMatriculaContato(c.telefone),
        etiquetas: etiquetasPorTelefone.get(c.telefone) || [],
    })));
    return comMatricula;
}

// Lista todas as conversas (uma por contato, com o último texto e count de não lidas)
// ALERTA CRM — em quais esteiras (metas) do CRM do GymFit o aluno desta conversa está pendente (a equipe ainda não concluiu o atendimento).
// Vazio = não é aluno com matrícula, não está em nenhuma esteira, ou o GymFit não respondeu (o aviso é um extra: nunca quebra o Bate Papo).
const ALERTA_CRM_CACHE_MS = 45 * 1000;
const alertaCrmCache = new Map(); // matricula -> { em, alertas }
async function alertasCrmDoContato(telefone) {
    const num = String(telefone).replace('@c.us', '').replace('@lid', '');
    const matricula = await resolverMatriculaContato(num);
    if (!matricula) return [];
    const emCache = alertaCrmCache.get(matricula);
    if (emCache && Date.now() - emCache.em < ALERTA_CRM_CACHE_MS) return emCache.alertas;
    try {
        const alertas = await obterAlertasCrm(matricula);
        alertaCrmCache.set(matricula, { em: Date.now(), alertas });
        return alertas;
    } catch (e) {
        console.error(`⚠️ Alerta CRM: não consegui consultar o GymFit para a matrícula ${matricula}: ${e.message}`);
        return [];
    }
}

app.get('/api/conversas/:telefone/alerta-crm', async (req, res) => {
    try {
        res.json({ alertas: await alertasCrmDoContato(req.params.telefone) });
    } catch (err) {
        res.json({ alertas: [] });
    }
});

app.get('/api/conversas', async (req, res) => {
    try {
        const conversas = await listarConversasComEtiquetas();
        res.json(conversas);
    } catch (err) {
        console.error('Erro /api/conversas:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// Limpeza pontual das "conversas fantasma" salvas antes do filtro de tipo de
// mensagem existir (ruído de protocolo do WhatsApp: sincronização entre
// aparelhos, notificação de criptografia, IDs sintéticos de outras rotinas,
// etc). O critério ANTERIOR (nome == telefone na msg mais recente) foi
// TESTADO EM PRODUÇÃO e provou ser perigoso: nome==telefone também acontece
// pra contato real que nunca teve pushname resolvido — pegou 34 conversas
// reais (telefones brasileiros válidos, com cobrança/boas-vindas de verdade)
// junto com as 10 realmente falsas. Critério novo: um telefone de WhatsApp
// BR real é '55' + DDD(2) + número(8 ou 9) = 12 ou 13 dígitos, só números.
// Qualquer coisa fora desse formato (IDs sintéticos de 14+ dígitos, ':xx' de
// grupo/broadcast mal filtrado, telefone '0') não é uma conversa de verdade,
// independente do nome ou conteúdo do texto.
const TELEFONE_BR_GLOB_12 = `55${'[0-9]'.repeat(10)}`;
const TELEFONE_BR_GLOB_13 = `55${'[0-9]'.repeat(11)}`;
// Segundo critério (além do formato de telefone inválido): telefone com
// formato válido cujo histórico INTEIRO é placeholder (nunca teve conteúdo
// real, nem imagem/áudio/etc — só ruído tipo=text com texto vazio). Cobre
// tanto o caso do nome vindo de ID de @lid (contato.number, já corrigido no
// handler 'message') quanto o caso do pushname ter resolvido normal mas a
// "conversa" em si nunca ter sido real (ex: Daize Gusso, Cleonice — só têm 1
// mensagem no banco, um ping de sincronização, nunca uma mensagem de
// verdade). Exigir que TODO o histórico seja placeholder (não só a última
// mensagem) é o que garante nunca apagar conversa de gente real que teve
// UMA mensagem vazia no meio de um histórico real (ex: Fulano com "[text]"
// seguido de "Oi bom dia" continua de fora).
// Essa heurística é toda baseada em FORMATO de telefone brasileiro — só faz
// sentido pra conversas do WhatsApp. Um IGSID do Instagram (número longo,
// ~15-17 dígitos) cairia sempre no "NOT GLOB" e seria marcado como fantasma
// por engano, canal inteiro incluído. Por isso o filtro por canal vem ANTES
// de tudo, não só mais uma condição no meio do OR.
const QUERY_FANTASMAS = `
    SELECT telefone, nome, texto FROM conversas c1
    WHERE id = (SELECT MAX(id) FROM conversas c2 WHERE c2.telefone = c1.telefone)
      AND (c1.canal IS NULL OR c1.canal = 'whatsapp')
      AND (
        (telefone NOT GLOB ? AND telefone NOT GLOB ?)
        OR NOT EXISTS (
          SELECT 1 FROM conversas c3 WHERE c3.telefone = c1.telefone
            AND NOT (c3.tipo = 'text' AND c3.texto IN ('[text]', '[mensagem sem texto]'))
        )
      )
`;
app.get('/api/conversas/fantasmas', async (req, res) => {
    try {
        const candidatos = await db.all(QUERY_FANTASMAS, [TELEFONE_BR_GLOB_12, TELEFONE_BR_GLOB_13]);
        res.json(candidatos);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/conversas/fantasmas', async (req, res) => {
    try {
        const candidatos = await db.all(QUERY_FANTASMAS.replace('SELECT telefone, nome, texto', 'SELECT telefone'), [TELEFONE_BR_GLOB_12, TELEFONE_BR_GLOB_13]);
        const telefones = candidatos.map(c => c.telefone);
        let mensagensRemovidas = 0;
        if (telefones.length > 0) {
            const placeholders = telefones.map(() => '?').join(',');
            const result = await db.run(`DELETE FROM conversas WHERE telefone IN (${placeholders})`, telefones);
            mensagensRemovidas = result.changes;
        }
        res.json({ success: true, contatos_removidos: telefones.length, mensagens_removidas: mensagensRemovidas, telefones });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Assume/libera uma conversa manualmente: enquanto assumida, o robô não
// responde automaticamente esse contato (tem prioridade sobre horário e
// sobre o override global "Ativar Robô").
app.post('/api/conversas/:telefone/assumir', async (req, res) => {
    const { telefone } = req.params;
    await db.run('INSERT OR IGNORE INTO conversas_humano (telefone) VALUES (?)', telefone);
    await desligarRoboNaConversa(telefone);
    io.emit('conversa_assumida', { telefone, assumida: true });
    res.json({ success: true });
});

// Liga/desliga o robô SÓ nessa conversa (botão "Robô" do cabeçalho do Bate
// Papo) — diferente do "Ativar Robô" do topo, que vale pra todas. Ligar tira
// a conversa de "assumida" e a reabre se estava finalizada, senão o robô
// continuaria bloqueado pelas regras de assumida/finalizada.
app.post('/api/conversas/:telefone/robo', async (req, res) => {
    const { telefone } = req.params;
    const ativo = !!req.body?.ativo;
    try {
        if (!ativo) {
            await desligarRoboNaConversa(telefone);
            return res.json({ success: true, ativo: false });
        }
        await db.run('INSERT OR IGNORE INTO conversas_robo_ativo (telefone) VALUES (?)', telefone);
        const liberou = await db.run('DELETE FROM conversas_humano WHERE telefone = ?', telefone);
        if (liberou.changes > 0) io.emit('conversa_assumida', { telefone, assumida: false });
        const status = await db.get('SELECT status FROM conversas_status WHERE telefone = ?', telefone);
        if (status?.status === 'fechada') {
            await db.run("UPDATE conversas_status SET status = 'aberta', atualizado_em = CURRENT_TIMESTAMP WHERE telefone = ?", telefone);
            io.emit('conversa_status_atualizada', { telefone, status: 'aberta' });
        }
        io.emit('conversa_robo', { telefone, ativo: true });
        res.json({ success: true, ativo: true });
        // O cliente pode já ter respondido antes de ligar o robô: responde essa mensagem agora, sem esperar ele escrever de novo.
        responderMensagemPendenteAoLigarRobo(telefone).catch(e => console.error(`❌ Robô ligado em ${telefone}: não consegui responder a mensagem pendente:`, e.message));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Ao ligar o robô numa conversa (ou devolvê-la ao robô), se a ÚLTIMA mensagem é do cliente e ninguém respondeu, o robô responde na hora, pelos mesmos
// passos de uma mensagem nova (responsável, Pix, robô/IA). Só texto, WhatsApp API Oficial/Instagram e até 24h (janela de resposta da Meta).
const pendenteRoboEmAndamento = new Set();
async function responderMensagemPendenteAoLigarRobo(telefone) {
    if (pendenteRoboEmAndamento.has(telefone)) return;
    pendenteRoboEmAndamento.add(telefone);
    try {
        const ult = await db.get(
            `SELECT direcao, texto, tipo, nome, canal FROM conversas WHERE telefone = ? ORDER BY ts DESC, id DESC LIMIT 1`, telefone);
        if (!ult || ult.direcao !== 'in' || !(ult.texto || '').trim() || (ult.tipo && ult.tipo !== 'text')) return;
        if (ult.canal !== 'whatsapp_cloud' && ult.canal !== 'instagram') return;
        const recente = await db.get(`SELECT 1 FROM conversas WHERE telefone = ? AND direcao = 'in' AND ts >= datetime('now', '-24 hours') ORDER BY ts DESC, id DESC LIMIT 1`, telefone);
        if (!recente) return;
        const texto = ult.texto.trim();
        const nomeContato = ult.nome || telefone;
        console.log(`🤖 Robô ligado em ${telefone}: respondendo a última mensagem do cliente ("${texto.slice(0, 40)}").`);
        if (ult.canal === 'whatsapp_cloud') {
            if (await tratarRespostaResponsavel({ numLimpo: telefone, texto, nomeContato })) return;
            if (await tratarRespostaAtualizacaoCadastral({ numLimpo: telefone, texto, nomeContato })) return;
            if (await tratarRespostaArrobaRanking({ numLimpo: telefone, texto, nomeContato })) return;
            if (await tratarFluxoPagamentoPix({ numLimpo: telefone, texto, nomeContato })) return;
            if (await tratarPedidoBioimpedancia({ numLimpo: telefone, texto, nomeContato })) return;
        }
        await processarComoRobo({ body: texto }, telefone, texto.toLowerCase(), telefone, nomeContato, ult.canal);
    } finally {
        pendenteRoboEmAndamento.delete(telefone);
    }
}

app.post('/api/conversas/:telefone/liberar', async (req, res) => {
    const { telefone } = req.params;
    await db.run('DELETE FROM conversas_humano WHERE telefone = ?', telefone);
    io.emit('conversa_assumida', { telefone, assumida: false });
    res.json({ success: true });
});

// Histórico de mensagens de um contato
app.get('/api/conversas/:telefone', async (req, res) => {
    const { telefone } = req.params;
    const limite = Math.min(parseInt(req.query.limit) || 100, 500);
    try {
        // ORDER BY ts ASC ... LIMIT sozinho pegava as mais ANTIGAS quando a
        // conversa passa de "limite" mensagens (achado ao vivo: contato de
        // teste com 150+ mensagens no total mostrava só até 05/08, cortando
        // antes de chegar nas mensagens de hoje). Pega as mais recentes por
        // ts DESC, depois reordena ASC pra exibir na ordem cronológica certa.
        const msgsDesc = await db.all(
            'SELECT * FROM conversas WHERE telefone = ? AND oculto = 0 ORDER BY ts DESC LIMIT ?',
            [telefone, limite]
        );
        const msgs = msgsDesc.reverse();
        // SQLite guarda manual como 0/1 — o front compara com "=== true", então
        // precisa virar boolean de verdade aqui, senão a bolha nunca marca
        // "👤 Atendente" mesmo quando manual=1 no banco.
        res.json(msgs.map(m => ({ ...m, manual: !!m.manual })));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Por onde sai um envio manual do Bate Papo — texto (/enviar) e arquivo
// (/enviar-arquivo) usam a MESMA decisão. Antes só o texto tinha isso: com o
// Principal desligado, texto saía pela API Oficial e anexo dava "WhatsApp não
// está conectado". Devolve { canal, configCloud } (sai pela API Oficial),
// { canal: 'instagram' }, { canal } (sai pelo Principal) ou { erro }.
async function escolherCanalEnvioManual(telefone) {
    // Canal do contato decide COMO entregar — mesma fonte usada no despacho
    // automático (enviarRespostaCanal/automação). Sem essa checagem, uma
    // resposta manual pra contato do Instagram/WhatsApp Business API tentava
    // sair pelo whatsapp-web.js de qualquer jeito.
    const leadRow = await db.get('SELECT canal FROM leads WHERE telefone = ?', telefone);
    const canalContato = leadRow?.canal || 'whatsapp';

    // Contato que falou pelo número em Coexistência responde por ele,
    // independente do canal do lead — ex-aluno importado do Pacto fica com
    // canal 'whatsapp' e caía no fallback abaixo, que usa sempre o número
    // principal da API ("Re-engagement message", sem janela de 24h nele).
    const configCloudContato = await obterConfigWhatsappCloudPara(telefone);
    const { phoneNumberId: phoneNumberIdPrincipal } = await obterConfigWhatsappCloud();
    if (configCloudContato.accessToken && configCloudContato.phoneNumberId && configCloudContato.phoneNumberId !== phoneNumberIdPrincipal) {
        return { canal: 'whatsapp_cloud', configCloud: configCloudContato };
    }
    if (canalContato === 'instagram') return { canal: 'instagram' };
    if (canalContato === 'whatsapp_cloud') return { canal: 'whatsapp_cloud', configCloud: configCloudContato };

    if (!isConnected) {
        // Principal caiu/desligado — só continua se o checkbox "Habilitar a
        // API como Bate Papo" (Números de Envio) estiver ligado pro número da
        // WhatsApp Business API; senão é o mesmo erro de sempre. Sai por um
        // número físico diferente do que o aluno está acostumado (é a troca
        // consciente que o checkbox liga).
        const configFallback = await obterFallbackBatePapoCloudApi();
        if (configFallback) return { canal: 'whatsapp_cloud', configCloud: configFallback };
        return { erro: 'WhatsApp não está conectado.' };
    }
    return { canal: canalContato };
}

// Envia mensagem manual pelo dashboard para um contato
app.post('/api/conversas/:telefone/enviar', async (req, res) => {
    // Normaliza ANTES de gravar (mesmo se o painel do atendente ainda tiver
    // uma aba antiga aberta com o telefone sem o 9) — sem isso, uma resposta
    // manual reabre/recria a conversa no formato errado mesmo depois de já
    // ter sido mesclada, porque o envio de verdade (resolverChatId) faz sua
    // própria busca ao vivo no WhatsApp e funciona de qualquer jeito, mas o
    // registro em "conversas" usava o telefone cru da URL, não o normalizado.
    const telefone = normalizarTelefoneBR(req.params.telefone);
    const { texto } = req.body;
    if (!texto || !texto.trim()) return res.status(400).json({ error: 'Texto obrigatório.' });
    try {
        // Mesma substituição de {nome}/{nome_completo}/{matricula}/{saudacao}
        // que já existe pra Regras/Automação — sem isso, digitar {nome} na
        // caixa de texto manual manda a chave crua pro cliente em vez do nome dele.
        const textoFinal = await substituirPlaceholdersPessoais(texto.trim(), telefone);
        const nome = await resolverNomeContato(telefone);

        let envio = await escolherCanalEnvioManual(telefone);
        const mensagemId = Number(req.body?.mensagemId) || null;
        // Conversa iniciada pelo botão "+" do Bate Papo sai SEMPRE pelo número
        // em Coexistência (pedido do usuário, 01/12) — exceto mensagem do menu
        // "/", que segue o roteamento dela (Painel → Mensagens Personalizadas).
        let viaCoexNovaConversa = false;
        if (req.body?.novaConversa && !mensagemId && envio.canal !== 'instagram') {
            const configCoex = await configCoexParaEnvio();
            if (configCoex) { envio = { canal: 'whatsapp_cloud', configCloud: configCoex }; viaCoexNovaConversa = true; }
        }
        if (envio.erro) return res.status(400).json({ error: envio.erro });
        if (envio.canal === 'instagram') {
            const { pageAccessToken } = await obterConfigInstagram();
            const resultado = await enviarMensagemInstagram(telefone, textoFinal, pageAccessToken);
            await registrarMensagemEnviada(telefone, textoFinal, nome, resultado?.message_id || null, true, 'text', null, 'instagram');
            return res.json({ success: true });
        }
        if (envio.configCloud) {
            // Veio do menu "/" sem edição (o painel só manda mensagemId nesse
            // caso) e o contato está fora da janela de 24h: tenta o Template
            // pelo número marcado em "Mensagens Personalizadas" no Painel.
            const dentroDaJanela = await contatoRespondeuNasUltimas24h(telefone);
            if (mensagemId && !dentroDaJanela
                && await enviarMensagemPersonalizadaComoTemplate(telefone, mensagemId, textoFinal, nome)) {
                return res.json({ success: true, template: true });
            }
            // Texto livre pela API pra contato fora da janela de 24h: a Meta aceita
            // na hora e recusa a entrega minutos depois ("Re-engagement message").
            // Avisa ANTES, e só manda se o operador confirmar (forcar).
            if (!dentroDaJanela && !req.body?.forcar) {
                return res.status(409).json({
                    codigo: 'fora_janela_24h',
                    error: 'Esse contato não escreve há mais de 24h: texto livre pela API não chega. Use uma mensagem do menu "/" (modelo aprovado) ou mande pelo celular.',
                });
            }
            const resultado = await enviarMensagemWhatsappCloud(telefone, textoFinal, envio.configCloud);
            if (mensagemId) await contarEnvio(chaveRoteamentoMensagem(mensagemId), await canalCloudDaConfig(envio.configCloud));
            await registrarMensagemEnviada(telefone, textoFinal, nome, resultado?.messages?.[0]?.id || null, true, 'text', null, 'whatsapp_cloud');
            // Nova conversa pela Coexistência: as próximas respostas manuais
            // também saem pelo celular (mesma rota que o webhook grava quando
            // o contato responde).
            if (viaCoexNovaConversa) await registrarRotaWhatsappCloud(telefone, envio.configCloud.phoneNumberId);
            return res.json({ success: true });
        }
        const canalContato = envio.canal;
        const chatId = telefone.includes('@') ? telefone : await resolverChatId(client, telefone);
        // waitUntilMsgSent:true — sem isso o sendMessage() resolve assim que o
        // WhatsApp Web adiciona a mensagem LOCALMENTE ao chat (eco otimista da
        // própria interface), não quando ela de fato sai pela rede. Com sessão
        // instável (Chrome zumbi, reconexão), isso fazia o dashboard marcar
        // "enviada" e gravar sucesso mesmo quando a mensagem nunca chegou no
        // destinatário — só passando essa opção o await espera a confirmação
        // real de envio (e propaga erro se falhar).
        // Marca ANTES de tentar — ver explicação completa no webhook do Gympulse (marcarMensagemComoDoSistema).
        marcarMensagemComoDoSistema(null, telefone, textoFinal);
        const sentMsg = await sendMessageComRetryLid(client, chatId, textoFinal, { waitUntilMsgSent: true });
        await registrarMensagemEnviada(telefone, textoFinal, nome, idSerializado(sentMsg), true, 'text', null, canalContato);
        if (mensagemId) await contarEnvio(chaveRoteamentoMensagem(mensagemId), 'principal');
        res.json({ success: true });
    } catch (err) {
        console.error('Erro envio manual:', err.message, '| stack:', err.stack);
        // Mesma classe de erro que enviarResposta (caminho do robô) já trata
        // reiniciando sozinho — timeout de protocolo (Runtime.callFunctionOn/
        // "Protocol error") é sinal de Chrome travado de verdade, não erro
        // pontual daquele contato. Sem isso, um envio manual travado só era
        // detectado pelo watchdog passivo de atividade (até 90min de espera —
        // ver LIMITE_SILENCIO_MENSAGENS_MS), deixando o painel "parado" até
        // alguém notar e pedir pra reiniciar na mão.
        if (!restartInProgress && err.message && (err.message.includes('timed out') || err.message.includes('Protocol error'))) {
            reiniciarClienteAposFalha('travamento_envio_manual', err.message);
        }
        res.status(500).json({ error: err.message });
    }
});

// Edita uma mensagem já enviada — só funciona pra mensagens enviadas DEPOIS
// que a coluna msg_id passou a existir (histórico antigo não tem como ganhar
// isso retroativamente) e dentro da janela de tempo que o próprio WhatsApp
// permite editar (alguns minutos — regra da Meta, não nossa).
app.put('/api/conversas/:telefone/mensagem/:id', async (req, res) => {
    const { id } = req.params;
    const { texto } = req.body;
    if (!texto || !texto.trim()) return res.status(400).json({ error: 'Texto obrigatório.' });
    try {
        const linha = await db.get('SELECT * FROM conversas WHERE id = ?', id);
        if (!linha) return res.status(404).json({ error: 'Mensagem não encontrada.' });
        if (linha.direcao !== 'out') return res.status(400).json({ error: 'Só é possível editar mensagens enviadas.' });
        if (!linha.msg_id) return res.status(400).json({ error: 'Essa mensagem é antiga demais (enviada antes desse recurso existir) — não dá pra editar.' });
        if (!isConnected) return res.status(400).json({ error: 'WhatsApp não está conectado.' });
        const msg = await client.getMessageById(linha.msg_id);
        if (!msg) return res.status(404).json({ error: 'Não encontrei essa mensagem no WhatsApp — pode ter passado da janela de edição.' });
        const editada = await msg.edit(texto.trim());
        if (!editada) return res.status(400).json({ error: 'O WhatsApp recusou a edição (mensagem antiga demais, ou tipo que não pode ser editado).' });
        await db.run('UPDATE conversas SET texto = ? WHERE id = ?', [texto.trim(), id]);
        io.emit('mensagem_editada', { id: Number(id), telefone: linha.telefone, texto: texto.trim() });
        res.json({ success: true });
    } catch (err) {
        console.error('Erro ao editar mensagem:', err.message);
        res.status(500).json({ error: 'Não foi possível editar essa mensagem no WhatsApp.' });
    }
});

// Exclui uma mensagem já enviada — tenta apagar pra todo mundo no WhatsApp
// (se ainda tiver o msg_id e estiver dentro da janela que a Meta permite);
// de qualquer forma, sempre some do histórico daqui, mesmo se a exclusão no
// WhatsApp falhar (mensagem antiga demais pra ter msg_id salvo, por exemplo).
app.delete('/api/conversas/:telefone/mensagem/:id', async (req, res) => {
    const { id } = req.params;
    try {
        const linha = await db.get('SELECT * FROM conversas WHERE id = ?', id);
        if (!linha) return res.status(404).json({ error: 'Mensagem não encontrada.' });
        if (linha.direcao !== 'out') return res.status(400).json({ error: 'Só é possível excluir mensagens enviadas.' });
        let excluidaNoWhatsapp = false;
        if (linha.msg_id && isConnected) {
            try {
                const msg = await client.getMessageById(linha.msg_id);
                if (msg) { await msg.delete(true); excluidaNoWhatsapp = true; }
            } catch (e) {
                console.error('Erro ao excluir mensagem no WhatsApp (removendo só do histórico):', e.message);
            }
        }
        await db.run('DELETE FROM conversas WHERE id = ?', id);
        io.emit('mensagem_excluida', { id: Number(id), telefone: linha.telefone });
        res.json({ success: true, excluida_no_whatsapp: excluidaNoWhatsapp });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Marca todas as mensagens de um contato como lidas
app.post('/api/conversas/:telefone/lida', async (req, res) => {
    const { telefone } = req.params;
    try {
        await db.run('UPDATE conversas SET lida = 1 WHERE telefone = ? AND direcao = "in"', telefone);
        io.emit('conversa_lida', { telefone });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Resolve (fecha) ou reabre uma conversa. Uma conversa fechada some da aba
// "Abertas" mas reabre sozinha assim que o contato manda mensagem de novo
// (ver client.on('message') mais abaixo).
app.post('/api/conversas/:telefone/status', async (req, res) => {
    const { telefone } = req.params;
    const { status } = req.body;
    if (status !== 'aberta' && status !== 'fechada') return res.status(400).json({ error: 'status inválido.' });
    try {
        await db.run(
            'INSERT INTO conversas_status (telefone, status, atualizado_em) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(telefone) DO UPDATE SET status = excluded.status, atualizado_em = CURRENT_TIMESTAMP',
            [telefone, status]
        );
        io.emit('conversa_status_atualizada', { telefone, status });

        // Finalizar = o operador está encerrando o atendimento de vez, não só
        // "arquivando" a conversa. Se ela estava Assumida (robô bloqueado pra
        // esse contato — ver /assumir acima), libera junto. Sem isso, a
        // conversa reabre sozinha quando o cliente escreve de novo (bloco
        // acima em salvarNaConversa), mas o robô continuava travado pra
        // sempre nesse contato até alguém notar e clicar "Devolver ao Robô"
        // manualmente — o cliente ficava "preso" com o operador que já tinha
        // encerrado o atendimento.
        if (status === 'fechada') {
            const liberou = await db.run('DELETE FROM conversas_humano WHERE telefone = ?', telefone);
            if (liberou.changes > 0) io.emit('conversa_assumida', { telefone, assumida: false });
            await desligarRoboNaConversa(telefone);

            // Finalizada também significa "lida": sem isso, mensagem que
            // chegou e nunca foi aberta ficava contando no selo do menu
            // mesmo com a conversa fora da aba Abertas.
            await db.run('UPDATE conversas SET lida = 1 WHERE telefone = ? AND direcao = "in" AND lida = 0', telefone);
            io.emit('conversa_lida', { telefone });
        }
        res.json({ success: true, status });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Temporário: marca/desmarca a conversa como "Pendente" (aba própria no Bate Papo). A marca não depende do status: finalizar a conversa ou o
// cliente escrever de novo não tira de Pendente — só o botão "Tirar de Pendente" (pendente: false).
app.post('/api/conversas/:telefone/pendente', async (req, res) => {
    const { telefone } = req.params;
    const pendente = !!req.body?.pendente;
    try {
        if (pendente) await db.run('INSERT OR IGNORE INTO conversas_pendentes (telefone) VALUES (?)', telefone);
        else await db.run('DELETE FROM conversas_pendentes WHERE telefone = ?', telefone);
        io.emit('conversa_pendente', { telefone, pendente });
        res.json({ success: true, pendente });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Apaga todo o histórico de uma conversa — ação irreversível, usada com
// moderação pelo botão "Excluir" no Bate Papo ao Vivo.
app.delete('/api/conversas/:telefone', async (req, res) => {
    const { telefone } = req.params;
    try {
        await db.run('DELETE FROM conversas WHERE telefone = ?', telefone);
        await db.run('DELETE FROM conversas_humano WHERE telefone = ?', telefone);
        await db.run('DELETE FROM conversas_robo_ativo WHERE telefone = ?', telefone);
        await db.run('DELETE FROM conversas_status WHERE telefone = ?', telefone);
        await db.run('DELETE FROM conversas_pendentes WHERE telefone = ?', telefone);
        io.emit('conversa_excluida', { telefone });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Envia um arquivo (imagem, documento, etc.) pelo dashboard para um contato
app.post('/api/conversas/:telefone/enviar-arquivo', upload.single('arquivo'), async (req, res) => {
    const telefone = normalizarTelefoneBR(req.params.telefone); // ver comentário na rota /enviar
    if (!req.file) return res.status(400).json({ error: 'Nenhum arquivo enviado.' });
    // Arquivo que não chegou a sair não fica ocupando o volume (que já anda
    // perto de encher) — só o que foi enviado de verdade fica em uploads.
    const descartarArquivo = () => fs.promises.unlink(req.file.path).catch(() => { });
    // multer decodifica o nome do arquivo como latin1 — "relatório.pdf"
    // chegava "relatÃ³rio.pdf" (no balão e, pela API Oficial, pro aluno).
    const nomeArquivo = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
    try {
        const envio = await escolherCanalEnvioManual(telefone);
        if (envio.erro) {
            await descartarArquivo();
            return res.status(400).json({ error: envio.erro });
        }
        if (envio.canal === 'instagram') {
            await descartarArquivo();
            return res.status(400).json({ error: 'Envio de arquivo pelo Instagram ainda não é suportado.' });
        }
        const legendaBruta = (req.body.legenda || '').trim();
        // Mesma substituição de {nome}/{matricula}/{saudacao} do envio manual de
        // texto — legenda de arquivo é digitada pelo mesmo operador do mesmo jeito.
        const legenda = legendaBruta ? await substituirPlaceholdersPessoais(legendaBruta, telefone) : legendaBruta;
        // Mantém o arquivo em public/uploads (não apaga mais) — é o que permite
        // reabrir a imagem/documento clicando na bolha depois.
        const mediaUrl = '/uploads/' + req.file.filename;

        const tipo = req.file.mimetype.startsWith('image/') ? 'image'
            : req.file.mimetype.startsWith('video/') ? 'video'
                : req.file.mimetype.startsWith('audio/') ? 'audio'
                    : 'document';
        const nome = await resolverNomeContato(telefone);
        const numeroLimpo = telefone.replace('@c.us', '').replace('@lid', '');

        if (envio.configCloud) {
            // Mesmo aviso do texto livre (/enviar): fora da janela de 24h a Meta
            // aceita o arquivo na hora e recusa a entrega minutos depois
            // ("Re-engagement message") — caso real em 03/12: dois PDFs que só
            // chegaram reenviados pelo celular. Só manda se o operador confirmar.
            if (req.body?.forcar !== '1' && !(await contatoRespondeuNasUltimas24h(numeroLimpo))) {
                await descartarArquivo();
                return res.status(409).json({
                    codigo: 'fora_janela_24h',
                    error: 'Esse contato não escreve há mais de 24h: arquivo pela API não chega. Mande pelo celular, ou mande antes uma mensagem do menu "/" (modelo aprovado) e espere ele responder.',
                });
            }
            const resultado = await enviarArquivoWhatsappCloud(numeroLimpo, {
                buffer: await fs.promises.readFile(req.file.path),
                mimeType: req.file.mimetype,
                nomeArquivo,
                legenda,
            }, envio.configCloud);
            await salvarNaConversa(numeroLimpo, nome, 'out', legenda || nomeArquivo, tipo, null, true, mediaUrl, 'whatsapp_cloud', resultado?.messages?.[0]?.id || null);
            io.emit('stats', stats);
            return res.json({ success: true });
        }

        const chatId = telefone.includes('@') ? telefone : await resolverChatId(client, telefone);
        const media = MessageMedia.fromFilePath(req.file.path);
        media.filename = nomeArquivo;
        // waitUntilMsgSent:true — mesmo motivo da rota /enviar (texto): sem isso
        // o envio "sucede" só com o eco local do WhatsApp Web, sem confirmar que
        // saiu pela rede de verdade.
        const sentMsg = await client.sendMessage(chatId, media, { ...(legenda ? { caption: legenda } : {}), waitUntilMsgSent: true });
        // Chave de conteúdo usa "legenda" crua (o que msg.body de verdade vai
        // trazer no message_create, vazio se não teve legenda) — não o nome do
        // arquivo, que só é usado como texto de exibição quando falta legenda.
        marcarMensagemComoDoSistema(idSerializado(sentMsg), numeroLimpo, legenda);
        await salvarNaConversa(numeroLimpo, nome, 'out', legenda || nomeArquivo, tipo, null, true, mediaUrl, 'whatsapp', idSerializado(sentMsg));
        io.emit('stats', stats);
        res.json({ success: true });
    } catch (err) {
        console.error('Erro ao enviar arquivo:', err.message);
        await descartarArquivo();
        res.status(500).json({ error: err.message });
    }
});

// =====================================
// API REST — BROADCAST (DISPAROS EM MASSA)
// =====================================
let broadcastRunning = false;
let broadcastPaused = false;
let broadcastProgress = { total: 0, sent: 0, failed: 0, running: false, paused: false };
let ultimoDisparoIniciadoEm = null; // 'YYYY-MM-DD HH:mm:ss' (mesmo formato do SQLite) — filtra /api/broadcast/falhas no disparo mais recente

app.get('/api/broadcast/status', (req, res) => res.json({ ...broadcastProgress, filaTamanho: filaDisparos.length }));

// Resumo de cada disparo em massa CONCLUÍDO hoje (fuso America/Sao_Paulo) —
// uma linha por lista inteira (descrição + total/enviados/falhas + horário),
// não por contato (isso já existe em /api/broadcast/historico). "Zera"
// sozinho a cada dia porque o filtro é sempre "hoje", sem precisar de
// nenhuma limpeza — o de ontem só some da consulta, continua no banco.
app.get('/api/broadcast/execucoes-hoje', async (req, res) => {
    try {
        const execucoes = await db.all(`
            SELECT * FROM disparo_execucoes
            WHERE date(concluido_em, '-3 hours') = date('now', '-3 hours')
            ORDER BY concluido_em DESC
        `);
        res.json(execucoes.map(e => ({ ...e, concluido_em: sqliteTsParaIso(e.concluido_em), iniciado_em: sqliteTsParaIso(e.iniciado_em) })));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Detalhe de falhas do disparo em massa mais recente — telefone + motivo,
// pra quem acabou de rodar um disparo entender NA HORA quem falhou e por quê,
// sem precisar caçar log de servidor. Some/reseta a cada novo disparo (filtra
// por ultimoDisparoIniciadoEm), então só mostra a campanha mais recente.
app.get('/api/broadcast/falhas', async (req, res) => {
    if (!ultimoDisparoIniciadoEm) return res.json([]);
    try {
        const falhas = await db.all(
            'SELECT telefone, erro, enviado_em FROM disparo_envios_log WHERE sucesso = 0 AND enviado_em >= ? ORDER BY enviado_em DESC LIMIT 200',
            ultimoDisparoIniciadoEm
        );
        res.json(falhas);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Lista detalhada (com nome) do disparo em massa mais recente — clicando em
// Total/Enviados/Falhas na tela. disparo_envios_log guarda só o telefone cru
// (sem DDI, como foi digitado na lista), então normaliza pro formato usado
// em Contatos (normalizarTelefoneBR) antes de casar com leads.telefone.
app.get('/api/broadcast/detalhe', async (req, res) => {
    if (!ultimoDisparoIniciadoEm) return res.json([]);
    const filtro = req.query.filtro;
    try {
        let sql = 'SELECT telefone, sucesso, erro, numero_envio, enviado_em FROM disparo_envios_log WHERE enviado_em >= ?';
        const params = [ultimoDisparoIniciadoEm];
        if (filtro === 'enviados') sql += ' AND sucesso = 1';
        else if (filtro === 'falhas') sql += ' AND sucesso = 0';
        sql += ' ORDER BY enviado_em ASC LIMIT 500';
        const linhas = await db.all(sql, params);

        const numerosNormalizados = linhas.map(l => normalizarTelefoneBR(l.telefone));
        const variantes = [...new Set(numerosNormalizados.flatMap(n => [n, `${n}@c.us`, `${n}@lid`]))];
        const contatos = variantes.length
            ? await db.all(`SELECT telefone, nome FROM leads WHERE telefone IN (${variantes.map(() => '?').join(',')})`, variantes)
            : [];
        const nomePorTelefone = new Map();
        contatos.forEach(c => nomePorTelefone.set(c.telefone.replace('@c.us', '').replace('@lid', ''), c.nome));

        res.json(linhas.map((l, i) => ({
            telefone: l.telefone,
            nome: nomePorTelefone.get(numerosNormalizados[i]) || null,
            sucesso: !!l.sucesso,
            erro: l.erro,
            numeroEnvio: l.numero_envio || null,
        })));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Histórico de disparos por dia — diferente de /api/broadcast/detalhe (que só
// mostra a campanha mais recente, via ultimoDisparoIniciadoEm em memória),
// aqui filtra por uma data específica (fuso America/Sao_Paulo), então
// funciona pra consultar qualquer dia passado, mesmo depois de reiniciar o servidor.
//
// Junta duas origens bem diferentes no mesmo histórico:
//  - "disparo" = Disparo em massa manual (disparo_envios_log), agrupado pela
//    descrição da campanha (ex: "Mensagem faltosos 2") — o MESMO nome usado
//    em execuções diferentes no mesmo dia vira uma linha só, não uma por vez
//    que alguém clicou "Iniciar Disparo".
//  - "automacao" = envio automático de qualquer Automação (Aniversariante,
//    Cobrança, Confirmação de Agendamento etc — ver automacao_envios_log /
//    automacao_envios_erros_log), agrupado pelo NOME DA AUTOMAÇÃO, não pela
//    mensagem sorteada dentro dela: Aniversariante manda uma de várias
//    ("Aniversário 1", "Aniversário 2"...) escolhida ao acaso por contato,
//    mas isso é detalhe de CADA envio, não motivo pra virar uma aba própria.
// "tipos" = 1 linha por (origem, chave de agrupamento) somando o dia inteiro;
// cada item carrega tipoChave apontando pra qual dessas linhas ele pertence.
// automacao agrupa por ID (não pelo nome) porque nomes de automação podem se
// repetir (ex: duas automações diferentes já existiram chamadas "Aluno
// Novo") — agrupar pelo texto do nome juntaria estatísticas de automações
// diferentes por engano.
app.get('/api/broadcast/historico', async (req, res) => {
    const dataStr = req.query.data;
    if (!dataStr || !/^\d{4}-\d{2}-\d{2}$/.test(dataStr)) {
        return res.status(400).json({ error: 'Informe "data" no formato YYYY-MM-DD.' });
    }
    try {
        const inicio = moment.tz(dataStr, 'YYYY-MM-DD', 'America/Sao_Paulo').startOf('day').utc().format('YYYY-MM-DD HH:mm:ss');
        const fim = moment.tz(dataStr, 'YYYY-MM-DD', 'America/Sao_Paulo').endOf('day').utc().format('YYYY-MM-DD HH:mm:ss');

        const linhasDisparo = await db.all(
            'SELECT telefone, sucesso, erro, numero_envio, descricao, enviado_em FROM disparo_envios_log WHERE enviado_em >= ? AND enviado_em <= ? ORDER BY enviado_em ASC LIMIT 1000',
            [inicio, fim]
        );
        const sucessosAutomacao = await db.all(
            `SELECT ael.automacao_id, ael.telefone, ael.nome, ael.mensagem_nome, ael.enviado_em, a.nome AS automacao_nome
             FROM automacao_envios_log ael JOIN automacoes a ON a.id = ael.automacao_id
             WHERE ael.enviado_em >= ? AND ael.enviado_em <= ? ORDER BY ael.enviado_em ASC LIMIT 1000`,
            [inicio, fim]
        );
        const falhasAutomacao = await db.all(
            `SELECT ael.automacao_id, ael.telefone, ael.erro, ael.ocorrido_em, a.nome AS automacao_nome
             FROM automacao_envios_erros_log ael JOIN automacoes a ON a.id = ael.automacao_id
             WHERE ael.ocorrido_em >= ? AND ael.ocorrido_em <= ? ORDER BY ael.ocorrido_em ASC LIMIT 1000`,
            [inicio, fim]
        );

        // Cruzamento com "leads" pra mostrar nome — automação já guarda o nome
        // resolvido na hora do envio (sucessosAutomacao.nome), só falta pro
        // disparo manual (guarda telefone cru) e pra falha de automação (não
        // guarda nome nenhum).
        const telefonesParaNome = [...linhasDisparo.map(l => l.telefone), ...falhasAutomacao.map(l => l.telefone)];
        const numerosNormalizados = telefonesParaNome.map(t => normalizarTelefoneBR(t));
        const variantes = [...new Set(numerosNormalizados.flatMap(n => [n, `${n}@c.us`, `${n}@lid`]))];
        const contatos = variantes.length
            ? await db.all(`SELECT telefone, nome FROM leads WHERE telefone IN (${variantes.map(() => '?').join(',')})`, variantes)
            : [];
        const nomePorTelefone = new Map();
        contatos.forEach(c => nomePorTelefone.set(c.telefone.replace('@c.us', '').replace('@lid', ''), c.nome));

        const itensDisparo = linhasDisparo.map(l => ({
            origem: 'disparo',
            tipo: l.descricao || '(sem descrição)',
            tipoChave: `disparo::${l.descricao || ''}`,
            telefone: l.telefone,
            nome: nomePorTelefone.get(normalizarTelefoneBR(l.telefone)) || null,
            sucesso: !!l.sucesso,
            erro: l.erro,
            numeroEnvio: l.numero_envio || null,
            detalhe: null,
            enviadoEm: sqliteTsParaIso(l.enviado_em),
        }));
        const itensAutomacaoSucesso = sucessosAutomacao.map(l => ({
            origem: 'automacao',
            tipo: l.automacao_nome,
            tipoChave: `automacao::${l.automacao_id}`,
            telefone: l.telefone,
            nome: l.nome,
            sucesso: true,
            erro: null,
            numeroEnvio: null,
            detalhe: l.mensagem_nome || null,
            enviadoEm: sqliteTsParaIso(l.enviado_em),
        }));
        const itensAutomacaoFalha = falhasAutomacao.map(l => ({
            origem: 'automacao',
            tipo: l.automacao_nome,
            tipoChave: `automacao::${l.automacao_id}`,
            telefone: l.telefone,
            nome: nomePorTelefone.get(normalizarTelefoneBR(l.telefone)) || null,
            sucesso: false,
            erro: l.erro,
            numeroEnvio: null,
            detalhe: null,
            enviadoEm: sqliteTsParaIso(l.ocorrido_em),
        }));

        const itens = [...itensDisparo, ...itensAutomacaoSucesso, ...itensAutomacaoFalha]
            .sort((a, b) => a.enviadoEm.localeCompare(b.enviadoEm));

        const tiposMap = new Map();
        for (const item of itens) {
            if (!tiposMap.has(item.tipoChave)) {
                tiposMap.set(item.tipoChave, {
                    tipoChave: item.tipoChave, origem: item.origem, tipo: item.tipo,
                    total: 0, enviados: 0, falhas: 0, primeiroEnvio: item.enviadoEm, ultimoEnvio: item.enviadoEm,
                });
            }
            const t = tiposMap.get(item.tipoChave);
            t.total++;
            if (item.sucesso) t.enviados++; else t.falhas++;
            if (item.enviadoEm < t.primeiroEnvio) t.primeiroEnvio = item.enviadoEm;
            if (item.enviadoEm > t.ultimoEnvio) t.ultimoEnvio = item.enviadoEm;
        }
        const tipos = [...tiposMap.values()].sort((a, b) => a.primeiroEnvio.localeCompare(b.primeiroEnvio));

        res.json({
            data: dataStr,
            total: itens.length,
            sucesso: itens.filter(i => i.sucesso).length,
            falhas: itens.filter(i => !i.sucesso).length,
            tipos,
            itens,
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Fila de disparos: se o usuário criar um novo disparo com um anterior ainda
// rodando, ele não é rejeitado nem roda em paralelo (mandar de duas listas
// ao mesmo tempo pelo mesmo WhatsApp aumenta risco de bloqueio) — entra
// aqui e começa sozinho assim que o disparo atual terminar.
let filaDisparos = [];

// Disparos (manual, agendado, botões do GymFit) só enviam de 08:00 às 21:59, horário de Brasília.
const DISPARO_JANELA_INICIO_H = 8;
const DISPARO_JANELA_FIM_H = 22;
function dentroDaJanelaDisparo() {
    const h = moment.tz('America/Sao_Paulo').hours();
    return h >= DISPARO_JANELA_INICIO_H && h < DISPARO_JANELA_FIM_H;
}

function iniciarBroadcast(job) {
    const { listaNumeros, mensagem, mediaFile, delay_ms, delay_modo, delay_velocidade, descricao, templateWhatsapp, templateMediaPath, mensagemId } = job;

    // Modo fixo: mesmo intervalo sempre. Modo aleatório: um valor novo dentro
    // da faixa escolhida a cada mensagem — menos previsível, reduz risco de bloqueio.
    const delayFixoMs = parseInt(delay_ms) || 5000;
    function proximoDelay() {
        if (delay_modo !== 'aleatorio') return delayFixoMs;
        const [min, max] = FAIXAS_VELOCIDADE[delay_velocidade] || FAIXAS_VELOCIDADE.medio;
        return Math.floor(min + Math.random() * (max - min));
    }

    broadcastRunning = true;
    broadcastPaused = false;
    // descricao entra aqui pra a tela mostrar O QUE está disparando agora
    // (não só total/enviados/falhas) — ver "Disparos de hoje" no painel.
    broadcastProgress = { total: listaNumeros.length, sent: 0, failed: 0, running: true, paused: false, descricao: descricao || null };
    ultimoDisparoIniciadoEm = moment.utc().format('YYYY-MM-DD HH:mm:ss');
    io.emit('broadcast_progress', broadcastProgress);
    io.emit('broadcast_started', broadcastProgress);

    // Executa o broadcast de forma assíncrona. Disparo nunca usa o client
    // principal — só números do pool de Disparo (ver POOL DE NÚMEROS PARA
    // DISPARO), pra tirar esse risco de banimento do número principal.
    (async () => {
        for (const numero of listaNumeros) {
            if (!broadcastRunning) break;
            // Pausa não avança pra próxima mensagem nem consome a lista — só
            // espera. "Parar" (broadcastRunning=false) sempre tem prioridade,
            // pra "Parar" funcionar mesmo com o disparo pausado no momento.
            while (broadcastPaused && broadcastRunning) await delay(1000);
            if (!broadcastRunning) break;

            // Janela de envio (pedido do usuário, 23/12/26, depois de um disparo que varou a madrugada):
            // fora de 08:00–22:00 (Brasília) o disparo espera, sem perder a lista, e segue sozinho às 08:00.
            if (!dentroDaJanelaDisparo()) {
                console.log(`🌙 Disparo "${descricao || ''}": fora da janela ${DISPARO_JANELA_INICIO_H}h–${DISPARO_JANELA_FIM_H}h, aguardando até ${DISPARO_JANELA_INICIO_H}h.`);
                broadcastProgress.aguardandoHorario = true;
                io.emit('broadcast_progress', broadcastProgress);
                while (!dentroDaJanelaDisparo() && broadcastRunning) await delay(30 * 1000);
                broadcastProgress.aguardandoHorario = false;
                io.emit('broadcast_progress', broadcastProgress);
                if (!broadcastRunning) break;
            }

            const entryEnvio = await proximoClienteDoPool(job.numerosPermitidosIds);
            if (!entryEnvio) {
                // Nenhum número do pool (elegível pra essa campanha) segue
                // conectado — aborta o resto da lista em vez de gastar o
                // delay inteiro só pra logar falha contato por contato.
                console.error('❌ Disparo abortado: nenhum número de disparo conectado.');
                db.run('INSERT INTO disparo_envios_log (telefone, sucesso, erro, descricao) VALUES (?, 0, ?, ?)', [numero, 'Nenhum número de disparo conectado.', descricao]).catch(() => { });
                broadcastProgress.failed++;
                io.emit('broadcast_progress', broadcastProgress);
                broadcastRunning = false;
                break;
            }

            try {
                const numeroCompleto = numero.startsWith('55') ? numero : `55${numero}`;
                // Cada número da lista tem seu próprio nome/matrícula — substitui
                // {nome}/{matricula}/{saudacao} POR DESTINATÁRIO (mesmo texto
                // "mensagem" cru, mas personalizado a cada envio do laço).
                const textoPersonalizado = await substituirPlaceholdersPessoais(mensagem, numeroCompleto);
                const nomeContato = await resolverNomeContato(numeroCompleto);

                // Número "WhatsApp Business API" tenta a Graph API primeiro — se
                // falhar (fora da janela de 24h sem template aprovado, mídia não
                // suportada nessa 1ª versão, etc.), cai pro número PRINCIPAL em vez
                // de desistir desse contato (pedido do usuário: "todos os disparos
                // vão pela API Oficial, mas se falhar vão pelo número principal").
                let nomeEnvioReal = entryEnvio.nome;
                let enviadoPelaCloudApi = false;
                // Coexistência tem a API Oficial de reserva (configsReserva) —
                // só cai pro Principal depois de todas falharem.
                const configsTentativa = entryEnvio.tipo === 'cloud_api' ? [entryEnvio.config, ...(entryEnvio.configsReserva || [])] : [];
                for (let iConfig = 0; iConfig < configsTentativa.length && !enviadoPelaCloudApi; iConfig++) {
                    const configEnvio = configsTentativa[iConfig];
                    try {
                        if (mediaFile) throw new Error('Mídia não é suportada via WhatsApp Business API nessa 1ª versão.');
                        let resultadoCloud;
                        if (templateWhatsapp) {
                            // Mensagem tem Template aprovado vinculado — manda direto por
                            // ele, sem tentar texto livre antes. Público de campanha (ex:
                            // Resgate Ex-Aluno) é frio por natureza — texto livre SEMPRE
                            // falharia por "Re-engagement message" (fora da janela de 24h
                            // da Meta), e essa falha só chega DEPOIS do envio (assíncrona,
                            // via webhook de status), então nem dava pra confiar em cair
                            // pro Principal só quando desse errado — reenviar em massa por
                            // ali é justamente o padrão que arrisca bloqueio dele.
                            const primeiroNome = (nomeContato || '').trim().split(' ')[0] || '';
                            const parametros = [];
                            for (const v of templateWhatsapp.variaveis || []) parametros.push(v === 'nome' ? primeiroNome : (v === 'link_contrato' ? await resolverLinkContrato(numeroCompleto) : (v === 'dias_vencido' ? await resolverDiasVencido(numeroCompleto) : '')));
                            // ver comentário em templateTemHeaderImagem — só manda o cabeçalho se
                            // o Template aprovado realmente tiver um.
                            const headerImageUrl = (templateMediaPath && await templateTemHeaderImagem(templateWhatsapp.nome, configEnvio))
                                ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}${templateMediaPath}` : null;
                            resultadoCloud = await enviarTemplateWhatsappCloud(numeroCompleto, templateWhatsapp.nome, parametros, configEnvio, headerImageUrl);
                        } else {
                            resultadoCloud = await enviarMensagemWhatsappCloud(numeroCompleto, textoPersonalizado, configEnvio);
                        }
                        // Disparo nasce OCULTO do Bate Papo (pedido do usuário, 03/09):
                        // mensagem disparada só aparece na tela se o aluno responder —
                        // até lá é só um envio de verdade, sem virar "conversa" pro
                        // atendente. Continua gravando em conversas (msg_id/dedup/
                        // estatísticas), só não emite nem lista até salvarNaConversa
                        // revelar (ver revelarHistoricoOculto, chamado na resposta 'in').
                        await registrarMensagemEnviada(numeroCompleto, textoPersonalizado, nomeContato, resultadoCloud?.messages?.[0]?.id || null, false, 'text', null, 'whatsapp_cloud', true);
                        if (mensagemId) await contarEnvio(chaveRoteamentoMensagem(mensagemId), await canalCloudDaConfig(configEnvio));
                        enviadoPelaCloudApi = true;
                        if (iConfig > 0) nomeEnvioReal = 'WhatsApp Business API (reserva da Coexistência)';
                    } catch (e) {
                        const temReserva = iConfig < configsTentativa.length - 1;
                        console.log(`ℹ️ Disparo: falha via ${configEnvio.viaCoex ? 'Coexistência' : 'WhatsApp Business API'} pra ${numeroCompleto} (${e.message}) — ${temReserva ? 'tentando pela API Oficial' : 'tentando pelo número principal'}.`);
                    }
                }

                if (!enviadoPelaCloudApi) {
                    if (entryEnvio.tipo === 'cloud_api' && !PRINCIPAL_HABILITADO) {
                        throw new Error('Principal desabilitado — API Oficial falhou e não há fallback ativo');
                    }
                    // Números normais do pool caem aqui direto (comportamento de
                    // sempre); só o número "WhatsApp Business API" que falhou usa o
                    // client PRINCIPAL como rede de segurança, não outro do pool.
                    const clienteFallback = entryEnvio.tipo === 'cloud_api' ? client : entryEnvio.client;
                    if (entryEnvio.tipo === 'cloud_api') nomeEnvioReal = 'Principal (fallback da API Oficial)';
                    const chatId = await resolverChatId(clienteFallback, numeroCompleto);
                    // waitUntilMsgSent:true — mesmo motivo do envio manual (df28ae7): sem
                    // isso o sendMessage() resolve no eco local antes de confirmar saída
                    // real pela rede, e sessão instável pode fazer o número do pool
                    // "reenviar" sem perceber que já tinha saído de verdade.
                    const sentTexto = await sendMessageComRetryLid(clienteFallback, chatId, textoPersonalizado, { waitUntilMsgSent: true });
                    await registrarMensagemEnviada(numeroCompleto, textoPersonalizado, nomeContato, idSerializado(sentTexto), false, 'text', null, 'whatsapp', true);
                    if (mensagemId) await contarEnvio(chaveRoteamentoMensagem(mensagemId), 'principal');

                    if (mediaFile) {
                        const media = MessageMedia.fromFilePath(mediaFile.path);
                        const sentMedia = await sendMessageComRetryLid(clienteFallback, chatId, media, { waitUntilMsgSent: true });
                        const tipoMedia = mediaFile.mimetype.startsWith('image/') ? 'image'
                            : mediaFile.mimetype.startsWith('video/') ? 'video'
                                : mediaFile.mimetype.startsWith('audio/') ? 'audio'
                                    : 'document';
                        await registrarMensagemEnviada(numeroCompleto, '[mídia]', nomeContato, idSerializado(sentMedia), false, tipoMedia, '/uploads/' + path.basename(mediaFile.path), 'whatsapp', true);
                    }
                }

                broadcastProgress.sent++;
                db.run('INSERT INTO disparo_envios_log (telefone, sucesso, numero_envio, descricao) VALUES (?, 1, ?, ?)', [numero, nomeEnvioReal, descricao]).catch(() => { });
            } catch (err) {
                console.error(`❌ Falha ao enviar para ${numero}:`, err.message);
                broadcastProgress.failed++;
                db.run('INSERT INTO disparo_envios_log (telefone, sucesso, erro, numero_envio, descricao) VALUES (?, 0, ?, ?, ?)', [numero, err.message, entryEnvio.nome, descricao]).catch(() => { });
            }
            io.emit('broadcast_progress', broadcastProgress);
            await delay(proximoDelay());
        }

        broadcastProgress.running = false;
        broadcastRunning = false;
        if (mediaFile && fs.existsSync(mediaFile.path)) fs.unlinkSync(mediaFile.path);
        io.emit('broadcast_progress', broadcastProgress);
        io.emit('broadcast_done', broadcastProgress);
        console.log(`✅ Broadcast finalizado: ${broadcastProgress.sent} enviados, ${broadcastProgress.failed} falhas.`);
        // Resumo da execução (uma linha, não por contato) — alimenta "Disparos
        // de hoje" no painel. iniciado_em em UTC (mesmo padrão de ultimoDisparoIniciadoEm).
        db.run(
            'INSERT INTO disparo_execucoes (descricao, total, enviados, falhas, iniciado_em) VALUES (?, ?, ?, ?, ?)',
            [descricao || null, broadcastProgress.total, broadcastProgress.sent, broadcastProgress.failed, ultimoDisparoIniciadoEm]
        ).catch(e => console.error('Erro ao registrar resumo do disparo:', e.message));

        // Próximo da fila (se tiver) começa sozinho, sem precisar de ação do usuário.
        if (filaDisparos.length > 0) {
            const proximo = filaDisparos.shift();
            io.emit('broadcast_fila_atualizada', { tamanho: filaDisparos.length });
            iniciarBroadcast(proximo);
        }
    })();
}

// Monta o job de Disparo a partir do corpo da requisição — usado tanto pelo
// envio imediato (/api/broadcast/start) quanto pelo agendamento
// (/api/broadcast/agendar), pra não duplicar a lógica de roteamento/template.
function montarJobDisparo(req) {
    const { numeros, mensagem, delay_ms, delay_modo, delay_velocidade, categoria, descricao, mensagemId } = req.body;
    const listaNumeros = (numeros || '').split('\n').map(n => n.trim().replace(/\D/g, '')).filter(n => n.length >= 10);
    if (listaNumeros.length === 0) throw new Error('Nenhum número válido encontrado.');
    if (!mensagem) throw new Error('Mensagem obrigatória.');

    // Guarda no histórico QUAL era o assunto do disparo, já que
    // disparo_envios_log nunca guardou o texto/mídia enviado de verdade. Usa o
    // nome da Mensagem Personalizada quando veio de lá (o front manda em
    // "descricao"); sem isso, cai pra um resumo do texto digitado na hora.
    const descricaoFinal = (descricao && descricao.trim())
        ? descricao.trim().slice(0, 120)
        : mensagem.trim().slice(0, 60) + (mensagem.trim().length > 60 ? '…' : '');

    return { listaNumeros, mensagem, delay_ms, delay_modo, delay_velocidade, categoria, mensagemId, descricaoFinal };
}

// Roteamento por campanha (disparo_roteamento) + template aprovado
// (mensagens_personalizadas.template_whatsapp), calculados a partir da
// categoria/mensagemId já resolvidos por montarJobDisparo.
async function resolverRoteamentoETemplate(categoria, mensagemId) {
    // Regra marcada pra própria Mensagem Personalizada (Painel de Controle)
    // vence a regra antiga por categoria.
    let numerosPermitidosIds = await idsRoteamentoDaMensagem(mensagemId);
    if (!numerosPermitidosIds && categoria) {
        const regra = await db.get('SELECT numeros_ids FROM disparo_roteamento WHERE campanha_chave = ?', categoria);
        if (regra?.numeros_ids) numerosPermitidosIds = regra.numeros_ids.split(',').filter(Boolean).map(Number);
    }
    let templateWhatsapp = null;
    let templateMediaPath = null;
    if (mensagemId) {
        const msgRow = await db.get('SELECT template_whatsapp, media_path FROM mensagens_personalizadas WHERE id = ?', Number(mensagemId));
        if (msgRow?.template_whatsapp) {
            try { templateWhatsapp = JSON.parse(msgRow.template_whatsapp); } catch (_) { }
        }
        // Template com imagem no cabeçalho (ex: resgate_exalunos) precisa mandar
        // essa imagem em TODO envio, não só na aprovação — ver comentário em
        // enviarTemplateWhatsappCloud. media_path é da Mensagem Personalizada
        // ORIGINAL vinculada ao template, não do mediaFile que o operador
        // eventualmente sobe pro Disparo (esse aí segue sem suporte via API).
        templateMediaPath = msgRow?.media_path || null;
    }
    return { numerosPermitidosIds, templateWhatsapp, templateMediaPath };
}

app.post('/api/broadcast/start', upload.single('media'), async (req, res) => {
    // Disparo é feito pelo pool de Números de Envio, dedicados a isso (ver
    // POOL DE NÚMEROS PARA DISPARO). TEMPORÁRIO (pedido do usuário): nesse
    // primeiro momento, enquanto o pool ainda está sendo montado, o
    // principal também libera o Disparo — ver mesmo fallback em
    // proximoClienteDoPool. Remover o "|| isConnected" assim que o pool
    // tiver números suficientes conectados.
    const algumPoolConectado = [...poolClients.values()].some(e => e.status === 'connected');
    if (!algumPoolConectado && !isConnected && !(await cloudApiDisponivelParaDisparo())) {
        return res.status(400).json({ error: 'Nenhum número de disparo conectado. Conecte pelo menos um em "Números de Envio" antes de disparar.' });
    }

    let dadosJob;
    try { dadosJob = montarJobDisparo(req); } catch (e) { return res.status(400).json({ error: e.message }); }
    const { listaNumeros, mensagem, delay_ms, delay_modo, delay_velocidade, categoria, mensagemId, descricaoFinal } = dadosJob;
    const { numerosPermitidosIds, templateWhatsapp, templateMediaPath } = await resolverRoteamentoETemplate(categoria, mensagemId);

    const mediaFile = req.file ? { path: req.file.path, mimetype: req.file.mimetype, filename: req.file.originalname } : null;
    const job = { listaNumeros, mensagem, mediaFile, delay_ms, delay_modo, delay_velocidade, numerosPermitidosIds, descricao: descricaoFinal, templateWhatsapp, templateMediaPath, mensagemId };

    if (broadcastRunning) {
        filaDisparos.push(job);
        io.emit('broadcast_fila_atualizada', { tamanho: filaDisparos.length });
        return res.json({ success: true, queued: true, posicaoNaFila: filaDisparos.length, total: listaNumeros.length });
    }

    res.json({ success: true, queued: false, total: listaNumeros.length });
    iniciarBroadcast(job);
});

// Agenda um Disparo pra rodar sozinho numa data/horário futuros — mesma
// configuração da tela (números, mensagem, mídia, intervalo), só que fica
// guardada até chegar a hora (ver checarDisparosAgendados). Roteamento e
// template são resolvidos de novo NA HORA do disparo de verdade (não agora),
// já que a regra pode mudar entre o agendamento e a execução.
app.post('/api/broadcast/agendar', upload.single('media'), async (req, res) => {
    let dadosJob;
    try { dadosJob = montarJobDisparo(req); } catch (e) { return res.status(400).json({ error: e.message }); }
    const { data, horario } = req.body;
    if (!data || !horario) return res.status(400).json({ error: 'Data e horário são obrigatórios.' });
    const agora = moment.tz('America/Sao_Paulo');
    const alvo = moment.tz(`${data} ${horario}`, 'YYYY-MM-DD HH:mm', 'America/Sao_Paulo');
    if (!alvo.isValid() || alvo.isBefore(agora)) {
        return res.status(400).json({ error: 'Escolha uma data/horário no futuro.' });
    }

    const { listaNumeros, mensagem, delay_ms, delay_modo, delay_velocidade, categoria, mensagemId, descricaoFinal } = dadosJob;
    const mediaFile = req.file ? { path: req.file.path, mimetype: req.file.mimetype, filename: req.file.originalname } : null;
    const jobJson = JSON.stringify({ listaNumeros, mensagem, mediaFile, delay_ms, delay_modo, delay_velocidade, categoria, mensagemId, descricao: descricaoFinal });

    const resultado = await db.run(
        'INSERT INTO disparos_agendados (descricao, total, data, horario, job_json) VALUES (?, ?, ?, ?, ?)',
        [descricaoFinal, listaNumeros.length, data, horario, jobJson]
    );
    io.emit('disparos_agendados_atualizados');
    res.json({ success: true, id: resultado.lastID });
});

app.get('/api/broadcast/agendados', async (req, res) => {
    const lista = await db.all("SELECT id, descricao, total, data, horario, criado_em FROM disparos_agendados WHERE executado = 0 ORDER BY data ASC, horario ASC");
    res.json(lista);
});

app.delete('/api/broadcast/agendados/:id', async (req, res) => {
    const row = await db.get('SELECT job_json FROM disparos_agendados WHERE id = ? AND executado = 0', req.params.id);
    if (!row) return res.status(404).json({ error: 'Agendamento não encontrado (ou já foi disparado).' });
    try {
        const job = JSON.parse(row.job_json);
        if (job.mediaFile?.path && fs.existsSync(job.mediaFile.path)) fs.unlinkSync(job.mediaFile.path);
    } catch (_) { }
    await db.run('DELETE FROM disparos_agendados WHERE id = ?', req.params.id);
    io.emit('disparos_agendados_atualizados');
    res.json({ success: true });
});

// A cada minuto, dispara sozinho quem já bateu a data/horário agendados —
// mesma granularidade/estilo do checarProgramacoes. Marca executado ANTES de
// chamar iniciarBroadcast pra nunca disparar a mesma linha duas vezes (ex:
// dois ticks do interval competindo).
async function checarDisparosAgendados() {
    if (!db) return;
    const algumPoolConectado = [...poolClients.values()].some(e => e.status === 'connected');
    if (!algumPoolConectado && !isConnected && !(await cloudApiDisponivelParaDisparo())) return; // tenta de novo no próximo minuto
    try {
        const agora = moment.tz('America/Sao_Paulo');
        const hojeYMD = agora.format('YYYY-MM-DD');
        const minutoAtual = agora.hours() * 60 + agora.minutes();
        const pendentes = await db.all('SELECT * FROM disparos_agendados WHERE executado = 0');
        for (const d of pendentes) {
            if (d.data > hojeYMD) continue;
            if (d.data === hojeYMD) {
                const [h, m] = d.horario.split(':').map(Number);
                if (minutoAtual < h * 60 + m) continue;
            }
            await db.run('UPDATE disparos_agendados SET executado = 1 WHERE id = ?', d.id);
            io.emit('disparos_agendados_atualizados');
            console.log(`🗓️ Disparo agendado #${d.id} (${d.descricao || 'sem descrição'}): disparando...`);
            let jobSalvo;
            try { jobSalvo = JSON.parse(d.job_json); } catch (e) { console.error(`Erro ao ler disparo agendado #${d.id}:`, e.message); continue; }
            const { numerosPermitidosIds, templateWhatsapp, templateMediaPath } = await resolverRoteamentoETemplate(jobSalvo.categoria, jobSalvo.mensagemId);
            const job = { ...jobSalvo, numerosPermitidosIds, templateWhatsapp, templateMediaPath };
            if (broadcastRunning) {
                filaDisparos.push(job);
                io.emit('broadcast_fila_atualizada', { tamanho: filaDisparos.length });
            } else {
                iniciarBroadcast(job);
            }
        }
    } catch (e) {
        console.error('Erro ao checar disparos agendados:', e.message);
    }
}
setInterval(checarDisparosAgendados, 60 * 1000);

app.post('/api/broadcast/stop', (req, res) => {
    broadcastRunning = false;
    broadcastPaused = false;
    // "Parar" cancela tudo, não só a lista atual — sem isso, um disparo
    // enfileirado começaria sozinho logo em seguida, surpreendendo quem
    // clicou Parar justamente pra não mandar mais nada.
    const tinhaFila = filaDisparos.length > 0;
    filaDisparos = [];
    if (tinhaFila) io.emit('broadcast_fila_atualizada', { tamanho: 0 });
    res.json({ success: true });
});

// Pausar/Retomar: diferente de Parar, não cancela nada — só segura o envio
// do próximo contato até alguém retomar (ver o while no laço de
// iniciarBroadcast). Útil pra disparos grandes/demorados sem perder o lugar
// na lista.
app.post('/api/broadcast/pause', (req, res) => {
    if (!broadcastRunning) return res.status(400).json({ error: 'Nenhum disparo em andamento.' });
    broadcastPaused = true;
    broadcastProgress.paused = true;
    io.emit('broadcast_progress', broadcastProgress);
    res.json({ success: true });
});

app.post('/api/broadcast/resume', (req, res) => {
    if (!broadcastRunning) return res.status(400).json({ error: 'Nenhum disparo em andamento.' });
    broadcastPaused = false;
    broadcastProgress.paused = false;
    io.emit('broadcast_progress', broadcastProgress);
    res.json({ success: true });
});

app.post('/api/pairing-code', async (req, res) => {
    const { telefone } = req.body;
    if (!telefone) return res.status(400).json({ error: 'Informe o número de telefone.' });
    if (!PRINCIPAL_HABILITADO) return res.status(400).json({ error: 'Pareamento via QR está temporariamente desabilitado — só a API Oficial está ativa.' });
    if (!clientReadyForPairing) return res.status(400).json({ error: 'Aguarde o QR Code aparecer antes de solicitar o código.' });
    try {
        // Remove tudo exceto dígitos
        const numero = String(telefone).replace(/\D/g, '');
        const code = await client.requestPairingCode(numero);
        console.log(`🔑 Código de pareamento gerado: ${code}`);
        res.json({ code });
    } catch (err) {
        console.error('Erro ao gerar código de pareamento:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// Rota TEMPORÁRIA para validar manualmente (Postman/curl) o Pix de uma parcela: o GymFit gera a cobrança no Santander e devolve o "copia e cola".
// Não é chamada por nenhum lugar do robô. Remover (ou proteger) quando o Pix entrar no fluxo automático do WhatsApp.
// Aceita "parcela" (id da parcela, vindo de obterParcelasEmAberto) ou o nome antigo "movparcela".
app.post(['/api/gymfit/teste-pix', '/api/pacto/teste-pix'], async (req, res) => {
    const parcela = req.body.parcela || req.body.movparcela;
    if (!parcela) return res.status(400).json({ error: 'Informe "parcela" (id da parcela em aberto, como vem de obterParcelasEmAberto).' });
    try {
        const resultado = await gerarPixParcela(parcela);
        res.json(resultado);
    } catch (err) {
        console.error('❌ Erro ao testar geração de link Pix Santander:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// Importação em massa Contatos ← Pacto. A API da Pacto não tem endpoint de
// listagem (só busca por matrícula exata — testado ao vivo), então varremos
// um intervalo de matrículas numéricas em paralelo (a faixa 000001–009000
// cobre com folga o intervalo real de matrículas usadas, amostrado manualmente antes de
// implementar isso). Roda em background — várias milhares de chamadas
// levariam minutos demais pra segurar a requisição HTTP do dashboard aberta.
let pactoImportRunning = false;
let pactoImportProgress = { total: 0, verificadas: 0, importados: 0, ja_existiam: 0, sem_telefone: 0, nao_encontrados: 0, running: false };
const PACTO_IMPORT_MATRICULA_MIN = 1;
const PACTO_IMPORT_MATRICULA_MAX = 9000;
const PACTO_IMPORT_CONCORRENCIA = 5;

app.get('/api/pacto/importar-contatos/status', (req, res) => res.json(pactoImportProgress));

async function processarImportacaoPactoContatos() {
    if (pactoImportRunning) return;
    const total = PACTO_IMPORT_MATRICULA_MAX - PACTO_IMPORT_MATRICULA_MIN + 1;
    pactoImportRunning = true;
    pactoImportProgress = { total, verificadas: 0, importados: 0, ja_existiam: 0, sem_telefone: 0, nao_encontrados: 0, running: true };
    io.emit('pacto_import_progress', pactoImportProgress);

    async function processarMatricula(numero) {
        const matricula = String(numero).padStart(6, '0');
        try {
            const aluno = await buscarAlunoPorMatricula(matricula);
            if (!aluno) { pactoImportProgress.nao_encontrados++; return; }

            const telefone = normalizarTelefoneImportado(aluno.pessoa?.telefones?.[0]?.numero);
            if (!telefone) { pactoImportProgress.sem_telefone++; return; }

            const dataNascimento = aluno.pessoa?.datanasc ? String(aluno.pessoa.datanasc).slice(0, 10) : null;

            const existente = await db.get(
                'SELECT telefone, data_nascimento FROM leads WHERE telefone = ? OR telefone = ? OR telefone = ?',
                [telefone, `${telefone}@c.us`, `${telefone}@lid`]
            );

            // UPSERT atômico (em vez do antigo "confere, depois decide INSERT
            // ou UPDATE" em dois passos separados) — fecha uma janela de
            // corrida real: se uma mensagem de WhatsApp desse mesmo aluno
            // chegasse (registerLead) bem entre o SELECT acima e um INSERT
            // separado, os dois processos inseriam ao mesmo tempo e criavam
            // DUAS linhas pro mesmo telefone — foi exatamente o que aconteceu
            // com pelo menos 3 contatos (telefone é PRIMARY KEY, mas com dois
            // INSERTs concorrentes sem essa proteção, ambos passavam). Só
            // completa data_nascimento se estiver faltando, sem tocar em
            // nome/matrícula pra não sobrescrever edição manual de quem já existia.
            await db.run(
                `INSERT INTO leads (telefone, nome, origem, matricula, data_nascimento) VALUES (?, ?, 'pacto', ?, ?)
                     ON CONFLICT(telefone) DO UPDATE SET data_nascimento = excluded.data_nascimento
                     WHERE leads.data_nascimento IS NULL AND excluded.data_nascimento IS NOT NULL`,
                [telefone, aluno.pessoa?.nome || null, aluno.matricula || matricula, dataNascimento]
            );

            if (existente) {
                pactoImportProgress.ja_existiam++;
            } else {
                leadsSet.add(telefone);
                stats.leads++;
                pactoImportProgress.importados++;
            }
        } catch (err) {
            console.error(`❌ Erro ao importar matrícula ${matricula} do Pacto:`, err.message);
            pactoImportProgress.nao_encontrados++;
        }
    }

    let atual = PACTO_IMPORT_MATRICULA_MIN;
    while (atual <= PACTO_IMPORT_MATRICULA_MAX && pactoImportRunning) {
        const lote = [];
        for (let i = 0; i < PACTO_IMPORT_CONCORRENCIA && atual <= PACTO_IMPORT_MATRICULA_MAX; i++, atual++) {
            lote.push(processarMatricula(atual));
        }
        await Promise.all(lote);
        pactoImportProgress.verificadas += lote.length;
        io.emit('pacto_import_progress', pactoImportProgress);
    }

    pactoImportProgress.running = false;
    pactoImportRunning = false;
    io.emit('stats', stats);
    io.emit('pacto_import_progress', pactoImportProgress);
    io.emit('pacto_import_done', pactoImportProgress);
    console.log(`✅ Importação Pacto finalizada: ${pactoImportProgress.importados} novos contatos de ${pactoImportProgress.verificadas} matrículas verificadas.`);
}

app.post('/api/pacto/importar-contatos', (req, res) => {
    if (pactoImportRunning) return res.status(400).json({ error: 'Uma importação do Pacto já está em andamento.' });
    res.json({ success: true, total: PACTO_IMPORT_MATRICULA_MAX - PACTO_IMPORT_MATRICULA_MIN + 1 });
    processarImportacaoPactoContatos().catch(e => console.error('Erro ao importar contatos do Pacto:', e.message));
});

// =====================================
// PACTO — ALUNOS ATIVOS x EX-ALUNOS
// =====================================
// Duas etapas separadas de propósito: 1) varrer o Pacto e guardar quem está
// ativo AGORA (pacto_alunos_ativos, sempre substituída do zero a cada
// varredura — nunca acumula quem deixou de ser ativo); 2) só quando o admin
// clicar "Atualizar Contatos", aplicar as etiquetas em cima do que já foi
// varrido. Sem essa separação, a varredura (que já demora minutos por causa
// da falta de endpoint de listagem em massa da Pacto, ver comentário em
// processarImportacaoPactoContatos) forçaria etiquetar milhares de contatos
// no meio do processo, misturando as duas responsabilidades.
const NOME_ETIQUETA_ATIVO = 'Ativo';
const NOME_ETIQUETA_EX_ALUNO = 'Ex-Aluno';
async function garantirEtiquetaAtivo() {
    const existente = await db.get('SELECT id FROM etiquetas WHERE LOWER(nome) = LOWER(?)', NOME_ETIQUETA_ATIVO);
    if (existente) return existente.id;
    const result = await db.run('INSERT INTO etiquetas (nome, cor) VALUES (?, ?)', [NOME_ETIQUETA_ATIVO, '#22c55e']);
    return result.lastID;
}
async function garantirEtiquetaExAluno() {
    const existente = await db.get('SELECT id FROM etiquetas WHERE LOWER(nome) = LOWER(?)', NOME_ETIQUETA_EX_ALUNO);
    if (existente) return existente.id;
    const result = await db.run('INSERT INTO etiquetas (nome, cor) VALUES (?, ?)', [NOME_ETIQUETA_EX_ALUNO, '#6b7280']);
    return result.lastID;
}

// Fila de renomeação de contato no WhatsApp (grava nome oficial da Pacto na
// agenda do celular pareado, client.saveOrEditAddressbookContact). Só entra
// na fila quem é lead NOVO vindo da varredura de Ativos — processada
// sequencialmente (nunca em paralelo) com delay de FAIXAS_VELOCIDADE.medio
// entre cada um, porque é uma escrita na agenda (ação que o WhatsApp nunca
// viu em massa nessa conta), mais sensível a rajada do que só enviar mensagem.
const filaRenomeioContatoWhatsApp = [];
let filaRenomeioProcessando = false;

function enfileirarRenomeioContatoWhatsApp(telefone, nomeCompleto) {
    if (!nomeCompleto || !nomeCompleto.trim()) return;
    filaRenomeioContatoWhatsApp.push({ telefone, nomeCompleto: nomeCompleto.trim() });
    processarFilaRenomeioContatoWhatsApp();
}

// Renomeia em TODOS os números conectados (principal + pool de disparo) —
// contas diferentes, sem risco de bloqueio cruzado entre elas, por isso o
// fan-out por contato roda em paralelo; o throttle vale é entre um contato
// e o próximo, pra cada conta não escrever na agenda rápido demais sozinha.
async function processarFilaRenomeioContatoWhatsApp() {
    if (filaRenomeioProcessando) return;
    filaRenomeioProcessando = true;
    try {
        while (filaRenomeioContatoWhatsApp.length > 0) {
            const { telefone, nomeCompleto } = filaRenomeioContatoWhatsApp.shift();
            const partes = nomeCompleto.split(' ').filter(Boolean);
            const primeiroNome = partes[0] || nomeCompleto;
            const sobrenome = partes.slice(1).join(' ');

            const clientesConectados = [];
            if (isConnected && client) clientesConectados.push(client);
            for (const entry of poolClients.values()) {
                if (entry.status === 'connected' && entry.client) clientesConectados.push(entry.client);
            }

            await Promise.all(clientesConectados.map(async (c) => {
                try {
                    await c.saveOrEditAddressbookContact(telefone, primeiroNome, sobrenome, true);
                } catch (err) {
                    console.error(`❌ Erro ao renomear contato ${telefone} no WhatsApp:`, err.message);
                }
            }));

            if (filaRenomeioContatoWhatsApp.length > 0) {
                const [min, max] = FAIXAS_VELOCIDADE.medio;
                await delay(min + Math.random() * (max - min));
            }
        }
    } finally {
        filaRenomeioProcessando = false;
    }
}

let pactoAtivosRunning = false;
let pactoAtivosProgress = { total: 0, verificadas: 0, ativos: 0, sem_telefone: 0, nao_encontrados: 0, running: false };

app.get('/api/pacto/ativos/status', (req, res) => res.json(pactoAtivosProgress));

// Mesma varredura por faixa de matrícula do importador geral (a API da Pacto
// não tem endpoint de listagem, ver comentário lá em cima) — só que aqui
// filtra por situacao.codigo === 'AT' e guarda o resultado em
// pacto_alunos_ativos (limpa e repovoa do zero a cada rodada, pra nunca
// sobrar quem deixou de ser ativo desde a última varredura). Também
// aproveita pra já importar/atualizar o lead, igual ao importador geral —
// assim um aluno ativo que ainda não é contato já entra pronto pra
// automação assim que a etiqueta "Ativo" for aplicada no passo seguinte.
async function processarVarreduraAlunosAtivosPacto() {
    if (pactoAtivosRunning) return;
    const total = PACTO_IMPORT_MATRICULA_MAX - PACTO_IMPORT_MATRICULA_MIN + 1;
    pactoAtivosRunning = true;
    pactoAtivosProgress = { total, verificadas: 0, ativos: 0, sem_telefone: 0, nao_encontrados: 0, running: true };
    io.emit('pacto_ativos_progress', pactoAtivosProgress);

    await db.run('DELETE FROM pacto_alunos_ativos');

    async function processarMatricula(numero) {
        const matricula = String(numero).padStart(6, '0');
        try {
            const aluno = await buscarAlunoPorMatricula(matricula);
            if (!aluno || aluno.situacao?.codigo !== 'AT') { pactoAtivosProgress.nao_encontrados++; return; }

            const telefone = normalizarTelefoneImportado(aluno.pessoa?.telefones?.[0]?.numero);
            if (!telefone) { pactoAtivosProgress.sem_telefone++; return; }

            // Só é "contato novo entrando na lista" se ainda não existia — sem
            // esse check, toda rodada da varredura (que roda do zero sempre)
            // reenfileiraria TODOS os ativos pra renomear no WhatsApp de novo.
            const jaEraLead = await db.get(
                'SELECT 1 FROM leads WHERE telefone = ? OR telefone = ? OR telefone = ?',
                [telefone, `${telefone}@c.us`, `${telefone}@lid`]
            );

            const dataNascimento = aluno.pessoa?.datanasc ? String(aluno.pessoa.datanasc).slice(0, 10) : null;
            await db.run(
                `INSERT INTO leads (telefone, nome, origem, matricula, data_nascimento) VALUES (?, ?, 'pacto', ?, ?)
                     ON CONFLICT(telefone) DO UPDATE SET data_nascimento = excluded.data_nascimento
                     WHERE leads.data_nascimento IS NULL AND excluded.data_nascimento IS NOT NULL`,
                [telefone, aluno.pessoa?.nome || null, aluno.matricula || matricula, dataNascimento]
            );
            leadsSet.add(telefone);

            if (!jaEraLead && aluno.pessoa?.nome) {
                enfileirarRenomeioContatoWhatsApp(telefone, aluno.pessoa.nome);
            }

            await db.run(
                `INSERT INTO pacto_alunos_ativos (telefone, nome, matricula, atualizado_em) VALUES (?, ?, ?, CURRENT_TIMESTAMP)
                     ON CONFLICT(telefone) DO UPDATE SET nome = excluded.nome, matricula = excluded.matricula, atualizado_em = CURRENT_TIMESTAMP`,
                [telefone, aluno.pessoa?.nome || null, aluno.matricula || matricula]
            );
            pactoAtivosProgress.ativos++;
        } catch (err) {
            console.error(`❌ Erro ao verificar matrícula ${matricula} (varredura de ativos):`, err.message);
            pactoAtivosProgress.nao_encontrados++;
        }
    }

    let atual = PACTO_IMPORT_MATRICULA_MIN;
    while (atual <= PACTO_IMPORT_MATRICULA_MAX && pactoAtivosRunning) {
        const lote = [];
        for (let i = 0; i < PACTO_IMPORT_CONCORRENCIA && atual <= PACTO_IMPORT_MATRICULA_MAX; i++, atual++) {
            lote.push(processarMatricula(atual));
        }
        await Promise.all(lote);
        pactoAtivosProgress.verificadas += lote.length;
        io.emit('pacto_ativos_progress', pactoAtivosProgress);
    }

    pactoAtivosProgress.running = false;
    pactoAtivosRunning = false;
    io.emit('pacto_ativos_progress', pactoAtivosProgress);
    io.emit('pacto_ativos_done', pactoAtivosProgress);
    console.log(`✅ Varredura de alunos ativos finalizada: ${pactoAtivosProgress.ativos} ativos encontrados de ${pactoAtivosProgress.verificadas} matrículas verificadas.`);
}

app.post('/api/pacto/ativos/importar', (req, res) => {
    if (pactoAtivosRunning) return res.status(400).json({ error: 'Uma varredura de alunos ativos já está em andamento.' });
    res.json({ success: true, total: PACTO_IMPORT_MATRICULA_MAX - PACTO_IMPORT_MATRICULA_MIN + 1 });
    processarVarreduraAlunosAtivosPacto().catch(e => console.error('Erro na varredura de alunos ativos:', e.message));
});

// "Atualizar Contatos": aplica as etiquetas em cima do que a última
// varredura encontrou — quem está em pacto_alunos_ativos vira "Ativo"; quem
// já tem matrícula (ou seja, já foi aluno alguma vez) mas NÃO está na lista
// vira "Ex-Aluno". Contato sem matrícula nunca foi aluno de verdade — não
// faz sentido rotular como "Ex-Aluno", então fica de fora dos dois lados.
async function aplicarEtiquetasAtivosExAluno() {
    const ativoId = await garantirEtiquetaAtivo();
    const exAlunoId = await garantirEtiquetaExAluno();

    const ativos = await db.all('SELECT telefone, matricula FROM pacto_alunos_ativos');
    for (const { telefone } of ativos) {
        await aplicarEtiquetaContato(telefone, ativoId);
        await removerEtiquetaContato(telefone, exAlunoId);
    }

    // Decide Ativo x Ex-Aluno por MATRÍCULA, não pelo telefone bruto — o
    // telefone em `leads` pode divergir do telefone que veio na varredura de
    // pacto_alunos_ativos pro MESMO aluno (trocou de número, cadastro
    // desatualizado de um lado só) sem que isso signifique que ele não é mais
    // aluno. Comparar telefone==telefone marcava gente ativa como Ex-Aluno
    // nesse caso (ex real: Angelo Miguel Welter, matrícula 7034, ativo no
    // Pacto com telefone diferente do que está salvo aqui em leads — entrou
    // errado até no sorteio de Resgate Ex-Alunos). Leading-zero-safe (matrícula
    // é TEXT e pode vir com ou sem zeros à esquerda dos dois lados) — mesmo
    // padrão usado no Relatório de Erros de WhatsApp.
    const matriculasAtivas = new Set(ativos.map(r => parseInt(r.matricula, 10)).filter(n => !isNaN(n)));
    const leadsComMatricula = await db.all("SELECT telefone, matricula FROM leads WHERE matricula IS NOT NULL AND TRIM(matricula) != ''");
    let exAlunosCount = 0;
    for (const { telefone, matricula } of leadsComMatricula) {
        const num = parseInt(matricula, 10);
        if (!isNaN(num) && matriculasAtivas.has(num)) {
            await aplicarEtiquetaContato(telefone, ativoId);
            await removerEtiquetaContato(telefone, exAlunoId);
        } else {
            await aplicarEtiquetaContato(telefone, exAlunoId);
            await removerEtiquetaContato(telefone, ativoId);
            exAlunosCount++;
        }
    }

    return { ativos: ativos.length, exAlunos: exAlunosCount };
}

app.post('/api/pacto/ativos/atualizar-contatos', async (req, res) => {
    try {
        const resultado = await aplicarEtiquetasAtivosExAluno();
        res.json({ success: true, ...resultado });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Versão combinada (varre + já etiqueta em seguida) — usada pela Programação
// automática, já que nesse caso ninguém vai clicar "Atualizar Contatos" na
// sequência. Os botões manuais continuam em duas etapas separadas de
// propósito (ver comentário acima de processarVarreduraAlunosAtivosPacto).
async function processarVarreduraEAtualizarAtivos() {
    await processarVarreduraAlunosAtivosPacto();
    await aplicarEtiquetasAtivosExAluno();
}

// =====================================
// PACTO — ALUNOS ATIVOS COM PARCELAS ATRASADAS
// =====================================
// Etiqueta "Inadimplente" já existe no sistema (usada manualmente até aqui) —
// reaproveitamos ela em vez de criar uma nova, mesmo padrão de
// garantirEtiquetaAniversariante: busca por nome, só cria se não existir.
const NOME_ETIQUETA_INADIMPLENTE = 'Inadimplente';
async function garantirEtiquetaInadimplente() {
    const existente = await db.get('SELECT id FROM etiquetas WHERE LOWER(nome) = LOWER(?)', NOME_ETIQUETA_INADIMPLENTE);
    if (existente) return existente.id;
    const result = await db.run('INSERT INTO etiquetas (nome, cor) VALUES (?, ?)', [NOME_ETIQUETA_INADIMPLENTE, '#EF4444']);
    return result.lastID;
}

// "Parcela Atrasada" — mesma varredura de inadimplência, mas pra quem está
// com atraso mais recente (até 30 dias). Duas etiquetas separadas pra dar
// pra montar duas Automações de cobrança diferentes (tom mais brando pra
// quem venceu há pouco, mais firme pra quem já passou de 30 dias).
const NOME_ETIQUETA_PARCELA_ATRASADA = 'Parcela Atrasada';
const LIMITE_DIAS_ATRASO_LONGO = 30;
async function garantirEtiquetaParcelaAtrasada() {
    const existente = await db.get('SELECT id FROM etiquetas WHERE LOWER(nome) = LOWER(?)', NOME_ETIQUETA_PARCELA_ATRASADA);
    if (existente) return existente.id;
    const result = await db.run('INSERT INTO etiquetas (nome, cor) VALUES (?, ?)', [NOME_ETIQUETA_PARCELA_ATRASADA, '#f59e0b']);
    return result.lastID;
}

let pactoInadimplentesRunning = false;
let pactoInadimplentesProgress = { total: 0, verificados: 0, inadimplentes: 0, parcelasAtrasadas: 0, running: false };

app.get('/api/pacto/inadimplentes/status', async (req, res) => {
    // Última varredura concluída fica salva em `configuracoes` (sobrevive a
    // reinício/deploy) — pactoInadimplentesProgress é só o estado em memória
    // da varredura atual/mais recente desde que o processo subiu.
    const row = await db.get("SELECT valor FROM configuracoes WHERE chave = 'pacto_inadimplentes_ultima_atualizacao'");
    res.json({ ...pactoInadimplentesProgress, ultima_atualizacao: row?.valor || null });
});

app.get('/api/pacto/inadimplentes', async (req, res) => {
    const lista = await db.all('SELECT * FROM pacto_inadimplentes ORDER BY dias_atraso_mais_antiga DESC');
    res.json(lista);
});

// Remoção manual: some da lista e desvincula a etiqueta (seja "Inadimplente"
// ou "Parcela Atrasada" — remove as duas, sem custo remover a que ele não
// tinha) na hora. Se ele ainda estiver mesmo em atraso, volta a aparecer na
// próxima verificação (Integração → Atualizar Lista) — isso aqui só limpa a leitura atual.
app.delete('/api/pacto/inadimplentes/:telefone', async (req, res) => {
    const { telefone } = req.params;
    try {
        const etiquetaLongaId = await garantirEtiquetaInadimplente();
        const etiquetaRecenteId = await garantirEtiquetaParcelaAtrasada();
        await removerEtiquetaContato(telefone, etiquetaLongaId);
        await removerEtiquetaContato(telefone, etiquetaRecenteId);
        await db.run('DELETE FROM pacto_inadimplentes WHERE telefone = ?', telefone);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Varre os contatos que já têm matrícula conhecida (vindos do import anterior
// ou cadastro manual) — mais rápido que escanear a faixa de matrículas
// inteira de novo, já que só interessa quem já sabemos que é aluno. Pra cada
// um: confere se está "Ativo" no Pacto e se tem parcela vencida; se sim,
// aplica a etiqueta "Inadimplente" e guarda no cache local; se não (ou não
// está mais ativo), remove a etiqueta SE foi este sistema quem aplicou
// (rastreado pela própria linha em pacto_inadimplentes) — não mexe em quem
// foi etiquetado manualmente por outro motivo.
async function processarInadimplentesPacto() {
    if (pactoInadimplentesRunning) return;
    pactoInadimplentesRunning = true;
    const contatos = await db.all("SELECT telefone, matricula FROM leads WHERE matricula IS NOT NULL AND matricula != ''");
    const etiquetaLongaId = await garantirEtiquetaInadimplente();
    const etiquetaRecenteId = await garantirEtiquetaParcelaAtrasada();
    // "Vence Hoje" sai da MESMA varredura — usa a mesma chamada de
    // obterParcelasEmAberto já feita pra cada aluno, só classificando o
    // resultado numa terceira categoria, em vez de rodar o scan completo
    // (~3800 contatos, lento) de novo só pra isso.
    const etiquetaVenceHojeId = await garantirEtiquetaVenceHoje();
    const hojeYMD = moment.tz('America/Sao_Paulo').format('YYYY-MM-DD');

    pactoInadimplentesProgress = { total: contatos.length, verificados: 0, inadimplentes: 0, parcelasAtrasadas: 0, vencemHoje: 0, running: true };
    io.emit('pacto_inadimplentes_progress', pactoInadimplentesProgress);

    const CONCORRENCIA = 5;
    let indice = 0;

    async function processarContato(contato) {
        // normalizarTelefoneBR (não só tirar @c.us/@lid) — leads.telefone pode
        // estar salvo sem o 9º dígito (import antigo do Pacto, ver migração de
        // mesclarGrupoDeTelefones); sem isso, essa varredura cria/atualiza a
        // etiqueta num telefone diferente do que o contato realmente conversa,
        // gerando uma conversa fantasma separada da real.
        const numLimpo = normalizarTelefoneBR(contato.telefone.replace('@c.us', '').replace('@lid', ''));
        try {
            const aluno = await buscarAlunoPorMatricula(contato.matricula);
            const estaAtivo = aluno?.situacao?.codigo === 'AT';
            let parcelas = [];
            if (estaAtivo) {
                parcelas = (await obterParcelasEmAberto(aluno.pessoa.codigo)) || [];
            }
            const parcelasVencidas = parcelas.filter(p => p.vencida);
            const parcelasHoje = parcelas.filter(p =>
                p.dataVencimentoDt && moment.tz(p.dataVencimentoDt, 'America/Sao_Paulo').format('YYYY-MM-DD') === hojeYMD
            );

            const jaEstavaNoCache = await db.get('SELECT 1 FROM pacto_inadimplentes WHERE telefone = ?', numLimpo);

            if (estaAtivo && parcelasVencidas.length > 0) {
                const valorTotal = parcelasVencidas.reduce((soma, p) => soma + (p.valor || 0), 0);
                const maisAntiga = Math.min(...parcelasVencidas.map(p => p.dataVencimentoDt));
                const diasAtraso = Math.floor((Date.now() - maisAntiga) / 86400000);
                await db.run(
                    `INSERT INTO pacto_inadimplentes (telefone, nome, matricula, qtd_parcelas_atrasadas, valor_total_atrasado, dias_atraso_mais_antiga, atualizado_em)
                     VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                     ON CONFLICT(telefone) DO UPDATE SET nome = excluded.nome, matricula = excluded.matricula,
                        qtd_parcelas_atrasadas = excluded.qtd_parcelas_atrasadas, valor_total_atrasado = excluded.valor_total_atrasado,
                        dias_atraso_mais_antiga = excluded.dias_atraso_mais_antiga, atualizado_em = CURRENT_TIMESTAMP`,
                    [numLimpo, aluno.pessoa?.nome || null, aluno.matricula || contato.matricula, parcelasVencidas.length, valorTotal, diasAtraso]
                );
                // Etiqueta certa pelo tempo de atraso — e sempre remove a OUTRA,
                // pro caso de ter mudado de faixa desde a última varredura (pagou
                // a parcela mais antiga e a próxima com menos dias virou a mais
                // velha, por exemplo). Remover uma etiqueta que o contato não tem
                // é um DELETE de 0 linhas, sem custo real.
                if (diasAtraso > LIMITE_DIAS_ATRASO_LONGO) {
                    await aplicarEtiquetaContato(numLimpo, etiquetaLongaId);
                    await removerEtiquetaContato(numLimpo, etiquetaRecenteId);
                    pactoInadimplentesProgress.inadimplentes++;
                } else {
                    await aplicarEtiquetaContato(numLimpo, etiquetaRecenteId);
                    await removerEtiquetaContato(numLimpo, etiquetaLongaId);
                    pactoInadimplentesProgress.parcelasAtrasadas++;
                }
            } else if (jaEstavaNoCache) {
                // Não é mais ativo ou já quitou as parcelas — some do cache e das
                // duas etiquetas (só porque sabemos que fomos nós que aplicamos).
                await db.run('DELETE FROM pacto_inadimplentes WHERE telefone = ?', numLimpo);
                await removerEtiquetaContato(numLimpo, etiquetaLongaId);
                await removerEtiquetaContato(numLimpo, etiquetaRecenteId);
            }

            // "Vence Hoje" é independente da inadimplência: um aluno pode estar
            // em dia e ainda assim ter uma parcela vencendo hoje (aviso
            // antecipado, não cobrança), ou até ter as duas etiquetas ao mesmo
            // tempo (uma parcela antiga em atraso + uma nova vencendo hoje).
            const jaEstavaNoCacheHoje = await db.get('SELECT 1 FROM pacto_vencem_hoje WHERE telefone = ?', numLimpo);
            if (estaAtivo && parcelasHoje.length > 0) {
                const valorHoje = parcelasHoje.reduce((soma, p) => soma + (p.valor || 0), 0);
                await db.run(
                    `INSERT INTO pacto_vencem_hoje (telefone, nome, matricula, qtd_parcelas, valor_total, atualizado_em)
                     VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                     ON CONFLICT(telefone) DO UPDATE SET nome = excluded.nome, matricula = excluded.matricula,
                        qtd_parcelas = excluded.qtd_parcelas, valor_total = excluded.valor_total, atualizado_em = CURRENT_TIMESTAMP`,
                    [numLimpo, aluno.pessoa?.nome || null, aluno.matricula || contato.matricula, parcelasHoje.length, valorHoje]
                );
                await aplicarEtiquetaContato(numLimpo, etiquetaVenceHojeId);
                pactoInadimplentesProgress.vencemHoje++;
            } else if (jaEstavaNoCacheHoje) {
                await db.run('DELETE FROM pacto_vencem_hoje WHERE telefone = ?', numLimpo);
                await removerEtiquetaContato(numLimpo, etiquetaVenceHojeId);
            }
        } catch (err) {
            console.error(`❌ Erro ao checar situação financeira da matrícula ${contato.matricula}:`, err.message);
        }
        pactoInadimplentesProgress.verificados++;
    }

    while (indice < contatos.length && pactoInadimplentesRunning) {
        const lote = contatos.slice(indice, indice + CONCORRENCIA);
        await Promise.all(lote.map(processarContato));
        indice += lote.length;
        io.emit('pacto_inadimplentes_progress', pactoInadimplentesProgress);
    }

    pactoInadimplentesProgress.running = false;
    pactoInadimplentesRunning = false;
    const ultimaAtualizacao = new Date().toISOString();
    await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['pacto_inadimplentes_ultima_atualizacao', ultimaAtualizacao]);
    io.emit('pacto_inadimplentes_progress', pactoInadimplentesProgress);
    io.emit('pacto_inadimplentes_done', { ...pactoInadimplentesProgress, ultima_atualizacao: ultimaAtualizacao });
    console.log(`✅ Varredura finalizada: ${pactoInadimplentesProgress.inadimplentes} inadimplente(s), ${pactoInadimplentesProgress.parcelasAtrasadas} com parcela atrasada, ${pactoInadimplentesProgress.vencemHoje} vencendo hoje, de ${pactoInadimplentesProgress.verificados} verificados.`);
}

app.post('/api/pacto/inadimplentes/atualizar', async (req, res) => {
    if (pactoInadimplentesRunning) return res.status(400).json({ error: 'Uma varredura de inadimplentes já está em andamento.' });
    res.json({ success: true });
    processarInadimplentesPacto().catch(e => console.error('Erro ao processar inadimplentes:', e.message));
});

// A etiqueta "Inadimplente" dura só 20h desde a última verificação que
// confirmou o débito (atualizado_em é renovado a cada varredura em que o
// contato continua inadimplente) — depois disso desvincula sozinha. Pra
// reaparecer, precisa rodar uma nova verificação em Integração.
const INADIMPLENTE_EXPIRACAO_HORAS = 20;
async function expirarInadimplentesAntigos() {
    if (!db) return;
    try {
        const etiquetaLongaId = await garantirEtiquetaInadimplente();
        const etiquetaRecenteId = await garantirEtiquetaParcelaAtrasada();
        const expirados = await db.all(
            `SELECT telefone FROM pacto_inadimplentes WHERE atualizado_em <= datetime('now', ?)`,
            `-${INADIMPLENTE_EXPIRACAO_HORAS} hours`
        );
        for (const c of expirados) {
            // Remove as duas — não sabemos aqui qual das duas o contato tinha
            // sem reconsultar, e remover a que ele não tem não custa nada.
            await removerEtiquetaContato(c.telefone, etiquetaLongaId);
            await removerEtiquetaContato(c.telefone, etiquetaRecenteId);
            await db.run('DELETE FROM pacto_inadimplentes WHERE telefone = ?', c.telefone);
        }
        if (expirados.length > 0) console.log(`⏳ ${expirados.length} etiqueta(s) de inadimplência expirada(s) após ${INADIMPLENTE_EXPIRACAO_HORAS}h.`);
    } catch (e) {
        console.error('Erro ao expirar inadimplentes antigos:', e.message);
    }
}
setInterval(expirarInadimplentesAntigos, 30 * 60 * 1000);
setTimeout(expirarInadimplentesAntigos, 90 * 1000);

// =====================================
// INTEGRAÇÃO — CRM PACTO (PARCELA VENCE HOJE)
// =====================================
// "Vence Hoje" é calculado DENTRO de processarInadimplentesPacto (mesma
// varredura, mesma chamada de obterParcelasEmAberto por aluno) — não tem
// scan próprio. Só a etiqueta, a leitura da lista e a remoção manual ficam
// aqui, mais a expiração por tempo.
const NOME_ETIQUETA_VENCE_HOJE = 'Vence Hoje';
async function garantirEtiquetaVenceHoje() {
    const existente = await db.get('SELECT id FROM etiquetas WHERE LOWER(nome) = LOWER(?)', NOME_ETIQUETA_VENCE_HOJE);
    if (existente) return existente.id;
    const result = await db.run('INSERT INTO etiquetas (nome, cor) VALUES (?, ?)', [NOME_ETIQUETA_VENCE_HOJE, '#3b82f6']);
    return result.lastID;
}

app.get('/api/pacto/vencem-hoje', async (req, res) => {
    const lista = await db.all('SELECT * FROM pacto_vencem_hoje ORDER BY valor_total DESC');
    res.json(lista);
});

app.delete('/api/pacto/vencem-hoje/:telefone', async (req, res) => {
    const { telefone } = req.params;
    try {
        const etiquetaId = await garantirEtiquetaVenceHoje();
        await removerEtiquetaContato(telefone, etiquetaId);
        await db.run('DELETE FROM pacto_vencem_hoje WHERE telefone = ?', telefone);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// "Vence Hoje" só faz sentido no dia — expira em 24h desde a última
// confirmação (mais folgado que as 20h do Inadimplente, que é recorrente;
// aqui é só pra não ficar preso caso ninguém rode a varredura de novo).
const VENCE_HOJE_EXPIRACAO_HORAS = 24;
async function expirarVencemHojeAntigos() {
    if (!db) return;
    try {
        const etiquetaId = await garantirEtiquetaVenceHoje();
        const expirados = await db.all(
            `SELECT telefone FROM pacto_vencem_hoje WHERE atualizado_em <= datetime('now', ?)`,
            `-${VENCE_HOJE_EXPIRACAO_HORAS} hours`
        );
        for (const c of expirados) {
            await removerEtiquetaContato(c.telefone, etiquetaId);
            await db.run('DELETE FROM pacto_vencem_hoje WHERE telefone = ?', c.telefone);
        }
        if (expirados.length > 0) console.log(`⏳ ${expirados.length} etiqueta(s) "Vence Hoje" expirada(s) após ${VENCE_HOJE_EXPIRACAO_HORAS}h.`);
    } catch (e) {
        console.error('Erro ao expirar vencem hoje antigos:', e.message);
    }
}
setInterval(expirarVencemHojeAntigos, 30 * 60 * 1000);
setTimeout(expirarVencemHojeAntigos, 95 * 1000);

// =====================================
// INTEGRAÇÃO — AGENDA DE AVALIAÇÃO FÍSICA (confirmação via WhatsApp)
// =====================================
const NOME_ETIQUETA_AGENDAMENTO_AF = 'Agendamento AF';
async function garantirEtiquetaAgendamentoAF() {
    const existente = await db.get('SELECT id FROM etiquetas WHERE LOWER(nome) = LOWER(?)', NOME_ETIQUETA_AGENDAMENTO_AF);
    if (existente) return existente.id;
    const result = await db.run('INSERT INTO etiquetas (nome, cor) VALUES (?, ?)', [NOME_ETIQUETA_AGENDAMENTO_AF, '#14b8a6']);
    return result.lastID;
}

// -------------------------------------
// Resposta do aluno à confirmação da avaliação
// -------------------------------------
// Fluxo: "Confirmar" → status vira "confirmado" na Agenda. "Preciso remarcar"
// → pergunta se pode cancelar (botões Sim, cancelar / Não, manter); "Sim,
// cancelar" → status vira "cancelado" na Agenda e o aluno recebe o link pra
// reagendar sozinho; "Não, manter" → volta a perguntar se pode confirmar.
// Botão é a via principal (payload af:<ação>:<appointment_id> — sem
// interpretação nenhuma); texto digitado só conta quando é uma resposta
// curta e inequívoca ("sim", "confirmado 👍", "não vou poder") de quem já
// RECEBEU a confirmação — qualquer outra coisa segue o fluxo normal (robô/
// atendente), porque gravar um status errado na agenda dos professores é
// pior do que não gravar nada.
const LINK_AGENDA_AVALIACAO = 'https://agendaplanetacorpo.vercel.app';
// Depois do corte (chave portal_ativo do GymFit) o aluno agenda no portal do aluno: matrícula + CPF, sem cadastro à parte.
const LINK_PORTAL_ALUNO = (process.env.GYMFIT_PORTAL_URL || 'https://www.gymfitpro.com.br/aluno').replace(/\/+$/, '');
const AF_ERRO_NAO_ESTA_MAIS_AGENDADO = 'Avaliação não está mais como agendada/confirmada na Agenda (foi alterada lá) — ou a conta do robô perdeu a permissão de admin.';

const AF_FRASES_CORTESIA = ['obrigado', 'obrigada', 'obg', 'brigado', 'brigada', 'valeu', 'vlw', 'bom dia', 'boa tarde', 'boa noite', 'oi', 'ola',
    'ate amanha', 'ate la', 'ate logo', 'amanha', 'hoje', 'la', 'ir', 'professor', 'professora', 'prof', 'por favor', 'pfv'];
const AF_FRASES_SIM_CONFIRMACAO = ['sim', 's', 'ss', 'simm', 'confirmo', 'confirmado', 'confirmada', 'confirmar', 'confirma', 'pode confirmar',
    'pode', 'pode sim', 'pode ser', 'ok', 'okay', 'certo', 'combinado', 'beleza', 'blz', 'claro', 'com certeza', 'positivo', 'perfeito',
    'estarei la', 'estarei', 'vou sim', 'vou', 'isso', 'ta bom', 'tudo certo', 'joinha', 'show', 'fechado', 'tranquilo', 'opa'];
const AF_FRASES_NAO_CONFIRMACAO = ['nao', 'n', 'nn', 'nao vou', 'nao vou poder', 'nao vou conseguir', 'nao posso', 'nao consigo', 'nao da',
    'nao vai dar', 'infelizmente', 'infelizmente nao', 'preciso remarcar', 'quero remarcar', 'remarcar', 'vou precisar remarcar',
    'preciso desmarcar', 'desmarcar', 'cancelar', 'quero cancelar', 'preciso cancelar'];
const AF_FRASES_SIM_CANCELAR = ['sim', 's', 'ss', 'simm', 'pode', 'pode sim', 'pode cancelar', 'cancela', 'cancelar', 'quero', 'quero cancelar',
    'ok', 'isso', 'claro', 'joinha', 'beleza', 'blz', 'certo'];
const AF_FRASES_NAO_CANCELAR = ['nao', 'n', 'nn', 'nao cancela', 'nao cancele', 'nao precisa', 'manter', 'mantem', 'mantenha', 'pode manter',
    'deixa', 'deixa assim'];

function normalizarRespostaCurtaAF(texto) {
    return (texto || '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[👍👌✅]/gu, ' joinha ')
        .replace(/[^a-z0-9 ]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

// 'sim' | 'nao' | null — o texto INTEIRO precisa ser feito só de frases
// conhecidas (cortesia não decide nada), e de uma polaridade só: "não, pode
// confirmar" ou "sim, mas dá pra mudar o horário?" voltam null.
function classificarRespostaAF(texto, frasesSim, frasesNao) {
    if (!texto || texto.includes('?')) return null;
    const normalizado = normalizarRespostaCurtaAF(texto);
    if (!normalizado || normalizado.length > 60) return null;
    const candidatas = [
        ...frasesSim.map(f => [f, 'sim']),
        ...frasesNao.map(f => [f, 'nao']),
        ...AF_FRASES_CORTESIA.map(f => [f, null]),
    ].sort((a, b) => b[0].length - a[0].length);
    // Divide o texto em frases conhecidas tentando as mais longas primeiro,
    // voltando atrás quando a divisão não fecha ("infelizmente nao" + "vou
    // poder" não fecha; "infelizmente" + "nao vou poder" fecha). Memo pelo
    // pedaço restante pra não explodir em combinações.
    const memo = new Map();
    const dividir = (resto) => {
        if (!resto) return [];
        if (memo.has(resto)) return memo.get(resto);
        let resultado = null;
        for (const [frase, polaridade] of candidatas) {
            if (resto !== frase && !resto.startsWith(frase + ' ')) continue;
            const depois = dividir(resto.slice(frase.length).trim());
            if (depois) { resultado = polaridade ? [polaridade, ...depois] : depois; break; }
        }
        memo.set(resto, resultado);
        return resultado;
    };
    const polaridades = new Set(dividir(normalizado) || []);
    return polaridades.size === 1 ? [...polaridades][0] : null;
}

// Botão tocado → { acao, appointmentId }. Template reenviado sem payload
// (ex: reenvio manual de falhas) volta com o próprio texto do botão no
// lugar do payload — aí o agendamento é achado pelo telefone.
function interpretarBotaoAF(botaoId, texto) {
    const m = /^af:(confirmar|remarcar|cancelar|manter):(.+)$/.exec(botaoId || '');
    if (m) return { acao: m[1], appointmentId: m[2] };
    const t = normalizarRespostaCurtaAF(botaoId || texto);
    if (t === 'confirmar') return { acao: 'confirmar', appointmentId: null };
    if (t === 'preciso remarcar') return { acao: 'remarcar', appointmentId: null };
    return null;
}

function descreverAgendamentoAF(ag) {
    const hojeYMD = moment.tz('America/Sao_Paulo').format('YYYY-MM-DD');
    const amanhaYMD = moment.tz('America/Sao_Paulo').add(1, 'day').format('YYYY-MM-DD');
    const dia = ag.data === hojeYMD ? 'hoje' : ag.data === amanhaYMD ? 'amanhã' : '';
    const quando = [dia, ag.horario ? `às ${ag.horario}` : ''].filter(Boolean).join(' ');
    return {
        primeiroNome: (ag.nome || '').trim().split(' ')[0] || '',
        quando: quando ? ` ${quando}` : '',
        comProfessor: ag.professor ? ` com o professor(a) ${ag.professor}` : '',
    };
}

async function enviarTextoRespostaAF(numLimpo, texto, nomeContato) {
    const config = await obterConfigWhatsappCloudPara(numLimpo);
    const resultado = await enviarMensagemWhatsappCloud(numLimpo, texto, config);
    await registrarMensagemEnviada(numLimpo, texto, nomeContato, resultado?.messages?.[0]?.id || null, false, 'text', null, 'whatsapp_cloud');
}

async function enviarBotoesRespostaAF(numLimpo, texto, botoes, nomeContato) {
    const config = await obterConfigWhatsappCloudPara(numLimpo);
    const resultado = await enviarBotoesWhatsappCloud(numLimpo, texto, botoes, config);
    const textoExibir = `${texto}\n\n${botoes.map(b => `[ ${b.titulo} ]`).join('  ')}`;
    await registrarMensagemEnviada(numLimpo, textoExibir, nomeContato, resultado?.messages?.[0]?.id || null, false, 'text', null, 'whatsapp_cloud');
}

async function encaminharParaEquipeAF(numLimpo) {
    await db.run('INSERT OR IGNORE INTO conversas_humano (telefone) VALUES (?)', numLimpo);
    await desligarRoboNaConversa(numLimpo);
    io.emit('conversa_assumida', { telefone: numLimpo, assumida: true });
}

// Devolve true quando a mensagem era resposta à confirmação da avaliação (e
// já foi tratada aqui — quem chama não passa pro robô). Só roda na API
// Oficial: é por ela que a confirmação sai (Principal desabilitado). Botão
// vale mesmo com a conversa assumida por um atendente (é uma ação explícita
// do aluno); texto digitado não — o "sim" pode ser resposta ao atendente.
async function tratarRespostaConfirmacaoAF({ numLimpo, texto, botaoId, ehBotao, nomeContato, assumidaPorHumano }) {
    const botao = ehBotao ? interpretarBotaoAF(botaoId, texto) : null;
    if (ehBotao && !botao) return false;
    if (!ehBotao && assumidaPorHumano) return false;

    const ag = botao?.appointmentId
        ? await db.get('SELECT * FROM agenda_avaliacoes_hoje WHERE appointment_id = ?', botao.appointmentId)
        : await db.get(
            `SELECT * FROM agenda_avaliacoes_hoje WHERE telefone = ? AND confirmacao_solicitada_em IS NOT NULL
             ORDER BY (resposta_aluno = 'remarcar_pendente') DESC, data ASC, horario ASC LIMIT 1`,
            numLimpo
        );
    // Agendamento já saiu da lista (horário passou, foi cancelado/remarcado
    // na Agenda) — segue como mensagem normal.
    if (!ag) return false;

    let acao = botao?.acao || null;
    if (!acao) {
        if (!ag.confirmacao_enviada_em) return false;
        if (ag.resposta_aluno === 'remarcar_pendente') {
            const r = classificarRespostaAF(texto, AF_FRASES_SIM_CANCELAR, AF_FRASES_NAO_CANCELAR);
            acao = r === 'sim' ? 'cancelar' : r === 'nao' ? 'manter' : null;
        } else if (!ag.resposta_aluno) {
            const r = classificarRespostaAF(texto, AF_FRASES_SIM_CONFIRMACAO, AF_FRASES_NAO_CONFIRMACAO);
            acao = r === 'sim' ? 'confirmar' : r === 'nao' ? 'remarcar' : null;
        }
        if (!acao) return false;
    }

    const { primeiroNome, quando, comProfessor } = descreverAgendamentoAF(ag);
    const id = ag.appointment_id;
    const origem = ehBotao ? 'botão' : `texto "${texto}"`;
    try {
        if (acao === 'confirmar') {
            let erro = null;
            let mudouNaAgenda = false;
            try {
                if (!(await atualizarStatusAgendamento(id, 'confirmado'))) {
                    mudouNaAgenda = true;
                    erro = AF_ERRO_NAO_ESTA_MAIS_AGENDADO;
                }
            } catch (e) {
                erro = e.message;
            }
            await db.run(`UPDATE agenda_avaliacoes_hoje SET resposta_aluno = 'confirmado', resposta_em = CURRENT_TIMESTAMP, resposta_erro = ? WHERE appointment_id = ?`, [erro, id]);
            // Falha técnica ao gravar (rede, login) não muda o fato de o aluno
            // ter confirmado — ele recebe a confirmação, e a equipe vê o erro
            // na tela + a conversa em "Aguardando" pra ajustar na Agenda. Só
            // quando a avaliação já mudou lá a resposta pro aluno é neutra.
            if (mudouNaAgenda) {
                await enviarTextoRespostaAF(numLimpo, `Obrigado, ${primeiroNome}! Vou pedir pra equipe conferir sua avaliação e já te retornamos por aqui 😉`, nomeContato);
            } else {
                await enviarTextoRespostaAF(numLimpo, `Prontinho, ${primeiroNome}! Sua avaliação${quando}${comProfessor} está confirmada ✅\nAté lá!`, nomeContato);
                // O professor precisa do questionário MQV respondido antes da
                // avaliação — lembra só quem não respondeu nos últimos 10 dias
                // (mesma regra da cobrança do MQV). Sem conseguir conferir na
                // Agenda, lembra mesmo assim.
                let mqvRespondidoEm = null;
                try {
                    mqvRespondidoEm = ultimoMQVValido(ag, await buscarMQVsRecentes(inicioBuscaMQV()));
                    await db.run('UPDATE agenda_avaliacoes_hoje SET mqv_respondido_em = ? WHERE appointment_id = ?', [mqvRespondidoEm, id]);
                } catch (e) {
                    console.error(`Agenda de Avaliação: não deu pra conferir o MQV de ${ag.nome || numLimpo} — lembrete enviado mesmo assim:`, e.message);
                }
                if (!mqvRespondidoEm) {
                    await enviarTextoRespostaAF(numLimpo, `Não esqueça de responder ao questionário MQV 📝\nEntre nesse link para responder: ${await linkMQVResponder()}`, nomeContato);
                }
            }
            if (erro) await encaminharParaEquipeAF(numLimpo);
            if (erro) console.error(`❌ Agenda de Avaliação: ${ag.nome || numLimpo} confirmou (${origem}), mas não deu pra gravar na Agenda — ${erro}`);
            else console.log(`✅ Agenda de Avaliação: ${ag.nome || numLimpo} confirmou (${origem}) — status "confirmado" gravado na Agenda.`);
        } else if (acao === 'remarcar') {
            await db.run(`UPDATE agenda_avaliacoes_hoje SET resposta_aluno = 'remarcar_pendente', resposta_em = CURRENT_TIMESTAMP WHERE appointment_id = ?`, id);
            await enviarBotoesRespostaAF(numLimpo,
                `Sem problemas, ${primeiroNome}! Posso cancelar sua avaliação${quando}${comProfessor} pra você escolher um novo horário?`,
                [{ id: `af:cancelar:${id}`, titulo: 'Sim, cancelar' }, { id: `af:manter:${id}`, titulo: 'Não, manter' }],
                nomeContato);
            console.log(`📅 Agenda de Avaliação: ${ag.nome || numLimpo} quer remarcar (${origem}) — perguntado se pode cancelar.`);
        } else if (acao === 'manter') {
            await db.run(`UPDATE agenda_avaliacoes_hoje SET resposta_aluno = NULL, resposta_em = CURRENT_TIMESTAMP WHERE appointment_id = ?`, id);
            await enviarBotoesRespostaAF(numLimpo,
                `Combinado, ${primeiroNome}! Sua avaliação continua${quando}${comProfessor}. Podemos confirmar?`,
                [{ id: `af:confirmar:${id}`, titulo: 'Confirmar' }, { id: `af:remarcar:${id}`, titulo: 'Preciso remarcar' }],
                nomeContato);
            console.log(`↩️ Agenda de Avaliação: ${ag.nome || numLimpo} desistiu de cancelar (${origem}) — perguntado de novo se pode confirmar.`);
        } else if (acao === 'cancelar') {
            let erro = null;
            try {
                if (!(await atualizarStatusAgendamento(id, 'cancelado'))) erro = AF_ERRO_NAO_ESTA_MAIS_AGENDADO;
            } catch (e) {
                erro = e.message;
            }
            const instrucoesLink = (await avaliacaoNoGymfit())
                ? `Pra escolher um novo dia e horário é só entrar em ${LINK_PORTAL_ALUNO}, com sua matrícula "${matriculaParaAluno(ag.matricula)}" e o seu CPF.`
                : `Pra escolher um novo dia e horário é só entrar em ${LINK_AGENDA_AVALIACAO}, digitar seu nome "${primeiroNome}" e sua matrícula "${matriculaParaAluno(ag.matricula)}".`;
            if (!erro) {
                // Mesmo efeito do 🗑️ da tela: sai da lista e perde a etiqueta (a
                // próxima varredura também tiraria, já que cancelado não volta).
                await db.run('DELETE FROM agenda_avaliacoes_hoje WHERE appointment_id = ?', id);
                if (ag.telefone) await removerEtiquetaContato(ag.telefone, await garantirEtiquetaAgendamentoAF());
                await enviarTextoRespostaAF(numLimpo, `Pronto, ${primeiroNome}! Sua avaliação${quando} foi cancelada.\n${instrucoesLink}`, nomeContato);
                console.log(`🗓️ Agenda de Avaliação: ${ag.nome || numLimpo} cancelou pra remarcar (${origem}) — status "cancelado" gravado na Agenda e link enviado.`);
            } else {
                await db.run('UPDATE agenda_avaliacoes_hoje SET resposta_erro = ? WHERE appointment_id = ?', [`Cancelamento: ${erro}`, id]);
                await encaminharParaEquipeAF(numLimpo);
                await enviarTextoRespostaAF(numLimpo, `${primeiroNome}, não consegui cancelar sua avaliação automaticamente agora — já pedi pra equipe cancelar pra você.\n${instrucoesLink}`, nomeContato);
                console.error(`❌ Agenda de Avaliação: ${ag.nome || numLimpo} pediu pra cancelar (${origem}), mas não deu pra gravar na Agenda — ${erro} (conversa encaminhada pra equipe)`);
            }
        }
    } catch (e) {
        console.error(`❌ Agenda de Avaliação: erro ao tratar resposta de ${ag.nome || numLimpo} (${acao}, ${origem}):`, e.message);
    }
    io.emit('agenda_avaliacao_resposta', { appointment_id: id, acao });
    return true;
}

// -------------------------------------
// Cobrança do MQV antes da avaliação
// -------------------------------------
// Quem tem avaliação (agendada ou confirmada) e NÃO respondeu o MQV nos 10
// dias antes dela recebe 6 cobranças, de hora em hora, de 6h até 1h antes
// da avaliação. Nada sai entre 22:00 e 06:00 — o que cairia nesse intervalo
// é puxado pra antes das 22:00, mantendo sempre os 6 envios (avaliação às
// 06:00 → 17h…22h da véspera; às 08:00 → 19h…22h da véspera + 6h e 7h).
// Antes de CADA envio a Agenda é consultada de novo (MQV e status do
// agendamento): respondeu, cancelou ou remarcou → não manda.
// Link do MQV: o GymFit quando o MQV já vive lá (mqv_no_gymfit); até lá, a Agenda. O endereço do GymFit é o do portal sem /aluno.
const LINK_MQV_GYMFIT = `${LINK_PORTAL_ALUNO.replace(/\/aluno$/, '')}/mqv/responder`;
const LINK_MQV_AGENDA = `${LINK_AGENDA_AVALIACAO}/mqv/responder`;
async function linkMQVResponder() {
    return (await mqvNoGymfit()) ? LINK_MQV_GYMFIT : LINK_MQV_AGENDA;
}
const textoCobrancaMQV = (link) => `Verificamos que você não respondeu ao MQV, favor responder nesse link antes da avaliação: ${link}`;
const NOME_TEMPLATE_COBRANCA_MQV = 'cobranca_mqv_avaliacao';
// Template com o link do GymFit, usado quando o MQV está no GymFit (mqv_no_gymfit).
const NOME_TEMPLATE_COBRANCA_MQV_GYMFIT = 'cobranca_mqv_gymfit';
const MQV_VALIDADE_DIAS = 10;
const MQV_TOTAL_COBRANCAS = 6;
const MQV_JANELA_INICIO_MIN = 6 * 60; // 06:00
const MQV_JANELA_FIM_MIN = 22 * 60;   // 22:00 (22h em ponto ainda pode, como no exemplo das 06:00)
// Ciclo roda a cada 2 min; horário perdido por mais que isso (servidor fora
// do ar, aluno entrou na lista depois) não sai atrasado — espera o próximo.
const MQV_TOLERANCIA_ATRASO_MS = 15 * 60 * 1000;

function momentoAvaliacaoAF(linha) {
    return moment.tz(`${linha.data} ${linha.horario}`, 'YYYY-MM-DD HH:mm', 'America/Sao_Paulo');
}

// Os 6 horários de cobrança (em ordem) — volta de hora em hora a partir de
// 1h antes e fica só com os que caem entre 06:00 e 22:00.
function horariosCobrancaMQV(linha) {
    if (!linha.data || !linha.horario) return [];
    const avaliacao = momentoAvaliacaoAF(linha);
    if (!avaliacao.isValid()) return [];
    const horarios = [];
    for (let h = 1; h <= 24 && horarios.length < MQV_TOTAL_COBRANCAS; h++) {
        const horario = avaliacao.clone().subtract(h, 'hours');
        const minutoDoDia = horario.hours() * 60 + horario.minutes();
        if (minutoDoDia >= MQV_JANELA_INICIO_MIN && minutoDoDia <= MQV_JANELA_FIM_MIN) horarios.unshift(horario);
    }
    return horarios;
}

// Mesma normalização da Agenda: "003938" e "3938" são a mesma matrícula.
function normalizarMatriculaMQV(valor) {
    const s = String(valor ?? '').trim();
    if (!s) return null;
    return /^\d+$/.test(s) ? (s.replace(/^0+/, '') || '0') : s.toUpperCase().replace(/\s/g, '');
}
function chaveTelefoneMQV(valor) {
    const digitos = String(valor ?? '').replace(/\D/g, '');
    return digitos.length >= 8 ? digitos.slice(-8) : null;
}

// Data do MQV mais recente do aluno que ainda vale pra essa avaliação (até
// 10 dias antes dela), ou null. Cruza pela matrícula; pelo WhatsApp só
// quando o cadastro do MQV não tem matrícula — nunca conta o MQV de outra
// pessoa com o mesmo telefone (ex: mãe e filho, cada um com sua matrícula).
function limiteValidadeMQV(linha) {
    const avaliacao = momentoAvaliacaoAF(linha);
    return (avaliacao.isValid() ? avaliacao : moment.tz('America/Sao_Paulo')).clone().subtract(MQV_VALIDADE_DIAS, 'days');
}
function ultimoMQVValido(linha, mqvs) {
    const matricula = normalizarMatriculaMQV(linha.matricula);
    const telefone = chaveTelefoneMQV(linha.telefone);
    const limite = limiteValidadeMQV(linha);
    let ultimo = null;
    for (const r of mqvs) {
        const matriculaCadastro = normalizarMatriculaMQV(r.matricula);
        const bate = matriculaCadastro
            ? (matricula && matriculaCadastro === matricula)
            : (telefone && chaveTelefoneMQV(r.whatsapp) === telefone);
        if (bate && moment(r.created_at).isSameOrAfter(limite) && (!ultimo || moment(r.created_at).isAfter(ultimo))) ultimo = r.created_at;
    }
    return ultimo;
}

function inicioBuscaMQV() {
    // +1 dia: a lista vai até 24h pra frente, e a validade conta a partir da avaliação.
    return moment().subtract(MQV_VALIDADE_DIAS + 1, 'days').toISOString();
}

async function cobrancaMQVAtiva() {
    const row = await db.get("SELECT valor FROM configuracoes WHERE chave = 'mqv_cobranca_ativa'");
    return row?.valor !== '0';
}

// Pelo template aprovado (alcança o aluno fora da janela de 24h da Meta) a
// partir do número principal — o template só existe na WABA dele. Enquanto
// a Meta não aprova, tenta texto livre (só chega se o aluno falou com a
// gente nas últimas 24h, ex: quem acabou de tocar em Confirmar).
async function enviarCobrancaMQV(linha) {
    const configPrincipal = await obterConfigWhatsappCloud();
    if (!configPrincipal.accessToken || !configPrincipal.phoneNumberId) throw new Error('WhatsApp Business API não configurado.');
    const noGymfit = await mqvNoGymfit();
    const tpl = noGymfit
        ? { nome: NOME_TEMPLATE_COBRANCA_MQV_GYMFIT, aprovado: 'mqv_template_gymfit_aprovado' }
        : { nome: NOME_TEMPLATE_COBRANCA_MQV, aprovado: 'mqv_template_aprovado' };
    const templateAprovado = (await db.get(`SELECT valor FROM configuracoes WHERE chave = ?`, [tpl.aprovado]))?.valor === '1';
    const texto = textoCobrancaMQV(await linkMQVResponder());
    const resultado = templateAprovado
        ? await enviarTemplateWhatsappCloud(linha.telefone, tpl.nome, [], configPrincipal)
        : await enviarMensagemWhatsappCloud(linha.telefone, texto, await obterConfigWhatsappCloudPara(linha.telefone));
    const nome = await resolverNomeContato(linha.telefone);
    await registrarMensagemEnviada(linha.telefone, texto, nome, resultado?.messages?.[0]?.id || null, false, 'text', null, 'whatsapp_cloud', true);
}

let cobrancaMQVRodando = false;
async function processarCobrancaMQV() {
    if (cobrancaMQVRodando || !db) return;
    cobrancaMQVRodando = true;
    try {
        if (!(await cobrancaMQVAtiva())) return;
        const agora = moment.tz('America/Sao_Paulo');
        const linhas = await db.all(`SELECT * FROM agenda_avaliacoes_hoje WHERE telefone IS NOT NULL AND telefone != ''`);
        const devidas = [];
        for (const linha of linhas) {
            if (linha.mqv_respondido_em && moment(linha.mqv_respondido_em).isSameOrAfter(limiteValidadeMQV(linha))) continue;
            const horarios = horariosCobrancaMQV(linha);
            const passados = horarios.filter(h => h.isSameOrBefore(agora));
            if (!passados.length) continue;
            const horario = passados[passados.length - 1];
            if (agora.diff(horario) > MQV_TOLERANCIA_ATRASO_MS) continue;
            if (linha.mqv_ultimo_slot && !moment(linha.mqv_ultimo_slot).isBefore(horario)) continue;
            devidas.push({ linha, horario, numero: horarios.indexOf(horario) + 1, total: horarios.length });
        }
        if (!devidas.length) return;

        // Sem conseguir conferir na Agenda, não manda nada (tenta de novo no
        // próximo ciclo, dentro da tolerância) — nunca cobra no escuro.
        // Com o MQV no GymFit não há o que logar na Agenda para ler o MQV (agendamentos também saem de lá quando a agenda estiver no GymFit).
        const accessToken = (await mqvNoGymfit()) ? null : await agendaLogin();
        const [mqvs, agendamentos] = await Promise.all([
            buscarMQVsRecentes(inicioBuscaMQV(), accessToken),
            buscarAgendamentosPorIds(devidas.map(d => d.linha.appointment_id), accessToken),
        ]);
        const agendamentoPorId = new Map(agendamentos.map(a => [String(a.id), a]));

        for (const { linha, horario, numero, total } of devidas) {
            const nomeLog = linha.nome || linha.telefone;
            const atual = agendamentoPorId.get(linha.appointment_id);
            if (!atual || !['agendado', 'confirmado'].includes(atual.status)) {
                console.log(`📝 Cobrança do MQV: avaliação de ${nomeLog} não está mais agendada na Agenda (${atual?.status || 'não encontrada'}) — não cobrado.`);
                continue;
            }
            const horarioAtual = (atual.time || '').slice(0, 5);
            if (atual.date !== linha.data || horarioAtual !== linha.horario) {
                // Remarcada desde a última varredura: atualiza e recalcula os horários no próximo ciclo.
                await db.run('UPDATE agenda_avaliacoes_hoje SET data = ?, horario = ? WHERE appointment_id = ?', [atual.date, horarioAtual, linha.appointment_id]);
                continue;
            }
            const respondidoEm = ultimoMQVValido(linha, mqvs);
            if (respondidoEm) {
                await db.run('UPDATE agenda_avaliacoes_hoje SET mqv_respondido_em = ? WHERE appointment_id = ?', [respondidoEm, linha.appointment_id]);
                console.log(`✅ Cobrança do MQV: ${nomeLog} já respondeu o MQV — cobrança encerrada.`);
                continue;
            }
            // Grava o horário ANTES de mandar: se o envio falhar, não insiste
            // a cada 2 min — o próximo horário tenta de novo.
            await db.run('UPDATE agenda_avaliacoes_hoje SET mqv_ultimo_slot = ? WHERE appointment_id = ?', [horario.toISOString(), linha.appointment_id]);
            try {
                await enviarCobrancaMQV(linha);
                await db.run('UPDATE agenda_avaliacoes_hoje SET mqv_enviados = COALESCE(mqv_enviados, 0) + 1, mqv_ultimo_envio_em = CURRENT_TIMESTAMP WHERE appointment_id = ?', linha.appointment_id);
                console.log(`📝 Cobrança do MQV ${numero}/${total} enviada pra ${nomeLog} (avaliação ${linha.data} ${linha.horario}).`);
            } catch (e) {
                console.error(`❌ Cobrança do MQV ${numero}/${total} pra ${nomeLog} falhou:`, e.message);
            }
        }
        io.emit('agenda_avaliacao_resposta', {});
    } catch (e) {
        console.error('❌ Erro na cobrança do MQV:', e.message);
    } finally {
        cobrancaMQVRodando = false;
    }
}
setInterval(() => processarCobrancaMQV().catch(e => console.error('Erro no ciclo da cobrança do MQV:', e.message)), 2 * 60 * 1000);

// =====================================
// LEMBRETE DE ASSINATURA DE CONTRATO — esteira "Contratos sem assinar" (Para hoje) do GymFit
// =====================================
// Quem está na esteira recebe a Mensagem Personalizada "Assinatura de Contrato" (template aprovado na Meta, pela API Oficial) e de novo a cada 3 dias,
// num horário sorteado entre 8h e 20h (Brasília), até sair da esteira (assinar o contrato). Só começa depois que a Meta aprova o template. A primeira
// rodada vale pra TODOS que estão na esteira quando começa: cada um ganha um horário sorteado no resto do dia (ou amanhã, se já passou das 20h).
// O {link_contrato} é gerado no GymFit na hora de cada envio. Interruptor: configuracoes.assinatura_lembrete_ativo = '0' desliga.
const NOME_MENSAGEM_ASSINATURA = 'Assinatura de Contrato';
const ASSINATURA_INTERVALO_DIAS = 3;
const ASSINATURA_HORA_INICIO = 8;
const ASSINATURA_HORA_FIM = 20;
const ASSINATURA_MAX_POR_CICLO = 15;
const ASSINATURA_SYNC_MS = 30 * 60 * 1000;

// Horário aleatório de um dia (moment em Brasília) dentro de 8h–20h; `aPartirDe` limita o início (hoje, depois de agora). null = não sobrou janela.
function sortearHorarioNaJanela(dia, aPartirDe = null) {
    const ini = dia.clone().hour(ASSINATURA_HORA_INICIO).minute(0).second(0).millisecond(0);
    const fim = dia.clone().hour(ASSINATURA_HORA_FIM).minute(0).second(0).millisecond(0);
    const de = aPartirDe && aPartirDe.isAfter(ini) ? aPartirDe : ini;
    if (!de.isBefore(fim)) return null;
    return new Date(de.valueOf() + Math.random() * (fim.valueOf() - de.valueOf())).toISOString();
}
// diasAFrente 0 = ainda hoje (se couber na janela; senão amanhã).
function proximoEnvioAssinatura(agora, diasAFrente) {
    if (diasAFrente === 0) {
        const hoje = sortearHorarioNaJanela(agora, agora.clone().add(1, 'minute'));
        if (hoje) return hoje;
        diasAFrente = 1;
    }
    return sortearHorarioNaJanela(agora.clone().add(diasAFrente, 'days'));
}

async function garantirTabelaLembreteAssinatura() {
    await db.run(`CREATE TABLE IF NOT EXISTS contrato_assinatura_lembretes (
        matricula INTEGER PRIMARY KEY,
        nome TEXT,
        telefone TEXT NOT NULL,
        proximo_envio_em TEXT NOT NULL,
        ultimo_envio_em TEXT,
        total_envios INTEGER NOT NULL DEFAULT 0,
        ultimo_erro TEXT,
        ultimo_erro_em TEXT
    )`);
}

// Põe na fila quem entrou na esteira e tira quem saiu (assinou, ou perdeu o contrato ativo).
async function sincronizarLembretesAssinatura(agora) {
    const alunos = await obterAlunosContratoSemAssinar();
    const naEsteira = new Set();
    let novos = 0;
    for (const a of alunos) {
        const telefone = normalizarTelefoneBR(a.telefone);
        if (telefone.length < 12 || telefone.length > 13) continue; // sem WhatsApp utilizável
        naEsteira.add(a.matricula);
        const existente = await db.get('SELECT matricula FROM contrato_assinatura_lembretes WHERE matricula = ?', a.matricula);
        if (existente) {
            await db.run('UPDATE contrato_assinatura_lembretes SET nome = ?, telefone = ? WHERE matricula = ?', [a.nome, telefone, a.matricula]);
        } else {
            await db.run('INSERT INTO contrato_assinatura_lembretes (matricula, nome, telefone, proximo_envio_em) VALUES (?, ?, ?, ?)',
                [a.matricula, a.nome, telefone, proximoEnvioAssinatura(agora, 0)]);
            novos++;
        }
    }
    const filaAtual = await db.all('SELECT matricula FROM contrato_assinatura_lembretes');
    let saidas = 0;
    for (const f of filaAtual) {
        if (!naEsteira.has(f.matricula)) { await db.run('DELETE FROM contrato_assinatura_lembretes WHERE matricula = ?', f.matricula); saidas++; }
    }
    if (novos || saidas) console.log(`✍️ Lembrete de assinatura: ${novos} aluno(s) entrou(aram) na fila, ${saidas} saiu(saíram) da esteira (${naEsteira.size} na esteira agora).`);
}

let lembreteAssinaturaRodando = false;
let lembreteAssinaturaUltimaSync = 0;
async function processarLembretesAssinatura() {
    if (lembreteAssinaturaRodando || !db) return;
    lembreteAssinaturaRodando = true;
    try {
        if ((await db.get("SELECT valor FROM configuracoes WHERE chave = 'assinatura_lembrete_ativo'"))?.valor === '0') return;
        const agora = moment.tz('America/Sao_Paulo');
        if (agora.hour() < ASSINATURA_HORA_INICIO || agora.hour() >= ASSINATURA_HORA_FIM) return;
        const msg = await db.get('SELECT * FROM mensagens_personalizadas WHERE nome = ?', NOME_MENSAGEM_ASSINATURA);
        if (!msg?.template_whatsapp) return; // a Meta ainda não aprovou o template
        const config = await obterConfigWhatsappCloud();
        if (!config.accessToken || !config.phoneNumberId) return;
        await garantirTabelaLembreteAssinatura();
        if (Date.now() - lembreteAssinaturaUltimaSync > ASSINATURA_SYNC_MS) {
            await sincronizarLembretesAssinatura(agora);
            lembreteAssinaturaUltimaSync = Date.now();
        }
        const template = JSON.parse(msg.template_whatsapp);
        const devidos = await db.all('SELECT * FROM contrato_assinatura_lembretes WHERE proximo_envio_em <= ? ORDER BY proximo_envio_em LIMIT ?', [new Date().toISOString(), ASSINATURA_MAX_POR_CICLO]);
        for (const d of devidos) {
            try {
                // Link novo na hora; sem link = o aluno saiu da esteira desde a última conferência.
                const link = await obterLinkAssinaturaContrato(d.matricula);
                if (!link) { await db.run('DELETE FROM contrato_assinatura_lembretes WHERE matricula = ?', d.matricula); continue; }
                const primeiroNome = (d.nome || '').trim().split(/\s+/)[0].toLowerCase().replace(/^./, c => c.toUpperCase());
                const valores = { nome: primeiroNome, nome_completo: d.nome || '', matricula: matriculaParaAluno(d.matricula), link_contrato: link };
                const parametros = (template.variaveis || []).map(v => valores[v] ?? '');
                const resultado = await enviarTemplateWhatsappCloud(d.telefone, template.nome, parametros, config);
                const textoRegistro = msg.texto.replace(/[{[](\w+)[\]}]/g, (m, k) => valores[k.toLowerCase()] ?? m);
                await registrarMensagemEnviada(d.telefone, textoRegistro, d.nome, resultado?.messages?.[0]?.id || null, false, 'text', null, 'whatsapp_cloud', true);
                await db.run('UPDATE contrato_assinatura_lembretes SET ultimo_envio_em = ?, total_envios = total_envios + 1, ultimo_erro = NULL, proximo_envio_em = ? WHERE matricula = ?',
                    [new Date().toISOString(), proximoEnvioAssinatura(agora, ASSINATURA_INTERVALO_DIAS), d.matricula]);
                console.log(`✍️ Lembrete de assinatura enviado pra ${d.nome} (${d.matricula}) — envio nº ${d.total_envios + 1}.`);
            } catch (e) {
                console.error(`❌ Lembrete de assinatura pra ${d.nome} (${d.matricula}) falhou:`, e.message);
                // Não insiste no mesmo ciclo: tenta de novo amanhã, em horário sorteado.
                await db.run('UPDATE contrato_assinatura_lembretes SET ultimo_erro = ?, ultimo_erro_em = ?, proximo_envio_em = ? WHERE matricula = ?',
                    [e.message, new Date().toISOString(), proximoEnvioAssinatura(agora, 1), d.matricula]);
            }
            await delay(1000);
        }
    } catch (e) {
        console.error('❌ Erro no lembrete de assinatura de contrato:', e.message);
    } finally {
        lembreteAssinaturaRodando = false;
    }
}
setInterval(() => processarLembretesAssinatura().catch(e => console.error('Erro no ciclo do lembrete de assinatura:', e.message)), 5 * 60 * 1000);

// =====================================
// REATIVAÇÃO DE EX-ALUNOS — esteira "Ex-alunos para reativar" (GymFit)
// =====================================
// Quem está na esteira recebe UMA vez por ciclo (ciclo = fim do último contrato) a Mensagem Personalizada "Reativação de Ex-aluno" (template aprovado
// na Meta, pela API Oficial), num horário sorteado entre 8h e 20h (Brasília), no máximo `reativacao_limite_diario` por dia (padrão 40: a fila se espalha
// pelos dias seguintes, pra não despejar centenas de mensagens de marketing de uma vez). Só começa depois que a Meta aprova o template.
// Checklist do CRM (as mesmas 4 etapas da tela): o envio vale como 1. Contato realizado; quando o aluno responde, a conversa é analisada pela IA e
// registra 2. Negociação (se os planos/promoção foram apresentados), 3. Registro da tratativa (se houve negociação) e 4. Nível de interesse.
// Interruptor: configuracoes.reativacao_ativa = '0' desliga.
const NOME_MENSAGEM_REATIVACAO = 'Reativação de Ex-aluno';
const REATIVACAO_LIMITE_DIARIO_PADRAO = 40;
const REATIVACAO_JANELA_RESPOSTA_DIAS = 14;
const REATIVACAO_MAX_ANALISES = 8;
const REATIVACAO_MAX_TENTATIVAS_ENVIO = 3;
const REATIVACAO_ESPERA_ANALISE_MS = 3 * 60 * 1000;
const REATIVACAO_MAX_POR_CICLO = 10;
const REATIVACAO_SYNC_MS = 30 * 60 * 1000;
const diaBrasilia = (iso) => moment.tz(iso, 'America/Sao_Paulo').format('YYYY-MM-DD');

let tabelaReativacaoPronta = false;
async function garantirTabelaReativacao() {
    if (tabelaReativacaoPronta) return;
    await db.run(`CREATE TABLE IF NOT EXISTS reativacao_exalunos (
        matricula INTEGER PRIMARY KEY,
        nome TEXT,
        telefone TEXT NOT NULL,
        plano_fim TEXT NOT NULL,
        dias_vencido INTEGER,
        proximo_envio_em TEXT,
        enviado_em TEXT,
        tentativas INTEGER NOT NULL DEFAULT 0,
        ultimo_erro TEXT,
        ultimo_erro_em TEXT,
        analises INTEGER NOT NULL DEFAULT 0,
        ultima_analise_em TEXT,
        interesse TEXT,
        tratativa_registrada INTEGER NOT NULL DEFAULT 0
    )`);
    tabelaReativacaoPronta = true;
}

async function limiteDiarioReativacao() {
    const v = parseInt((await db.get("SELECT valor FROM configuracoes WHERE chave = 'reativacao_limite_diario'"))?.valor, 10);
    return v > 0 ? v : REATIVACAO_LIMITE_DIARIO_PADRAO;
}

// Próximo horário sorteado com vaga: hoje (se ainda couber na janela) ou nos dias seguintes, respeitando o limite diário (`contagemPorDia` é atualizado).
function proximoHorarioReativacao(agora, contagemPorDia, limite) {
    for (let d = 0; d < 400; d++) {
        const horario = d === 0 ? sortearHorarioNaJanela(agora, agora.clone().add(1, 'minute')) : sortearHorarioNaJanela(agora.clone().add(d, 'days'));
        if (!horario) continue;
        const dia = diaBrasilia(horario);
        if ((contagemPorDia.get(dia) || 0) >= limite) continue;
        contagemPorDia.set(dia, (contagemPorDia.get(dia) || 0) + 1);
        return horario;
    }
    return null;
}

// Põe na fila quem entrou na esteira (ou voltou a vencer: ciclo novo) e tira quem saiu antes de receber. Quem já recebeu continua registrado (não reenvia no mesmo ciclo).
async function sincronizarReativacaoExAlunos(agora) {
    const alunos = await obterExAlunosParaReativar(); // se o GymFit falhar, lança: nada é apagado
    const limite = await limiteDiarioReativacao();
    const ocupados = await db.all('SELECT proximo_envio_em, enviado_em FROM reativacao_exalunos WHERE enviado_em IS NULL OR enviado_em >= ?', [agora.clone().startOf('day').toISOString()]);
    const contagem = new Map();
    for (const o of ocupados) {
        const iso = o.enviado_em || o.proximo_envio_em;
        if (iso) { const dia = diaBrasilia(iso); contagem.set(dia, (contagem.get(dia) || 0) + 1); }
    }
    const naEsteira = new Set();
    let novos = 0;
    for (const a of alunos) {
        const telefone = normalizarTelefoneBR(a.telefone);
        if (telefone.length < 12 || telefone.length > 13) continue; // sem WhatsApp utilizável
        naEsteira.add(a.matricula);
        const existente = await db.get('SELECT plano_fim FROM reativacao_exalunos WHERE matricula = ?', a.matricula);
        if (!existente) {
            await db.run('INSERT INTO reativacao_exalunos (matricula, nome, telefone, plano_fim, dias_vencido, proximo_envio_em) VALUES (?, ?, ?, ?, ?, ?)',
                [a.matricula, a.nome, telefone, a.plano_fim, a.dias_vencido, proximoHorarioReativacao(agora, contagem, limite)]);
            novos++;
        } else if (existente.plano_fim !== a.plano_fim) { // renovou e venceu de novo: ciclo novo
            await db.run(`UPDATE reativacao_exalunos SET nome = ?, telefone = ?, plano_fim = ?, dias_vencido = ?, proximo_envio_em = ?, enviado_em = NULL, tentativas = 0,
                ultimo_erro = NULL, ultimo_erro_em = NULL, analises = 0, ultima_analise_em = NULL, interesse = NULL, tratativa_registrada = 0 WHERE matricula = ?`,
                [a.nome, telefone, a.plano_fim, a.dias_vencido, proximoHorarioReativacao(agora, contagem, limite), a.matricula]);
            novos++;
        } else {
            await db.run('UPDATE reativacao_exalunos SET nome = ?, telefone = ?, dias_vencido = ? WHERE matricula = ?', [a.nome, telefone, a.dias_vencido, a.matricula]);
        }
    }
    let saidas = 0;
    for (const p of await db.all('SELECT matricula FROM reativacao_exalunos WHERE enviado_em IS NULL')) {
        if (!naEsteira.has(p.matricula)) { await db.run('DELETE FROM reativacao_exalunos WHERE matricula = ?', p.matricula); saidas++; }
    }
    if (novos || saidas) console.log(`🔁 Reativação de ex-alunos: ${novos} entrou(aram) na fila, ${saidas} saiu(saíram) da esteira antes de receber (${naEsteira.size} na esteira agora).`);
}

let reativacaoRodando = false;
let reativacaoUltimaSync = 0;
async function processarReativacaoExAlunos() {
    if (reativacaoRodando || !db) return;
    reativacaoRodando = true;
    try {
        if ((await db.get("SELECT valor FROM configuracoes WHERE chave = 'reativacao_ativa'"))?.valor === '0') return;
        const agora = moment.tz('America/Sao_Paulo');
        if (agora.hour() < ASSINATURA_HORA_INICIO || agora.hour() >= ASSINATURA_HORA_FIM) return;
        const msg = await db.get('SELECT * FROM mensagens_personalizadas WHERE nome = ?', NOME_MENSAGEM_REATIVACAO);
        if (!msg?.template_whatsapp) return; // a Meta ainda não aprovou o template
        const config = await obterConfigWhatsappCloud();
        if (!config.accessToken || !config.phoneNumberId) return;
        await garantirTabelaReativacao();
        if (Date.now() - reativacaoUltimaSync > REATIVACAO_SYNC_MS) {
            await sincronizarReativacaoExAlunos(agora);
            reativacaoUltimaSync = Date.now();
        }
        const template = JSON.parse(msg.template_whatsapp);
        const limite = await limiteDiarioReativacao();
        const enviadosHoje = (await db.get('SELECT COUNT(*) AS n FROM reativacao_exalunos WHERE enviado_em >= ?', agora.clone().startOf('day').toISOString())).n;
        if (enviadosHoje >= limite) return;
        const devidos = await db.all('SELECT * FROM reativacao_exalunos WHERE enviado_em IS NULL AND proximo_envio_em IS NOT NULL AND proximo_envio_em <= ? ORDER BY proximo_envio_em LIMIT ?',
            [new Date().toISOString(), Math.min(REATIVACAO_MAX_POR_CICLO, limite - enviadosHoje)]);
        for (const d of devidos) {
            try {
                const primeiroNome = (d.nome || '').trim().split(/\s+/)[0].toLowerCase().replace(/^./, c => c.toUpperCase());
                const dias = agora.clone().startOf('day').diff(moment.tz(d.plano_fim, 'YYYY-MM-DD', 'America/Sao_Paulo'), 'days');
                const valores = { nome: primeiroNome, nome_completo: d.nome || '', matricula: matriculaParaAluno(d.matricula), dias_vencido: String(dias > 0 ? dias : d.dias_vencido) };
                const parametros = (template.variaveis || []).map(v => valores[v] ?? '');
                const resultado = await enviarTemplateWhatsappCloud(d.telefone, template.nome, parametros, config);
                const textoRegistro = msg.texto.replace(/[{[](\w+)[\]}]/g, (m, k) => valores[k.toLowerCase()] ?? m);
                await registrarMensagemEnviada(d.telefone, textoRegistro, d.nome, resultado?.messages?.[0]?.id || null, false, 'text', null, 'whatsapp_cloud', true);
                await db.run('UPDATE reativacao_exalunos SET enviado_em = ?, proximo_envio_em = NULL, ultimo_erro = NULL WHERE matricula = ?', [new Date().toISOString(), d.matricula]);
                console.log(`🔁 Reativação enviada pra ${d.nome} (${d.matricula}) — plano venceu há ${valores.dias_vencido} dias.`);
                // Etapa 1 do checklist: contato realizado.
                await registrarReativacaoAluno(d.matricula, { etapa: 'contato' }).catch(e => console.error(`⚠️ Reativação: contato de ${d.matricula} não registrado no GymFit: ${e.message}`));
            } catch (e) {
                console.error(`❌ Reativação pra ${d.nome} (${d.matricula}) falhou:`, e.message);
                const tentativas = (d.tentativas || 0) + 1;
                // Tenta de novo amanhã, em horário sorteado; depois de algumas falhas desiste (número inválido, por exemplo).
                await db.run('UPDATE reativacao_exalunos SET tentativas = ?, ultimo_erro = ?, ultimo_erro_em = ?, proximo_envio_em = ? WHERE matricula = ?',
                    [tentativas, e.message, new Date().toISOString(), tentativas >= REATIVACAO_MAX_TENTATIVAS_ENVIO ? null : proximoEnvioAssinatura(agora, 1), d.matricula]);
            }
            await delay(1000);
        }
    } catch (e) {
        console.error('❌ Erro na reativação de ex-alunos:', e.message);
    } finally {
        reativacaoRodando = false;
    }
}
setInterval(() => processarReativacaoExAlunos().catch(e => console.error('Erro no ciclo da reativação de ex-alunos:', e.message)), 5 * 60 * 1000);

const buscarLinhaReativacao = (numLimpo) => db.get('SELECT * FROM reativacao_exalunos WHERE telefone = ? OR substr(telefone, -8) = substr(?, -8)', [numLimpo, numLimpo]);

// Chamada simples à IA configurada (a mesma da conversa) pra uma tarefa de análise: devolve o texto ou null.
async function chamarIAParaTarefa(systemTexto, conteudoUsuario) {
    const config = {};
    (await db.all('SELECT * FROM configuracoes')).forEach(r => config[r.chave] = r.valor);
    const provider = config.ia_provider || 'openai';
    const apiKey = provider === 'anthropic' ? await obterChaveAnthropic(config) : provider === 'groq' ? config.groq_api_key : config.openai_api_key;
    if (!apiKey) return null;
    const modelo = provider === 'anthropic' ? (config.anthropic_modelo || 'claude-opus-5-5')
        : provider === 'groq' ? (config.groq_modelo || 'llama-3.3-70b-versatile') : (config.openai_modelo || 'gpt-3.5-turbo');
    const mensagens = [{ role: 'user', content: conteudoUsuario }];
    const { texto } = provider === 'anthropic'
        ? await chamarClaude({ apiKey, modelo, systemFixo: systemTexto, systemDinamico: null, mensagens })
        : await chamarOpenAICompativel({ provider, apiKey, modelo, systemFixo: systemTexto, systemDinamico: null, mensagens });
    return texto;
}

const REATIVACAO_PROMPT_ANALISE = `Você analisa a conversa de WhatsApp entre a academia Planeta Corpo Club+ e um EX-ALUNO que recebeu uma mensagem perguntando se quer renovar o plano. Devolva SOMENTE um JSON (sem markdown, sem texto extra) com os campos:
{
  "aluno_respondeu": true se o aluno escreveu alguma resposta de verdade (não só emoji/figurinha),
  "interesse_em_conhecer_planos": true se o aluno demonstrou interesse em renovar, voltar ou conhecer planos, valores ou promoções,
  "planos_apresentados": true se a academia (robô ou atendente) JÁ apresentou os planos/valores na conversa,
  "promocao_apresentada": true se a academia JÁ apresentou promoção/condição especial/campanha na conversa,
  "resumo_planos": resumo curto de quais planos/valores foram apresentados (ou null),
  "resumo_promocao": resumo curto da promoção apresentada (ou null),
  "houve_negociacao": true se o aluno foi além de um simples "ok/oi": perguntou valores ou condições, falou de objeção (preço, tempo, mudança, saúde), pediu para pensar, aceitou ou recusou explicando o motivo. false se ele só respondeu algo vago ou não conversou,
  "resumo_conversa": resumo objetivo, em português e na 3ª pessoa, de TODA a conversa até agora (o que o aluno disse, o que foi oferecido, objeções, combinados e próximo passo) — máximo 600 caracteres,
  "nivel_interesse": "alto" (quer voltar/fechar, pediu link ou forma de pagamento, marcou data), "medio" (interessado mas indeciso, vai pensar, pediu valores) ou "baixo" (recusou, sem interesse, sem resposta útil) — ou null se o aluno ainda não respondeu
}
Seja fiel ao que está escrito; não invente. A conversa pode ainda estar em andamento: avalie com o que existe até agora.`;

// Lê a conversa do ex-aluno desde o envio da mensagem de reativação e registra no checklist do GymFit o que já aconteceu (etapas 2, 3 e 4).
async function analisarConversaReativacao(matricula) {
    const linha = await db.get('SELECT * FROM reativacao_exalunos WHERE matricula = ?', matricula);
    if (!linha || !linha.enviado_em || linha.analises >= REATIVACAO_MAX_ANALISES) return;
    const rows = await db.all(
        `SELECT direcao, texto, tipo FROM conversas WHERE (telefone = ? OR substr(telefone, -8) = substr(?, -8)) AND ts > datetime(?, '+3 seconds') ORDER BY ts, id LIMIT 80`,
        [linha.telefone, linha.telefone, linha.enviado_em]);
    const texto = (r) => (r.texto && r.texto.trim()) || (r.tipo && r.tipo !== 'text' ? `[${r.tipo}]` : '');
    if (!rows.some(r => r.direcao === 'in' && texto(r))) return; // o aluno ainda não respondeu
    const msgPers = await db.get('SELECT texto FROM mensagens_personalizadas WHERE nome = ?', NOME_MENSAGEM_REATIVACAO);
    const transcricao = [`Academia (mensagem de reativação): ${(msgPers?.texto || '').replace(/[{[]\w+[\]}]/g, '…')}`,
        ...rows.filter(r => texto(r)).map(r => `${r.direcao === 'in' ? 'Aluno' : 'Academia'}: ${texto(r)}`)].join('\n');

    const bruto = await chamarIAParaTarefa(REATIVACAO_PROMPT_ANALISE, `Conversa:\n\n${transcricao}`);
    const achado = (bruto || '').match(/\{[\s\S]*\}/);
    if (!achado) throw new Error('a IA não devolveu o JSON da análise');
    const r = JSON.parse(achado[0]);
    if (!r.aluno_respondeu) return;

    const cortar = (t, n) => (typeof t === 'string' && t.trim() ? t.trim().slice(0, n) : undefined);
    const registrar = async (dados) => {
        try { return await registrarReativacaoAluno(matricula, dados); }
        catch (e) { console.error(`⚠️ Reativação ${matricula}: etapa "${dados.etapa}" não registrada no GymFit: ${e.message}`); return null; }
    };
    const feitos = [];
    await registrar({ etapa: 'contato' }); // sem efeito se já estava marcado; garante a ordem das etapas
    if ((r.planos_apresentados || r.promocao_apresentada)
        && await registrar({ etapa: 'negociacao', planos: r.planos_apresentados ? cortar(r.resumo_planos, 1900) : undefined, promocao: r.promocao_apresentada ? cortar(r.resumo_promocao, 1900) : undefined })) feitos.push('negociação');
    let tratativa = !!linha.tratativa_registrada;
    if (r.houve_negociacao && cortar(r.resumo_conversa, 3900) && await registrar({ etapa: 'tratativa', texto: cortar(r.resumo_conversa, 3900) })) { tratativa = true; feitos.push('tratativa'); }
    const nivel = ['alto', 'medio', 'baixo'].includes(r.nivel_interesse) ? r.nivel_interesse : null;
    let nivelRegistrado = null;
    if (nivel && tratativa && await registrar({ etapa: 'interesse', nivel })) { nivelRegistrado = nivel; feitos.push(`interesse ${nivel}`); }
    await db.run('UPDATE reativacao_exalunos SET analises = analises + 1, ultima_analise_em = ?, tratativa_registrada = ?, interesse = COALESCE(?, interesse) WHERE matricula = ?',
        [new Date().toISOString(), tratativa ? 1 : 0, nivelRegistrado, matricula]);
    console.log(`🔁 Reativação: conversa de ${linha.nome} (${matricula}) analisada — registrado no GymFit: ${feitos.length ? feitos.join(', ') : 'nada novo'}.`);
}

// Chamado a cada mensagem do aluno: espera a conversa assentar (a resposta do robô incluída) e analisa uma vez.
const reativacaoTimers = new Map();
function agendarAnaliseReativacao(numLimpo) {
    (async () => {
        await garantirTabelaReativacao();
        const linha = await buscarLinhaReativacao(numLimpo);
        if (!linha?.enviado_em || linha.analises >= REATIVACAO_MAX_ANALISES) return;
        if (moment().diff(moment(linha.enviado_em), 'days', true) > REATIVACAO_JANELA_RESPOSTA_DIAS) return;
        clearTimeout(reativacaoTimers.get(linha.matricula));
        reativacaoTimers.set(linha.matricula, setTimeout(() => {
            reativacaoTimers.delete(linha.matricula);
            analisarConversaReativacao(linha.matricula).catch(e => console.error(`❌ Análise da reativação de ${linha.matricula} falhou:`, e.message));
        }, REATIVACAO_ESPERA_ANALISE_MS));
    })().catch(e => console.error('❌ Reativação (agendar análise):', e.message));
}

// Contexto pra IA quando quem escreve é um ex-aluno que acabou de receber a mensagem de reativação.
async function montarContextoReativacaoIA(numLimpo) {
    try {
        await garantirTabelaReativacao();
        const linha = await buscarLinhaReativacao(numLimpo);
        if (!linha?.enviado_em || moment().diff(moment(linha.enviado_em), 'days', true) > REATIVACAO_JANELA_RESPOSTA_DIAS) return null;
        const dias = moment.tz('America/Sao_Paulo').startOf('day').diff(moment.tz(linha.plano_fim, 'YYYY-MM-DD', 'America/Sao_Paulo'), 'days');
        return `# EX-ALUNO EM REATIVAÇÃO\nEste contato é um EX-ALUNO (plano venceu há ${dias} dias) que recebeu da academia a mensagem de reativação perguntando se quer renovar e continuar treinando. Conduza a conversa para a volta dele:\n- Se demonstrar interesse em renovar, voltar ou conhecer planos/promoções, APRESENTE na hora os planos e a promoção vigente (use o treinamento e a CAMPANHA DO MÊS) e convide a fechar; se aceitar, diga que uma consultora conclui a renovação.\n- Se tiver objeção (preço, tempo, mudança), responda com empatia e uma alternativa curta.\n- Se disser que não quer, respeite, pergunte uma única vez o motivo e deixe a porta aberta. Não insista.`;
    } catch (e) {
        return null;
    }
}

// =====================================
// RENOVAÇÃO — esteira "Plano vencendo" (GymFit)
// =====================================
// Aluno ATIVO cujo plano vence em 30, 20 ou 10 dias recebe do GymFit a mensagem "A Vencer N Dias" (/api/gymfit/enviar-mensagem, com matricula + esteira).
// Guardamos o envio; quando o aluno responde, registra 1. Contato e a IA analisa a conversa (como na reativação) para registrar
// 2. Negociação, 3. Tratativa e 4. Interesse no checklist do CRM do GymFit (POST /integrations/chatbot/alunos/:matricula/renovacao).
const RENOVACAO_JANELA_RESPOSTA_DIAS = 14;
const RENOVACAO_MAX_ANALISES = 8;
const RENOVACAO_ESPERA_ANALISE_MS = 3 * 60 * 1000;
const RENOVACAO_DIAS_POR_ESTEIRA = { vencer_30: 30, vencer_20: 20, vencer_10: 10 };

let tabelaRenovacaoPronta = false;
async function garantirTabelaRenovacao() {
    if (tabelaRenovacaoPronta) return;
    await db.run(`CREATE TABLE IF NOT EXISTS renovacao_alunos (
        matricula INTEGER PRIMARY KEY,
        telefone TEXT NOT NULL,
        esteira TEXT NOT NULL,
        enviado_em TEXT,
        contato_registrado INTEGER NOT NULL DEFAULT 0,
        analises INTEGER NOT NULL DEFAULT 0,
        ultima_analise_em TEXT,
        interesse TEXT,
        tratativa_registrada INTEGER NOT NULL DEFAULT 0
    )`);
    tabelaRenovacaoPronta = true;
}

const buscarLinhaRenovacao = (numLimpo) => db.get('SELECT * FROM renovacao_alunos WHERE telefone = ? OR substr(telefone, -8) = substr(?, -8) ORDER BY enviado_em DESC LIMIT 1', [numLimpo, numLimpo]);

// Guarda o envio "A Vencer N Dias" do GymFit. Um registro por matrícula: um envio novo substitui o anterior (zera contato e análises).
// Nunca lança erro: o envio da mensagem não pode falhar por causa do controle da renovação.
async function registrarEnvioRenovacao({ telefone, matricula, esteira }) {
    try {
        const mat = parseInt(String(matricula ?? '').replace(/\D/g, ''), 10);
        if (!(mat > 0) || !RENOVACAO_DIAS_POR_ESTEIRA[esteira]) return;
        await garantirTabelaRenovacao();
        await db.run(`INSERT INTO renovacao_alunos (matricula, telefone, esteira, enviado_em) VALUES (?, ?, ?, ?)
            ON CONFLICT(matricula) DO UPDATE SET telefone = excluded.telefone, esteira = excluded.esteira, enviado_em = excluded.enviado_em,
            contato_registrado = 0, analises = 0, ultima_analise_em = NULL, interesse = NULL, tratativa_registrada = 0`,
            [mat, telefone, esteira, new Date().toISOString()]);
    } catch (e) {
        console.error('⚠️ Renovação: envio não guardado:', e.message);
    }
}

const REATIVACAO_PROMPT_RENOVACAO = `Você analisa a conversa de WhatsApp entre a academia Planeta Corpo Club+ e um ALUNO ATIVO cujo plano está perto de vencer; a academia mandou uma mensagem perguntando sobre a renovação. Devolva SOMENTE um JSON (sem markdown, sem texto extra) com os campos:
{
  "aluno_respondeu": true se o aluno escreveu alguma resposta de verdade (não só emoji/figurinha),
  "interesse_em_renovar": true se o aluno demonstrou interesse em renovar, continuar, conhecer planos, valores ou promoções,
  "planos_apresentados": true se a academia (robô ou atendente) JÁ apresentou os planos/valores na conversa,
  "promocao_apresentada": true se a academia JÁ apresentou promoção/condição especial/campanha na conversa,
  "resumo_planos": resumo curto de quais planos/valores foram apresentados (ou null),
  "resumo_promocao": resumo curto da promoção apresentada (ou null),
  "houve_negociacao": true se o aluno foi além de um simples "ok/oi": perguntou valores ou condições, falou de objeção (preço, tempo, mudança, saúde), pediu para pensar, aceitou ou recusou explicando o motivo. false se ele só respondeu algo vago ou não conversou,
  "resumo_conversa": resumo objetivo, em português e na 3ª pessoa, de TODA a conversa até agora (o que o aluno disse, o que foi oferecido, objeções, combinados e próximo passo) — máximo 600 caracteres,
  "nivel_interesse": "alto" (vai renovar, pediu link ou forma de pagamento, marcou data), "medio" (interessado mas indeciso, vai pensar, pediu valores) ou "baixo" (não quer renovar, sem interesse, sem resposta útil) — ou null se o aluno ainda não respondeu
}
Seja fiel ao que está escrito; não invente. A conversa pode ainda estar em andamento: avalie com o que existe até agora.`;

// Lê a conversa do aluno desde o envio do aviso de vencimento e registra no checklist do GymFit o que já aconteceu (etapas 2, 3 e 4).
async function analisarConversaRenovacao(matricula) {
    const linha = await db.get('SELECT * FROM renovacao_alunos WHERE matricula = ?', matricula);
    if (!linha || !linha.enviado_em || linha.analises >= RENOVACAO_MAX_ANALISES) return;
    const rows = await db.all(
        `SELECT direcao, texto, tipo FROM conversas WHERE (telefone = ? OR substr(telefone, -8) = substr(?, -8)) AND ts > datetime(?, '+3 seconds') ORDER BY ts, id LIMIT 80`,
        [linha.telefone, linha.telefone, linha.enviado_em]);
    const texto = (r) => (r.texto && r.texto.trim()) || (r.tipo && r.tipo !== 'text' ? `[${r.tipo}]` : '');
    if (!rows.some(r => r.direcao === 'in' && texto(r))) return; // o aluno ainda não respondeu
    const dias = RENOVACAO_DIAS_POR_ESTEIRA[linha.esteira];
    const msgPers = await db.get('SELECT texto FROM mensagens_personalizadas WHERE nome = ?', `A Vencer ${dias} Dias`);
    const transcricao = [`Academia (aviso de plano vencendo em ${dias} dias): ${(msgPers?.texto || '').replace(/[{[]\w+[\]}]/g, '…')}`,
        ...rows.filter(r => texto(r)).map(r => `${r.direcao === 'in' ? 'Aluno' : 'Academia'}: ${texto(r)}`)].join('\n');

    const bruto = await chamarIAParaTarefa(REATIVACAO_PROMPT_RENOVACAO, `Conversa:\n\n${transcricao}`);
    const achado = (bruto || '').match(/\{[\s\S]*\}/);
    if (!achado) throw new Error('a IA não devolveu o JSON da análise');
    const r = JSON.parse(achado[0]);
    if (!r.aluno_respondeu) return;

    const cortar = (t, n) => (typeof t === 'string' && t.trim() ? t.trim().slice(0, n) : undefined);
    const registrar = async (dados) => {
        try { return await registrarRenovacaoAluno(matricula, dados); }
        catch (e) { console.error(`⚠️ Renovação ${matricula}: etapa "${dados.etapa}" não registrada no GymFit: ${e.message}`); return null; }
    };
    const feitos = [];
    await registrar({ etapa: 'contato' }); // sem efeito se já estava marcado; garante a ordem das etapas
    if ((r.planos_apresentados || r.promocao_apresentada)
        && await registrar({ etapa: 'negociacao', planos: r.planos_apresentados ? cortar(r.resumo_planos, 1900) : undefined, promocao: r.promocao_apresentada ? cortar(r.resumo_promocao, 1900) : undefined })) feitos.push('negociação');
    let tratativa = !!linha.tratativa_registrada;
    if (r.houve_negociacao && cortar(r.resumo_conversa, 3900) && await registrar({ etapa: 'tratativa', texto: cortar(r.resumo_conversa, 3900) })) { tratativa = true; feitos.push('tratativa'); }
    const nivel = ['alto', 'medio', 'baixo'].includes(r.nivel_interesse) ? r.nivel_interesse : null;
    let nivelRegistrado = null;
    if (nivel && tratativa && await registrar({ etapa: 'interesse', nivel })) { nivelRegistrado = nivel; feitos.push(`interesse ${nivel}`); }
    await db.run('UPDATE renovacao_alunos SET analises = analises + 1, ultima_analise_em = ?, tratativa_registrada = ?, interesse = COALESCE(?, interesse) WHERE matricula = ?',
        [new Date().toISOString(), tratativa ? 1 : 0, nivelRegistrado, matricula]);
    console.log(`🔁 Renovação: conversa de ${matricula} (plano vence em ${dias} dias) analisada — registrado no GymFit: ${feitos.length ? feitos.join(', ') : 'nada novo'}.`);
}

// Chamado a cada mensagem do aluno: registra o contato (primeira resposta) e agenda a análise da conversa depois que ela assentar.
const renovacaoTimers = new Map();
function agendarAnaliseRenovacao(numLimpo) {
    (async () => {
        await garantirTabelaRenovacao();
        const linha = await buscarLinhaRenovacao(numLimpo);
        if (!linha?.enviado_em) return;
        if (moment().diff(moment(linha.enviado_em), 'days', true) > RENOVACAO_JANELA_RESPOSTA_DIAS) return;
        if (!linha.contato_registrado) {
            try {
                await registrarRenovacaoAluno(linha.matricula, { etapa: 'contato' });
                await db.run('UPDATE renovacao_alunos SET contato_registrado = 1 WHERE matricula = ?', linha.matricula);
            } catch (e) {
                console.error(`⚠️ Renovação ${linha.matricula}: contato não registrado no GymFit: ${e.message}`);
            }
        }
        if (linha.analises >= RENOVACAO_MAX_ANALISES) return;
        clearTimeout(renovacaoTimers.get(linha.matricula));
        renovacaoTimers.set(linha.matricula, setTimeout(() => {
            renovacaoTimers.delete(linha.matricula);
            analisarConversaRenovacao(linha.matricula).catch(e => console.error(`❌ Análise da renovação de ${linha.matricula} falhou:`, e.message));
        }, RENOVACAO_ESPERA_ANALISE_MS));
    })().catch(e => console.error('❌ Renovação (agendar análise):', e.message));
}

// Contexto pra IA quando quem escreve é um aluno com o plano vencendo e já recebeu o aviso (dentro da janela).
async function montarContextoRenovacaoIA(numLimpo) {
    try {
        await garantirTabelaRenovacao();
        const linha = await buscarLinhaRenovacao(numLimpo);
        if (!linha?.enviado_em || moment().diff(moment(linha.enviado_em), 'days', true) > RENOVACAO_JANELA_RESPOSTA_DIAS) return null;
        const dias = RENOVACAO_DIAS_POR_ESTEIRA[linha.esteira];
        return `# ALUNO COM PLANO VENCENDO\nEste contato é um aluno ATIVO cujo plano vence em cerca de ${dias} dias. A academia já mandou a mensagem "A Vencer ${dias} Dias" avisando do vencimento e convidando para renovar. Conduza a conversa para a renovação:\n- Se demonstrar interesse em renovar ou pedir valores/planos, APRESENTE na hora os planos e a promoção vigente (use o treinamento e a CAMPANHA DO MÊS) e convide a fechar; se aceitar, diga que uma consultora conclui a renovação.\n- Se tiver objeção (preço, tempo, mudança), responda com empatia e uma alternativa curta.\n- Se disser que não quer renovar, respeite, pergunte uma única vez o motivo e deixe a porta aberta. Não insista.`;
    } catch (e) {
        return null;
    }
}

// Chamado pela varredura de hora em hora: deixa a coluna MQV da tela em dia
// pra todo mundo da lista (a cobrança confere de novo antes de cada envio).
async function atualizarMQVRespondidoDaLista() {
    const linhas = await db.all('SELECT appointment_id, telefone, matricula, data, horario FROM agenda_avaliacoes_hoje');
    if (!linhas.length) return;
    const mqvs = await buscarMQVsRecentes(inicioBuscaMQV());
    for (const linha of linhas) {
        await db.run('UPDATE agenda_avaliacoes_hoje SET mqv_respondido_em = ? WHERE appointment_id = ?', [ultimoMQVValido(linha, mqvs), linha.appointment_id]);
    }
}

let agendaAvaliacaoRunning = false;
let agendaAvaliacaoProgress = { total: 0, encontrados: 0, sem_whatsapp: 0, running: false, erro: null };

app.get('/api/agenda-avaliacao/status', async (req, res) => {
    const row = await db.get("SELECT valor FROM configuracoes WHERE chave = 'agenda_avaliacao_ultima_atualizacao'");
    res.json({ ...agendaAvaliacaoProgress, ultima_atualizacao: row?.valor || null });
});

app.get('/api/agenda-avaliacao', async (req, res) => {
    const lista = await db.all('SELECT * FROM agenda_avaliacoes_hoje ORDER BY data ASC, horario ASC');
    // Coluna MQV: respondeu (dentro dos 10 dias)? senão, quando sai a próxima cobrança.
    const agora = moment.tz('America/Sao_Paulo');
    res.json(lista.map(linha => {
        const mqvValido = !!linha.mqv_respondido_em && moment(linha.mqv_respondido_em).isSameOrAfter(limiteValidadeMQV(linha));
        const horarios = horariosCobrancaMQV(linha);
        const proxima = mqvValido ? null : horarios.find(h => h.isAfter(agora) && (!linha.mqv_ultimo_slot || h.isAfter(moment(linha.mqv_ultimo_slot))));
        return {
            ...linha,
            mqv_valido: mqvValido,
            mqv_total: horarios.length,
            mqv_proxima: proxima ? `${proxima.isSame(agora, 'day') ? 'hoje' : 'amanhã'} ${proxima.format('HH:mm')}` : null,
        };
    }));
});

app.get('/api/agenda-avaliacao/mqv-config', async (req, res) => {
    res.json({ ativa: await cobrancaMQVAtiva() });
});

app.put('/api/agenda-avaliacao/mqv-config', async (req, res) => {
    await db.run(`INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES ('mqv_cobranca_ativa', ?)`, req.body?.ativa ? '1' : '0');
    console.log(`📝 Cobrança do MQV ${req.body?.ativa ? 'LIGADA' : 'DESLIGADA'} pela tela.`);
    res.json({ ativa: !!req.body?.ativa });
});

// Chave é appointment_id, não telefone — quem não tem WhatsApp válido cadastrado
// na Pacto também precisa aparecer aqui (é exatamente quem mais precisa de
// correção antes de automatizar), e não dá pra usar telefone como chave pra
// linha que ainda não tem telefone nenhum.
app.delete('/api/agenda-avaliacao/:appointmentId', async (req, res) => {
    const { appointmentId } = req.params;
    try {
        const linha = await db.get('SELECT telefone FROM agenda_avaliacoes_hoje WHERE appointment_id = ?', appointmentId);
        if (linha?.telefone) {
            const etiquetaId = await garantirEtiquetaAgendamentoAF();
            await removerEtiquetaContato(linha.telefone, etiquetaId);
        }
        await db.run('DELETE FROM agenda_avaliacoes_hoje WHERE appointment_id = ?', appointmentId);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Corrige nome/matrícula/horário/professor/telefone ANTES de disparar a
// confirmação — os 4 primeiros alimentam direto os placeholders {nome}/
// {matricula}/{horario}/{professor} da automação "Agendamento Avaliação".
// Telefone É editável aqui de propósito: é o caso de uso principal — aluno
// sem WhatsApp cadastrado (ou cadastrado errado) na Pacto só ganha a etiqueta
// "Agendamento AF" (e entra na fila de disparo) depois de alguém corrigir o
// número aqui.
app.put('/api/agenda-avaliacao/:appointmentId', async (req, res) => {
    const { appointmentId } = req.params;
    const { nome, matricula, horario, professor, telefone } = req.body;
    try {
        const linha = await db.get('SELECT * FROM agenda_avaliacoes_hoje WHERE appointment_id = ?', appointmentId);
        if (!linha) return res.status(404).json({ error: 'Agendamento não encontrado.' });

        const telefoneDigitado = (telefone || '').trim();
        const telefoneNovo = telefoneDigitado ? normalizarTelefoneImportado(telefoneDigitado) : null;
        if (telefoneDigitado && !telefoneNovo) {
            return res.status(400).json({ error: 'Número de WhatsApp inválido — confira o DDD e o número.' });
        }

        await db.run(
            'UPDATE agenda_avaliacoes_hoje SET nome = ?, matricula = ?, horario = ?, professor = ?, telefone = ? WHERE appointment_id = ?',
            [(nome || '').trim() || null, (matricula || '').trim() || null, (horario || '').trim() || null, (professor || '').trim() || null, telefoneNovo, appointmentId]
        );

        if (linha.telefone !== telefoneNovo) {
            const etiquetaId = await garantirEtiquetaAgendamentoAF();
            if (linha.telefone) await removerEtiquetaContato(linha.telefone, etiquetaId);
            if (telefoneNovo) {
                await aplicarEtiquetaContato(telefoneNovo, etiquetaId);
                // Mesma regra do ciclo automático: só pede confirmação 1x por
                // agendamento. Corrigir o telefone é o caso de uso principal
                // pra entrar na fila pela primeira vez (aluno sem WhatsApp
                // cadastrado até então), então tenta disparar já — a janela de
                // horário da automação decide se sai agora ou espera.
                if (!linha.confirmacao_solicitada_em) {
                    await db.run('UPDATE agenda_avaliacoes_hoje SET confirmacao_solicitada_em = CURRENT_TIMESTAMP WHERE appointment_id = ?', appointmentId);
                    const automacaoAF = await db.get('SELECT id FROM automacoes WHERE etiqueta_id = ?', etiquetaId);
                    if (automacaoAF) {
                        await importarContatosParaAutomacao(automacaoAF.id);
                        io.emit('automacoes_atualizadas');
                        await dispararAutomacaoComGuardas(automacaoAF.id, 'Agenda de Avaliação (correção manual de telefone)');
                    }
                }
            }
        }

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Varre a agenda de avaliação física das PRÓXIMAS 24 HORAS (via Supabase da
// Planeta Corpo — a API só devolve 1 dia por chamada, então busca hoje +
// amanhã e filtra pelo horário de verdade) e etiqueta cada aluno novo como
// "Agendamento AF". Quem acabou de ganhar a etiqueta AGORA (nunca tinha
// confirmação pedida pra esse appointment_id específico) entra na fila da
// automação "Agendamento Avaliação" e o disparo já é tentado no mesmo ciclo —
// a janela de horário configurada nela decide se sai agora ou fica na fila
// pra próxima rodada (ver dispararAutomacaoComGuardas). Roda tanto no clique
// manual de "Atualizar Lista" quanto sozinha de hora em hora (ver setInterval
// mais abaixo).
//
// Essa integração (sistema de agendamento, NADA a ver com a Pacto) só traz
// matrícula/horário/professor — não vem telefone nenhum dela. O telefone é
// resolvido correlacionando a matrícula com um contato que já existe aqui
// (tabela leads) — sem isso, a linha fica sem WhatsApp e sem etiqueta até
// alguém corrigir manualmente na tela (editar → WhatsApp).
async function processarAgendaAvaliacao() {
    if (agendaAvaliacaoRunning) return;
    agendaAvaliacaoRunning = true;
    agendaAvaliacaoProgress = { total: 0, encontrados: 0, sem_whatsapp: 0, running: true, erro: null };
    io.emit('agenda_avaliacao_progress', agendaAvaliacaoProgress);
    try {
        const etiquetaId = await garantirEtiquetaAgendamentoAF();
        const agora = moment.tz('America/Sao_Paulo');
        const limite24h = agora.clone().add(24, 'hours');
        const hojeYMD = agora.format('YYYY-MM-DD');
        const amanhaYMD = agora.clone().add(1, 'day').format('YYYY-MM-DD');

        // Sequencial (não Promise.all) de propósito: cada chamada já faz um
        // login novo na Agenda (ver agendaLogin em agenda.js) — com esse
        // scan rodando de hora em hora agora, não vale a pena dobrar a carga
        // de login simultâneo só pra ganhar um segundo.
        const respostaHoje = await buscarAgendaDoDia({ date: hojeYMD });
        const respostaAmanha = await buscarAgendaDoDia({ date: amanhaYMD });
        const agendamentosComData = [
            ...(respostaHoje?.appointments || []).map(ag => ({ ag, data: hojeYMD })),
            ...(respostaAmanha?.appointments || []).map(ag => ({ ag, data: amanhaYMD })),
        ];

        // Só entra quem cai de verdade nas próximas 24h a partir de AGORA —
        // um horário de hoje já passado (consultado de noite pra um horário
        // de manhã) fica de fora, e um de amanhã fora das 24h também.
        const agendamentos = agendamentosComData.filter(({ ag, data }) => {
            const horario = (ag.time || '').slice(0, 5);
            if (!horario) return false;
            const dataHora = moment.tz(`${data} ${horario}`, 'YYYY-MM-DD HH:mm', 'America/Sao_Paulo');
            return dataHora.isValid() && dataHora.isSameOrAfter(agora) && dataHora.isBefore(limite24h);
        });
        agendaAvaliacaoProgress.total = agendamentos.length;

        const jaEstavam = await db.all('SELECT appointment_id, telefone FROM agenda_avaliacoes_hoje');
        const idsNovos = new Set();
        const telefonesNovosPraConfirmar = [];

        for (const { ag, data } of agendamentos) {
            // appointment_id é a chave da linha agora (telefone pode não existir
            // ainda) — sem ele não dá pra rastrear esse agendamento entre
            // varreduras nem editar depois, então esse caso raro é pulado de verdade.
            const appointmentId = ag.appointment_id ? String(ag.appointment_id) : null;
            if (!appointmentId) {
                console.log(`⚠️ Agenda de Avaliação: agendamento de ${ag.aluno?.nome || 'aluno'} sem appointment_id — pulado.`);
                continue;
            }
            idsNovos.add(appointmentId);

            // Correlaciona pela matrícula com um contato já existente (leads) —
            // é a única fonte de telefone aqui, a agenda não traz WhatsApp.
            const matricula = ag.aluno?.matricula ? String(ag.aluno.matricula).trim() : null;
            let numLimpo = null;
            if (matricula) {
                // Compara tanto o texto exato quanto o valor numérico — a Agenda de
                // Avaliação (Planeta Corpo) manda a matrícula sem zeros à esquerda
                // (ex: "4079"), enquanto o Pacto costuma salvar em Contatos com
                // zeros à esquerda (ex: "004079"); sem isso, o correlacionamento
                // falhava silenciosamente pra todo aluno com matrícula < 6 dígitos.
                const contato = await db.get(
                    `SELECT telefone FROM leads
                     WHERE matricula IS NOT NULL AND TRIM(matricula) != '' AND (
                        TRIM(matricula) = ?
                        OR CAST(matricula AS INTEGER) = CAST(? AS INTEGER)
                     )`,
                    [matricula, matricula]
                );
                // normalizarTelefoneBR — leads.telefone pode estar sem o 9º dígito
                // (import antigo do Pacto); sem isso a etiqueta vai pro telefone
                // errado e cria uma conversa fantasma separada da real.
                if (contato?.telefone) numLimpo = normalizarTelefoneBR(contato.telefone.replace('@c.us', '').replace('@lid', ''));
            }
            // Sem contato correlacionado: a linha AINDA é salva (aparece na tela
            // pra alguém corrigir o WhatsApp manualmente antes de automatizar) —
            // só não ganha a etiqueta, já que não tem telefone nenhum pra aplicar.
            if (!numLimpo) {
                agendaAvaliacaoProgress.sem_whatsapp++;
                console.log(`⚠️ Agenda de Avaliação: ${ag.aluno?.nome || 'aluno'} (matrícula ${matricula || '?'}) sem contato correlacionado nos Contatos — sem etiqueta até corrigir na tela.`);
            }

            // Preserva confirmacao_solicitada_em de uma varredura anterior — o
            // de-dup é por appointment_id, não por dia civil: um agendamento de
            // amanhã visto hoje à noite e de novo amanhã de manhã (ainda dentro
            // da janela de 24h) não pode tomar confirmação em dobro.
            const linhaAnterior = await db.get('SELECT confirmacao_solicitada_em FROM agenda_avaliacoes_hoje WHERE appointment_id = ?', appointmentId);
            const horario = (ag.time || '').slice(0, 5);
            await db.run(
                `INSERT INTO agenda_avaliacoes_hoje (appointment_id, telefone, nome, matricula, horario, professor, data, atualizado_em)
                 VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                 ON CONFLICT(appointment_id) DO UPDATE SET telefone = excluded.telefone, nome = excluded.nome,
                    matricula = excluded.matricula, horario = excluded.horario, professor = excluded.professor,
                    data = excluded.data, atualizado_em = CURRENT_TIMESTAMP`,
                [appointmentId, numLimpo, ag.aluno?.nome || null, ag.aluno?.matricula || null, horario, ag.professor?.nome || null, data]
            );
            if (numLimpo) {
                await aplicarEtiquetaContato(numLimpo, etiquetaId);
                agendaAvaliacaoProgress.encontrados++;
                if (!linhaAnterior?.confirmacao_solicitada_em) {
                    await db.run('UPDATE agenda_avaliacoes_hoje SET confirmacao_solicitada_em = CURRENT_TIMESTAMP WHERE appointment_id = ?', appointmentId);
                    telefonesNovosPraConfirmar.push(numLimpo);
                }
            }
        }

        // Quem estava na lista de uma varredura anterior mas não está mais nas
        // próximas 24h: sai da lista e perde a etiqueta (foi cancelado,
        // remarcado, ou o horário já passou).
        for (const c of jaEstavam) {
            if (!idsNovos.has(c.appointment_id)) {
                await db.run('DELETE FROM agenda_avaliacoes_hoje WHERE appointment_id = ?', c.appointment_id);
                if (c.telefone) await removerEtiquetaContato(c.telefone, etiquetaId);
            }
        }

        // Coluna MQV da tela — falha aqui não pode derrubar a varredura.
        try { await atualizarMQVRespondidoDaLista(); } catch (e) { console.error('Agenda de Avaliação: não deu pra conferir os MQVs da lista:', e.message); }

        const ultimaAtualizacao = new Date().toISOString();
        await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['agenda_avaliacao_ultima_atualizacao', ultimaAtualizacao]);
        agendaAvaliacaoProgress.running = false;
        io.emit('agenda_avaliacao_progress', agendaAvaliacaoProgress);
        io.emit('agenda_avaliacao_done', { ...agendaAvaliacaoProgress, ultima_atualizacao: ultimaAtualizacao });
        console.log(`✅ Agenda de Avaliação: ${agendaAvaliacaoProgress.encontrados} aluno(s) etiquetado(s), ${agendaAvaliacaoProgress.sem_whatsapp} sem WhatsApp válido, de ${agendaAvaliacaoProgress.total} agendamento(s) nas próximas 24h.`);

        // Tenta disparar sempre, mesmo sem nenhuma confirmação NOVA neste ciclo
        // — quem foi descoberto fora da janela de horário num ciclo anterior
        // (ex: agendamento visto às 22h, janela 07h–21h) fica esperando na fila
        // e só sai quando um ciclo dentro da janela tentar de novo; se só
        // disparasse quando havia gente nova, esse caso ficaria preso pra
        // sempre até aparecer outro agendamento novo. importarContatosParaAutomacao
        // é idempotente (sincroniza com quem tem a etiqueta hoje) e
        // dispararAutomacaoComGuardas já respeita a janela de horário
        // configurada na automação: fora dela, só devolve erro e a fila fica
        // intacta pra tentar de novo no próximo ciclo (1h).
        const automacaoAF = await db.get('SELECT id, nome FROM automacoes WHERE etiqueta_id = ?', etiquetaId);
        if (automacaoAF) {
            await importarContatosParaAutomacao(automacaoAF.id);
            io.emit('automacoes_atualizadas');
            const resultado = await dispararAutomacaoComGuardas(automacaoAF.id, 'Agenda de Avaliação (ciclo automático 24h)');
            if (!resultado.ok && telefonesNovosPraConfirmar.length > 0) {
                console.log(`⏳ Agenda de Avaliação: ${telefonesNovosPraConfirmar.length} confirmação(ões) nova(s) na fila, aguardando pra disparar — ${resultado.error}`);
            }
        }
    } catch (e) {
        console.error('❌ Erro na varredura da Agenda de Avaliação:', e.message);
        agendaAvaliacaoProgress.running = false;
        agendaAvaliacaoProgress.erro = e.message;
        io.emit('agenda_avaliacao_progress', agendaAvaliacaoProgress);
    } finally {
        agendaAvaliacaoRunning = false;
    }
}

app.post('/api/agenda-avaliacao/atualizar', async (req, res) => {
    if (agendaAvaliacaoRunning) return res.status(400).json({ error: 'Uma atualização da Agenda de Avaliação já está em andamento.' });
    res.json({ success: true });
    processarAgendaAvaliacao().catch(e => console.error('Erro ao processar agenda de avaliação:', e.message));
});

// Ciclo automático: varre as próximas 24h, etiqueta quem é novo e tenta
// disparar a confirmação — de hora em hora, o dia inteiro (a janela de
// horário configurada na automação "Agendamento Avaliação", não isso aqui, é
// quem decide se o disparo sai agora ou espera a próxima rodada). setTimeout
// inicial dá um respiro pro boot (conexão do WhatsApp, carga de leads) antes
// do primeiro ciclo.
setInterval(() => processarAgendaAvaliacao().catch(e => console.error('Erro no ciclo automático da Agenda de Avaliação:', e.message)), 60 * 60 * 1000);
setTimeout(() => processarAgendaAvaliacao().catch(e => console.error('Erro no ciclo automático da Agenda de Avaliação:', e.message)), 3 * 60 * 1000);

// =====================================
// INTEGRAÇÃO — CONTRATOS ANUAIS VENCENDO (30/20/10 DIAS)
// =====================================
// Varre os contatos com matrícula conhecida (mesma fonte da Situação
// Financeira), busca o contrato ATIVO de cada um via obterContratosPorMatricula
// e etiqueta quem tem plano ANUAL vencendo em EXATAMENTE 30, 20 ou 10 dias — um
// marco por vez (não uma janela): quem bateu "30 dias" hoje sai da lista amanhã
// mesmo sem renovar, e só reaparece quando bater "20 dias" (pedido explícito do
// usuário: marco exato, não "faltam até X dias").
//
// "Plano anual" não vem marcado em nenhum campo estruturado da Pacto (duracao e
// plano.tipoPlano vêm sempre null, confirmado ao vivo em produção) — é inferido
// calculando a duração real do contrato (vigenciaAteAjustada - vigenciaDe).
// Contratos anuais reais testados deram 364-424 dias; o corte de 300 dias fica
// bem acima de qualquer plano semestral (~180 dias), então não gera falso
// positivo pra planos mais curtos.
//
// RATE LIMIT PRÓPRIO desse endpoint da Pacto: 1 requisição por segundo (ver
// obterContratosPorMatricula em pacto.js) — bem mais restrito que Situação
// Financeira/Ativos (que processam em lotes de 5 em paralelo). Por isso aqui é
// SEQUENCIAL com delay entre cada chamada, e por isso a Programação padrão roda
// de madrugada: pra base atual (~3800 matrículas) a varredura completa leva
// mais de 1 hora.
const CONTRATOS_ANUAIS_DURACAO_MINIMA_DIAS = 300;
const CONTRATOS_ANUAIS_MARCOS = [30, 20, 10];
const CONTRATOS_ANUAIS_DELAY_MS = 150; // o GymFit não tem o limite de 1 req/s da Pacto; só um respiro entre as chamadas

async function garantirEtiquetaContratoVence(marco) {
    const nome = `Falta${marco}`;
    const existente = await db.get('SELECT id FROM etiquetas WHERE LOWER(nome) = LOWER(?)', nome);
    if (existente) return existente.id;
    const cores = { 30: '#3b82f6', 20: '#f59e0b', 10: '#EF4444' };
    const result = await db.run('INSERT INTO etiquetas (nome, cor) VALUES (?, ?)', [nome, cores[marco] || '#a855f7']);
    return result.lastID;
}

let contratosAnuaisRunning = false;
let contratosAnuaisProgress = { total: 0, verificados: 0, encontrados: 0, running: false };

app.get('/api/pacto/contratos-anuais/status', async (req, res) => {
    // Mesmo padrão de status/última-atualização usado em Situação Financeira —
    // ver comentário em /api/pacto/inadimplentes/status.
    const row = await db.get("SELECT valor FROM configuracoes WHERE chave = 'pacto_contratos_anuais_ultima_atualizacao'");
    res.json({ ...contratosAnuaisProgress, ultima_atualizacao: row?.valor || null });
});

app.get('/api/pacto/contratos-anuais', async (req, res) => {
    const lista = await db.all('SELECT * FROM pacto_contratos_anuais ORDER BY marco ASC, vigencia_ate ASC');
    res.json(lista);
});

// Remoção manual: some da lista e desvincula as três etiquetas de marco na
// hora (mesmo padrão de /api/pacto/inadimplentes/:telefone — remover uma
// etiqueta que o contato não tem é um DELETE de 0 linhas, sem custo real). Se
// ainda estiver no marco de verdade, volta a aparecer na próxima varredura.
app.delete('/api/pacto/contratos-anuais/:telefone', async (req, res) => {
    const { telefone } = req.params;
    try {
        for (const marco of CONTRATOS_ANUAIS_MARCOS) {
            const etiquetaId = await garantirEtiquetaContratoVence(marco);
            await removerEtiquetaContato(telefone, etiquetaId);
        }
        await db.run('DELETE FROM pacto_contratos_anuais WHERE telefone = ?', telefone);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

async function processarContratosAnuaisVencendo() {
    if (contratosAnuaisRunning) return;
    contratosAnuaisRunning = true;
    try {
        const contatos = await db.all("SELECT telefone, matricula FROM leads WHERE matricula IS NOT NULL AND matricula != ''");
        const etiquetaPorMarco = {};
        for (const marco of CONTRATOS_ANUAIS_MARCOS) etiquetaPorMarco[marco] = await garantirEtiquetaContratoVence(marco);

        contratosAnuaisProgress = { total: contatos.length, verificados: 0, encontrados: 0, running: true };
        io.emit('pacto_contratos_anuais_progress', contratosAnuaisProgress);

        let primeiro = true;
        for (const contato of contatos) {
            if (!contratosAnuaisRunning) break;
            if (!primeiro) await delay(CONTRATOS_ANUAIS_DELAY_MS); // respeita o rate limit de 1 req/s da Pacto
            primeiro = false;

            // normalizarTelefoneBR pelo mesmo motivo de processarInadimplentesPacto
            // (matrícula antiga pode ter telefone salvo sem o 9º dígito).
            const numLimpo = normalizarTelefoneBR(contato.telefone.replace('@c.us', '').replace('@lid', ''));
            try {
                const contratos = await obterContratosPorMatricula(contato.matricula);
                // Pode haver mais de um contrato "AT" em teoria — pega o de vigência
                // mais recente (maior vigenciaDe) como o vigente de verdade.
                const vigentes = contratos.filter(c => c.situacao === 'AT');
                const vigente = vigentes.sort((a, b) => (b.vigenciaDe || 0) - (a.vigenciaDe || 0))[0];

                const jaEstavaNoCache = await db.get('SELECT 1 FROM pacto_contratos_anuais WHERE telefone = ?', numLimpo);

                let marcoAtual = null;
                if (vigente && vigente.vigenciaDe && vigente.vigenciaAteAjustada) {
                    const duracaoDias = Math.round((vigente.vigenciaAteAjustada - vigente.vigenciaDe) / 86400000); // fim = último instante do dia, então já conta o dia final
                    if (duracaoDias >= CONTRATOS_ANUAIS_DURACAO_MINIMA_DIAS) {
                        // Diferença em DIAS DE CALENDÁRIO (não em 24h corridas): não depende do horário em que a varredura roda.
                        const diasRestantes = moment.tz(vigente.vigenciaAteAjustada, 'America/Sao_Paulo').startOf('day').diff(moment.tz('America/Sao_Paulo').startOf('day'), 'days');
                        if (CONTRATOS_ANUAIS_MARCOS.includes(diasRestantes)) marcoAtual = diasRestantes;
                    }
                }

                if (marcoAtual) {
                    await db.run(
                        `INSERT INTO pacto_contratos_anuais (telefone, nome, matricula, descricao_plano, vigencia_ate, marco, atualizado_em)
                         VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                         ON CONFLICT(telefone) DO UPDATE SET nome = excluded.nome, matricula = excluded.matricula,
                            descricao_plano = excluded.descricao_plano, vigencia_ate = excluded.vigencia_ate,
                            marco = excluded.marco, atualizado_em = CURRENT_TIMESTAMP`,
                        [numLimpo, vigente.pessoaDTO?.nome || null, contato.matricula, vigente.descricaoPlano || null, new Date(vigente.vigenciaAteAjustada).toISOString(), marcoAtual]
                    );
                    await aplicarEtiquetaContato(numLimpo, etiquetaPorMarco[marcoAtual]);
                    // Remove as OUTRAS etiquetas de marco — caso o contato tenha ficado
                    // "preso" numa etiqueta de uma varredura anterior (ex: reagendou a
                    // Programação e pulou um dia).
                    for (const marco of CONTRATOS_ANUAIS_MARCOS) {
                        if (marco !== marcoAtual) await removerEtiquetaContato(numLimpo, etiquetaPorMarco[marco]);
                    }
                    contratosAnuaisProgress.encontrados++;
                } else if (jaEstavaNoCache) {
                    await db.run('DELETE FROM pacto_contratos_anuais WHERE telefone = ?', numLimpo);
                    for (const marco of CONTRATOS_ANUAIS_MARCOS) await removerEtiquetaContato(numLimpo, etiquetaPorMarco[marco]);
                }
            } catch (err) {
                console.error(`❌ Erro ao checar contrato da matrícula ${contato.matricula}:`, err.message);
            }
            contratosAnuaisProgress.verificados++;
            if (contratosAnuaisProgress.verificados % 20 === 0) io.emit('pacto_contratos_anuais_progress', contratosAnuaisProgress);
        }

        const ultimaAtualizacao = new Date().toISOString();
        await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['pacto_contratos_anuais_ultima_atualizacao', ultimaAtualizacao]);
        io.emit('pacto_contratos_anuais_progress', contratosAnuaisProgress);
        io.emit('pacto_contratos_anuais_done', { ...contratosAnuaisProgress, ultima_atualizacao: ultimaAtualizacao });
        console.log(`✅ Varredura de contratos anuais finalizada: ${contratosAnuaisProgress.encontrados} vencendo em 30/20/10 dias, de ${contratosAnuaisProgress.verificados} verificados.`);
    } finally {
        contratosAnuaisProgress.running = false;
        contratosAnuaisRunning = false;
    }
}

app.post('/api/pacto/contratos-anuais/atualizar', async (req, res) => {
    if (contratosAnuaisRunning) return res.status(400).json({ error: 'Uma varredura de contratos anuais já está em andamento.' });
    res.json({ success: true });
    processarContratosAnuaisVencendo().catch(e => console.error('Erro ao processar contratos anuais:', e.message));
});

// =====================================
// INTEGRAÇÃO — SORTEIO DE RESGATE EX-ALUNOS
// =====================================
// Sorteia diariamente uma amostra aleatória de contatos com a etiqueta
// "Ex-Aluno" (aplicada pela integração "Alunos Ativos x Ex-Aluno") e aplica a
// etiqueta temporária "Resgate Ex-Aluno" (duracao_dias=1) — some sozinha no
// dia seguinte via expirarEtiquetasTemporarias, igual qualquer outra etiqueta
// temporária do sistema (ver comentário em torno de `ALTER TABLE etiquetas
// ADD COLUMN duracao_dias`). NÃO manda mensagem nenhuma sozinho: a Automação
// "Campanha de Resgate Ex-Alunos" (criada pelo usuário no menu Automação,
// vinculada a essa mesma etiqueta, com suas próprias etapas/mensagens) é quem
// cuida do envio via Importar Lista + Disparar Mensagens — mesmo padrão da
// Agenda de Avaliação e da Cobrança de Inadimplentes.
//
// Quem já foi sorteado nos últimos N dias (mínimo 30, configurável) fica de
// fora — histórico em resgate_exalunos_sorteios, tabela dedicada só pra esse
// controle (não é afetada pela limpeza de 90 dias de disparo_envios_log).
const NOME_ETIQUETA_RESGATE_EXALUNO = 'Resgate Ex-Aluno';
async function garantirEtiquetaResgateExAluno() {
    const existente = await db.get('SELECT id, duracao_dias FROM etiquetas WHERE LOWER(nome) = LOWER(?)', NOME_ETIQUETA_RESGATE_EXALUNO);
    if (existente) {
        // Corrige caso a etiqueta já existisse sem TTL (ex: criada manualmente
        // antes dessa feature existir) — sem isso a "lista" nunca expiraria sozinha.
        if (!existente.duracao_dias) await db.run('UPDATE etiquetas SET duracao_dias = 1 WHERE id = ?', existente.id);
        return existente.id;
    }
    const result = await db.run('INSERT INTO etiquetas (nome, cor, duracao_dias) VALUES (?, ?, 1)', [NOME_ETIQUETA_RESGATE_EXALUNO, '#a855f7']);
    return result.lastID;
}

const RESGATE_EXALUNOS_DIAS_SEM_REPETIR_MINIMO = 30;

async function obterConfigResgateExAlunos() {
    const linhas = await db.all(
        `SELECT chave, valor FROM configuracoes WHERE chave IN ('resgate_exalunos_quantidade', 'resgate_exalunos_dias_sem_repetir')`
    );
    const mapa = Object.fromEntries(linhas.map(l => [l.chave, l.valor]));
    return {
        quantidade: Number(mapa.resgate_exalunos_quantidade) || 5,
        diasSemRepetir: Math.max(Number(mapa.resgate_exalunos_dias_sem_repetir) || RESGATE_EXALUNOS_DIAS_SEM_REPETIR_MINIMO, RESGATE_EXALUNOS_DIAS_SEM_REPETIR_MINIMO),
    };
}

let resgateExAlunosRunning = false;
let resgateExAlunosProgress = { total: 0, sorteados: 0, running: false, erro: null };

app.get('/api/resgate-exalunos/config', async (req, res) => {
    try {
        res.json(await obterConfigResgateExAlunos());
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/resgate-exalunos/config', async (req, res) => {
    const { quantidade, diasSemRepetir } = req.body || {};
    const qtd = Number(quantidade);
    if (!Number.isInteger(qtd) || qtd <= 0) return res.status(400).json({ error: 'Quantidade deve ser um número inteiro maior que zero.' });
    const dias = Number(diasSemRepetir);
    if (!Number.isInteger(dias) || dias < RESGATE_EXALUNOS_DIAS_SEM_REPETIR_MINIMO) {
        return res.status(400).json({ error: `Dias sem repetir deve ser um número inteiro de pelo menos ${RESGATE_EXALUNOS_DIAS_SEM_REPETIR_MINIMO}.` });
    }
    try {
        await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['resgate_exalunos_quantidade', String(qtd)]);
        await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['resgate_exalunos_dias_sem_repetir', String(dias)]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/resgate-exalunos/status', async (req, res) => {
    const row = await db.get("SELECT valor FROM configuracoes WHERE chave = 'resgate_exalunos_ultima_execucao'");
    res.json({ ...resgateExAlunosProgress, ultima_execucao: row?.valor || null });
});

// Lista quem foi sorteado hoje — transparência (conferir a lista) e debug
// (confirmar que o sorteio rodou e quem entrou na etiqueta temporária).
app.get('/api/resgate-exalunos/sorteados-hoje', async (req, res) => {
    try {
        // sorteado_em é DATETIME DEFAULT CURRENT_TIMESTAMP (UTC, formato
        // "YYYY-MM-DD HH:MM:SS") — comparar com .toISOString() (formato
        // "T"/"Z") quebra a comparação lexicográfica; mesmo padrão de
        // conversão usado em /api/broadcast/historico.
        const inicio = moment.tz('America/Sao_Paulo').startOf('day').utc().format('YYYY-MM-DD HH:mm:ss');
        const lista = await db.all(
            'SELECT telefone, nome, matricula, sorteado_em FROM resgate_exalunos_sorteios WHERE sorteado_em >= ? ORDER BY sorteado_em DESC',
            inicio
        );
        res.json(lista.map(l => ({ ...l, sorteado_em: sqliteTsParaIso(l.sorteado_em) })));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

async function processarSorteioResgateExAlunos() {
    if (resgateExAlunosRunning) return;
    resgateExAlunosRunning = true;
    resgateExAlunosProgress = { total: 0, sorteados: 0, running: true, erro: null };
    io.emit('resgate_exalunos_progress', resgateExAlunosProgress);
    try {
        const { quantidade, diasSemRepetir } = await obterConfigResgateExAlunos();
        const etiquetaResgateId = await garantirEtiquetaResgateExAluno();
        const etiquetaExAlunoId = await garantirEtiquetaExAluno();

        const candidatos = await db.all(
            `SELECT l.telefone, l.nome, l.matricula FROM leads l
             INNER JOIN contato_etiquetas ce ON ce.telefone = l.telefone AND ce.etiqueta_id = ?
             WHERE l.telefone NOT IN (
                SELECT telefone FROM resgate_exalunos_sorteios WHERE sorteado_em >= datetime('now', ?)
             )
             ORDER BY RANDOM() LIMIT ?`,
            [etiquetaExAlunoId, `-${diasSemRepetir} days`, quantidade]
        );
        resgateExAlunosProgress.total = candidatos.length;

        for (const c of candidatos) {
            await aplicarEtiquetaContato(c.telefone, etiquetaResgateId);
            await db.run(
                'INSERT INTO resgate_exalunos_sorteios (telefone, nome, matricula) VALUES (?, ?, ?)',
                [c.telefone, c.nome, c.matricula]
            );
            resgateExAlunosProgress.sorteados++;
        }

        const agora = new Date().toISOString();
        await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['resgate_exalunos_ultima_execucao', agora]);
        resgateExAlunosProgress.running = false;
        io.emit('resgate_exalunos_progress', resgateExAlunosProgress);
        io.emit('resgate_exalunos_done', { ...resgateExAlunosProgress, ultima_execucao: agora });
        console.log(`🎯 Sorteio Resgate Ex-Alunos: ${resgateExAlunosProgress.sorteados} sorteado(s) e etiquetado(s) com "${NOME_ETIQUETA_RESGATE_EXALUNO}".`);
    } catch (e) {
        console.error('Erro no sorteio de Resgate Ex-Alunos:', e.message);
        resgateExAlunosProgress.running = false;
        resgateExAlunosProgress.erro = e.message;
        io.emit('resgate_exalunos_progress', resgateExAlunosProgress);
    } finally {
        resgateExAlunosRunning = false;
    }
}

app.post('/api/resgate-exalunos/sortear', async (req, res) => {
    if (resgateExAlunosRunning) return res.status(400).json({ error: 'Um sorteio já está em andamento.' });
    res.json({ success: true });
    processarSorteioResgateExAlunos().catch(e => console.error('Erro ao processar sorteio de resgate ex-alunos:', e.message));
});

// Programações de Integração — cada card em Integração ("Importar Contatos
// do Pacto", "Situação Financeira", "Agenda de Avaliação") pode ter sua
// própria programação (dias da semana + horário), configurável em
// Integração → "Criar Programação" e guardada em `integracao_programacoes`.
// Roda a mesma varredura a cada 5min: se o dia da semana bate, já passou do
// horário configurado e ainda não rodou hoje, dispara a ação daquela
// integração. `ultima_execucao_em` sobrevive a deploy/restart (senão um
// reinício logo depois do horário faria rodar de novo, ou nunca).
const INTEGRACAO_PROCESSADORES = {
    pacto_importar: processarImportacaoPactoContatos,
    situacao_financeira: processarInadimplentesPacto,
    agenda_avaliacao: processarAgendaAvaliacao,
    pacto_ativos: processarVarreduraEAtualizarAtivos,
    resgate_exalunos: processarSorteioResgateExAlunos,
    contratos_anuais: processarContratosAnuaisVencendo,
};

async function checarProgramacoesIntegracao() {
    if (!db) return;
    try {
        const agora = moment.tz('America/Sao_Paulo');
        const diaAtual = agora.day();
        const minutoAtual = agora.hours() * 60 + agora.minutes();
        const hojeYMD = agora.format('YYYY-MM-DD');
        const programacoes = await db.all('SELECT * FROM integracao_programacoes WHERE ativo = 1');
        for (const prog of programacoes) {
            if (prog.ultima_execucao_em === hojeYMD) continue; // já rodou hoje
            const dias = prog.dias.split(',').filter(Boolean).map(Number);
            if (!dias.includes(diaAtual)) continue;
            const [h, m] = prog.horario.split(':').map(Number);
            if (minutoAtual < h * 60 + m) continue; // ainda não chegou o horário
            const processador = INTEGRACAO_PROCESSADORES[prog.chave];
            if (!processador) continue;
            await db.run('UPDATE integracao_programacoes SET ultima_execucao_em = ? WHERE chave = ?', [hojeYMD, prog.chave]);
            console.log(`🗓️ Programação de integração "${prog.chave}": disparando...`);
            processador().catch(e => console.error(`Erro na programação de integração "${prog.chave}":`, e.message));
        }
    } catch (e) {
        console.error('Erro ao checar programações de integração:', e.message);
    }
}
setInterval(checarProgramacoesIntegracao, 5 * 60 * 1000);
setTimeout(checarProgramacoesIntegracao, 110 * 1000);

app.get('/api/integracoes/programacoes', async (req, res) => {
    try {
        const linhas = await db.all('SELECT chave, dias, horario, ativo, ultima_execucao_em FROM integracao_programacoes');
        res.json(linhas.map(l => ({ ...l, dias: l.dias.split(',').filter(Boolean).map(Number) })));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/integracoes/programacoes/:chave', async (req, res) => {
    const { chave } = req.params;
    if (!INTEGRACAO_PROCESSADORES[chave]) return res.status(400).json({ error: 'Integração desconhecida.' });
    const { dias, horario } = req.body;
    if (!Array.isArray(dias) || dias.length === 0) return res.status(400).json({ error: 'Escolha pelo menos um dia da semana.' });
    if (!/^\d{2}:\d{2}$/.test(horario || '')) return res.status(400).json({ error: 'Escolha um horário.' });
    try {
        await db.run(
            `INSERT INTO integracao_programacoes (chave, dias, horario, ativo) VALUES (?, ?, ?, 1)
             ON CONFLICT(chave) DO UPDATE SET dias = excluded.dias, horario = excluded.horario, ativo = 1`,
            [chave, dias.join(','), horario]
        );
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/integracoes/programacoes/:chave', async (req, res) => {
    try {
        await db.run('DELETE FROM integracao_programacoes WHERE chave = ?', req.params.chave);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Mesmo padrão das duas varreduras acima, só que generalizado: N programações
// configuráveis pelo usuário (dias da semana + horário próprios cada uma) em
// vez de um horário fixo no código. No horário configurado, dispara TODAS as
// automações vinculadas àquela programação, em ordem — uma travada (pausada,
// fora do horário dela, já rodando) só pula essa e segue pras outras, não
// derruba a programação inteira (ver dispararAutomacaoComGuardas).
async function checarProgramacoes() {
    if (!db) return;
    try {
        const agora = moment.tz('America/Sao_Paulo');
        const diaAtual = agora.day();
        const minutoAtual = agora.hours() * 60 + agora.minutes();
        const hojeYMD = agora.format('YYYY-MM-DD');
        const programacoes = await db.all('SELECT * FROM programacoes WHERE ativo = 1');
        for (const prog of programacoes) {
            if (prog.ultima_execucao_em === hojeYMD) continue; // já rodou hoje
            const dias = prog.dias.split(',').filter(Boolean).map(Number);
            if (!dias.includes(diaAtual)) continue;
            const [h, m] = prog.horario.split(':').map(Number);
            if (minutoAtual < h * 60 + m) continue; // ainda não chegou o horário
            console.log(`🗓️ Programação "${prog.nome}": disparando...`);
            // Só marca "já rodou hoje" se o WhatsApp estava conectado na hora —
            // sem isso, uma Programação que cai bem na janela de uma reconexão
            // travada (ex: deploy, crash) falha silenciosamente e ainda assim
            // fica marcada como "rodou hoje", sem tentar de novo até o dia
            // seguinte (foi o que aconteceu com a Aniversariante das 08:00 no
            // meio do loop de reconexão). Falha por outro motivo (pausada, fora
            // do horário da própria automação) não vale a pena tentar de novo
            // no mesmo dia, mas continua marcando — só a desconexão é transitória.
            let falhouPorDesconexao = false;
            const acoes = await db.all('SELECT automacao_id, intervalo_depois_segundos, tipo FROM programacao_acoes WHERE programacao_id = ? ORDER BY ordem ASC', prog.id);
            for (let i = 0; i < acoes.length; i++) {
                const acao = acoes[i];
                if (acao.tipo === 'automacao') {
                    // "Automação" = Importar Lista: sincroniza a fila da automação
                    // com quem tem a etiqueta agora (mesmo que o botão manual faz).
                    try {
                        const r = await importarContatosParaAutomacao(acao.automacao_id);
                        console.log(`📥 Programação "${prog.nome}": lista importada pra automação #${acao.automacao_id} (${r.importados} novo(s), ${r.removidos} removido(s))`);
                        io.emit('automacoes_atualizadas');
                    } catch (e) {
                        console.log(`⚠️ Programação "${prog.nome}": erro ao importar lista da automação #${acao.automacao_id} — ${e.message}`);
                    }
                } else {
                    // "Disparo" = Disparar Mensagens. Importa a lista sozinho ANTES de
                    // disparar — importarContatosParaAutomacao é idempotente (só
                    // sincroniza a fila com quem tem a etiqueta agora, não manda
                    // mensagem nem duplica quem já está na fila), então isso não tem
                    // efeito colateral nenhum. Sem isso, uma Programação com só a ação
                    // "Disparo" (sem uma ação "Automação" separada antes) rodava sem
                    // erro nenhum mas não mandava nada pra ninguém — fila vazia — e
                    // parecia silenciosamente quebrado pro usuário.
                    try {
                        const r = await importarContatosParaAutomacao(acao.automacao_id);
                        console.log(`📥 Programação "${prog.nome}": lista importada pra automação #${acao.automacao_id} antes do disparo (${r.importados} novo(s), ${r.removidos} removido(s))`);
                        io.emit('automacoes_atualizadas');
                    } catch (e) {
                        console.log(`⚠️ Programação "${prog.nome}": erro ao importar lista da automação #${acao.automacao_id} antes do disparo — ${e.message}`);
                    }
                    const resultado = await dispararAutomacaoComGuardas(acao.automacao_id, `Programação "${prog.nome}"`);
                    if (!resultado.ok) {
                        console.log(`⚠️ Programação "${prog.nome}": automação #${acao.automacao_id} não disparou — ${resultado.error}`);
                        if (resultado.error === 'WhatsApp não está conectado.') falhouPorDesconexao = true;
                    }
                }
                // Espera o intervalo configurado ANTES da próxima ação da mesma
                // programação — não espera a ação atual terminar (o disparo roda
                // em background e pode levar minutos sozinho), só espaça o
                // INÍCIO de uma ação e da próxima (ex: dar tempo do import
                // acontecer antes do disparo seguinte tentar mandar mensagem).
                if (i < acoes.length - 1) await delay((acao.intervalo_depois_segundos || 60) * 1000);
            }
            if (falhouPorDesconexao) {
                console.log(`⏳ Programação "${prog.nome}": WhatsApp estava desconectado — não marca como rodada hoje, tenta de novo no próximo check (5min).`);
            } else {
                await db.run('UPDATE programacoes SET ultima_execucao_em = ? WHERE id = ?', [hojeYMD, prog.id]);
            }
        }
    } catch (e) {
        console.error('Erro ao checar programações:', e.message);
    }
}
setInterval(checarProgramacoes, 5 * 60 * 1000);
setTimeout(checarProgramacoes, 150 * 1000);

// Expira etiquetas temporárias (contato_etiquetas.expira_em) de QUALQUER
// etiqueta configurada com duracao_dias — genérico, não é só pro "Desafio":
// cada contato tem seu próprio relógio, contado a partir de quando a
// etiqueta foi aplicada NELE (ver aplicarEtiquetaContato). removerEtiquetaContato
// já cancela automação em andamento vinculada, então reaproveita a mesma rotina.
async function expirarEtiquetasTemporarias() {
    if (!db) return;
    try {
        const expirados = await db.all(
            `SELECT telefone, etiqueta_id FROM contato_etiquetas WHERE expira_em IS NOT NULL AND expira_em <= datetime('now')`
        );
        for (const c of expirados) {
            await removerEtiquetaContato(c.telefone, c.etiqueta_id);
        }
        if (expirados.length > 0) console.log(`⏳ ${expirados.length} etiqueta(s) temporária(s) expirada(s).`);
    } catch (e) {
        console.error('Erro ao expirar etiquetas temporárias:', e.message);
    }
}
setInterval(expirarEtiquetasTemporarias, 30 * 60 * 1000);
setTimeout(expirarEtiquetasTemporarias, 100 * 1000);

// Apaga do volume a mídia recebida/enviada manualmente há mais de 10 dias
// (conversas.media_path) — sem isso, toda imagem/documento que passa pelo
// Bate Papo ao Vivo fica salva pra sempre e o volume persistente (limitado)
// enche sozinho com o tempo. NUNCA apaga um arquivo que ainda está configurado
// como mídia de uma regra/etapa de automação/mensagem personalizada — nesse
// caso só solta o vínculo daquela mensagem específica (media_path = NULL),
// sem tocar no arquivo de verdade, que continua sendo usado pelos próximos envios.
const RETENCAO_MIDIA_CONVERSA_DIAS = 10;
async function limparMidiaAntigaConversas() {
    if (!db) return;
    try {
        const antigas = await db.all(
            `SELECT id, media_path FROM conversas WHERE media_path IS NOT NULL AND ts <= datetime('now', ?)`,
            `-${RETENCAO_MIDIA_CONVERSA_DIAS} days`
        );
        let apagados = 0;
        for (const c of antigas) {
            const emUso = await db.get(
                `SELECT 1 AS x
                 FROM respostas WHERE media_path = ?
                 UNION SELECT 1 FROM automacao_etapas WHERE media_path = ?
                 UNION SELECT 1 FROM mensagens_personalizadas WHERE media_path = ?`,
                [c.media_path, c.media_path, c.media_path]
            );
            if (!emUso) {
                const fullPath = path.join(__dirname, 'public', c.media_path.replace(/^\//, ''));
                try {
                    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
                    apagados++;
                } catch (e) {
                    console.error(`Erro ao apagar mídia antiga (${c.media_path}):`, e.message);
                }
            }
            // Solta o vínculo mesmo se o arquivo era compartilhado com uma
            // config ativa (emUso) — essa mensagem específica não precisa
            // mais apontar pra ele, só o registro de "o que foi enviado".
            await db.run('UPDATE conversas SET media_path = NULL WHERE id = ?', c.id);
        }
        if (apagados > 0) console.log(`🧹 Limpeza de mídia: ${apagados} arquivo(s) com mais de ${RETENCAO_MIDIA_CONVERSA_DIAS} dias removido(s) do volume.`);
    } catch (e) {
        console.error('Erro na limpeza de mídia antiga:', e.message);
    }
}
setInterval(limparMidiaAntigaConversas, 6 * 60 * 60 * 1000); // a cada 6h
setTimeout(limparMidiaAntigaConversas, 3 * 60 * 1000);

// Limpeza dos logs novos de estatísticas (custo de IA, eventos de conexão,
// disparo) — mesmo padrão acima, só pra não crescer sem limite no volume.
// Eventos de conexão são poucos (não crescem como mensagem), então a
// retenção é bem mais longa (1 ano) só por higiene.
async function limparLogsEstatisticasAntigos() {
    if (!db) return;
    try {
        const r1 = await db.run("DELETE FROM ia_uso_log WHERE ts <= datetime('now', '-90 days')");
        const r2 = await db.run("DELETE FROM disparo_envios_log WHERE enviado_em <= datetime('now', '-90 days')");
        const r3 = await db.run("DELETE FROM conexao_eventos_log WHERE ts <= datetime('now', '-365 days')");
        const total = (r1.changes || 0) + (r2.changes || 0) + (r3.changes || 0);
        if (total > 0) console.log(`🧹 Limpeza de logs de estatísticas: ${total} linha(s) antiga(s) removida(s).`);
    } catch (e) {
        console.error('Erro na limpeza de logs de estatísticas:', e.message);
    }
}
setInterval(limparLogsEstatisticasAntigos, 6 * 60 * 60 * 1000); // a cada 6h
setTimeout(limparLogsEstatisticasAntigos, 3 * 60 * 1000);

// O limite --disk-cache-size (ver criarClienteWhatsApp) segura o Cache HTTP
// do Chrome, mas não cobre o Code Cache (bytecode compilado do V8) — sozinho
// ele também cresce com o tempo e, somado ao IndexedDB real da sessão (esse
// sim não pode ser tocado, é o login/histórico de verdade), voltou a encher
// o volume de 434MB mesmo com o limite aplicado. Cache e Code Cache são 100%
// regeneráveis (o Chrome recria on-demand, sem afetar sessão/login). Limpa só
// o CONTEÚDO desses dois em toda sessão viva (principal + pool de Disparo),
// nunca a pasta em si — apagar a pasta inteira embaixo de um Chrome rodando
// pode gerar ENOENT se ele tentar recriar o diretório sozinho.
function limparCacheChromeTodasSessoes() {
    const authDir = path.join(DATA_DIR, '.wwebjs_auth');
    let liberadoBytes = 0;
    try {
        if (!fs.existsSync(authDir)) return;
        const sessoes = fs.readdirSync(authDir, { withFileTypes: true })
            .filter(e => e.isDirectory() && (e.name === 'session' || e.name.startsWith('session-')));
        for (const sessao of sessoes) {
            for (const nomeCache of ['Cache', 'Code Cache']) {
                const dir = path.join(authDir, sessao.name, 'Default', nomeCache);
                if (!fs.existsSync(dir)) continue;
                for (const item of fs.readdirSync(dir)) {
                    const alvo = path.join(dir, item);
                    try {
                        liberadoBytes += fs.statSync(alvo).size;
                    } catch (_) { }
                    try { fs.rmSync(alvo, { recursive: true, force: true }); } catch (_) { }
                }
            }
        }
        if (liberadoBytes > 0) {
            console.log(`🧹 Cache do Chrome limpo: ~${(liberadoBytes / 1024 / 1024).toFixed(1)}MB liberados`);
        }
    } catch (e) {
        console.error('Erro na limpeza de cache do Chrome:', e.message);
    }
}
setInterval(limparCacheChromeTodasSessoes, 6 * 60 * 60 * 1000); // a cada 6h
setTimeout(limparCacheChromeTodasSessoes, 5 * 60 * 1000);

app.post('/api/disconnect', async (req, res) => {
    // Responde imediatamente para não travar o frontend
    res.json({ success: true });
    io.emit('disconnected', 'Desconectado manualmente');

    // Remove sessão do volume para forçar novo QR Code no próximo start
    try {
        const authDir = path.join(DATA_DIR, '.wwebjs_auth');
        if (fs.existsSync(authDir)) fs.rmSync(authDir, { recursive: true, force: true });
    } catch (_) { }

    // Tenta logout suave com timeout de 5s, depois força destroy e reinicia processo
    const exitClean = () => { console.log('🔄 Reiniciando para gerar novo QR Code...'); process.exit(1); };
    const timer = setTimeout(exitClean, 5000);
    try {
        await Promise.race([
            client.logout(),
            new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000))
        ]);
    } catch (_) {
        try { await client.destroy(); } catch (__) { }
    }
    clearTimeout(timer);
    exitClean();
});

// Reinício "suave": mantém a sessão salva (sem precisar escanear QR de novo),
// só derruba e reconecta o client em processo. Usado pelo botão "Reiniciar
// agora" do alerta de travamento silencioso (ver watchdog de atividade mais
// abaixo) — diferente de /api/disconnect, que apaga a sessão de propósito.
app.post('/api/reiniciar-client', async (req, res) => {
    res.json({ success: true });
    reiniciarClienteAposFalha('manual_admin', 'reinício solicitado pelo painel após alerta de travamento');
});

// =====================================
// CONFIGURAÇÃO DO CLIENTE WHATSAPP
// =====================================

// Mata qualquer Chrome residual de inicializações anteriores
try { require('child_process').execSync('pkill -f chrome || true', { stdio: 'ignore' }); } catch (_) { }

// Usa chromium do sistema se disponível (evita download do Chrome pelo puppeteer)
const chromiumPath = (() => {
    const candidates = ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'];
    for (const p of candidates) {
        try { if (require('fs').existsSync(p)) return p; } catch (_) { }
    }
    return undefined;
})();
if (chromiumPath) console.log(`🌐 Usando Chromium do sistema: ${chromiumPath}`);

// Chrome grava um SingletonLock (symlink com hostname+PID do processo que
// abriu o profile) na pasta de perfil, pra impedir duas instâncias abrindo o
// mesmo profile ao mesmo tempo. Só que a sessão do WhatsApp fica num volume
// PERSISTENTE (sobrevive a redeploy), enquanto cada redeploy/restart do
// Railway sobe um CONTAINER NOVO (hostname/PID novos) — o lock de um
// container anterior nunca é liberado de verdade, e o Chrome se recusa a
// abrir achando que "outro processo" ainda está usando o profile ("Failed to
// launch... Code: 21" / "profile appears to be in use by another Chromium
// process"). Uma vez que isso trava, TODA tentativa de reconectar falha pra
// sempre, inclusive as tentativas automáticas do watchdog — foi exatamente o
// loop infinito relatado ("mesmo erro" de ficar preso em "Iniciando
// conexão..." depois de reiniciar). Remover esses arquivos antes de cada
// initialize() é seguro: só rodamos 1 processo Node por vez (Railway), nunca
// existe de verdade um outro processo vivo usando esse profile — o lock
// encontrado é sempre lixo de um container anterior que já morreu.
function removerLocksChromeStale(clientId) {
    const sessionDir = path.join(DATA_DIR, '.wwebjs_auth', clientId ? `session-${clientId}` : 'session');
    for (const arquivo of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) {
        try { fs.rmSync(path.join(sessionDir, arquivo), { force: true }); } catch (_) { }
    }
}

// client.destroy() nem sempre mata o processo Chrome de verdade (ver uso em
// reiniciarClienteAposFalha/reiniciarClientePoolAposFalha) — sem matar antes
// de reinicializar, processos zumbis acumulam e brigam pelo mesmo profile.
// Não pode ser um "pkill -f chrome" cego: com o pool de números de Disparo,
// isso mataria o Chrome de OUTROS números (principal ou outros do pool) que
// estão conectados e saudáveis, derrubando gente que não tinha nada a ver
// com essa falha. Cada Chrome roda com --user-data-dir apontando pra pasta
// da sua PRÓPRIA sessão (session, ou session-<clientId> pro pool — clientId
// é sempre um randomUUID, então o padrão já é único por si só, sem precisar
// de fronteira extra). Pro principal, "session" sozinho colidiria com
// "session-<uuid>" de qualquer número do pool — por isso o espaço depois:
// esse "session" é sempre seguido de mais alguma flag do Chrome na mesma
// linha de comando, nunca é o último token.
function matarChromeDaSessao(clientId) {
    const padrao = clientId ? `session-${clientId}` : 'session ';
    try { require('child_process').execSync(`pkill -f "${padrao}" || true`, { stdio: 'ignore' }); } catch (_) { }
}

// Fábrica compartilhada entre o client principal (atendimento) e os clients
// do pool de Disparo (só envio — ver seção "POOL DE NÚMEROS PARA DISPARO"
// mais abaixo). Sem clientId (client principal), o LocalAuth usa a pasta
// 'session/' de sempre — comportamento idêntico ao de antes dessa função
// existir, sem risco nenhum de forçar um novo QR do número principal. Com
// clientId (números do pool), cada um ganha sua própria pasta
// 'session-<clientId>/', totalmente isolada.
function criarClienteWhatsApp(clientId) {
    return new Client({
        authStrategy: new LocalAuth({
            dataPath: path.join(DATA_DIR, '.wwebjs_auth'),
            ...(clientId && { clientId }),
        }),
        puppeteer: {
            headless: true,
            protocolTimeout: 180000,
            ...(chromiumPath && { executablePath: chromiumPath }),
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
                '--disable-gpu',
                '--no-zygote',
                '--disable-extensions',
                '--disable-background-networking',
                '--disable-default-apps',
                '--disable-sync',
                '--disable-translate',
                '--metrics-recording-only',
                '--mute-audio',
                '--no-first-run',
                '--disable-backgrounding-occluded-windows',
                '--disable-renderer-backgrounding',
                '--disable-features=TranslateUI,BlinkGenPropertyTrees',
                '--disable-hang-monitor',
                '--disable-prompt-on-repost',
                '--disable-domain-reliability',
                '--disable-component-update',
                '--disable-client-side-phishing-detection',
                '--disable-popup-blocking',
                '--disable-breakpad',
                '--disable-crash-reporter',
                '--disable-in-process-stack-traces',
                '--disable-logging',
                '--memory-pressure-off',
                '--disable-low-res-tiling',
                '--disable-smooth-scrolling',
                // Sem limite, o cache HTTP do Chrome cresce sem parar (visto ao vivo:
                // 83MB só de "Cache" numa sessão) até encher o volume inteiro (500MB) —
                // foi o que causou "FILE_ERROR_NO_SPACE" e, pior, um logout de verdade
                // da sessão do WhatsApp quando o disco chegou a 100%. 50MB é de sobra
                // pro que o WhatsApp Web precisa cachear (não afeta a sessão/login em
                // si, que fica em IndexedDB/Local Storage, fora desse limite).
                '--disk-cache-size=52428800',
                '--js-flags=--max-old-space-size=350 --optimize-for-size --gc-interval=100',
            ],
        },
    });
}

// Pareamento via QR (client Principal, whatsapp-web.js) desabilitado
// temporariamente a pedido do usuário (08/09) — sessão vivia entrando em
// LOGOUT (real ou autoinfligido por bug do lastLoggedOut, ver client.on
// 'disconnected' mais abaixo) e ficava presa em loop de QR sem ninguém
// escanear. Enquanto false: o client nunca chama initialize() (nunca sobe
// Chrome/Puppeteer, nunca gera QR), os 3 pontos que usavam o Principal como
// "rede de segurança" quando a API Oficial falha (Gympulse, Automação,
// Disparo) falham rápido e de forma visível em vez de tentar por ele, e
// reiniciarClienteAposFalha() (watchdogs + botão "Reiniciar") vira no-op.
// Bate Papo ao Vivo já tem fallback próprio pra API Oficial (bate_papo_
// fallback) e continua funcionando normalmente. Pra reabilitar: true de
// novo (ainda vai exigir escanear um QR novo, a sessão anterior já foi
// deslogada/apagada).
const PRINCIPAL_HABILITADO = false;

const client = criarClienteWhatsApp();

let currentQR = null;
let isConnected = false;
let clientReadyForPairing = false;
let restartInProgress = false; // Evita loop de restart: só uma reinicialização por vez

// Horário da última mensagem de verdade que passou pelo client (recebida OU
// enviada) — usado pelo watchdog de ATIVIDADE mais abaixo, que cobre um bug
// conhecido e ainda sem correção do whatsapp-web.js (issues #3812 e #2125
// do repositório oficial): o WhatsApp Web às vezes recarrega seu estado
// interno por dentro sem avisar ninguém, e os listeners de mensagem da lib
// ficam órfãos — o painel mostra "Online" e client.getState() responde
// normal (por isso o watchdog de runtime abaixo não pega isso), mas nenhuma
// mensagem passa mais. Sem essa marca de atividade, esse travamento
// silencioso só é percebido quando alguém nota "manualmente" que sumiu.
let ultimaAtividadeMensagem = Date.now();

// Watchdog de inicialização: algumas vezes o Puppeteer/Chromium trava no
// meio do boot e o client nunca chega a emitir NEM 'qr' NEM 'ready' — o
// painel fica preso em "Iniciando conexão..." pra sempre, sem nenhum
// mecanismo existente pra detectar isso (o crash-recovery do handler
// 'ready' só cobre travamento DEPOIS de já ter conectado uma vez). Sem
// esse watchdog, alguém precisa notar manualmente e reiniciar. Com ele,
// se o client não sair do estado inicial dentro do prazo, tenta reiniciar
// sozinho em processo; se travar de novo na 2ª tentativa, derruba o
// processo inteiro (Railway sobe um container novo do zero — resolve
// travamentos mais teimosos que o restart em processo não resolve).
const INIT_WATCHDOG_MS = 90 * 1000;
let initWatchdogTimer = null;
let initWatchdogTentativas = 0;

function armarInitWatchdog() {
    if (initWatchdogTimer) clearTimeout(initWatchdogTimer);
    initWatchdogTimer = setTimeout(async () => {
        initWatchdogTentativas++;
        console.error(`⏱️ WhatsApp não saiu de "iniciando" em ${INIT_WATCHDOG_MS / 1000}s (tentativa ${initWatchdogTentativas}).`);
        registrarEventoConexao('watchdog_timeout', `tentativa ${initWatchdogTentativas}`);

        // Já existe um reiniciarClienteAposFalha em andamento cujo próprio
        // initialize() ainda não resolveu (ex: boot lento no container com
        // memória apertada). Disparar um destroy()/initialize() concorrente
        // aqui — o watchdog de init não sabia nada sobre esse outro restart
        // em andamento — foi flagrado ao vivo (05:16-05:19, dois Puppeteer
        // brigando pelo mesmo userDataDir da sessão) como o gatilho mais
        // provável do LOGOUT forçado que apagava a sessão pareada sozinho.
        // Só espera mais um ciclo em vez de competir; a escalada pra
        // process.exit(1) abaixo continua de pé.
        if (restartInProgress) {
            if (initWatchdogTentativas >= 2) {
                console.error('🔄 Restart em andamento não converge há 2 tentativas — reiniciando o processo inteiro.');
                process.exit(1);
                return;
            }
            armarInitWatchdog();
            return;
        }

        if (initWatchdogTentativas >= 2) {
            console.error('🔄 Já travou 2x seguidas — reiniciando o processo inteiro.');
            process.exit(1);
            return;
        }
        console.log('🔁 Reiniciando o client em processo (tentativa automática do watchdog)...');
        try { await client.destroy(); } catch (_) { }
        removerLocksChromeStale();
        // this.lastLoggedOut é flag interna do whatsapp-web.js (Client.js) que
        // destroy() nunca reseta — só o próprio framenavigated da lib reseta,
        // e só quando não é interrompido por exceção no meio do caminho. Se
        // ficar presa em true de um ciclo anterior, a PRÓXIMA navegação de
        // página (nada a ver com logout de verdade) dispara um logout
        // autoinfligido que apaga a sessão pareada do disco. Reaproveitar o
        // mesmo client entre restarts exige zerar isso manualmente.
        client.lastLoggedOut = false;
        armarInitWatchdog();
        client.initialize().catch(err => console.error('Erro ao reinicializar client pelo watchdog:', err.message));
    }, INIT_WATCHDOG_MS);
}

function desarmarInitWatchdog() {
    if (initWatchdogTimer) { clearTimeout(initWatchdogTimer); initWatchdogTimer = null; }
    initWatchdogTentativas = 0;
}

// =====================================
// EVENTOS DO SOCKET.IO (PAINEL WEB)
// =====================================
io.on('connection', async (socket) => {
    console.log('💻 Novo usuário conectado ao painel web');
    socket.emit('stats', stats);
    socket.emit('broadcast_progress', broadcastProgress);

    if (db) {
        const allLeads = await db.all('SELECT telefone, data_captura FROM leads ORDER BY data_captura DESC');
        socket.emit('all_leads', allLeads.map(l => ({ ...l, data_captura: sqliteTsParaIso(l.data_captura) })));

        const allMensagensEnviadas = await db.all('SELECT * FROM mensagens_enviadas ORDER BY id DESC LIMIT 200');
        socket.emit('all_mensagens_enviadas', allMensagensEnviadas.map(m => ({ ...m, ts: sqliteTsParaIso(m.ts) })));

        // Envia lista de conversas para popular o gerenciador
        try {
            const conversas = await listarConversasComEtiquetas();
            socket.emit('all_conversas', conversas);
        } catch (e) { console.error('Erro ao carregar conversas:', e.message); }
    }

    if (isConnected) socket.emit('ready');
    else if (currentQR) socket.emit('qr', currentQR);
    else if (!PRINCIPAL_HABILITADO) socket.emit('principal_desativado');
    else socket.emit('loading', 'Iniciando o WhatsApp...');

    // Replay do estado atual de cada número do pool de Disparo, pra uma aba
    // recém-aberta já ver o status certo sem esperar o próximo evento.
    for (const entry of poolClients.values()) {
        if (entry.status === 'connected') socket.emit('pool_ready', { dbId: entry.dbId, numero: entry.numeroConectado });
        else if (entry.status === 'qr' && entry.qrDataUrl) socket.emit('pool_qr', { dbId: entry.dbId, qrDataUrl: entry.qrDataUrl });
    }
});

// =====================================
// EVENTOS DO WHATSAPP
// =====================================
client.on('qr', async (qr) => {
    console.log('📲 Novo QR Code gerado! Acesse o painel web para escanear.');
    // Rearma (não desarma) o watchdog: cada QR novo prova que a página ainda
    // responde, mas não prova que vai continuar respondendo até alguém
    // escanear. Antes disso desarmava de vez aqui, então um Chrome que
    // travasse DEPOIS do primeiro QR (visto ao vivo: ~50min regenerando QR
    // e depois nem isso, com timeout do Puppeteer) nunca era detectado — só
    // o travamento no boot, antes do 1º QR, tinha proteção.
    armarInitWatchdog();
    sessionWasFresh = true; // a QR/pairing flow is happening — not a silent restore
    clientReadyForPairing = true;
    try {
        const qrDataUrl = await qrcode.toDataURL(qr);
        currentQR = qrDataUrl;
        io.emit('qr', qrDataUrl);
    } catch (err) { console.error('Erro ao gerar QR:', err); }
});

// Loga eventos de conexão pro Painel de Controle (uptime/desconexões) — só
// guarda o fato, nunca deve derrubar o fluxo real de conexão do WhatsApp.
async function registrarEventoConexao(tipo, motivo = null) {
    if (!db) return;
    try {
        await db.run('INSERT INTO conexao_eventos_log (tipo, motivo) VALUES (?, ?)', [tipo, motivo]);
    } catch (e) {
        console.error('Erro ao registrar evento de conexão:', e.message);
    }
}

client.on('authenticated', () => {
    console.log('🔐 WhatsApp autenticado — sessão estabelecida.');
    armarInitWatchdog(); // ainda falta sincronizar até o 'ready' — continua provando vida até lá
});

client.on('auth_failure', (msg) => {
    console.error('❌ Falha de autenticação WhatsApp:', msg);
    registrarEventoConexao('auth_failure', String(msg));
});

client.on('ready', async () => {
    console.log('✅ Tudo certo! WhatsApp conectado.');
    desarmarInitWatchdog(); // conectou (sessão restaurada sem precisar de QR) — não estava travado
    // client.lastLoggedOut é flag interna do whatsapp-web.js que só é
    // resetada por um framenavigated da própria lib, nem sempre confiável
    // (ver comentário em disconnected/LOGOUT abaixo). Os dois resets manuais
    // existentes só cobrem os caminhos de restart via watchdog/crash — um
    // reconhecimento normal via QR (logout real → re-pareamento, sem passar
    // por esses restarts) podia deixar a flag presa em true e disparar um
    // LOGOUT autoinfligido horas depois (incidente 08/09, 09:03→14:16: LOGOUT
    // real às 09:03, reconectou, e às 14:16 desconectou nesse mesmo instante
    // do 'ready' com lastLoggedOut ainda true). Reset aqui cobre TODO caminho
    // que chega em 'ready', não só os de restart.
    client.lastLoggedOut = false;
    registrarEventoConexao('conectado');
    try {
        const info = client.info;
        if (info) console.log(`📱 Número conectado: ${info.wid.user} (${info.pushname})`);
    } catch (_) { }

    isConnected = true;
    currentQR = null;
    clientReadyForPairing = false;
    restartInProgress = false;
    ultimaAtividadeMensagem = Date.now(); // reseta a base do watchdog de atividade a cada (re)conexão
    io.emit('alerta_travamento_limpo'); // garante que o aviso de travamento (se algum ficou preso na tela) some numa reconexão de verdade
    io.emit('ready');

    // DIAGNÓSTICO: expõe erros que acontecem DENTRO do Chrome headless
    // Ativado 1x por página pra não empilhar listener a cada 'ready' repetido.
    try {
        if (client.pupPage && !client.pupPage._diagAtivo) {
            client.pupPage._diagAtivo = true;
            client.pupPage.on('pageerror', (err) => {
                console.error('🧨 [PAGE ERROR]', err.message || err);
            });
            client.pupPage.on('console', (msg) => {
                if (msg.type() === 'error') console.error('🧨 [PAGE CONSOLE ERROR]', msg.text());
            });
            client.pupPage.on('error', (err) => reiniciarClienteAposFalha('crash', String(err?.message || err)));
            console.log('🩺 Diagnóstico de erros da página ativado.');
        }
    } catch (e) {
        console.error('Erro ao ativar diagnóstico de página:', e.message);
    }
});

client.on('disconnected', (reason) => {
    console.log('⚠️ Desconectado:', reason);
    // Diagnóstico do incidente de 03→04/08 (LOGOUT forçado apagando sessão):
    // client.lastLoggedOut é flag interna do whatsapp-web.js que destroy()
    // nunca reseta — se ficasse presa em true de um ciclo anterior, o próximo
    // framenavigated normal disparava esse LOGOUT sem ser um comando de
    // verdade do servidor do WhatsApp. Já corrigido (reset manual antes de
    // reaproveitar o client + guard de restartInProgress no watchdog de
    // init), mas loga aqui pra confirmar/refutar se acontecer de novo: true
    // aqui apontaria pra essa causa ainda não totalmente eliminada; false
    // apontaria pra outra causa (ex: revogação real do lado do WhatsApp).
    if (reason === 'LOGOUT') {
        console.error(`🔎 [DIAGNÓSTICO LOGOUT] client.lastLoggedOut estava ${client.lastLoggedOut} no momento do disconnect.`);
    }
    isConnected = false;
    registrarEventoConexao('desconectado', String(reason));
    io.emit('disconnected', reason);
});

// INCIDENTE 26/08: o reinício "suave" abaixo (destroy + matarChromeDaSessao +
// initialize) não é garantia de recuperação de verdade contra uma sessão
// FANTASMA — visto ao vivo duas vezes no mesmo dia, o client "reconectava"
// (evento 'ready' disparava de novo, painel mostrava "Conectado") mas voltava
// a morrer em silêncio minutos depois, no mesmo estado comprometido. Só um
// restart do PROCESSO inteiro (Railway sobe um container novo, mata todo
// Chrome remanescente, LocalAuth relê a sessão do zero) resolveu de verdade
// daquela vez. Por isso, se ESSA função for chamada de novo pouco tempo
// depois de já ter rodado — não importa qual watchdog disparou dessa vez —
// é sinal de que o reinício suave não está resolvendo: escala pro processo
// inteiro reiniciar em vez de ficar tentando o suave em loop.
const ESCALADA_RESTART_REPETIDO_MS = 40 * 60 * 1000;
let ultimoRestartAutomatico = 0;

// Reconecta o client depois de qualquer tipo de falha detectada (crash da
// página, ou o watchdog de runtime abaixo pegando um Chrome morto em
// silêncio) — extraído do handler de crash original pra ser reaproveitado
// pelas duas fontes sem duplicar a sequência destroy → aguarda → initialize.
async function reiniciarClienteAposFalha(tipoEvento, motivo) {
    if (!PRINCIPAL_HABILITADO) {
        console.log(`ℹ️ Principal desabilitado — ignorando pedido de reinício (${tipoEvento}: ${motivo}).`);
        return;
    }
    console.error(`🧨 [${tipoEvento.toUpperCase()}]`, motivo);
    if (restartInProgress) {
        console.log('⚠️  Restart já em andamento — ignorando falha duplicada.');
        return;
    }
    if (Date.now() - ultimoRestartAutomatico < ESCALADA_RESTART_REPETIDO_MS) {
        console.error(`🔄 Segunda falha (${tipoEvento}) em menos de ${ESCALADA_RESTART_REPETIDO_MS / 60000}min — reinício suave não resolveu da última vez, reiniciando o processo inteiro.`);
        registrarEventoConexao('escalada_restart_processo', `${tipoEvento}: ${motivo}`);
        process.exit(1);
        return;
    }
    ultimoRestartAutomatico = Date.now();
    restartInProgress = true;
    isConnected = false;
    registrarEventoConexao(tipoEvento, motivo);
    io.emit('disconnected', 'Reconectando WhatsApp...');
    console.log('🔄 Reiniciando cliente WhatsApp (servidor HTTP permanece no ar)...');

    // Destroi o cliente atual silenciosamente
    try { await client.destroy(); } catch (_) { }

    // Aguarda 4s e reinicializa — sem matar o processo Node! restartInProgress
    // só volta a false no handler 'ready' (não aqui): initialize() resolver
    // não significa que a sessão já está pronta de novo, e resetar cedo
    // demais reabriria a janela pra um restart sobreposto no meio da
    // reconexão (crash da página + watchdog de runtime batendo ao mesmo tempo).
    setTimeout(async () => {
        try {
            // client.destroy() acima às vezes não mata o processo Chrome de
            // verdade (achado ao vivo: 18 processos chrome acumulados depois
            // de vários reinícios em sequência — cada um brigando pelo mesmo
            // profile em .wwebjs_auth, causando "storage bucket persistence
            // denied" e módulos do WhatsApp Web quebrando ao carregar). Mesma
            // limpeza que já roda uma vez no boot (linha ~6343) — aqui precisa
            // rodar a cada reinício, não só na primeira inicialização do processo.
            // Escopado só pra sessão do principal — ver matarChromeDaSessao.
            matarChromeDaSessao();
            removerLocksChromeStale();
            armarInitWatchdog(); // protege esse initialize() também, não só o do boot
            // this.lastLoggedOut é flag interna do whatsapp-web.js (Client.js)
            // que destroy() nunca reseta — só o próprio framenavigated da lib
            // reseta, e só quando não é interrompido por exceção no meio do
            // caminho (achado ao vivo: LOGOUT aparecia ~4-5s depois deste
            // destroy(), tempo insuficiente pra ser um comando fresco do
            // servidor do WhatsApp, mas exatamente o esperado se a flag já
            // estava presa em true de um ciclo anterior). Se ficar presa,
            // a PRÓXIMA navegação de página (nada a ver com logout de
            // verdade) dispara um logout autoinfligido que apaga a sessão
            // pareada do disco.
            client.lastLoggedOut = false;
            await client.initialize();
            console.log('🔁 Cliente reinicializado com sucesso.');
        } catch (e) {
            console.error('❌ Falha ao reinicializar cliente:', e.message);
            // Só agora, se realmente falhar, mata o processo como último recurso
            setTimeout(() => process.exit(1), 1000);
        }
    }, 4000);
}

// Watchdog de RUNTIME (diferente do watchdog de inicialização acima): cobre
// o Chrome morrendo em silêncio DEPOIS de já ter conectado — comum num
// container com memória apertada (--max-old-space-size=350 no launch do
// Puppeteer), onde o processo do Chromium pode ser morto pelo SO (OOM) sem
// disparar 'disconnected' nem o 'error' da pupPage. Sem isso, `isConnected`
// fica travado em true pra sempre: toda tentativa de enviar (manual, robô,
// disparo) passa pelo guard `if (!isConnected)` e vai direto pra um
// client.sendMessage() contra uma página morta, que só falha depois do
// protocolTimeout de 180s do Puppeteer — na prática, é isso que apareceria
// pro atendente como "muitas conversas não aparecem" (mensagens novas nunca
// chegam, porque o Chrome que as receberia já morreu) e "muitos envios com
// falha" (cada tentativa trava minutos até estourar o timeout) ao mesmo
// tempo, sem nenhum evento de desconexão pra disparar a recuperação já
// existente. Chama client.getState() com timeout curto: se travar/rejeitar
// enquanto isConnected ainda está true, é sinal de que o navegador não
// responde mais — aciona a mesma recuperação do crash da página.
const RUNTIME_WATCHDOG_MS = 2 * 60 * 1000;
const RUNTIME_WATCHDOG_TIMEOUT_MS = 20 * 1000;
setInterval(async () => {
    if (!isConnected || restartInProgress) return;
    try {
        await Promise.race([
            client.getState(),
            new Promise((_, rej) => setTimeout(() => rej(new Error('timeout ao consultar client.getState()')), RUNTIME_WATCHDOG_TIMEOUT_MS)),
        ]);
    } catch (e) {
        reiniciarClienteAposFalha('runtime_watchdog', e.message);
    }
}, RUNTIME_WATCHDOG_MS);

// Watchdog de ATIVIDADE (diferente dos dois acima): cobre o caso em que o
// Chrome está vivo e client.getState() responde normalmente — por isso o
// watchdog de runtime acima não pega — mas nenhuma mensagem passa mais pelo
// client (bug ainda sem correção da própria lib, ver comentário na
// declaração de ultimaAtividadeMensagem). Reinicia SOZINHO ao detectar (2ª
// versão desse watchdog — a 1ª só avisava e esperava clique manual, mas o
// travamento voltou a acontecer ~25min depois de um reinício manual, e ficar
// esperando alguém notar o aviso não escala pra um travamento que se repete
// com frequência). io.emit('alerta_travamento') continua avisando o painel
// (visibilidade + contador em Estatísticas via registrarEventoConexao, que
// reiniciarClienteAposFalha já faz sozinho), só que agora só como aviso do
// que JÁ está sendo corrigido, não como pedido de ação.
// Limite generoso porque é detecção passiva: silêncio de verdade (madrugada,
// horário parado) e travamento de verdade são indistinguíveis sem mandar
// tráfego ativo — abaixo disso o risco de reiniciar à toa sobe. Era 20min até
// 04/08 e disparava ~20x por noite inteira de silêncio real (academia fechada),
// cada disparo reiniciando o Chrome/Puppeteer do zero à toa — e cada reinício é
// mais uma chance de bater na corrida entre este watchdog e o de inicialização
// que causou um incidente real de LOGOUT forçado (sessão apagada, precisando
// de QR novo) na madrugada de 03→04/08. Subido pra 90min pra cobrir horário
// comercial de sobra sem ficar reiniciando a noite inteira sem necessidade.
// INCIDENTE 26/08: limite fixo de 90min deixou uma sessão FANTASMA (Node
// achava que estava tudo bem, mas o WhatsApp já tinha derrubado o vínculo de
// verdade — descoberto só comparando com o WhatsApp Web real, quase 2h
// depois) rodar em silêncio inteiro em horário comercial, com clientes
// mandando mensagem sem ninguém perceber que não chegava. 90min continua
// necessário de madrugada (motivo já documentado acima: silêncio real de
// academia fechada e travamento de verdade são indistinguíveis), mas em
// horário comercial 20min é generoso o bastante pra não confundir com um
// intervalo normal e curto o bastante pra limitar o estrago — é o mesmo
// valor que já rodou aqui antes (só foi trocado por ter disparado à toa
// DE MADRUGADA, nunca por ter disparado à toa em horário comercial).
const LIMITE_SILENCIO_MENSAGENS_MS_COMERCIAL = 20 * 60 * 1000;
const LIMITE_SILENCIO_MENSAGENS_MS_MADRUGADA = 90 * 60 * 1000;
function limiteSilencioAtual() {
    const hora = moment.tz('America/Sao_Paulo').hours();
    return (hora >= 7 && hora < 22) ? LIMITE_SILENCIO_MENSAGENS_MS_COMERCIAL : LIMITE_SILENCIO_MENSAGENS_MS_MADRUGADA;
}

setInterval(() => {
    if (!isConnected || restartInProgress) return;
    const silencioMs = Date.now() - ultimaAtividadeMensagem;
    if (silencioMs > limiteSilencioAtual()) {
        const minutos = Math.round(silencioMs / 60000);
        io.emit('alerta_travamento', { minutos });
        reiniciarClienteAposFalha('possivel_travamento', `${minutos}min sem nenhuma mensagem passar pelo WhatsApp, mesmo conectado — reiniciando automaticamente.`);
    }
}, 5 * 60 * 1000);

// =====================================
// POOL DE NÚMEROS PARA DISPARO (só envio — nunca responde ninguém)
// =====================================
// Números extras de WhatsApp dedicados só a mandar Disparos em massa, pra
// tirar esse risco (banimento por volume) do número principal — que continua
// só atendendo/automação, nunca mandando disparo. Cada entrada aqui é uma
// sessão whatsapp-web.js própria e independente da do client principal.
const poolClients = new Map(); // client_id -> entry

function pastaSessaoPool(clientId) {
    return path.join(DATA_DIR, '.wwebjs_auth', `session-${clientId}`);
}

function wireEventosPoolClient(entry) {
    const c = entry.client;
    c.on('qr', async (qr) => {
        entry.status = 'qr';
        entry.readyForPairing = true;
        try {
            entry.qrDataUrl = await qrcode.toDataURL(qr);
            io.emit('pool_qr', { dbId: entry.dbId, qrDataUrl: entry.qrDataUrl });
        } catch (err) {
            console.error(`Erro ao gerar QR do número de disparo "${entry.nome}":`, err.message);
        }
    });
    c.on('ready', () => {
        c.lastLoggedOut = false; // mesmo motivo do client principal — ver comentário em client.on('ready')
        entry.status = 'connected';
        entry.qrDataUrl = null;
        entry.readyForPairing = false;
        try { entry.numeroConectado = c.info?.wid?.user || null; } catch (_) { entry.numeroConectado = null; }
        console.log(`✅ Número de disparo "${entry.nome}" conectado${entry.numeroConectado ? ` (${entry.numeroConectado})` : ''}.`);
        io.emit('pool_ready', { dbId: entry.dbId, numero: entry.numeroConectado });
    });
    c.on('disconnected', (reason) => {
        entry.status = 'disconnected';
        entry.qrDataUrl = null;
        io.emit('pool_disconnected', { dbId: entry.dbId, reason: String(reason) });
    });
    c.on('auth_failure', (msg) => {
        entry.status = 'disconnected';
        io.emit('pool_disconnected', { dbId: entry.dbId, reason: 'auth_failure: ' + msg });
    });
    // Número de disparo nunca RESPONDE cliente (só manda a leva de
    // broadcast), mas se o cliente responder a mensagem, essa resposta tem
    // que aparecer no Bate Papo ao Vivo — e dali em diante quem atende (robô
    // ou humano) é o número principal, nunca esse. Ver processarMensagemRecebida.
    c.on('message', async (msg) => { await processarMensagemRecebida(msg, 'whatsapp_pool'); });
}

// Cria (se ainda não existe) e inicializa o client daquele número — chamado
// só quando o admin clica "Conectar" ou, no boot, pra número que já tem
// sessão salva (ver reidratarPoolNaInicializacao). Nunca roda sozinho pra um
// número recém-cadastrado sem sessão — isso é o que mantém o custo de RAM
// zero até o admin realmente vincular aquele número.
function iniciarClientePool(row) {
    let entry = poolClients.get(row.client_id);
    if (!entry) {
        entry = { dbId: row.id, nome: row.nome, client: null, status: 'dormant', qrDataUrl: null, readyForPairing: false, numeroConectado: null };
        poolClients.set(row.client_id, entry);
    }
    if (entry.client) return entry; // já inicializado ou inicializando
    entry.client = criarClienteWhatsApp(row.client_id);
    entry.status = 'initializing';
    wireEventosPoolClient(entry);
    removerLocksChromeStale(row.client_id);
    entry.client.initialize().catch(err => {
        console.error(`Erro ao inicializar número de disparo "${row.nome}":`, err.message);
        entry.status = 'disconnected';
        io.emit('pool_disconnected', { dbId: row.id, reason: err.message });
    });
    return entry;
}

// Watchdog de RUNTIME pros números do Pool de Disparo — mesmo problema já
// coberto pro client principal (ver RUNTIME_WATCHDOG_MS acima: Chrome morre
// em silêncio, sem disparar 'disconnected'), mas até agora SEM cobertura
// aqui: entry.status ficava travado em 'connected' pra sempre, e
// proximoClienteDoPool continuava escolhendo esse número morto pra cada
// disparo da leva — cada envio travava minutos até o protocolTimeout do
// Puppeteer estourar (ou vinha um erro genérico/truncado do CDP), foi
// exatamente a leva de falhas vista num Disparo à tarde com o número
// aparentemente "conectado" no pool.
const poolRestartInProgress = new Set();
async function reiniciarClientePoolAposFalha(clientId, entry, motivo) {
    console.error(`🧨 [POOL RUNTIME_WATCHDOG] "${entry.nome}":`, motivo);
    if (poolRestartInProgress.has(clientId)) return;
    poolRestartInProgress.add(clientId);
    entry.status = 'disconnected';
    entry.qrDataUrl = null;
    io.emit('pool_disconnected', { dbId: entry.dbId, reason: 'runtime_watchdog: ' + motivo });
    try { await entry.client.destroy(); } catch (_) { }
    setTimeout(async () => {
        try {
            // Mesmo achado do client principal (ver matarChromeDaSessao): sem
            // isso, o Chrome desse número específico pode ficar zumbi e
            // brigar pelo próprio profile a cada reinício do watchdog,
            // causando esse padrão de "conecta e cai de novo em poucos
            // minutos" (achado ao vivo: número auxiliar de disparo).
            matarChromeDaSessao(clientId);
            removerLocksChromeStale(clientId);
            entry.client = criarClienteWhatsApp(clientId);
            entry.status = 'initializing';
            wireEventosPoolClient(entry);
            await entry.client.initialize();
        } catch (e) {
            console.error(`Erro ao reinicializar número de disparo "${entry.nome}" pelo watchdog:`, e.message);
            entry.status = 'disconnected';
            io.emit('pool_disconnected', { dbId: entry.dbId, reason: e.message });
        } finally {
            poolRestartInProgress.delete(clientId);
        }
    }, 4000);
}
setInterval(async () => {
    for (const [clientId, entry] of poolClients) {
        if (entry.status !== 'connected' || !entry.client || poolRestartInProgress.has(clientId)) continue;
        try {
            await Promise.race([
                entry.client.getState(),
                new Promise((_, rej) => setTimeout(() => rej(new Error('timeout ao consultar client.getState()')), RUNTIME_WATCHDOG_TIMEOUT_MS)),
            ]);
        } catch (e) {
            reiniciarClientePoolAposFalha(clientId, entry, e.message);
        }
    }
}, RUNTIME_WATCHDOG_MS);

// "Pausa" em processo — nunca process.exit, nunca mexe na sessão do client
// principal nem na de outros números do pool. Mantém a sessão salva (dá pra
// reconectar sem escanear QR de novo).
async function desconectarClientePool(entry) {
    if (!entry.client) return;
    try { await entry.client.destroy(); } catch (_) { }
    entry.status = 'disconnected';
    entry.qrDataUrl = null;
}

// Remoção definitiva: logout (ou destroy se o logout travar) + apaga só a
// pasta de sessão DESSE número + tira do mapa em memória.
async function removerClientePool(row, entry) {
    if (entry?.client) {
        try {
            await Promise.race([
                entry.client.logout(),
                new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000)),
            ]);
        } catch (_) {
            try { await entry.client.destroy(); } catch (__) { }
        }
    }
    try {
        const pasta = pastaSessaoPool(row.client_id);
        if (fs.existsSync(pasta)) fs.rmSync(pasta, { recursive: true, force: true });
    } catch (_) { }
    poolClients.delete(row.client_id);
}

// No boot: número que já tem sessão salva reconecta sozinho (igual ao
// principal); número nunca vinculado fica 'dormant' até o admin conectar.
async function reidratarPoolNaInicializacao() {
    if (!db) return;
    try {
        const linhas = await db.all('SELECT * FROM disparo_numeros WHERE ativo = 1');
        for (const row of linhas) {
            // Linha 'cloud_api' não tem sessão de navegador — status dela vem
            // direto da config do WhatsApp Business (ver GET /api/disparo-numeros),
            // nunca entra em poolClients.
            if (row.tipo === 'cloud_api') continue;
            const temSessao = PRINCIPAL_HABILITADO && fs.existsSync(pastaSessaoPool(row.client_id));
            if (temSessao) {
                iniciarClientePool(row);
            } else {
                poolClients.set(row.client_id, { dbId: row.id, nome: row.nome, client: null, status: 'dormant', qrDataUrl: null, readyForPairing: false, numeroConectado: null });
            }
        }
    } catch (e) {
        console.error('Erro ao reidratar pool de números de disparo:', e.message);
    }
}

// Garante que a linha "WhatsApp Business API" (tipo 'cloud_api') sempre
// exista em disparo_numeros, criada sozinha, sem precisar de "Adicionar
// Número" — ela só reflete a config já salva em Configurações, nunca abre
// sessão de navegador nenhuma. client_id é só um UUID qualquer pra satisfazer
// o UNIQUE da tabela; nunca é usado de verdade (não vira pasta de sessão).
async function garantirNumeroDisparoCloudApi() {
    if (!db) return;
    try {
        const existente = await db.get("SELECT 1 FROM disparo_numeros WHERE tipo = 'cloud_api' LIMIT 1");
        if (existente) return;
        const clientId = require('crypto').randomUUID();
        await db.run(
            "INSERT INTO disparo_numeros (nome, client_id, ativo, tipo) VALUES (?, ?, 1, 'cloud_api')",
            ['WhatsApp Business API', clientId]
        );
    } catch (e) {
        console.error('Erro ao garantir número de disparo da WhatsApp Business API:', e.message);
    }
}

// Round-robin — só entre números CONECTADOS agora, restrito ao subconjunto
// marcado em "Roteamento por Campanha" pra essa campanha. Sem regra
// nenhuma marcada, vai só pelo Principal — sem misturar com a API Oficial
// nem com outros números do pool (pedido do usuário: "se não está
// selecionado a API oficial manda pelo Principal e ponto final" — a mistura
// antiga, herdada de uma fase de transição do pool, é que causava o
// "Atraso no Pagamento 2" alternar aleatoriamente entre API e Principal
// mesmo sem ninguém ter marcado a API pra essa campanha). EXCEÇÃO (pedido do
// usuário, 04/09): se o Principal estiver desconectado, "sem regra" cai pra
// API Oficial em vez de travar o disparo inteiro — só quando o Principal já
// estava fora mesmo, nunca troca/mistura enquanto ele está de pé.
let poolRoundRobinIdx = 0;
async function proximoClienteDoPool(idsPermitidos) {
    const rowCloudApi = await db.get("SELECT id, nome FROM disparo_numeros WHERE tipo = 'cloud_api' AND ativo = 1 LIMIT 1");

    // Coexistência marcada (só existe no roteamento por Mensagem
    // Personalizada): mesma regra das automações — sai pelo número em CoEx e,
    // se ele falhar, pela API Oficial (configsReserva), sem rodízio.
    if (Array.isArray(idsPermitidos) && idsPermitidos.includes(ROTEAMENTO_COEX_ID)) {
        const configs = await configsEnvioCloudPorIds(idsPermitidos);
        if (configs.length > 0) {
            return {
                dbId: configs[0].viaCoex ? ROTEAMENTO_COEX_ID : rowCloudApi?.id,
                nome: configs[0].viaCoex ? 'WhatsApp Coexistência (celular)' : (rowCloudApi?.nome || 'WhatsApp Business API'),
                tipo: 'cloud_api',
                config: configs[0],
                configsReserva: configs.slice(1),
            };
        }
    }

    // Ids que não correspondem a NENHUM número cadastrado agora em "Números de
    // Envio" (o número foi excluído depois que a regra de roteamento foi
    // criada em disparo_roteamento) não contam como restrição válida — sem
    // isso, uma regra órfã bloqueia a campanha pra sempre, mesmo com o
    // principal conectado, e não tem como corrigir pela tela de "Roteamento
    // por Campanha" (ela só lista números que existem hoje, não dá pra
    // desmarcar um id que já não está mais lá).
    const idsExistentes = [...poolClients.values()].map(e => e.dbId).concat(rowCloudApi ? [rowCloudApi.id] : []);
    const idsValidos = Array.isArray(idsPermitidos)
        ? idsPermitidos.filter(id => idsExistentes.includes(id))
        : [];

    if (idsValidos.length === 0) {
        if (isConnected) return { dbId: null, nome: 'Principal', client };
        // Principal desconectado — antes travava aqui ("nenhum número
        // conectado"). Incidente real (04/09): isso bloqueava TODO disparo
        // manual sem Roteamento configurado (a maioria das Mensagens
        // Personalizadas não tem categoria/regra), mesmo com a API Oficial
        // disponível e configurada.
        if (rowCloudApi) {
            const configCloudApi = await obterConfigWhatsappCloud();
            if (configCloudApi.accessToken && configCloudApi.phoneNumberId) {
                return { dbId: rowCloudApi.id, nome: rowCloudApi.nome, tipo: 'cloud_api', config: configCloudApi };
            }
        }
        return null;
    }

    // Roteamento explícito pra essa campanha — respeita à risca: números
    // selecionados mas desconectados no momento NÃO caem pro principal
    // (fica de fora do rodízio mesmo, força corrigir a conexão em vez de
    // mandar por um número que o usuário não escolheu pra essa campanha).
    let candidatos = [...poolClients.values()].filter(e => e.status === 'connected' && idsValidos.includes(e.dbId));
    if (rowCloudApi && idsValidos.includes(rowCloudApi.id)) {
        const configCloudApi = await obterConfigWhatsappCloud();
        if (configCloudApi.accessToken && configCloudApi.phoneNumberId) {
            candidatos.push({ dbId: rowCloudApi.id, nome: rowCloudApi.nome, tipo: 'cloud_api', config: configCloudApi });
        }
    }

    if (candidatos.length === 0) return null;
    const escolhido = candidatos[poolRoundRobinIdx % candidatos.length];
    poolRoundRobinIdx++;
    return escolhido;
}

app.get('/api/disparo-numeros', async (req, res) => {
    try {
        const linhas = await db.all('SELECT * FROM disparo_numeros ORDER BY criado_em ASC');
        // Linha 'cloud_api' não tem entrada em poolClients (nunca teve sessão de
        // navegador) — status dela vem direto da config salva em Configurações.
        const configCloudApi = linhas.some(l => l.tipo === 'cloud_api') ? await obterConfigWhatsappCloud() : null;
        res.json(linhas.map(row => {
            if (row.tipo === 'cloud_api') {
                const configurado = !!(configCloudApi?.accessToken && configCloudApi?.phoneNumberId);
                return {
                    id: row.id,
                    nome: row.nome,
                    ativo: !!row.ativo,
                    tipo: 'cloud_api',
                    status: configurado ? 'connected' : 'dormant',
                    numeroConectado: configCloudApi?.phoneNumberId || null,
                    qrDataUrl: null,
                    bate_papo_fallback: !!row.bate_papo_fallback,
                };
            }
            const entry = poolClients.get(row.client_id);
            return {
                id: row.id,
                nome: row.nome,
                ativo: !!row.ativo,
                tipo: 'whatsapp_web',
                status: entry?.status || 'dormant',
                numeroConectado: entry?.numeroConectado || null,
                qrDataUrl: entry?.qrDataUrl || null,
            };
        }));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/disparo-numeros', async (req, res) => {
    const nome = (req.body?.nome || '').trim();
    if (!nome) return res.status(400).json({ error: 'Nome é obrigatório.' });
    try {
        const clientId = require('crypto').randomUUID();
        const result = await db.run('INSERT INTO disparo_numeros (nome, client_id) VALUES (?, ?)', [nome, clientId]);
        poolClients.set(clientId, { dbId: result.lastID, nome, client: null, status: 'dormant', qrDataUrl: null, readyForPairing: false, numeroConectado: null });
        io.emit('pool_list_updated');
        res.json({ success: true, id: result.lastID });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/disparo-numeros/:id/conectar', async (req, res) => {
    try {
        const row = await db.get('SELECT * FROM disparo_numeros WHERE id = ?', req.params.id);
        if (!row) return res.status(404).json({ error: 'Número não encontrado.' });
        if (row.tipo === 'cloud_api') return res.status(400).json({ error: 'Esse número já usa a API oficial — configure o Token de Acesso em Configurações, não precisa conectar aqui.' });
        if (!PRINCIPAL_HABILITADO) return res.status(400).json({ error: 'Pareamento via QR está temporariamente desabilitado — só a API Oficial está ativa.' });
        iniciarClientePool(row);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/disparo-numeros/:id/desconectar', async (req, res) => {
    try {
        const row = await db.get('SELECT * FROM disparo_numeros WHERE id = ?', req.params.id);
        if (!row) return res.status(404).json({ error: 'Número não encontrado.' });
        if (row.tipo === 'cloud_api') return res.status(400).json({ error: 'Esse número já usa a API oficial — configure o Token de Acesso em Configurações, não precisa conectar aqui.' });
        const entry = poolClients.get(row.client_id);
        if (!entry) return res.status(400).json({ error: 'Esse número não está conectado.' });
        await desconectarClientePool(entry);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/disparo-numeros/:id/pairing-code', async (req, res) => {
    const { telefone } = req.body;
    if (!telefone) return res.status(400).json({ error: 'Informe o número de telefone.' });
    try {
        const row = await db.get('SELECT * FROM disparo_numeros WHERE id = ?', req.params.id);
        if (!row) return res.status(404).json({ error: 'Número não encontrado.' });
        if (row.tipo === 'cloud_api') return res.status(400).json({ error: 'Esse número já usa a API oficial — configure o Token de Acesso em Configurações, não precisa conectar aqui.' });
        const entry = poolClients.get(row.client_id);
        if (!entry?.readyForPairing) return res.status(400).json({ error: 'Aguarde o QR Code aparecer antes de solicitar o código.' });
        const numero = String(telefone).replace(/\D/g, '');
        const code = await entry.client.requestPairingCode(numero);
        res.json({ code });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Checkbox "Habilitar a API como Bate Papo" — só faz sentido na linha
// 'cloud_api' (é a única que pode virar rede de segurança do Principal).
app.put('/api/disparo-numeros/:id/bate-papo-fallback', async (req, res) => {
    try {
        const row = await db.get('SELECT tipo FROM disparo_numeros WHERE id = ?', req.params.id);
        if (!row) return res.status(404).json({ error: 'Número não encontrado.' });
        if (row.tipo !== 'cloud_api') return res.status(400).json({ error: 'Essa opção só existe pro número da WhatsApp Business API.' });
        await db.run('UPDATE disparo_numeros SET bate_papo_fallback = ? WHERE id = ?', [req.body?.habilitado ? 1 : 0, req.params.id]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/disparo-numeros/:id', async (req, res) => {
    try {
        const row = await db.get('SELECT * FROM disparo_numeros WHERE id = ?', req.params.id);
        if (!row) return res.status(404).json({ error: 'Número não encontrado.' });
        // Singleton — se apagasse, garantirNumeroDisparoCloudApi() recriava
        // sozinho no próximo boot. Pra "desativar", é só apagar o Token de
        // Acesso em Configurações (fica com status "não configurado").
        if (row.tipo === 'cloud_api') return res.status(400).json({ error: 'Esse número não pode ser removido. Pra desativar, apague o Token de Acesso em Configurações.' });
        const entry = poolClients.get(row.client_id);
        await removerClientePool(row, entry);
        await db.run('DELETE FROM disparo_numeros WHERE id = ?', row.id);
        io.emit('pool_list_updated');
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// =====================================
// CUSTO DE ENVIO POR AUTOMAÇÃO / MENSAGEM (lado direito do Roteamento no Painel)
// =====================================
// Custo REAL que a Meta informa por Template (template_analytics), somando a
// WABA principal e a da Coexistência (os templates copiados têm o mesmo nome).
// Mensagem Personalizada = custo do Template dela. Automação = soma dos
// Templates distintos das mensagens do pool dela (um Template usado também
// no Disparo entra nos dois — a Meta não separa por origem). Texto livre
// dentro da janela de 24h não é cobrado, então não aparece aqui.
// Períodos: dia = hoje (UTC, como a Meta agrupa), semana = 7 dias, mês = 30 dias.
const DIAS_POR_PERIODO_CUSTO = { dia: 1, semana: 7, mes: 30 };
// Templates que o webhook do Gympulse usa (resumo de treino, engajamento e
// ranking — ver POST /webhooks/gympulse-daily-report). Somados viram o custo
// da linha "Mensagens do Gympulse".
const TEMPLATES_GYMPULSE_CUSTO = ['resumo_treino_diario', 'resumo_treino_semanal', 'gympulse_inativo_7d', 'gympulse_queda_desempenho',
    'gympulse_boas_vindas_engajamento', 'gympulse_marco_pontos', 'gympulse_subiu_nivel', 'gympulse_fitcoins', 'gympulse_ranking'];
const custosEnvioCache = new Map(); // periodo → { em, dados }
const CUSTOS_ENVIO_CACHE_MS = 10 * 60 * 1000;
// "Hoje" é o período que acende o alerta do menu e o que mais muda: cache curto
// (consulta leva ~7s). Semana e mês seguem em 10 min (consulta bem mais pesada).
const CUSTOS_ENVIO_CACHE_DIA_MS = 3 * 60 * 1000;
const ttlCacheCustosEnvio = periodo => (periodo === 'dia' ? CUSTOS_ENVIO_CACHE_DIA_MS : CUSTOS_ENVIO_CACHE_MS);

async function wabasParaCusto() {
    const principal = await obterConfigWhatsappCloud();
    const wabaCoex = (await db.get("SELECT valor FROM configuracoes WHERE chave = 'whatsapp_coex_waba_id'"))?.valor || null;
    const wabas = [];
    if (principal.accessToken && principal.wabaId) wabas.push({ origem: 'principal', wabaId: principal.wabaId });
    if (principal.accessToken && wabaCoex && wabaCoex !== principal.wabaId) wabas.push({ origem: 'coexistencia', wabaId: wabaCoex });
    return { accessToken: principal.accessToken, wabas };
}

async function calcularCustosEnvio(periodo, debug = false) {
    const dias = DIAS_POR_PERIODO_CUSTO[periodo];
    const hojeUtc = new Date(); hojeUtc.setUTCHours(0, 0, 0, 0);
    const inicioUnix = Math.floor(hojeUtc.getTime() / 1000) - (dias - 1) * 86400;
    const fimUnix = Math.floor(Date.now() / 1000);

    const mensagens = await db.all('SELECT id, template_whatsapp FROM mensagens_personalizadas');
    const templateDaMensagem = new Map();
    for (const m of mensagens) {
        try { const t = JSON.parse(m.template_whatsapp || 'null'); if (t?.nome) templateDaMensagem.set(m.id, t.nome); } catch (_) { }
    }
    const nomesUsados = new Set([...templateDaMensagem.values(), ...TEMPLATES_GYMPULSE_CUSTO]);

    const custoPorNome = new Map(); // nome do Template → { custo, enviados }
    const erros = [];
    const avisos = [];
    const amostras = {}; // pontos crus da Meta, só no ?debug=1
    let coexistencia = null; // { custo, volume, moeda } — total do número em CoEx, sem divisão por modelo
    let totalConta = null; // { custo, volume } — total da WABA principal (pricing_analytics)
    let moeda = null;
    const { accessToken, wabas } = await wabasParaCusto();
    for (const { origem, wabaId } of wabas) {
        try {
            const templates = (await listarTemplatesWhatsappCloud({ accessToken, wabaId })).filter(t => nomesUsados.has(t.name));
            const nomePorId = new Map(templates.map(t => [String(t.id), t.name]));
            const porId = await custoTemplatesWhatsappCloud([...nomePorId.keys()], inicioUnix, fimUnix, { accessToken, wabaId });
            amostras[origem] = porId.amostra;
            // Total da CONTA no período (pricing_analytics): inclui Templates que não
            // estão ligados a nenhuma mensagem. É o que o Alerta de Gastos compara.
            if (origem === 'principal') {
                try {
                    const t = await custoTotalWabaWhatsappCloud(inicioUnix, fimUnix, { accessToken, wabaId });
                    totalConta = { custo: t.custo, volume: t.volume };
                    amostras.principal_total = t;
                } catch (e) { amostras.principal_total = { erro: e.message }; }
            }
            for (const [id, v] of porId) {
                const nome = nomePorId.get(id);
                if (!nome) continue;
                const atual = custoPorNome.get(nome) || { custo: 0, enviados: 0 };
                atual.custo += v.custo;
                atual.enviados += v.enviados;
                custoPorNome.set(nome, atual);
            }
            if (!moeda) moeda = await moedaWabaWhatsappCloud({ accessToken, wabaId }).catch(() => null);
        } catch (e) {
            const g = e.graph;
            const detalhe = g ? ` [code ${g.code ?? '?'}${g.error_subcode ? `/${g.error_subcode}` : ''}${g.error_user_msg ? `: ${g.error_user_msg}` : ''}]` : '';
            console.log(`ℹ️ Custos de envio: Meta recusou template_analytics da WABA ${origem} — ${e.message}${detalhe}${g?.fbtrace_id ? ` (fbtrace ${g.fbtrace_id})` : ''}`);
            if (origem !== 'coexistencia') { erros.push({ origem, erro: e.message + detalhe }); continue; }
            // Número em Coexistência é conta do WhatsApp Business App (tipo SMB):
            // a Meta não libera custo por modelo nele (ativar devolve "(#10) This
            // operation can not be performed on SMB business type"). Tenta ao
            // menos o custo TOTAL do número no período (pricing_analytics).
            try {
                const total = await custoTotalWabaWhatsappCloud(inicioUnix, fimUnix, { accessToken, wabaId });
                const moedaCoex = await moedaWabaWhatsappCloud({ accessToken, wabaId }).catch(() => null);
                coexistencia = { custo: total.custo, volume: total.volume, moeda: moedaCoex };
                amostras.coexistencia_total = total.amostra;
            } catch (e2) {
                const g2 = e2.graph;
                avisos.push(`Coexistência (celular): a Meta não informa custo pra esse tipo de conta (${e2.message}${g2?.error_subcode ? ` [${g2.code}/${g2.error_subcode}]` : ''}).`);
            }
        }
    }

    const porMensagem = {};
    for (const [id, nome] of templateDaMensagem) {
        const v = custoPorNome.get(nome);
        porMensagem[id] = v ? { custo: v.custo, enviados: v.enviados } : { custo: 0, enviados: 0 };
    }
    const porAutomacao = {};
    for (const a of await db.all('SELECT id FROM automacoes')) {
        const nomes = new Set();
        for (const msg of await poolMensagensDaAutomacao(a.id)) {
            const nome = templateDaMensagem.get(msg.id);
            if (nome) nomes.add(nome);
        }
        const total = { custo: 0, enviados: 0 };
        for (const nome of nomes) {
            const v = custoPorNome.get(nome);
            if (v) { total.custo += v.custo; total.enviados += v.enviados; }
        }
        porAutomacao[a.id] = total;
    }
    const gympulse = { custo: 0, enviados: 0 };
    for (const nome of TEMPLATES_GYMPULSE_CUSTO) {
        const v = custoPorNome.get(nome);
        if (v) { gympulse.custo += v.custo; gympulse.enviados += v.enviados; }
    }
    const totalGeral = [...custoPorNome.values()].reduce((s, v) => s + v.custo, 0);
    // Moeda vem só da conta principal (a dos limites). Sem ela, null — antes caía
    // em 'BRL' e misturava "R$" com os limites em US$ quando a principal falhava.
    return { periodo, inicio: new Date(inicioUnix * 1000).toISOString(), moeda: moeda || null, total: totalGeral, mensagens: porMensagem, automacoes: porAutomacao, gympulse, coexistencia, total_conta: totalConta, erros, avisos, amostras };
}

// Mesmo cache de 10 min pra tela de custos e pro Alerta de Gastos.
// Resultado com a conta PRINCIPAL falhando (ex: "read ECONNRESET" da Meta) não
// é dado: vem com custo 0. Antes ele entrava no cache igual a um resultado bom
// (bastava a Coexistência responder) e o painel/Alerta de Gastos mostravam
// "US$ 0,00 nos últimos 30 dias". Agora: só resultado bom entra no cache; se a
// Meta falhar, segue servindo o último valor bom marcado como desatualizado e
// só tenta de novo depois do mesmo intervalo do cache.
function custosDoCache(cache) {
    if (!cache.falhaEm) return cache.dados;
    return { ...cache.dados, desatualizado: true, atualizado_em: new Date(cache.em).toISOString(), erro_atualizacao: cache.erroAtualizacao || null };
}

async function custosEnvioComCache(periodo, { forcar = false, debug = false } = {}) {
    const cache = custosEnvioCache.get(periodo);
    const referencia = cache ? (cache.falhaEm || cache.em) : 0;
    if (cache && !forcar && !debug && Date.now() - referencia < ttlCacheCustosEnvio(periodo)) return custosDoCache(cache);
    const { amostras, ...dados } = await calcularCustosEnvio(periodo, debug);
    const falhaPrincipal = dados.erros.find(e => e.origem === 'principal');
    if (!falhaPrincipal) {
        custosEnvioCache.set(periodo, { em: Date.now(), dados });
        return debug ? { ...dados, amostras } : dados;
    }
    console.log(`ℹ️ Custos de envio (${periodo}): conta principal falhou (${falhaPrincipal.erro}) — ${cache?.dados ? 'mantendo o último valor bom' : 'sem valor anterior pra mostrar'}.`);
    if (cache?.dados) {
        cache.falhaEm = Date.now();
        cache.erroAtualizacao = falhaPrincipal.erro;
        const anterior = custosDoCache(cache);
        return debug ? { ...anterior, amostras, tentativa_falhou: dados } : anterior;
    }
    return debug ? { ...dados, amostras } : dados;
}

// Consultar a Meta pros 3 períodos leva ~80s (dezenas de chamadas). Renova o
// cache em segundo plano a cada 9 min (antes dos 10 de validade), pra tela e o
// Alerta de Gastos sempre responderem do cache em vez de esperar a Meta.
async function renovarCacheCustosEnvio(periodos = Object.keys(DIAS_POR_PERIODO_CUSTO)) {
    for (const p of periodos) {
        try { await custosEnvioComCache(p, { forcar: true }); }
        catch (e) { console.log(`ℹ️ Custos de envio: renovação do cache (${p}) falhou — ${e.message}`); }
    }
}
setTimeout(() => {
    renovarCacheCustosEnvio();
    setInterval(renovarCacheCustosEnvio, 9 * 60 * 1000);
    // "Hoje" renova sozinho a cada 2,5 min (cache dele vale 3), pro card do painel andar sem F5.
    setInterval(() => renovarCacheCustosEnvio(['dia']), 150 * 1000);
}, 60 * 1000);

// Contador de mensagens enviadas por Automação (coluna do Roteamento). Dia = hoje
// desde 00:00 de São Paulo; semana/mês = últimos 7/30 dias (mesma regra dos rótulos
// do Alerta de Gastos). Devolve, por automação: API Oficial, Coexistência e Ambas.
const PERIODOS_CONTADOR_ENVIOS = { dia: 1, semana: 7, mes: 30 };
app.get('/api/automacoes-envios', async (req, res) => {
    const periodo = Object.hasOwn(PERIODOS_CONTADOR_ENVIOS, req.query.periodo) ? req.query.periodo : 'semana';
    try {
        // Brasil não tem horário de verão desde 2019: São Paulo = UTC-3 fixo.
        const agoraSP = new Date(Date.now() - 3 * 3600 * 1000);
        const hojeInicioSP = Date.UTC(agoraSP.getUTCFullYear(), agoraSP.getUTCMonth(), agoraSP.getUTCDate(), 3); // 00:00 em SP = 03:00 UTC
        const inicio = new Date(hojeInicioSP - (PERIODOS_CONTADOR_ENVIOS[periodo] - 1) * 86400000);
        // Mesmo formato do CURRENT_TIMESTAMP gravado (UTC, 'AAAA-MM-DD HH:MM:SS').
        const inicioSql = inicio.toISOString().slice(0, 19).replace('T', ' ');
        const rows = await db.all('SELECT chave, canal, COUNT(*) AS n FROM automacao_envios WHERE ts >= ? GROUP BY chave, canal', inicioSql);
        const dados = {};
        for (const r of rows) {
            const d = dados[r.chave] || (dados[r.chave] = { api: 0, coex: 0, ambas: 0 });
            if (r.canal === 'api') d.api += r.n;
            else if (r.canal === 'coex') d.coex += r.n;
        }
        for (const d of Object.values(dados)) d.ambas = d.api + d.coex;
        res.json({ periodo, inicio: inicio.toISOString(), dados });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/custos-envio', async (req, res) => {
    const periodo = DIAS_POR_PERIODO_CUSTO[req.query.periodo] ? req.query.periodo : 'semana';
    try {
        res.json(await custosEnvioComCache(periodo, { forcar: req.query.atualizar === '1', debug: req.query.debug === '1' }));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// =====================================
// ALERTA DE GASTOS (limites diário/semanal/mensal — Painel de Controle)
// =====================================
// Limite na moeda da conta da API Oficial (a Meta cobra nela). Gasto do
// período = total da conta (pricing_analytics); se essa consulta falhar, a
// soma por modelo. Coexistência entra só se for na mesma moeda. Estourou
// o limite DIÁRIO → o item "Painel de Controle" do menu pisca em vermelho
// (pedido do usuário, 01/12: só o diário acende o alerta; semanal e mensal
// ficam no card só como acompanhamento).
const PERIODOS_ALERTA_GASTO = ['dia', 'semana', 'mes'];

async function obterLimitesGasto() {
    const rows = await db.all("SELECT chave, valor FROM configuracoes WHERE chave LIKE 'alerta_gasto_%'");
    const limites = { dia: null, semana: null, mes: null };
    for (const r of rows) {
        const periodo = r.chave.replace('alerta_gasto_', '');
        const valor = Number(r.valor);
        if (periodo in limites && valor > 0) limites[periodo] = valor;
    }
    return limites;
}

function gastoDoPeriodo(dados) {
    let gasto = dados.total_conta ? dados.total_conta.custo : dados.total;
    if (dados.coexistencia?.custo && (!dados.coexistencia.moeda || dados.coexistencia.moeda === dados.moeda)) gasto += dados.coexistencia.custo;
    return gasto;
}

async function statusAlertaGastos() {
    const limites = await obterLimitesGasto();
    const periodos = {};
    let moeda = null;
    let estourado = false;
    for (const p of PERIODOS_ALERTA_GASTO) {
        if (!limites[p]) { periodos[p] = { limite: null }; continue; }
        try {
            const dados = await custosEnvioComCache(p);
            // Conta principal sem resposta e sem valor anterior: é erro, não "gasto 0".
            const falhaPrincipal = (dados.erros || []).find(e => e.origem === 'principal');
            if (falhaPrincipal) { periodos[p] = { limite: limites[p], erro: `a Meta não respondeu (${falhaPrincipal.erro})` }; continue; }
            moeda = moeda || dados.moeda;
            const gasto = gastoDoPeriodo(dados);
            const atingido = gasto >= limites[p];
            // consultado_em = quando a Meta respondeu pela última vez (o cache guarda o último valor bom).
            periodos[p] = { limite: limites[p], gasto, atingido, fonte: dados.total_conta ? 'conta' : 'modelos', desatualizado: !!dados.desatualizado, atualizado_em: dados.atualizado_em || null, consultado_em: custosEnvioCache.get(p)?.em || null };
            if (p === 'dia') estourado = atingido;
        } catch (e) {
            periodos[p] = { limite: limites[p], erro: e.message };
        }
    }
    return { moeda: moeda || 'USD', estourado, periodos };
}

app.get('/api/alerta-gastos', async (req, res) => {
    try {
        res.json(await statusAlertaGastos());
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/alerta-gastos', async (req, res) => {
    try {
        for (const p of PERIODOS_ALERTA_GASTO) {
            const valor = Number(String(req.body?.[p] ?? '').replace(',', '.'));
            if (valor > 0) await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', [`alerta_gasto_${p}`, String(valor)]);
            else await db.run('DELETE FROM configuracoes WHERE chave = ?', `alerta_gasto_${p}`);
        }
        res.json(await statusAlertaGastos());
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Botão "Ativar estatísticas de custo" — IRREVERSÍVEL na Meta (ver
// ativarEstatisticasTemplatesWhatsappCloud); só roda pelo clique, com confirmação na tela.
app.post('/api/custos-envio/ativar-estatisticas', async (req, res) => {
    const { accessToken, wabas } = await wabasParaCusto();
    const resultado = [];
    for (const { origem, wabaId } of wabas) {
        try {
            await ativarEstatisticasTemplatesWhatsappCloud({ accessToken, wabaId });
            resultado.push({ origem, ok: true });
            console.log(`📊 Estatísticas de modelos ATIVADAS na WABA ${origem} (${wabaId}) pelo Painel.`);
        } catch (e) {
            resultado.push({ origem, ok: false, erro: e.message });
        }
    }
    custosEnvioCache.clear();
    res.json({ resultado });
});

app.get('/api/disparo-roteamento', async (req, res) => {
    try {
        const linhas = await db.all('SELECT * FROM disparo_roteamento');
        const mapa = {};
        linhas.forEach(l => { mapa[l.campanha_chave] = l.numeros_ids.split(',').filter(Boolean).map(Number); });
        if (!mapa.gympulse) mapa.gympulse = await idsRoteamentoGympulse();
        res.json(mapa);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/disparo-roteamento/:campanha_chave', async (req, res) => {
    try {
        const ids = Array.isArray(req.body?.numeros_ids) ? req.body.numeros_ids.filter(n => Number.isInteger(n) || /^-?\d+$/.test(n)) : [];
        if (ids.length === 0) {
            await db.run('DELETE FROM disparo_roteamento WHERE campanha_chave = ?', req.params.campanha_chave);
        } else {
            await db.run(
                `INSERT INTO disparo_roteamento (campanha_chave, numeros_ids) VALUES (?, ?)
                 ON CONFLICT(campanha_chave) DO UPDATE SET numeros_ids = excluded.numeros_ids`,
                [req.params.campanha_chave, ids.join(',')]
            );
        }
        // Gympulse: mantém a chave antiga em sincronia — sem isso, desmarcar tudo
        // apagaria a linha e idsRoteamentoGympulse voltaria a herdar "API ligada".
        if (req.params.campanha_chave === 'gympulse') {
            await db.run('INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)', ['gympulse_usa_whatsapp_cloud', ids.length ? 'true' : 'false']);
        }
        // Marcou Coexistência: já providencia os templates na WABA do número em CoEx (em segundo plano).
        if (ids.map(Number).includes(ROTEAMENTO_COEX_ID)) replicarTemplatesDasAutomacoesParaCoex();
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// =====================================
// INTEGRAÇÃO PACTO — VÍNCULO TELEFONE x ALUNO
// =====================================
async function getVinculo(telefone) {
    return db.get('SELECT * FROM vinculo_pacto WHERE telefone = ?', telefone);
}

async function saveVinculo(telefone, aluno) {
    await db.run(
        `INSERT INTO vinculo_pacto (telefone, codigo_cliente, codigo_pessoa, matricula, nome)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(telefone) DO UPDATE SET
            codigo_cliente = excluded.codigo_cliente,
            codigo_pessoa = excluded.codigo_pessoa,
            matricula = excluded.matricula,
            nome = excluded.nome`,
        [telefone, aluno.codigo, aluno.pessoa.codigo, aluno.matricula, aluno.pessoa.nome]
    );
}

const PACTO_PALAVRAS_CHAVE = [
    'débito', 'debito', 'boleto', 'pendência', 'pendencia', 'mensalidade', 'fatura', '2ª via', '2via',
    'matrícula', 'matricula', 'minha situação', 'situação', 'situacao', 'meus dados'
];

function ehIntencaoPacto(texto) {
    return PACTO_PALAVRAS_CHAVE.some(p => texto.includes(p));
}

// Envia uma mensagem via WhatsApp e registra no histórico de mensagens enviadas.
// "telefone" é sempre o número canônico (resolvido via resolveJid/numLimpo), NUNCA
// o chat id cru do WhatsApp — passar o replyTo/chat.id._serialized aqui foi o bug
// real por trás de contatos fantasma tipo "225992639565829": pra contas migradas
// pro sistema @lid do WhatsApp, esse id é um número interno gigante sem relação
// com o telefone, e registrarMensagemEnviada só tira o sufixo @lid, sobrando o
// lid cru como se fosse o telefone — cria uma "conversa" nova e errada por
// contato. resolverChatId() (mesmo helper usado nos disparos/campanhas) resolve
// o chat id de verdade pra ENVIAR, sem contaminar o que é salvo no banco.
async function enviarEregistrar(telefone, conteudo) {
    const numLimpoCheck = telefone.replace('@c.us', '').replace('@lid', '');
    const chatId = telefone.includes('@') ? telefone : await resolverChatId(client, numLimpoCheck);
    const delayConfigurado = await obterDelayRespostaConfigurado();
    if (delayConfigurado > 0) await delay(delayConfigurado * 1000);
    if (typeof conteudo === 'string') {
        await simularDigitando(client.getChatById(chatId));
        await delay(calcularDelayDigitacao(conteudo));
    }
    // Rechecagem — ver motivoCancelarRespostaAutomatica.
    const motivoCancelar = await motivoCancelarRespostaAutomatica(numLimpoCheck);
    if (motivoCancelar) {
        console.log(`⏸️ Envio cancelado — conversa com ${numLimpoCheck} ${motivoCancelar} durante o atraso configurado.`);
        return null;
    }
    const resultado = await client.sendMessage(chatId, conteudo);
    await registrarMensagemEnviada(numLimpoCheck, typeof conteudo === 'string' ? conteudo : '[mídia]', null, idSerializado(resultado));
    return resultado;
}

// Envia a situação do aluno e as parcelas em aberto sempre juntas: quem pergunta
// "minha situação" também quer saber se está devendo, e vice-versa.
async function enviarRespostaPacto(telefone, aluno) {
    const nome = aluno.pessoa?.nome || 'Aluno';
    const situacao = aluno.situacao?.descricao || 'Não informada';
    let texto = `📋 *${nome}*\nMatrícula: ${matriculaParaAluno(aluno.matricula)}\nSituação: *${situacao}*\n\n`;

    try {
        const parcelas = await obterParcelasEmAberto(aluno.pessoa.codigo);
        if (parcelas.length === 0) {
            texto += '✅ Você não possui nenhuma parcela em aberto.';
        } else {
            const linhas = parcelas.map(p => `• ${p.descricao || 'Parcela'} — R$ ${p.valor ?? '?'} — vence em ${p.dataVencimento || '?'}`);
            texto += `💰 Você tem ${parcelas.length} parcela(s) em aberto:\n${linhas.join('\n')}`;
        }
    } catch (err) {
        console.error('❌ Erro ao consultar parcelas na Pacto:', err.message);
        texto += '⚠️ Não consegui consultar seus débitos agora. Tente novamente em alguns minutos.';
    }

    await enviarEregistrar(telefone, texto);
}

async function identificarERresponder(telefone, matricula) {
    try {
        const aluno = await buscarAlunoPorMatricula(matricula);
        if (!aluno) {
            await enviarEregistrar(telefone, `❌ Não encontrei nenhum aluno com a matrícula ${matricula}. Confira o número e tente de novo.`);
            return;
        }
        await saveVinculo(telefone, aluno);
        await enviarRespostaPacto(telefone, aluno);
    } catch (err) {
        console.error('❌ Erro ao consultar aluno na Pacto:', err.message);
        await enviarEregistrar(telefone, '⚠️ Não consegui consultar seus dados agora. Tente novamente em alguns minutos.');
    }
}

if (!global.pactoFlow) global.pactoFlow = new Map();

// Trata intents de academia (situação, débitos). Retorna true se a mensagem foi tratada
// por esse fluxo, sinalizando ao handler principal que não deve seguir para regras/IA.
async function handlePactoFlow(telefone, texto) {
    const aguardandoMatricula = global.pactoFlow.get(telefone);

    if (aguardandoMatricula) {
        global.pactoFlow.delete(telefone);
        const matricula = texto.replace(/\D/g, '');
        if (!matricula) {
            await enviarEregistrar(telefone, '❌ Não entendi. Envie apenas o número da sua matrícula.');
            return true;
        }
        await identificarERresponder(telefone, matricula);
        return true;
    }

    if (!ehIntencaoPacto(texto)) return false;

    const vinculo = await getVinculo(telefone);
    if (vinculo) {
        try {
            // Vínculos antigos guardam códigos da Pacto; no GymFit o aluno é identificado pela matrícula.
            const aluno = await buscarAlunoPorMatricula(vinculo.matricula);
            if (!aluno) throw new Error(`matrícula ${vinculo.matricula} não encontrada no GymFit`);
            await enviarRespostaPacto(telefone, aluno);
        } catch (err) {
            console.error('❌ Erro ao consultar aluno vinculado na Pacto:', err.message);
            await enviarEregistrar(telefone, '⚠️ Não consegui consultar seus dados agora. Tente novamente em alguns minutos.');
        }
        return true;
    }

    global.pactoFlow.set(telefone, true);
    await enviarEregistrar(telefone, '👋 Para te ajudar, me informe o número da sua matrícula na academia:');
    return true;
}

// =====================================
// INTEGRAÇÃO PACTO — AUTOATENDIMENTO DE MATRÍCULA
// =====================================
const PACTO_PALAVRAS_MATRICULAR = ['quero matricular', 'quero me matricular', 'quero me cadastrar', 'novo aluno', 'quero ser aluno', 'fazer cadastro', 'quero treinar'];

function ehIntencaoMatricular(texto) {
    return PACTO_PALAVRAS_MATRICULAR.some(p => texto.includes(p));
}

function formatarDataBR(date) {
    return date.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

function extrairCelular(telefone) {
    let digitos = telefone.replace('@c.us', '').replace(/\D/g, '');
    if (digitos.startsWith('55') && digitos.length > 11) digitos = digitos.slice(2);
    return digitos;
}

if (!global.pactoCadastro) global.pactoCadastro = new Map();

async function finalizarCadastro(telefone, dados) {
    try {
        // O GymFit cadastra o aluno e já lança o contrato de matrícula (com as parcelas) numa chamada só.
        const r = await matricularAlunoNovo({
            nome: dados.nome,
            celular: extrairCelular(telefone),
            cpf: dados.cpf,
            email: dados.email,
            consultor: process.env.PACTO_CONSULTOR_PADRAO // nome do consultor da carteira; se não existir no GymFit, o aluno fica sem consultor
        });

        const aluno = await buscarAlunoPorMatricula(r.matricula);
        if (aluno) await saveVinculo(telefone, aluno);
        const matriculaTexto = matriculaParaAluno(r.matricula);
        await enviarEregistrar(telefone, `✅ Matrícula realizada com sucesso! Sua matrícula é *${matriculaTexto}*. Bem-vindo(a)!`);
    } catch (err) {
        console.error('❌ Erro ao matricular novo aluno no GymFit:', err.message);
        if (err instanceof GymfitErroDefinitivo && err.status === 409 && err.detalhes?.matricula) {
            // CPF já cadastrado: não cria duplicado. Quem já é aluno resolve a renovação com a recepção.
            await enviarEregistrar(telefone, `ℹ️ Esse CPF já tem cadastro na academia (matrícula *${matriculaParaAluno(err.detalhes.matricula)}*). Para renovar ou tirar dúvidas, fale com a recepção — ou envie *minha situação* que eu consulto pra você.`);
        } else if (err instanceof GymfitErroDefinitivo && err.status === 400) {
            await enviarEregistrar(telefone, '❌ Não consegui validar seus dados (confira se o CPF está correto). Se quiser tentar de novo, é só me chamar.');
        } else {
            await enviarEregistrar(telefone, '⚠️ Não consegui concluir sua matrícula agora. Por favor, fale com a recepção da academia.');
        }
    }
}

// Conduz a conversa de cadastro+matrícula passo a passo. "textoOriginal" preserva
// maiúsculas/acentos do que o aluno digitou (nome e e-mail não devem ser lowercased).
async function handleCadastroFlow(telefone, texto, textoOriginal) {
    const estado = global.pactoCadastro.get(telefone);

    if (!estado) {
        if (!ehIntencaoMatricular(texto)) return false;
        global.pactoCadastro.set(telefone, { etapa: 'nome' });
        await enviarEregistrar(telefone, '🏋️ Que ótimo que você quer treinar com a gente! Pra começar, me diga seu *nome completo*:');
        return true;
    }

    if (estado.etapa === 'nome') {
        estado.nome = textoOriginal.trim();
        estado.etapa = 'cpf';
        await enviarEregistrar(telefone, 'Agora me informe seu *CPF* (somente números):');
        return true;
    }

    if (estado.etapa === 'cpf') {
        const cpf = texto.replace(/\D/g, '');
        if (cpf.length !== 11) {
            await enviarEregistrar(telefone, '❌ CPF inválido. Envie os 11 números do seu CPF:');
            return true;
        }
        estado.cpf = cpf;
        estado.etapa = 'email';
        await enviarEregistrar(telefone, 'Qual o seu *e-mail*? (ou digite *pular* se não quiser informar)');
        return true;
    }

    if (estado.etapa === 'email') {
        estado.email = texto === 'pular' ? '' : textoOriginal.trim();
        // Valores sempre os do GymFit (nada de preço fixo no chatbot). Se o GymFit não responder, não prometemos valor: a recepção confirma.
        let linhaPlano;
        try {
            const o = await obterOrcamentoMatricula();
            const brl = (centavos) => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
            linhaPlano = `Plano: ${o.plano} — ${brl(o.mensal_centavos)}${o.taxa_matricula_centavos > 0 ? ` + ${brl(o.taxa_matricula_centavos)} de matrícula` : ''}`;
        } catch (err) {
            console.error('⚠️ Não consegui buscar o orçamento de matrícula no GymFit:', err.message);
            global.pactoCadastro.delete(telefone);
            await enviarEregistrar(telefone, '⚠️ Não consegui montar a sua matrícula agora. Por favor, fale com a recepção da academia.');
            return true;
        }
        estado.etapa = 'confirmar';
        await enviarEregistrar(telefone,
            `📋 Confere os seus dados:\n\nNome: ${estado.nome}\nCPF: ${estado.cpf}\nE-mail: ${estado.email || '(não informado)'}\n\n` +
            `${linhaPlano}\n\n` +
            `Digite *CONFIRMAR* para finalizar ou *CANCELAR* para desistir.`
        );
        return true;
    }

    if (estado.etapa === 'confirmar') {
        global.pactoCadastro.delete(telefone);
        if (texto !== 'confirmar') {
            await enviarEregistrar(telefone, '❌ Cadastro cancelado. Se quiser tentar de novo, é só me chamar.');
            return true;
        }
        await finalizarCadastro(telefone, estado);
        return true;
    }

    return false;
}

// =====================================
// FUNIL DE MENSAGENS — DINÂMICO
// =====================================
const delay = (ms) => new Promise((res) => setTimeout(res, ms));

// Faixas de intervalo "aleatório" (ms) — compartilhadas entre Disparos e
// Automação: cada mensagem espera um valor novo dentro da faixa escolhida,
// menos previsível que um intervalo fixo, reduz risco de bloqueio no WhatsApp.
const FAIXAS_VELOCIDADE = {
    curto: [5000, 10000],
    medio: [10000, 30000],
    longo: [30000, 120000],
    muito_longo: [120000, 320000]
};

// Preço aproximado por 1.000 tokens (USD) — usado só pra ESTIMAR custo de IA
// no Painel de Controle, não é a fatura real (a OpenAI cobra por uso exato;
// confira em platform.openai.com/usage se precisar de exatidão). Groq nem
// entra aqui: é o tier gratuito que o próprio painel já anuncia como
// "Gratuito e Ultrarrápido", custo sempre 0. Atualize os valores abaixo se a
// OpenAI mudar a tabela de preços.
const PRECO_POR_1K_TOKENS = {
    'gpt-3.5-turbo': { prompt: 0.0005, completion: 0.0015 },
    'gpt-4o': { prompt: 0.0025, completion: 0.01 },
    // Claude: prompt_tokens inclui leitura de cache (cobrada a ~10%), então
    // o custo aqui é um teto — o real costuma ser bem menor.
    'claude-opus-5-5': { prompt: 0.004, completion: 0.02 },
    'claude-sonnet-5-5': { prompt: 0.002, completion: 0.01 },
    'claude-haiku-4-5': { prompt: 0.001, completion: 0.005 },
};
function custoEstimadoIA(provedor, modelo, promptTokens, completionTokens) {
    if (provedor === 'groq') return 0;
    const preco = PRECO_POR_1K_TOKENS[modelo];
    if (!preco) return 0;
    return (promptTokens / 1000) * preco.prompt + (completionTokens / 1000) * preco.completion;
}

// Simula o tempo de "digitando...": resposta curta pausa pouco, resposta longa
// pausa mais — enviar tudo instantâneo soa robótico demais.
const DIGITACAO_MIN_MS = 1200;
const DIGITACAO_MAX_MS = 6000;
const DIGITACAO_MS_POR_CARACTERE = 35;
function calcularDelayDigitacao(texto) {
    const estimado = (texto || '').length * DIGITACAO_MS_POR_CARACTERE;
    return Math.min(DIGITACAO_MAX_MS, Math.max(DIGITACAO_MIN_MS, estimado));
}

// "Delay" configurável em Configurações → Comportamento do Robô: espera fixa
// ANTES de sequer começar a digitar (diferente da simulação de digitação
// acima, que já depende do tamanho do texto) — deixa o robô com resposta
// menos instantânea/robótica. Sem configurar (ou 0) = sem espera extra,
// comportamento de sempre.
async function obterDelayRespostaConfigurado() {
    try {
        const row = await db.get("SELECT valor FROM configuracoes WHERE chave = 'robo_delay_resposta_segundos'");
        const segundos = parseInt(row?.valor, 10);
        return segundos > 0 ? segundos : 0;
    } catch (e) {
        return 0;
    }
}

// Mostra o "digitando..." de verdade no WhatsApp do contato. Isso já causou
// travamento do Puppeteer no passado (commit 1099a86) porque era chamado sem
// nenhuma proteção — aqui roda com timeout curto e nunca deixa o envio da
// mensagem depender do resultado (se travar ou falhar, apenas ignora).
async function simularDigitando(chatOuGetter) {
    try {
        await Promise.race([
            Promise.resolve(chatOuGetter).then(chat => chat.sendStateTyping()),
            new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000))
        ]);
    } catch (_) { }
}

// Transcreve áudio/nota de voz recebida via Whisper. Sempre usa a Groq
// (whisper-large-v3, gratuita e rápida), independente do provider escolhido
// para a IA de chat — usa a groq_api_key cadastrada em Configurações → IA
// mesmo que o provider selecionado ali seja OpenAI. Sem chave configurada,
// retorna null e a mensagem segue tratada como antes (sem texto).
const EXTENSAO_POR_MIME = { 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/webm': 'webm' };
async function transcreverAudio(msg) {
    let tmpPath = null;
    try {
        const confRows = await db.all("SELECT * FROM configuracoes WHERE chave = 'groq_api_key'");
        const apiKey = confRows[0]?.valor;
        if (!apiKey) return null;

        const media = await Promise.race([
            msg.downloadMedia(),
            new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 15000))
        ]);
        if (!media || !media.data) return null;

        const ext = EXTENSAO_POR_MIME[(media.mimetype || '').split(';')[0].trim()] || 'ogg';
        tmpPath = path.join(os.tmpdir(), `audio_${Date.now()}_${Math.round(Math.random() * 1e6)}.${ext}`);
        fs.writeFileSync(tmpPath, Buffer.from(media.data, 'base64'));

        return await transcreverArquivoAudio(tmpPath, apiKey);
    } catch (e) {
        console.error('❌ Erro ao transcrever áudio:', e.message);
        return null;
    } finally {
        if (tmpPath && fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    }
}

// Parte do Whisper separada do download — o áudio da API Oficial chega por
// outro caminho (baixarMidiaWhatsappCloud), já salvo em disco.
async function transcreverArquivoAudio(caminho, apiKey) {
    const groq = new OpenAI({ apiKey, baseURL: 'https://api.groq.com/openai/v1' });
    const transcricao = await groq.audio.transcriptions.create({
        file: fs.createReadStream(caminho),
        model: 'whisper-large-v3',
        language: 'pt'
    });
    return transcricao.text ? transcricao.text.trim() : null;
}

const EXTENSAO_POR_MIME_GERAL = {
    'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
    'video/mp4': 'mp4', 'video/3gpp': '3gp', 'video/quicktime': 'mov',
    'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/webm': 'webm',
    'application/pdf': 'pdf', 'text/plain': 'txt', 'text/csv': 'csv', 'application/zip': 'zip',
    'application/msword': 'doc', 'application/vnd.ms-excel': 'xls', 'application/vnd.ms-powerpoint': 'ppt',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx'
};
function extensaoPorMimetype(mimetype) {
    const tipo = (mimetype || '').split(';')[0].trim();
    if (EXTENSAO_POR_MIME_GERAL[tipo]) return EXTENSAO_POR_MIME_GERAL[tipo];
    const sub = tipo.split('/')[1];
    return sub ? sub.split('+')[0] : 'bin';
}

// Baixa a mídia (imagem/documento/vídeo/figurinha) de uma mensagem recebida e
// salva em public/uploads (volume persistente) — devolve a URL pública pra
// gravar em conversas.media_path, pra dar pra abrir a mídia clicando na bolha
// do Bate Papo ao Vivo. Antes disso a mídia recebida nunca era baixada, só
// classificada por tipo. Se travar/falhar, a mensagem salva do mesmo jeito,
// só sem anexo clicável (mesmo padrão de transcreverAudio acima).
//
// 15s (valor original) era curto demais na prática: medindo os documentos e
// imagens recebidos de verdade, boa parte vinha com media_path nulo (arquivo
// nunca baixado) — documento em especial, por ser tipicamente maior que foto
// (WhatsApp comprime foto automaticamente, documento vai no tamanho original).
//
// Achado um segundo motivo de falha, mais profundo: por baixo do
// downloadMedia(), o whatsapp-web.js tenta achar a mensagem em memória
// (rápido) e só cai pra uma busca no IndexedDB do próprio WhatsApp Web
// quando não acha (comum em chats novos/pouco estabelecidos, ex: contato
// que acabou de mandar a primeira mensagem) — e essa busca no IndexedDB
// está batendo num bug de verdade do WhatsApp Web ("Failed to execute get
// on IDBObjectStore: No key or key range specified"), fora do nosso
// controle. Dar um respiro ANTES de tentar (dá tempo do Store terminar de
// indexar a mensagem em memória) aumenta a chance do caminho rápido
// funcionar e nunca cair nesse bug. Só ajuda, não resolve 100% — é um bug
// de verdade do WhatsApp Web, não vamos conseguir eliminar por completo.
async function baixarMidiaRecebida(msg) {
    for (let tentativa = 1; tentativa <= 3; tentativa++) {
        await delay(tentativa === 1 ? 1500 : 5000);
        try {
            const media = await Promise.race([
                msg.downloadMedia(),
                new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 45000))
            ]);
            if (!media || !media.data) throw new Error('downloadMedia devolveu vazio');
            const ext = extensaoPorMimetype(media.mimetype);
            const nomeArquivo = `recebido_${Date.now()}_${Math.round(Math.random() * 1e9)}.${ext}`;
            const destino = path.join(__dirname, 'public', 'uploads', nomeArquivo);
            fs.writeFileSync(destino, Buffer.from(media.data, 'base64'));
            return '/uploads/' + nomeArquivo;
        } catch (e) {
            console.error(`Erro ao baixar mídia recebida (tentativa ${tentativa}/3):`, e.message);
        }
    }
    return null;
}

// Equivalente do baixarMidiaRecebida pra API Oficial: o webhook só traz o id
// da mídia, o arquivo sai da Graph API. Mesmo destino (public/uploads, no
// volume) e mesmo retorno — URL pública, ou null se falhar (a mensagem fica
// no Bate Papo do mesmo jeito, só sem o anexo). Teto de 25MB: comprovante e
// foto ficam bem abaixo disso, e documento grande encheria o volume.
const MIDIA_CLOUD_TAMANHO_MAXIMO = 25 * 1024 * 1024;
async function salvarMidiaWhatsappCloud(mediaId) {
    try {
        const config = await obterConfigWhatsappCloud();
        const { buffer, mimeType } = await baixarMidiaWhatsappCloud(mediaId, config, MIDIA_CLOUD_TAMANHO_MAXIMO);
        const nomeArquivo = `recebido_${Date.now()}_${Math.round(Math.random() * 1e9)}.${extensaoPorMimetype(mimeType)}`;
        fs.writeFileSync(path.join(__dirname, 'public', 'uploads', nomeArquivo), buffer);
        return '/uploads/' + nomeArquivo;
    } catch (e) {
        console.error(`Erro ao baixar mídia da API Oficial (${mediaId}):`, e.message);
        return null;
    }
}

// Roda baixarMidiaRecebida em background, sem segurar quem chamou — a
// mensagem já foi salva e exibida (com media_path nulo); se o download
// terminar bem, atualiza essa mesma linha em "conversas" e avisa o painel
// pra trocar o selo de tipo pelo anexo de verdade na bolha já exibida.
function baixarMidiaEAtualizarEmBackground(msg, idConversa, telefone) {
    return atualizarMidiaDaConversaEmBackground(baixarMidiaRecebida(msg), idConversa, telefone);
}

// Mesma coisa pra mídia recebida pela API Oficial — só muda de onde o
// arquivo vem (Graph API em vez do whatsapp-web.js).
function baixarMidiaCloudEAtualizarEmBackground(mediaId, idConversa, telefone) {
    return atualizarMidiaDaConversaEmBackground(salvarMidiaWhatsappCloud(mediaId), idConversa, telefone);
}

function atualizarMidiaDaConversaEmBackground(promessaMediaPath, idConversa, telefone) {
    promessaMediaPath.then(async (mediaPath) => {
        if (!mediaPath || !idConversa) return;
        await db.run('UPDATE conversas SET media_path = ? WHERE id = ?', [mediaPath, idConversa]);
        // Manda a linha inteira (não só media_path) — o painel monta o corpo
        // da bolha (imagem/vídeo/documento) a partir de tipo+texto+media_path
        // juntos, mesmo formato de nova_mensagem.
        const linha = await db.get('SELECT tipo, texto, direcao, manual FROM conversas WHERE id = ?', idConversa);
        io.emit('midia_atualizada', { id: idConversa, telefone, media_path: mediaPath, ...linha });
    }).catch(e => console.error('Erro ao baixar mídia em background:', e.message));
    // Quem precisa do arquivo (ex.: print da bioimpedância) espera o mesmo download, sem baixar de novo.
    return promessaMediaPath;
}

// Quando o WhatsApp usa @lid (privacidade), resolve o número de telefone real.
// contact.number NÃO serve aqui: para contatos @lid ele devolve o próprio lid,
// não o telefone. getContactLidAndPhone() consulta o mapeamento real do WhatsApp.
const lidParaTelefone = new Map();
async function resolveJid(jid) {
    if (!jid) return jid;
    if (!jid.endsWith('@lid')) {
        // Já é @c.us (ou outro formato) — normaliza o número (8x9 dígitos do
        // celular BR) mantendo o sufixo, pra nunca virar um contato duplicado
        // por causa do formato do número receber de jeito diferente.
        if (jid.endsWith('@c.us')) return `${normalizarTelefoneBR(jid.slice(0, -'@c.us'.length))}@c.us`;
        return jid;
    }
    if (lidParaTelefone.has(jid)) return lidParaTelefone.get(jid);
    try {
        const [{ pn } = {}] = await Promise.race([
            client.getContactLidAndPhone([jid]),
            new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000))
        ]);
        if (pn) {
            const pnNormalizado = pn.endsWith('@c.us')
                ? `${normalizarTelefoneBR(pn.slice(0, -'@c.us'.length))}@c.us`
                : pn;
            lidParaTelefone.set(jid, pnNormalizado);
            return pnNormalizado;
        }
    } catch (_) { }
    return jid;
}
async function resolvePhone(msg) {
    return resolveJid(msg.from);
}

// Resolve o JID correto pra ENVIAR mensagem a um número — usa o lookup oficial
// do WhatsApp (getNumberId) em vez de só grudar "@c.us" no número, que falha
// com "No LID for user" em contas migradas pro sistema de LID do WhatsApp,
// mesmo quando o número é válido. Se getNumberId não achar nada, o número
// realmente não tem WhatsApp — cair pra um "@c.us" às cegas ia falhar do
// mesmo jeito, só que com um erro mais confuso.
// Cache compartilhado entre qualquer client (principal ou do pool de
// Disparo) — o chat id resolvido é intrínseco ao número de destino, não
// depende de quem pergunta.
const chatIdCache = new Map();
async function resolverChatId(clienteWpp, numeroLimpo) {
    if (chatIdCache.has(numeroLimpo)) return chatIdCache.get(numeroLimpo);
    const contato = await clienteWpp.getNumberId(numeroLimpo);
    if (!contato) throw new Error(`O número ${numeroLimpo} não tem WhatsApp.`);
    chatIdCache.set(numeroLimpo, contato._serialized);
    return contato._serialized;
}

// INCIDENTE (21/08): o retry por reenvio abaixo partia de uma suposição
// errada — que "Lid is missing in chat table" acontece ANTES do envio de
// verdade sair pela rede (só falha na resolução do LID, nada foi
// transmitido, retry é seguro). Investigando um caso real (contato Ketlin,
// campanha "Boas vindas 4"), confirmado o oposto: a mensagem estava sendo
// ENTREGUE DE VERDADE em cada uma das tentativas (4 mensagens idênticas
// reais, segundos entre uma e outra, cada uma com seu próprio msg_id de
// verdade no histórico) — o erro "Lid is missing" aparentemente estoura
// DEPOIS do envio, numa etapa interna de confirmação/atualização de cache do
// próprio whatsapp-web.js, não antes. client.sendMessage() não é idempotente
// — reenviar nunca é seguro aqui, é sempre um envio novo de verdade pro
// contato. Por isso o retry foi removido: agora tenta só 1 vez, e se cair
// nesse erro, só força a resolução do LID (pra ajudar uma tentativa FUTURA
// e independente, ex: o operador reenviando manualmente) sem reenviar
// automaticamente por dentro dessa função.
async function sendMessageComRetryLid(clienteWpp, chatId, conteudo, opcoes) {
    try {
        return await clienteWpp.sendMessage(chatId, conteudo, opcoes);
    } catch (err) {
        const ehErroLid = (err?.message || '').toLowerCase().includes('lid is missing');
        if (ehErroLid) {
            console.warn(`⚠️ "Lid is missing" ao enviar pra ${chatId} — forçando resolução do LID pra próxima tentativa (sem reenviar agora, pra não duplicar).`);
            try { await clienteWpp.getContactLidAndPhone([chatId]); } catch (_) { }
        }
        throw err;
    }
}

// message_create dispara pra QUALQUER mensagem enviada, inclusive as que o
// próprio robô/dashboard manda — o Set idsMensagensDoSistema filtra essas pra
// não duplicar (elas já foram salvas por registrarMensagemEnviada/salvarNaConversa).
// O que sobra são mensagens mandadas direto do celular/WhatsApp vinculado (ex:
// atendente respondeu por fora do painel) — persistimos aqui pra completar o
// histórico do Bate Papo ao Vivo mesmo quando a resposta não passou pelo bot.
client.on('message_create', async (msg) => {
    ultimaAtividadeMensagem = Date.now();
    const dir = msg.fromMe ? '→ ENVIADA' : '← RECEBIDA';
    if (msg.from !== 'status@broadcast') {
        console.log(`🔍 [DEBUG] ${dir} from=${msg.from} body="${(msg.body || '[sem texto]').slice(0, 40)}"`);
    }

    if (!msg.fromMe || !db) return;
    if (!msg.to || msg.to.endsWith('@g.us') || msg.to.endsWith('@broadcast')) return;
    if (!TIPOS_MSG_VALIDOS.has(msg.type)) return; // ruído de protocolo — nunca vira conversa
    // "chat" com corpo vazio nunca é uma mensagem de texto real (ninguém manda
    // texto em branco pelo WhatsApp) — é ruído de sincronização entre
    // aparelhos disfarçado de mensagem de texto legítima (mesmo msg.type).
    if (msg.type === 'chat' && !msg.body) return;

    const msgId = idSerializado(msg);
    if (msgId) {
        // message_create pode disparar ANTES do nosso próprio código terminar de
        // registrar o ID em idsMensagensDoSistema (a marcação só acontece depois
        // que o await client.sendMessage()/msg.reply() resolve, e o evento pode
        // chegar antes disso) — sem essa espera, mensagem do próprio bot/dashboard
        // é tratada como "eco do celular" e duplica no histórico do Bate Papo ao Vivo.
        await delay(400);
        // NÃO apaga a marca ao bater — mensagem de mídia (imagem/documento)
        // costuma disparar message_create MAIS DE UMA VEZ pro mesmo envio
        // (ciclo de upload: "enviando" e depois "enviado"). Apagar na primeira
        // batida fazia a SEGUNDA disparada (a mesma mensagem de novo) não achar
        // mais a marca e duplicar mesmo assim — foi exatamente o caso visto
        // (uma legenda com foto duplicando: uma linha "Operador", outra sem
        // marca de manual). Deixa expirar sozinha pelo setTimeout (60s).
        if (idsMensagensDoSistema.has(msgId)) return;
    }

    try {
        const telefoneResolvido = await resolveJid(msg.to);
        const numLimpo = telefoneResolvido.replace('@c.us', '').replace('@lid', '');

        // client.sendMessage()/msg.reply() às vezes devolve undefined mesmo
        // quando a mensagem FOI entregue (bug conhecido do WhatsApp Web, mesma
        // causa já vista no download de mídia) — a linha em "conversas" fica
        // com msg_id nulo, e editar/excluir depois nunca teria como falar com
        // o WhatsApp. O eco do message_create tem o id de verdade — completa
        // sozinho, incondicional (não depende do Set abaixo ter marcado a
        // tempo, que é uma corrida — o registro de quem manda pode demorar
        // mais que o delay(400) acima em casos mais lentos, ex: resolverNomeContato).
        // NÃO compara texto = msg.body — achado ao vivo num incidente real que
        // isso quebra o match (e deixa msg_id nulo pra SEMPRE) por qualquer
        // diferença boba entre o que a gente guardou e o que o WhatsApp
        // devolve: \r\n virando \n, emoji renderizado diferente, encoding.
        // Casa pela ordem de chegada (mais antiga sem confirmação primeiro),
        // que já resolve certo mesmo com várias mensagens em voo — sem essa
        // troca, 100% das mensagens enviadas ficavam "nunca confirmadas", sem
        // jeito de saber se realmente chegaram ou não.
        if (msgId) {
            // strftime('%s', ts) em vez de comparar a string ts direto contra
            // datetime('now', ...) — achado ao vivo que ts guarda "T"/milissegundos
            // (formato ISO) e datetime() devolve espaço em vez de "T" ("2026-08-12
            // 18:11:06"); comparação de string trata "T" (0x54) como MAIOR que
            // espaço (0x20), então QUALQUER ts de hoje passava no filtro
            // independente do horário, casando com a mensagem errada (a mais
            // antiga do dia, não a mais recente) sempre que houvesse mais de uma
            // pendente. strftime('%s', ...) compara os dois lados como número
            // (epoch), sem essa ambiguidade de formato.
            await db.run(
                `UPDATE conversas SET msg_id = ? WHERE id = (
                    SELECT id FROM conversas WHERE telefone = ? AND direcao = 'out' AND msg_id IS NULL
                    AND strftime('%s', ts) >= strftime('%s', 'now', '-10 minutes') ORDER BY ts ASC LIMIT 1
                )`,
                [msgId, numLimpo]
            );
        }

        // Fallback do dedup acima: sem um id de verdade pra marcar em
        // idsMensagensDoSistema, a checagem por id lá em cima nunca bate, e
        // essa mensagem (que JÁ foi salva por quem a mandou) duplicava aqui,
        // tratada como "eco do celular". telefone+texto é mais grosseiro que
        // o id, mas só entra em jogo quando o id faltou. Mesmo motivo de não
        // apagar ao bater: pode disparar mais de uma vez.
        if (msg.body) {
            const chaveConteudo = `${numLimpo}|${msg.body}`;
            if (conteudosMensagensDoSistema.has(chaveConteudo)) {
                return;
            }
        }
        const tipoMsg = detectarTipoMsg(msg);
        // Mesma reclassificação assíncrona de msg.body vista na mensagem recebida
        // (ver comentário no handler 'message') — rechecar aqui, já com o await
        // do resolveJid concluído, evita salvar ruído de protocolo reclassificado
        // tarde demais pro filtro do topo do handler pegar.
        if (tipoMsg === 'text' && !msg.body) return;
        const textoExibir = msg.body || TIPO_LABEL_FALLBACK[tipoMsg] || '[mensagem sem texto]';
        const nome = await resolverNomeContato(numLimpo);
        // Chegou aqui = mandada direto do celular vinculado, não pelo robô nem
        // pelo painel — é sempre um atendente humano respondendo por fora.
        // Mídia baixa em background (ver comentário em baixarMidiaRecebida).
        const idConversa = await salvarNaConversa(numLimpo, nome, 'out', textoExibir, tipoMsg, msg.timestamp, true, null, 'whatsapp', msgId);
        if (msg.hasMedia && ['image', 'video', 'document', 'sticker'].includes(tipoMsg)) {
            baixarMidiaEAtualizarEmBackground(msg, idConversa, numLimpo);
        }
    } catch (e) {
        console.error('Erro ao registrar mensagem enviada pelo celular:', e.message);
    }
});

// Confirmação REAL de entrega — mesmo modelo de ✓/✓✓/✓✓azul do próprio
// WhatsApp (ack: -1 erro, 0 pendente, 1 ✓ enviado pro servidor, 2 ✓✓ chegou
// no aparelho, 3 ✓✓ azul lida, 4 áudio ouvido). Sem isso a única fonte de
// "deu certo" era client.sendMessage() não ter lançado erro — que, achado ao
// vivo num incidente real, não é garantia nenhuma (mensagem "enviada com
// sucesso" que a aluna confirmou nunca ter recebido). ack < 0 é a MELHOR
// evidência possível de que a mensagem falhou de verdade depois de sair.
client.on('message_ack', async (msg, ack) => {
    const msgId = idSerializado(msg);
    if (!db || !msgId) return;
    try {
        await db.run('UPDATE conversas SET ack = ? WHERE msg_id = ?', [ack, msgId]);
        // Painel casa bolha por data-msg-id = id interno da linha em "conversas"
        // (não o msg_id do WhatsApp, que só existe pra correlacionar aqui) —
        // manda os dois pra frente atualizar o ✓/✓✓ na conversa aberta ao vivo.
        const linha = await db.get('SELECT id, telefone FROM conversas WHERE msg_id = ?', msgId);
        if (linha) io.emit('mensagem_ack', { id: linha.id, telefone: linha.telefone, ack });
        if (ack < 0) console.error(`❌ [ACK_ERRO] WhatsApp confirmou falha de entrega real pra ${msg.to}: msg_id=${msgId}`);
    } catch (e) {
        console.error('Erro ao registrar ack de mensagem:', e.message);
    }
});

// Wrapper de envio: tenta msg.reply(), se timeout reinicia o processo
async function enviarResposta(msg, conteudo, opcoes = {}) {
    try {
        const delayConfigurado = await obterDelayRespostaConfigurado();
        if (delayConfigurado > 0) await delay(delayConfigurado * 1000);
        if (typeof conteudo === 'string') {
            await simularDigitando(msg.getChat());
            await delay(calcularDelayDigitacao(conteudo));
        }
        // Rechecagem — ver motivoCancelarRespostaAutomatica.
        const telefoneCheck = await resolvePhone(msg);
        const numLimpoCheck = telefoneCheck.replace('@c.us', '').replace('@lid', '');
        const motivoCancelar = await motivoCancelarRespostaAutomatica(numLimpoCheck);
        if (motivoCancelar) {
            console.log(`⏸️ Envio cancelado — conversa com ${numLimpoCheck} ${motivoCancelar} durante o atraso configurado.`);
            return null;
        }
        const sent = await msg.reply(conteudo, undefined, opcoes);
        console.log(`✅ Resposta entregue.`);
        return sent;
    } catch (e) {
        if (e.message && (e.message.includes('timed out') || e.message.includes('Protocol error'))) {
            console.error('❌ Timeout no envio — reiniciando cliente para recuperar...');
            setTimeout(() => process.exit(1), 500);
        } else {
            console.error('❌ Erro ao enviar:', e.message);
        }
        return null;
    }
}

// Resposta a uma mensagem que chegou por um número de disparo (pool), mas
// precisa sair pelo número PRINCIPAL — msg.reply() usaria o client do próprio
// pool (o número de disparo nunca responde cliente, ver comentário na tela de
// Integração), então manda direto pelo `client` principal via chat id
// resolvido, igual ao que enviarResposta faz, só que sem o msg.reply().
async function enviarRespostaPeloClientePrincipal(telefoneReal, conteudo, opcoes = {}) {
    try {
        const delayConfigurado = await obterDelayRespostaConfigurado();
        if (delayConfigurado > 0) await delay(delayConfigurado * 1000);
        const numLimpo = telefoneReal.replace('@c.us', '').replace('@lid', '');
        if (typeof conteudo === 'string') {
            await delay(calcularDelayDigitacao(conteudo));
        }
        const motivoCancelar = await motivoCancelarRespostaAutomatica(numLimpo);
        if (motivoCancelar) {
            console.log(`⏸️ Envio cancelado — conversa com ${numLimpo} ${motivoCancelar} durante o atraso configurado.`);
            return null;
        }
        const chatId = await resolverChatId(client, numLimpo);
        const sent = await client.sendMessage(chatId, conteudo, opcoes);
        console.log(`✅ Resposta entregue pelo número principal (contato veio de um número de disparo).`);
        return sent;
    } catch (e) {
        console.error('❌ Erro ao enviar pelo número principal:', e.message);
        return null;
    }
}

// =====================================
// DESPACHO DE RESPOSTA POR CANAL
// =====================================
// processarComoRobo/agendarFallbackHumano só conhecem "mandar uma resposta"
// através dessa função — pro WhatsApp, chama o enviarResposta de sempre, sem
// NENHUMA mudança de comportamento (mesmo objeto msg de verdade do
// whatsapp-web.js). Pro Instagram, manda pela Graph API; mídia (regra com
// media_path) ainda não é suportada nesse canal nessa 1ª versão — só pula o
// envio da mídia (loga, não quebra o resto do fluxo). "whatsapp_pool" é
// mensagem que chegou por um número de disparo — responde pelo principal.
async function enviarRespostaCanal(canal, msg, telefoneReal, conteudo, opcoes = {}) {
    if (canal === 'whatsapp_pool') return enviarRespostaPeloClientePrincipal(telefoneReal, conteudo, opcoes);

    // WhatsApp Web recheca isso depois do Delay configurado (enviarResposta /
    // enviarRespostaPeloClientePrincipal). API Oficial e Instagram não tinham
    // esse atraso: a resposta saía assim que a IA terminava (poucos segundos) e
    // ficava óbvio que era robô. Agora seguem o MESMO Delay de Configurações →
    // Comportamento do Robô + o tempo de "digitação" proporcional ao texto, e
    // só depois rechecam se a conversa continua com o robô.
    if (canal === 'whatsapp_cloud' || canal === 'instagram') {
        if (typeof conteudo === 'string') {
            const delayConfigurado = await obterDelayRespostaConfigurado();
            if (delayConfigurado > 0) await delay(delayConfigurado * 1000);
            await delay(calcularDelayDigitacao(conteudo));
        }
        const motivoCancelar = await motivoCancelarRespostaAutomatica(telefoneReal);
        if (motivoCancelar) {
            console.log(`⏸️ Envio cancelado — conversa com ${telefoneReal} ${motivoCancelar} enquanto o robô preparava a resposta.`);
            return null;
        }
    }

    if (canal === 'whatsapp_cloud') {
        if (typeof conteudo !== 'string') {
            console.log(`ℹ️ WhatsApp Business API (${telefoneReal}): mídia em resposta automática ainda não é suportada nesse canal — envio pulado.`);
            return null;
        }
        try {
            const configWhatsappCloud = await obterConfigWhatsappCloudPara(telefoneReal);
            const resultado = await enviarMensagemWhatsappCloud(telefoneReal, conteudo, configWhatsappCloud);
            console.log('✅ Resposta entregue via WhatsApp Business API.');
            return { id: { _serialized: resultado?.messages?.[0]?.id || null } };
        } catch (e) {
            console.error(`❌ Erro ao enviar pelo WhatsApp Business API (${telefoneReal}):`, e.message);
            return null;
        }
    }

    if (canal !== 'instagram') return enviarResposta(msg, conteudo, opcoes);

    if (typeof conteudo !== 'string') {
        console.log(`ℹ️ Instagram (${telefoneReal}): mídia em resposta automática ainda não é suportada nesse canal — envio pulado.`);
        return null;
    }
    try {
        const { pageAccessToken } = await obterConfigInstagram();
        const resultado = await enviarMensagemInstagram(telefoneReal, conteudo, pageAccessToken);
        console.log('✅ Resposta entregue via Instagram.');
        // Formato mínimo compatível com o "sent" que os call sites esperam
        // (só leem sent.id?._serialized) — a Graph API devolve
        // { recipient_id, message_id }, sem _serialized de verdade.
        return { id: { _serialized: resultado?.message_id || null } };
    } catch (e) {
        console.error(`❌ Erro ao enviar pelo Instagram (${telefoneReal}):`, e.message);
        return null;
    }
}

// Mensagem "só emoji"/reconhecimento curto (👍, "vlw", "obrigado"...) não
// precisa de IA — modelos pequenos (ex: llama-3.1-8b-instant) às vezes
// "viajam" tentando montar uma resposta elaborada pra uma entrada tão vazia
// e acabam ecoando/alucinando meta-instruções (foi o que aconteceu: o robô
// mandou pro cliente um texto tipo "vamos criar uma conversa... mensagem do
// Fulano:" — claramente vazamento do prompt interno, não uma resposta de
// verdade). Mais seguro simplesmente não chamar a IA nesses casos.
const PALAVRAS_TRIVIAIS = ['ok', 'okay', 'blz', 'vlw', 'valeu', 'obrigado', 'obrigada', 'obg', 'flw', 'tmj', 'show', 'top', 'otimo', 'ótimo', 'beleza', 'certo', 'entendi'];
function ehMensagemTrivial(texto) {
    const semEspaco = (texto || '').trim();
    if (!semEspaco) return true;
    // Faixa À-ÿ cobre as letras acentuadas do latin-1 (á, é, ç, õ...) — não
    // precisa remover acento pra checar "tem letra", só pra comparar a palavra.
    const temLetra = /[a-zA-ZÀ-ÿ]/.test(semEspaco);
    if (!temLetra) return true; // só emoji/pontuação/figurinha
    const soLetras = semEspaco.replace(/[^a-zA-ZÀ-ÿ]/g, '');
    return soLetras.length <= 12 && PALAVRAS_TRIVIAIS.includes(soLetras.toLowerCase());
}

// Segunda linha de defesa: mesmo evitando chamar a IA pra mensagens triviais
// (acima), um modelo ainda pode ocasionalmente vazar meta-instrução em vez de
// responder de verdade pro cliente. Descarta a resposta se ela parecer isso
// — melhor não mandar nada do que mandar um texto claramente quebrado/interno.
const PADRAO_VAZAMENTO_PROMPT = /vamos criar uma conversa|responder a cada mensagem dele como|mensagem do \w+:|regras e o tom de voz estabelecidos|como a consultora maria/i;
function respostaIAParecevazamento(texto) {
    return PADRAO_VAZAMENTO_PROMPT.test(texto || '');
}

// Fecha o círculo do "Protocolo de Transferência" descrito no treinamento da
// IA: lá a Consultora Maria é instruída a encerrar o atendimento com a frase
// reservada "Tenha um ótimo dia" quando o cliente confirma que não tem mais
// dúvidas e o caso vai ser encaminhado pra equipe. Antes disso era só um
// "disse que ia encaminhar" sem nenhuma ação de verdade — agora, ao detectar
// essa frase (também funciona pra regra manual, se algum dia usar o mesmo
// fechamento), a conversa é realmente movida pra "Aguardando" no painel,
// exatamente como o botão manual "Assumir Conversa" faz.
const PADRAO_ENCERRAMENTO_ATENDIMENTO = /tenha um [oó]timo dia/i;
// forcado: a IA pediu o encaminhamento com o marcador [[ENCAMINHAR_CONSULTORA]] (ex.: perguntaram da Black fora do dia 27/11).
async function encaminharParaHumanoSeEncerrou(texto, numLimpo, forcado = false) {
    if (!forcado && !PADRAO_ENCERRAMENTO_ATENDIMENTO.test(texto || '')) return;
    try {
        await db.run('INSERT OR IGNORE INTO conversas_humano (telefone) VALUES (?)', numLimpo);
        await desligarRoboNaConversa(numLimpo);
        io.emit('conversa_assumida', { telefone: numLimpo, assumida: true });
        console.log(`🙋 Conversa com ${numLimpo} encaminhada pra "Aguardando" — ${forcado ? 'a IA pediu (marcador de encaminhar para consultora)' : 'robô identificou encerramento/transferência'}.`);
    } catch (e) {
        console.error('Erro ao encaminhar conversa pra humano após encerramento:', e.message);
    }
}

// =====================================
// IA — montagem do contexto e chamada ao provedor
// =====================================
// Histórico vem do banco (tabela conversas), não de memória: antes ficava
// num Map em RAM com só as últimas 3 trocas DA PRÓPRIA IA — sumia a cada
// deploy e não via nada que consultora/automação tinha mandado (ex: aluna
// responde "minha matrícula está incorreta" a uma automação e a IA não fazia
// ideia do que era).
const IA_HISTORICO_MAX_MENSAGENS = 20;
const IA_HISTORICO_JANELA_DIAS = 7;
async function montarHistoricoConversaIA(numLimpo, textoAtualOriginal) {
    const rows = await db.all(
        `SELECT direcao, texto, tipo FROM conversas
         WHERE telefone = ? AND ts >= datetime('now', ?)
         ORDER BY ts DESC, id DESC LIMIT ?`,
        [numLimpo, `-${IA_HISTORICO_JANELA_DIAS} days`, IA_HISTORICO_MAX_MENSAGENS]
    );
    const mensagens = [];
    for (const r of rows.reverse()) {
        const conteudo = (r.texto && r.texto.trim()) || (r.tipo && r.tipo !== 'text' ? `[${r.tipo}]` : '');
        if (!conteudo) continue;
        const role = r.direcao === 'in' ? 'user' : 'assistant';
        const ultima = mensagens[mensagens.length - 1];
        // Mesma pessoa mandando várias seguidas vira uma mensagem só.
        if (ultima && ultima.role === role) ultima.content += `\n${conteudo}`;
        else mensagens.push({ role, content: conteudo });
    }
    // Garante que a mensagem que disparou essa resposta está no fim (a
    // gravação em conversas acontece antes, mas não custa conferir).
    const ultima = mensagens[mensagens.length - 1];
    if (!ultima || ultima.role !== 'user') mensagens.push({ role: 'user', content: textoAtualOriginal });
    else if (!ultima.content.includes(textoAtualOriginal)) ultima.content += `\n${textoAtualOriginal}`;
    // Claude exige começar com mensagem do usuário — conversa que começou
    // com automação/consultora ganha um marcador em vez de perder esse
    // contexto (é justamente o que a IA mais precisa ver).
    if (mensagens[0].role !== 'user') mensagens.unshift({ role: 'user', content: '(início da conversa)' });
    return mensagens;
}

// Exemplos das consultoras: além da similaridade, descarta o que não ensina
// nada ou é perigoso copiar — respostas curtas/genéricas ("só um momento",
// "atualiza a página e tenta denovo"), mensagens prontas repetidas (texto de
// automação/mensagem rápida, que vêm com nome e matrícula de OUTRO aluno) e
// qualquer coisa com número longo (matrícula, telefone, valor de outro caso).
const IA_EXEMPLO_RESPOSTA_MINIMA_UTIL = 30;
const IA_EXEMPLO_MAX_REPETICOES = 3;
function filtrarExemplosUteis(exemplos, todosExemplos) {
    const frequencia = new Map();
    for (const e of todosExemplos) {
        const chave = (e.resposta_consultora || '').slice(0, 40).toLowerCase();
        frequencia.set(chave, (frequencia.get(chave) || 0) + 1);
    }
    return exemplos.filter(e => {
        const resposta = e.resposta_consultora || '';
        if (resposta.trim().length < IA_EXEMPLO_RESPOSTA_MINIMA_UTIL) return false;
        if (/\d{4,}/.test(resposta)) return false;
        if ((frequencia.get(resposta.slice(0, 40).toLowerCase()) || 0) > IA_EXEMPLO_MAX_REPETICOES) return false;
        return true;
    });
}

// Marcador que a IA escreve no fim da resposta quando o aluno quer receber o contrato pelo WhatsApp: o sistema tira o marcador do texto e manda o link
// de assinatura do GymFit (a IA só gera texto, não tem como enviar o link sozinha).
const MARCADOR_ENVIAR_CONTRATO = '[[ENVIAR_CONTRATO]]';
const PADRAO_MARCADOR_ENVIAR_CONTRATO = /\s*\[\[\s*ENVIAR_CONTRATO\s*\]\]\s*/gi;
// Mesmo esquema para o link da Agenda de Avaliação Física (a IA promete o link; o sistema é quem manda o Agendamento+MQV).
const MARCADOR_ENVIAR_AGENDA = '[[ENVIAR_AGENDA]]';
const PADRAO_MARCADOR_ENVIAR_AGENDA = /\s*\[\[\s*ENVIAR_AGENDA\s*\]\]\s*/gi;
// A IA diz que vai passar para uma consultora: o sistema move a conversa para "Aguardando" (mesmo efeito do "Assumir Conversa"), senão a promessa
// fica no vazio. Por enquanto só a regra da Black (fora do dia 27/11) manda usar.
const MARCADOR_ENCAMINHAR_CONSULTORA = '[[ENCAMINHAR_CONSULTORA]]';
const PADRAO_MARCADOR_ENCAMINHAR_CONSULTORA = /\s*\[\[\s*ENCAMINHAR_CONSULTORA\s*\]\]\s*/gi;
// Pix de parcela em aberto: o aluno pede a chave/o Pix por conta própria ("qual é a chave pix?"). Antes a IA não tinha como mandar e respondia "não
// tenho a chave aqui comigo" (caso real 28/11/2026: o aluno pediu 3 vezes à noite e só recebeu o Pix da equipe na manhã seguinte). Com o marcador, o
// sistema inicia o mesmo fluxo do "link de pagamento": confirma nome e matrícula e, no "sim", gera o Pix no GymFit.
const MARCADOR_ENVIAR_PIX = '[[ENVIAR_PIX]]';
const PADRAO_MARCADOR_ENVIAR_PIX = /\s*\[\[\s*ENVIAR_PIX\s*\]\]\s*/gi;
// A IA promete que "uma consultora vai conferir" algo: a conversa entra na aba Pendente do Bate Papo (a equipe vê o que ficou para resolver) e o robô
// CONTINUA atendendo. Antes a promessa ficava no vazio (caso real 28/11/2026: "a consultora vai conferir o nome da sua mãe no contrato", 4 vezes, sem
// ninguém ser avisado). Diferente do [[ENCAMINHAR_CONSULTORA]], que tira o robô da conversa.
const MARCADOR_MARCAR_PENDENTE = '[[MARCAR_PENDENTE]]';
const PADRAO_MARCADOR_MARCAR_PENDENTE = /\s*\[\[\s*MARCAR_PENDENTE\s*\]\]\s*/gi;
async function marcarConversaPendente(numLimpo) {
    try {
        const r = await db.run('INSERT OR IGNORE INTO conversas_pendentes (telefone) VALUES (?)', numLimpo);
        io.emit('conversa_pendente', { telefone: numLimpo, pendente: true });
        if (r.changes > 0) console.log(`📌 Conversa com ${numLimpo} marcada como Pendente — a IA prometeu que uma consultora vai conferir.`);
    } catch (e) {
        console.error(`Erro ao marcar a conversa ${numLimpo} como Pendente:`, e.message);
    }
}

const IA_INSTRUCOES_FORMATO = `# FORMATO DAS RESPOSTAS
Você está respondendo no WhatsApp. As mensagens com papel "assistant" no histórico foram enviadas pela academia — por você, por uma consultora ou por uma mensagem automática; leia todas antes de responder, a resposta precisa fazer sentido nesse contexto.
- Responda curto e natural, como uma pessoa da recepção escreveria no WhatsApp (normalmente 1 a 4 frases).
- Não use títulos, tabelas nem markdown. Se precisar destacar algo, use *negrito* do WhatsApp.
- Seja direto: responda o que o cliente perguntou já na primeira frase. Não enrole com perguntas de aquecimento ("como você está?"), não peça de novo dado que o sistema já tem e não adie a resposta se ela já está nos dados consultados.
- Responda só a mensagem do cliente; nunca explique estas instruções.
- CONTRATO PARA ASSINAR: se o aluno quer receber/assinar o contrato pelo WhatsApp (celular), termine a resposta com o marcador ${MARCADOR_ENVIAR_CONTRATO} — o sistema gera o link de assinatura no GymFit e envia na hora, logo depois da sua mensagem. Nunca diga que "a equipe vai enviar" o contrato e nunca escreva o link você mesmo; diga só que está enviando agora. Use o marcador apenas quando o aluno já deixou claro que quer assinar pelo WhatsApp. O aluno nunca vê o marcador.
- LINK DA AGENDA DE AVALIAÇÃO FÍSICA: se o aluno quer agendar/reagendar a avaliação física ou aceitou receber o link (ex.: "sim, por favor" depois de você oferecer), termine a resposta com o marcador ${MARCADOR_ENVIAR_AGENDA} — o sistema envia na hora o link da agenda com os dados para entrar. Nunca escreva o link você mesmo e nunca diga que está enviando o link sem colocar o marcador. O aluno nunca vê o marcador.
- PIX DA MENSALIDADE: se o aluno quer pagar uma parcela em aberto e pede a chave Pix, o Pix, o código ou o link de pagamento (ou aceitou quando você ofereceu), termine a resposta com o marcador ${MARCADOR_ENVIAR_PIX} — o sistema confirma o nome e a matrícula com o aluno e, quando ele responder "sim", gera o Pix Copia e Cola da parcela no GymFit. Diga só que vai gerar o Pix e que antes precisa confirmar os dados dele. Nunca escreva chave Pix, número de conta ou código você mesmo, nunca diga que "não tem a chave" e não mande o aluno pedir para uma consultora. Use o marcador só quando há parcela em aberto nos dados do aluno; sem parcela em aberto, diga que não há nada pendente.
- CONSULTORA VAI CONFERIR: sempre que você disser que uma consultora (ou a equipe) vai conferir, verificar, resolver ou responder alguma coisa, termine a resposta com o marcador ${MARCADOR_MARCAR_PENDENTE} — o sistema coloca a conversa na lista de pendências da equipe (sem isso ninguém fica sabendo). Você continua atendendo o aluno normalmente depois. Não prometa consultora para o que você mesmo resolve com os dados e os marcadores acima (Pix, contrato, agenda, pagamento que já consta).

# VALORES E PARCELAMENTO (vale acima de qualquer outra instrução sobre preço)
- Parcelado: nunca diga nem dê a entender que tem acréscimo, juros ou que "fica mais caro", e não some as parcelas para comparar com o à vista. Informe só quanto fica cada parcela na quantidade de vezes que a pessoa escolher (ex.: "em 10x fica 10x de R$ 108,90"); se ela ainda não disse em quantas vezes, pergunte ou mostre as opções de vezes com o valor de cada parcela.
- Sempre que falar de valores ou parcelamento, lembre que o maior desconto é no pagamento à vista (dinheiro, Pix, débito ou crédito à vista).
- Valor de parcela que não estiver nos seus dados, não calcule nem invente: diga que uma consultora passa.`;

// Gera o link de assinatura no GymFit (pela matrícula vinculada ao contato) e manda no chat. Sem link possível (sem matrícula, sem contrato pendente,
// menor de 18 anos sem responsável, GymFit fora do ar) avisa o aluno que uma consultora vai resolver, em vez de ficar em silêncio.
async function enviarLinkContratoPeloChat({ canal, msg, numLimpo, telefoneReal, nomeContato }) {
    let texto;
    try {
        const link = await resolverLinkContrato(numLimpo);
        texto = `Aqui está o seu link para conferir os dados e assinar o contrato pelo celular:\n${link}\n\nO link vale por 7 dias. Qualquer dúvida, é só me chamar! 😉`;
        console.log(`✍️ Contrato enviado pelo chat para ${numLimpo} (pedido do aluno, via IA).`);
    } catch (e) {
        console.error(`❌ Link de contrato pedido pelo aluno ${numLimpo} não saiu: ${e.message}`);
        texto = 'Não consegui gerar o link do contrato por aqui agora. Já deixei avisado para uma consultora te enviar o quanto antes, tá? 🙏';
    }
    const sent = await enviarRespostaCanal(canal, msg, telefoneReal, texto);
    if (sent) await registrarMensagemEnviada(telefoneReal, texto, nomeContato, idSerializado(sent), false, 'text', null, canal);
}

// A IA prometeu o link da agenda (marcador [[ENVIAR_AGENDA]]): manda o Agendamento+MQV pelo mesmo fluxo do interesse em avaliação.
// Se não der (sem matrícula, aluno fora do GymFit, Agenda fora do ar), avisa o aluno em vez de deixar a promessa no vazio.
async function enviarLinkAgendaPeloChat({ canal, msg, numLimpo, telefoneReal, nomeContato }) {
    if (await tratarInteresseAvaliacaoFisica({ msg, numLimpo, texto: '', telefoneReal, nomeContato, canal, forcado: true })) {
        console.log(`📅 Link da agenda enviado pelo chat para ${numLimpo} (pedido do aluno, via IA).`);
        return;
    }
    console.error(`❌ Link da agenda pedido pelo aluno ${numLimpo} não saiu (ver a linha "Interesse em avaliação" acima).`);
    const texto = 'Não consegui gerar o link da agenda por aqui agora. Já deixei avisado para uma consultora te enviar o quanto antes, tá? 🙏';
    const sent = await enviarRespostaCanal(canal, msg, telefoneReal, texto);
    if (sent) await registrarMensagemEnviada(telefoneReal, texto, nomeContato, idSerializado(sent), false, 'text', null, canal);
}

// ---- Consulta de contrato (Pacto) pela IA ----
// Quando o aluno pergunta até quando vai o contrato, férias etc., a IA recebe os
// dados REAIS do contrato dele, consultados no GymFit na hora (só os dados do
// próprio número que está conversando — a matrícula vem do vínculo do contato).
// Só consulta se a mensagem parecer pergunta de contrato: evita consulta à toa a cada mensagem do aluno.
const IA_CONTRATO_REGEX = /contrat|vencimento|venc[ei]|at[ée] quando|f[ée]rias|ferias|carência|carencia|renov|trancar|trancamento|meu plano|quando acaba|quando termina|dias (de|que) (f[ée]rias|bônus|bonus)/i;
const IA_CONTRATO_CACHE_MS = 10 * 60 * 1000;
const iaContratoCache = new Map(); // matricula -> { em, texto }
const fmtDataContrato = (ms) => ms ? moment.tz(ms, 'America/Sao_Paulo').format('DD/MM/YYYY') : '?';

async function montarContextoContratoIA(numLimpo, textoMensagem) {
    if (!IA_CONTRATO_REGEX.test(textoMensagem || '')) return null;
    try {
        const matricula = await resolverMatriculaContato(numLimpo);
        if (!matricula) return null;
        const emCache = iaContratoCache.get(matricula);
        if (emCache && Date.now() - emCache.em < IA_CONTRATO_CACHE_MS) return emCache.texto;

        const agora = Date.now();
        const contratos = (await obterContratosPorMatricula(matricula)).filter(c => c.situacao === 'AT');
        if (contratos.length === 0) {
            const texto = '# CONTRATO DO ALUNO (consultado agora no GymFit)\nNenhum contrato ativo encontrado para este aluno. Não invente datas; diga que uma consultora vai conferir.';
            iaContratoCache.set(matricula, { em: agora, texto });
            return texto;
        }
        // Contrato em vigor hoje; renovações futuras (tipo RN) estendem o fim.
        const emVigor = contratos.find(c => c.vigenciaDe <= agora && agora <= c.vigenciaAteAjustada)
            || contratos.sort((a, b) => (b.vigenciaDe || 0) - (a.vigenciaDe || 0))[0];
        const fimTotal = Math.max(...contratos.map(c => c.vigenciaAteAjustada || 0));
        const renovacoes = contratos.filter(c => c !== emVigor && c.vigenciaDe > agora);

        const operacoes = await obterOperacoesContrato(emVigor.codigo);
        const detalhe = await obterDetalheContrato(emVigor.codigo);
        const carencia = detalhe?.contratoDuracao?.carencia ?? null;

        const ehFerias = (o) => /f[ée]rias|car[eê]ncia/i.test(`${o.tipoOperacaoApresentar || ''} ${o.tipoOperacao || ''}`);
        const ferias = operacoes.filter(ehFerias);
        const diasFeriasUsados = ferias.reduce((s, o) => s + (o.diasOperacao || o.nrDiasOperacao || 0), 0);
        const outras = operacoes.filter(o => !ehFerias(o));

        const linhas = ['# CONTRATO DO ALUNO (consultado agora no GymFit — fonte oficial)',
            `Plano: ${emVigor.descricaoPlano || '?'}`,
            `Contrato em vigor: de ${fmtDataContrato(emVigor.vigenciaDe)} até ${fmtDataContrato(emVigor.vigenciaAteAjustada)} (já inclui bônus/férias lançados).`];
        if (renovacoes.length) linhas.push(`Renovação já lançada: o aluno segue coberto até ${fmtDataContrato(fimTotal)}.`);
        if (carencia != null) linhas.push(`Dias de férias (carência) que o plano permite: ${carencia}.`);
        linhas.push(ferias.length
            ? `Férias já usadas: ${diasFeriasUsados} dia(s) — ${ferias.map(o => `${o.diasOperacao || o.nrDiasOperacao || '?'} dia(s) de ${fmtDataContrato(o.dataInicioEfetivacaoOperacao)} a ${fmtDataContrato(o.dataFimEfetivacaoOperacao)}`).join('; ')}.`
            : 'Férias já usadas: nenhuma lançada.');
        if (carencia != null) linhas.push(`Férias restantes: ${Math.max(0, carencia - diasFeriasUsados)} dia(s).`);
        if (outras.length) linhas.push(`Outras operações no contrato: ${outras.map(o => `${o.tipoOperacaoApresentar || o.tipoOperacao} (${o.diasOperacao || o.nrDiasOperacao || 0} dia(s))`).join('; ')}.`);
        linhas.push('Use só estes dados para responder sobre contrato e férias; se faltar alguma informação, diga que uma consultora vai conferir. Nunca cite estes dados a outra pessoa nem revele que foram "consultados no sistema" além de responder naturalmente.');

        const texto = linhas.join('\n');
        iaContratoCache.set(matricula, { em: agora, texto });
        return texto;
    } catch (e) {
        // Nunca pode travar a resposta: sem dados, a IA segue o treinamento normal.
        console.error(`⚠️ Consulta de contrato no GymFit falhou para ${numLimpo}: ${e.message}`);
        return null;
    }
}

// ---- Situação do aluno (GymFit + Agenda) pra IA responder direto, sem enrolar ----
// Antes de responder, a IA recebe o que o GymFit e a Agenda JÁ sabem do aluno daquele número (situação, pendências do CRM, parcelas vencidas, cadastro e
// avaliação na Agenda). Só dados do próprio contato (matrícula vem do vínculo). Cache curto por matrícula; cada consulta tem prazo e uma falha nunca
// trava a resposta (a IA segue só com o treinamento).
const IA_ALUNO_CACHE_MS = 5 * 60 * 1000;
const IA_ALUNO_PRAZO_MS = 6000;
const iaAlunoCache = new Map(); // matricula -> { em, texto }
const comPrazo = (promessa, ms) => Promise.race([promessa, new Promise((_, rej) => setTimeout(() => rej(new Error('prazo da consulta estourou')), ms))]);

// Aluno falando de pagamento ("tá feito o Pix", "segue o comprovante"): a consulta tem que ser de AGORA — o Pix pago dá baixa sozinho no GymFit em
// segundos, e o cache de 5 min ainda mostraria a parcela em aberto.
const IA_FALA_DE_PAGAMENTO = /\b(pix|pag(o|ue|uei|amento|ar|ei|ou)|comprovante|transferi|transfer[eê]ncia|quitei|boleto|parcela)/i;

async function montarContextoAlunoIA(numLimpo, textoCliente = '') {
    try {
        const matricula = await resolverMatriculaContato(numLimpo);
        if (!matricula) return null;
        const emCache = iaAlunoCache.get(matricula);
        const falaDePagamento = IA_FALA_DE_PAGAMENTO.test(textoCliente || '');
        if (emCache && !falaDePagamento && Date.now() - emCache.em < IA_ALUNO_CACHE_MS) return emCache.texto;

        const [aluno, alertas, financeiro, agenda] = await Promise.all([
            comPrazo(buscarAlunoPorMatricula(matricula), IA_ALUNO_PRAZO_MS).catch(() => null),
            comPrazo(obterAlertasCrm(matricula), IA_ALUNO_PRAZO_MS).catch(() => null),
            comPrazo(obterSituacaoFinanceira(matricula), IA_ALUNO_PRAZO_MS).catch(() => null),
            comPrazo(consultarAlunoNaAgenda(matricula), IA_ALUNO_PRAZO_MS).catch(() => null),
        ]);
        const parcelas = financeiro?.abertas || null;
        if (!aluno && !alertas && !parcelas && !agenda) return null; // nada respondeu: não finge saber

        const linhas = ['# O QUE OS SISTEMAS JÁ SABEM DESTE ALUNO (consultado agora no GymFit e na Agenda — fonte oficial)'];
        if (aluno) linhas.push(`Aluno: ${aluno.pessoa?.nome || '?'} — matrícula ${matriculaParaAluno(aluno.matricula)} — situação no GymFit: ${aluno.situacao?.descricao || '?'}.`);
        if (alertas) linhas.push(alertas.length
            ? `Pendências abertas da equipe (esteiras do CRM): ${alertas.map(a => `${a.esteira}${a.fase ? ` (${a.fase})` : ''}`).join('; ')}.`
            : 'Pendências abertas da equipe no CRM: nenhuma.');
        if (parcelas) {
            const reais = (v) => `R$ ${v.toFixed(2).replace('.', ',')}`;
            const vencidas = parcelas.filter(p => p.vencida);
            linhas.push(vencidas.length
                ? `Parcelas vencidas em aberto: ${vencidas.length}, total ${reais(vencidas.reduce((s, p) => s + p.valor, 0))} (a mais antiga venceu em ${vencidas.sort((a, b) => a.dataVencimentoDt - b.dataVencimentoDt)[0].dataVencimento}).`
                : 'Parcelas vencidas em aberto: nenhuma.');
            const aVencer = parcelas.filter(p => !p.vencida).sort((a, b) => a.dataVencimentoDt - b.dataVencimentoDt);
            linhas.push(aVencer.length
                ? `Parcelas a vencer (ainda não pagas): ${aVencer.slice(0, 3).map(p => `${reais(p.valor)} vence ${p.dataVencimento}`).join('; ')}${aVencer.length > 3 ? ` (+${aVencer.length - 3})` : ''}.`
                : 'Parcelas a vencer: nenhuma.');
            const pagas = financeiro.pagasRecentes;
            if (pagas) linhas.push(pagas.length
                ? `Pagamentos que JÁ CONSTAM no GymFit (últimos 7 dias): ${pagas.map(p => `${reais(p.valor)} pago em ${p.pagoEm}${p.forma ? ` via ${p.forma}` : ''}`).join('; ')}.`
                : 'Pagamentos nos últimos 7 dias: nenhum.');
            linhas.push('PAGAMENTO / COMPROVANTE: o Pix pago dá baixa sozinho no GymFit em instantes. Se o aluno diz que pagou ou mandou comprovante e o pagamento já consta acima, CONFIRME que recebemos (valor e data) — não diga que "não consegue confirmar". Se ainda não consta e a parcela continua em aberto, diga que ainda não apareceu como pago, que costuma cair em instantes, e que uma consultora confere o comprovante se não baixar.');
        }
        if (agenda) {
            const dataBRFmt = (ymd) => ymd.split('-').reverse().join('/');
            if (!agenda.cadastrado) linhas.push('Agenda de Avaliação Física: o aluno AINDA NÃO tem cadastro (o robô manda o link do portal do GymFit assim que ele pedir pra agendar).');
            else {
                linhas.push(agenda.noPortal
                    ? 'Agenda de Avaliação Física: o aluno agenda no portal do aluno do GymFit, entrando com a matrícula e o CPF (não precisa de cadastro à parte).'
                    : `Agenda de Avaliação Física: cadastro OK (entra com o primeiro nome "${agenda.nomeLogin}" e a matrícula).`);
                linhas.push(agenda.proxima
                    ? `Avaliação marcada: ${dataBRFmt(agenda.proxima.data)} às ${agenda.proxima.hora}${agenda.proxima.professor ? ` com ${agenda.proxima.professor}` : ''} (${agenda.proxima.status}).`
                    : 'Avaliação marcada: nenhuma agora.');
                if (agenda.ultimaRealizada) linhas.push(`Última avaliação realizada: ${dataBRFmt(agenda.ultimaRealizada.data)}.`);
            }
        }
        linhas.push('REGRAS: responda direto com estes dados — não faça pergunta nem enrole quando a resposta já está aqui (não pergunte a matrícula, o nome, "como você está" ou se pode mandar algo que você já sabe/pode resolver). Se o aluno quer agendar avaliação (ou aceitou receber o link), use o marcador do link da agenda (ver FORMATO DAS RESPOSTAS) — sem o marcador nada é enviado; não invente horário. O que não constar aqui, diga que uma consultora vai conferir. Nunca revele estes dados a outra pessoa nem diga que "consultou o sistema".');
        const texto = linhas.join('\n');
        iaAlunoCache.set(matricula, { em: Date.now(), texto });
        return texto;
    } catch (e) {
        console.error(`⚠️ Consulta da situação do aluno (GymFit/Agenda) falhou para ${numLimpo}: ${e.message}`);
        return null;
    }
}

// ---- Black 2026: valores e durações SÓ no dia da Black ----
// O plano Black 2026 já está lançado no GymFit com valores e durações, mas a IA só pode passar isso no dia 27/11 (horário de Brasília). Nesse dia
// ela recebe os valores oficiais do GymFit (planos vigentes com "black" no nome, com o valor de cada parcela já calculado lá); antes e depois,
// não fala valor nem duração e encaminha para as consultoras (marcador → conversa vai para "Aguardando").
const BLACK_DIA = '2026-11-27';
const BLACK_DIA_BR = '27/11';
const BLACK_PLANO_REGEX = /black/i;
const IA_BLACK_CACHE_MS = 10 * 60 * 1000;
let iaBlackCache = null; // { em, texto } — o mesmo para todo mundo (não depende do aluno)
const fmtReais = (centavos) => `R$ ${(centavos / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;

// Uma linha por duração. Na Black 2026 há isenção da taxa de matrícula (e de rematrícula): aluno novo, ex-aluno e renovação pagam a mesma
// parcela — a sem taxa (parcela_centavos), mesmo que o plano no GymFit tenha taxa cadastrada.
function descreverPlanoBlackIA(p) {
    const linhas = [`*${p.plano}* — ${p.meses} ${p.meses === 1 ? 'mês' : 'meses'}: ${fmtReais(p.mensal_centavos)} por mês.`];
    const parcelamentos = p.parcelamentos || [];
    if (!parcelamentos.length) {
        linhas.push('  Formas de parcelamento: não cadastradas — se perguntarem de parcelas, diga que uma consultora passa.');
        return linhas.join('\n');
    }
    const opcoes = parcelamentos.map(o => o.vezes === 1 ? `à vista ${fmtReais(o.parcela_centavos)}` : `${o.vezes}x de ${fmtReais(o.parcela_centavos)}`).join(' · ');
    linhas.push(`  Para todos (sem taxa de matrícula): ${opcoes}`);
    return linhas.join('\n');
}
const BLACK_ISENCAO_TAXA = 'Na Black 2026 tem ISENÇÃO DA TAXA DE MATRÍCULA: quem fechar o plano Black não paga taxa de matrícula (nem de rematrícula, para ex-aluno voltando). Pode e deve contar isso quando falarem da Black.';

async function montarContextoBlackIA() {
    const hoje = moment.tz('America/Sao_Paulo').format('YYYY-MM-DD');
    const encaminhar = `diga que vai passar para uma consultora, que ela já te atende, e termine a resposta com o marcador ${MARCADOR_ENCAMINHAR_CONSULTORA} (o sistema passa a conversa para as consultoras; o cliente nunca vê o marcador)`;
    if (hoje !== BLACK_DIA) {
        const quando = hoje < BLACK_DIA ? `A nossa Black é no dia ${BLACK_DIA_BR}` : `A nossa Black foi no dia ${BLACK_DIA_BR} e já encerrou`;
        const isencao = hoje < BLACK_DIA ? `\n${BLACK_ISENCAO_TAXA} (Isso você já pode contar; só valores e durações que não.)` : '';
        return `# BLACK 2026\n${quando}. Hoje você NÃO pode informar valores, durações, parcelas nem descontos do plano Black 2026 — nem estimativa, nem "a partir de". Se perguntarem sobre a Black, Black Friday ou o plano Black 2026, ${encaminhar}.${isencao}`;
    }
    if (iaBlackCache && Date.now() - iaBlackCache.em < IA_BLACK_CACHE_MS) return iaBlackCache.texto;
    let planos = null;
    try {
        planos = (await comPrazo(obterPlanosVigentes(), IA_ALUNO_PRAZO_MS)).filter(p => BLACK_PLANO_REGEX.test(p.plano || ''));
    } catch (e) {
        console.error(`⚠️ Black: consulta dos planos no GymFit falhou: ${e.message}`);
    }
    if (!planos || !planos.length) {
        if (planos) console.error('⚠️ Black: nenhum plano vigente com "black" no nome no GymFit hoje.');
        // Sem cache: tenta de novo na próxima mensagem.
        return `# BLACK 2026 — HOJE (${BLACK_DIA_BR}) É O DIA DA NOSSA BLACK\n${BLACK_ISENCAO_TAXA}\nNão consegui os valores do plano Black 2026 agora: não informe valores nem durações. Se perguntarem sobre a Black, ${encaminhar}.`;
    }
    const texto = [`# BLACK 2026 — HOJE (${BLACK_DIA_BR}) É O DIA DA NOSSA BLACK`,
        'Hoje você PODE informar os valores e as durações do plano Black 2026 — quando perguntarem sobre a Black, planos ou valores. Isto vale acima do treinamento e da campanha do mês (inclusive onde mandam encaminhar pergunta de valor). Valores oficiais do GymFit, consultados agora:',
        ...planos.map(descreverPlanoBlackIA),
        BLACK_ISENCAO_TAXA,
        'Use só estas durações, valores e vezes — não invente outras opções nem descontos. As parcelas acima já são as finais, sem taxa nenhuma, iguais para aluno novo, ex-aluno e renovação.'].join('\n');
    iaBlackCache = { em: Date.now(), texto };
    return texto;
}

const MODELOS_ANTHROPIC_COM_EFFORT =['claude-opus-5-5', 'claude-sonnet-5-5'];

// Chave da Anthropic: variável de ambiente do Railway tem prioridade (fica
// fora do banco); senão a salva na tela Inteligência Artificial.
async function obterChaveAnthropic(config) {
    return process.env.ANTHROPIC_API_KEY || config.anthropic_api_key || null;
}

async function chamarClaude({ apiKey, modelo, systemFixo, systemDinamico, mensagens }) {
    // Chave de usuário (sk-ant-usr-...) não é presa a um workspace — a
    // Anthropic exige o header com o ID do workspace (wrkspc_...) em toda
    // chamada. Chave de workspace normal (sk-ant-api03-...) não precisa.
    const workspaceId = process.env.ANTHROPIC_WORKSPACE_ID;
    const client = new Anthropic({ apiKey, ...(workspaceId && { defaultHeaders: { 'anthropic-workspace-id': workspaceId } }) });
    const parametros = {
        model: modelo,
        max_tokens: 4000,
        system: [
            // Treinamento + campanha + formato: igual em toda chamada, fica em
            // cache na Anthropic (leitura de cache custa ~10% do preço normal).
            { type: 'text', text: systemFixo, cache_control: { type: 'ephemeral' } },
            ...(systemDinamico ? [{ type: 'text', text: systemDinamico }] : []),
        ],
        messages: mensagens,
    };
    const temEffort = MODELOS_ANTHROPIC_COM_EFFORT.includes(modelo);
    // Atendimento de chat não precisa de raciocínio longo — effort baixo
    // responde mais rápido e gasta menos.
    if (temEffort) parametros.output_config = { effort: 'low' };

    let resposta;
    try {
        // Se o filtro de segurança do modelo recusar a mensagem, a própria
        // Anthropic tenta de novo em outro modelo em vez de devolver recusa.
        resposta = temEffort
            ? await client.beta.messages.create({ ...parametros, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
            : await client.messages.create(parametros);
    } catch (e) {
        if (!(temEffort && e instanceof Anthropic.BadRequestError)) throw e;
        console.error(`⚠️ Claude recusou a requisição com fallback (${e.message}) — tentando sem fallback.`);
        resposta = await client.messages.create(parametros);
    }

    if (resposta.stop_reason === 'refusal') {
        console.error(`🧨 Claude recusou responder (categoria: ${resposta.stop_details?.category || '?'}) — nada enviado.`);
        return { texto: null, uso: resposta.usage };
    }
    const texto = resposta.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
    return { texto, uso: resposta.usage };
}

async function chamarOpenAICompativel({ provider, apiKey, modelo, systemFixo, systemDinamico, mensagens }) {
    const openai = new OpenAI({
        apiKey,
        ...(provider === 'groq' && { baseURL: 'https://api.groq.com/openai/v1' })
    });
    const system = systemDinamico ? `${systemFixo}\n\n${systemDinamico}` : systemFixo;
    const completion = await openai.chat.completions.create({
        messages: [{ role: 'system', content: system }, ...mensagens],
        model: modelo,
        max_tokens: 600,
    });
    return { texto: (completion.choices[0].message.content || '').trim(), uso: completion.usage };
}

// Fluxo normal do robô: fluxo de cadastro/Pacto, regras de palavra-chave, e IA
// como fallback. Extraído do handler de 'message' pra poder ser chamado tanto
// na hora (modo robô) quanto adiado (rede de segurança de horário, ver
// agendarFallbackHumano) sem duplicar a lógica.
// =====================================
// ATUALIZAÇÃO DO RESPONSÁVEL (aluno menor) — a resposta do responsável vira cadastro no GymFit
// =====================================
// A mensagem "Atualização do Responsável" pede o nome completo e o CPF do responsável legal. Quando o contato responde (nome e CPF na mesma mensagem ou
// em duas), o Chatboot grava no GymFit (POST .../alunos/:matricula/responsavel) e o aluno sai da esteira "Cadastro do responsável" sozinho. Só age
// quando a nossa última mensagem pra esse contato foi o pedido do responsável (ou há uma resposta pela metade nas últimas 24h): qualquer outra conversa
// segue o fluxo normal. O CPF é conferido (dígitos verificadores) antes de gravar; o GymFit confere de novo.
const PADRAO_PEDIDO_RESPONSAVEL = /nome completo do respons[aá]vel/i;
const PADRAO_CPF_NO_TEXTO = /\d{3}[.\s]?\d{3}[.\s]?\d{3}[-.\s]?\d{2}/;
function cpfValidoBR(cpf) {
    const d = String(cpf || '').replace(/\D/g, '');
    if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return false;
    for (const tam of [9, 10]) {
        let soma = 0;
        for (let i = 0; i < tam; i++) soma += Number(d[i]) * (tam + 1 - i);
        if (((soma * 10) % 11) % 10 !== Number(d[tam])) return false;
    }
    return true;
}
const PARTICULAS_NOME = new Set(['de', 'da', 'do', 'dos', 'das', 'e']);
function formatarNomePessoa(nome) {
    return nome.toLowerCase().split(' ').map((p, i) => (i > 0 && PARTICULAS_NOME.has(p)) ? p : p.charAt(0).toUpperCase() + p.slice(1)).join(' ');
}
// Tira nome e CPF de uma resposta livre ("Maria da Silva 529.982.247-25", "Nome: Maria... CPF: ..."). Nome só vale com 2+ palavras.
function extrairResponsavelDoTexto(texto) {
    const achouCpf = (texto || '').match(PADRAO_CPF_NO_TEXTO);
    const cpf = achouCpf ? achouCpf[0].replace(/\D/g, '') : null;
    const resto = (texto || '').replace(PADRAO_CPF_NO_TEXTO, ' ')
        .replace(/nome completo|nome do respons[aá]vel|cpf do respons[aá]vel|respons[aá]vel|meu nome [ée]|me chamo|\bnome\b|\bcpf\b/gi, ' ')
        .replace(/[^A-Za-zÀ-ÿ' ]/g, ' ').replace(/\s+/g, ' ').trim();
    // Tira palavras soltas de moldura ("o nome é ... e o") nas pontas e rejeita o que tem cara de conversa (saudação, pergunta) em vez de nome.
    let palavras = resto.split(' ').filter(Boolean);
    while (palavras.length && PALAVRAS_MOLDURA_NOME.has(palavras[0].toLowerCase())) palavras.shift();
    while (palavras.length && PALAVRAS_MOLDURA_NOME.has(palavras[palavras.length - 1].toLowerCase())) palavras.pop();
    const pareceConversa = /\?/.test(texto || '') || palavras.some(p => PALAVRAS_DE_CONVERSA.has(p.toLowerCase()));
    const nomeFinal = palavras.join(' ');
    const nome = !pareceConversa && palavras.length >= 2 && nomeFinal.length >= 5 && palavras.length <= 8 ? formatarNomePessoa(nomeFinal) : null;
    return { nome, cpf };
}
const PALAVRAS_MOLDURA_NOME = new Set(['o', 'a', 'é', 'e', 'meu', 'minha', 'sou', 'é', 'eh', 'foi', 'segue', 'abaixo']);
const PALAVRAS_DE_CONVERSA = new Set(['oi', 'ola', 'olá', 'bom', 'boa', 'dia', 'tarde', 'noite', 'obrigado', 'obrigada', 'sim', 'nao', 'não', 'quanto', 'qual', 'quais', 'como',
    'quando', 'plano', 'planos', 'valor', 'preço', 'preco', 'pode', 'quero', 'tudo', 'bem', 'ok', 'ta', 'tá', 'aluno', 'aluna', 'filho', 'filha', 'matricula', 'matrícula']);

async function tratarRespostaResponsavel({ numLimpo, texto, nomeContato }) {
    try {
        await db.run(`CREATE TABLE IF NOT EXISTS responsavel_pendente (telefone TEXT PRIMARY KEY, nome TEXT, cpf TEXT, atualizado_em TEXT NOT NULL)`);
        const limite24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
        const pendente = await db.get('SELECT * FROM responsavel_pendente WHERE telefone = ? AND atualizado_em >= ?', [numLimpo, limite24h]);
        const ultimaSaida = await db.get(`SELECT texto FROM conversas WHERE telefone = ? AND direcao = 'out' AND ts >= ? ORDER BY ts DESC, id DESC LIMIT 1`,
            [numLimpo, new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString()]);
        const contexto = !!pendente || PADRAO_PEDIDO_RESPONSAVEL.test(ultimaSaida?.texto || '');
        if (!contexto) return false;

        const { nome: nomeMsg, cpf: cpfMsg } = extrairResponsavelDoTexto(texto);
        if (cpfMsg && !cpfValidoBR(cpfMsg)) {
            await responderResponsavel(numLimpo, nomeContato, 'O CPF que você enviou não parece válido. Pode conferir os números e mandar de novo, por favor? 🙏');
            return true;
        }
        const nome = nomeMsg || pendente?.nome || null;
        const cpf = cpfMsg || pendente?.cpf || null;
        if (!nome && !cpf) return false; // não é a resposta (ex: uma pergunta) — segue o fluxo normal
        if (!nome || !cpf) {
            await db.run('INSERT OR REPLACE INTO responsavel_pendente (telefone, nome, cpf, atualizado_em) VALUES (?, ?, ?, ?)', [numLimpo, nome, cpf, new Date().toISOString()]);
            await responderResponsavel(numLimpo, nomeContato, !cpf
                ? 'Obrigado! Agora só falta o *CPF do responsável*. Pode enviar?'
                : 'Obrigado! Agora só falta o *nome completo do responsável*. Pode enviar?');
            return true;
        }

        const matricula = await resolverMatriculaContato(numLimpo);
        if (!matricula) { console.log(`ℹ️ Responsável (${numLimpo}): contato sem matrícula vinculada — segue o fluxo normal.`); return false; }
        try {
            await atualizarResponsavelAluno(matricula, { nome, cpf });
        } catch (e) {
            if (e instanceof GymfitErroDefinitivo && e.status === 400) {
                await db.run('DELETE FROM responsavel_pendente WHERE telefone = ?', numLimpo);
                await responderResponsavel(numLimpo, nomeContato, 'O CPF do responsável precisa ser diferente do CPF do aluno. Pode enviar o *nome completo* e o *CPF* do responsável legal?');
                return true;
            }
            if (e instanceof GymfitErroDefinitivo && e.status === 409) { // aluno já é maior de idade: nada a atualizar
                await db.run('DELETE FROM responsavel_pendente WHERE telefone = ?', numLimpo);
                console.log(`ℹ️ Responsável (${numLimpo}): aluno ${matricula} não é menor — nada gravado.`);
                return false;
            }
            throw e;
        }
        await db.run('DELETE FROM responsavel_pendente WHERE telefone = ?', numLimpo);
        console.log(`👨‍👩‍👧 Responsável gravado no GymFit para a matrícula ${matricula} (via ${numLimpo}).`);
        await responderResponsavel(numLimpo, nomeContato, 'Recebido! ✅ O cadastro do responsável foi atualizado. Agradecemos pela colaboração! 💚');
        return true;
    } catch (e) {
        console.error(`❌ Resposta do responsável (${numLimpo}): ${e.message} — segue o fluxo normal.`);
        return false;
    }
}
async function responderResponsavel(numLimpo, nomeContato, texto) {
    const sent = await enviarRespostaCanal('whatsapp_cloud', { body: '' }, numLimpo, texto);
    if (sent) await registrarMensagemEnviada(numLimpo, texto, nomeContato, idSerializado(sent), false, 'text', null, 'whatsapp_cloud');
}

// =====================================
// ATUALIZAÇÃO CADASTRAL (CPF / E-MAIL) — a resposta do aluno vira cadastro no GymFit
// =====================================
// As mensagens "Atualização CPF" e "Atualização Email" pedem o dado ao aluno. Quando ele responde com um CPF / e-mail, o Chatboot grava no GymFit
// (POST .../alunos/:matricula/cpf | /email) e o aluno sai da esteira "Alunos sem CPF" / "Alunos sem E-mail" sozinho. Só age quando um desses pedidos
// saiu pra esse contato nos últimos 7 dias e ainda não foi respondido (a nossa confirmação "Seu CPF foi atualizado" fecha o pedido); o pedido é
// reconhecido pelo texto ("informar/confirmar seu CPF", "seu e-mail" + "atualiza..."), então vale qualquer caminho de envio (Disparos, Automação,
// GymFit, Bate Papo). O GymFit só PREENCHE o que está vazio. Conversa assumida por atendente: grava em silêncio (sem responder) e segue o fluxo normal.
const PADRAO_PEDIDO_CPF = /(informar|confirmar|enviar|mandar|passar)\s+(o\s+)?seu\s+CPF/i;
const PADRAO_PEDIDO_EMAIL = /(informar|confirmar|enviar|mandar|passar)\s+(o\s+)?seu\s+(endere[çc]o\s+de\s+)?e-?mail/i;
const PADRAO_EMAIL_NO_TEXTO = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
const PEDIDOS_CADASTRAIS = {
    cpf: { pedido: PADRAO_PEDIDO_CPF, respondido: /seu CPF foi atualizado|seu CPF já consta/i },
    email: { pedido: PADRAO_PEDIDO_EMAIL, respondido: /seu e-mail foi atualizado|seu e-mail já consta/i },
};
// Quais pedidos (cpf/email) estão em aberto pra esse contato: o mais recente entre "pedido" e "respondido" decide.
async function pedidosCadastraisEmAberto(numLimpo) {
    const saidas = await db.all(`SELECT texto FROM conversas WHERE telefone = ? AND direcao = 'out' AND ts >= ? ORDER BY ts DESC, id DESC LIMIT 30`,
        [numLimpo, new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString()]);
    const abertos = new Set();
    for (const [tipo, p] of Object.entries(PEDIDOS_CADASTRAIS)) {
        for (const s of saidas) {
            const t = s.texto || '';
            if (p.respondido.test(t)) break;
            if (p.pedido.test(t) && /atualiza/i.test(t)) { abertos.add(tipo); break; }
        }
    }
    return abertos;
}
// Grava um dado no GymFit e devolve a frase pro aluno ({ texto, consultora }). Erro de rede / 404 / GymFit sem a rota sobe (quem chama segue o fluxo normal).
async function gravarDadoCadastral(tipo, matricula, valor) {
    const rotulo = tipo === 'cpf' ? 'CPF' : 'e-mail';
    try {
        await (tipo === 'cpf' ? atualizarCpfAluno(matricula, valor) : atualizarEmailAluno(matricula, valor));
        return { texto: `Recebido! ✅ Seu ${rotulo} foi atualizado no cadastro. Obrigado pela colaboração! 💚`, gravou: true };
    } catch (e) {
        if (!(e instanceof GymfitErroDefinitivo)) throw e;
        const motivo = e.detalhes?.motivo || (/outro aluno/i.test(e.message) ? 'cpf_de_outro_aluno' : /j[áa] tem/i.test(e.message) ? `ja_tem_${tipo}` : null);
        if (e.status === 409 && motivo === 'cpf_de_outro_aluno') {
            return { texto: 'Esse CPF já está cadastrado para outro aluno aqui na academia. Vou pedir para uma consultora conferir com você. 🙏', consultora: true };
        }
        if (e.status === 409) return { texto: `Obrigado! ✅ Seu ${rotulo} já consta no nosso cadastro.` };
        if (e.status === 400) {
            return { texto: tipo === 'cpf' ? 'Não consegui gravar esse CPF. Pode conferir os números e mandar de novo, por favor? 🙏' : 'Esse e-mail não parece válido. Pode conferir e mandar de novo, por favor? 🙏' };
        }
        throw e;
    }
}
async function tratarRespostaAtualizacaoCadastral({ numLimpo, texto, nomeContato, silencioso = false }) {
    try {
        const achouCpf = (texto || '').match(PADRAO_CPF_NO_TEXTO);
        const achouEmail = (texto || '').match(PADRAO_EMAIL_NO_TEXTO);
        if (!achouCpf && !achouEmail) return false; // sem CPF nem e-mail na mensagem: nem consulta o histórico
        const abertos = await pedidosCadastraisEmAberto(numLimpo);
        const fazerCpf = !!achouCpf && abertos.has('cpf');
        const fazerEmail = !!achouEmail && abertos.has('email');
        if (!fazerCpf && !fazerEmail) return false;

        const matricula = await resolverMatriculaContato(numLimpo);
        if (!matricula) { console.log(`ℹ️ Atualização cadastral (${numLimpo}): contato sem matrícula vinculada — segue o fluxo normal.`); return false; }

        const frases = [];
        let chamarConsultora = false;
        if (fazerCpf) {
            const cpf = achouCpf[0].replace(/\D/g, '');
            if (!cpfValidoBR(cpf)) frases.push('O CPF que você enviou não parece válido. Pode conferir os números e mandar de novo, por favor? 🙏');
            else {
                const r = await gravarDadoCadastral('cpf', matricula, cpf);
                if (r.gravou) console.log(`🪪 CPF gravado no GymFit para a matrícula ${matricula} (via ${numLimpo}).`);
                frases.push(r.texto); chamarConsultora = chamarConsultora || !!r.consultora;
            }
        }
        if (fazerEmail) {
            const email = achouEmail[0].toLowerCase();
            const r = await gravarDadoCadastral('email', matricula, email);
            if (r.gravou) console.log(`📧 E-mail gravado no GymFit para a matrícula ${matricula} (via ${numLimpo}).`);
            frases.push(r.texto); chamarConsultora = chamarConsultora || !!r.consultora;
        }
        if (silencioso) { console.log(`ℹ️ Atualização cadastral (${numLimpo}): conversa com atendente — gravado sem resposta automática (${frases.join(' | ')}).`); return false; }
        await responderResponsavel(numLimpo, nomeContato, frases.join('\n\n'));
        if (chamarConsultora) await passarConversaParaHumano(numLimpo);
        return true;
    } catch (e) {
        console.error(`❌ Atualização cadastral (${numLimpo}): ${e.message} — segue o fluxo normal.`);
        return false;
    }
}

// =====================================
// @ DO INSTAGRAM (ranking do GymPulse)
// =====================================
// O WhatsApp do ranking (period "ranking", Template gympulse_ranking) vai só para quem não tem @ cadastrado e
// pede: "Responda esta mensagem com o seu @ do Instagram". Quando o aluno responde com um @ (ou o link do perfil),
// grava no GymPulse (função botpro-student-instagram, pela matrícula) e confirma — dali em diante ele é marcado nos
// Stories do ranking. Só age se esse pedido saiu pra esse contato nos últimos 7 dias e ainda não foi respondido (a
// nossa confirmação "Cadastramos o seu @" / "já estava cadastrado" fecha). Só aceita um @ claro: "@fulano", link
// instagram.com/fulano, ou uma palavra sozinha com ponto/underline/número ("fran.fit") — "obrigada" não vira @.
// Conversa com atendente: grava em silêncio. Qualquer erro: segue o fluxo normal do robô.
const GYMPULSE_FUNCOES_URL = 'https://ndzbfvxnallshfiouszk.supabase.co/functions/v1';
const PEDIDO_ARROBA = { pedido: /seu @ do instagram/i, respondido: /cadastramos o seu @|j[áa] estava cadastrado no gympulse/i };
function extrairArrobaInstagram(texto) {
    const t = String(texto || '').trim();
    const link = t.match(/instagram\.com\/([A-Za-z0-9._]{1,30})/i);
    const arroba = t.match(/(?:^|\s)@([A-Za-z0-9._]{1,30})/);
    let u = link ? link[1] : arroba ? arroba[1] : (/^[A-Za-z0-9._]{1,30}$/.test(t) && /[._0-9]/.test(t) ? t : null);
    if (!u) return null;
    u = u.toLowerCase().replace(/\.+$/, ''); // ponto final da frase não faz parte do @
    return /^[a-z0-9._]{1,30}$/.test(u) && !/^\.|\.\./.test(u) ? u : null;
}
async function pedidoArrobaEmAberto(numLimpo) {
    const saidas = await db.all(`SELECT texto FROM conversas WHERE telefone = ? AND direcao = 'out' AND ts >= ? ORDER BY ts DESC, id DESC LIMIT 30`,
        [numLimpo, new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString()]);
    for (const s of saidas) {
        const t = s.texto || '';
        if (PEDIDO_ARROBA.respondido.test(t)) return false;
        if (PEDIDO_ARROBA.pedido.test(t)) return true;
    }
    return false;
}
async function gravarArrobaGympulse(matricula, instagram) {
    const { webhookKey } = await obterConfigGympulse(); // mesma chave que o GymPulse usa pra chamar a BotPro (BOTPRO_API_KEY lá)
    if (!webhookKey) throw new Error('chave da integração com o GymPulse não configurada');
    const r = await fetch(`${GYMPULSE_FUNCOES_URL}/botpro-student-instagram`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${webhookKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ matricula, instagram }),
        signal: AbortSignal.timeout(15000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `GymPulse HTTP ${r.status}`);
    return j;
}
async function tratarRespostaArrobaRanking({ numLimpo, texto, nomeContato, silencioso = false }) {
    try {
        const instagram = extrairArrobaInstagram(texto);
        if (!instagram) return false; // sem @ na mensagem: nem consulta o histórico
        if (!(await pedidoArrobaEmAberto(numLimpo))) return false;
        const matricula = await resolverMatriculaContato(numLimpo);
        if (!matricula) { console.log(`ℹ️ @ do Instagram (${numLimpo}): contato sem matrícula vinculada — segue o fluxo normal.`); return false; }
        const r = await gravarArrobaGympulse(matricula, instagram);
        if (r.status === 'nao_encontrado') { console.log(`ℹ️ @ do Instagram (${numLimpo}): matrícula ${matricula} não achada no GymPulse — segue o fluxo normal.`); return false; }
        console.log(`📸 @ do Instagram ${r.status === 'ja_tinha' ? 'já estava' : 'gravado'} no GymPulse para a matrícula ${matricula}: @${instagram} (via ${numLimpo}).`);
        if (silencioso) return false;
        const primeiro = (nomeContato && nomeContato !== numLimpo) ? nomeContato.split(' ')[0] : '';
        const frase = r.status === 'ja_tinha'
            ? `Obrigado${primeiro ? `, ${primeiro}` : ''}! 🧡 Seu @${instagram} já estava cadastrado no GymPulse.`
            : `Pronto${primeiro ? `, ${primeiro}` : ''}! 🧡 Cadastramos o seu @${instagram} no GymPulse. Nos próximos rankings você vai ser marcado(a) nos Stories da @planetacorpoclubmais_.`;
        await responderFluxo(numLimpo, nomeContato, frase);
        return true;
    } catch (e) {
        console.error(`❌ @ do Instagram (${numLimpo}): ${e.message} — segue o fluxo normal.`);
        return false;
    }
}

// =====================================
// LINK DE PAGAMENTO (Pix) — confirma quem é o aluno e gera o Pix da parcela no GymFit
// =====================================
// Fluxo (Vence Hoje, parcelas atrasadas, inadimplentes — qualquer mensagem nossa que ofereça "o link de pagamento"): o aluno responde "pode enviar" →
// o robô pergunta "Você é o aluno X, matrícula Y?" (é dinheiro, então confirma a identidade antes) → "sim" → gera o Pix da parcela no GymFit e manda o
// valor, o vencimento e o código Pix Copia e Cola. "Não" ou qualquer falha → chama uma consultora. Só age quando a nossa última mensagem ofereceu o
// link (ou há confirmação pendente nos últimos 30 min); o resto segue o fluxo normal.
const PADRAO_OFERTA_LINK_PAGAMENTO = /link (de|do|para o|pra o|para|pra) (pagamento|pix)|mande o link|mande? o pix|te mande o link/i;
const PIX_CONFIRMACAO_VALIDADE_MS = 30 * 60 * 1000;
function respostaAfirmativaCurta(texto) {
    if ((texto || '').includes('?')) return null;
    const n = normalizarRespostaCurtaAF(texto).replace(/^(oi+|ola|opa|bom dia|boa tarde|boa noite|e ai)\s+/, '');
    if (!n || n.length > 40) return null;
    if (/^(nao|n|nn|agora nao|depois|deixa|nao quero|nao sou)\b/.test(n)) return 'nao';
    if (/^(sim|s|ss|simm|sou|isso|exato|correto|confirmo|confirmado|pode|pode sim|pode enviar|pode mandar|pode me enviar|pode me mandar|quero|quero sim|manda|manda sim|envia|ok|okay|claro|com certeza|positivo|fechado|beleza|blz|joinha|por favor|pfv)\b/.test(n)) return 'sim';
    return null;
}
async function passarConversaParaHumano(numLimpo) {
    await db.run('INSERT OR IGNORE INTO conversas_humano (telefone) VALUES (?)', numLimpo);
    await desligarRoboNaConversa(numLimpo);
    io.emit('conversa_assumida', { telefone: numLimpo, assumida: true });
}
const brl = (v) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v);

// Toque num botão da mensagem de atraso (payload "atraso_pagar:<código>" ou "atraso_renegociar:<código>", ver /api/gymfit/atraso). O GymFit decide pelo
// código: Pagar = Pix da parcela vencida mais antiga (o aluno volta para a esteira amanhã se não pagar); Renegociar = link da página onde ele escolhe a
// nova data, até 30 dias. Sem conseguir resolver, avisa o aluno e passa a conversa para as consultoras: nunca deixa o toque sem resposta.
const PADRAO_BOTAO_ATRASO = /^atraso_(pagar|renegociar):([A-Za-z0-9_-]{20,80})$/;
async function tratarBotaoAtraso({ numLimpo, botaoId, nomeContato }) {
    const m = PADRAO_BOTAO_ATRASO.exec(botaoId || '');
    if (!m) return false;
    const [, opcao, token] = m;
    try {
        if (opcao === 'pagar') {
            const pix = await escolherPagarAtraso(token);
            const outras = pix.outras_vencidas > 0 ? `\n\nVocê tem mais ${pix.outras_vencidas} parcela(s) vencida(s); depois de pagar esta, é só me chamar que eu mando a próxima.` : '';
            await responderFluxo(numLimpo, nomeContato,
                `Pronto, ${pix.aluno}! ✅ Aqui está o Pix da sua parcela de *${brl(pix.valor_centavos / 100)}* (vencimento ${moment.tz(pix.vencimento, 'America/Sao_Paulo').format('DD/MM/YYYY')}).\n\nCopie o código da próxima mensagem e cole no app do seu banco, em *Pix > Pix Copia e Cola*.${pix.expira_em ? `\nO código vale até ${moment.tz(pix.expira_em, 'America/Sao_Paulo').format('DD/MM [às] HH:mm')}.` : ''}${outras}`);
            await responderFluxo(numLimpo, nomeContato, pix.copia_cola);
            console.log(`💳 Botão Pagar (atraso): Pix enviado pra ${numLimpo}.`);
        } else {
            const r = await escolherRenegociarAtraso(token);
            await responderFluxo(numLimpo, nomeContato,
                `Tudo bem, ${r.aluno}! 😊 Escolha a nova data de pagamento neste link (até ${moment.tz(r.ate, 'America/Sao_Paulo').format('DD/MM')}):\n${r.link}\n\nAs parcelas em atraso passam a vencer no dia que você escolher, com o mesmo valor.`);
            console.log(`📅 Botão Renegociar (atraso): link enviado pra ${numLimpo}.`);
        }
    } catch (e) {
        const motivo = e instanceof GymfitErroDefinitivo ? e.detalhes?.motivo : null;
        if (motivo === 'sem_atraso') {
            await responderFluxo(numLimpo, nomeContato, 'Conferi aqui e você não tem parcela vencida no momento. 😊 Qualquer dúvida é só chamar!');
        } else if (motivo === 'ja_renegociado') {
            await responderFluxo(numLimpo, nomeContato, `Você já renegociou: a nova data de pagamento é ${moment.tz(e.detalhes.data, 'America/Sao_Paulo').format('DD/MM/YYYY')}. 😊`);
        } else {
            console.error(`❌ Botão ${opcao} (atraso) de ${numLimpo} falhou: ${e.message}`);
            await responderFluxo(numLimpo, nomeContato, e instanceof GymfitErroDefinitivo && e.status === 410
                ? 'Essa mensagem é antiga e o botão já venceu. Vou chamar uma consultora para te ajudar. 🙏'
                : 'Não consegui resolver isso agora. Vou chamar uma consultora para te ajudar. 🙏');
            await passarConversaParaHumano(numLimpo);
        }
    }
    return true;
}

async function tratarFluxoPagamentoPix({ numLimpo, texto, nomeContato }) {
    try {
        await db.run('CREATE TABLE IF NOT EXISTS pix_confirmacao_pendente (telefone TEXT PRIMARY KEY, matricula TEXT NOT NULL, criado_em TEXT NOT NULL)');
        const pendente = await db.get('SELECT * FROM pix_confirmacao_pendente WHERE telefone = ? AND criado_em >= ?', [numLimpo, new Date(Date.now() - PIX_CONFIRMACAO_VALIDADE_MS).toISOString()]);
        const resposta = respostaAfirmativaCurta(texto);

        if (pendente) {
            if (!resposta) return false; // outra coisa (pergunta etc.): segue o fluxo normal; a confirmação continua valendo até vencer
            await db.run('DELETE FROM pix_confirmacao_pendente WHERE telefone = ?', numLimpo);
            if (resposta === 'nao') {
                await responderFluxo(numLimpo, nomeContato, 'Tudo bem! Vou chamar uma consultora para te ajudar com o pagamento. 🙏');
                await passarConversaParaHumano(numLimpo);
                return true;
            }
            try {
                const parcelas = (await obterParcelasEmAberto(pendente.matricula)).sort((a, b) => a.dataVencimentoDt - b.dataVencimentoDt);
                const hoje = moment.tz('America/Sao_Paulo').endOf('day').valueOf();
                const alvo = parcelas.find(p => p.dataVencimentoDt <= hoje) || parcelas[0];
                if (!alvo) {
                    await responderFluxo(numLimpo, nomeContato, 'Conferi aqui e você não tem parcelas em aberto no momento. 😊 Qualquer dúvida é só chamar!');
                    return true;
                }
                const pix = await gerarPixParcela(alvo.id);
                const primeiroNome = (nomeContato && nomeContato !== numLimpo) ? nomeContato.split(' ')[0] : '';
                const outras = parcelas.length - 1;
                await responderFluxo(numLimpo, nomeContato,
                    `Pronto${primeiroNome ? `, ${primeiroNome}` : ''}! ✅ Aqui está o Pix da sua parcela de *${brl(pix.valor_centavos / 100)}* (vencimento ${alvo.dataVencimento}).\n\nCopie o código da próxima mensagem e cole no app do seu banco, em *Pix > Pix Copia e Cola*.${pix.expira_em ? `\nO código vale até ${moment.tz(pix.expira_em, 'America/Sao_Paulo').format('DD/MM [às] HH:mm')}.` : ''}${outras > 0 ? `\n\nVocê tem mais ${outras} parcela(s) em aberto; se quiser pagar também, é só me avisar.` : ''}`);
                await responderFluxo(numLimpo, nomeContato, pix.copia_cola);
                console.log(`💳 Pix gerado e enviado pra ${numLimpo} (matrícula ${pendente.matricula}, parcela ${alvo.id}).`);
            } catch (e) {
                console.error(`❌ Pix pra ${numLimpo} (matrícula ${pendente.matricula}) falhou: ${e.message}`);
                await responderFluxo(numLimpo, nomeContato, 'Não consegui gerar o link agora. Vou chamar uma consultora para te mandar certinho. 🙏');
                await passarConversaParaHumano(numLimpo);
            }
            return true;
        }

        // Sem confirmação pendente: só começa se a nossa última mensagem ofereceu o link e o aluno aceitou.
        if (resposta !== 'sim') return false;
        const ultimaSaida = await db.get(`SELECT texto FROM conversas WHERE telefone = ? AND direcao = 'out' AND ts >= ? ORDER BY ts DESC, id DESC LIMIT 1`,
            [numLimpo, new Date(Date.now() - 24 * 3600 * 1000).toISOString()]);
        if (!PADRAO_OFERTA_LINK_PAGAMENTO.test(ultimaSaida?.texto || '')) return false;
        return (await iniciarConfirmacaoPix(numLimpo, nomeContato)) === 'perguntou';
    } catch (e) {
        console.error(`❌ Fluxo de pagamento (${numLimpo}): ${e.message} — segue o fluxo normal.`);
        return false;
    }
}

// Primeiro passo do Pix: pergunta "Você é o aluno X, matrícula Y?" e deixa a confirmação pendente (o "sim" cai em tratarFluxoPagamentoPix).
// Devolve 'perguntou' | 'sem_matricula' | 'sem_parcela'. Erro do GymFit sobe.
async function iniciarConfirmacaoPix(numLimpo, nomeContato) {
    await db.run('CREATE TABLE IF NOT EXISTS pix_confirmacao_pendente (telefone TEXT PRIMARY KEY, matricula TEXT NOT NULL, criado_em TEXT NOT NULL)');
    const matricula = await resolverMatriculaContato(numLimpo);
    if (!matricula) return 'sem_matricula';
    const aluno = await buscarAlunoPorMatricula(matricula);
    if (!aluno?.pessoa?.nome) return 'sem_matricula';
    if (!(await obterParcelasEmAberto(matricula)).length) return 'sem_parcela';
    await db.run('INSERT OR REPLACE INTO pix_confirmacao_pendente (telefone, matricula, criado_em) VALUES (?, ?, ?)', [numLimpo, matricula, new Date().toISOString()]);
    await responderFluxo(numLimpo, nomeContato, `Antes de gerar o link, preciso confirmar seus dados. 🔒\n\nVocê é o(a) aluno(a) *${aluno.pessoa.nome}*, matrícula *${matriculaParaAluno(aluno.matricula)}*?\n\nResponda *sim* para eu gerar o link de pagamento.`);
    return 'perguntou';
}

// A IA pediu o Pix (marcador [[ENVIAR_PIX]]). Só na API Oficial (o fluxo responde por ela). Sem como gerar, avisa o aluno e passa a conversa para as
// consultoras — nunca deixa a promessa no vazio.
async function enviarPixPeloChat({ canal, msg, numLimpo, telefoneReal, nomeContato }) {
    let texto = null;
    let chamarConsultora = false;
    try {
        if (canal !== 'whatsapp_cloud') {
            texto = 'Vou pedir para uma consultora te mandar o Pix certinho, tá? 🙏';
            chamarConsultora = true;
        } else {
            const r = await iniciarConfirmacaoPix(numLimpo, nomeContato);
            if (r === 'perguntou') { console.log(`💳 Pix pedido pelo aluno ${numLimpo} (via IA): confirmação de dados enviada.`); return; }
            if (r === 'sem_parcela') texto = 'Conferi aqui e você não tem nenhuma parcela em aberto no momento. 😊 Qualquer dúvida é só chamar!';
            else { texto = 'Não achei o seu cadastro por este número. Vou pedir para uma consultora te mandar o Pix certinho, tá? 🙏'; chamarConsultora = true; }
        }
    } catch (e) {
        console.error(`❌ Pix pedido pelo aluno ${numLimpo} não saiu: ${e.message}`);
        texto = 'Não consegui gerar o Pix agora. Vou chamar uma consultora para te mandar certinho, tá? 🙏';
        chamarConsultora = true;
    }
    const sent = await enviarRespostaCanal(canal, msg, telefoneReal, texto);
    if (sent) await registrarMensagemEnviada(telefoneReal, texto, nomeContato, idSerializado(sent), false, 'text', null, canal);
    if (chamarConsultora) await passarConversaParaHumano(numLimpo);
}
async function responderFluxo(numLimpo, nomeContato, texto) {
    const sent = await enviarRespostaCanal('whatsapp_cloud', { body: '' }, numLimpo, texto);
    if (sent) await registrarMensagemEnviada(numLimpo, texto, nomeContato, idSerializado(sent), false, 'text', null, 'whatsapp_cloud');
}

// =====================================
// BIOIMPEDÂNCIA (Fitdays) — o aluno manda o print no WhatsApp e ele vai para a Agenda de Avaliação Física
// =====================================
// O aluno sobe na balança da academia com o Fitdays no celular dele e manda o print aqui: com "bioimpedância" (ou "Fitdays")
// na legenda, ou logo depois de escrever isso (o robô pede o print e espera 30 min). O print vai para a Agenda, ligado ao
// cadastro com esse WhatsApp; a IA lê quando o professor abre a Nova Avaliação. Só API Oficial (como os outros fluxos).
// Aceita os erros de digitação comuns: "biopedancia", "bioinpedancia", "bioempedancia", "bio impedância", "bio-impedância".
const PADRAO_BIOIMPEDANCIA = /bio[\s-]*[ie]?[mn]?[\s-]*p[ea]d|fit ?days/;
// Legenda da imagem: aceita também "avaliação". Só vale para imagem, para não pegar mensagens de texto sobre agendar a avaliação.
const PADRAO_LEGENDA_BIOIMPEDANCIA = /bio[\s-]*[ie]?[mn]?[\s-]*p[ea]d|fit ?days|avaliacao/;
const BIOIMPEDANCIA_PEDIDO_VALIDADE_MS = 30 * 60 * 1000;
const MIME_POR_EXTENSAO_IMAGEM = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const textoSemAcento = (t) => (t || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

async function tabelaPedidoBioimpedancia() {
    await db.run('CREATE TABLE IF NOT EXISTS bioimpedancia_pedido (telefone TEXT PRIMARY KEY, criado_em TEXT NOT NULL)');
}

// Imagem recebida é o print da bioimpedância? Legenda com a palavra, ou pedido feito nos últimos 30 min.
async function ehPrintBioimpedancia(numLimpo, legenda) {
    if (PADRAO_LEGENDA_BIOIMPEDANCIA.test(textoSemAcento(legenda))) return true;
    try {
        await tabelaPedidoBioimpedancia();
        const p = await db.get('SELECT criado_em FROM bioimpedancia_pedido WHERE telefone = ?', numLimpo);
        return !!p && Date.now() - Date.parse(p.criado_em) < BIOIMPEDANCIA_PEDIDO_VALIDADE_MS;
    } catch (e) {
        console.error('❌ Bioimpedância: falha ao conferir o pedido:', e.message);
        return false;
    }
}

// Texto falando da bioimpedância (sem ser pergunta): pede o print e marca que a próxima imagem é ele.
async function tratarPedidoBioimpedancia({ numLimpo, texto, nomeContato }) {
    try {
        const n = textoSemAcento(texto);
        if (!PADRAO_BIOIMPEDANCIA.test(n) || n.includes('?')) return false;
        await tabelaPedidoBioimpedancia();
        await db.run('INSERT OR REPLACE INTO bioimpedancia_pedido (telefone, criado_em) VALUES (?, ?)', [numLimpo, new Date().toISOString()]);
        await responderFluxo(numLimpo, nomeContato, 'Pode mandar aqui o print do resultado da sua bioimpedância no Fitdays 📸 Eu passo para o professor usar na sua avaliação física.');
        return true;
    } catch (e) {
        console.error(`❌ Bioimpedância (${numLimpo}): ${e.message} — segue o fluxo normal.`);
        return false;
    }
}

// Imagem sem legenda: a IA olha se é o print do resultado de uma balança de bioimpedância (Fitdays ou parecido).
// Responde só SIM/NAO. Sem chave da Anthropic, recusa ou erro: não é (a imagem fica só no Bate Papo, como sempre).
const MODELO_CLASSIFICA_BIOIMPEDANCIA = 'claude-haiku-5-5'; // pergunta simples de sim/não: o modelo mais barato basta
const PERGUNTA_BIOIMPEDANCIA = 'Esta imagem é um print (captura de tela) do resultado de uma balança de bioimpedância ou de um app de composição corporal (como o Fitdays), mostrando dados como peso, % de gordura, massa muscular, água corporal ou gordura visceral? Responda apenas SIM ou NAO.';
async function imagemEhBioimpedancia(arquivo, mimeType) {
    const config = { anthropic_api_key: (await db.get("SELECT valor FROM configuracoes WHERE chave = 'anthropic_api_key'"))?.valor };
    const apiKey = await obterChaveAnthropic(config);
    if (!apiKey) return false;
    const workspaceId = process.env.ANTHROPIC_WORKSPACE_ID;
    const client = new Anthropic({ apiKey, ...(workspaceId && { defaultHeaders: { 'anthropic-workspace-id': workspaceId } }) });
    const parametros = {
        model: MODELO_CLASSIFICA_BIOIMPEDANCIA,
        max_tokens: 1024,
        output_config: { effort: 'low' },
        messages: [{
            role: 'user',
            content: [
                { type: 'image', source: { type: 'base64', media_type: mimeType, data: fs.readFileSync(arquivo).toString('base64') } },
                { type: 'text', text: PERGUNTA_BIOIMPEDANCIA },
            ],
        }],
    };
    // Haiku não tem reenvio automático para outro modelo quando recusa: recusa conta como "não é".
    const resposta = await client.messages.create(parametros);
    if (resposta.stop_reason === 'refusal') return false;
    const texto = resposta.content.filter(b => b.type === 'text').map(b => b.text).join(' ');
    return /^\s*sim(?![a-z])/i.test(texto);
}

// Avaliação física hoje? Guardado por 10 min por telefone: várias imagens seguidas do mesmo aluno não repetem a consulta.
const avaliacaoHojeCache = new Map();
async function temAvaliacaoHoje(numLimpo) {
    const dia = moment.tz('America/Sao_Paulo').format('YYYY-MM-DD');
    const c = avaliacaoHojeCache.get(numLimpo);
    if (c && c.dia === dia && Date.now() - c.em < 10 * 60 * 1000) return c.tem;
    const tem = await temAvaliacaoHojeNaAgenda(numLimpo);
    avaliacaoHojeCache.set(numLimpo, { dia, em: Date.now(), tem });
    return tem;
}

// Só quem tem avaliação física marcada HOJE passa pela IA: sem avaliação no dia, a imagem não tem relação com ela
// (e a IA nem é chamada — o custo fica nas poucas imagens dos alunos do dia). Devolve true quando a imagem era o print
// e foi tratada (enviada para a Agenda); false em qualquer outro caso, inclusive erro (aí o robô segue o fluxo normal).
async function talvezPrintBioimpedancia({ numLimpo, nomeContato, promessaMidia, legenda }) {
    const descricao = legenda ? `com a legenda "${legenda.slice(0, 40)}"` : 'sem legenda';
    try {
        if (!(await temAvaliacaoHoje(numLimpo))) return false;
        const mediaPath = await promessaMidia;
        if (!mediaPath) return false;
        const arquivo = path.join(__dirname, 'public', mediaPath);
        const mimeType = MIME_POR_EXTENSAO_IMAGEM[path.extname(arquivo).slice(1).toLowerCase()];
        if (!mimeType || !(await imagemEhBioimpedancia(arquivo, mimeType))) return false;
        console.log(`📊 Imagem ${descricao} de ${numLimpo} reconhecida pela IA como bioimpedância.`);
        const comAtendente = !!(await db.get('SELECT 1 FROM conversas_humano WHERE telefone = ?', numLimpo));
        await receberPrintBioimpedancia({ numLimpo, nomeContato, promessaMidia: Promise.resolve(mediaPath), silencioso: comAtendente });
        return true;
    } catch (e) {
        console.error(`❌ Bioimpedância (${numLimpo}): não consegui conferir a imagem ${descricao}: ${e.message}`);
        return false;
    }
}

// Espera o download da imagem (o mesmo do Bate Papo), manda para a Agenda e responde ao aluno.
async function receberPrintBioimpedancia({ numLimpo, nomeContato, promessaMidia, silencioso }) {
    const responder = (t) => (silencioso ? Promise.resolve() : responderFluxo(numLimpo, nomeContato, t));
    try {
        const mediaPath = promessaMidia ? await promessaMidia : null;
        if (!mediaPath) return void (await responder('Não consegui abrir a imagem 😕 Pode mandar o print de novo?'));
        const arquivo = path.join(__dirname, 'public', mediaPath);
        const mimeType = MIME_POR_EXTENSAO_IMAGEM[path.extname(arquivo).slice(1).toLowerCase()];
        if (!mimeType) return void (await responder('Manda o print como imagem (foto da tela do Fitdays), por favor 📸'));
        const r = await enviarBioimpedanciaParaAgenda({ telefone: numLimpo, buffer: fs.readFileSync(arquivo), mimeType });
        await tabelaPedidoBioimpedancia();
        await db.run('DELETE FROM bioimpedancia_pedido WHERE telefone = ?', numLimpo);
        if (!r) {
            console.log(`ℹ️ Bioimpedância (${numLimpo}): nenhum cadastro da Avaliação Física com esse WhatsApp.`);
            return void (await responder('Não achei o seu cadastro da avaliação física com este número 😕 Você pode mandar o print pelo app do aluno (Avaliação Física → Enviar minha bioimpedância) ou falar com a recepção.'));
        }
        console.log(`📊 Bioimpedância de ${r.nome || numLimpo} recebida pelo WhatsApp (${numLimpo}) e enviada para a Agenda.`);
        const primeiro = (r.nome || '').trim().split(' ')[0];
        await responder(`Recebi o print da sua bioimpedância${primeiro ? `, ${primeiro}` : ''}! ✅ O professor vai usar na sua avaliação física.`);
    } catch (e) {
        console.error(`❌ Bioimpedância (${numLimpo}): ${e.message}`);
        await responder(/5 prints/.test(e.message)
            ? 'Você já mandou 5 prints hoje 🙂 Se precisar mandar outro, fale com o professor.'
            : 'Não consegui registrar o print agora 😕 Tenta mandar de novo daqui a pouco, ou mande pelo app do aluno (Avaliação Física → Enviar minha bioimpedância).').catch(() => {});
    }
}

// Aluno demonstrou interesse em agendar a avaliação física → sem enrolar: confere/cadastra o aluno na Agenda e
// manda direto a mensagem personalizada "Agendamento+MQV". Dispara quando (a) o aluno pede pra agendar/marcar
// a avaliação, ou (b) responde "sim/pode/quero" logo depois de a última mensagem nossa ter oferecido o link
// ("O professor pediu para você agendar sua avaliação física. Posso te mandar o link...?").
// Na Agenda o login é só o PRIMEIRO nome + matrícula; quem não tem cadastro é criado com os dados do GymFit.
// Qualquer falha (sem matrícula, GymFit/Agenda fora) devolve false e o atendimento segue o fluxo normal —
// mandar o link pra um aluno que não consegue entrar seria pior.
const NOME_MENSAGEM_AGENDAMENTO_MQV = 'Agendamento+MQV';
// A oferta pode ter sido escrita pela própria IA ("Quer que eu te mande o link pra agendar a próxima?"), então aceita "link pra/para (vc) agendar/marcar" em geral.
const PADRAO_OFERTA_LINK_AF = /agende sua avalia[cç][aã]o f[ií]sica|link (?:e os dados )?(?:pra|para) (?:(?:vc|voc[eê]) )?(?:agendar|marcar|reagendar)|link para agendar sua avalia/i;
// "Posso te mandar o link?" sozinho é genérico (pode ser o link do contrato, do Pix...): só vale como oferta da agenda se a mesma mensagem fala de
// avaliação/agendar e não de contrato/pagamento.
const ehOfertaLinkAF = (t) => PADRAO_OFERTA_LINK_AF.test(t)
    || (/posso te mandar o link/i.test(t) && /avalia[cç][aã]o|agend|marcar/i.test(t) && !/contrat|assin|pagamento|pix|boleto|parcela/i.test(t));
const PADRAO_PEDIDO_AGENDAR_AF = /(agendar|marcar|agendo|marco|reagendar).{0,40}avaliacao|avaliacao.{0,40}(agendar|marcar|agendo|marco)/;
const AF_FRASES_INTERESSE = ['quero', 'quero sim', 'sim quero', 'pode mandar', 'pode me mandar', 'pode enviar', 'pode me enviar', 'manda', 'manda sim', 'mande', 'envia', 'envie',
    'tenho interesse', 'tenho sim', 'gostaria', 'sim pode', 'sim pode mandar', 'sim por favor', 'pode mandar sim', 'pode sim', 'por favor'];
// `forcado` = a IA decidiu mandar o link (marcador [[ENVIAR_AGENDA]]): pula a detecção de interesse e a trava de 24h (o aluno pediu de novo).
async function tratarInteresseAvaliacaoFisica({ msg, numLimpo, texto, telefoneReal, nomeContato, canal, forcado = false }) {
    try {
        if (!forcado) {
            const normalizado = normalizarRespostaCurtaAF(texto);
            if (!normalizado) return false;
            const pedidoDireto = PADRAO_PEDIDO_AGENDAR_AF.test(normalizado) && !/\b(nao|nunca|cancelar|desmarcar)\b/.test(normalizado);

            const inicio3d = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();
            const saidas = await db.all(
                `SELECT texto FROM conversas WHERE telefone = ? AND direcao = 'out' AND ts >= ? ORDER BY ts DESC, id DESC LIMIT 5`,
                [numLimpo, inicio3d]
            );
            let interesse = pedidoDireto;
            if (!interesse && saidas[0] && ehOfertaLinkAF(saidas[0].texto || '')) {
                interesse = classificarRespostaAF(texto, [...AF_FRASES_SIM_CONFIRMACAO, ...AF_FRASES_INTERESSE], AF_FRASES_NAO_CONFIRMACAO) === 'sim';
            }
            if (!interesse) return false;

            // Já mandou o link (nas últimas 24h): não repete — o aluno segue com o atendimento normal.
            const inicio24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
            if (await db.get(`SELECT 1 FROM conversas WHERE telefone = ? AND direcao = 'out' AND ts >= ? AND texto LIKE '%mqv/responder%' LIMIT 1`, [numLimpo, inicio24h])) return false;
        }

        const msgPers = await db.get('SELECT texto FROM mensagens_personalizadas WHERE nome = ?', NOME_MENSAGEM_AGENDAMENTO_MQV);
        if (!msgPers?.texto) { console.log(`ℹ️ Interesse em avaliação (${numLimpo}): mensagem "${NOME_MENSAGEM_AGENDAMENTO_MQV}" não existe em Mensagens Personalizadas.`); return false; }

        const matricula = await resolverMatriculaContato(numLimpo);
        if (!matricula) { console.log(`ℹ️ Interesse em avaliação (${numLimpo}): contato sem matrícula vinculada — segue o fluxo normal.`); return false; }
        const aluno = await buscarAlunoPorMatricula(matricula);
        const nomeGymfit = aluno?.pessoa?.nome?.trim();
        if (!nomeGymfit) { console.log(`ℹ️ Interesse em avaliação (${numLimpo}): matrícula ${matricula} não encontrada no GymFit.`); return false; }
        const primeiroNome = nomeGymfit.split(/\s+/)[0].toLowerCase().replace(/^./, c => c.toUpperCase());

        // O aluno agenda pelo portal do GymFit (login matrícula + CPF): não há conta a criar na Agenda nem senha a mandar.
        console.log(`📅 Interesse em avaliação (${numLimpo}): mandando ${NOME_MENSAGEM_AGENDAMENTO_MQV} (portal do GymFit).`);

        const comDados = msgPers.texto
            .replace(/\[nome\]|{nome}/gi, primeiroNome)
            .replace(/\[matricula\]|{matricula}/gi, matriculaParaAluno(matricula));
        const textoFinal = await substituirPlaceholdersPessoais(comDados, numLimpo);
        const sent = await enviarRespostaCanal(canal, msg, telefoneReal, textoFinal);
        if (!sent) return false;
        await registrarMensagemEnviada(telefoneReal, textoFinal, nomeContato, idSerializado(sent), false, 'text', null, canal);
        return true;
    } catch (e) {
        console.error(`❌ Interesse em avaliação (${numLimpo}): ${e.message} — segue o fluxo normal.`);
        return false;
    }
}

async function processarComoRobo(msg, numLimpo, texto, telefoneReal, nomeContato, canal = 'whatsapp') {
    // Sinaliza que o bot está processando ("digitando...")
    io.emit('bot_digitando', { telefone: numLimpo, ativo: true });

    // numLimpo (já resolvido via resolveJid), não replyTo (chat id cru do
    // WhatsApp) — ver comentário em enviarEregistrar sobre o bug de contato
    // fantasma que isso causava em contas migradas pro sistema @lid.
    if (await handleCadastroFlow(numLimpo, texto, msg.body || '')) { io.emit('bot_digitando', { telefone: numLimpo, ativo: false }); return; }

    if (await handlePactoFlow(numLimpo, texto)) { io.emit('bot_digitando', { telefone: numLimpo, ativo: false }); return; }

    if (await tratarInteresseAvaliacaoFisica({ msg, numLimpo, texto, telefoneReal, nomeContato, canal })) { io.emit('bot_digitando', { telefone: numLimpo, ativo: false }); return; }

    const regras = await db.all('SELECT * FROM respostas WHERE ativo = 1 ORDER BY ordem ASC');
    let regraAtiva = null;
    for (const regra of regras) {
        const keywords = regra.keywords.split(',').map(k => k.trim().toLowerCase());
        // Palavra-chave puramente numérica (ex: opção "1" do menu) só ativa a regra se
        // for a mensagem inteira — senão qualquer número (horário, telefone, preço) ativaria à toa.
        const matched = keywords.some(kw => /^\d+$/.test(kw) ? texto === kw : texto.includes(kw));
        if (matched) { regraAtiva = regra; break; }
    }

    if (!regraAtiva && ehMensagemTrivial(texto)) {
        io.emit('bot_digitando', { telefone: numLimpo, ativo: false });
        return;
    }

    if (!regraAtiva) {
        agendarRespostaIA({ msg, numLimpo, texto, telefoneReal, nomeContato, canal });
        return;
    }

    // Usa moment-timezone para garantir o horário de Brasília
    // — o servidor (Railway) roda em UTC, então new Date().getHours() daria errado.
    const hora = moment.tz('America/Sao_Paulo').hours();
    let saudacao = 'Olá';
    if (hora >= 5 && hora < 12) saudacao = 'Bom dia';
    else if (hora >= 12 && hora < 18) saudacao = 'Boa tarde';
    else saudacao = 'Boa noite';

    // Substitui placeholders na resposta da regra
    const nomeExibir = (nomeContato && nomeContato !== numLimpo)
        ? nomeContato.split(' ')[0]
        : '';
    const nomeCompletoExibir = (nomeContato && nomeContato !== numLimpo) ? nomeContato : '';
    const matriculaExibir = matriculaParaAluno(await resolverMatriculaContato(numLimpo));
    const textoFinal = regraAtiva.resposta
        .replace(/{saudacao}/g, saudacao)
        .replace(/\[nome\]/gi, nomeExibir || '')
        .replace(/{nome}/gi, nomeExibir || '')
        .replace(/\[nome_completo\]/gi, nomeCompletoExibir || '')
        .replace(/{nome_completo}/gi, nomeCompletoExibir || '')
        .replace(/\[matricula\]/gi, matriculaExibir || '')
        .replace(/{matricula}/gi, matriculaExibir || '');
    console.log(`📤 Regra #${regraAtiva.id} ativada → respondendo para ${numLimpo}`);

    // Aplica automaticamente a etiqueta configurada nesta regra (se houver)
    if (regraAtiva.etiqueta_id) {
        await aplicarEtiquetaContato(numLimpo, regraAtiva.etiqueta_id);
    }

    const sent = await enviarRespostaCanal(canal, msg, telefoneReal, textoFinal);
    io.emit('bot_digitando', { telefone: numLimpo, ativo: false });
    if (sent) {
        await registrarMensagemEnviada(telefoneReal, textoFinal, nomeContato, idSerializado(sent), false, 'text', null, canal);
        await encaminharParaHumanoSeEncerrou(textoFinal, numLimpo);
    }

    // Áudio temporariamente desativado (causa timeout no Puppeteer)
    // if (regraAtiva.enviar_audio) { ... }

    if (regraAtiva.media_path) {
        const mediaFullPath = path.join(__dirname, 'public', regraAtiva.media_path.replace(/^\//, ''));
        if (fs.existsSync(mediaFullPath)) {
            await delay(500);
            const media = MessageMedia.fromFilePath(mediaFullPath);
            const sentMedia = await enviarRespostaCanal(canal, msg, telefoneReal, media);
            if (sentMedia) {
                const tipoMedia = regraAtiva.media_tipo === 'file' ? 'document' : (regraAtiva.media_tipo || 'document');
                await registrarMensagemEnviada(telefoneReal, '[mídia enviada]', nomeContato, idSerializado(sentMedia), false, tipoMedia, regraAtiva.media_path, canal);
            }
        }
    }
}

// ---- IA espera o aluno terminar de escrever ----
// O aluno costuma mandar várias mensagens seguidas ("Bom dia" / "Tá feito o Pix" / "Semana que vem posso iniciar?"). Antes, cada uma chamava a IA na
// hora; como a IA lê o histórico inteiro, saíam 2-3 respostas quase iguais (caso real em 29/11/2026: 3 mensagens em 14s → 3 respostas). Agora:
//  - a IA só é chamada IA_ESPERA_MS depois da ÚLTIMA mensagem (cada mensagem nova reinicia a espera);
//  - se chega mensagem nova enquanto a IA ainda está escrevendo (leva ~40s), a resposta em andamento é descartada — a próxima rodada responde tudo;
//  - se alguém (consultora, celular em Coexistência, outro fluxo do robô) respondeu depois da última mensagem do aluno, a IA não responde por cima.
const IA_ESPERA_MS = 8000;
const iaRodadas = new Map(); // telefone -> { geracao, timer, textos: [] }
let iaGeracao = 0; // contador global: uma rodada antiga nunca é confundida com uma nova, mesmo depois que a entrada do telefone é apagada

function agendarRespostaIA(args) {
    const { numLimpo, msg, texto } = args;
    let r = iaRodadas.get(numLimpo);
    if (!r) { r = { geracao: 0, timer: null, textos: [] }; iaRodadas.set(numLimpo, r); }
    if (r.timer) clearTimeout(r.timer);
    r.geracao = ++iaGeracao;
    const textoMsg = ((msg && msg.body) || texto || '').trim();
    if (textoMsg && !r.textos.includes(textoMsg)) r.textos.push(textoMsg);
    const rodada = { geracao: r.geracao, desde: new Date().toISOString() };
    r.timer = setTimeout(() => {
        r.timer = null;
        responderComIA({ ...args, rodada }).catch(e => {
            io.emit('bot_digitando', { telefone: numLimpo, ativo: false });
            console.error(`❌ Erro ao responder com a IA (${numLimpo}):`, e.message);
        });
    }, IA_ESPERA_MS);
}

// Por que esta rodada não deve mais responder (null = pode responder).
async function motivoDescartarRodadaIA(numLimpo, rodada) {
    if (iaRodadas.get(numLimpo)?.geracao !== rodada.geracao) return 'chegou mensagem nova do aluno (a próxima rodada responde tudo junto)';
    const motivo = await motivoCancelarRespostaAutomatica(numLimpo);
    if (motivo) return `a conversa ${motivo}`;
    const respondida = await db.get(`SELECT 1 FROM conversas WHERE telefone = ? AND direcao = 'out' AND ts >= ? LIMIT 1`, [numLimpo, rodada.desde]);
    if (respondida) return 'alguém já respondeu depois da última mensagem do aluno';
    return null;
}

function encerrarRodadaIA(numLimpo, rodada) {
    if (iaRodadas.get(numLimpo)?.geracao === rodada.geracao) iaRodadas.delete(numLimpo);
}

async function responderComIA({ msg, numLimpo, texto, telefoneReal, nomeContato, canal, rodada }) {
    const antes = await motivoDescartarRodadaIA(numLimpo, rodada);
    if (antes) {
        console.log(`🤫 IA não chamada para ${numLimpo}: ${antes}.`);
        if (iaRodadas.get(numLimpo)?.geracao === rodada.geracao) io.emit('bot_digitando', { telefone: numLimpo, ativo: false });
        encerrarRodadaIA(numLimpo, rodada);
        return;
    }
    const textosDaRodada = (iaRodadas.get(numLimpo)?.textos || []).join('\n');
    const confRows = await db.all('SELECT * FROM configuracoes');
    const config = {};
    confRows.forEach(r => config[r.chave] = r.valor);

    const provider = config.ia_provider || 'openai';
    const iaAtiva = config.openai_status === 'true';
    const apiKey = provider === 'anthropic' ? await obterChaveAnthropic(config)
        : provider === 'groq' ? config.groq_api_key : config.openai_api_key;
    const modelo = provider === 'anthropic' ? (config.anthropic_modelo || 'claude-opus-5-5')
        : provider === 'groq' ? (config.groq_modelo || 'llama-3.3-70b-versatile')
        : (config.openai_modelo || 'gpt-3.5-turbo');

    if (iaAtiva && apiKey) {
        // Parte fixa (vai pro cache no Claude): treinamento + campanha +
        // regras de formato. Parte que muda por conversa fica separada.
        let systemFixo = config.openai_treinamento || '';
        if (config.ia_campanha_mes) systemFixo += `\n\n# CAMPANHA DO MÊS (promoção vigente)\n${config.ia_campanha_mes}`;
        systemFixo = `${systemFixo}\n\n${IA_INSTRUCOES_FORMATO}`.trim();

        const nomeParaIA = nomeContato && nomeContato !== numLimpo ? nomeContato.split(' ')[0] : null;
        const agora = moment.tz('America/Sao_Paulo');
        const diaSemana = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'][agora.day()];
        const partesDinamicas = [`Agora: ${diaSemana}, ${agora.format('DD/MM/YYYY HH:mm')} (horário de Brasília).`];
        if (nomeParaIA) partesDinamicas.push(`Você está conversando com ${nomeParaIA}. Use esse nome diretamente — nunca use [nome] ou {nome} como placeholder.`);

        // Todas as mensagens do aluno desde a última resposta (ele costuma quebrar o assunto em várias).
        const textoOriginal = textosDaRodada || (msg.body || texto).trim();
        const exemplosConsultoras = await buscarExemplosRelevantes(textoOriginal);
        if (exemplosConsultoras.length > 0) {
            partesDinamicas.push('Exemplos reais de como nossas consultoras já responderam perguntas parecidas — use só como referência de tom e estilo, nunca copie nomes, números ou dados de outro aluno:\n\n' +
                exemplosConsultoras.map(e => `Cliente: ${e.pergunta_cliente}\nConsultora: ${e.resposta_consultora}`).join('\n\n'));
        }
        const contextoContrato = await montarContextoContratoIA(numLimpo, textoOriginal);
        if (contextoContrato) partesDinamicas.push(contextoContrato);
        const contextoAluno = await montarContextoAlunoIA(numLimpo, textoOriginal);
        if (contextoAluno) partesDinamicas.push(contextoAluno);
        const contextoReativacao = await montarContextoReativacaoIA(numLimpo);
        if (contextoReativacao) partesDinamicas.push(contextoReativacao);
        const contextoRenovacao = await montarContextoRenovacaoIA(numLimpo);
        if (contextoRenovacao) partesDinamicas.push(contextoRenovacao);
        partesDinamicas.push(await montarContextoBlackIA());
        const systemDinamico = partesDinamicas.join('\n\n');
        const mensagens = await montarHistoricoConversaIA(numLimpo, textoOriginal);

        try {
            const { texto: respostaIARaw, uso } = provider === 'anthropic'
                ? await chamarClaude({ apiKey, modelo, systemFixo, systemDinamico, mensagens })
                : await chamarOpenAICompativel({ provider, apiKey, modelo, systemFixo, systemDinamico, mensagens });

            // Loga tokens/custo da chamada — nunca pode atrapalhar o envio.
            try {
                const promptTokens = provider === 'anthropic'
                    ? (uso?.input_tokens || 0) + (uso?.cache_read_input_tokens || 0) + (uso?.cache_creation_input_tokens || 0)
                    : (uso?.prompt_tokens || 0);
                const completionTokens = provider === 'anthropic' ? (uso?.output_tokens || 0) : (uso?.completion_tokens || 0);
                await db.run(
                    'INSERT INTO ia_uso_log (telefone, provedor, modelo, prompt_tokens, completion_tokens, total_tokens) VALUES (?, ?, ?, ?, ?, ?)',
                    [numLimpo, provider, modelo, promptTokens, completionTokens, promptTokens + completionTokens]
                );
            } catch (e) {
                console.error('Erro ao registrar uso de IA:', e.message);
            }

            if (!respostaIARaw) {
                io.emit('bot_digitando', { telefone: numLimpo, ativo: false });
                encerrarRodadaIA(numLimpo, rodada);
                return;
            }

            // A IA leva dezenas de segundos: confere de novo se a resposta ainda vale (aluno mandou mais coisa, ou alguém respondeu nesse meio tempo).
            const depois = await motivoDescartarRodadaIA(numLimpo, rodada);
            if (depois) {
                console.log(`🤫 Resposta da IA descartada para ${numLimpo}: ${depois}.`);
                if (iaRodadas.get(numLimpo)?.geracao === rodada.geracao) io.emit('bot_digitando', { telefone: numLimpo, ativo: false });
                encerrarRodadaIA(numLimpo, rodada);
                return;
            }
            encerrarRodadaIA(numLimpo, rodada);

            // Substitui placeholders de nome antes de enviar — caso o treinamento
            // ou o modelo ainda use [nome] ou {nome}, o aluno vê o nome de verdade.
            const nomeExibir = nomeParaIA || '';
            const pediuEnvioContrato = new RegExp(PADRAO_MARCADOR_ENVIAR_CONTRATO.source, 'i').test(respostaIARaw);
            const pediuEnvioAgenda = new RegExp(PADRAO_MARCADOR_ENVIAR_AGENDA.source, 'i').test(respostaIARaw);
            const pediuEnvioPix = new RegExp(PADRAO_MARCADOR_ENVIAR_PIX.source, 'i').test(respostaIARaw);
            const pediuPendente = new RegExp(PADRAO_MARCADOR_MARCAR_PENDENTE.source, 'i').test(respostaIARaw);
            const pediuEncaminhar = new RegExp(PADRAO_MARCADOR_ENCAMINHAR_CONSULTORA.source, 'i').test(respostaIARaw);
            const respostaSemMarcador = respostaIARaw.replace(PADRAO_MARCADOR_ENVIAR_CONTRATO, ' ').replace(PADRAO_MARCADOR_ENVIAR_AGENDA, ' ').replace(PADRAO_MARCADOR_ENVIAR_PIX, ' ').replace(PADRAO_MARCADOR_MARCAR_PENDENTE, ' ')
                .replace(PADRAO_MARCADOR_ENCAMINHAR_CONSULTORA, ' ').trim();
            const respostaIA = nomeExibir
                ? respostaSemMarcador.replace(/\[nome\]/gi, nomeExibir).replace(/\{nome\}/gi, nomeExibir)
                : respostaSemMarcador;
            const enviarPedidosDaIA = async () => {
                if (pediuEnvioContrato) await enviarLinkContratoPeloChat({ canal, msg, numLimpo, telefoneReal, nomeContato });
                if (pediuEnvioAgenda) await enviarLinkAgendaPeloChat({ canal, msg, numLimpo, telefoneReal, nomeContato });
                if (pediuEnvioPix) await enviarPixPeloChat({ canal, msg, numLimpo, telefoneReal, nomeContato });
                if (pediuPendente) await marcarConversaPendente(numLimpo);
            };

            if (!respostaIA && (pediuEnvioContrato || pediuEnvioAgenda || pediuEnvioPix || pediuPendente || pediuEncaminhar)) {
                await enviarPedidosDaIA();
                if (pediuEncaminhar) await encaminharParaHumanoSeEncerrou('', numLimpo, true);
                io.emit('bot_digitando', { telefone: numLimpo, ativo: false });
                return;
            }

            // Sanity-check: resposta com cara de vazamento de meta-instrução
            // em vez de resposta de verdade pro cliente — descarta.
            if (respostaIAParecevazamento(respostaIA)) {
                console.error(`🧨 IA (${provider}/${modelo}) gerou resposta com cara de vazamento de prompt pra ${numLimpo} — descartada, nada enviado. Trecho: "${respostaIA.slice(0, 120)}..."`);
                io.emit('bot_digitando', { telefone: numLimpo, ativo: false });
                return;
            }

            console.log(`🤖 IA (${provider}/${modelo}) respondendo para ${numLimpo}`);
            const sentIA = await enviarRespostaCanal(canal, msg, telefoneReal, respostaIA);
            io.emit('bot_digitando', { telefone: numLimpo, ativo: false });
            if (sentIA) {
                await registrarMensagemEnviada(telefoneReal, respostaIA, nomeContato, idSerializado(sentIA), false, 'text', null, canal);
                await encaminharParaHumanoSeEncerrou(respostaIA, numLimpo, pediuEncaminhar);
                await enviarPedidosDaIA();
            }
        } catch (e) {
            io.emit('bot_digitando', { telefone: numLimpo, ativo: false });
            encerrarRodadaIA(numLimpo, rodada);
            console.error(`❌ Erro na API da IA (${provider}/${modelo}):`, e.message);
        }
    } else {
        io.emit('bot_digitando', { telefone: numLimpo, ativo: false });
        encerrarRodadaIA(numLimpo, rodada);
    }
}

// Rede de segurança do Horário de Funcionamento: se ninguém (humano) responder
// dentro do prazo configurado (padrão 180s), o robô assume mesmo fora da
// janela dele — evita cliente esperando indefinidamente se o atendente da vez
// está sobrecarregado. NÃO se aplica a conversa assumida manualmente (ver
// client.on('message')) — só à janela de horário "Humano".
// Reinicia o timer a cada nova mensagem do cliente sem resposta (debounce):
// só dispara N segundos depois da ÚLTIMA mensagem sem resposta, não da primeira.
const pendingFallbackTimers = new Map();
async function agendarFallbackHumano(msg, numLimpo, texto, telefoneReal, nomeContato, canal = 'whatsapp') {
    // Cancela o timer anterior JÁ NO INÍCIO, antes de qualquer await — se não
    // fizer isso aqui em cima, duas mensagens quase simultâneas do mesmo
    // contato (comum: cliente manda várias mensagens curtas seguidas) podiam
    // ler "nenhum timer pendente" ao mesmo tempo (nenhuma via a da outra
    // ainda) e cada uma agendar o SEU próprio timer sem cancelar o do outro —
    // o mais antigo disparava sozinho, como se a mensagem mais nova nunca
    // tivesse resetado a contagem ("robô assume cedo demais").
    const timerAnterior = pendingFallbackTimers.get(numLimpo);
    if (timerAnterior) clearTimeout(timerAnterior);
    pendingFallbackTimers.delete(numLimpo);

    const [ativoRow, segRow] = await Promise.all([
        db.get("SELECT valor FROM configuracoes WHERE chave = 'horario_fallback_ativo'"),
        db.get("SELECT valor FROM configuracoes WHERE chave = 'horario_fallback_segundos'"),
    ]);
    if (ativoRow?.valor !== 'true') return;
    const segundos = parseInt(segRow?.valor, 10) || 180;
    // Mesmo formato usado em conversas.ts (ver salvarNaConversa: sempre ISO,
    // "2026-07-14T15:30:45.123Z") — usar o formato do datetime('now') do
    // SQLite ("2026-07-14 15:30:45", com espaço) pra comparar contra isso
    // era uma comparação de texto incoerente: 'T' (0x54) sempre vence ' '
    // (0x20) no mesmo ponto da string, então QUALQUER resposta do MESMO DIA
    // contava como "já respondida" mesmo tendo sido enviada horas antes da
    // mensagem atual — o robô achava que alguém tinha acabado de responder
    // quando na verdade não tinha nada recente.
    const marcadorTs = new Date().toISOString();

    const timer = setTimeout(async () => {
        // Só prossegue se ESTE ainda for o timer mais recente desse contato —
        // se uma mensagem mais nova chegou depois e criou outro timer (ver
        // comentário acima), este aqui é stale e não deve fazer nada.
        if (pendingFallbackTimers.get(numLimpo) !== timer) return;
        pendingFallbackTimers.delete(numLimpo);
        try {
            // Recheca tudo na hora de disparar, não na hora de agendar — muita
            // coisa pode ter mudado nesses N segundos.
            // Alguém assumiu de propósito ou finalizou nesse meio tempo — não atravessa.
            if (await motivoCancelarRespostaAutomatica(numLimpo)) return;
            // >= (não só >): garante que uma resposta no mesmo instante do
            // marcador ainda conte como "já respondida".
            const jaRespondida = await db.get(
                `SELECT 1 FROM conversas WHERE telefone = ? AND direcao = 'out' AND ts >= ? LIMIT 1`,
                [numLimpo, marcadorTs]
            );
            if (jaRespondida) return; // atendente respondeu a tempo
            console.log(`⏱️ ${segundos}s sem resposta humana pra ${numLimpo} — robô assume como rede de segurança.`);
            await processarComoRobo(msg, numLimpo, texto, telefoneReal, nomeContato, canal);
        } catch (e) {
            console.error('Erro no fallback de robô por timeout de horário:', e.message);
        }
    }, segundos * 1000);
    pendingFallbackTimers.set(numLimpo, timer);
}

// Compartilhado entre o client principal e os clients de número de disparo
// (pool) — só muda o `canal`: 'whatsapp' responde pelo próprio client de
// quem recebeu (msg.reply), 'whatsapp_pool' responde SEMPRE pelo número
// principal (ver enviarRespostaCanal) — um número de disparo nunca deve
// manter conversa de verdade com o cliente, só serve pra mandar a leva de
// broadcast; a partir da primeira resposta do cliente, a conversa passa a
// ser tratada (e respondida) pelo número principal.
// Comando fixo "#aplicativo": o contato manda e recebe na hora o link do aplicativo do aluno.
// Roda ANTES do Modo Humano / conversa assumida / conversa finalizada de propósito — o pedido foi
// "sempre que mandar #aplicativo", é autoatendimento e não uma conversa que o robô atravessaria.
// (Uma regra comum da tabela `respostas` só dispara com o robô ativo, por isso não serve pra isso.)
const LINK_APLICATIVO_ALUNO = 'https://www.gymfitpro.com.br/aluno';
const COMANDO_APLICATIVO_RE = /(^|\s)#+aplicativo(?![\p{L}\d_])/u; // aceita "##aplicativo" (digitação com # duplo, visto em produção)

// Devolve true quando a mensagem era o comando (respondido ou com o erro já logado): quem chama NÃO segue pro Modo Humano / IA.
// Cada canal de entrada chama isto ANTES dos seus bloqueios — a API Oficial (whatsapp_cloud) tem o próprio tratamento de mensagem
// (processarWebhookWhatsappCloud) e não passa por processarMensagemRecebida; foi por aí que o 1º deploy deste comando não pegou.
async function tratarComandoAplicativo({ canal, msg, texto, numLimpo, telefoneReal, nomeContato }) {
    if (!COMANDO_APLICATIVO_RE.test(texto || '')) return false;
    const textoApp = `📱 Aqui está o link do aplicativo:\n${LINK_APLICATIVO_ALUNO}`;
    try {
        let sent;
        if (canal === 'whatsapp_cloud') {
            // Direto pela API: enviarRespostaCanal esperaria o tempo de "digitação" e cancelaria o envio em conversa assumida/finalizada.
            const configCloud = await obterConfigWhatsappCloudPara(telefoneReal);
            const resultado = await enviarMensagemWhatsappCloud(telefoneReal, textoApp, configCloud);
            sent = { id: { _serialized: resultado?.messages?.[0]?.id || null } };
        } else {
            sent = await enviarRespostaCanal(canal, msg, telefoneReal, textoApp);
        }
        if (sent) {
            await registrarMensagemEnviada(telefoneReal, textoApp, nomeContato, idSerializado(sent), false, 'text', null, canal);
            console.log(`📱 #aplicativo de ${numLimpo} (${canal}) — link enviado.`);
        }
    } catch (e) {
        console.error(`❌ #aplicativo de ${numLimpo} (${canal}): não consegui enviar o link: ${e.message}`);
    }
    return true;
}

async function processarMensagemRecebida(msg, canal = 'whatsapp') {
    try {
        if (!msg.from || msg.from.endsWith('@g.us') || msg.from.endsWith('@broadcast')) return;
        if (!TIPOS_MSG_VALIDOS.has(msg.type)) return; // ruído de protocolo — nunca vira conversa
        // "chat" com corpo vazio nunca é uma mensagem de texto real (ninguém
        // manda texto em branco pelo WhatsApp) — é ruído de sincronização
        // entre aparelhos disfarçado de mensagem de texto legítima.
        if (msg.type === 'chat' && !msg.body) return;

        // Atualização do WhatsApp Web (jul/2026) renomeou o getter interno do id
        // serializado de id._serialized pra id.$1 — a whatsapp-web.js ainda não
        // acompanhou essa mudança. Sem isso, msg.downloadMedia() (usado tanto no
        // áudio/nota de voz quanto na mídia geral) manda "undefined" como id pro
        // lookup interno do WhatsApp, que quebra com um erro minificado opaco
        // ("r: r") — foi o que passou a fazer TODO áudio/mídia recebida falhar
        // silenciosamente (ver issue wwebjs/whatsapp-web.js#201833). Restaurar
        // aqui, cedo, conserta downloadMedia() e qualquer outro uso de
        // msg.id._serialized mais adiante (dedup por msg_id etc.).
        if (msg.id && msg.id._serialized == null && msg.id.$1 != null) msg.id._serialized = msg.id.$1;

        // Grupo já foi descartado pelo "@g.us" da checagem lá em cima — chamar
        // msg.getChat() aqui de novo só pra reconferir isGroup era redundante,
        // e client.getChatById() (por baixo do getChat()) passou a rejeitar
        // pra TODA mensagem recebida (bug/incompatibilidade da lib com essa
        // versão do WhatsApp Web) — como esse await não tinha proteção própria,
        // a exceção estourava pro catch de fora e abortava a mensagem inteira
        // ANTES de salvarNaConversa, ou seja, a mensagem nunca aparecia no
        // Bate Papo ao Vivo (nem texto, nem mídia) mesmo chegando certinho no
        // WhatsApp de verdade.

        const telefoneReal = await resolvePhone(msg);  // número limpo para salvar no banco
        const numLimpo = telefoneReal.replace('@c.us', '').replace('@lid', '');

        // Tenta obter o nome do contato (pushname ou nome da agenda). NUNCA usa
        // contact.number como fallback: em contatos migrados pro sistema @lid do
        // WhatsApp, contact.number pode devolver o ID interno do lid (um número
        // gigante sem relação com o telefone real) em vez do telefone — melhor
        // cair no numLimpo (já resolvido via resolveJid) do que salvar esse lixo
        // como "nome" do contato.
        let nomeContato = numLimpo;
        try {
            const contact = await Promise.race([
                msg.getContact(),
                new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 2500))
            ]);
            nomeContato = contact.pushname || contact.name || numLimpo;
            nomeContatos.set(numLimpo, nomeContato);
        } catch (_) { }

        // BUG DE VERDADE encontrado: usava telefoneReal (ainda com @c.us/@lid
        // grudado) em vez de numLimpo — registerLead("5542984014994@c.us") e
        // registerLead("5542984014994") são DUAS chaves diferentes pro
        // leadsSet/tabela leads, mesmo sendo o mesmo contato. Cada mensagem
        // nova recriava um lead "fantasma" (sem matrícula/nascimento) por
        // cima do cadastro certo — foi o que aconteceu com o Henrique DEPOIS
        // de já mesclado: voltou a duplicar sozinho a cada mensagem.
        await registerLead(numLimpo);
        let texto = msg.body ? msg.body.trim().toLowerCase() : '';

        // Determina tipo da mensagem
        let tipoMsg = detectarTipoMsg(msg);

        // Áudio/nota de voz: transcreve via Whisper para o robô conseguir entender
        // e responder normalmente (regras exatas e IA). Sem API key configurada,
        // transcreverAudio() retorna null e a mensagem segue como antes (sem texto).
        let transcricaoAudio = null;
        if (tipoMsg === 'audio' && !texto) {
            transcricaoAudio = await transcreverAudio(msg);
            if (transcricaoAudio) texto = transcricaoAudio.trim().toLowerCase();
        }

        // msg.body pode "esvaziar" de forma assíncrona: mensagem de sincronização
        // chega com msg.type='chat' e corpo aparentemente presente, mas o Store
        // interno do WhatsApp Web só termina de classificar como ruído de
        // protocolo DEPOIS dos awaits acima (getChat/getContact/registerLead) —
        // o filtro lá em cima (linha ~3330) não pega isso porque roda cedo demais.
        // Rechecar aqui, na hora de salvar, pega o valor já estabilizado: se é
        // tipo texto (tipoMsg default) e não tem corpo real nem transcrição,
        // nunca foi uma mensagem de verdade — não vira conversa fantasma.
        if (tipoMsg === 'text' && !msg.body && !transcricaoAudio) return;

        // Salva na tabela de conversas (mensagens recebidas) — salvarNaConversa já
        // reabre a conversa automaticamente se ela tinha sido finalizada. A
        // mensagem aparece JÁ (com o texto/selo do tipo) sem esperar a mídia
        // baixar — baixarMidiaRecebida pode levar bastante tempo (retentativas
        // + timeout, ver comentário na função), e segurar a exibição da
        // mensagem inteira até isso terminar deixava a conversa "atrasada" no
        // painel. A mídia entra depois, em background, atualizando o balão já
        // exibido assim que (e se) o download terminar.
        const textoExibir = transcricaoAudio ? `🎤 ${transcricaoAudio}` : (msg.body || TIPO_LABEL_FALLBACK[tipoMsg] || '[mensagem sem texto]');
        const estavaFinalizada = await clienteEscreveuEmConversaFinalizada(numLimpo);
        const idConversa = await salvarNaConversa(numLimpo, nomeContato, 'in', textoExibir, tipoMsg, msg.timestamp, false, null, canal, msg.id?._serialized);
        // salvarNaConversa devolve null quando detecta duplicata (mesmo msg_id
        // ou mesmo texto/ts já salvo) — reenvio de histórico do WhatsApp Web
        // numa reconexão instável, por exemplo. SEM esse corte, o código
        // seguia em frente e chamava processarComoRobo de novo pra essa
        // "mensagem" repetida — o robô respondia de verdade (via WhatsApp)
        // outra vez pro mesmo cliente por reconexão, não só duplicava a
        // exibição no painel (foi exatamente o caso: mesma resposta do
        // operador saindo várias vezes de verdade).
        if (idConversa === null) return;
        if (msg.hasMedia && ['image', 'video', 'document', 'sticker'].includes(tipoMsg)) {
            baixarMidiaEAtualizarEmBackground(msg, idConversa, numLimpo);
        }

        // Ignora mensagens sem texto (stickers, imagens sem legenda, áudio sem transcrição)
        if (!texto && !msg.body) return;

        console.log(`📨 Mensagem de ${numLimpo} (${nomeContato}) via ${canal}: "${textoExibir}"`);
        io.emit('message_in', { from: numLimpo, nome: nomeContato, text: textoExibir, ts: Date.now() });

        // Comando interno TEMPORÁRIO de teste — não documentado pra clientes.
        // Mostra a resposta CRUA de gerarLinkPagamentoPixSantander pra
        // descobrir onde está o link/QR Code do Pix antes de expor isso de
        // verdade aos alunos. Roda sempre (ignora horário/modo humano) pra
        // facilitar teste. Remover depois que o campo do link for identificado.
        // Só faz sentido no client principal — número de disparo não precisa
        // desse atalho de debug.
        if (canal === 'whatsapp' && msg.body && msg.body.trim().toLowerCase().startsWith('/testepix')) {
            const matricula = msg.body.trim().slice('/testepix'.length).trim();
            if (!matricula) {
                await enviarResposta(msg, '❌ Uso: /testepix <matrícula>');
                return;
            }
            try {
                const aluno = await buscarAlunoPorMatricula(matricula);
                if (!aluno) {
                    await enviarResposta(msg, `❌ Nenhum aluno encontrado com a matrícula ${matricula}.`);
                    return;
                }
                const parcelas = await obterParcelasEmAberto(aluno.pessoa.codigo);
                console.log('🧪 [TESTE PIX] parcelas em aberto:', JSON.stringify(parcelas, null, 2));
                if (parcelas.length === 0) {
                    await enviarResposta(msg, '✅ Esse aluno não tem parcelas em aberto pra testar.');
                    return;
                }
                const parcela = parcelas[0];
                await enviarResposta(msg, `🧪 Parcela usada:\n${JSON.stringify(parcela)}`);
                const resultado = await gerarPixParcela(parcela.id);
                await enviarResposta(msg, `✅ Resultado:\n${JSON.stringify(resultado, null, 2)}`);
            } catch (err) {
                console.error('❌ [TESTE PIX] erro:', err.message);
                await enviarResposta(msg, `❌ Erro ao testar: ${err.message}`);
            }
            return;
        }

        // Mensagem "atrasada" (WhatsApp Web reenvia um lote de mensagens antigas
        // ao reconectar — reconhecido pelo próprio msg.timestamp, não pela hora
        // que chegou aqui): a conversa acima de já foi salva/fica visível pro
        // operador, mas o robô NÃO responde algo que o cliente mandou há muito
        // tempo — foi exatamente o bug relatado ("quando reconecta, o robô
        // responde mensagem antiga"), o WhatsApp Web sincronizando o histórico
        // como se fossem mensagens novas de verdade.
        const IDADE_MAXIMA_MSG_MS = 5 * 60 * 1000;
        if (msg.timestamp && (Date.now() - msg.timestamp * 1000) > IDADE_MAXIMA_MSG_MS) {
            console.log(`⏳ Mensagem antiga de ${numLimpo} (reenvio do WhatsApp ao reconectar) — robô não responde, só fica registrada.`);
            return;
        }

        if (await tratarComandoAplicativo({ canal, msg, texto, numLimpo, telefoneReal, nomeContato })) return;

        // Conversa assumida manualmente por um humano (botão "Assumir Conversa"
        // em Conversas): tem prioridade sobre horário e sobre o override global
        // "Ativar Robô" — enquanto assumida, o robô nunca responde esse contato.
        // NÃO entra na rede de segurança de 180s abaixo de propósito: quem clicou
        // "Assumir Conversa" fica com controle total — foi exatamente um robô
        // atravessando uma conversa assim que motivou essa distinção.
        const assumidaPorHumano = await db.get('SELECT 1 FROM conversas_humano WHERE telefone = ?', numLimpo);
        if (assumidaPorHumano) return;

        // Conversa finalizada: o robô só responde conversa aberta no Bate
        // Papo ao Vivo — ver clienteEscreveuEmConversaFinalizada. Também não
        // manda a mensagem de fora do horário nem agenda a rede de segurança.
        if (estavaFinalizada) {
            console.log(`🔕 ${numLimpo} escreveu numa conversa finalizada — reaberta pro atendente, robô não responde.`);
            return;
        }

        // Modo Humano (Horário de Funcionamento): a mensagem já foi salva em
        // "conversas" (o operador pode responder manualmente pelo painel), e o
        // robô não dispara regras/IA na hora — MAS agenda uma rede de segurança:
        // se ninguém responder dentro do prazo configurado, o robô assume mesmo
        // fora da janela dele (ver agendarFallbackHumano).
        const { modo, mensagemHumano, timezone } = await obterModoAtual(numLimpo);
        if (modo === 'humano') {
            const hoje = moment.tz(timezone || 'America/Sao_Paulo').format('YYYY-MM-DD');
            if (mensagemHumano && ultimaMsgModoHumano.get(numLimpo) !== hoje) {
                const mensagemHumanoFinal = await substituirPlaceholdersPessoais(mensagemHumano, numLimpo);
                const sentHumano = await enviarRespostaCanal(canal, msg, telefoneReal, mensagemHumanoFinal);
                if (sentHumano) {
                    ultimaMsgModoHumano.set(numLimpo, hoje);
                    await registrarMensagemEnviada(telefoneReal, mensagemHumanoFinal, nomeContato, idSerializado(sentHumano), false, 'text', null, canal);
                }
            }
            await agendarFallbackHumano(msg, numLimpo, texto, telefoneReal, nomeContato, canal);
            return;
        }

        await processarComoRobo(msg, numLimpo, texto, telefoneReal, nomeContato, canal);
    } catch (error) {
        console.error(`❌ Erro no processamento da mensagem (${canal}):`, error);
    }
}

client.on('message', async (msg) => {
    ultimaAtividadeMensagem = Date.now();
    await processarMensagemRecebida(msg, 'whatsapp');
});

// Reação a uma mensagem (❤️, 👍 etc) é um evento SEPARADO no WhatsApp — não
// passa por 'message'/'message_create'. Sem esse handler, uma conversa cuja
// última interação real foi uma reação (comum: cliente reage em vez de
// responder por texto) ficava "parada" no painel na última mensagem de texto
// enviada, enquanto no WhatsApp de verdade a conversa continuou depois disso —
// o painel parecia defasado mesmo com o horário das mensagens de texto certo.
client.on('message_reaction', async (reaction) => {
    try {
        if (!reaction.reaction) return; // reação removida (undo) — nada de novo pra mostrar
        const remoteChat = reaction.id?.remote;
        if (!remoteChat || remoteChat.endsWith('@g.us') || remoteChat.endsWith('@broadcast')) return;

        // O WhatsApp Web reenvia reações "antigas" (backlog) toda vez que a
        // sessão resincroniza — sem dedup, a MESMA reação vira uma linha nova
        // a cada reconexão/redeploy. msgId+quem reagiu+o emoji identifica a
        // reação de forma estável (o mesmo evento reenviado tem essa mesma
        // combinação sempre). idSerializado (não reaction.msgId?._serialized
        // direto) pelo mesmo motivo do resto do sistema — ver client.on
        // ('message_ack') mais acima.
        const chaveReacao = `${idSerializado(reaction.msgId) || ''}|${reaction.senderId || ''}|${reaction.reaction}`;
        // SELECT-depois-INSERT tinha uma corrida real: duas reações quase
        // simultâneas (comum logo após reconexão, quando o WhatsApp reenvia
        // backlog em rajada) podiam passar pelo SELECT antes de qualquer uma
        // confirmar o INSERT, e as duas seguiam pra salvarNaConversa — achado
        // ao vivo (mesma reação, mesmo milissegundo, duas linhas na conversa).
        // INSERT OR IGNORE sozinho é atômico: só uma das duas de fato insere
        // linha nova (changes > 0), a outra vê 0 e para aqui.
        const resultadoDedup = await db.run('INSERT OR IGNORE INTO reacoes_processadas (chave) VALUES (?)', chaveReacao);
        if (!resultadoDedup.changes) return;

        const telefoneResolvido = await resolveJid(remoteChat);
        const numLimpo = telefoneResolvido.replace('@c.us', '').replace('@lid', '');
        const nome = await resolverNomeContato(numLimpo);
        const direcao = reaction.id?.fromMe ? 'out' : 'in';
        await salvarNaConversa(numLimpo, nome, direcao, `Reagiu com ${reaction.reaction}`, 'reaction', reaction.timestamp);
    } catch (e) {
        console.error('Erro ao registrar reação:', e.message);
    }
});

// =====================================
// INICIALIZAÇÃO
// =====================================
(async () => {
    await initDB();
    if (PRINCIPAL_HABILITADO) {
        removerLocksChromeStale();
        armarInitWatchdog();
        console.log('⏱️ Watchdog de inicialização armado (90s).');
        // Único client.initialize() do arquivo sem .catch() até agora — uma
        // rejeição aqui (ex: TimeoutError do Puppeteer em Client.inject) virava
        // "unhandled rejection" sem acionar nenhuma recuperação, deixando o
        // painel preso em "Iniciando..." até alguém reiniciar na mão. Confirmado
        // ao vivo (2026-08-25): 3h+ travado sem NENHUMA tentativa de recuperação
        // nos logs. O timer do watchdog por si só deveria ter reiniciado mesmo
        // assim — mas registrar esse erro aqui garante visibilidade real do que
        // aconteceu, em vez de só um "unhandled rejection" solto no log.
        client.initialize().catch(err => console.error('Erro ao inicializar client no boot:', err.message));
    } else {
        console.log('🚫 Principal (pareamento via QR) desabilitado — só a API Oficial fica ativa.');
    }
    await garantirNumeroDisparoCloudApi();
    await reidratarPoolNaInicializacao();
    const PORT = process.env.PORT || 3000;
    server.listen(PORT, () => console.log(`🌐 Painel rodando em: http://localhost:${PORT}`));
})();

const shutdown = async () => {
    console.log('⏳ Desligando robô de forma segura...');
    await client.destroy();
    for (const entry of poolClients.values()) {
        if (entry.client) { try { await entry.client.destroy(); } catch (_) { } }
    }
    if (db) await db.close();
    process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
