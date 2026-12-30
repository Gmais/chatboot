// =====================================
// STORIES DO INSTAGRAM DA ACADEMIA (só leitura)
// =====================================
// Primeiro passo do módulo Instagram da TV Planeta Corpo (GymFit): descobrir se a Meta deixa ler os stories da conta com as conexões que já
// temos. A documentação descreve GET /{ig-user-id}/stories só no Facebook Login; o changelog de 30/07/2026 cita também o graph.instagram.com,
// que é a nossa conexão direta. Esta consulta tenta os dois caminhos e conta o que veio de cada um.
// O painel não tem login: token, legenda e endereço das mídias nunca saem daqui, só contagens e características dos arquivos.
const { graphRequest } = require('./instagram');

const CAMPOS = 'id,media_type,media_url,thumbnail_url,permalink,timestamp';
// A leitura pode existir só nas versões mais novas da API: tenta a que o sistema usa e as seguintes.
const VERSOES = ['v21.0', 'v25.0', 'v26.0'];
const MAX_PAGINAS = 5;
const MAX_MIDIAS = 60;
const MIDIAS_POR_VEZ = 6;
const PRAZO_MIDIA_MS = 15000;

const semToken = (texto, token) => String(texto || '').split(token || '\u0000').join('***').slice(0, 300);

async function lerStories(graph, { host, versao, conta, token, campos }) {
    const itens = [];
    let depois = null;
    for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
        const r = await graph('GET', `/${versao}/${conta}/stories`, {
            host, accessToken: token, params: { fields: campos, limit: '50', ...(depois ? { after: depois } : {}) },
        });
        itens.push(...(Array.isArray(r?.data) ? r.data : []));
        depois = r?.paging?.next ? r.paging.cursors?.after || null : null;
        if (!depois) return { itens, completo: true };
    }
    return { itens, completo: false };
}

// Um caminho (host + token). Para na primeira tentativa que trouxer stories; resposta vazia não encerra: outra versão pode trazer.
async function tentarCaminho(graph, { host, contas, token }) {
    const tentativas = [];
    for (const versao of VERSOES) {
        for (const { rotulo, conta } of contas) {
            try {
                const r = await lerStories(graph, { host, versao, conta, token, campos: CAMPOS });
                tentativas.push({ versao, conta: rotulo, stories: r.itens.length, completo: r.completo });
                if (r.itens.length) return { tentativas, itens: r.itens };
            } catch (e) {
                tentativas.push({ versao, conta: rotulo, erro: semToken(e.message, token) });
            }
        }
    }
    // Só erros: a consulta existe e o problema é algum campo pedido? Pede só o id.
    if (tentativas.every((t) => t.erro)) {
        try {
            const r = await lerStories(graph, { host, versao: VERSOES[0], conta: contas[0].conta, token, campos: 'id' });
            tentativas.push({ versao: VERSOES[0], conta: contas[0].rotulo, so_id: true, stories: r.itens.length });
        } catch (e) {
            tentativas.push({ versao: VERSOES[0], conta: contas[0].rotulo, so_id: true, erro: semToken(e.message, token) });
        }
    }
    return { tentativas, itens: [] };
}

// Pede só o primeiro byte: basta para saber o tipo, o tamanho, se outro site pode exibir (CORS/CORP) e até quando o endereço vale.
async function sondarMidia(url, buscar) {
    if (!url) return null;
    let base = {};
    try {
        const u = new URL(url);
        const oe = u.searchParams.get('oe');
        base = { servidor: u.hostname, vale_ate: oe && /^[0-9a-f]{8}$/i.test(oe) ? new Date(parseInt(oe, 16) * 1000).toISOString() : null };
        const r = await buscar(url, { headers: { range: 'bytes=0-0', origin: 'https://example.com' }, signal: AbortSignal.timeout(PRAZO_MIDIA_MS) });
        const total = (/\/(\d+)$/.exec(r.headers.get('content-range') || '') || [])[1] || r.headers.get('content-length');
        const dados = {
            status: r.status, tipo: r.headers.get('content-type'), bytes: total ? Number(total) : null,
            cors: r.headers.get('access-control-allow-origin'), corp: r.headers.get('cross-origin-resource-policy'),
        };
        await r.body?.cancel().catch(() => {});
        return { ...base, ...dados };
    } catch (e) {
        return { ...base, erro: String(e.message).slice(0, 120) };
    }
}

async function descreverStories(itens, buscar) {
    const saida = [];
    for (let i = 0; i < Math.min(itens.length, MAX_MIDIAS); i += MIDIAS_POR_VEZ) {
        saida.push(...await Promise.all(itens.slice(i, i + MIDIAS_POR_VEZ).map(async (s) => ({
            tipo: s.media_type || null,
            postado_em: s.timestamp || null,
            midia: await sondarMidia(s.media_url, buscar),
            capa: await sondarMidia(s.thumbnail_url, buscar),
        }))));
    }
    return saida;
}

/** direta = { token, userId } da conexão pelo Instagram; pagina = { token } da conexão antiga, pela Página do Facebook. */
async function diagnosticarStories({ direta, pagina }, { graph = graphRequest, buscar = fetch } = {}) {
    const caminhos = {};
    let itens = [];
    if (direta?.token) {
        const contas = [...(direta.userId ? [{ rotulo: 'id', conta: direta.userId }] : []), { rotulo: 'me', conta: 'me' }];
        const r = await tentarCaminho(graph, { host: 'graph.instagram.com', contas, token: direta.token });
        caminhos.instagram_login = r.tentativas;
        itens = r.itens;
    } else caminhos.instagram_login = 'sem conexão';

    // O segundo caminho roda sempre, para comparar as duas quantidades.
    if (pagina?.token) {
        try {
            const p = await graph('GET', 'me', { params: { fields: 'instagram_business_account' }, accessToken: pagina.token });
            const id = p?.instagram_business_account?.id;
            if (!id) caminhos.pagina_facebook = 'a Página conectada não informa uma conta do Instagram';
            else {
                const r = await tentarCaminho(graph, { host: 'graph.facebook.com', contas: [{ rotulo: 'id', conta: id }], token: pagina.token });
                caminhos.pagina_facebook = r.tentativas;
                if (!itens.length) itens = r.itens;
            }
        } catch (e) {
            caminhos.pagina_facebook = semToken(e.message, pagina.token);
        }
    } else caminhos.pagina_facebook = 'sem conexão';

    const stories = await descreverStories(itens, buscar);
    const datas = itens.map((s) => s.timestamp).filter(Boolean).sort((a, b) => new Date(a) - new Date(b));
    return {
        testado_em: new Date().toISOString(),
        caminhos,
        resumo: {
            total: itens.length,
            imagens: itens.filter((s) => s.media_type === 'IMAGE').length,
            videos: itens.filter((s) => s.media_type === 'VIDEO').length,
            sem_arquivo: itens.filter((s) => !s.media_url).length,
            sem_arquivo_mas_com_capa: itens.filter((s) => !s.media_url && s.thumbnail_url).length,
            mais_antigo: datas[0] || null,
            mais_novo: datas[datas.length - 1] || null,
        },
        stories,
    };
}

module.exports = { diagnosticarStories };
