// =====================================
// STORIES DO INSTAGRAM DA ACADEMIA (só leitura)
// =====================================
// Os stories no ar agora na conta conectada direto (Instagram Login), para o módulo Instagram da TV Planeta Corpo (GymFit).
// O que a Meta não entrega: transmissão ao vivo, repost feito à mão no aplicativo do Instagram ("Adicionar ao story") e o arquivo do vídeo com
// música do acervo do Instagram (vem só a capa). O que é publicado por sistema, como os reposts do painel de redes sociais, vem.
const { graphRequest } = require('./instagram');

const CAMPOS = 'id,media_type,media_url,thumbnail_url,timestamp';
const MAX_PAGINAS = 5;

// A mensagem de erro da Meta pode repetir o endereço chamado, e o token vai nele.
const semToken = (texto, token) => String(texto || '').split(token || '\u0000').join('***').slice(0, 300);

/**
 * conexao = { token, userId, username }. Devolve { usuario, lido_em, stories: [{ id, tipo, arquivo, capa, postado_em }] }, do mais antigo ao mais novo.
 * arquivo e capa são endereços do próprio Instagram, abertos e com prazo de validade: servem para mostrar na hora, não para guardar.
 */
async function lerStories({ token, userId, username }, { graph = graphRequest } = {}) {
    if (!token) throw Object.assign(new Error('Nenhum Instagram conectado direto. Abra /instagram/conectar.'), { semConexao: true });
    const itens = [];
    let depois = null;
    try {
        for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
            const r = await graph('GET', `${userId || 'me'}/stories`, {
                host: 'graph.instagram.com', accessToken: token, params: { fields: CAMPOS, limit: '50', ...(depois ? { after: depois } : {}) },
            });
            itens.push(...(Array.isArray(r?.data) ? r.data : []));
            depois = r?.paging?.next ? r.paging.cursors?.after || null : null;
            if (!depois) break;
        }
    } catch (e) {
        throw new Error(semToken(e.message, token));
    }
    const stories = itens
        .filter((s) => s.id && s.timestamp && (s.media_url || s.thumbnail_url))
        .map((s) => ({
            id: String(s.id),
            tipo: s.media_type === 'VIDEO' ? 'video' : 'imagem',
            arquivo: s.media_url || null,
            capa: s.thumbnail_url || null,
            postado_em: new Date(s.timestamp).toISOString(),
        }))
        .sort((a, b) => a.postado_em.localeCompare(b.postado_em));
    return { usuario: username || null, lido_em: new Date().toISOString(), stories };
}

module.exports = { lerStories };
