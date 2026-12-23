// =====================================
// INTEGRAÇÃO COM O WHATSAPP BUSINESS CLOUD API (API oficial da Meta)
// =====================================
// Credenciais (Token de Acesso / Phone Number ID / App Secret) NÃO ficam em
// variável de ambiente — vêm da tabela `configuracoes` (mesmo padrão já
// usado pro Instagram), passadas como parâmetro em cada chamada, pra dar pra
// trocar pela tela de Configurações sem precisar de redeploy.
const https = require('https');

const GRAPH_API_VERSION = 'v21.0';

// Mesmo padrão de chamada usado em instagram.js/pacto.js: módulo https
// nativo direto, sem depender de lib de terceiros só pra fazer uma chamada
// REST simples. Tem timeout de segurança — sem isso, se a Graph API aceitar
// a conexão e nunca responder, a chamada fica pendurada pra sempre.
const GRAPH_REQUEST_TIMEOUT_MS = 20000;

// `version` é opcional (default GRAPH_API_VERSION) — usado pelo Embedded
// Signup (ver trocarCodigoPorAccessTokenWhatsappCloud/inscreverWebhookWabaWhatsappCloud
// abaixo), que precisa da v25.0 exigida por esse fluxo, sem mexer na versão
// usada pelas chamadas já em produção.
function graphRequest(method, path, { params, body, accessToken, version, timeoutMs } = {}) {
    const limiteMs = timeoutMs || GRAPH_REQUEST_TIMEOUT_MS;
    const url = new URL(path, `https://graph.facebook.com/${version || GRAPH_API_VERSION}/`);
    Object.entries(params || {}).forEach(([key, value]) => url.searchParams.set(key, value));
    if (accessToken) url.searchParams.set('access_token', accessToken);
    const payload = body ? JSON.stringify(body) : null;

    return new Promise((resolve, reject) => {
        const req = https.request(url, {
            method,
            timeout: limiteMs,
            headers: {
                Accept: 'application/json',
                ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
            },
        }, (res) => {
            let data = '';
            res.on('data', (chunk) => { data += chunk; });
            res.on('end', () => {
                let parsed = null;
                try { parsed = data ? JSON.parse(data) : null; } catch (_) { /* corpo de erro às vezes não é JSON */ }
                if (res.statusCode < 200 || res.statusCode >= 300) {
                    const erro = new Error(parsed?.error?.message || data || `Erro HTTP ${res.statusCode}`);
                    // Detalhe completo da Meta (code/error_subcode/error_user_msg/fbtrace_id) à
                    // parte — a mensagem continua igual pra quem já compara o texto.
                    erro.graph = parsed?.error || null;
                    reject(erro);
                    return;
                }
                resolve(parsed);
            });
        });
        req.on('error', reject);
        req.on('timeout', () => req.destroy(new Error(`Timeout de ${limiteMs / 1000}s ao chamar a Graph API do WhatsApp Business`)));
        if (payload) req.write(payload);
        req.end();
    });
}

// Leitura (GET) de relatórios da Meta — custos, modelos, moeda. Essas consultas
// são pesadas (30 dias de dados diários) e a conexão às vezes cai no meio
// ("read ECONNRESET", timeout): tenta de novo até 2 vezes quando a falha é de
// REDE. Erro devolvido pela própria Meta (tem .graph) não é repetido — repetir
// não muda a resposta. Só pra GET: repetir um POST poderia duplicar um envio.
const GRAPH_RELATORIO_TIMEOUT_MS = 45000;
async function graphGetRelatorio(path, opcoes = {}) {
    let ultimoErro;
    for (let tentativa = 0; tentativa < 3; tentativa++) {
        try {
            return await graphRequest('GET', path, { timeoutMs: GRAPH_RELATORIO_TIMEOUT_MS, ...opcoes });
        } catch (e) {
            ultimoErro = e;
            if (e.graph) throw e;
            if (tentativa < 2) await new Promise(r => setTimeout(r, 1500 * (tentativa + 1)));
        }
    }
    throw ultimoErro;
}

// Manda uma mensagem de texto livre pro contato (telefone em formato E.164
// sem símbolos, ex: "5542999998888" — é o mesmo formato que já vem no
// webhook em mensagem.from). Fora da janela de 24h desde a última mensagem
// do cliente, a Meta rejeita texto livre (só aceita template aprovado) —
// essa Promise só rejeita normalmente, e quem chama trata isso como
// qualquer outra falha de envio, igual já acontece pro Instagram.
async function enviarMensagemWhatsappCloud(telefoneE164, texto, { accessToken, phoneNumberId } = {}) {
    if (!accessToken || !phoneNumberId) throw new Error('WhatsApp Business API não configurado: falta o Token de Acesso ou o Phone Number ID (ver Configurações).');
    return graphRequest('POST', `${phoneNumberId}/messages`, {
        accessToken,
        body: { messaging_product: 'whatsapp', to: telefoneE164, type: 'text', text: { body: texto, preview_url: false } },
    });
}

// Manda uma mensagem usando um template pré-aprovado pela Meta — único jeito
// de alcançar o contato fora da janela de 24h desde a última mensagem dele
// (texto livre é rejeitado nesse caso). `parametrosTexto` é um array na
// MESMA ordem das variáveis {{1}}, {{2}}... definidas no corpo do template
// aprovado (ver mensagens_personalizadas.template_whatsapp, que guarda essa
// ordem). Idioma sempre 'pt_BR' — mesmo usado na criação de todos os
// templates deste sistema.
// `headerImageUrl` (opcional): INCIDENTE 27/08 — templates com imagem no
// cabeçalho (ex: resgate_exalunos) sempre voltavam erro da Meta quando essa
// função só mandava o BODY, porque o cabeçalho HEADER/IMAGE do template é
// obrigatório em toda mensagem enviada por ele, não só na hora de aprovar. A
// falha derrubava a mensagem inteira pro fallback do WhatsApp Web sem
// ninguém perceber — a própria proteção da API Oficial não estava
// protegendo essa campanha. Precisa de uma URL pública (a Meta busca ela
// direto, não aceita path local) — quem chama monta a partir do
// RAILWAY_PUBLIC_DOMAIN + media_path da mensagem.
// `payloadsBotoes` (opcional): um payload por botão de resposta rápida do
// template, na mesma ordem dos botões aprovados — volta no webhook quando o
// contato toca no botão (ver Agenda de Avaliação, que embute o id do
// agendamento aqui). Sem ele, a Meta devolve o próprio texto do botão.
async function enviarTemplateWhatsappCloud(telefoneE164, templateNome, parametrosTexto, { accessToken, phoneNumberId } = {}, headerImageUrl = null, payloadsBotoes = null) {
    if (!accessToken || !phoneNumberId) throw new Error('WhatsApp Business API não configurado: falta o Token de Acesso ou o Phone Number ID (ver Configurações).');
    const parametros = (parametrosTexto || []).map(valor => ({ type: 'text', text: String(valor ?? '').trim() || '-' }));
    const components = [
        ...(headerImageUrl ? [{ type: 'header', parameters: [{ type: 'image', image: { link: headerImageUrl } }] }] : []),
        ...(parametros.length > 0 ? [{ type: 'body', parameters: parametros }] : []),
        ...(payloadsBotoes || []).map((payload, i) => ({
            type: 'button', sub_type: 'quick_reply', index: String(i),
            parameters: [{ type: 'payload', payload: String(payload) }],
        })),
    ];
    return graphRequest('POST', `${phoneNumberId}/messages`, {
        accessToken,
        body: {
            messaging_product: 'whatsapp',
            to: telefoneE164,
            type: 'template',
            template: {
                name: templateNome,
                language: { code: 'pt_BR' },
                ...(components.length > 0 ? { components } : {}),
            },
        },
    });
}

// Submete um template NOVO pra aprovação da Meta (fica em PENDING até alguém
// do lado da Meta revisar — pode levar de minutos a dias; quem chama precisa
// checar o status depois, isso aqui só cria a submissão). `variaveis` é a
// lista ordenada dos nomes de placeholder (ex: ['nome','matricula']) — vira
// {{1}}, {{2}}... no corpo, na mesma ordem, e cada uma ganha um valor de
// exemplo genérico só pra passar na validação da Meta (exigido pra aprovar,
// não aparece pro contato real). category precisa bater com o TIPO de
// conteúdo (MARKETING pra promocional/reengajamento, UTILITY pra
// transacional/administrativo) — categoria errada é motivo comum de rejeição.
const EXEMPLOS_POR_VARIAVEL = {
    nome: 'Maria', nome_completo: 'Maria Silva', matricula: '12345',
    parcelas: '2', valor: 'R$ 150,00', dias_atrasados: '5',
    horario: '14:00', professor: 'João', dia: 'hoje', saudacao: 'Bom dia',
    link_contrato: 'https://gymfit-web-seven.vercel.app/assinar/AbCdEfGh1234', dias_vencido: '15',
    dias_em_atraso: '5 dias', valor_em_reais: '150,00', // mensagem de atraso com os botões Pagar e Renegociar
};
// `botoes` (opcional): textos dos botões de resposta rápida (QUICK_REPLY),
// até 25 caracteres cada, sem emoji.
async function criarTemplateWhatsappCloud(nomeTemplate, category, corpoComVariaveisPosicionais, variaveis, { accessToken, wabaId } = {}, botoes = []) {
    if (!accessToken || !wabaId) throw new Error('WhatsApp Business API não configurado: falta o Token de Acesso ou o WABA ID (ver Configurações).');
    const exemplos = (variaveis || []).map(v => EXEMPLOS_POR_VARIAVEL[v] || 'Exemplo');
    return graphRequest('POST', `${wabaId}/message_templates`, {
        accessToken,
        body: {
            name: nomeTemplate,
            language: 'pt_BR',
            category,
            components: [
                {
                    type: 'BODY',
                    text: corpoComVariaveisPosicionais,
                    ...(exemplos.length > 0 ? { example: { body_text: [exemplos] } } : {}),
                },
                ...(botoes.length > 0 ? [{ type: 'BUTTONS', buttons: botoes.map(text => ({ type: 'QUICK_REPLY', text })) }] : []),
            ],
        },
    });
}

// Copia um template JÁ EXISTENTE (como veio de listarTemplatesWhatsappCloud) pra
// OUTRA WABA, com o mesmo nome, categoria, corpo, exemplos e botões — usado pra
// o número em Coexistência (WABA própria) poder mandar as mesmas mensagens que a
// WABA principal já tem aprovadas. Template é por WABA: nome igual em contas
// diferentes não conflita. Cabeçalho de mídia fica de fora (precisa de upload de
// exemplo): quem chama checa antes (templateTemHeader).
function templateTemHeader(template) {
    return (template?.components || []).some(c => c.type === 'HEADER');
}
async function copiarTemplateParaWabaWhatsappCloud(template, { accessToken, wabaId } = {}) {
    if (!accessToken || !wabaId) throw new Error('WhatsApp Business API não configurado: falta o Token de Acesso ou o WABA ID.');
    if (templateTemHeader(template)) throw new Error(`o template "${template.name}" tem cabeçalho — copia automática não suporta`);
    const components = (template.components || [])
        .filter(c => ['BODY', 'FOOTER', 'BUTTONS'].includes(c.type))
        .map(c => c.type === 'BUTTONS'
            ? { type: 'BUTTONS', buttons: (c.buttons || []).map(b => ({ type: b.type, text: b.text })) }
            : c);
    return graphRequest('POST', `${wabaId}/message_templates`, {
        accessToken,
        body: { name: template.name, language: template.language || 'pt_BR', category: template.category, components },
    });
}

// Mensagem com até 3 botões de resposta (interactive/button) — texto livre,
// então só funciona DENTRO da janela de 24h (usado como resposta a algo que
// o contato acabou de mandar). `botoes` = [{ id, titulo }], título com até
// 20 caracteres; o id volta no webhook em interactive.button_reply.id.
async function enviarBotoesWhatsappCloud(telefoneE164, texto, botoes, { accessToken, phoneNumberId } = {}) {
    if (!accessToken || !phoneNumberId) throw new Error('WhatsApp Business API não configurado: falta o Token de Acesso ou o Phone Number ID (ver Configurações).');
    return graphRequest('POST', `${phoneNumberId}/messages`, {
        accessToken,
        body: {
            messaging_product: 'whatsapp',
            to: telefoneE164,
            type: 'interactive',
            interactive: {
                type: 'button',
                body: { text: texto },
                action: { buttons: botoes.map(b => ({ type: 'reply', reply: { id: b.id, title: b.titulo } })) },
            },
        },
    });
}

// Arquivo mandado pelo atendente no Bate Papo. Sobe pra Meta primeiro
// (POST /{phone-number-id}/media) e manda a mensagem pelo id devolvido — em
// vez de por link, como o cabeçalho de imagem dos templates — pra um formato
// que a Meta não aceita dar erro NA HORA, no toast do painel, e não
// "enviar" e falhar depois. Texto livre: mesma regra da janela de 24h.
// Multipart via fetch/FormData nativos do Node (>= 18) — montar isso na mão
// em cima do graphRequest não compensa.
const MIDIA_UPLOAD_TIMEOUT_MS = 60000;

// Imagem só jpeg/png até 5MB; vídeo mp4/3gpp e áudio até 16MB (limites da
// Meta pra cada tipo). Fora disso vai como documento, que aceita mais
// formatos e até 100MB.
function tipoMensagemMidiaWhatsappCloud(mimeType, tamanho) {
    const mb = tamanho / 1048576;
    if (['image/jpeg', 'image/png'].includes(mimeType) && mb <= 5) return 'image';
    if (['video/mp4', 'video/3gpp'].includes(mimeType) && mb <= 16) return 'video';
    if (/^audio\/(aac|amr|mpeg|mp4|ogg)$/.test(mimeType) && mb <= 16) return 'audio';
    return 'document';
}

async function enviarArquivoWhatsappCloud(telefoneE164, { buffer, mimeType, nomeArquivo, legenda }, { accessToken, phoneNumberId } = {}) {
    if (!accessToken || !phoneNumberId) throw new Error('WhatsApp Business API não configurado: falta o Token de Acesso ou o Phone Number ID (ver Configurações).');
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mimeType);
    form.append('file', new Blob([buffer], { type: mimeType }), nomeArquivo);
    const resp = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/media`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
        body: form,
        signal: AbortSignal.timeout(MIDIA_UPLOAD_TIMEOUT_MS),
    });
    const upload = await resp.json().catch(() => null);
    if (!resp.ok || !upload?.id) throw new Error(upload?.error?.message || `Erro HTTP ${resp.status} ao subir o arquivo pra Meta.`);

    const tipo = tipoMensagemMidiaWhatsappCloud(mimeType, buffer.length);
    const midia = { id: upload.id };
    if (legenda && tipo !== 'audio') midia.caption = legenda; // áudio não aceita legenda
    if (tipo === 'document') midia.filename = nomeArquivo;
    return graphRequest('POST', `${phoneNumberId}/messages`, {
        accessToken,
        body: { messaging_product: 'whatsapp', to: telefoneE164, type: tipo, [tipo]: midia },
    });
}

// Lista os templates da conta com nome/status/categoria — usado pra checar se
// um template submetido já foi aprovado (a Meta não avisa por conta própria
// nesse fluxo, só dá pra saber perguntando).
async function listarTemplatesWhatsappCloud({ accessToken, wabaId } = {}) {
    if (!accessToken || !wabaId) throw new Error('WhatsApp Business API não configurado: falta o Token de Acesso ou o WABA ID (ver Configurações).');
    const resultado = await graphGetRelatorio(`${wabaId}/message_templates`, {
        accessToken,
        params: { fields: 'id,name,status,category,language,components', limit: 250 },
    });
    return resultado?.data || [];
}

// Custo REAL cobrado pela Meta por Template (template_analytics, dados diários
// em UTC, até 90 dias pra trás). Só responde depois que as estatísticas de
// modelos forem ativadas na WABA (ativarEstatisticasTemplatesWhatsappCloud).
// A Meta aceita no máximo 10 template_ids por chamada. Devolve
// Map(template_id → { custo, enviados, entregues }).
async function custoTemplatesWhatsappCloud(templateIds, inicioUnix, fimUnix, { accessToken, wabaId } = {}) {
    const porTemplate = new Map();
    porTemplate.amostra = null; // 1º ponto cru da Meta, pra diagnóstico (/api/custos-envio?debug=1)
    const somar = (p) => {
        if (!p?.template_id) return;
        if (!porTemplate.amostra) porTemplate.amostra = p;
        const atual = porTemplate.get(String(p.template_id)) || { custo: 0, enviados: 0, entregues: 0 };
        atual.enviados += Number(p.sent) || 0;
        atual.entregues += Number(p.delivered) || 0;
        atual.custo += Number((p.cost || []).find(c => c.type === 'amount_spent')?.value) || 0;
        porTemplate.set(String(p.template_id), atual);
    };
    // A documentação mostra os parâmetros em formatos diferentes na tabela e no
    // exemplo (DAILY x daily, lista com vírgula x array JSON). Tenta cada formato
    // na 1ª chamada e segue com o primeiro que a Meta aceitar.
    const formatos = [
        { granularity: 'DAILY', metric_types: 'COST,SENT,DELIVERED' },
        { granularity: 'DAILY', metric_types: '["COST","SENT","DELIVERED"]' },
        { granularity: 'daily', metric_types: 'cost,sent,delivered' },
    ];
    let formato = null;
    const consultar = async (params) => {
        if (formato) return graphGetRelatorio(`${wabaId}/template_analytics`, { accessToken, params: { ...params, ...formato } });
        let ultimoErro;
        for (const f of formatos) {
            try {
                const r = await graphGetRelatorio(`${wabaId}/template_analytics`, { accessToken, params: { ...params, ...f } });
                formato = f;
                return r;
            } catch (e) {
                ultimoErro = e;
                // Só tenta o próximo formato quando a Meta RECUSOU os parâmetros.
                // Falha de rede/timeout não tem a ver com o formato — antes isso
                // multiplicava cada timeout por 3 e a consulta do mês passava de 4 min.
                if (!e.graph) throw e;
            }
        }
        throw ultimoErro;
    };
    const LIMITE_PAGINAS = 100;
    for (let i = 0; i < templateIds.length; i += 10) {
        const lote = templateIds.slice(i, i + 10);
        let after = null;
        const cursoresVistos = new Set();
        let paginas = 0;
        do {
            const resultado = await consultar({ start: inicioUnix, end: fimUnix, template_ids: `[${lote.join(',')}]`, ...(after ? { after } : {}) });
            for (const bloco of resultado?.data || []) {
                if (Array.isArray(bloco.data_points)) bloco.data_points.forEach(somar);
                else somar(bloco);
            }
            after = resultado?.paging?.next ? resultado?.paging?.cursors?.after : null;
            paginas++;
            // Trava: cursor repetido (a página voltaria a ser somada) ou páginas
            // demais — a Meta já devolveu cursor igual e o laço nunca terminava.
            if (after && (cursoresVistos.has(after) || paginas >= LIMITE_PAGINAS)) {
                throw new Error(`template_analytics: paginação da Meta não terminou (página ${paginas}, cursor repetido ou acima de ${LIMITE_PAGINAS}).`);
            }
            if (after) cursoresVistos.add(after);
        } while (after);
    }
    return porTemplate;
}

// Custo TOTAL da WABA no período (pricing_analytics — por categoria, sem
// divisão por Template). Usado pra conta em Coexistência, onde a Meta não
// libera template_analytics ("can not be performed on SMB business type").
// Devolve { custo, volume, amostra }.
async function custoTotalWabaWhatsappCloud(inicioUnix, fimUnix, { accessToken, wabaId } = {}) {
    const resultado = await graphGetRelatorio(`${wabaId}`, {
        accessToken,
        params: { fields: `pricing_analytics.start(${inicioUnix}).end(${fimUnix}).granularity(DAILY).metric_types(["COST","VOLUME"])` },
    });
    let custo = 0, volume = 0, amostra = null;
    for (const bloco of resultado?.pricing_analytics?.data || []) {
        for (const p of bloco.data_points || []) {
            if (!amostra) amostra = p;
            custo += Number(p.cost) || 0;
            volume += Number(p.volume) || 0;
        }
    }
    return { custo, volume, amostra };
}

// Moeda da conta de cobrança da WABA (ex: "BRL", "USD") — o custo vem nela.
async function moedaWabaWhatsappCloud({ accessToken, wabaId } = {}) {
    const resultado = await graphGetRelatorio(`${wabaId}`, { accessToken, params: { fields: 'currency' } });
    return resultado?.currency || null;
}

// Liga as estatísticas de modelos na WABA. IRREVERSÍVEL do lado da Meta
// ("Once confirmed, template analytics cannot be disabled") e passa a contar
// cliques em botões de link — por isso só roda pelo botão do Painel, com
// confirmação explícita. Só captura dali pra frente.
async function ativarEstatisticasTemplatesWhatsappCloud({ accessToken, wabaId } = {}) {
    return graphRequest('POST', `${wabaId}`, { accessToken, params: { is_enabled_for_insights: 'true' } });
}

// =====================================
// EMBEDDED SIGNUP COM COEXISTÊNCIA (CoEx) — conecta o WhatsApp Business App
// já usado no celular ao Cloud API sem desconectar ele (ver /signup e as
// rotas /whatsapp/exchange-token e /whatsapp/coex-assets em chatbot.js).
// App ID não é segredo (já vai exposto no HTML público do fluxo de login,
// como qualquer client_id OAuth) — só o App Secret (WA_APP_SECRET, em
// variável de ambiente) precisa ficar fora do código/banco.
const EMBEDDED_SIGNUP_APP_ID = '1706771480627522';
const EMBEDDED_SIGNUP_GRAPH_VERSION = 'v25.0';

// O `code` devolvido pelo FB.login() expira em ~30s — quem chama precisa
// repassar pra cá sem atrasos (nada de fila/retry aqui).
async function trocarCodigoPorAccessTokenWhatsappCloud(code, appSecret) {
    if (!appSecret) throw new Error('WA_APP_SECRET não configurado no ambiente.');
    if (!code) throw new Error('code é obrigatório.');
    return graphRequest('GET', 'oauth/access_token', {
        version: EMBEDDED_SIGNUP_GRAPH_VERSION,
        params: { client_id: EMBEDDED_SIGNUP_APP_ID, client_secret: appSecret, code },
    });
}

// Sem isso, a WABA conectada via Embedded Signup não manda webhook nenhum
// pro nosso endpoint (mensagem recebida, status de entrega) — a inscrição
// não é automática só por ter feito o login.
async function inscreverWebhookWabaWhatsappCloud(wabaId, accessToken) {
    if (!wabaId || !accessToken) throw new Error('wabaId e accessToken são obrigatórios.');
    return graphRequest('POST', `${wabaId}/subscribed_apps`, {
        version: EMBEDDED_SIGNUP_GRAPH_VERSION,
        accessToken,
    });
}

// Consulta direto na Meta o status atual do número (não depende de nada que
// a gente tenha salvo localmente) — usado pra confirmar se o Embedded
// Signup com Coexistência realmente terminou do lado da Meta, já que o
// evento FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING acontece só no navegador
// (a gente não tem log server-side de qual evento disparou).
async function consultarStatusNumeroWhatsappCloud(phoneNumberId, accessToken) {
    if (!phoneNumberId || !accessToken) throw new Error('phoneNumberId e accessToken são obrigatórios.');
    return graphRequest('GET', phoneNumberId, {
        version: EMBEDDED_SIGNUP_GRAPH_VERSION,
        accessToken,
        params: { fields: 'display_phone_number,verified_name,quality_rating,platform_type,code_verification_status,is_pin_enabled,messaging_limit_tier' },
    });
}

// Lista TODOS os números já registrados na WABA (não só o que está salvo em
// `configuracoes`) — usado pra checar se um número que passou pelo
// Embedded Signup já apareceu do lado da Meta mesmo que o nosso backend
// nunca tenha recebido o POST /whatsapp/coex-assets pra ele (o wabaId
// salvo localmente já é o mesmo da conta, então dá pra listar mesmo sem o
// phone_number_id do número novo).
async function listarNumerosWabaWhatsappCloud(wabaId, accessToken) {
    if (!wabaId || !accessToken) throw new Error('wabaId e accessToken são obrigatórios.');
    const resultado = await graphRequest('GET', `${wabaId}/phone_numbers`, {
        version: EMBEDDED_SIGNUP_GRAPH_VERSION,
        accessToken,
        params: { fields: 'id,display_phone_number,verified_name,quality_rating,platform_type,code_verification_status' },
    });
    return resultado?.data || [];
}

// Baixa uma mídia recebida pelo webhook (imagem, documento, áudio, vídeo,
// figurinha) — o webhook só traz o id dela, não o arquivo. São duas etapas:
// GET /{media-id} devolve uma URL temporária (vale ~5 min) + mime_type +
// tamanho, e o arquivo sai dessa URL, que exige o token no header
// Authorization (não aceita ?access_token= como o resto da Graph API).
// `tamanhoMaximo` evita encher o volume do Railway com documento grande
// (a Meta aceita até 100MB) — acima disso rejeita antes de baixar.
const MIDIA_DOWNLOAD_TIMEOUT_MS = 60000;
async function baixarMidiaWhatsappCloud(mediaId, { accessToken } = {}, tamanhoMaximo = Infinity) {
    if (!mediaId || !accessToken) throw new Error('mediaId e accessToken são obrigatórios.');
    const info = await graphRequest('GET', String(mediaId), { accessToken });
    if (!info?.url) throw new Error('Graph API não devolveu a URL da mídia.');
    if (Number(info.file_size) > tamanhoMaximo) {
        throw new Error(`mídia de ${(Number(info.file_size) / 1048576).toFixed(1)}MB passa do limite de ${(tamanhoMaximo / 1048576).toFixed(0)}MB.`);
    }

    const baixar = (url, redirecionamentos = 0) => new Promise((resolve, reject) => {
        const req = https.get(url, {
            timeout: MIDIA_DOWNLOAD_TIMEOUT_MS,
            // Sem User-Agent o servidor de mídia da Meta às vezes responde
            // uma página HTML em vez do arquivo.
            headers: { Authorization: `Bearer ${accessToken}`, 'User-Agent': 'BotPro/1.0' },
        }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirecionamentos < 3) {
                res.resume();
                resolve(baixar(new URL(res.headers.location, url), redirecionamentos + 1));
                return;
            }
            if (res.statusCode < 200 || res.statusCode >= 300) {
                res.resume();
                reject(new Error(`Erro HTTP ${res.statusCode} ao baixar a mídia.`));
                return;
            }
            const partes = [];
            res.on('data', (chunk) => partes.push(chunk));
            res.on('end', () => resolve(Buffer.concat(partes)));
            res.on('error', reject);
        });
        req.on('error', reject);
        req.on('timeout', () => req.destroy(new Error(`Timeout de ${MIDIA_DOWNLOAD_TIMEOUT_MS / 1000}s ao baixar a mídia.`)));
    });

    const buffer = await baixar(info.url);
    if (!buffer.length) throw new Error('mídia veio vazia.');
    return { buffer, mimeType: info.mime_type || null };
}

module.exports = {
    enviarMensagemWhatsappCloud,
    enviarTemplateWhatsappCloud,
    enviarBotoesWhatsappCloud,
    enviarArquivoWhatsappCloud,
    criarTemplateWhatsappCloud,
    listarTemplatesWhatsappCloud,
    custoTemplatesWhatsappCloud,
    custoTotalWabaWhatsappCloud,
    moedaWabaWhatsappCloud,
    ativarEstatisticasTemplatesWhatsappCloud,
    copiarTemplateParaWabaWhatsappCloud,
    trocarCodigoPorAccessTokenWhatsappCloud,
    inscreverWebhookWabaWhatsappCloud,
    consultarStatusNumeroWhatsappCloud,
    listarNumerosWabaWhatsappCloud,
    baixarMidiaWhatsappCloud,
};
