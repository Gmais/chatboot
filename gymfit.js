// =====================================
// INTEGRAÇÃO COM O GYMFIT (substitui tudo o que o chatbot fazia na Pacto: consultas, matrícula de aluno novo e Pix)
// =====================================
// Fala com /integrations/chatbot do GymFit (chave GYMFIT_API_KEY) e devolve os dados NO MESMO FORMATO que pacto.js
// devolvia (aluno.pessoa.nome, situacao.codigo === 'AT', parcelas com valor/vencida/dataVencimentoDt, contratos com vigenciaDe/
// vigenciaAteAjustada em epoch ms...), para o resto do chatbot continuar igual. Nomes das funções idênticos aos de pacto.js.
//
// Identificador do aluno = matrícula. O "código de pessoa" (aluno.pessoa.codigo) e o "código de cliente" (aluno.codigo) são a própria matrícula
// (número), então obterParcelasEmAberto(aluno.pessoa.codigo) e buscarAlunoPorCodigo(...) funcionam sem a Pacto.
//
// ATENÇÃO: o GymFit é a fonte; sem GYMFIT_API_KEY toda consulta falha com erro claro (o chatbot trata como "não consegui consultar").
// Nada novo para configurar: a chave é a MESMA GYMFIT_API_KEY que o GymFit já usa para falar com o chatbot (no GymFit é CHATBOOT_API_KEY), e o
// endereço padrão é o da API do GymFit (GYMFIT_URL só se precisar apontar para outro, ex.: testes).
const GYMFIT_BASE_URL = (process.env.GYMFIT_URL || 'https://gymfit-api-ten.vercel.app').replace(/\/+$/, '');
const GYMFIT_ACCESS_KEY = process.env.GYMFIT_API_KEY;
const GYMFIT_REQUEST_TIMEOUT_MS = 20000;

class GymfitNaoEncontrado extends Error {}
class GymfitErroDefinitivo extends Error {
    constructor(mensagem, status, detalhes) { super(mensagem); this.status = status; this.detalhes = detalhes; }
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// Chamada ao GymFit. GET tenta 1 vez mais em falha de rede ou 502/503/504 (a API "acorda" na Vercel); POST NUNCA repete (não duplica cadastro).
// GET 404 vira GymfitNaoEncontrado; qualquer outra recusa do GymFit vira GymfitErroDefinitivo (com .status e .detalhes, ex.: CPF já cadastrado).
async function gymfitRequest(method, path, body) {
    if (!GYMFIT_ACCESS_KEY) throw new GymfitErroDefinitivo('GymFit não configurado: defina GYMFIT_API_KEY.', 0);
    const tentativas = method === 'GET' ? 2 : 1;
    let ultimoErro;
    for (let tentativa = 0; tentativa < tentativas; tentativa++) {
        if (tentativa > 0) await esperar(800);
        try {
            const res = await fetch(`${GYMFIT_BASE_URL}${path}`, {
                method,
                headers: { Authorization: `Bearer ${GYMFIT_ACCESS_KEY}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
                body: body ? JSON.stringify(body) : undefined,
                signal: AbortSignal.timeout(GYMFIT_REQUEST_TIMEOUT_MS)
            });
            if (res.status === 404 && method === 'GET') throw new GymfitNaoEncontrado('Aluno não encontrado no GymFit');
            if ([502, 503, 504].includes(res.status)) { ultimoErro = new Error(`GymFit indisponível (HTTP ${res.status})`); continue; }
            const texto = await res.text();
            let corpo = null;
            try { corpo = texto ? JSON.parse(texto) : null; } catch (_) { /* corpo não-JSON: segue com o texto cru na mensagem */ }
            if (!res.ok) throw new GymfitErroDefinitivo(corpo?.erro || texto || `Erro HTTP ${res.status} ao falar com o GymFit`, res.status, corpo?.detalhes);
            return corpo;
        } catch (e) {
            if (e instanceof GymfitNaoEncontrado || e instanceof GymfitErroDefinitivo) throw e; // resposta do GymFit (não repete)
            ultimoErro = e; // rede/timeout
        }
    }
    throw ultimoErro;
}
const gymfitGet = (path) => gymfitRequest('GET', path);

// 'YYYY-MM-DD' -> epoch ms em America/Sao_Paulo (sem horário de verão desde 2019: -03:00). fimDoDia=true vale o último instante do dia.
const dataParaMs = (ymd, fimDoDia = false) => ymd ? new Date(`${String(ymd).slice(0, 10)}T${fimDoDia ? '23:59:59.999' : '00:00:00.000'}-03:00`).getTime() : null;
const dataBR = (ymd) => ymd ? String(ymd).slice(0, 10).split('-').reverse().join('/') : null;

const SITUACOES = {
    ativo: { codigo: 'AT', descricao: 'Ativo' },
    suspenso: { codigo: 'SU', descricao: 'Suspenso' },
    inativo: { codigo: 'IN', descricao: 'Inativo' }
};
const ROTULO_AFASTAMENTO = { ferias: 'férias', trancamento: 'trancamento', atestado: 'atestado' };

function converterAluno(a) {
    const base = SITUACOES[a.situacao] || SITUACOES.inativo;
    const situacao = a.situacao === 'suspenso' && a.afastamento
        ? { ...base, descricao: `Suspenso (${ROTULO_AFASTAMENTO[a.afastamento] || a.afastamento})` }
        : base;
    return {
        codigo: a.matricula,
        matricula: String(a.matricula).padStart(6, '0'),
        pessoa: {
            codigo: a.matricula,
            nome: a.nome,
            datanasc: a.nascimento || null,
            telefones: a.telefone ? [{ numero: a.telefone }] : []
        },
        situacao
    };
}

// Busca o cadastro do aluno pela matrícula. Retorna null se não houver aluno com essa matrícula.
async function buscarAlunoPorMatricula(matricula) {
    const numero = String(matricula ?? '').replace(/\D/g, '');
    if (!numero) return null;
    try {
        return converterAluno(await gymfitGet(`/integrations/chatbot/alunos/${numero}`));
    } catch (e) {
        if (e instanceof GymfitNaoEncontrado) return null;
        throw e;
    }
}

// Vínculos antigos guardam códigos da Pacto, que não valem no GymFit: por isso o fluxo do WhatsApp busca pela matrícula do vínculo.
// Esta função aceita a matrícula (que é o "código" do aluno no GymFit).
async function buscarAlunoPorCodigo(codigo) {
    return buscarAlunoPorMatricula(codigo);
}

// Parcelas em aberto + pagamentos dos últimos 7 dias, numa chamada só. pagasRecentes é null quando o GymFit ainda não manda o campo (versão antiga).
async function obterSituacaoFinanceira(codigoPessoa) {
    const numero = String(codigoPessoa ?? '').replace(/\D/g, '');
    if (!numero) return { abertas: [], pagasRecentes: [] };
    try {
        const { parcelas, pagas_recentes } = await gymfitGet(`/integrations/chatbot/alunos/${numero}/parcelas`);
        return {
            abertas: (parcelas || []).map(p => ({
                id: p.id, // usado para gerar o Pix da parcela (gerarPixParcela)
                descricao: p.descricao,
                valor: p.valor_centavos / 100,
                dataVencimento: dataBR(p.vencimento),
                dataVencimentoDt: dataParaMs(p.vencimento),
                vencida: !!p.vencida
            })),
            pagasRecentes: Array.isArray(pagas_recentes) ? pagas_recentes.map(p => ({
                descricao: p.descricao,
                valor: p.valor_pago_centavos / 100,
                pagoEm: dataBR(p.pago_em),
                forma: p.forma || null
            })) : null
        };
    } catch (e) {
        if (e instanceof GymfitNaoEncontrado) return { abertas: [], pagasRecentes: [] };
        throw e;
    }
}

// Parcelas em aberto (não pagas) — mesmo formato da Pacto: valor em reais, dataVencimento "DD/MM/AAAA", dataVencimentoDt em epoch ms.
async function obterParcelasEmAberto(codigoPessoa) {
    return (await obterSituacaoFinanceira(codigoPessoa)).abertas;
}

// Contratos ativos (vigente + renovações já lançadas). situacao 'AT' em todos (o GymFit só devolve os ativos); vigenciaAteAjustada = último
// instante do dia de término (já inclui bônus/férias/trancamento).
async function contratosDoAluno(matricula) {
    const numero = String(matricula ?? '').replace(/\D/g, '');
    if (!numero) return { aluno: null, contratos: [] };
    try {
        const r = await gymfitGet(`/integrations/chatbot/alunos/${numero}/contratos`);
        return { aluno: r.aluno || null, contratos: r.contratos || [] };
    } catch (e) {
        if (e instanceof GymfitNaoEncontrado) return { aluno: null, contratos: [] };
        throw e;
    }
}

async function obterContratosPorMatricula(matricula) {
    const { aluno, contratos } = await contratosDoAluno(matricula);
    return contratos.map(c => ({
        codigo: c.id,
        situacao: 'AT',
        vigenciaDe: dataParaMs(c.inicio),
        vigenciaAteAjustada: dataParaMs(c.fim, true),
        descricaoPlano: c.plano,
        pessoaDTO: { nome: aluno },
        // extras do GymFit, usados por obterDetalheContrato/obterOperacoesContrato
        _carenciaDias: c.dias_ferias_permitidos,
        _operacoes: c.operacoes || []
    }));
}

// O GymFit já devolveu tudo junto em obterContratosPorMatricula: guardamos por alguns segundos para o fluxo "contratos -> operações -> detalhe"
// (montarContextoContratoIA) não precisar chamar 3 vezes.
const cacheContratos = new Map(); // codigoContrato -> { em, contrato }
const CACHE_CONTRATO_MS = 60 * 1000;
const guardarContratos = (lista) => { const em = Date.now(); for (const c of lista) cacheContratos.set(c.codigo, { em, contrato: c }); };
const contratoDoCache = (codigo) => {
    const x = cacheContratos.get(codigo);
    return x && Date.now() - x.em < CACHE_CONTRATO_MS ? x.contrato : null;
};

const obterContratosPorMatriculaComCache = async (matricula) => {
    const lista = await obterContratosPorMatricula(matricula);
    guardarContratos(lista);
    return lista;
};

// Detalhe de um contrato: só o que o chatbot usa (contratoDuracao.carencia = dias de férias que o plano permite).
async function obterDetalheContrato(codigoContrato) {
    const c = contratoDoCache(codigoContrato);
    if (!c) return null;
    return { codigo: c.codigo, contratoDuracao: { carencia: c._carenciaDias ?? null } };
}

const TIPOS_OPERACAO = { ferias: 'Férias', trancamento: 'Trancamento', atestado: 'Atestado', bonus: 'Bônus' };

// Operações lançadas no contrato (férias, trancamento, atestado, bônus) — mesmos campos da Pacto.
async function obterOperacoesContrato(codigoContrato) {
    const c = contratoDoCache(codigoContrato);
    if (!c) return [];
    return c._operacoes.map(o => ({
        tipoOperacao: o.tipo,
        tipoOperacaoApresentar: TIPOS_OPERACAO[o.tipo] || o.tipo,
        diasOperacao: o.dias,
        dataInicioEfetivacaoOperacao: dataParaMs(o.inicio),
        dataFimEfetivacaoOperacao: dataParaMs(o.fim)
    }));
}

// =====================================
// MATRÍCULA DE ALUNO NOVO E PIX (antes: criarCliente/matricularAluno e gerarLinkPagamentoPixSantander, da Pacto)
// =====================================
// Plano do autocadastro: o GymFit escolhe o plano ativo com a duração pedida (padrão: PACTO_PLANO_DURACAO_MESES, 1 mês). Só se houver mais de um
// plano com essa duração é preciso fixar o nome em GYMFIT_PLANO.
const PLANO_NOME = process.env.GYMFIT_PLANO || undefined;
const PLANO_MESES = Number(process.env.GYMFIT_PLANO_MESES || process.env.PACTO_PLANO_DURACAO_MESES || 1);
const consultaPlano = () => `meses=${PLANO_MESES}${PLANO_NOME ? `&plano=${encodeURIComponent(PLANO_NOME)}` : ''}`;

// O que o aluno novo paga (valores do GymFit, em centavos): { plano, meses, mensal_centavos, taxa_matricula_centavos, total_centavos }.
async function obterOrcamentoMatricula() {
    return gymfitRequest('GET', `/integrations/chatbot/orcamento-matricula?${consultaPlano()}`);
}

// Planos ativos e vigentes HOJE no GymFit, uma linha por duração: [{ plano, meses, mensal_centavos, total_centavos, taxa_matricula_centavos,
// taxa_rematricula_centavos, parcelamentos: [{ vezes, parcela_centavos, parcela_com_matricula_centavos, parcela_com_rematricula_centavos }] }].
// parcelamentos vem com o valor de cada parcela já calculado pelo GymFit (mesma conta da venda, juros incluídos).
async function obterPlanosVigentes() {
    const { planos } = await gymfitGet('/integrations/chatbot/planos');
    return planos || [];
}

// Cadastra o aluno e já lança o contrato de matrícula. Devolve { matricula, plano, inicio, fim, ... }. Erros: GymfitErroDefinitivo com
// .status 409 (CPF já cadastrado; .detalhes.matricula) ou 400 (dado inválido, ex.: CPF).
async function matricularAlunoNovo({ nome, celular, cpf, email, consultor }) {
    return gymfitRequest('POST', '/integrations/chatbot/matriculas', {
        nome, celular, cpf, email: email || null, consultor: consultor || null, meses: PLANO_MESES, ...(PLANO_NOME ? { plano: PLANO_NOME } : {})
    });
}

// Alerta CRM: em quais esteiras (metas) do CRM do GymFit o aluno está pendente agora (a equipe ainda não concluiu o atendimento).
// Devolve [{ esteira, fase, fase_key, meta_key, etapas_feitas, etapas_total }]; vazio = em nenhuma (ou matrícula desconhecida).
async function obterAlertasCrm(matricula) {
    const numero = String(matricula ?? '').replace(/\D/g, '');
    if (!numero) return [];
    try {
        const r = await gymfitGet(`/integrations/chatbot/alunos/${numero}/alerta-crm`);
        return r?.alertas || [];
    } catch (e) {
        if (e instanceof GymfitNaoEncontrado) return [];
        throw e;
    }
}

// Gera o Pix (Santander, o mesmo da recepção) de uma parcela em aberto (use o .id de obterParcelasEmAberto). Devolve { valor_centavos, vencimento, expira_em, copia_cola }.
async function gerarPixParcela(idParcela) {
    return gymfitRequest('POST', `/integrations/chatbot/parcelas/${encodeURIComponent(idParcela)}/pix`);
}

// Mensagem de atraso com os botões Pagar e Renegociar (enviada pelo botão "Enviar mensagem" do CRM do GymFit): o código do envio volta no payload do
// botão. Pagar → { aluno, descricao, valor_centavos, vencimento, expira_em, copia_cola, outras_vencidas }; Renegociar → { aluno, link, ate }.
// Recusa vira GymfitErroDefinitivo: .detalhes.motivo 'sem_atraso' (nada vencido) ou 'ja_renegociado' (com .detalhes.data); .status 410 = mensagem vencida.
async function escolherPagarAtraso(token) {
    return gymfitRequest('POST', `/integrations/chatbot/atraso/${encodeURIComponent(token)}/pagar`);
}
async function escolherRenegociarAtraso(token) {
    return gymfitRequest('POST', `/integrations/chatbot/atraso/${encodeURIComponent(token)}/renegociar`);
}

// Link para o aluno assinar o contrato pelo celular (válido 7 dias). Cada chamada gera um link novo e cancela o anterior em aberto, então só chame na
// hora de enviar. Devolve a URL, ou null quando o aluno não tem contrato ativo para assinar (já assinou, ou nem tem contrato).
async function obterLinkAssinaturaContrato(matricula) {
    const numero = String(matricula ?? '').replace(/\D/g, '');
    if (!numero) return null;
    try {
        const r = await gymfitRequest('POST', `/integrations/chatbot/alunos/${numero}/link-assinatura`);
        return r?.link || null;
    } catch (e) {
        // 404 do GymFit: "Aluno não encontrado" (matrícula inexistente) ou "não tem contrato ativo para assinar". Os dois viram null aqui,
        // então o motivo exato é registrado no log para não ficar escondido atrás de uma mensagem genérica.
        if (e instanceof GymfitErroDefinitivo && e.status === 404) {
            console.error(`⚠️ GymFit link-assinatura da matrícula ${numero}: 404 — "${e.message}"`);
            return null;
        }
        throw e;
    }
}

// Alunos que estão hoje na esteira "Contratos sem assinar" do CRM: [{ matricula, nome, telefone, contrato_id }] (telefone pode ser null).
async function obterAlunosContratoSemAssinar() {
    const r = await gymfitRequest('GET', '/integrations/chatbot/contratos-sem-assinar');
    return r?.alunos || [];
}

// Grava o responsável legal (nome completo + CPF) de um aluno MENOR no cadastro do GymFit; com os dois preenchidos o aluno sai da esteira "Cadastro do
// responsável". Lança GymfitErroDefinitivo: 400 = CPF inválido/igual ao do aluno, 409 = aluno não é menor, 404 = aluno não encontrado.
async function atualizarResponsavelAluno(matricula, { nome, cpf }) {
    const numero = String(matricula ?? '').replace(/\D/g, '');
    return gymfitRequest('POST', `/integrations/chatbot/alunos/${numero}/responsavel`, { nome, cpf });
}

// Atualização cadastral (mensagens "Atualização CPF" / "Atualização Email"): grava o CPF ou o e-mail que o aluno respondeu no WhatsApp. O GymFit só
// PREENCHE o que está vazio. Lança GymfitErroDefinitivo: 400 = inválido, 404 = aluno não encontrado, 409 = aluno já tem o dado ou CPF de outro aluno
// (detalhes.motivo quando o GymFit manda: 'ja_tem_cpf' | 'cpf_de_outro_aluno' | 'ja_tem_email').
async function atualizarCpfAluno(matricula, cpf) {
    const numero = String(matricula ?? '').replace(/\D/g, '');
    return gymfitRequest('POST', `/integrations/chatbot/alunos/${numero}/cpf`, { cpf });
}
async function atualizarEmailAluno(matricula, email) {
    const numero = String(matricula ?? '').replace(/\D/g, '');
    return gymfitRequest('POST', `/integrations/chatbot/alunos/${numero}/email`, { email });
}

// Alunos que estão hoje na esteira "Ex-alunos para reativar": [{ matricula, nome, telefone, plano_fim, dias_vencido }] (quem já tem as 4 etapas do checklist saiu).
async function obterExAlunosParaReativar() {
    const r = await gymfitRequest('GET', '/integrations/chatbot/ex-alunos-reativar');
    return r?.alunos || [];
}

// Registra uma etapa do checklist do ex-aluno no CRM do GymFit: { etapa: 'contato' } | { etapa: 'negociacao', planos, promocao } |
// { etapa: 'tratativa', texto } | { etapa: 'interesse', nivel: 'alto'|'medio'|'baixo' }. Devolve o checklist atualizado ({ complete, ... }).
// Lança GymfitErroDefinitivo: 409 = etapa fora de ordem (ex.: interesse sem tratativa) ou aluno sem contrato anterior.
async function registrarReativacaoAluno(matricula, dados) {
    const numero = String(matricula ?? '').replace(/\D/g, '');
    return gymfitRequest('POST', `/integrations/chatbot/alunos/${numero}/reativacao`, dados);
}

// Registra uma etapa do checklist da esteira "Plano vencendo" (aluno ATIVO, plano que vence): mesmas etapas da reativação.
// { etapa: 'contato' } | { etapa: 'negociacao', planos, promocao } | { etapa: 'tratativa', texto } | { etapa: 'interesse', nivel }.
// Lança GymfitErroDefinitivo: 409 = etapa fora de ordem ou aluno sem contrato ativo; 404 = matrícula inexistente.
async function registrarRenovacaoAluno(matricula, dados) {
    const numero = String(matricula ?? '').replace(/\D/g, '');
    return gymfitRequest('POST', `/integrations/chatbot/alunos/${numero}/renovacao`, dados);
}

module.exports = {
    obterExAlunosParaReativar, registrarReativacaoAluno, registrarRenovacaoAluno,
    atualizarResponsavelAluno,
    atualizarCpfAluno, atualizarEmailAluno,
    obterAlunosContratoSemAssinar,
    obterLinkAssinaturaContrato,
    buscarAlunoPorMatricula, buscarAlunoPorCodigo, obterParcelasEmAberto, obterSituacaoFinanceira,
    obterContratosPorMatricula: obterContratosPorMatriculaComCache,
    obterDetalheContrato, obterOperacoesContrato,
    obterOrcamentoMatricula, obterPlanosVigentes, matricularAlunoNovo, gerarPixParcela, obterAlertasCrm,
    escolherPagarAtraso, escolherRenegociarAtraso,
    gymfitRequest, GymfitNaoEncontrado, // usados por agenda.js: depois do corte, a avaliação física é lida e gravada no GymFit
    GymfitErroDefinitivo
};
