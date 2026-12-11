// =====================================
// SOCKET.IO
// =====================================
const socket = io();

// =====================================
// SIDEBAR RECOLHÍVEL — mais espaço de tela pras telas do painel. Preferência
// fica salva no localStorage, então volta do jeito que a pessoa deixou.
// =====================================
const btnSidebarToggle = document.getElementById('btn-sidebar-toggle');
if (localStorage.getItem('sidebarCollapsed') === '1') {
    document.body.classList.add('sidebar-collapsed');
}
function atualizarTituloSidebarToggle() {
    if (!btnSidebarToggle) return;
    const recolhida = document.body.classList.contains('sidebar-collapsed');
    const rotulo = recolhida ? 'Expandir menu' : 'Recolher menu';
    btnSidebarToggle.title = rotulo;
    btnSidebarToggle.setAttribute('aria-label', rotulo);
}
atualizarTituloSidebarToggle();
btnSidebarToggle?.addEventListener('click', () => {
    const recolhida = document.body.classList.toggle('sidebar-collapsed');
    localStorage.setItem('sidebarCollapsed', recolhida ? '1' : '0');
    atualizarTituloSidebarToggle();
});

// =====================================
// MENU MOBILE — em telas de celular a sidebar vira um painel off-canvas
// (escondido por padrão, desliza por cima do conteúdo quando aberto).
// =====================================
const btnMobileMenu = document.getElementById('btn-mobile-menu');
const sidebarBackdrop = document.getElementById('sidebar-backdrop');

function fecharMenuMobile() {
    document.body.classList.remove('mobile-menu-open');
}
btnMobileMenu?.addEventListener('click', () => document.body.classList.toggle('mobile-menu-open'));
sidebarBackdrop?.addEventListener('click', fecharMenuMobile);

// =====================================
// TOAST NOTIFICATIONS
// =====================================
function showToast(title, msg, type = 'success', duration = 4000) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const icons = { success: '🟢', error: '🔴', info: '🔵' };
    const toast = document.createElement('div');
    toast.className = `toast ${type !== 'success' ? type : ''}`;
    toast.innerHTML = `
        <span class="toast-icon">${icons[type] || '🟢'}</span>
        <div class="toast-content">
            <div class="toast-title">${title}</div>
            ${msg ? `<div class="toast-msg">${msg}</div>` : ''}
        </div>
    `;
    container.appendChild(toast);
    setTimeout(() => {
        toast.style.animation = 'none';
        toast.style.opacity = '0';
        toast.style.transform = 'translateX(30px)';
        toast.style.transition = 'all 0.3s ease';
        setTimeout(() => toast.remove(), 300);
    }, duration);
}

// =====================================
// ACTIVITY FEED
// =====================================
const activityFeed = document.getElementById('activity-feed');

function addActivity(icon, text, subtext) {
    if (!activityFeed) return;
    // Remove "Nenhuma atividade"
    if (activityFeed.querySelector('p')) activityFeed.innerHTML = '';

    const item = document.createElement('div');
    item.style.cssText = 'display:flex;align-items:center;gap:.7rem;padding:.6rem;background:rgba(255,255,255,0.025);border-radius:8px;animation:fadeIn .3s ease';
    item.innerHTML = `
        <span style="font-size:1.1rem;flex-shrink:0">${icon}</span>
        <div style="flex:1;min-width:0">
            <div style="font-size:.83rem;font-weight:500;color:var(--text-1);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${text}</div>
            <div style="font-size:.74rem;color:var(--text-3)">${subtext}</div>
        </div>
    `;
    activityFeed.insertBefore(item, activityFeed.firstChild);

    // Máximo 6 itens
    while (activityFeed.children.length > 6) {
        activityFeed.removeChild(activityFeed.lastChild);
    }
}

// =====================================
// COUNTER ANIMATION
// =====================================
function animateCounter(el, target) {
    if (!el) return;
    const current = parseInt(el.textContent) || 0;
    if (current === target) return;
    const diff = target - current;
    const steps = Math.min(Math.abs(diff), 20);
    const stepVal = diff / steps;
    let count = 0;
    const interval = setInterval(() => {
        count++;
        el.textContent = Math.round(current + stepVal * count);
        if (count >= steps) {
            el.textContent = target;
            clearInterval(interval);
        }
    }, 30);
}

// =====================================
// DOM REFS
// =====================================
const qrContainer     = document.getElementById('qr-container');
const statusText      = document.getElementById('status-text');
const statusBadge     = document.getElementById('status-badge');
const sidebarDot      = document.getElementById('sidebar-dot');
const sidebarStatus   = document.getElementById('sidebar-status');
const msgReceivedEl   = document.getElementById('msg-received');
const msgSentEl       = document.getElementById('msg-sent');
const leadsCountEl    = document.getElementById('leads-count');
const btnDisconnect   = document.getElementById('btn-disconnect');
const alertaTravamento     = document.getElementById('alerta-travamento');
const alertaTravamentoTexto = document.getElementById('alerta-travamento-texto');
const btnAlertaTravamentoReiniciar = document.getElementById('btn-alerta-travamento-reiniciar');

// =====================================
// WHATSAPP SOCKET EVENTS
// =====================================
socket.on('loading', (msg) => {
    if (qrContainer) qrContainer.innerHTML = `<span style="color:#666;font-size:.85rem">⏳ ${msg}</span>`;
    if (statusText) statusText.textContent = 'Iniciando conexão...';
    setBadge('loading');
});

// Pareamento via QR desabilitado temporariamente (08/09) — só a API Oficial
// fica ativa. Sem isso, o painel ficava preso mostrando "Iniciando
// conexão..." pra sempre, parecendo travado em vez de uma escolha deliberada.
// O texto muda conforme a Coexistência (ver coexAtiva/loadCoexConfig mais
// abaixo) — com ela ativa, o WhatsApp Business do celular também responde
// junto com a API Oficial, então o selo deixa isso claro.
socket.on('principal_desativado', () => {
    if (qrContainer) {
        qrContainer.innerHTML = coexAtiva
            ? `<span style="color:#666;font-size:.85rem">Pareamento via QR desativado — usando API Oficial + Coexistência</span>`
            : `<span style="color:#666;font-size:.85rem">Pareamento via QR desativado — usando só a API Oficial</span>`;
    }
    if (statusText) {
        statusText.textContent = coexAtiva ? 'API Oficial + Coexistência' : 'Só API Oficial';
        statusText.style.color = 'var(--text-3)';
    }
    setBadge('desativado');
    if (pairingSection) pairingSection.style.display = 'none';
    mostrarPrincipalQr(false);
    // Com o Principal desligado, automação sem número marcado não envia nada —
    // redesenha o Roteamento pra mostrar o aviso "sem rota" nessas linhas.
    renderDisparoRoteamentoLista();
});

// Bloco do número Principal (QR) no card "Canais de envio": só aparece quando
// o pareamento está ativo (chegou QR ou conectou).
function mostrarPrincipalQr(mostrar) {
    const wrap = document.getElementById('principal-qr-wrap');
    if (wrap) wrap.style.display = mostrar ? 'block' : 'none';
}

const pairingSection     = document.getElementById('pairing-section');
const pairingCodeDisplay = document.getElementById('pairing-code-display');
const pairingCodeValue   = document.getElementById('pairing-code-value');
const pairingPhone       = document.getElementById('pairing-phone');
const btnPairing         = document.getElementById('btn-pairing');

socket.on('qr', (qrDataUrl) => {
    mostrarPrincipalQr(true);
    if (qrContainer) qrContainer.innerHTML = `<img src="${qrDataUrl}" alt="QR Code">`;
    if (statusText) statusText.textContent = '📲 Escaneie com o WhatsApp';
    setBadge('waiting');
    if (pairingSection) pairingSection.style.display = 'block';
    showToast('QR Code Pronto', 'Escaneie ou use o código abaixo', 'info');
});

socket.on('ready', () => {
    mostrarPrincipalQr(true);
    if (qrContainer) qrContainer.innerHTML = `<div style="font-size:3.5rem;text-align:center">✅<br><span style="font-size:1rem;font-weight:600;color:#25D366">Conectado!</span></div>`;
    if (statusText) { statusText.textContent = 'WhatsApp Online'; statusText.style.color = 'var(--green)'; }
    setBadge('online');
    if (pairingSection) pairingSection.style.display = 'none';
    if (pairingCodeDisplay) pairingCodeDisplay.style.display = 'none';
    esconderAlertaTravamento();
    addActivity('✅', 'WhatsApp conectado', 'Robô ativo e pronto para responder');
    showToast('WhatsApp Conectado!', 'Seu robô está ativo e monitorando mensagens', 'success');
});

// Alerta de travamento silencioso: painel mostra "Online" mas nenhuma
// mensagem passa pelo WhatsApp há muito tempo (bug conhecido do
// whatsapp-web.js, ver comentário no watchdog de atividade no chatbot.js).
// Só avisa — quem decide reiniciar é o operador, no botão abaixo.
function esconderAlertaTravamento() {
    if (alertaTravamento) alertaTravamento.style.display = 'none';
}
socket.on('alerta_travamento', ({ minutos }) => {
    if (!alertaTravamento) return;
    // Desde 31/07: o servidor já reinicia sozinho ao detectar isso (não pede
    // mais clique) — o evento 'disconnected' chega logo em seguida e some
    // com esse aviso (ver esconderAlertaTravamento ali). Fica só como
    // notificação do que está acontecendo, não como pedido de ação.
    if (alertaTravamentoTexto) alertaTravamentoTexto.textContent = `Possível travamento detectado (${minutos}min sem nenhuma mensagem, mesmo conectado) — reiniciando automaticamente...`;
    alertaTravamento.style.display = 'flex';
    showToast('Travamento detectado', `Sem mensagens há ${minutos}min mesmo conectado. Reiniciando automaticamente...`, 'error', 10000);
});
socket.on('alerta_travamento_limpo', esconderAlertaTravamento);

btnAlertaTravamentoReiniciar?.addEventListener('click', async () => {
    btnAlertaTravamentoReiniciar.disabled = true;
    btnAlertaTravamentoReiniciar.textContent = 'Reiniciando...';
    try {
        const res = await fetch('/api/reiniciar-client', { method: 'POST' });
        if (!res.ok) throw new Error('Erro ao reiniciar');
        showToast('Reiniciando...', 'O WhatsApp deve voltar em ~30-40s, sem precisar escanear QR de novo.', 'info', 8000);
    } catch (err) {
        showToast('Erro', 'Não foi possível reiniciar. Tente pelo botão Desconectar.', 'error');
        btnAlertaTravamentoReiniciar.disabled = false;
        btnAlertaTravamentoReiniciar.textContent = '🔄 Reiniciar agora';
    }
});

socket.on('disconnected', () => {
    if (qrContainer) qrContainer.innerHTML = `<span style="color:#ef4444;font-size:.85rem">❌ Desconectado</span>`;
    if (statusText) { statusText.textContent = 'WhatsApp Offline'; statusText.style.color = 'var(--red)'; }
    setBadge('offline');
    if (pairingSection) pairingSection.style.display = 'none';
    esconderAlertaTravamento(); // já fica claro pelo selo "Desconectado" — não precisa dos dois avisos juntos
    showToast('Desconectado', 'O WhatsApp foi desconectado. Reinicie o servidor.', 'error');
});

// Diferente do 'disconnected' acima (que é o WhatsApp avisando que caiu,
// evento da nossa aplicação) — este é o evento nativo do Socket.IO: a aba
// perdeu a conexão com o PRÓPRIO SERVIDOR (deploy reiniciando o container,
// queda de rede, etc). Sem isso, uma aba deixada aberta durante um deploy
// mantém o último selo que tinha ("Conectado") até o socket reconectar e
// o servidor mandar o status de verdade — nesse meio tempo (o WhatsApp leva
// uns 2-3min pra reconectar depois de um deploy) qualquer envio falha com
// "não conectado" mesmo com o selo ainda mostrando verde, o que foi
// confundido com um bug de verdade. socket.io reconecta sozinho por trás
// (reconection default do client); quando reconectar, io.on('connection')
// do servidor já reenvia o estado real (loading/qr/ready) por cima disso.
socket.on('disconnect', () => {
    if (statusText) { statusText.textContent = 'Reconectando ao servidor...'; statusText.style.color = 'var(--text-3)'; }
    setBadge('reconectando');
});

btnPairing?.addEventListener('click', async () => {
    const phone = pairingPhone?.value.trim().replace(/\D/g, '');
    if (!phone || phone.length < 10) {
        showToast('Número inválido', 'Digite o número com DDD e código do país. Ex: 5542999222857', 'error');
        return;
    }
    btnPairing.disabled = true;
    btnPairing.textContent = 'Aguarde...';
    try {
        const res = await fetch('/api/pairing-code', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ telefone: phone })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao gerar código');
        if (pairingCodeValue) pairingCodeValue.textContent = data.code;
        if (pairingCodeDisplay) pairingCodeDisplay.style.display = 'block';
        showToast('Código gerado! ✅', `Código: ${data.code} — Digite no WhatsApp em Dispositivos vinculados`, 'success', 12000);
    } catch (err) {
        // Se o código já estava visível, mantém — não esconde em caso de erro
        const errorMsg = err.message && err.message.length > 3 ? err.message : 'Clique em Gerar código novamente quando aparecer um novo QR';
        showToast('Tente novamente', errorMsg, 'error');
    } finally {
        btnPairing.disabled = false;
        btnPairing.textContent = 'Gerar código';
    }
});

// Guarda o último estado pedido pra dar pra "redesenhar" o selo quando a
// Coexistência termina de carregar (loadCoexConfig é assíncrono e pode
// responder depois do socket já ter mandado 'principal_desativado') — sem
// isso, o selo podia ficar com o texto errado até o próximo evento do
// socket, que às vezes demora.
let currentBadgeState = 'loading';

function setBadge(state) {
    currentBadgeState = state;
    if (!statusBadge) return;
    const states = {
        loading:      { text: '● Iniciando...', cls: '', dot: '', label: 'Iniciando...' },
        waiting:      { text: '● Aguardando QR', cls: '', dot: '', label: 'Aguardando QR' },
        online:       { text: '● Conectado', cls: 'connected', dot: 'online', label: 'Online' },
        offline:      { text: '● Desconectado', cls: 'disconnected', dot: 'offline', label: 'Offline' },
        reconectando: { text: '🔄 Reconectando...', cls: '', dot: '', label: 'Reconectando ao servidor...' },
        // Com Coexistência ativa, o WhatsApp Business do celular também
        // responde junto com a API Oficial — o selo mostra os dois nomes
        // nesse caso em vez de só "API Oficial".
        desativado: coexAtiva
            ? { text: 'API Oficial + Coexistência', cls: '', dot: 'online', label: 'API Oficial + Coexistência' }
            : { text: 'Só API Oficial', cls: '', dot: 'online', label: 'Principal desativado (Só API Oficial)' },
    };
    const s = states[state] || states.loading;
    statusBadge.textContent = s.text;
    statusBadge.className = `status-badge ${s.cls}`;
    if (sidebarDot) sidebarDot.className = `dot ${s.dot}`;
    if (sidebarStatus) sidebarStatus.textContent = s.label;

    if (btnDisconnect) {
        btnDisconnect.style.display = state === 'online' ? 'block' : 'none';
    }
}

socket.on('stats', (stats) => {
    animateCounter(msgReceivedEl, stats.received);
    animateCounter(msgSentEl, stats.sent);
    animateCounter(leadsCountEl, stats.leads);
});

// =====================================
// FEED DE CONVERSAS AO VIVO
// =====================================
const liveFeed      = document.getElementById('live-feed');
const liveFeedEmpty = document.getElementById('live-feed-empty');
const btnLimparFeed = document.getElementById('btn-limpar-feed');
let msgReceivedCount = 0;
let msgSentCount = 0;

function addFeedMessage(type, phone, text, ts) {
    if (!liveFeed) return;
    if (liveFeedEmpty) liveFeedEmpty.style.display = 'none';

    const isIn = type === 'in';
    const time = new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const shortPhone = phone.replace('@c.us','').replace('@lid','').replace(/^55/, '');
    const preview = text ? (text.length > 120 ? text.slice(0, 120) + '…' : text) : '';

    const div = document.createElement('div');
    div.style.cssText = `
        display:flex; align-items:flex-start; gap:.5rem;
        ${isIn ? 'flex-direction:row' : 'flex-direction:row-reverse'};
        animation:fadeIn .25s ease;
    `;
    div.innerHTML = `
        <span style="font-size:1.1rem;flex-shrink:0;margin-top:.1rem">${isIn ? '📲' : '🤖'}</span>
        <div style="
            max-width:75%; padding:.5rem .75rem; border-radius:10px; font-size:.8rem;
            background:${isIn ? 'rgba(255,255,255,0.06)' : 'rgba(37,211,102,0.12)'};
            border:1px solid ${isIn ? 'rgba(255,255,255,0.08)' : 'rgba(37,211,102,0.2)'};
        ">
            <div style="font-size:.7rem;color:var(--text-3);margin-bottom:.2rem">
                ${isIn ? `<strong style="color:var(--text-2)">${shortPhone}</strong>` : '<strong style="color:var(--green)">Robô</strong>'}
                <span style="margin-left:.4rem">${time}</span>
            </div>
            <div style="color:var(--text-1);word-break:break-word">${preview}</div>
        </div>
    `;
    liveFeed.appendChild(div);
    liveFeed.scrollTop = liveFeed.scrollHeight;

    // Mantém apenas as últimas 50 mensagens no feed
    while (liveFeed.children.length > 51) liveFeed.removeChild(liveFeed.children[1]);
}

socket.on('message_in', ({ from, text, ts }) => {
    addFeedMessage('in', from, text, ts);
    msgReceivedCount++;
    if (msgReceivedEl) animateCounter(msgReceivedEl, parseInt(msgReceivedEl.textContent.replace(/\D/g,'') || 0) + 1);
});

socket.on('message_out', ({ to, text, ts }) => {
    addFeedMessage('out', to, text, ts);
    msgSentCount++;
    if (msgSentEl) animateCounter(msgSentEl, parseInt(msgSentEl.textContent.replace(/\D/g,'') || 0) + 1);
    addMensagemEnviadaToTable(to, text, ts);
});

// =====================================
// HISTÓRICO DE MENSAGENS ENVIADAS
// =====================================
const mensagensEnviadasTableBody = document.getElementById('mensagens-enviadas-table-body');

function addMensagemEnviadaToTable(telefone, texto, ts) {
    if (!mensagensEnviadasTableBody) return;
    if (mensagensEnviadasTableBody.querySelector('td[colspan]')) mensagensEnviadasTableBody.innerHTML = '';
    const tr = document.createElement('tr');
    const fmt = new Date(ts).toLocaleString('pt-BR');
    const num = telefone.replace('@c.us', '').replace('@lid', '');
    const preview = texto && texto.length > 140 ? texto.slice(0, 140) + '…' : (texto || '');
    tr.innerHTML = `
        <td>${num}</td>
        <td style="color:var(--text-2);max-width:420px;white-space:pre-wrap;word-break:break-word">${preview}</td>
        <td style="text-align:right;color:var(--text-3)">${fmt}</td>
    `;
    mensagensEnviadasTableBody.insertBefore(tr, mensagensEnviadasTableBody.firstChild);
}

socket.on('all_mensagens_enviadas', (mensagens) => {
    if (!mensagensEnviadasTableBody) return;
    if (mensagens.length === 0) return;
    mensagensEnviadasTableBody.innerHTML = '';
    [...mensagens].reverse().forEach(m => addMensagemEnviadaToTable(m.telefone, m.texto, m.ts));
});

btnLimparFeed?.addEventListener('click', () => {
    if (!liveFeed) return;
    liveFeed.innerHTML = '';
    if (liveFeedEmpty) { liveFeedEmpty.style.display = 'block'; liveFeed.appendChild(liveFeedEmpty); }
});

// =====================================
// LEADS TABLE
// =====================================
const leadsTableBody = document.getElementById('leads-table-body');

function addLeadToTable(telefone, dataStr, msgs) {
    if (!leadsTableBody) return;
    if (leadsTableBody.querySelector('td[colspan]')) leadsTableBody.innerHTML = '';
    const tr = document.createElement('tr');
    const fmt = new Date(dataStr).toLocaleString('pt-BR');
    const num = telefone.replace('@c.us', '');
    tr.innerHTML = `
        <td>${num}</td>
        <td style="color:var(--text-2)">${fmt}</td>
        <td style="text-align:right;color:var(--green);font-weight:600">${msgs || 1}</td>
    `;
    leadsTableBody.insertBefore(tr, leadsTableBody.firstChild);
}

socket.on('all_leads', (leads) => {
    if (leadsTableBody && leads.length > 0) {
        leadsTableBody.innerHTML = '';
        [...leads].reverse().forEach(l => addLeadToTable(l.telefone, l.data_captura, l.mensagens_recebidas));
    }
});

socket.on('new_lead', (lead) => {
    addLeadToTable(lead.telefone, lead.data_captura, 1);
    const num = lead.telefone.replace('@c.us', '');
    addActivity('👥', `Novo lead: ${num}`, new Date(lead.data_captura).toLocaleString('pt-BR'));
    showToast('🎯 Novo Lead Capturado!', `Número: ${num}`, 'success', 5000);
    loadNovosContatosChart();
});

// =====================================
// GRÁFICO: NOVOS CONTATOS POR DIA
// =====================================
function mostrarChartTooltip(el, valor, rotulo) {
    let tip = document.getElementById('chart-tooltip');
    if (!tip) {
        tip = document.createElement('div');
        tip.id = 'chart-tooltip';
        tip.style.cssText = 'position:fixed;z-index:2000;background:var(--card-bg);border:1px solid rgba(255,255,255,0.12);border-radius:6px;padding:.4rem .6rem;font-size:.75rem;pointer-events:none;box-shadow:var(--shadow);white-space:nowrap;text-align:center';
        const strong = document.createElement('strong');
        strong.id = 'chart-tooltip-valor';
        strong.style.cssText = 'color:var(--text-1);display:block';
        const span = document.createElement('span');
        span.id = 'chart-tooltip-rotulo';
        span.style.color = 'var(--text-3)';
        tip.append(strong, span);
        document.body.appendChild(tip);
    }
    tip.querySelector('#chart-tooltip-valor').textContent = valor;
    tip.querySelector('#chart-tooltip-rotulo').textContent = rotulo;
    const rect = el.getBoundingClientRect();
    tip.style.left = (rect.left + rect.width / 2) + 'px';
    tip.style.top = (rect.top - 8) + 'px';
    tip.style.transform = 'translate(-50%, -100%)';
    tip.style.display = 'block';
    el.style.filter = 'brightness(1.25)';
}
function esconderChartTooltip(e) {
    const tip = document.getElementById('chart-tooltip');
    if (tip) tip.style.display = 'none';
    if (e?.currentTarget) e.currentTarget.style.filter = '';
}

async function loadNovosContatosChart() {
    const container = document.getElementById('novos-contatos-chart');
    const eixo = document.getElementById('novos-contatos-eixo');
    const totalEl = document.getElementById('novos-contatos-total');
    if (!container) return;
    try {
        const res = await fetch('/api/leads/por-dia?dias=14');
        const dias = await res.json();
        const max = Math.max(1, ...dias.map(d => d.total));
        const total = dias.reduce((soma, d) => soma + d.total, 0);
        if (totalEl) totalEl.textContent = `${total} no período`;

        container.innerHTML = '';
        dias.forEach(d => {
            const alturaPerc = Math.max(4, Math.round((d.total / max) * 100));
            const bar = document.createElement('div');
            bar.className = 'novos-contatos-bar';
            bar.tabIndex = 0;
            bar.style.cssText = `flex:1;height:${alturaPerc}%;background:var(--green);border-radius:4px 4px 0 0;min-width:4px;cursor:pointer;transition:filter .15s`;
            const dataFmt = new Date(d.data + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
            const rotularEValor = d.total === 1 ? '1 contato' : `${d.total} contatos`;
            const mostrar = () => mostrarChartTooltip(bar, rotularEValor, dataFmt);
            bar.addEventListener('mouseenter', mostrar);
            bar.addEventListener('focus', mostrar);
            bar.addEventListener('mouseleave', esconderChartTooltip);
            bar.addEventListener('blur', esconderChartTooltip);
            container.appendChild(bar);
        });

        if (eixo) {
            eixo.innerHTML = '';
            dias.forEach(d => {
                const lbl = document.createElement('span');
                lbl.style.cssText = 'flex:1;text-align:center;font-size:.65rem;color:var(--text-3);min-width:4px';
                lbl.textContent = d.diaMes;
                eixo.appendChild(lbl);
            });
        }
    } catch (e) {
        console.error('Erro ao carregar gráfico de novos contatos', e);
        container.innerHTML = '<p style="color:var(--text-3);text-align:center;width:100%;font-size:.85rem">Erro ao carregar.</p>';
    }
}

loadNovosContatosChart();

// =====================================
// ESTATÍSTICAS (PAINEL DE CONTROLE)
// =====================================
// Período escolhido nos botões 7 / 30 / 90 dias do topo do painel.
let dashPeriodoDias = 30;

function escHtmlPainel(str) {
    return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
const fmtNumPainel = n => Number(n || 0).toLocaleString('pt-BR');

async function carregarEstatisticas() {
    const kpiGrid = document.getElementById('stats-kpi-grid');
    if (!kpiGrid) return;
    const periodo = dashPeriodoDias;
    const msgsChart = document.getElementById('stats-msgs-chart');
    const msgsEixo = document.getElementById('stats-msgs-eixo');
    const etiquetasLista = document.getElementById('stats-etiquetas-lista');
    const etiquetasTotal = document.getElementById('stats-etiquetas-total');
    const automacaoLista = document.getElementById('stats-automacao-lista');
    const disparosTaxaEl = document.getElementById('stats-disparos-taxa');
    const disparosFalhasEl = document.getElementById('stats-disparos-falhas');
    const disparosErrosEl = document.getElementById('stats-disparos-erros');

    try {
        const res = await fetch(`/api/estatisticas?dias=${periodo}`);
        const s = await res.json();
        if (!res.ok) throw new Error(s.error || 'Erro ao carregar estatísticas');

        // ---- Indicadores principais ----
        const tempoResp = s.atendimento.tempo_medio_resposta_min;
        const tempoRespFmt = tempoResp < 60 ? `${tempoResp} min` : `${(tempoResp / 60).toFixed(1).replace('.', ',')} h`;
        const semResposta = s.mensagens.nao_respondidas;
        const kpis = [
            { icone: '📥', rotulo: 'Recebidas', valor: fmtNumPainel(s.mensagens.recebidas), sub: 'mensagens de contatos' },
            { icone: '📤', rotulo: 'Enviadas', valor: fmtNumPainel(s.mensagens.enviadas), sub: `${fmtNumPainel(s.mensagens.respostas_automaticas)} pelo robô · ${fmtNumPainel(s.mensagens.respostas_manuais)} manuais` },
            { icone: '⚠️', rotulo: 'Sem resposta', valor: fmtNumPainel(semResposta), sub: `${fmtNumPainel(s.atendimento.aguardando_humano)} aguardando atendente →`, alerta: semResposta > 0, ir: 'conversas-section' },
            { icone: '⏱️', rotulo: 'Tempo médio de resposta', valor: tempoRespFmt, sub: 'da mensagem até a resposta' },
            { icone: '👥', rotulo: 'Novos contatos', valor: fmtNumPainel(s.contatos.novos_periodo), sub: `${fmtNumPainel(s.contatos.inativos_30d)} sem falar há 30+ dias` },
            { icone: '🧠', rotulo: 'Custo de IA (estimado)', valor: `US$ ${Number(s.ia.custo_estimado_usd || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, sub: `${fmtNumPainel(s.ia.chamadas)} respostas da IA` },
        ];
        kpiGrid.innerHTML = kpis.map(k => {
            const tag = k.ir ? 'button' : 'div';
            const attrs = k.ir ? ` type="button" data-ir="${k.ir}" title="Abrir o Bate Papo ao Vivo"` : '';
            return `<${tag} class="dash-kpi${k.alerta ? ' alerta' : ''}"${attrs}>
                <span class="dash-kpi-rotulo"><span aria-hidden="true">${k.icone}</span>${k.rotulo}</span>
                <span class="dash-kpi-valor">${k.valor}</span>
                <span class="dash-kpi-sub">${k.sub}</span>
            </${tag}>`;
        }).join('');

        // ---- Gráfico: mensagens por dia (recebidas x enviadas) ----
        if (msgsChart) {
            const max = Math.max(1, ...s.mensagens.por_dia.flatMap(d => [d.recebidas, d.enviadas]));
            msgsChart.innerHTML = '';
            s.mensagens.por_dia.forEach(d => {
                const grupo = document.createElement('div');
                grupo.style.cssText = 'flex:1;min-width:3px;display:flex;align-items:flex-end;gap:1px;height:100%;cursor:pointer';
                grupo.tabIndex = 0;

                const alturaRec = Math.max(2, Math.round((d.recebidas / max) * 100));
                const alturaEnv = Math.max(2, Math.round((d.enviadas / max) * 100));
                const barRec = document.createElement('div');
                barRec.style.cssText = `flex:1;height:${alturaRec}%;background:var(--green);border-radius:3px 3px 0 0;min-width:1px`;
                const barEnv = document.createElement('div');
                barEnv.style.cssText = `flex:1;height:${alturaEnv}%;background:var(--blue);border-radius:3px 3px 0 0;min-width:1px`;
                grupo.append(barRec, barEnv);

                const dataFmt = new Date(d.data + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
                const rotulo = `${d.recebidas} recebida${d.recebidas !== 1 ? 's' : ''} · ${d.enviadas} enviada${d.enviadas !== 1 ? 's' : ''}`;
                const mostrar = () => mostrarChartTooltip(grupo, rotulo, dataFmt);
                grupo.addEventListener('mouseenter', mostrar);
                grupo.addEventListener('focus', mostrar);
                grupo.addEventListener('mouseleave', esconderChartTooltip);
                grupo.addEventListener('blur', esconderChartTooltip);

                msgsChart.appendChild(grupo);
            });
        }
        if (msgsEixo) {
            msgsEixo.innerHTML = '';
            const total = s.mensagens.por_dia.length;
            const passo = total > 14 ? Math.ceil(total / 10) : 1;
            s.mensagens.por_dia.forEach((d, i) => {
                const lbl = document.createElement('span');
                lbl.style.cssText = 'flex:1;text-align:center;font-size:.63rem;color:var(--text-3);min-width:3px';
                lbl.textContent = (i % passo === 0) ? d.diaMes : '';
                msgsEixo.appendChild(lbl);
            });
        }

        // ---- Automações: quem está rodando agora em cima ----
        if (automacaoLista) {
            const fluxos = [...s.automacao.fluxos].sort((a, b) => (b.em_andamento - a.em_andamento) || (b.concluidos_total - a.concluidos_total));
            automacaoLista.innerHTML = fluxos.length
                ? fluxos.map(a => `
                    <div class="dash-linha">
                        <span class="dash-linha-nome">${escHtmlPainel(a.nome)}${!a.ativo ? ' <span class="dash-mini">(pausada)</span>' : ''}</span>
                        <span class="dash-linha-valor"><b>${fmtNumPainel(a.em_andamento)}</b> <span class="dash-mini">· ${fmtNumPainel(a.concluidos_total)}</span></span>
                    </div>
                `).join('')
                : '<p class="dash-vazio">Nenhuma automação criada ainda.</p>';
        }

        // ---- Entrega dos disparos ----
        if (disparosTaxaEl) {
            disparosTaxaEl.textContent = `${s.disparos.taxa_entrega_pct}%`;
            disparosTaxaEl.style.color = s.disparos.taxa_entrega_pct >= 90 ? 'var(--green)' : (s.disparos.taxa_entrega_pct >= 70 ? 'var(--amber)' : 'var(--red)');
        }
        if (disparosFalhasEl) {
            disparosFalhasEl.textContent = fmtNumPainel(s.disparos.falhas_periodo);
            disparosFalhasEl.style.color = s.disparos.falhas_periodo > 0 ? 'var(--amber)' : 'var(--text-1)';
        }
        if (disparosErrosEl) {
            disparosErrosEl.innerHTML = s.disparos.principais_erros.length
                ? s.disparos.principais_erros.slice(0, 4).map(e => `
                    <div class="dash-linha">
                        <span class="dash-linha-nome" title="${escHtmlPainel(e.erro)}">${escHtmlPainel(e.erro)}</span>
                        <b class="dash-linha-valor">${fmtNumPainel(e.n)}</b>
                    </div>
                `).join('')
                : '<p class="dash-vazio">Nenhuma falha no período.</p>';
        }

        // ---- Contatos por etiqueta (maiores primeiro) ----
        if (etiquetasLista) {
            const comEtiqueta = s.contatos.por_etiqueta.filter(e => e.total > 0).sort((a, b) => b.total - a.total);
            const maxE = Math.max(1, ...comEtiqueta.map(e => e.total));
            if (etiquetasTotal) etiquetasTotal.textContent = comEtiqueta.length ? `${comEtiqueta.length} em uso` : '';
            etiquetasLista.innerHTML = comEtiqueta.length
                ? comEtiqueta.map(e => `
                    <div class="dash-etiqueta">
                        <span class="dash-etiqueta-nome" title="${escHtmlPainel(e.nome)}">${escHtmlPainel(e.nome)}</span>
                        <div class="progress-bar-track"><div class="progress-bar-fill" style="width:${(e.total / maxE) * 100}%;background:${escHtmlPainel(e.cor)}"></div></div>
                        <b>${fmtNumPainel(e.total)}</b>
                    </div>
                `).join('')
                : '<p class="dash-vazio">Nenhum contato etiquetado ainda.</p>';
        }
    } catch (e) {
        console.error('Erro ao carregar estatísticas', e);
        kpiGrid.innerHTML = '<p class="dash-vazio" style="grid-column:1/-1">Erro ao carregar estatísticas.</p>';
    }
}

document.getElementById('dash-periodo')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-dias]');
    if (!btn || Number(btn.dataset.dias) === dashPeriodoDias) return;
    dashPeriodoDias = Number(btn.dataset.dias);
    document.querySelectorAll('#dash-periodo button').forEach(b => b.classList.toggle('ativo', b === btn));
    carregarEstatisticas();
});

// Indicador "Sem resposta" leva direto pro Bate Papo ao Vivo.
document.getElementById('stats-kpi-grid')?.addEventListener('click', (e) => {
    const alvo = e.target.closest('[data-ir]');
    if (alvo) document.querySelector(`.nav-btn[data-target="${alvo.dataset.ir}"]`)?.click();
});

// Abas do card Roteamento e custos (Automações / Mensagens Personalizadas),
// lembradas por navegador.
function mostrarAbaRoteamento(aba) {
    if (!document.querySelector(`.roteamento-aba[data-aba="${aba}"]`)) return;
    document.querySelectorAll('#roteamento-abas button[data-aba]').forEach(b => b.classList.toggle('ativo', b.dataset.aba === aba));
    document.querySelectorAll('.roteamento-aba').forEach(p => { p.hidden = p.dataset.aba !== aba; });
    try { localStorage.setItem('painel_aba_roteamento', aba); } catch (_) { }
}
document.getElementById('roteamento-abas')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-aba]');
    if (btn) mostrarAbaRoteamento(btn.dataset.aba);
});
try { const abaSalva = localStorage.getItem('painel_aba_roteamento'); if (abaSalva) mostrarAbaRoteamento(abaSalva); } catch (_) { }

carregarEstatisticas();

// =====================================
// ALERTA DE PAGAMENTO DA META — a Meta recusando as mensagens pagas
// (templates, automações fora das 24h) porque a cobrança da conta falhou.
// Banner no topo do Painel de Controle + menu piscando. Some sozinho quando
// uma mensagem paga volta a ser entregue por aquela conta (servidor), ou no
// botão "Já resolvi".
// =====================================
const alertaPagamentoMetaEl = document.getElementById('alerta-pagamento-meta');
const navPainelControlePagamento = document.querySelector('.nav-btn[data-target="dashboard-section"]');

function fmtDataHoraAlerta(iso) {
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function aplicarAlertaPagamentoMeta(estado) {
    const ativo = !!estado?.ativo;
    navPainelControlePagamento?.classList.toggle('alerta-pagamento', ativo);
    if (!alertaPagamentoMetaEl) return;
    alertaPagamentoMetaEl.hidden = !ativo;
    if (!ativo) { alertaPagamentoMetaEl.innerHTML = ''; return; }
    const linhas = estado.contas.map(c =>
        `<li><strong>${escHtmlPainel(c.rotulo)}</strong>: ${fmtNumPainel(c.total)} mensage${c.total === 1 ? 'm recusada' : 'ns recusadas'} desde ${fmtDataHoraAlerta(c.primeiro_em)} (última às ${fmtDataHoraAlerta(c.ultimo_em)})</li>`
    ).join('');
    alertaPagamentoMetaEl.innerHTML = `
        <div class="alerta-pagamento-meta-titulo">🚨 A Meta está recusando as mensagens pagas por problema de PAGAMENTO</div>
        <ul>${linhas}</ul>
        <p>Templates e automações para quem está fora das 24h não estão chegando. Respostas dentro das 24h continuam funcionando.
        Confira o cartão em <strong>Cobrança e pagamentos → Contas de mensagens</strong>. Este aviso some sozinho quando uma mensagem paga voltar a ser entregue.</p>
        <div class="alerta-pagamento-meta-acoes">
            <a class="btn-primary" href="https://business.facebook.com/billing_hub/accounts" target="_blank" rel="noopener">Abrir Cobrança da Meta</a>
            <button type="button" class="btn-secondary" id="btn-alerta-pagamento-dispensar">Já resolvi</button>
        </div>`;
}

async function carregarAlertaPagamentoMeta() {
    try {
        const res = await fetch('/api/whatsapp-cloud/alerta-pagamento');
        if (res.ok) aplicarAlertaPagamentoMeta(await res.json());
    } catch (_) { /* sem rede: fica o último estado mostrado */ }
}

alertaPagamentoMetaEl?.addEventListener('click', async (e) => {
    if (!e.target.closest('#btn-alerta-pagamento-dispensar')) return;
    try {
        const res = await fetch('/api/whatsapp-cloud/alerta-pagamento/dispensar', { method: 'POST' });
        if (!res.ok) throw new Error((await res.json()).error || 'Erro ao dispensar');
        aplicarAlertaPagamentoMeta({ ativo: false, contas: [] });
    } catch (err) {
        showToast('Erro', err.message, 'error');
    }
});

socket.on('alerta_pagamento_meta', (estado) => {
    aplicarAlertaPagamentoMeta(estado);
    if (estado?.novo) showToast('🚨 Problema de pagamento na Meta', 'A Meta começou a recusar as mensagens pagas. Veja o aviso no Painel de Controle.', 'error', 15000);
});

carregarAlertaPagamentoMeta();

// =====================================
// BOTÃO DESCONECTAR
// =====================================
if (btnDisconnect) {
    btnDisconnect.addEventListener('click', async () => {
        if (confirm('Tem certeza que deseja desconectar o WhatsApp? Você precisará escanear o QR Code novamente para conectar.')) {
            const originalText = btnDisconnect.textContent;
            btnDisconnect.disabled = true;
            btnDisconnect.textContent = 'Desconectando...';
            try {
                const res = await fetch('/api/disconnect', { method: 'POST' });
                if (!res.ok) throw new Error('Erro ao desconectar');
                btnDisconnect.textContent = '✅ Desconectado';
                showToast('Desconectado', 'O servidor vai reiniciar e gerar um novo QR Code. Recarregando em 6s...', 'info', 6000);
                setTimeout(() => location.reload(), 6000);
            } catch (err) {
                console.error(err);
                showToast('Erro', 'Não foi possível desconectar.', 'error');
                btnDisconnect.disabled = false;
                btnDisconnect.textContent = originalText;
            }
        }
    });
}

// =====================================
// NAVEGAÇÃO SPA
// =====================================
const navBtns      = document.querySelectorAll('.nav-btn');
const pageSections = document.querySelectorAll('.page-section');
const pageTitle    = document.getElementById('page-title');

navBtns.forEach(btn => {
    btn.addEventListener('click', (e) => {
        e.preventDefault();
        fecharMenuMobile();
        const secaoAnteriorId = document.querySelector('.page-section:not(.hidden)')?.id;
        navBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const targetId = btn.getAttribute('data-target');
        // Busca/filtro de contatos não fica "salvo" de uma visita pra outra —
        // sair de Contatos ou Disparos limpa a barra de pesquisa e as etiquetas
        // selecionadas, voltando a lista pro estado vazio de novo.
        if (secaoAnteriorId && secaoAnteriorId !== targetId) {
            if (secaoAnteriorId === 'contatos-section') {
                if (contatosPageBusca) contatosPageBusca.value = '';
                etiquetasFiltroAtivasPage.clear();
                renderFiltroEtiquetasPage();
                renderContatosPage();
            } else if (secaoAnteriorId === 'disparos-section') {
                if (contatosBusca) contatosBusca.value = '';
                etiquetasFiltroAtivas.clear();
                renderFiltroEtiquetas();
                renderContatos();
            }
        }
        pageSections.forEach(s => s.classList.add('hidden'));
        const target = document.getElementById(targetId);
        if (target) target.classList.remove('hidden');
        // Título limpo (sem emojis de SVG)
        const text = btn.textContent.trim().split('\n')[0].trim();
        pageTitle.textContent = text;
        if (targetId === 'dashboard-section') {
            carregarEstatisticas();
            carregarAlertaPagamentoMeta();
            loadDisparoNumeros();
            loadDisparoRoteamento();
            loadGympulseUsaWhatsappCloud();
            loadGympulseAtiva();
            verificarAlertaGastos(true);
        }
        if (targetId === 'mensagens-section') loadRegras();
        if (targetId === 'ia-section') { loadIaConfig(); loadIaExemplosContagem(); }
        if (targetId === 'configuracoes-section') { loadHorarioConfig(); loadDelayResposta(); loadProgramacoes(); loadInstagramConfig(); loadWhatsappCloudConfig(); }
        if (targetId === 'conversas-section') CM.onEnterSection();
        if (targetId === 'contatos-section' || targetId === 'disparos-section') loadContatos();
        if (targetId === 'integracoes-section') { loadPactoInadimplentes(); loadPactoVencemHoje(); loadContratosAnuais(); loadAgendaAvaliacao(); loadGympulseConfig(); loadEntregasConfig(); }
        if (targetId === 'automacoes-section') { loadEtiquetas().then(() => loadAutomacoes()); }
        if (targetId === 'mensagens-personalizadas-section') loadMensagensPersonalizadas();
        if (targetId === 'disparos-section') {
            loadAcompanhamentoAutomacoes();
            loadAutomacaoDelayConfig();
            carregarMensagensPersonalizadasParaDisparo();
            // Limpa o formulário de Disparo em massa toda vez que a tela é
            // aberta — antes só limpava quando um disparo terminava
            // (broadcast_done), então reload/navegação/cache do navegador
            // ainda podiam trazer de volta números/mensagem do disparo
            // anterior. Sem efeito nenhum se um disparo estiver rodando —
            // ele usa o estado do servidor, não o valor local do campo.
            resetarFormularioDisparo();
            sincronizarEstadoDisparo();
            carregarDisparoHistorico();
            carregarDisparoExecucoesHoje();
            loadDisparosAgendados();
        }
        if (targetId === 'relatorio-section') { loadRelatorioErrosWhatsapp(); loadRelatorioSemCadastro(); loadContratosSemAssinar('juliana'); loadContratosSemAssinar('isadora'); }
        if (targetId === 'api-oficial-section') loadApiOficialMensagens();
    });
});

// =====================================
// INTELIGÊNCIA ARTIFICIAL
// =====================================
const iaStatus     = document.getElementById('ia-status');
const iaProvider   = document.getElementById('ia-provider');
const iaApikey     = document.getElementById('ia-apikey');
const iaModelo     = document.getElementById('ia-modelo');
const iaTreinamento = document.getElementById('ia-treinamento');
const iaCampanhaMes = document.getElementById('ia-campanha-mes');
const btnSalvarIa  = document.getElementById('btn-salvar-ia');

const GROQ_MODELS = [
    { value: 'llama-3.1-8b-instant',       label: 'Llama 3.1 8B Instant (Mais Rápido, Gratuito)' },
    { value: 'llama-3.3-70b-versatile',     label: 'Llama 3.3 70B Versatile (Melhor Qualidade)' },
    { value: 'mixtral-8x7b-32768',          label: 'Mixtral 8x7B (Bom em Português)' },
    { value: 'gemma2-9b-it',               label: 'Gemma 2 9B (Google, Gratuito)' },
];
const OPENAI_MODELS = [
    { value: 'gpt-3.5-turbo', label: 'GPT-3.5 Turbo (Mais Rápido e Barato)' },
    { value: 'gpt-4o',        label: 'GPT-4o (Mais Inteligente, Maior Custo)' },
];

const ANTHROPIC_MODELS = [
    { value: 'claude-opus-5-5',   label: 'Claude Opus 5.5 (Melhor Qualidade)' },
    { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (Ótimo, Metade do Custo)' },
    { value: 'claude-haiku-4-5',  label: 'Claude Haiku 4.5 (Mais Barato)' },
];
let anthropicChaveNoRailway = false;

function updateIaProviderUI(provider) {
    if (!iaModelo) return;
    const models = provider === 'groq' ? GROQ_MODELS : provider === 'anthropic' ? ANTHROPIC_MODELS : OPENAI_MODELS;
    const currentVal = iaModelo.value;
    iaModelo.innerHTML = models.map(m => `<option value="${m.value}">${m.label}</option>`).join('');
    if (models.find(m => m.value === currentVal)) iaModelo.value = currentVal;

    const label = document.getElementById('ia-apikey-label');
    const hint  = document.getElementById('ia-apikey-hint');
    if (provider === 'groq') {
        if (label) label.innerHTML = 'Groq API Key <a href="https://console.groq.com/keys" target="_blank" style="color:var(--green);font-size:.75rem;margin-left:.5rem">⚡ Pegar chave grátis</a>';
        if (hint)  hint.textContent = 'Gratuito. Crie uma conta em console.groq.com e gere sua chave.';
        if (iaApikey) iaApikey.placeholder = 'gsk_xxxxxxxxxxxxxxxxxxxxxxxx';
    } else if (provider === 'anthropic') {
        if (label) label.innerHTML = 'Anthropic API Key <a href="https://console.anthropic.com/settings/keys" target="_blank" style="color:var(--green);font-size:.75rem;margin-left:.5rem">Pegar minha chave</a>';
        if (hint)  hint.textContent = anthropicChaveNoRailway
            ? 'Usando a chave configurada no Railway (ANTHROPIC_API_KEY) — o campo abaixo é ignorado.'
            : 'Depois de salva, a chave aparece mascarada aqui (só os últimos 4 caracteres).';
        if (iaApikey) iaApikey.placeholder = 'sk-ant-xxxxxxxxxxxxxxxxxxxxxxxx';
    } else {
        if (label) label.innerHTML = 'OpenAI API Key <a href="https://platform.openai.com/api-keys" target="_blank" style="color:var(--green);font-size:.75rem;margin-left:.5rem">Pegar minha chave</a>';
        if (hint)  hint.textContent = 'Sua chave é armazenada com segurança no banco local.';
        if (iaApikey) iaApikey.placeholder = 'sk-proj-xxxxxxxxxxxxxxxxxxxxxxxxx';
    }
}

iaProvider?.addEventListener('change', () => updateIaProviderUI(iaProvider.value));

async function loadIaConfig() {
    try {
        // Rota dedicada (não a genérica /api/configuracoes) — é a única tela
        // que precisa mesmo da chave de API em texto puro, pra mostrar/editar
        // o que já está salvo.
        const res = await fetch('/api/ia/config');
        const config = await res.json();
        anthropicChaveNoRailway = !!config.anthropic_api_key_no_railway;
        const provider = config.ia_provider || 'openai';
        if (iaProvider)    iaProvider.value  = provider;
        updateIaProviderUI(provider);
        if (iaStatus)      iaStatus.checked  = config.openai_status === 'true';
        if (iaTreinamento) iaTreinamento.value = config.openai_treinamento || '';
        if (iaCampanhaMes) iaCampanhaMes.value = config.ia_campanha_mes || '';
        if (iaAprenderConsultoras) iaAprenderConsultoras.checked = config.ia_aprender_com_consultoras === 'true';
        if (iaEmbeddingsApikey) iaEmbeddingsApikey.value = config.ia_embeddings_api_key || '';
        if (provider === 'groq') {
            if (iaApikey) iaApikey.value = config.groq_api_key || '';
            if (iaModelo) iaModelo.value = config.groq_modelo || 'llama-3.1-8b-instant';
        } else if (provider === 'anthropic') {
            if (iaApikey) iaApikey.value = config.anthropic_api_key || '';
            if (iaModelo) iaModelo.value = config.anthropic_modelo || 'claude-opus-5-5';
        } else {
            if (iaApikey) iaApikey.value = config.openai_api_key || '';
            if (iaModelo) iaModelo.value = config.openai_modelo || 'gpt-3.5-turbo';
        }
    } catch (e) {
        console.error('Erro ao carregar configs de IA', e);
    }
}

btnSalvarIa?.addEventListener('click', async () => {
    const provider = iaProvider?.value || 'openai';
    const payload = {
        ia_provider: provider,
        openai_status: iaStatus.checked ? 'true' : 'false',
        openai_treinamento: iaTreinamento.value.trim(),
        ia_campanha_mes: iaCampanhaMes.value.trim(),
        ia_aprender_com_consultoras: iaAprenderConsultoras?.checked ? 'true' : 'false',
        // Chave mascarada ("••••1234", vinda do GET) que não foi editada é
        // ignorada pelo servidor — não sobrescreve a chave real.
        ...(provider === 'groq'
            ? { groq_api_key: iaApikey.value.trim(), groq_modelo: iaModelo.value }
            : provider === 'anthropic'
            ? { anthropic_api_key: iaApikey.value.trim(), anthropic_modelo: iaModelo.value }
            : { openai_api_key: iaApikey.value.trim(), openai_modelo: iaModelo.value }
        )
    };
    try {
        await fetch('/api/configuracoes', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        showToast('IA Configurad!', 'As configurações da inteligência artificial foram salvas.', 'success');
        addActivity('🧠', 'Configurações de IA salvas', new Date().toLocaleString('pt-BR'));
    } catch (e) {
        showToast('Erro', 'Não foi possível salvar as configurações da IA', 'error');
    }
});

// =====================================
// IA — APRENDER COM CONSULTORAS (exemplos reais via RAG)
// =====================================
const iaAprenderConsultoras   = document.getElementById('ia-aprender-consultoras');
const iaExemplosContagemEl    = document.getElementById('ia-exemplos-contagem');
const btnIaImportarHistorico  = document.getElementById('btn-ia-importar-historico');
const iaExemplosProgressoEl   = document.getElementById('ia-exemplos-progresso');
const iaEmbeddingsApikey      = document.getElementById('ia-embeddings-apikey');
const btnIaEmbeddingsApikeySalvar = document.getElementById('btn-ia-embeddings-apikey-salvar');

// Chave separada da usada pro chat — embeddings sempre passam pela OpenAI,
// mesmo com o provider de chat em Groq (é exatamente essa mistura que causou
// o bug real: um valor de chave do Groq acabou salvo no campo de chave da
// OpenAI, e como o campo só aparece na tela quando o provider é "OpenAI",
// ninguém percebeu até o backfill falhar com 401).
btnIaEmbeddingsApikeySalvar?.addEventListener('click', async () => {
    const valor = (iaEmbeddingsApikey?.value || '').trim();
    if (valor.includes('••••')) { showToast('Nada mudou', 'A chave salva continua a mesma.', 'success', 2000); return; }
    if (valor && !valor.startsWith('sk-')) {
        if (!confirm('Essa chave não começa com "sk-", que é o formato padrão das chaves da OpenAI — parece ser de outro provider (Groq, por exemplo). Salvar mesmo assim?')) return;
    }
    try {
        await fetch('/api/configuracoes', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ia_embeddings_api_key: valor })
        });
        showToast('Chave salva!', '', 'success', 2000);
    } catch (e) {
        showToast('Erro', 'Não foi possível salvar a chave', 'error');
    }
});

// Esse checkbox fica longe do botão "Salvar Configurações da IA" (outro
// card, lá em cima) — salva sozinho ao clicar, mesmo padrão dos outros
// toggles independentes do sistema (Automação, Programação), senão a pessoa
// marca, sai da tela sem lembrar de clicar em Salvar lá em cima, e ao voltar
// parece que "não salvou".
iaAprenderConsultoras?.addEventListener('change', async () => {
    try {
        await fetch('/api/configuracoes', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ia_aprender_com_consultoras: iaAprenderConsultoras.checked ? 'true' : 'false' })
        });
        showToast(iaAprenderConsultoras.checked ? 'Ativado' : 'Desativado', '', 'success', 2000);
    } catch (e) {
        showToast('Erro', 'Não foi possível salvar', 'error');
    }
});

async function loadIaExemplosContagem() {
    if (!iaExemplosContagemEl) return;
    try {
        const res = await fetch('/api/ia/exemplos/contagem');
        const data = await res.json();
        iaExemplosContagemEl.textContent = data.total || 0;
    } catch (e) {
        console.error('Erro ao carregar contagem de exemplos de IA', e);
    }
}

btnIaImportarHistorico?.addEventListener('click', async () => {
    if (!confirm('Isso vai escanear todo o histórico de conversas com respostas manuais de consultoras e gerar exemplos pra IA — usa a API da OpenAI (custo pequeno) e pode levar alguns minutos. Continuar?')) return;
    try {
        const res = await fetch('/api/ia/exemplos/importar-historico', { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao iniciar importação');
        btnIaImportarHistorico.disabled = true;
        if (iaExemplosProgressoEl) { iaExemplosProgressoEl.style.display = 'block'; iaExemplosProgressoEl.textContent = 'Iniciando...'; }
        showToast('Importação iniciada', 'Rodando em segundo plano.', 'success');
    } catch (err) {
        showToast('Erro', err.message, 'error');
    }
});

socket.on('ia_exemplos_progress', (p) => {
    if (!iaExemplosProgressoEl) return;
    iaExemplosProgressoEl.style.display = 'block';
    iaExemplosProgressoEl.textContent = `Processando ${p.processados}/${p.total} — ${p.indexados} exemplo(s) indexado(s)...`;
});

socket.on('ia_exemplos_done', (p) => {
    if (btnIaImportarHistorico) btnIaImportarHistorico.disabled = false;
    if (iaExemplosProgressoEl) iaExemplosProgressoEl.textContent = `✅ Concluído: ${p.indexados} exemplo(s) novo(s) indexado(s) de ${p.total} conversa(s) revisada(s).`;
    loadIaExemplosContagem();
});

// =====================================
// OVERRIDE MANUAL — BOTÃO "ATIVAR ROBÔ"
// =====================================
const btnRoboToggle  = document.getElementById('btn-robo-toggle');
const roboToggleMenu = document.getElementById('robo-toggle-menu');
let roboOverrideState = { ativo: false, indeterminado: false, ate: null };
let roboCountdownInterval = null;

function renderRoboToggle() {
    if (!btnRoboToggle) return;
    clearInterval(roboCountdownInterval);

    if (!roboOverrideState.ativo) {
        btnRoboToggle.textContent = '🤖 Ativar Robô';
        btnRoboToggle.className = 'btn-primary';
        return;
    }

    btnRoboToggle.className = 'btn-danger';
    if (roboOverrideState.indeterminado) {
        btnRoboToggle.textContent = '🟢 Robô Ativo — Desligar';
        return;
    }

    const atualizarLabel = () => {
        const restanteMs = roboOverrideState.ate - Date.now();
        if (restanteMs <= 0) {
            roboOverrideState = { ativo: false, indeterminado: false, ate: null };
            renderRoboToggle();
            return;
        }
        const min = Math.ceil(restanteMs / 60000);
        btnRoboToggle.textContent = `🟢 Robô Ativo (${min}min) — Desligar`;
    };
    atualizarLabel();
    roboCountdownInterval = setInterval(atualizarLabel, 1000);
}

async function loadRoboOverride() {
    try {
        const res = await fetch('/api/robo-override');
        roboOverrideState = await res.json();
        renderRoboToggle();
    } catch (e) {
        console.error('Erro ao carregar estado do robô', e);
    }
}

btnRoboToggle?.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (roboOverrideState.ativo) {
        try {
            const res = await fetch('/api/robo-override', { method: 'DELETE' });
            roboOverrideState = await res.json();
            renderRoboToggle();
            showToast('Robô desligado', 'Atendimento humano assumiu as respostas.', 'info');
            addActivity('🧑', 'Robô desligado manualmente', new Date().toLocaleString('pt-BR'));
        } catch (err) {
            showToast('Erro', 'Não foi possível desligar o robô', 'error');
        }
        return;
    }
    roboToggleMenu?.classList.toggle('open');
});

document.addEventListener('click', (e) => {
    if (roboToggleMenu?.classList.contains('open') && !roboToggleMenu.contains(e.target) && e.target !== btnRoboToggle) {
        roboToggleMenu.classList.remove('open');
    }
});

roboToggleMenu?.querySelectorAll('.robo-tempo-opcao').forEach(btn => {
    btn.addEventListener('click', async () => {
        const minutosAttr = btn.dataset.minutos;
        const minutos = minutosAttr ? Number(minutosAttr) : null;
        roboToggleMenu.classList.remove('open');
        try {
            const res = await fetch('/api/robo-override', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ minutos })
            });
            roboOverrideState = await res.json();
            renderRoboToggle();
            const desc = minutos ? `pelos próximos ${minutos} minutos` : 'por tempo indeterminado';
            showToast('Robô ativado!', `O robô vai responder ${desc}.`, 'success');
            addActivity('🤖', `Robô ativado manualmente (${minutos ? minutos + 'min' : 'indeterminado'})`, new Date().toLocaleString('pt-BR'));
        } catch (err) {
            showToast('Erro', 'Não foi possível ativar o robô', 'error');
        }
    });
});

socket.on('robo_override', (state) => {
    roboOverrideState = state;
    renderRoboToggle();
});

loadRoboOverride();

// =====================================
// COMPORTAMENTO DO ROBÔ — DELAY antes de responder
// =====================================
const cfgDelayResposta = document.getElementById('cfg-delay-resposta');

async function loadDelayResposta() {
    if (!cfgDelayResposta) return;
    try {
        const res = await fetch('/api/configuracoes');
        const config = await res.json();
        cfgDelayResposta.value = config.robo_delay_resposta_segundos || '0';
    } catch (e) {
        console.error('Erro ao carregar delay de resposta', e);
    }
}

cfgDelayResposta?.addEventListener('change', async () => {
    try {
        await fetch('/api/configuracoes', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ robo_delay_resposta_segundos: cfgDelayResposta.value })
        });
        const texto = cfgDelayResposta.value === '0' ? 'sem atraso' : `${cfgDelayResposta.value}s de atraso`;
        showToast('Delay atualizado!', `O robô agora responde com ${texto} antes de começar a digitar.`, 'success', 3500);
    } catch (e) {
        showToast('Erro', 'Não foi possível salvar o delay.', 'error');
    }
});

// =====================================
// INSTAGRAM (DMs)
// =====================================
const instagramWebhookUrlInput = document.getElementById('instagram-webhook-url');
const instagramVerifyTokenInput = document.getElementById('instagram-verify-token');
const instagramPageAccessTokenInput = document.getElementById('instagram-page-access-token');
const instagramAppSecretInput = document.getElementById('instagram-app-secret');
const btnInstagramConfigSalvar = document.getElementById('btn-instagram-config-salvar');

async function loadInstagramConfig() {
    if (!instagramWebhookUrlInput) return;
    instagramWebhookUrlInput.value = `${window.location.origin}/webhook/instagram`;
    try {
        const res = await fetch('/api/instagram/config');
        const config = await res.json();
        if (instagramVerifyTokenInput) instagramVerifyTokenInput.value = config.verify_token || '';
        if (instagramPageAccessTokenInput) instagramPageAccessTokenInput.value = config.page_access_token || '';
        if (instagramAppSecretInput) instagramAppSecretInput.value = config.app_secret || '';
    } catch (e) {
        console.error('Erro ao carregar configuração do Instagram', e);
    }
}

btnInstagramConfigSalvar?.addEventListener('click', async () => {
    try {
        await fetch('/api/instagram/config', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                verify_token: instagramVerifyTokenInput?.value || '',
                page_access_token: instagramPageAccessTokenInput?.value || '',
                app_secret: instagramAppSecretInput?.value || '',
            }),
        });
        showToast('Instagram salvo!', 'Configuração atualizada.', 'success', 3000);
    } catch (e) {
        showToast('Erro', 'Não foi possível salvar a configuração do Instagram.', 'error');
    }
});

// =====================================
// WHATSAPP BUSINESS CLOUD API (API oficial da Meta)
// =====================================
const whatsappCloudWebhookUrlInput = document.getElementById('whatsapp-cloud-webhook-url');
const whatsappCloudVerifyTokenInput = document.getElementById('whatsapp-cloud-verify-token');
const whatsappCloudAccessTokenInput = document.getElementById('whatsapp-cloud-access-token');
const whatsappCloudPhoneNumberIdInput = document.getElementById('whatsapp-cloud-phone-number-id');
const whatsappCloudWabaIdInput = document.getElementById('whatsapp-cloud-waba-id');
const whatsappCloudAppSecretInput = document.getElementById('whatsapp-cloud-app-secret');
const btnWhatsappCloudConfigSalvar = document.getElementById('btn-whatsapp-cloud-config-salvar');

async function loadWhatsappCloudConfig() {
    if (!whatsappCloudWebhookUrlInput) return;
    whatsappCloudWebhookUrlInput.value = `${window.location.origin}/webhook/whatsapp-cloud`;
    try {
        const res = await fetch('/api/whatsapp-cloud/config');
        const config = await res.json();
        if (whatsappCloudVerifyTokenInput) whatsappCloudVerifyTokenInput.value = config.verify_token || '';
        // access_token/app_secret vêm mascarados da API (só os últimos 4
        // caracteres) — guarda o valor mascarado em dataset pra comparar no
        // Salvar e não reenviar ele por engano como se fosse o token real
        // (ver GET /api/whatsapp-cloud/config em chatbot.js).
        if (whatsappCloudAccessTokenInput) {
            whatsappCloudAccessTokenInput.value = config.access_token || '';
            whatsappCloudAccessTokenInput.dataset.mascarado = config.access_token || '';
        }
        if (whatsappCloudPhoneNumberIdInput) whatsappCloudPhoneNumberIdInput.value = config.phone_number_id || '';
        if (whatsappCloudWabaIdInput) whatsappCloudWabaIdInput.value = config.waba_id || '';
        if (whatsappCloudAppSecretInput) {
            whatsappCloudAppSecretInput.value = config.app_secret || '';
            whatsappCloudAppSecretInput.dataset.mascarado = config.app_secret || '';
        }
    } catch (e) {
        console.error('Erro ao carregar configuração do WhatsApp Business API', e);
    }
    loadCoexConfig();
}

// Botão liga/desliga da Coexistência (ver GET/PUT /api/whatsapp-cloud/coex).
const coexStatusSpan = document.getElementById('coex-status');
const btnCoexToggle = document.getElementById('btn-coex-toggle');
let coexAtiva = true;

async function loadCoexConfig() {
    try {
        const res = await fetch('/api/whatsapp-cloud/coex');
        const coex = await res.json();
        coexAtiva = !!coex.ativa;
        const painelCoex = document.getElementById('painel-coex-status');
        if (painelCoex) {
            const numeroCoex = coex.display_phone_number || (coex.phone_number_id ? `ID ${coex.phone_number_id}` : 'nenhum número detectado');
            painelCoex.textContent = coexAtiva
                ? `● Ativa — ${numeroCoex}${coex.contatos ? ` · ${coex.contatos} contato(s)` : ''}`
                : '● Desativada (ative em Configurações)';
            painelCoex.style.color = coexAtiva ? 'var(--green)' : 'var(--text-3)';
        }
        if (coexStatusSpan && btnCoexToggle) {
            const numero = coex.display_phone_number || (coex.phone_number_id ? `ID ${coex.phone_number_id}` : 'nenhum número detectado ainda');
            coexStatusSpan.innerHTML = `${coexAtiva ? '🟢 Ativa' : '🔴 Desativada'} — ${numero}${coex.contatos ? ` · ${coex.contatos} contato(s)` : ''}`;
            btnCoexToggle.textContent = coexAtiva ? '⏸️ Desativar Coexistência' : '▶️ Ativar Coexistência';
            btnCoexToggle.disabled = false;
        }
        // O selo "Só API Oficial" / "API Oficial + Coexistência" depende de
        // coexAtiva — se já estava mostrando esse estado quando essa busca
        // termina (ela é assíncrona, pode responder depois do socket já ter
        // mandado 'principal_desativado'), redesenha com o valor certo.
        if (currentBadgeState === 'desativado') setBadge('desativado');
    } catch (e) {
        if (coexStatusSpan) coexStatusSpan.textContent = 'Erro ao carregar status da Coexistência.';
    }
}
// Busca o valor de verdade assim que a página carrega, em vez de só quando
// a seção de Configurações é aberta — senão coexAtiva ficava preso no
// default (true) até alguém visitar Configurações nessa aba.
loadCoexConfig();

btnCoexToggle?.addEventListener('click', async () => {
    btnCoexToggle.disabled = true;
    try {
        await fetch('/api/whatsapp-cloud/coex', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ativa: !coexAtiva }),
        });
        showToast(!coexAtiva ? 'Coexistência ativada' : 'Coexistência desativada', '', 'success', 3000);
    } catch (e) {
        showToast('Erro', 'Não foi possível alterar a Coexistência.', 'error');
    }
    await loadCoexConfig();
});

btnWhatsappCloudConfigSalvar?.addEventListener('click', async () => {
    try {
        const corpo = {
            verify_token: whatsappCloudVerifyTokenInput?.value || '',
            phone_number_id: whatsappCloudPhoneNumberIdInput?.value || '',
            waba_id: whatsappCloudWabaIdInput?.value || '',
        };
        // Só manda access_token/app_secret se o campo foi de fato editado
        // (valor diferente do mascarado que veio do GET) — senão o Salvar
        // sobrescreveria o token real salvo no banco pela string mascarada
        // ("••••••••1234") exibida no campo.
        if (whatsappCloudAccessTokenInput && whatsappCloudAccessTokenInput.value !== whatsappCloudAccessTokenInput.dataset.mascarado) {
            corpo.access_token = whatsappCloudAccessTokenInput.value || '';
        }
        if (whatsappCloudAppSecretInput && whatsappCloudAppSecretInput.value !== whatsappCloudAppSecretInput.dataset.mascarado) {
            corpo.app_secret = whatsappCloudAppSecretInput.value || '';
        }
        await fetch('/api/whatsapp-cloud/config', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(corpo),
        });
        await loadWhatsappCloudConfig();
        showToast('WhatsApp Business salvo!', 'Configuração atualizada.', 'success', 3000);
    } catch (e) {
        showToast('Erro', 'Não foi possível salvar a configuração do WhatsApp Business.', 'error');
    }
});

// =====================================
// GYMPULSEPRO (resumo diário de treino)
// =====================================
const gympulseWebhookUrlInput = document.getElementById('gympulse-webhook-url');
const gympulseWebhookKeyInput = document.getElementById('gympulse-webhook-key');
const btnGympulseGerarChave = document.getElementById('btn-gympulse-gerar-chave');

async function loadGympulseConfig() {
    if (!gympulseWebhookUrlInput) return;
    gympulseWebhookUrlInput.value = `${window.location.origin}/webhooks/gympulse-daily-report`;
    try {
        const res = await fetch('/api/gympulse/config');
        const config = await res.json();
        if (gympulseWebhookKeyInput) gympulseWebhookKeyInput.value = config.webhook_key || '';
    } catch (e) {
        console.error('Erro ao carregar configuração do GympulsePro', e);
    }
}

btnGympulseGerarChave?.addEventListener('click', async () => {
    if (!confirm('Gerar uma chave nova? A chave atual para de funcionar na hora — só faça isso se já for atualizar do lado do GympulsePro também.')) return;
    try {
        const res = await fetch('/api/gympulse/config', { method: 'PUT' });
        const data = await res.json();
        if (gympulseWebhookKeyInput) gympulseWebhookKeyInput.value = data.webhook_key || '';
        showToast('Chave gerada!', 'Atualize a configuração no GympulsePro com a nova chave.', 'success', 4000);
    } catch (e) {
        showToast('Erro', 'Não foi possível gerar uma nova chave.', 'error');
    }
});

// =====================================
// ENTREGAS (aviso de nova entrega pro entregador)
// =====================================
const entregasWebhookUrlInput = document.getElementById('entregas-webhook-url');
const entregasWebhookKeyInput = document.getElementById('entregas-webhook-key');
const btnEntregasGerarChave = document.getElementById('btn-entregas-gerar-chave');
const btnEntregasAtiva = document.getElementById('btn-entregas-ativa');
const entregasAtivaRotulo = document.getElementById('entregas-ativa-rotulo');
let entregasAtiva = true;

function renderEntregasAtiva() {
    if (btnEntregasAtiva) btnEntregasAtiva.className = `toggle-btn ${entregasAtiva ? 'on' : 'off'}`;
    if (entregasAtivaRotulo) {
        entregasAtivaRotulo.textContent = entregasAtiva ? 'Ligada' : 'Desligada';
        entregasAtivaRotulo.style.color = entregasAtiva ? 'var(--green)' : 'var(--text-3)';
    }
}

async function loadEntregasConfig() {
    if (!entregasWebhookUrlInput) return;
    entregasWebhookUrlInput.value = `${window.location.origin}/webhooks/nova-entrega`;
    try {
        const res = await fetch('/api/entregas/config');
        const config = await res.json();
        if (entregasWebhookKeyInput) entregasWebhookKeyInput.value = config.webhook_key || '';
        entregasAtiva = config.ativa !== false;
        renderEntregasAtiva();
    } catch (e) {
        console.error('Erro ao carregar configuração de Entregas', e);
    }
}

btnEntregasAtiva?.addEventListener('click', async () => {
    const ativar = !entregasAtiva;
    if (!ativar && !confirm('Desligar a integração de Entregas? Os entregadores param de receber o aviso de nova entrega até ligar de novo.')) return;
    try {
        const res = await fetch('/api/entregas/ativa', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ativa: ativar }),
        });
        if (!res.ok) throw new Error('Falha ao salvar');
        entregasAtiva = !!(await res.json()).ativa;
        renderEntregasAtiva();
        showToast('Entregas', entregasAtiva ? 'Integração ligada' : 'Integração desligada', 'success', 2500);
    } catch (e) {
        showToast('Erro', 'Não foi possível salvar', 'error');
    }
});

btnEntregasGerarChave?.addEventListener('click', async () => {
    if (!confirm('Gerar uma chave nova? A chave atual para de funcionar na hora — só faça isso se já for atualizar do lado do sistema de entregas também.')) return;
    try {
        const res = await fetch('/api/entregas/config', { method: 'PUT' });
        const data = await res.json();
        if (entregasWebhookKeyInput) entregasWebhookKeyInput.value = data.webhook_key || '';
        showToast('Chave gerada!', 'Copie agora e cole no sistema de entregas.', 'success', 4000);
    } catch (e) {
        showToast('Erro', 'Não foi possível gerar uma nova chave.', 'error');
    }
});

// =====================================
// HORÁRIO DE FUNCIONAMENTO
// =====================================
const horarioAtivo          = document.getElementById('horario-ativo');
const horarioModoPadrao     = document.getElementById('horario-modo-padrao');
const horarioMensagemHumano = document.getElementById('horario-mensagem-humano');
const horarioFallbackAtivo    = document.getElementById('horario-fallback-ativo');
const horarioFallbackSegundos = document.getElementById('horario-fallback-segundos');
const btnSalvarHorario      = document.getElementById('btn-salvar-horario');
const horarioFaixasList     = document.getElementById('horario-faixas-list');
const btnAddFaixa           = document.getElementById('btn-add-faixa');

const DIAS_SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
let horarioFaixas = []; // [{ dias: [1,2,3,4,5], inicio: '07:00', fim: '11:00', modo: 'humano' }, ...]
// Só vira true depois que loadHorarioConfig() carrega as faixas de verdade
// do servidor — sem essa trava, se o fetch falhar (rede instável, servidor
// reconectando o WhatsApp bem nesse momento), horarioFaixas fica no [] do
// estado inicial e continua parecendo normal na tela; clicar em Salvar por
// QUALQUER motivo (nem precisa mexer nas faixas) mandava faixas:[] pro
// servidor, que APAGA todas as faixas configuradas de verdade — foi
// exatamente o caso relatado de "configurei e sumiu sozinho".
let horarioConfigCarregado = false;

// Lê o estado atual dos inputs de volta para horarioFaixas, para não perder
// edições em andamento ao adicionar/remover uma faixa ou salvar.
function sincronizarFaixasDoDOM() {
    if (!horarioFaixasList) return;
    horarioFaixasList.querySelectorAll('.faixa-row').forEach(row => {
        const idx = Number(row.dataset.idx);
        const dias = Array.from(row.querySelectorAll('.faixa-dia')).filter(cb => cb.checked).map(cb => Number(cb.dataset.dia));
        const inicio = row.querySelector('.faixa-inicio').value || '00:00';
        const fim = row.querySelector('.faixa-fim').value || '00:00';
        const modo = row.querySelector('.faixa-modo').value;
        horarioFaixas[idx] = { dias, inicio, fim, modo };
    });
}

function renderFaixas() {
    if (!horarioFaixasList) return;
    if (horarioFaixas.length === 0) {
        horarioFaixasList.innerHTML = '<p style="color:var(--text-3);font-size:.85rem">Nenhuma faixa cadastrada — clique em "+ Adicionar faixa".</p>';
        return;
    }
    horarioFaixasList.innerHTML = horarioFaixas.map((f, idx) => `
        <div class="faixa-row" data-idx="${idx}" style="display:flex;flex-wrap:wrap;gap:.6rem;align-items:center;padding:.7rem;background:rgba(255,255,255,0.03);border-radius:8px;margin-bottom:.6rem">
            <div style="display:flex;flex-wrap:wrap;gap:.4rem;flex:1;min-width:210px">
                ${DIAS_SEMANA.map((label, d) => `
                    <label style="display:flex;align-items:center;gap:.25rem;cursor:pointer;font-size:.78rem">
                        <input type="checkbox" class="faixa-dia" data-dia="${d}" ${f.dias.includes(d) ? 'checked' : ''} style="accent-color:var(--green)"> ${label}
                    </label>
                `).join('')}
            </div>
            <input type="time" class="faixa-inicio" value="${f.inicio}" style="width:110px">
            <span style="color:var(--text-3)">até</span>
            <input type="time" class="faixa-fim" value="${f.fim}" style="width:110px">
            <select class="faixa-modo" style="background:var(--input-bg);border:1px solid rgba(255,255,255,0.1);border-radius:var(--radius-sm);padding:.5rem .7rem;color:var(--text-1)">
                <option value="robo" ${f.modo === 'robo' ? 'selected' : ''}>🤖 Robô</option>
                <option value="humano" ${f.modo === 'humano' ? 'selected' : ''}>🧑 Humano</option>
            </select>
            <button type="button" class="btn-remove-faixa" data-idx="${idx}" style="background:none;border:none;color:var(--red);font-size:1.1rem;cursor:pointer;padding:.2rem .5rem">✕</button>
        </div>
    `).join('');
}

btnAddFaixa?.addEventListener('click', () => {
    sincronizarFaixasDoDOM();
    horarioFaixas.push({ dias: [1, 2, 3, 4, 5], inicio: '08:00', fim: '18:00', modo: 'robo' });
    renderFaixas();
});

horarioFaixasList?.addEventListener('click', (e) => {
    const btn = e.target.closest('.btn-remove-faixa');
    if (!btn) return;
    sincronizarFaixasDoDOM();
    horarioFaixas.splice(Number(btn.dataset.idx), 1);
    renderFaixas();
});

async function loadHorarioConfig() {
    horarioConfigCarregado = false;
    if (btnSalvarHorario) btnSalvarHorario.disabled = true;
    try {
        const res = await fetch('/api/horarios');
        if (!res.ok) throw new Error('resposta ' + res.status);
        const data = await res.json();
        if (horarioAtivo) horarioAtivo.checked = !!data.ativo;
        if (horarioModoPadrao) horarioModoPadrao.value = data.modo_padrao || 'robo';
        if (horarioMensagemHumano) horarioMensagemHumano.value = data.mensagem_humano || '';
        if (horarioFallbackAtivo) horarioFallbackAtivo.checked = !!data.fallback_ativo;
        if (horarioFallbackSegundos) horarioFallbackSegundos.value = data.fallback_segundos || 180;
        horarioFaixas = (data.faixas || []).map(f => ({ dias: f.dias, inicio: f.inicio, fim: f.fim, modo: f.modo }));
        renderFaixas();
        horarioConfigCarregado = true;
        if (btnSalvarHorario) btnSalvarHorario.disabled = false;
    } catch (e) {
        console.error('Erro ao carregar horário de funcionamento', e);
        showToast('Erro ao carregar horário', 'Não deu pra carregar a configuração de horário. Recarregue a página antes de mexer aqui — salvar agora apagaria as faixas configuradas.', 'error', 8000);
    }
}

btnSalvarHorario?.addEventListener('click', async () => {
    // Trava de segurança: nunca salvar com base num estado que não veio de
    // verdade do servidor (ver comentário na declaração de horarioConfigCarregado).
    if (!horarioConfigCarregado) {
        showToast('Ainda carregando', 'Aguarde a configuração de horário carregar (ou recarregue a página) antes de salvar.', 'error');
        return;
    }
    sincronizarFaixasDoDOM();
    const payload = {
        ativo: !!horarioAtivo?.checked,
        modo_padrao: horarioModoPadrao?.value || 'robo',
        mensagem_humano: (horarioMensagemHumano?.value || '').trim(),
        fallback_ativo: !!horarioFallbackAtivo?.checked,
        fallback_segundos: Number(horarioFallbackSegundos?.value) || 180,
        faixas: horarioFaixas.filter(f => f.dias.length > 0)
    };
    try {
        await fetch('/api/horarios', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        showToast('Horário salvo!', 'As faixas de horário de funcionamento foram atualizadas.', 'success');
        addActivity('⏰', 'Horário de funcionamento atualizado', new Date().toLocaleString('pt-BR'));
    } catch (e) {
        showToast('Erro', 'Não foi possível salvar o horário de funcionamento', 'error');
    }
});

// =====================================
// PROGRAMAÇÃO — agenda automações pra disparar sozinhas em dias/horário
// =====================================
const programacoesLista        = document.getElementById('programacoes-lista');
const btnNovaProgramacao       = document.getElementById('btn-nova-programacao');
const modalProgramacao         = document.getElementById('modal-programacao-overlay');
const modalProgramacaoTitulo   = document.getElementById('modal-programacao-titulo');
const programacaoIdInput       = document.getElementById('programacao-id');
const programacaoNomeInput     = document.getElementById('programacao-nome');
const programacaoDiasDiv       = document.getElementById('programacao-dias');
const programacaoHorarioInput  = document.getElementById('programacao-horario');
const programacaoAcoesListaDiv = document.getElementById('programacao-acoes-lista');
const btnAddProgramacaoAcao    = document.getElementById('btn-add-programacao-acao');
const btnProgramacaoSalvar     = document.getElementById('btn-programacao-salvar');
const modalProgramacaoFechar   = document.getElementById('modal-programacao-fechar');

let programacaoDiasSelecionados = [1, 2, 3, 4, 5];
let programacaoAcoesForm = []; // [{ tipo: 'automacao'|'disparo', valor: automacao_id | chave_da_campanha }, ...]

function renderProgramacaoDias() {
    if (!programacaoDiasDiv) return;
    programacaoDiasDiv.innerHTML = DIAS_SEMANA.map((label, d) => `
        <label style="display:flex;align-items:center;gap:.3rem;cursor:pointer;font-size:.82rem">
            <input type="checkbox" class="programacao-dia" data-dia="${d}" ${programacaoDiasSelecionados.includes(d) ? 'checked' : ''} style="accent-color:var(--green)"> ${label}
        </label>
    `).join('');
}

programacaoDiasDiv?.addEventListener('change', (e) => {
    if (!e.target.classList.contains('programacao-dia')) return;
    const dia = Number(e.target.dataset.dia);
    if (e.target.checked) { if (!programacaoDiasSelecionados.includes(dia)) programacaoDiasSelecionados.push(dia); }
    else programacaoDiasSelecionados = programacaoDiasSelecionados.filter(d => d !== dia);
});

// Cada ação escolhe primeiro um TIPO — e o tipo decide qual AÇÃO roda de
// verdade no horário agendado (ver checarProgramacoes no backend):
// "Automação" roda Importar Lista — sincroniza a fila da automação com quem
// tem a etiqueta agora. "Disparo" roda Disparar Mensagens — manda pra quem
// já está na fila. Os dois escolhem direto da lista de Automações de verdade
// (antes "Disparo" só listava uma lista fixa de 10 "campanhas" no código —
// CAMPANHAS_INFO — que ficava desatualizada toda vez que nascia uma
// automação nova, tipo a "Renovação Antecipada": ficava só importando
// (Automação) sem nunca ter como programar o Disparo dela, já que não
// aparecia nessa lista). Por isso costuma fazer sentido encadear os dois na
// mesma automação: 1ª ação "Automação" importa, 2ª ação "Disparo" dispara.
function renderProgramacaoAcoesForm() {
    if (!programacaoAcoesListaDiv) return;
    if (programacaoAcoesForm.length === 0) {
        programacaoAcoesListaDiv.innerHTML = '<p style="color:var(--text-3);font-size:.82rem">Nenhuma ação adicionada — clique em "+ Adicionar outra ação".</p>';
        return;
    }
    programacaoAcoesListaDiv.innerHTML = programacaoAcoesForm.map((acao, idx) => `
        <div style="display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;background:rgba(255,255,255,0.03);border-radius:8px;padding:.6rem">
            <select class="programacao-acao-tipo" data-idx="${idx}" style="background:var(--input-bg);border:1px solid rgba(255,255,255,0.1);border-radius:var(--radius-sm);padding:.55rem .7rem;color:var(--text-1);font-family:'Inter',sans-serif;font-size:.85rem">
                <option value="automacao" ${acao.tipo === 'automacao' ? 'selected' : ''}>Automação (Importar Lista)</option>
                <option value="disparo" ${acao.tipo === 'disparo' ? 'selected' : ''}>Disparo (Disparar Mensagens)</option>
            </select>
            <select class="programacao-acao-valor" data-idx="${idx}" style="flex:1;min-width:180px;background:var(--input-bg);border:1px solid rgba(255,255,255,0.1);border-radius:var(--radius-sm);padding:.55rem .7rem;color:var(--text-1);font-family:'Inter',sans-serif;font-size:.85rem">
                <option value="">Selecione uma automação...</option>
                ${automacoesGlobais.map(a => `<option value="${a.id}" ${String(acao.valor) === String(a.id) ? 'selected' : ''}>${a.nome}${!a.ativo ? ' (pausada)' : ''}</option>`).join('')}
            </select>
            <button type="button" class="btn-remove-programacao-acao" data-idx="${idx}" style="background:none;border:none;color:var(--red);font-size:1.1rem;cursor:pointer;padding:.2rem .5rem">✕</button>
        </div>
        ${idx < programacaoAcoesForm.length - 1 ? `
            <div style="display:flex;align-items:center;gap:.5rem;padding:.2rem 0 .2rem .8rem;border-left:2px solid rgba(255,255,255,0.08);margin-left:1rem">
                <span style="color:var(--text-3);font-size:.75rem">⏱️ Esperar</span>
                <select class="programacao-acao-intervalo" data-idx="${idx}" style="background:var(--input-bg);border:1px solid rgba(255,255,255,0.1);border-radius:var(--radius-sm);padding:.35rem .6rem;color:var(--text-1);font-family:'Inter',sans-serif;font-size:.78rem">
                    <option value="60" ${(acao.intervaloDepoisSegundos || 60) === 60 ? 'selected' : ''}>1 minuto</option>
                    <option value="180" ${acao.intervaloDepoisSegundos === 180 ? 'selected' : ''}>3 minutos</option>
                    <option value="300" ${acao.intervaloDepoisSegundos === 300 ? 'selected' : ''}>5 minutos</option>
                </select>
                <span style="color:var(--text-3);font-size:.75rem">antes da próxima ação</span>
            </div>
        ` : ''}
    `).join('');
}

function sincronizarProgramacaoAcoesDoDOM() {
    if (!programacaoAcoesListaDiv) return;
    programacaoAcoesListaDiv.querySelectorAll('.programacao-acao-tipo').forEach(sel => {
        const idx = Number(sel.dataset.idx);
        if (programacaoAcoesForm[idx]) programacaoAcoesForm[idx].tipo = sel.value;
    });
    programacaoAcoesListaDiv.querySelectorAll('.programacao-acao-valor').forEach(sel => {
        const idx = Number(sel.dataset.idx);
        if (programacaoAcoesForm[idx]) programacaoAcoesForm[idx].valor = sel.value;
    });
    programacaoAcoesListaDiv.querySelectorAll('.programacao-acao-intervalo').forEach(sel => {
        const idx = Number(sel.dataset.idx);
        if (programacaoAcoesForm[idx]) programacaoAcoesForm[idx].intervaloDepoisSegundos = Number(sel.value);
    });
}

btnAddProgramacaoAcao?.addEventListener('click', () => {
    sincronizarProgramacaoAcoesDoDOM();
    programacaoAcoesForm.push({ tipo: 'automacao', valor: '', intervaloDepoisSegundos: 60 });
    renderProgramacaoAcoesForm();
});

programacaoAcoesListaDiv?.addEventListener('click', (e) => {
    const btn = e.target.closest('.btn-remove-programacao-acao');
    if (!btn) return;
    sincronizarProgramacaoAcoesDoDOM();
    programacaoAcoesForm.splice(Number(btn.dataset.idx), 1);
    renderProgramacaoAcoesForm();
});

// Trocar o Tipo (Automação ↔ Disparo) só muda o que roda no horário
// agendado — a automação escolhida no segundo seletor continua a mesma
// (ambos os tipos usam automacao_id), não precisa resetar o valor.
programacaoAcoesListaDiv?.addEventListener('change', (e) => {
    if (!e.target.classList.contains('programacao-acao-tipo')) return;
    sincronizarProgramacaoAcoesDoDOM();
    renderProgramacaoAcoesForm();
});

async function abrirModalProgramacao(prog = null) {
    if (automacoesGlobais.length === 0) await loadAutomacoes();
    if (modalProgramacaoTitulo) modalProgramacaoTitulo.textContent = prog ? '✏️ Editar Programação' : '➕ Nova Programação';
    if (programacaoIdInput) programacaoIdInput.value = prog?.id || '';
    if (programacaoNomeInput) programacaoNomeInput.value = prog?.nome || '';
    if (programacaoHorarioInput) programacaoHorarioInput.value = prog?.horario || '08:00';
    programacaoDiasSelecionados = prog ? [...prog.dias] : [1, 2, 3, 4, 5];
    // "Automação" = roda Importar Lista (sincroniza fila); "Disparo" = roda
    // Disparar Mensagens (manda pra fila). Os dois guardam o automacao_id
    // direto agora — campanha_chave é só resquício de exibição de uma versão
    // antiga (ver renderProgramacaoAcoesForm), nunca mais precisa dele aqui.
    programacaoAcoesForm = prog ? prog.acoes.map(a => ({
        tipo: a.tipo === 'automacao' ? 'automacao' : 'disparo',
        valor: a.automacao_id,
        intervaloDepoisSegundos: a.intervalo_depois_segundos || 60,
    })) : [];
    renderProgramacaoDias();
    renderProgramacaoAcoesForm();
    modalProgramacao?.classList.add('open');
}

btnNovaProgramacao?.addEventListener('click', () => abrirModalProgramacao(null));
modalProgramacaoFechar?.addEventListener('click', () => modalProgramacao?.classList.remove('open'));

btnProgramacaoSalvar?.addEventListener('click', async () => {
    sincronizarProgramacaoAcoesDoDOM();
    const nome = (programacaoNomeInput?.value || '').trim();
    const horario = programacaoHorarioInput?.value || '';
    if (!nome) { showToast('Erro', 'Digite um nome pra programação.', 'error'); return; }
    if (programacaoDiasSelecionados.length === 0) { showToast('Erro', 'Escolha pelo menos um dia da semana.', 'error'); return; }
    if (!horario) { showToast('Erro', 'Escolha um horário.', 'error'); return; }
    if (programacaoAcoesForm.length === 0) { showToast('Erro', 'Adicione pelo menos uma ação.', 'error'); return; }

    // "Automação" roda Importar Lista (gera a fila a partir da etiqueta);
    // "Disparo" roda Disparar Mensagens (manda pra quem já está na fila) —
    // os dois apontam direto pro automacao_id escolhido, sem passar mais por
    // nenhuma resolução de "campanha" (ver renderProgramacaoAcoesForm).
    if (automacoesGlobais.length === 0) await loadAutomacoes();
    const acoes = [];
    for (const acao of programacaoAcoesForm) {
        if (!acao.valor) { showToast('Erro', 'Preencha todas as ações antes de salvar.', 'error'); return; }
        acoes.push({ automacao_id: Number(acao.valor), tipo: acao.tipo === 'automacao' ? 'automacao' : 'disparo', campanha_chave: null, intervalo_depois_segundos: acao.intervaloDepoisSegundos || 60 });
    }

    const payload = { nome, dias: programacaoDiasSelecionados, horario, acoes };
    const id = programacaoIdInput?.value;
    try {
        const res = await fetch(id ? `/api/programacoes/${id}` : '/api/programacoes', {
            method: id ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao salvar programação');
        showToast('Programação salva!', '', 'success');
        modalProgramacao?.classList.remove('open');
        loadProgramacoes();
    } catch (err) {
        showToast('Erro', err.message, 'error');
    }
});

function renderProgramacoes(lista) {
    if (!programacoesLista) return;
    if (lista.length === 0) {
        programacoesLista.innerHTML = '<div style="padding:1.5rem;text-align:center;color:var(--text-3)">Nenhuma programação criada ainda.</div>';
        return;
    }
    programacoesLista.innerHTML = lista.map(p => {
        const diasTxt = p.dias.length === 7 ? 'Todos os dias' : p.dias.sort().map(d => DIAS_SEMANA[d]).join(', ');
        const acoesTxt = p.acoes.map(a => {
            const rotulo = a.tipo === 'automacao' ? '📥 Importar' : '🚀 Disparar';
            return `<span class="etiqueta-chip" style="background:${a.etiqueta_cor || '#25D366'}22;color:${a.etiqueta_cor || '#25D366'};border:1px solid ${a.etiqueta_cor || '#25D366'}55">${rotulo} · ${a.nome}${!a.ativo ? ' ⏸️' : ''}</span>`;
        }).join(' ');
        return `
            <div class="card glass" style="padding:1rem 1.2rem" data-programacao-id="${p.id}">
                <div style="display:flex;align-items:center;gap:1rem;flex-wrap:wrap">
                    <div style="flex:1;min-width:200px">
                        <div style="font-weight:600;color:var(--text-1);font-size:.9rem;margin-bottom:.3rem">${p.nome}</div>
                        <div style="font-size:.78rem;color:var(--text-3)">🗓️ ${diasTxt} · ⏰ ${p.horario}</div>
                        <div style="display:flex;gap:.4rem;flex-wrap:wrap;margin-top:.5rem">${acoesTxt}</div>
                    </div>
                    <label style="display:flex;align-items:center;gap:.4rem;font-size:.78rem;color:var(--text-3);cursor:pointer">
                        <input type="checkbox" class="programacao-toggle-ativo" data-id="${p.id}" ${p.ativo ? 'checked' : ''} style="accent-color:var(--green);width:16px;height:16px">
                        Ativo
                    </label>
                    <button type="button" class="btn-secondary btn-editar-programacao" data-id="${p.id}" style="padding:.4rem .8rem;font-size:.78rem">✏️ Editar</button>
                    <button type="button" class="btn-danger btn-excluir-programacao" data-id="${p.id}" style="padding:.4rem .8rem;font-size:.78rem">🗑️</button>
                </div>
            </div>
        `;
    }).join('');
}

let programacoesGlobais = [];
async function loadProgramacoes() {
    if (!programacoesLista) return;
    try {
        const res = await fetch('/api/programacoes');
        programacoesGlobais = await res.json();
        renderProgramacoes(programacoesGlobais);
    } catch (e) {
        programacoesLista.innerHTML = '<div style="padding:1.5rem;text-align:center;color:var(--text-3)">Erro ao carregar programações.</div>';
    }
}

programacoesLista?.addEventListener('click', async (e) => {
    const btnEditar = e.target.closest('.btn-editar-programacao');
    if (btnEditar) {
        const prog = programacoesGlobais.find(p => p.id === Number(btnEditar.dataset.id));
        if (prog) abrirModalProgramacao(prog);
        return;
    }
    const btnExcluir = e.target.closest('.btn-excluir-programacao');
    if (btnExcluir) {
        if (!confirm('Excluir essa programação? As automações vinculadas continuam existindo, só param de disparar sozinhas.')) return;
        try {
            await fetch(`/api/programacoes/${btnExcluir.dataset.id}`, { method: 'DELETE' });
            showToast('Programação excluída', '', 'success', 2500);
            loadProgramacoes();
        } catch (err) {
            showToast('Erro', 'Não foi possível excluir a programação', 'error');
        }
    }
});

programacoesLista?.addEventListener('change', async (e) => {
    const toggle = e.target.closest('.programacao-toggle-ativo');
    if (!toggle) return;
    try {
        await fetch(`/api/programacoes/${toggle.dataset.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ativo: toggle.checked })
        });
        showToast(toggle.checked ? 'Programação ativada' : 'Programação pausada', '', 'success', 2000);
    } catch (e) {
        showToast('Erro', 'Não foi possível atualizar a programação', 'error');
    }
});

// =====================================
// ETIQUETAS (compartilhado entre Regras, Conversas e Lista de Contatos)
// =====================================
const ETIQUETA_PALETA = ['#25D366', '#3b7de8', '#f59e0b', '#ef4444', '#a855f7', '#14b8a6', '#ec4899', '#84cc16'];
let todasEtiquetas = [];

async function loadEtiquetas() {
    try {
        const res = await fetch('/api/etiquetas');
        todasEtiquetas = await res.json();
    } catch (e) {
        console.error('Erro ao carregar etiquetas', e);
    }
    return todasEtiquetas;
}

async function criarEtiquetaRapida() {
    const nome = prompt('Nome da nova etiqueta:');
    if (!nome || !nome.trim()) return null;
    const cor = ETIQUETA_PALETA[todasEtiquetas.length % ETIQUETA_PALETA.length];
    try {
        const res = await fetch('/api/etiquetas', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nome: nome.trim(), cor })
        });
        const nova = await res.json();
        if (!res.ok) { showToast('Erro', nova.error || 'Não foi possível criar a etiqueta', 'error'); return null; }
        todasEtiquetas.push(nova);
        return nova;
    } catch (e) {
        showToast('Erro', 'Não foi possível criar a etiqueta', 'error');
        return null;
    }
}

function etiquetaChipHtml(etiqueta, removivel) {
    return `<span class="etiqueta-chip" style="background:${etiqueta.cor}22;color:${etiqueta.cor};border:1px solid ${etiqueta.cor}55">
        ${etiqueta.nome}${removivel ? `<button type="button" class="etiqueta-chip-remove" data-etiqueta-id="${etiqueta.id}">×</button>` : ''}
    </span>`;
}

async function aplicarEtiquetaContato(telefone, etiquetaId) {
    await fetch(`/api/contatos/${telefone}/etiquetas`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ etiqueta_id: etiquetaId })
    });
}

async function removerEtiquetaContato(telefone, etiquetaId) {
    await fetch(`/api/contatos/${telefone}/etiquetas/${etiquetaId}`, { method: 'DELETE' });
}

// =====================================
// MODAL: GERENCIAR ETIQUETAS (editar/excluir)
// =====================================
const modalEtiquetasOverlay = document.getElementById('modal-etiquetas-overlay');
const etiquetasGerenciarLista = document.getElementById('etiquetas-gerenciar-lista');

function renderGerenciarEtiquetasLista() {
    if (!etiquetasGerenciarLista) return;
    if (todasEtiquetas.length === 0) {
        etiquetasGerenciarLista.innerHTML = '<p style="color:var(--text-3);text-align:center;padding:1rem">Nenhuma etiqueta ainda.</p>';
        return;
    }
    etiquetasGerenciarLista.innerHTML = todasEtiquetas.map(e => `
        <div class="etiqueta-gerenciar-row" data-id="${e.id}" style="display:flex;align-items:center;gap:.6rem;padding:.6rem;background:rgba(255,255,255,0.03);border-radius:8px;flex-wrap:wrap">
            <input type="color" class="etiqueta-cor-input" value="${e.cor}" style="width:34px;height:34px;border:none;border-radius:6px;cursor:pointer;background:none;flex-shrink:0">
            <input type="text" class="etiqueta-nome-input" value="${e.nome}" style="flex:1;min-width:120px;background:var(--input-bg);border:1px solid rgba(255,255,255,0.1);border-radius:6px;padding:.4rem .6rem;color:var(--text-1);font-family:'Inter',sans-serif">
            <label style="display:flex;align-items:center;gap:.35rem;font-size:.72rem;color:var(--text-3);white-space:nowrap" title="Deixe em branco pra etiqueta permanente. Se preencher, ela some sozinha desse contato depois de N dias — cada contato tem seu próprio prazo, contado de quando a etiqueta foi aplicada nele.">
                ⏳ dura
                <input type="number" class="etiqueta-duracao-input" min="1" value="${e.duracao_dias || ''}" placeholder="∞" style="width:56px;background:var(--input-bg);border:1px solid rgba(255,255,255,0.1);border-radius:6px;padding:.35rem .4rem;color:var(--text-1);font-family:'Inter',sans-serif">
                dias
            </label>
            <span style="color:var(--text-3);font-size:.72rem;white-space:nowrap">${e.total_contatos} contato${e.total_contatos !== 1 ? 's' : ''}</span>
            <button type="button" class="btn-secondary etiqueta-salvar-btn" style="padding:.4rem .6rem;font-size:.75rem" title="Salvar">💾</button>
            <button type="button" class="btn-danger etiqueta-excluir-btn" style="padding:.4rem .6rem;font-size:.75rem" title="Excluir">🗑️</button>
        </div>
    `).join('');
}

async function abrirGerenciarEtiquetas() {
    await loadEtiquetas();
    renderGerenciarEtiquetasLista();
    modalEtiquetasOverlay?.classList.add('open');
}

function fecharGerenciarEtiquetas() { modalEtiquetasOverlay?.classList.remove('open'); }

document.getElementById('modal-etiquetas-fechar')?.addEventListener('click', fecharGerenciarEtiquetas);
modalEtiquetasOverlay?.addEventListener('click', (e) => { if (e.target === modalEtiquetasOverlay) fecharGerenciarEtiquetas(); });

document.getElementById('btn-etiquetas-nova')?.addEventListener('click', async () => {
    const nova = await criarEtiquetaRapida();
    if (nova) renderGerenciarEtiquetasLista();
});

etiquetasGerenciarLista?.addEventListener('click', async (e) => {
    const row = e.target.closest('.etiqueta-gerenciar-row');
    if (!row) return;
    const id = row.dataset.id;

    if (e.target.closest('.etiqueta-salvar-btn')) {
        const nome = row.querySelector('.etiqueta-nome-input').value.trim();
        const cor = row.querySelector('.etiqueta-cor-input').value;
        const duracao_dias = row.querySelector('.etiqueta-duracao-input').value.trim() || null;
        if (!nome) { showToast('Erro', 'Nome não pode ficar em branco', 'error'); return; }
        try {
            const res = await fetch(`/api/etiquetas/${id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ nome, cor, duracao_dias })
            });
            const atualizada = await res.json();
            if (!res.ok) throw new Error(atualizada.error || 'Erro ao salvar');
            showToast('Etiqueta atualizada', nome, 'success', 2500);
        } catch (err) {
            showToast('Erro', err.message, 'error');
        }
    }

    if (e.target.closest('.etiqueta-excluir-btn')) {
        const nome = row.querySelector('.etiqueta-nome-input').value.trim();
        if (!confirm(`Excluir a etiqueta "${nome}"? Ela será removida de todos os contatos e regras.`)) return;
        await fetch(`/api/etiquetas/${id}`, { method: 'DELETE' });
        showToast('Etiqueta excluída', nome, 'info', 2500);
    }
});

// Reflete mudanças de etiquetas (criadas/editadas/excluídas de qualquer lugar,
// inclusive por outro operador) em todas as telas que usam etiquetas.
socket.on('etiquetas_atualizadas', async () => {
    await loadEtiquetas();
    if (modalEtiquetasOverlay?.classList.contains('open')) renderGerenciarEtiquetasLista();
    renderFiltroEtiquetas();
    renderContatos();
    renderFiltroEtiquetasPage();
    renderContatosPage();
    // O select de etiqueta da modal de Regras e os chips do cabeçalho de
    // Conversas não são atualizados aqui de propósito: mexer neles enquanto o
    // operador pode estar no meio de uma edição atrapalharia mais do que ajudaria.
});

document.getElementById('btn-gerenciar-etiquetas-disparos')?.addEventListener('click', abrirGerenciarEtiquetas);
document.getElementById('btn-modal-gerenciar-etiqueta')?.addEventListener('click', abrirGerenciarEtiquetas);
document.getElementById('btn-gerenciar-etiquetas-page')?.addEventListener('click', abrirGerenciarEtiquetas);
document.getElementById('btn-chat-gerenciar-etiqueta')?.addEventListener('click', abrirGerenciarEtiquetas);

loadEtiquetas();

// =====================================
// GERENCIADOR DE REGRAS
// =====================================
const modalOverlay    = document.getElementById('modal-overlay');
const modalTitle      = document.getElementById('modal-title');
const modalEditId     = document.getElementById('modal-edit-id');
const modalKeywords   = document.getElementById('modal-keywords');
const modalResposta   = document.getElementById('modal-resposta');
const modalOrdem      = document.getElementById('modal-ordem');
const modalAudio      = document.getElementById('modal-audio');
const modalEtiqueta   = document.getElementById('modal-etiqueta');
const modalMediaPath  = document.getElementById('modal-media-path');
const modalMediaTipo  = document.getElementById('modal-media-tipo');
const uploadArea      = document.getElementById('upload-area');
const uploadAreaText  = document.getElementById('upload-area-text');
const modalFile       = document.getElementById('modal-file');
const uploadPreview   = document.getElementById('upload-preview');
const regrasLista     = document.getElementById('regras-lista');

uploadArea?.addEventListener('click', () => modalFile?.click());
uploadArea?.addEventListener('dragover', (e) => { e.preventDefault(); uploadArea.style.borderColor = 'var(--green)'; });
uploadArea?.addEventListener('dragleave', () => { uploadArea.style.borderColor = ''; });
uploadArea?.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer.files[0]) handleFileUpload(e.dataTransfer.files[0]); });
modalFile?.addEventListener('change', () => { if (modalFile.files[0]) handleFileUpload(modalFile.files[0]); });

async function handleFileUpload(file) {
    uploadAreaText.textContent = `⏳ Enviando ${file.name}...`;
    uploadArea.classList.add('has-file');
    const formData = new FormData();
    formData.append('media', file);
    try {
        const res = await fetch('/api/upload', { method: 'POST', body: formData });
        const data = await res.json();
        modalMediaPath.value = data.path;
        modalMediaTipo.value = data.tipo;
        uploadAreaText.textContent = `✅ ${data.originalName}`;
        uploadPreview.style.display = 'block';
        uploadPreview.innerHTML = data.tipo === 'image'
            ? `<img src="${data.path}" class="upload-preview-img">`
            : `<span style="color:var(--text-2);font-size:.82rem">📄 ${data.originalName}</span>`;
        showToast('Upload concluído', data.originalName, 'success', 3000);
    } catch {
        uploadAreaText.textContent = '❌ Erro no upload. Tente novamente.';
        uploadArea.classList.remove('has-file');
    }
}

function renderModalEtiquetaOptions(selecionadaId) {
    if (!modalEtiqueta) return;
    modalEtiqueta.innerHTML = '<option value="">Nenhuma</option>' +
        todasEtiquetas.map(e => `<option value="${e.id}">${e.nome}</option>`).join('');
    modalEtiqueta.value = selecionadaId || '';
}

async function openModal(regra = null) {
    modalEditId.value   = regra ? regra.id : '';
    modalTitle.textContent = regra ? '✏️ Editar Regra' : '✨ Nova Regra de Resposta';
    modalKeywords.value = regra ? regra.keywords : '';
    modalResposta.value = regra ? regra.resposta : '';
    modalOrdem.value    = regra ? regra.ordem : 99;
    modalAudio.checked  = regra ? (regra.enviar_audio === 1) : false;
    modalMediaPath.value = regra?.media_path || '';
    modalMediaTipo.value = regra?.media_tipo || '';
    uploadArea.classList.remove('has-file');
    uploadAreaText.textContent = regra?.media_path ? '✅ Mídia já configurada' : '📎 Clique ou arraste um arquivo aqui';
    if (regra?.media_path) uploadArea.classList.add('has-file');
    uploadPreview.style.display = 'none';
    uploadPreview.innerHTML = '';
    await loadEtiquetas();
    renderModalEtiquetaOptions(regra?.etiqueta_id);
    modalOverlay.classList.add('open');
}

function closeModal() { modalOverlay.classList.remove('open'); }

document.getElementById('btn-modal-nova-etiqueta')?.addEventListener('click', async () => {
    const nova = await criarEtiquetaRapida();
    if (!nova) return;
    renderModalEtiquetaOptions(nova.id);
});

document.getElementById('btn-nova-regra')?.addEventListener('click', () => openModal());
document.getElementById('modal-cancelar')?.addEventListener('click', closeModal);
modalOverlay?.addEventListener('click', (e) => { if (e.target === modalOverlay) closeModal(); });

document.getElementById('modal-salvar')?.addEventListener('click', async () => {
    const id = modalEditId.value;
    const payload = {
        keywords:   modalKeywords.value.trim(),
        resposta:   modalResposta.value.trim(),
        ordem:      parseInt(modalOrdem.value) || 99,
        enviar_audio: modalAudio.checked,
        media_path: modalMediaPath.value || null,
        media_tipo: modalMediaTipo.value || null,
        etiqueta_id: modalEtiqueta.value ? Number(modalEtiqueta.value) : null,
        ativo: 1
    };
    if (!payload.keywords || !payload.resposta) { alert('Preencha as palavras-chave e a resposta!'); return; }
    const url    = id ? `/api/respostas/${id}` : '/api/respostas';
    const method = id ? 'PUT' : 'POST';
    await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    closeModal();
    loadRegras();
    showToast(id ? 'Regra atualizada' : 'Regra criada', payload.keywords, 'success', 3000);
});

async function toggleRegra(regra) {
    await fetch(`/api/respostas/${regra.id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...regra, ativo: regra.ativo === 1 ? 0 : 1 })
    });
    loadRegras();
}

async function deleteRegra(id) {
    if (!confirm('Apagar esta regra?')) return;
    await fetch(`/api/respostas/${id}`, { method: 'DELETE' });
    loadRegras();
    showToast('Regra removida', '', 'info', 2500);
}

function editRegra(regra) { openModal(regra); }

async function loadRegras() {
    if (!regrasLista) return;
    regrasLista.innerHTML = '<p style="color:var(--text-3);text-align:center;padding:2rem">Carregando...</p>';
    try {
        const [res] = await Promise.all([fetch('/api/respostas'), loadEtiquetas()]);
        const regras = await res.json();
        if (regras.length === 0) {
            regrasLista.innerHTML = '<p style="color:var(--text-3);text-align:center;padding:2rem">Nenhuma regra ainda. Clique em "Nova Regra"!</p>';
            return;
        }
        regrasLista.innerHTML = '';
        regras.forEach(regra => {
            const kws = regra.keywords.split(',').map(k => k.trim());
            const div = document.createElement('div');
            div.className = `regra-card ${regra.ativo === 0 ? 'desativada' : ''}`;
            const mediaBadge = regra.media_path
                ? `<span class="regra-audio-badge">${regra.media_tipo==='image'?'🖼️':regra.media_tipo==='video'?'🎥':'📂'} Mídia</span>`
                : '';
            const audioBadge = regra.enviar_audio ? `<span class="regra-audio-badge">🎙️ Áudio</span>` : '';
            const etiquetaAplicada = regra.etiqueta_id ? todasEtiquetas.find(e => e.id === regra.etiqueta_id) : null;
            const etiquetaBadge = etiquetaAplicada ? etiquetaChipHtml(etiquetaAplicada, false) : '';
            div.innerHTML = `
                <div class="regra-header">
                    <div class="regra-keywords">${kws.map(kw=>`<span class="keyword-tag">${kw}</span>`).join('')}</div>
                    <div class="regra-actions">
                        <button class="btn-secondary" onclick='editRegra(${JSON.stringify(regra)})'>✏️</button>
                        <button class="btn-danger" onclick="deleteRegra(${regra.id})">🗑️</button>
                        <button class="toggle-btn ${regra.ativo===1?'on':'off'}" onclick='toggleRegra(${JSON.stringify(regra)})'></button>
                    </div>
                </div>
                <div class="regra-resposta">${regra.resposta}</div>
                <div style="margin-top:.4rem;display:flex;gap:.3rem;align-items:center">${audioBadge}${mediaBadge}${etiquetaBadge}</div>
            `;
            regrasLista.appendChild(div);
        });
    } catch {
        regrasLista.innerHTML = '<p style="color:var(--red);text-align:center;padding:2rem">Erro ao carregar regras.</p>';
    }
}

socket.on('respostas_updated', () => {
    const s = document.getElementById('mensagens-section');
    if (s && !s.classList.contains('hidden')) loadRegras();
});

// =====================================
// CAMPANHAS RÁPIDAS (atalhos no topo de Disparos, Automação e Mensagens
// Personalizadas) — o MESMO botão (ex: "INADIMPLENTES") faz uma coisa
// diferente em cada tela; não é um atalho genérico único.
// - Mensagens Personalizadas: abre a biblioteca filtrada por campanha.
// - Automação: acha a automação cujo NOME bate com a campanha (ex: botão
//   "Pós Venda 2" acha a automação chamada "Pós Venda 2") e importa a lista
//   dela — mesma ação do botão "📥 Importar Lista" daquele card.
// - Disparos: ainda espera sua própria função.
// =====================================

// Compara nomes ignorando acento/maiúscula/espaço/pontuação — assim
// "Aniversariante", "Aniversariantes" e "aniversariante(s)" batem igual.
function normalizarTexto(s) {
    // Tira acento sem embutir caractere combinante literal na fonte (evita
    // risco de corrupção de encoding): normaliza NFD e descarta pelo
    // code point (faixa dos diacríticos combinantes, U+0300–U+036F).
    const semAcento = (s || '').toString().normalize('NFD')
        .split('').filter(ch => { const c = ch.codePointAt(0); return c < 0x0300 || c > 0x036f; }).join('');
    return semAcento.toLowerCase().replace(/[^a-z0-9]/g, '');
}

// Cada campanha exige que TODAS as palavras-chave apareçam OU no nome da
// automação OU no nome da etiqueta dela (ex: a automação pode se chamar
// "Aviso de Vencimento" mas a etiqueta que a alimenta chama "Vence Hoje" —
// qualquer um dos dois batendo já conta). Evita, por exemplo, o botão
// "Alunos Novos" (precisa de "aluno" E "novo") casar com uma automação
// chamada só "Ex-Alunos".
const CAMPANHA_MATCH_KEYWORDS = {
    'aniversariantes':         ['aniversari'],
    'confirmacao-agendamento': ['agenda'],
    'alunos-novos':            ['aluno', 'novo'],
    'inadimplentes':           ['inadimplent'],
    'parcelas-atrasadas':      ['parcela', 'atrasad'],
    'vence-hoje':              ['vence', 'hoje'],
    'ex-alunos':               ['ex', 'aluno'],
    'resgate-ex-alunos':       ['ex', 'aluno'],
    'pos-venda-1':             ['posvenda', '1'],
    'pos-venda-2':             ['posvenda', '2'],
};

function encontrarAutomacaoDaCampanha(campanha) {
    const keywords = CAMPANHA_MATCH_KEYWORDS[campanha];
    if (!keywords) return null;
    return automacoesGlobais.find(a => {
        const candidatos = [normalizarTexto(a.nome), normalizarTexto(a.etiqueta_nome)];
        return candidatos.some(texto => keywords.every(k => texto.includes(k)));
    }) || null;
}

document.querySelectorAll('.btn-campanha-rapida').forEach(btn => {
    btn.addEventListener('click', async () => {
        const campanha = btn.dataset.campanha;
        const secaoId = btn.closest('.page-section')?.id;

        if (secaoId === 'mensagens-personalizadas-section') {
            filtroCategoriaMensagens = campanha;
            loadMensagensPersonalizadas();
            return;
        }

        if (secaoId === 'automacoes-section') {
            if (btn.disabled) return;
            if (automacoesGlobais.length === 0) await loadAutomacoes();
            const automacao = encontrarAutomacaoDaCampanha(campanha);
            if (!automacao) {
                const label = CAMPANHAS_INFO[campanha]?.label || campanha;
                showToast('Nenhuma automação encontrada', `Crie (ou renomeie) uma automação com um nome parecido com "${label}" pra esse botão importar a lista nela.`, 'error', 5500);
                return;
            }
            btn.disabled = true;
            try {
                const data = await importarListaParaAutomacao(automacao.id);
                const partes = [];
                if (data.importados > 0) partes.push(`${data.importados} novo(s)`);
                if (data.removidos > 0) partes.push(`${data.removidos} removido(s) (não tem mais a etiqueta)`);
                if (!automacao.ativo) partes.push('⚠️ automação está PAUSADA — ative pra ela começar a enviar');
                showToast(`Lista importada em "${automacao.nome}"`, partes.length ? partes.join(' · ') : 'Nenhuma mudança — fila já batia com a etiqueta.', 'success', 5000);
                loadAutomacoes();
            } catch (err) {
                showToast('Erro ao importar', err.message, 'error');
            } finally {
                btn.disabled = false;
            }
            return;
        }

        if (secaoId === 'disparos-section') {
            if (btn.disabled) return;
            if (automacoesGlobais.length === 0) await loadAutomacoes();
            const automacao = encontrarAutomacaoDaCampanha(campanha);
            if (!automacao) {
                const label = CAMPANHAS_INFO[campanha]?.label || campanha;
                showToast('Nenhuma automação encontrada', `Crie (ou renomeie) uma automação com um nome parecido com "${label}" pra esse botão disparar as mensagens dela.`, 'error', 5500);
                return;
            }
            btn.disabled = true;
            try {
                const res = await fetch(`/api/automacoes/${automacao.id}/disparar`, { method: 'POST' });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Erro ao iniciar disparo');
                showToast(`Disparo iniciado — "${automacao.nome}"`, 'Rodando em segundo plano — espaçado pra não arriscar bloqueio no WhatsApp, pode levar minutos.', 'success', 6000);
            } catch (err) {
                showToast('Erro ao disparar', err.message, 'error');
            } finally {
                btn.disabled = false;
            }
            return;
        }

        showToast('Em breve', `Ação da campanha "${campanha}" nessa tela ainda não foi configurada.`, 'info', 2500);
    });
});

// =====================================
// LISTA DE CONTATOS (SELEÇÃO PARA DISPAROS)
// =====================================
const contatosLista       = document.getElementById('contatos-lista');
const contatosBusca       = document.getElementById('contatos-busca');
const contatosSelectAll   = document.getElementById('contatos-select-all');
const contatosContador    = document.getElementById('contatos-contador');
const btnUsarSelecionados = document.getElementById('btn-usar-selecionados');
const contatosFiltroEtiquetas = document.getElementById('contatos-filtro-etiquetas');

// Elementos da nova página "Contatos"
const contatosPageBusca       = document.getElementById('contatos-page-busca');
const contatosPageFiltroEtiquetas = document.getElementById('contatos-page-filtro-etiquetas');
const contatosPageTableBody   = document.getElementById('contatos-page-table-body');
const btnGerenciarEtiquetasPage = document.getElementById('btn-gerenciar-etiquetas-page');

let todosContatos = [];
const contatosSelecionados = new Set();
const etiquetasFiltroAtivas = new Set();
const etiquetasFiltroAtivasPage = new Set();

function contatosFiltrados() {
    const termo = (contatosBusca?.value || '').trim().toLowerCase();
    // Sem busca digitada nem etiqueta selecionada, a lista fica vazia de
    // propósito — evita carregar/renderizar milhares de contatos de cara toda
    // vez que a tela abre. Etiqueta sozinha (sem digitar nada) ainda funciona,
    // pra continuar dando pra "navegar" por etiqueta.
    if (!termo && etiquetasFiltroAtivas.size === 0) return [];
    // Telefone é guardado só com dígitos — buscar "(42) 99956-4764" ou
    // "99956-4764" tem que bater mesmo com a pontuação, senão parece que o
    // contato não existe.
    const termoDigits = termo.replace(/\D/g, '');
    return todosContatos.filter(c => {
        const bateBusca = !termo || c.nome.toLowerCase().includes(termo) || (termoDigits && c.telefone.includes(termoDigits)) || (c.matricula || '').toLowerCase().includes(termo);
        const bateEtiqueta = etiquetasFiltroAtivas.size === 0 || c.etiquetas.some(e => etiquetasFiltroAtivas.has(e.id));
        return bateBusca && bateEtiqueta;
    });
}

function atualizarContadorContatos() {
    const n = contatosSelecionados.size;
    if (contatosContador) contatosContador.textContent = `${n} contato${n !== 1 ? 's' : ''} selecionado${n !== 1 ? 's' : ''}`;
}

function renderFiltroEtiquetas() {
    if (!contatosFiltroEtiquetas) return;
    const atual = contatosFiltroEtiquetas.value;
    contatosFiltroEtiquetas.innerHTML = '<option value="">🏷️ Todas as etiquetas</option>' +
        todasEtiquetas.map(e => `<option value="${e.id}">${e.nome}</option>`).join('');
    contatosFiltroEtiquetas.value = todasEtiquetas.some(e => String(e.id) === atual) ? atual : '';
}

contatosFiltroEtiquetas?.addEventListener('change', () => {
    etiquetasFiltroAtivas.clear();
    if (contatosFiltroEtiquetas.value) etiquetasFiltroAtivas.add(Number(contatosFiltroEtiquetas.value));
    renderContatos();
});

function renderFiltroEtiquetasPage() {
    if (!contatosPageFiltroEtiquetas) return;
    if (todasEtiquetas.length === 0) { contatosPageFiltroEtiquetas.innerHTML = ''; return; }
    contatosPageFiltroEtiquetas.innerHTML = todasEtiquetas.map(e => `
        <button type="button" class="etiqueta-filtro-chip${etiquetasFiltroAtivasPage.has(e.id) ? ' active' : ''}"
            data-etiqueta-id="${e.id}"
            style="${etiquetasFiltroAtivasPage.has(e.id) ? `background:${e.cor};border-color:${e.cor}` : `border-color:${e.cor}55;color:${e.cor}`}">
            ${e.nome}
        </button>
    `).join('');
}

contatosPageFiltroEtiquetas?.addEventListener('click', (e) => {
    const chip = e.target.closest('.etiqueta-filtro-chip');
    if (!chip) return;
    const id = Number(chip.dataset.etiquetaId);
    if (etiquetasFiltroAtivasPage.has(id)) etiquetasFiltroAtivasPage.delete(id);
    else etiquetasFiltroAtivasPage.add(id);
    renderFiltroEtiquetasPage();
    renderContatosPage();
});

// Filtros extras (não são etiquetas de verdade) — quem ainda não tem
// matrícula ou data de nascimento cadastrada, pra achar contatos incompletos.
let filtroSemMatriculaAtivo = false;
let filtroSemDnAtivo = false;
const btnFiltroSemMatricula = document.getElementById('contatos-page-filtro-sem-matricula');
const btnFiltroSemDn = document.getElementById('contatos-page-filtro-sem-dn');

btnFiltroSemMatricula?.addEventListener('click', () => {
    filtroSemMatriculaAtivo = !filtroSemMatriculaAtivo;
    btnFiltroSemMatricula.classList.toggle('active', filtroSemMatriculaAtivo);
    btnFiltroSemMatricula.style.background = filtroSemMatriculaAtivo ? 'var(--amber)' : 'rgba(255,255,255,0.05)';
    btnFiltroSemMatricula.style.borderColor = filtroSemMatriculaAtivo ? 'var(--amber)' : 'rgba(245,158,11,0.35)';
    btnFiltroSemMatricula.style.color = filtroSemMatriculaAtivo ? '#000' : 'var(--amber)';
    renderContatosPage();
});

btnFiltroSemDn?.addEventListener('click', () => {
    filtroSemDnAtivo = !filtroSemDnAtivo;
    btnFiltroSemDn.classList.toggle('active', filtroSemDnAtivo);
    btnFiltroSemDn.style.background = filtroSemDnAtivo ? 'var(--red)' : 'rgba(255,255,255,0.05)';
    btnFiltroSemDn.style.borderColor = filtroSemDnAtivo ? 'var(--red)' : 'rgba(239,68,68,0.35)';
    btnFiltroSemDn.style.color = filtroSemDnAtivo ? '#fff' : 'var(--red)';
    renderContatosPage();
});

function atualizarContadorContatos() {
    const n = contatosSelecionados.size;
    if (!contatosContador) return;
    contatosContador.textContent = `${n} contato${n !== 1 ? 's' : ''} selecionado${n !== 1 ? 's' : ''}`;
    if (contatosSelectAll) {
        const visiveis = contatosFiltrados();
        contatosSelectAll.checked = visiveis.length > 0 && visiveis.every(c => contatosSelecionados.has(c.telefone));
    }
}

function renderContatos() {
    if (!contatosLista) return;
    const filtrados = contatosFiltrados();
    if (filtrados.length === 0) {
        const semFiltro = !(contatosBusca?.value || '').trim() && etiquetasFiltroAtivas.size === 0;
        contatosLista.innerHTML = `<p style="color:var(--text-3);text-align:center;padding:2rem">${semFiltro ? 'Busque por nome, telefone ou etiqueta pra ver os contatos.' : 'Nenhum contato encontrado.'}</p>`;
        atualizarContadorContatos();
        return;
    }
    contatosLista.innerHTML = filtrados.map(c => `
        <label class="contato-row" style="display:flex;align-items:center;gap:.7rem;padding:.6rem .7rem;border-radius:8px;cursor:pointer">
            <input type="checkbox" class="contato-check" data-telefone="${c.telefone}" ${contatosSelecionados.has(c.telefone) ? 'checked' : ''} style="accent-color:var(--green);width:16px;height:16px;flex-shrink:0">
            <div style="flex:1;min-width:0">
                <div style="font-size:.88rem;color:var(--text-1);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${c.nome} ${c.etiquetas.map(e => etiquetaChipHtml(e, false)).join(' ')}</div>
                <div style="font-size:.75rem;color:var(--text-3)">${c.telefone}${c.matricula ? ` · Matrícula ${c.matricula}` : ''}</div>
            </div>
            <span style="font-size:.72rem;color:var(--text-3);flex-shrink:0">${c.mensagens_recebidas} msg${c.mensagens_recebidas !== 1 ? 's' : ''}</span>
        </label>
    `).join('');
    atualizarContadorContatos();
}

function contatosPageFiltrados() {
    const termo = (contatosPageBusca?.value || '').trim().toLowerCase();
    // Mesmo motivo do contatosFiltrados() acima: telefone só tem dígitos, a
    // busca digitada pode ter parênteses/traço.
    const termoDigits = termo.replace(/\D/g, '');
    return todosContatos.filter(c => {
        const bateBusca = !termo || c.nome.toLowerCase().includes(termo) || (termoDigits && c.telefone.includes(termoDigits)) || (c.matricula || '').toLowerCase().includes(termo);
        const bateEtiqueta = etiquetasFiltroAtivasPage.size === 0 || c.etiquetas.some(e => etiquetasFiltroAtivasPage.has(e.id));
        const bateSemMatricula = !filtroSemMatriculaAtivo || !c.matricula;
        const bateSemDn = !filtroSemDnAtivo || !c.data_nascimento;
        return bateBusca && bateEtiqueta && bateSemMatricula && bateSemDn;
    });
}

function renderContatosPage() {
    if (!contatosPageTableBody) return;
    const filtrados = contatosPageFiltrados();
    if (filtrados.length === 0) {
        contatosPageTableBody.innerHTML = '<tr><td colspan="6" style="padding:2rem;text-align:center;color:var(--text-3)">Nenhum contato encontrado.</td></tr>';
        return;
    }
    contatosPageTableBody.innerHTML = filtrados.map(c => {
        const dataStr = c.data_captura ? new Date(c.data_captura).toLocaleString('pt-BR') : '-';
        return `
            <tr class="contatos-page-row" data-telefone="${c.telefone}" style="cursor:pointer">
                <td>
                    <div style="display:flex;align-items:center;gap:.4rem;flex-wrap:wrap">
                        <span style="font-weight:500;color:var(--text-1)">${c.nome}</span>
                        ${c.etiquetas.map(e => etiquetaChipHtml(e, false)).join('')}
                    </div>
                    <div style="font-size:.75rem;color:var(--text-3)">${c.telefone}</div>
                </td>
                <td style="color:var(--text-2);font-size:.85rem">${c.matricula || '-'}</td>
                <td style="color:var(--text-2);font-size:.85rem">${formatarDataNascimento(c.data_nascimento)}</td>
                <td style="color:var(--text-2);font-size:.85rem">${dataStr}</td>
                <td style="text-align:right;color:var(--text-2)">
                    <span style="background:rgba(255,255,255,0.05);padding:.2rem .5rem;border-radius:4px">${c.mensagens_recebidas} msg${c.mensagens_recebidas !== 1 ? 's' : ''}</span>
                </td>
                <td style="text-align:right">
                    <button type="button" class="btn-danger btn-excluir-contato" data-telefone="${c.telefone}" data-nome="${c.nome}" style="padding:.35rem .6rem;font-size:.75rem" title="Excluir contato">🗑️</button>
                </td>
            </tr>
        `;
    }).join('');
}

async function loadContatos() {
    try {
        const [res] = await Promise.all([fetch('/api/contatos'), loadEtiquetas()]);
        todosContatos = await res.json();
        renderFiltroEtiquetas();
        renderFiltroEtiquetasPage();
        renderContatos();
        renderContatosPage();
    } catch (e) {
        console.error('Erro ao carregar contatos', e);
        if (contatosLista) contatosLista.innerHTML = '<p style="color:var(--text-3);text-align:center;padding:2rem">Erro ao carregar contatos.</p>';
        if (contatosPageTableBody) contatosPageTableBody.innerHTML = '<tr><td colspan="6" style="padding:2rem;text-align:center;color:var(--text-3)">Erro ao carregar contatos.</td></tr>';
    }
}

// =====================================
// MODAL: EDITAR CONTATO (Audiência)
// =====================================
const modalEditarContatoOverlay = document.getElementById('modal-editar-contato-overlay');
const editarContatoNome = document.getElementById('editar-contato-nome');
const editarContatoMatricula = document.getElementById('editar-contato-matricula');
const editarContatoNascimento = document.getElementById('editar-contato-nascimento');
const editarContatoTelefone = document.getElementById('editar-contato-telefone');

// leads.data_nascimento pode vir como "YYYY-MM-DD" (digitado manualmente) ou
// como timestamp ISO completo (importado do Pacto) — <input type="date"> só
// aceita "YYYY-MM-DD", daí o corte dos 10 primeiros caracteres cobre os dois casos.
function paraInputDate(valor) {
    return valor ? String(valor).slice(0, 10) : '';
}
const editarContatoEtiquetas = document.getElementById('editar-contato-etiquetas');
const editarContatoAddEtiqueta = document.getElementById('editar-contato-add-etiqueta');
const btnEditarContatoSalvar = document.getElementById('btn-editar-contato-salvar');
let contatoEditandoTelefone = null;

async function renderEditarContatoEtiquetas() {
    if (!editarContatoEtiquetas || !editarContatoAddEtiqueta || !contatoEditandoTelefone) return;
    editarContatoEtiquetas.innerHTML = '';
    editarContatoAddEtiqueta.innerHTML = '<option value="">🏷️ Adicionar etiqueta...</option>';
    try {
        const [res] = await Promise.all([fetch(`/api/contatos/${encodeURIComponent(contatoEditandoTelefone)}/etiquetas`), loadEtiquetas()]);
        const aplicadas = await res.json();
        if (contatoEditandoTelefone === null) return;

        editarContatoEtiquetas.innerHTML = aplicadas.length > 0
            ? aplicadas.map(e => etiquetaChipHtml(e, true)).join('')
            : '<span style="color:var(--text-3);font-size:.8rem">Nenhuma etiqueta ainda.</span>';

        const aplicadasIds = new Set(aplicadas.map(e => e.id));
        todasEtiquetas.filter(e => !aplicadasIds.has(e.id)).forEach(e => {
            const opt = document.createElement('option');
            opt.value = e.id;
            opt.textContent = e.nome;
            editarContatoAddEtiqueta.appendChild(opt);
        });
    } catch (e) {
        editarContatoEtiquetas.innerHTML = '<span style="color:var(--text-3);font-size:.8rem">Erro ao carregar etiquetas.</span>';
    }
}

function abrirEditarContato(telefone) {
    const c = todosContatos.find(x => x.telefone === telefone);
    if (!c) return;
    contatoEditandoTelefone = telefone;
    if (editarContatoNome) editarContatoNome.value = c.nome === telefone ? '' : c.nome;
    if (editarContatoMatricula) editarContatoMatricula.value = c.matricula || '';
    if (editarContatoNascimento) editarContatoNascimento.value = paraInputDate(c.data_nascimento);
    if (editarContatoTelefone) editarContatoTelefone.value = telefone;
    modalEditarContatoOverlay?.classList.add('open');
    renderEditarContatoEtiquetas();
}

function fecharEditarContato() {
    contatoEditandoTelefone = null;
    modalEditarContatoOverlay?.classList.remove('open');
}

// =====================================
// RELATÓRIO — erros de WhatsApp + cadastro incompleto
// =====================================
const relatorioErrosLista = document.getElementById('relatorio-erros-lista');
const relatorioErrosAtivosLista = document.getElementById('relatorio-erros-ativos-lista');
const relatorioErrosInativosLista = document.getElementById('relatorio-erros-inativos-lista');
const relatorioErrosAtivosCount = document.getElementById('relatorio-erros-ativos-count');
const relatorioErrosInativosCount = document.getElementById('relatorio-erros-inativos-count');
const relatorioErrosFiltroIsadora = document.getElementById('relatorio-erros-filtro-isadora');
const relatorioErrosFiltroJuliana = document.getElementById('relatorio-erros-filtro-juliana');
const relatorioErrosCountIsadora = document.getElementById('relatorio-erros-count-isadora');
const relatorioErrosCountJuliana = document.getElementById('relatorio-erros-count-juliana');
const relatorioSemCadastroLista = document.getElementById('relatorio-sem-cadastro-lista');
let relatorioErrosDadosCompletos = [];

async function marcarRelatorioDispensa(tipo, telefone, motivo, checked) {
    try {
        await fetch('/api/relatorio/dispensar', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tipo, telefone, motivo, checked })
        });
    } catch (e) {
        showToast('Erro', 'Não foi possível salvar a marcação', 'error');
    }
}

// Erros de WhatsApp precisa dos DOIS checkboxes marcados (BotPro + Pacto) pra
// sumir da lista — cada motivo é corrigido em sistema diferente (o cadastro
// aqui no BotPro e o cadastro no CRM Pacto), então só considera resolvido
// quando os dois lados confirmarem.
function relatorioErroLinhaHtml(c) {
    return `
        <div class="contato-row" data-telefone="${c.telefone}" style="display:flex;align-items:center;gap:.8rem;padding:.6rem .7rem;border-radius:8px">
            <div style="flex:1;min-width:0">
                <div style="font-size:.88rem;color:var(--text-1);font-weight:500">${c.nome}</div>
                <div style="font-size:.75rem;color:var(--text-3)">${c.telefone}${c.matricula ? ` · Matrícula ${c.matricula}` : ''}${c.consultor ? ` · Consultora: ${c.consultor.split(' ')[0]}` : ''}</div>
                <div style="font-size:.75rem;color:var(--red);margin-top:.2rem">⚠️ ${c.erro}</div>
            </div>
            <label style="display:flex;align-items:center;gap:.4rem;font-size:.78rem;color:var(--text-3);cursor:pointer;white-space:nowrap">
                <input type="checkbox" class="relatorio-erro-motivo" data-telefone="${c.telefone}" data-motivo="botpro" ${c.corrigido_botpro ? 'checked' : ''} style="accent-color:var(--green);width:16px;height:16px">
                Corrigido BotPro
            </label>
            <label style="display:flex;align-items:center;gap:.4rem;font-size:.78rem;color:var(--text-3);cursor:pointer;white-space:nowrap">
                <input type="checkbox" class="relatorio-erro-motivo" data-telefone="${c.telefone}" data-motivo="pacto" ${c.corrigido_pacto ? 'checked' : ''} style="accent-color:var(--green);width:16px;height:16px">
                Corrigido Pacto
            </label>
        </div>
    `;
}

// Checkboxes de "Consultora Isadora"/"Consultora Juliana" filtram a lista
// pelo campo c.consultor (calculado no backend). Sem nenhum marcado mostra
// as duas — marcar um ou os dois restringe. Os contadores ao lado do nome
// da consultora são sempre a contagem total (independente do filtro
// aplicado no momento), pra servir de referência de quantos alunos cada
// consultora tem nessa lista de erros.
function relatorioErrosFiltrar(lista) {
    const isadora = relatorioErrosFiltroIsadora?.checked;
    const juliana = relatorioErrosFiltroJuliana?.checked;
    if (!isadora && !juliana) return lista;
    return lista.filter(c => (isadora && c.consultor === 'Isadora') || (juliana && c.consultor !== 'Isadora'));
}

function renderRelatorioErrosWhatsapp() {
    if (!relatorioErrosLista) return;
    const totalIsadora = relatorioErrosDadosCompletos.filter(c => c.consultor === 'Isadora').length;
    const totalJuliana = relatorioErrosDadosCompletos.filter(c => c.consultor && c.consultor !== 'Isadora').length;
    if (relatorioErrosCountIsadora) relatorioErrosCountIsadora.textContent = `(${totalIsadora})`;
    if (relatorioErrosCountJuliana) relatorioErrosCountJuliana.textContent = `(${totalJuliana})`;

    const lista = relatorioErrosFiltrar(relatorioErrosDadosCompletos);
    const ativos = lista.filter(c => c.ativo);
    const inativos = lista.filter(c => !c.ativo);

    if (relatorioErrosAtivosCount) relatorioErrosAtivosCount.textContent = ativos.length ? `(${ativos.length})` : '';
    if (relatorioErrosInativosCount) relatorioErrosInativosCount.textContent = inativos.length ? `(${inativos.length})` : '';

    if (relatorioErrosAtivosLista) {
        relatorioErrosAtivosLista.innerHTML = ativos.length
            ? ativos.map(relatorioErroLinhaHtml).join('')
            : '<p style="color:var(--text-3);text-align:center;padding:1rem">Nenhum erro pendente entre os alunos ativos. 🎉</p>';
    }
    if (relatorioErrosInativosLista) {
        relatorioErrosInativosLista.innerHTML = inativos.length
            ? inativos.map(relatorioErroLinhaHtml).join('')
            : '<p style="color:var(--text-3);text-align:center;padding:1rem">Nenhum erro pendente por aqui. 🎉</p>';
    }
}

// Separado em duas listas (Ativos x Não Ativos/Sem Vínculo) — "ativo" vem do
// /api/relatorio/erros-whatsapp cruzando com a última varredura de alunos
// ativos do Pacto. Prioridade pros ativos: são aluno de verdade que o BotPro
// não está conseguindo alcançar.
async function loadRelatorioErrosWhatsapp() {
    if (!relatorioErrosLista) return;
    try {
        const res = await fetch('/api/relatorio/erros-whatsapp');
        relatorioErrosDadosCompletos = await res.json();
        renderRelatorioErrosWhatsapp();
    } catch (e) {
        if (relatorioErrosAtivosLista) relatorioErrosAtivosLista.innerHTML = '<p style="color:var(--text-3);text-align:center;padding:1rem">Erro ao carregar.</p>';
        if (relatorioErrosInativosLista) relatorioErrosInativosLista.innerHTML = '';
    }
}

relatorioErrosFiltroIsadora?.addEventListener('change', renderRelatorioErrosWhatsapp);
relatorioErrosFiltroJuliana?.addEventListener('change', renderRelatorioErrosWhatsapp);

relatorioErrosLista?.addEventListener('change', async (e) => {
    const chk = e.target.closest('.relatorio-erro-motivo');
    if (!chk) return;
    const linha = chk.closest('.contato-row');
    await marcarRelatorioDispensa('erro_whatsapp', chk.dataset.telefone, chk.dataset.motivo, chk.checked);
    // Só sai da lista quando as DUAS caixinhas dessa linha estiverem marcadas.
    const marcados = linha.querySelectorAll('.relatorio-erro-motivo:checked').length;
    if (marcados === 2) {
        linha.remove();
        showToast('Marcado como corrigido', '', 'success', 2000);
    }
});

// =====================================
// MONITOR API OFICIAL (WhatsApp Business Cloud API)
// =====================================
let apiOficialMensagens = [];
let apiOficialFiltroDirecao = 'todas';

function apiOficialEscapeHtml(str) {
    return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function apiOficialStatusHtml(m) {
    if (m.direcao !== 'out') return '<span style="color:var(--text-3)">—</span>';
    const rotulo = m.manual ? ' (celular)' : '';
    const ack = m.ack === undefined || m.ack === null ? null : Number(m.ack);
    if (ack === null) return `🕓 Sem confirmação${rotulo}`;
    if (ack === -1) return `<span style="color:var(--red)" title="${apiOficialEscapeHtml(m.erro_envio || 'Falha de entrega confirmada pela Meta')}">⚠️ Falha${rotulo}</span>`
        + (m.erro_envio ? `<div style="font-size:.72rem;color:var(--text-3);white-space:normal;max-width:260px">${apiOficialEscapeHtml(m.erro_envio)}</div>` : '');
    if (ack === 1) return `✓ Enviado${rotulo}`;
    if (ack === 2) return `✓✓ Entregue${rotulo}`;
    return `<span style="color:#53bdeb">✓✓ Lida${rotulo}</span>`;
}

function renderApiOficialMensagens() {
    const tbody = document.getElementById('api-oficial-mensagens-tbody');
    if (!tbody) return;
    const lista = apiOficialFiltroDirecao === 'todas'
        ? apiOficialMensagens
        : apiOficialMensagens.filter(m => m.direcao === apiOficialFiltroDirecao);
    if (!lista.length) {
        tbody.innerHTML = '<tr><td colspan="5" style="padding:2rem;text-align:center;color:var(--text-3)">Nenhuma mensagem por aqui ainda.</td></tr>';
        return;
    }
    tbody.innerHTML = lista.map(m => `
        <tr>
            <td style="white-space:nowrap;color:var(--text-3);font-size:.78rem">${new Date(m.ts).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</td>
            <td>${apiOficialEscapeHtml(m.nome || m.telefone)}<br><span style="color:var(--text-3);font-size:.75rem">${apiOficialEscapeHtml(m.telefone)}</span></td>
            <td style="white-space:nowrap">${m.direcao === 'out' ? '📤 Enviada' : '📥 Recebida'}</td>
            <td style="max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${apiOficialEscapeHtml(m.texto)}">${apiOficialEscapeHtml(m.texto)}</td>
            <td style="white-space:nowrap;font-size:.8rem">${apiOficialStatusHtml(m)}</td>
        </tr>
    `).join('');
}

async function loadApiOficialMensagens() {
    try {
        const res = await fetch('/api/whatsapp-cloud/mensagens');
        const dados = await res.json();
        apiOficialMensagens = dados.mensagens || [];
        const r = dados.resumoHoje || {};
        document.getElementById('api-oficial-enviadas-hoje').textContent = r.enviadas ?? 0;
        document.getElementById('api-oficial-recebidas-hoje').textContent = r.recebidas ?? 0;
        document.getElementById('api-oficial-entregues-hoje').textContent = r.entregues ?? 0;
        document.getElementById('api-oficial-lidas-hoje').textContent = r.lidas ?? 0;
        document.getElementById('api-oficial-falhas-hoje').textContent = r.falhas ?? 0;
        renderApiOficialMensagens();
    } catch (e) {
        const tbody = document.getElementById('api-oficial-mensagens-tbody');
        if (tbody) tbody.innerHTML = '<tr><td colspan="5" style="padding:2rem;text-align:center;color:var(--text-3)">Erro ao carregar.</td></tr>';
    }
}

document.querySelectorAll('#api-oficial-section [data-filtro-direcao]').forEach(btn => {
    btn.addEventListener('click', () => {
        apiOficialFiltroDirecao = btn.getAttribute('data-filtro-direcao');
        document.querySelectorAll('#api-oficial-section [data-filtro-direcao]').forEach(b => {
            const ativo = b === btn;
            b.classList.toggle('active', ativo);
            b.style.background = ativo ? 'var(--blue)' : '';
        });
        renderApiOficialMensagens();
    });
});

// Chegada ao vivo (socket já emite isso pra QUALQUER canal — Bate Papo
// também escuta o mesmo evento) — só entra na lista se for da API Oficial e
// a tela já tiver carregado antes (pool inicializado).
socket.on('nova_mensagem', (data) => {
    if (data.canal !== 'whatsapp_cloud' || !document.getElementById('api-oficial-mensagens-tbody')) return;
    apiOficialMensagens.unshift({ id: data.id, telefone: data.telefone, nome: data.nome, direcao: data.direcao, texto: data.texto, tipo: data.tipo, ts: data.ts, ack: data.ack, manual: data.manual });
    if (!document.getElementById('api-oficial-section')?.classList.contains('hidden')) renderApiOficialMensagens();
});

socket.on('mensagem_ack', (data) => {
    const alvo = apiOficialMensagens.find(m => m.id === data.id);
    if (!alvo) return;
    alvo.ack = data.ack;
    alvo.erro_envio = data.erro || null;
    if (!document.getElementById('api-oficial-section')?.classList.contains('hidden')) renderApiOficialMensagens();
});

// Sem Matrícula/Nascimento: os dois checkboxes são alternativos — marcar
// QUALQUER um dos dois ("Corrigido" ou "Não é aluno") já tira da lista.
async function loadRelatorioSemCadastro() {
    if (!relatorioSemCadastroLista) return;
    try {
        const res = await fetch('/api/relatorio/sem-cadastro');
        const lista = await res.json();
        relatorioSemCadastroLista.innerHTML = lista.length
            ? lista.map(c => {
                const faltando = [c.falta_matricula ? 'matrícula' : null, c.falta_nascimento ? 'data de nascimento' : null].filter(Boolean).join(' e ');
                return `
                    <div class="contato-row" data-telefone="${c.telefone}" style="display:flex;align-items:center;gap:.8rem;padding:.6rem .7rem;border-radius:8px">
                        <div class="relatorio-sem-cadastro-nome" data-telefone="${c.telefone}" style="flex:1;min-width:0;cursor:pointer">
                            <div style="font-size:.88rem;color:var(--text-1);font-weight:500;text-decoration:underline;text-decoration-style:dotted">${c.nome}</div>
                            <div style="font-size:.75rem;color:var(--text-3)">${c.telefone} · falta ${faltando}</div>
                        </div>
                        <label style="display:flex;align-items:center;gap:.4rem;font-size:.78rem;color:var(--text-3);cursor:pointer;white-space:nowrap">
                            <input type="checkbox" class="relatorio-cadastro-motivo" data-telefone="${c.telefone}" data-motivo="corrigido" style="accent-color:var(--green);width:16px;height:16px">
                            Corrigido
                        </label>
                        <label style="display:flex;align-items:center;gap:.4rem;font-size:.78rem;color:var(--text-3);cursor:pointer;white-space:nowrap">
                            <input type="checkbox" class="relatorio-cadastro-motivo" data-telefone="${c.telefone}" data-motivo="nao_aluno" style="accent-color:var(--amber);width:16px;height:16px">
                            Não é aluno
                        </label>
                    </div>
                `;
            }).join('')
            : '<p style="color:var(--text-3);text-align:center;padding:1.5rem">Nenhum cadastro incompleto pendente. 🎉</p>';
    } catch (e) {
        relatorioSemCadastroLista.innerHTML = '<p style="color:var(--text-3);text-align:center;padding:1.5rem">Erro ao carregar.</p>';
    }
}

relatorioSemCadastroLista?.addEventListener('change', async (e) => {
    const chk = e.target.closest('.relatorio-cadastro-motivo');
    if (!chk) return;
    if (!chk.checked) return; // aqui não tem estado intermediário pra desmarcar — a linha já some no primeiro clique
    const linha = chk.closest('.contato-row');
    await marcarRelatorioDispensa('sem_cadastro', chk.dataset.telefone, chk.dataset.motivo, true);
    linha.remove();
    showToast('Marcado', '', 'success', 2000);
});

relatorioSemCadastroLista?.addEventListener('click', async (e) => {
    const nomeEl = e.target.closest('.relatorio-sem-cadastro-nome');
    if (!nomeEl) return;
    if (todosContatos.length === 0) await loadContatos();
    abrirEditarContato(nomeEl.dataset.telefone);
});

// =====================================
// RELATÓRIO — CONTRATOS SEM ASSINAR
// =====================================
// Guarda a última lista carregada de cada consultora — o botão "Exportar pra
// Disparo" usa esse cache em vez de buscar de novo, já que a lista acabou de
// ser exibida na tela de qualquer forma.
const contratosSemAssinarCache = { juliana: [], isadora: [] };

function contratosLinhaHtml(c) {
    return `
        <div class="contato-row" data-id="${c.id}" style="display:flex;align-items:center;gap:.8rem;padding:.6rem .7rem;border-radius:8px">
            <div style="flex:1;min-width:0">
                <div class="contratos-linha-nome" style="font-size:.88rem;color:var(--text-1);font-weight:500">${c.nome}</div>
                <div style="font-size:.75rem;color:var(--text-3)">Matrícula ${c.matricula}${c.telefone ? ` · ${c.telefone}` : ' · sem telefone no relatório'}</div>
            </div>
            <label style="display:flex;align-items:center;gap:.4rem;font-size:.78rem;color:var(--text-3);cursor:pointer;white-space:nowrap">
                <input type="checkbox" class="contratos-assinado-check" data-id="${c.id}" style="accent-color:var(--green);width:16px;height:16px">
                Assinado
            </label>
            <button type="button" class="btn-danger btn-contratos-excluir-linha" data-id="${c.id}" style="padding:.3rem .5rem;font-size:.72rem" title="Tira esse contato da lista sem marcar como assinado">🗑️</button>
        </div>
    `;
}

async function loadContratosSemAssinar(consultora) {
    const lista = document.getElementById(`contratos-lista-${consultora}`);
    const contador = document.getElementById(`contratos-count-${consultora}`);
    if (!lista) return;
    try {
        const res = await fetch(`/api/relatorio/contratos-sem-assinar?consultora=${consultora}`);
        const dados = await res.json();
        contratosSemAssinarCache[consultora] = dados;
        if (contador) contador.textContent = dados.length ? `(${dados.length} pendente${dados.length > 1 ? 's' : ''})` : '';
        lista.innerHTML = dados.length
            ? dados.map(contratosLinhaHtml).join('')
            : '<p style="color:var(--text-3);text-align:center;padding:1.5rem">Nenhum contrato pendente. 🎉</p>';
    } catch (e) {
        lista.innerHTML = '<p style="color:var(--text-3);text-align:center;padding:1.5rem">Erro ao carregar.</p>';
    }
}

document.querySelectorAll('.btn-contratos-importar').forEach(btn => {
    btn.addEventListener('click', async () => {
        const consultora = btn.dataset.consultora;
        const input = document.getElementById(`contratos-url-${consultora}`);
        const url = (input?.value || '').trim();
        if (!url) {
            showToast('Cole o link', 'Cole o link do relatório em PDF antes de importar.', 'error');
            return;
        }
        const textoOriginal = btn.textContent;
        btn.disabled = true;
        btn.textContent = '⏳ Importando...';
        try {
            const res = await fetch('/api/relatorio/contratos-sem-assinar/importar', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ consultora, url })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Erro ao importar lista');
            if (input) input.value = '';
            await loadContratosSemAssinar(consultora);
            const avisoSemTelefone = data.sem_telefone > 0 ? ` (${data.sem_telefone} sem telefone legível no PDF)` : '';
            showToast('Lista importada!', `${data.total_no_pdf} contato(s) no relatório${avisoSemTelefone}.`, 'success', 4000);
        } catch (err) {
            showToast('Erro ao importar', err.message, 'error');
        } finally {
            btn.disabled = false;
            btn.textContent = textoOriginal;
        }
    });
});

document.querySelectorAll('[id^="contratos-lista-"]').forEach(lista => {
    lista.addEventListener('change', async (e) => {
        const chk = e.target.closest('.contratos-assinado-check');
        if (!chk) return;
        const linha = chk.closest('.contato-row');
        const consultora = lista.id.replace('contratos-lista-', '');
        // Marcar como assinado tira o aluno da lista na hora e não tem
        // "desmarcar" na tela — pedir confirmação evita perder um contato da
        // lista por um clique errado (ex: clicando rápido demais numa lista longa).
        if (!chk.checked) return;
        const nomeAluno = linha.querySelector('.contratos-linha-nome')?.textContent || 'esse aluno';
        if (!confirm(`Marcar "${nomeAluno}" como assinado? Ele sai da lista de pendentes.`)) {
            chk.checked = false;
            return;
        }
        try {
            await fetch(`/api/relatorio/contratos-sem-assinar/${chk.dataset.id}/assinado`, { method: 'POST' });
            linha.remove();
            contratosSemAssinarCache[consultora] = contratosSemAssinarCache[consultora].filter(c => String(c.id) !== chk.dataset.id);
            const contador = document.getElementById(`contratos-count-${consultora}`);
            const restantes = contratosSemAssinarCache[consultora].length;
            if (contador) contador.textContent = restantes ? `(${restantes} pendente${restantes > 1 ? 's' : ''})` : '';
            if (restantes === 0) loadContratosSemAssinar(consultora);
            showToast('Assinado!', '', 'success', 2000);
        } catch (err) {
            chk.checked = false;
            showToast('Erro', 'Não foi possível marcar como assinado.', 'error');
        }
    });

    lista.addEventListener('click', async (e) => {
        const btn = e.target.closest('.btn-contratos-excluir-linha');
        if (!btn) return;
        const linha = btn.closest('.contato-row');
        const consultora = lista.id.replace('contratos-lista-', '');
        const nomeAluno = linha.querySelector('.contratos-linha-nome')?.textContent || 'esse contato';
        if (!confirm(`Tirar "${nomeAluno}" da lista? Isso NÃO marca como assinado — só remove esse contato (ex: entrou errado na importação).`)) return;
        try {
            await fetch(`/api/relatorio/contratos-sem-assinar/${btn.dataset.id}`, { method: 'DELETE' });
            linha.remove();
            contratosSemAssinarCache[consultora] = contratosSemAssinarCache[consultora].filter(c => String(c.id) !== btn.dataset.id);
            const contador = document.getElementById(`contratos-count-${consultora}`);
            const restantes = contratosSemAssinarCache[consultora].length;
            if (contador) contador.textContent = restantes ? `(${restantes} pendente${restantes > 1 ? 's' : ''})` : '';
            if (restantes === 0) loadContratosSemAssinar(consultora);
            showToast('Removido da lista', '', 'success', 2000);
        } catch (err) {
            showToast('Erro', 'Não foi possível remover esse contato.', 'error');
        }
    });
});

document.querySelectorAll('.btn-contratos-limpar').forEach(btn => {
    btn.addEventListener('click', async () => {
        const consultora = btn.dataset.consultora;
        const total = (contratosSemAssinarCache[consultora] || []).length;
        if (!confirm(`Apagar a lista INTEIRA da ${consultora === 'juliana' ? 'Juliana' : 'Isadora'} (${total} pendente${total !== 1 ? 's' : ''})? Isso NÃO marca ninguém como assinado — é só pra recomeçar do zero (ex: lista de teste). Não tem como desfazer.`)) return;
        try {
            await fetch(`/api/relatorio/contratos-sem-assinar?consultora=${consultora}`, { method: 'DELETE' });
            await loadContratosSemAssinar(consultora);
            showToast('Lista limpa!', '', 'success', 2500);
        } catch (err) {
            showToast('Erro', 'Não foi possível limpar a lista.', 'error');
        }
    });
});

document.querySelectorAll('.btn-contratos-exportar').forEach(btn => {
    btn.addEventListener('click', () => {
        const consultora = btn.dataset.consultora;
        const contatos = contratosSemAssinarCache[consultora] || [];
        const telefones = contatos.filter(c => c.telefone).map(c => c.telefone);
        if (telefones.length === 0) {
            showToast('Nada pra exportar', 'Nenhum contato pendente com telefone legível.', 'error');
            return;
        }
        // Muda pra tela de Disparos primeiro — o próprio clique no menu já limpa
        // o formulário (resetarFormularioDisparo), então só preenche o campo de
        // números DEPOIS de disparar esse clique, senão a limpeza apaga o que
        // acabamos de colocar.
        document.querySelector('.nav-btn[data-target="disparos-section"]')?.click();
        const broadcastNumerosEl = document.getElementById('broadcast-numeros');
        if (broadcastNumerosEl) broadcastNumerosEl.value = telefones.join('\n');
        const semTelefone = contatos.length - telefones.length;
        showToast(
            'Números exportados!',
            `${telefones.length} número(s) inserido(s) no Disparo${semTelefone > 0 ? ` (${semTelefone} sem telefone ficaram de fora)` : ''}. Agora escolha a mensagem.`,
            'success', 4500
        );
        document.getElementById('broadcast-mensagem-personalizada')?.focus();
    });
});

contatosPageTableBody?.addEventListener('click', async (e) => {
    const btnExcluir = e.target.closest('.btn-excluir-contato');
    if (btnExcluir) {
        if (!confirm(`Excluir o contato "${btnExcluir.dataset.nome}"? Ele some da lista de Contatos, etiquetas e automações em andamento (o histórico de conversa no Bate Papo ao Vivo continua).`)) return;
        try {
            const res = await fetch(`/api/contatos/${encodeURIComponent(btnExcluir.dataset.telefone)}`, { method: 'DELETE' });
            if (!res.ok) throw new Error('Falha ao excluir');
            showToast('Contato excluído', '', 'success', 2500);
            loadContatos();
        } catch (err) {
            showToast('Erro', 'Não foi possível excluir o contato', 'error');
        }
        return;
    }

    const row = e.target.closest('.contatos-page-row');
    if (!row) return;
    abrirEditarContato(row.dataset.telefone);
});

document.getElementById('modal-editar-contato-fechar')?.addEventListener('click', fecharEditarContato);

editarContatoEtiquetas?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.etiqueta-chip-remove');
    if (!btn || !contatoEditandoTelefone) return;
    await removerEtiquetaContato(contatoEditandoTelefone, btn.dataset.etiquetaId);
    renderEditarContatoEtiquetas();
});

editarContatoAddEtiqueta?.addEventListener('change', async () => {
    const val = editarContatoAddEtiqueta.value;
    if (!val || !contatoEditandoTelefone) return;
    await aplicarEtiquetaContato(contatoEditandoTelefone, Number(val));
    renderEditarContatoEtiquetas();
});

btnEditarContatoSalvar?.addEventListener('click', async () => {
    if (!contatoEditandoTelefone) return;
    const nome = (editarContatoNome?.value || '').trim();
    const matricula = (editarContatoMatricula?.value || '').trim();
    const data_nascimento = (editarContatoNascimento?.value || '').trim() || null;
    const telefoneDigitado = (editarContatoTelefone?.value || '').trim();
    if (!nome) { showToast('Nome obrigatório', 'Digite um nome para o contato.', 'error'); return; }
    if (!telefoneDigitado) { showToast('WhatsApp obrigatório', 'Informe o número com DDD.', 'error'); return; }
    try {
        const res = await fetch(`/api/contatos/${encodeURIComponent(contatoEditandoTelefone)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nome, matricula, data_nascimento, telefone: telefoneDigitado })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao salvar');
        showToast('Contato atualizado!', '', 'success', 2500);
        fecharEditarContato();
        loadContatos();
    } catch (e) {
        showToast('Erro ao salvar', e.message, 'error');
    }
});

contatosLista?.addEventListener('change', (e) => {
    const check = e.target.closest('.contato-check');
    if (!check) return;
    if (check.checked) contatosSelecionados.add(check.dataset.telefone);
    else contatosSelecionados.delete(check.dataset.telefone);
    atualizarContadorContatos();
});

contatosBusca?.addEventListener('input', renderContatos);
contatosPageBusca?.addEventListener('input', renderContatosPage);

// =====================================
// IMPORTAR CONTATOS (planilha CSV)
// =====================================
const modalImportarOverlay   = document.getElementById('modal-importar-contatos-overlay');
const importarContatosArquivo = document.getElementById('importar-contatos-arquivo');
const importarContatosResultado = document.getElementById('importar-contatos-resultado');
const btnImportarContatosEnviar = document.getElementById('btn-importar-contatos-enviar');

function abrirModalImportarContatos() {
    if (importarContatosArquivo) importarContatosArquivo.value = '';
    if (importarContatosResultado) importarContatosResultado.innerHTML = '';
    modalImportarOverlay?.classList.add('open');
}
function fecharModalImportarContatos() {
    modalImportarOverlay?.classList.remove('open');
}

document.getElementById('btn-importar-contatos')?.addEventListener('click', abrirModalImportarContatos);
document.getElementById('modal-importar-contatos-fechar')?.addEventListener('click', fecharModalImportarContatos);

btnImportarContatosEnviar?.addEventListener('click', async () => {
    const arquivo = importarContatosArquivo?.files?.[0];
    if (!arquivo) {
        showToast('Selecione um arquivo', 'Escolha um arquivo .csv para importar.', 'error');
        return;
    }
    btnImportarContatosEnviar.disabled = true;
    btnImportarContatosEnviar.textContent = 'Importando...';
    try {
        const formData = new FormData();
        formData.append('planilha', arquivo);
        const res = await fetch('/api/contatos/importar', { method: 'POST', body: formData });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Falha ao importar.');
        if (importarContatosResultado) {
            importarContatosResultado.innerHTML = `
                <div style="background:rgba(37,211,102,0.1);border:1px solid rgba(37,211,102,0.3);border-radius:8px;padding:.8rem">
                    ✅ ${data.importados} novo(s) contato(s) importado(s)<br>
                    🔄 ${data.atualizados} contato(s) já existente(s) atualizado(s)<br>
                    ${data.ignorados > 0 ? `⚠️ ${data.ignorados} linha(s) ignorada(s) (telefone inválido)` : ''}
                </div>`;
        }
        showToast('Importação concluída!', `${data.importados + data.atualizados} contato(s) processado(s).`, 'success');
        loadContatos();
    } catch (e) {
        showToast('Erro ao importar', e.message, 'error');
    } finally {
        btnImportarContatosEnviar.disabled = false;
        btnImportarContatosEnviar.textContent = 'Importar';
    }
});

// =====================================
// NOVO CONTATO (criação manual)
// =====================================
const modalNovoContato = document.getElementById('modal-novo-contato-overlay');
const novoContatoNome = document.getElementById('novo-contato-nome');
const novoContatoTelefone = document.getElementById('novo-contato-telefone');
const novoContatoMatricula = document.getElementById('novo-contato-matricula');
const novoContatoNascimento = document.getElementById('novo-contato-nascimento');
const novoContatoEtiqueta = document.getElementById('novo-contato-etiqueta');
const btnNovoContatoSalvar = document.getElementById('btn-novo-contato-salvar');

async function abrirModalNovoContato() {
    if (novoContatoNome) novoContatoNome.value = '';
    if (novoContatoTelefone) novoContatoTelefone.value = '';
    if (novoContatoMatricula) novoContatoMatricula.value = '';
    if (novoContatoNascimento) novoContatoNascimento.value = '';
    if (novoContatoEtiqueta) {
        await loadEtiquetas();
        novoContatoEtiqueta.innerHTML = '<option value="">Nenhuma</option>' +
            todasEtiquetas.map(e => `<option value="${e.id}">${e.nome}</option>`).join('');
    }
    modalNovoContato?.classList.add('open');
}
function fecharModalNovoContato() {
    modalNovoContato?.classList.remove('open');
}

document.getElementById('btn-novo-contato')?.addEventListener('click', abrirModalNovoContato);
document.getElementById('modal-novo-contato-fechar')?.addEventListener('click', fecharModalNovoContato);

btnNovoContatoSalvar?.addEventListener('click', async () => {
    const nome = (novoContatoNome?.value || '').trim();
    const telefone = (novoContatoTelefone?.value || '').trim();
    const matricula = (novoContatoMatricula?.value || '').trim() || null;
    const data_nascimento = (novoContatoNascimento?.value || '').trim() || null;
    const etiqueta_id = novoContatoEtiqueta?.value;
    if (!nome) { showToast('Nome obrigatório', 'Digite o nome do contato.', 'error'); return; }
    if (!telefone) { showToast('Telefone obrigatório', 'Digite o telefone com DDD.', 'error'); return; }
    btnNovoContatoSalvar.disabled = true;
    try {
        const res = await fetch('/api/contatos', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nome, telefone, matricula, data_nascimento, etiqueta_id: etiqueta_id ? Number(etiqueta_id) : null })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao criar contato');
        showToast('Contato criado!', '', 'success', 2500);
        fecharModalNovoContato();
        loadContatos();
    } catch (e) {
        showToast('Erro ao criar contato', e.message, 'error');
    } finally {
        btnNovoContatoSalvar.disabled = false;
    }
});

contatosSelectAll?.addEventListener('change', () => {
    const visiveis = contatosFiltrados();
    if (contatosSelectAll.checked) visiveis.forEach(c => contatosSelecionados.add(c.telefone));
    else visiveis.forEach(c => contatosSelecionados.delete(c.telefone));
    renderContatos();
});

btnUsarSelecionados?.addEventListener('click', () => {
    if (contatosSelecionados.size === 0) {
        showToast('Nenhum contato selecionado', 'Marque ao menos um contato na lista.', 'error');
        return;
    }
    const broadcastNumeros = document.getElementById('broadcast-numeros');
    if (broadcastNumeros) broadcastNumeros.value = Array.from(contatosSelecionados).join('\n');
    showToast('Contatos aplicados!', `${contatosSelecionados.size} número(s) inserido(s) no campo de disparo.`, 'success');
});

// A seleção só limpa sozinha quando um disparo TERMINA (resetarFormularioDisparo,
// ver broadcast_done) — se o disparo anterior ainda está rodando (ex: intervalo
// "Muito Longo" levando horas) e o usuário quer montar uma lista nova, os
// contatos do disparo anterior continuavam marcados, misturados com os novos.
// Esse botão dá um jeito manual de começar do zero a qualquer momento.
document.getElementById('btn-limpar-selecao')?.addEventListener('click', () => {
    if (contatosSelecionados.size === 0) return;
    contatosSelecionados.clear();
    renderContatos();
    showToast('Seleção limpa', '', 'success', 2000);
});

// =====================================
// IMPORTAR LISTA DE TRANSMISSÃO (matrícula/nome -> telefone)
// =====================================
const btnImportarListaTransmissao = document.getElementById('btn-importar-lista-transmissao');
const modalImportarListaTransmissao = document.getElementById('modal-importar-lista-transmissao-overlay');
const importListaValores = document.getElementById('import-lista-valores');
const importListaResultado = document.getElementById('import-lista-resultado');
const btnImportarListaResolver = document.getElementById('btn-importar-lista-transmissao-resolver');

btnImportarListaTransmissao?.addEventListener('click', () => {
    if (importListaValores) importListaValores.value = '';
    if (importListaResultado) { importListaResultado.style.display = 'none'; importListaResultado.innerHTML = ''; }
    modalImportarListaTransmissao?.classList.add('open');
});
document.getElementById('modal-importar-lista-transmissao-fechar')?.addEventListener('click', () => {
    modalImportarListaTransmissao?.classList.remove('open');
});

btnImportarListaResolver?.addEventListener('click', async () => {
    const tipo = document.querySelector('input[name="import-lista-tipo"]:checked')?.value || 'matricula';
    const valores = (importListaValores?.value || '').split('\n').map(v => v.trim()).filter(Boolean);
    if (valores.length === 0) {
        showToast('Lista vazia', 'Cole ao menos uma matrícula ou nome.', 'error');
        return;
    }
    btnImportarListaResolver.disabled = true;
    btnImportarListaResolver.textContent = '⏳ Buscando...';
    try {
        const res = await fetch('/api/contatos/resolver-lista', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tipo, valores })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao resolver lista');

        data.encontrados.forEach(c => contatosSelecionados.add(c.telefone));
        const broadcastNumerosEl = document.getElementById('broadcast-numeros');
        if (broadcastNumerosEl) broadcastNumerosEl.value = Array.from(contatosSelecionados).join('\n');
        renderContatos();
        atualizarContadorContatos();

        if (importListaResultado) {
            const partes = [`✅ ${data.encontrados.length} encontrado(s) e já selecionado(s) pro disparo.`];
            if (data.nao_encontrados.length > 0) {
                partes.push(`⚠️ ${data.nao_encontrados.length} não encontrado(s): ${data.nao_encontrados.join(', ')}`);
            }
            if (data.ambiguos.length > 0) {
                const listaAmbiguos = data.ambiguos.map(a => `"${a.valor}" (${a.opcoes.length} contatos com esse nome — resolva pela busca manual abaixo)`).join('; ');
                partes.push(`🔀 ${data.ambiguos.length} ambíguo(s), não selecionado(s) sozinho(s): ${listaAmbiguos}`);
            }
            importListaResultado.innerHTML = partes.join('<br><br>');
            importListaResultado.style.display = 'block';
        }
        showToast('Lista resolvida!', `${data.encontrados.length} contato(s) adicionado(s) à seleção.`, 'success', 5000);
    } catch (err) {
        showToast('Erro', err.message, 'error');
    } finally {
        btnImportarListaResolver.disabled = false;
        btnImportarListaResolver.textContent = '🔎 Buscar e Selecionar';
    }
});

// =====================================
// BROADCAST
// =====================================
const btnDisparar       = document.getElementById('btn-disparar');
const btnParar          = document.getElementById('btn-parar');
const progTotal         = document.getElementById('prog-total');
const progSent          = document.getElementById('prog-sent');
const progFailed        = document.getElementById('prog-failed');
const progRemaining     = document.getElementById('prog-remaining');
const disparoPausarWrap = document.getElementById('disparo-pausar-wrap');
const btnPausarDisparo  = document.getElementById('btn-pausar-disparo');
const progPercent       = document.getElementById('prog-percent');
const progBar           = document.getElementById('prog-bar');
const progDescricao     = document.getElementById('prog-descricao');
const broadcastStatusMsg= document.getElementById('broadcast-status-msg');
const disparoExecucoesHojeLista = document.getElementById('disparo-execucoes-hoje-lista');
const disparoDetalheLista = document.getElementById('disparo-detalhe-lista');
const disparoFilaStatus = document.getElementById('disparo-fila-status');
const progressStatClicaveis = document.querySelectorAll('.progress-stat-clickable');
const broadcastUpload   = document.getElementById('broadcast-upload-area');
const broadcastFile     = document.getElementById('broadcast-file');
const broadcastFileName = document.getElementById('broadcast-file-name');

broadcastUpload?.addEventListener('click', () => broadcastFile?.click());
broadcastFile?.addEventListener('change', () => {
    if (broadcastFile.files[0]) {
        broadcastFileName.textContent = `✅ ${broadcastFile.files[0].name}`;
        broadcastUpload.classList.add('has-file');
    }
});

// ---- Seletor de Mensagem Personalizada (preenche o campo de texto) ----
const broadcastMensagemSelect = document.getElementById('broadcast-mensagem-personalizada');
const broadcastMensagemAviso = document.getElementById('broadcast-mensagem-personalizada-aviso');
const broadcastMensagem = document.getElementById('broadcast-mensagem');
let mensagensPersonalizadasParaDisparo = [];

async function carregarMensagensPersonalizadasParaDisparo() {
    if (!broadcastMensagemSelect) return;
    try {
        const res = await fetch('/api/mensagens-personalizadas');
        mensagensPersonalizadasParaDisparo = await res.json();
        broadcastMensagemSelect.innerHTML = '<option value="">✏️ Escrever manualmente...</option>' +
            mensagensPersonalizadasParaDisparo.map(m => `<option value="${m.id}">${m.nome}</option>`).join('');
    } catch (e) {
        console.error('Erro ao carregar mensagens personalizadas pra disparo', e);
    }
}

broadcastMensagemSelect?.addEventListener('change', () => {
    const id = Number(broadcastMensagemSelect.value);
    if (broadcastMensagemAviso) broadcastMensagemAviso.style.display = 'none';
    if (!id) return;
    const m = mensagensPersonalizadasParaDisparo.find(x => x.id === id);
    if (!m) return;
    if (broadcastMensagem) broadcastMensagem.value = m.texto || '';
    if (m.media_path && broadcastMensagemAviso) broadcastMensagemAviso.style.display = 'block';
});

// =====================================
// NÚMEROS DE ENVIO (POOL DE DISPARO) + ROTEAMENTO POR CAMPANHA
// =====================================
const disparoNumerosLista = document.getElementById('disparo-numeros-lista');
const disparoNumeroNomeInput = document.getElementById('disparo-numero-nome');
const btnDisparoNumeroAdicionar = document.getElementById('btn-disparo-numero-adicionar');
const disparoRoteamentoLista = document.getElementById('disparo-roteamento-lista');
const modalDisparoNumeroQr = document.getElementById('modal-disparo-numero-qr-overlay');
const disparoNumeroQrTitulo = document.getElementById('modal-disparo-numero-qr-titulo');
const disparoNumeroQrIdInput = document.getElementById('disparo-numero-qr-id');
const disparoNumeroQrImagem = document.getElementById('disparo-numero-qr-imagem');
const disparoNumeroPairingTelefone = document.getElementById('disparo-numero-pairing-telefone');
const btnDisparoNumeroPairing = document.getElementById('btn-disparo-numero-pairing');
const disparoNumeroPairingResultado = document.getElementById('disparo-numero-pairing-resultado');

let disparoNumerosCache = [];
let disparoRoteamentoCache = {};
let disparoRoteamentoAutomacoesCache = [];
let roteamentoMensagensCache = [];
const roteamentoMensagensLista = document.getElementById('roteamento-mensagens-lista');

// ---- Custo de envio (lado direito de cada linha) ----
// Vem de /api/custos-envio: custo REAL informado pela Meta por modelo
// (Diário é o padrão — pedido do usuário em 04/12/26; antes era Semanal).
// Automação = soma dos modelos das mensagens dela.
const custosEnvioResumo = document.getElementById('custos-envio-resumo');
const custosEnvioFiltro = document.getElementById('custos-envio-filtro');
let custosEnvioPeriodo = 'dia';
let custosEnvioDados = null;
let custosEnvioCarregando = false;

function formatarCustoEnvio(valor) {
    const moeda = custosEnvioDados?.moeda || 'BRL';
    try { return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: moeda }).format(valor || 0); }
    catch (_) { return `${moeda} ${(valor || 0).toFixed(2)}`; }
}

// HTML da célula de custo (à direita) de uma linha: tipo 'automacoes' ou 'mensagens'.
function celulaCustoEnvio(tipo, id) {
    const estilo = 'margin-left:auto;min-width:130px;text-align:right;font-size:.8rem;white-space:nowrap';
    if (custosEnvioCarregando && !custosEnvioDados) return `<span style="${estilo};color:var(--text-3)">…</span>`;
    const v = tipo === 'gympulse' ? custosEnvioDados?.gympulse : custosEnvioDados?.[tipo]?.[id];
    if (!v) return `<span style="${estilo};color:var(--text-3)">—</span>`;
    const cor = v.custo > 0 ? 'var(--amber)' : 'var(--text-3)';
    // A Meta só conta envios a partir da ativação das estatísticas (o custo vem
    // de antes) — com 0 envios e custo > 0 o "0 env." confundiria, então some.
    const envios = v.enviados > 0 ? ` <span style="color:var(--text-3);font-size:.72rem">· ${v.enviados} env.</span>` : '';
    return `<span style="${estilo}" title="Custo real informado pela Meta no período${v.enviados > 0 ? ` · ${v.enviados} envio(s)` : ''}"><strong style="color:${cor}">${formatarCustoEnvio(v.custo)}</strong>${envios}</span>`;
}

function renderCustosEnvioResumo() {
    custosEnvioFiltro?.querySelectorAll('.custo-filtro-btn').forEach(b => {
        const ativo = b.dataset.periodo === custosEnvioPeriodo;
        b.style.background = ativo ? 'var(--green)' : '';
        b.style.color = ativo ? '#06210f' : '';
        b.style.fontWeight = ativo ? '700' : '';
    });
    const celulaGympulse = document.getElementById('custo-gympulse-celula');
    if (celulaGympulse) celulaGympulse.innerHTML = custosEnvioDados?.gympulse ? celulaCustoEnvio('gympulse', null) : '';
    if (!custosEnvioResumo) return;
    if (custosEnvioCarregando) { custosEnvioResumo.textContent = 'Consultando a Meta…'; return; }
    if (!custosEnvioDados) { custosEnvioResumo.textContent = ''; return; }
    const rotulo = { dia: 'hoje', semana: 'últimos 7 dias', mes: 'últimos 30 dias' }[custosEnvioDados.periodo] || '';
    const erros = custosEnvioDados.erros || [];
    let html = `Total ${rotulo}: <strong style="color:var(--amber)">${formatarCustoEnvio(custosEnvioDados.total)}</strong> <span title="Valor que a Meta informa por modelo (dias em UTC). Texto livre dentro das 24h não é cobrado.">(custo real da Meta, API Oficial)</span>`;
    const coex = custosEnvioDados.coexistencia;
    if (coex) {
        let valorCoex;
        try { valorCoex = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: coex.moeda || custosEnvioDados.moeda || 'BRL' }).format(coex.custo || 0); }
        catch (_) { valorCoex = (coex.custo || 0).toFixed(2); }
        html += `<div style="margin-top:.15rem">+ Coexistência (celular): <strong style="color:var(--amber)">${valorCoex}</strong> · ${coex.volume || 0} mensagens no período <span title="Conta do WhatsApp Business App: a Meta só informa o total do número, sem separar por modelo. Mensagem com custo 0 é gratuita (ex: conversa iniciada pelo cliente).">(total do número, sem divisão por modelo)</span></div>`;
    }
    if (custosEnvioDados.desatualizado) {
        const hora = new Date(custosEnvioDados.atualizado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        html += `<div style="color:var(--amber);margin-top:.15rem" title="${String(custosEnvioDados.erro_atualizacao || '').replace(/"/g, '&quot;').replace(/</g, '&lt;')}">⚠️ A Meta não respondeu na última consulta — mostrando os valores de ${hora}.</div>`;
    }
    for (const aviso of custosEnvioDados.avisos || []) html += `<div style="margin-top:.15rem">ℹ️ ${String(aviso).replace(/</g, '&lt;')}</div>`;
    if (erros.length) {
        const nomes = { principal: 'API Oficial', coexistencia: 'Coexistência' };
        html += `<div style="color:var(--red);margin-top:.2rem">⚠️ Sem dados de ${erros.map(e => `${nomes[e.origem] || e.origem} (${String(e.erro).replace(/</g, '&lt;')})`).join('; ')}</div>`;
        html += `<button type="button" class="btn-secondary" id="btn-custos-ativar-estatisticas" style="margin-top:.4rem;padding:.3rem .7rem;font-size:.75rem">📊 Ativar estatísticas de custo na Meta</button>`;
    }
    custosEnvioResumo.innerHTML = html;
}

async function loadCustosEnvio(atualizar = false) {
    custosEnvioCarregando = true;
    renderCustosEnvioResumo();
    try {
        const res = await fetch(`/api/custos-envio?periodo=${custosEnvioPeriodo}${atualizar ? '&atualizar=1' : ''}`);
        const dados = await res.json();
        if (!res.ok) throw new Error(dados.error || 'Erro ao consultar custos');
        custosEnvioDados = dados;
    } catch (e) {
        custosEnvioDados = { periodo: custosEnvioPeriodo, total: 0, mensagens: {}, automacoes: {}, erros: [{ origem: 'painel', erro: e.message }] };
    } finally {
        custosEnvioCarregando = false;
        renderCustosEnvioResumo();
        renderDisparoRoteamentoLista();
    }
}

custosEnvioFiltro?.addEventListener('click', (e) => {
    const btn = e.target.closest('.custo-filtro-btn');
    if (!btn || btn.dataset.periodo === custosEnvioPeriodo) return;
    custosEnvioPeriodo = btn.dataset.periodo;
    custosEnvioDados = null;
    loadCustosEnvio();
});

custosEnvioResumo?.addEventListener('click', async (e) => {
    if (!e.target.closest('#btn-custos-ativar-estatisticas')) return;
    if (!confirm('Ativar as estatísticas de modelos na Meta?\n\n• Na Meta isso NÃO pode ser desativado depois.\n• A Meta passa a contar cliques nos botões de link das mensagens.\n• O custo só aparece a partir de hoje (não tem histórico de antes).\n\nContinuar?')) return;
    try {
        const res = await fetch('/api/custos-envio/ativar-estatisticas', { method: 'POST' });
        const dados = await res.json();
        const falhas = (dados.resultado || []).filter(r => !r.ok);
        if (falhas.length) showToast('Atenção', `Não ativou em: ${falhas.map(f => `${f.origem} (${f.erro})`).join('; ')}`, 'error', 9000);
        else showToast('Custos', 'Estatísticas ativadas. O custo aparece conforme a Meta for registrando os envios.', 'success', 6000);
        loadCustosEnvio(true);
    } catch (err) {
        showToast('Erro', 'Não foi possível ativar as estatísticas.', 'error');
    }
});

// ---- Contador de mensagens enviadas por Automação (coluna do Roteamento) ----
// /api/automacoes-envios: quantas mensagens cada automação enviou, por período
// (Dia / Semana / Mês) e por canal (API Oficial, Coexistência ou as duas).
let contadorEnviosPeriodo = 'dia'; // padrão Diário, igual ao custo (pedido de 04/12/26)
let contadorEnviosCanal = 'ambas';
let contadorEnviosDados = null; // null = ainda consultando

function valorContadorEnvios(chave) {
    const d = contadorEnviosDados?.dados?.[chave];
    return d ? (Number(d[contadorEnviosCanal]) || 0) : 0;
}

// Célula da coluna de envios de uma linha (chave = id da automação ou 'gympulse').
// Usada tanto na montagem da lista quanto na atualização, pra nunca sumir o número
// quando a lista é redesenhada (ex: ao marcar um checkbox).
function htmlContadorEnvios(chave) {
    const estilo = 'min-width:78px;text-align:right;font-size:.8rem;white-space:nowrap';
    let miolo;
    if (!contadorEnviosDados) miolo = '<span style="color:var(--text-3)">…</span>';
    else if (contadorEnviosDados.erro) miolo = '<span style="color:var(--text-3)" title="Não foi possível contar os envios agora">—</span>';
    else {
        const n = valorContadorEnvios(chave);
        miolo = `<strong style="color:${n > 0 ? 'var(--text-1)' : 'var(--text-3)'}">${n.toLocaleString('pt-BR')}</strong> <span style="color:var(--text-3);font-size:.72rem">envios</span>`;
    }
    return `<span class="contador-envios-cel" data-contador-chave="${chave}" style="${estilo}">${miolo}</span>`;
}

function estiloBotaoAtivo(b, ativo) {
    b.style.background = ativo ? 'var(--green)' : '';
    b.style.color = ativo ? '#06210f' : '';
    b.style.fontWeight = ativo ? '700' : '';
}

// Cabeçalho com os filtros (período e canal) — um por lista: automações e mensagens.
function htmlCabecalhoContadorEnvios(grupo) {
    const botoes = (itens, atributo) => itens.map(([valor, rotulo]) =>
        `<button type="button" class="btn-secondary" data-${atributo}="${valor}" style="padding:.3rem .7rem;font-size:.75rem">${rotulo}</button>`).join('');
    const titulo = grupo === 'mensagens' ? 'Mensagens enviadas (por mensagem)' : 'Mensagens enviadas (por automação)';
    return `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:.8rem;flex-wrap:wrap;margin-bottom:.6rem">
            <span style="font-size:.8rem;color:var(--text-2)" title="Conta o que saiu a partir do deploy desta versão (não tem histórico de antes)">📨 ${titulo}: <strong class="contador-total" data-grupo="${grupo}" style="color:var(--text-1)">…</strong></span>
            <div style="display:flex;align-items:center;gap:.5rem;flex-wrap:wrap">
                <div class="contador-periodo-grupo" style="display:flex;gap:.3rem">${botoes([['dia', 'Dia'], ['semana', 'Semana'], ['mes', 'Mês']], 'periodo')}</div>
                <div class="contador-canal-grupo" style="display:flex;gap:.3rem">${botoes([['api', 'API Oficial'], ['coex', 'Coexistência'], ['ambas', 'Ambas']], 'canal')}</div>
            </div>
        </div>`;
}

// Total do grupo: automações (chaves sem 'msg:') ou mensagens ('msg:<id>'), no canal escolhido.
function totalContadorEnvios(grupo) {
    return Object.entries(contadorEnviosDados?.dados || {})
        .filter(([chave]) => (grupo === 'mensagens') === chave.startsWith('msg:'))
        .reduce((s, [, d]) => s + (Number(d[contadorEnviosCanal]) || 0), 0);
}

function atualizarContadorEnviosNaTela() {
    document.querySelectorAll('.contador-envios-cel').forEach(el => { el.outerHTML = htmlContadorEnvios(el.dataset.contadorChave); });
    document.querySelectorAll('.contador-periodo-grupo button').forEach(b => estiloBotaoAtivo(b, b.dataset.periodo === contadorEnviosPeriodo));
    document.querySelectorAll('.contador-canal-grupo button').forEach(b => estiloBotaoAtivo(b, b.dataset.canal === contadorEnviosCanal));
    document.querySelectorAll('.contador-total').forEach(el => {
        if (!contadorEnviosDados) el.textContent = '…';
        else if (contadorEnviosDados.erro) el.textContent = '—';
        else el.textContent = totalContadorEnvios(el.dataset.grupo).toLocaleString('pt-BR');
    });
}

async function loadContadorEnvios() {
    if (!document.querySelector('.contador-periodo-grupo')) return;
    try {
        const res = await fetch(`/api/automacoes-envios?periodo=${contadorEnviosPeriodo}`);
        const dados = await res.json();
        if (!res.ok) throw new Error(dados.error || 'Erro ao contar envios');
        contadorEnviosDados = dados;
    } catch (e) {
        console.error('Erro ao carregar contador de envios', e);
        contadorEnviosDados = { periodo: contadorEnviosPeriodo, dados: {}, erro: e.message };
    }
    atualizarContadorEnviosNaTela();
}

// Os dois cabeçalhos compartilham o mesmo estado: um clique em qualquer um vale pros dois.
document.addEventListener('click', (e) => {
    const btnPeriodo = e.target.closest('.contador-periodo-grupo button[data-periodo]');
    if (btnPeriodo) {
        if (btnPeriodo.dataset.periodo === contadorEnviosPeriodo) return;
        contadorEnviosPeriodo = btnPeriodo.dataset.periodo;
        contadorEnviosDados = null;
        atualizarContadorEnviosNaTela();
        loadContadorEnvios();
        return;
    }
    const btnCanal = e.target.closest('.contador-canal-grupo button[data-canal]');
    if (btnCanal && btnCanal.dataset.canal !== contadorEnviosCanal) {
        contadorEnviosCanal = btnCanal.dataset.canal;
        atualizarContadorEnviosNaTela();
    }
});

['automacoes', 'mensagens'].forEach(grupo => {
    const el = document.getElementById(`contador-envios-cab-${grupo}`);
    if (el) el.innerHTML = htmlCabecalhoContadorEnvios(grupo);
});

// É um monitor: recarrega sozinho a cada minuto (consulta pequena, só o contador).
setInterval(() => { if (contadorEnviosDados) loadContadorEnvios(); }, 60 * 1000);

const DISPARO_NUMERO_STATUS_LABEL = {
    dormant: { texto: 'Não conectado', cor: 'var(--text-3)' },
    initializing: { texto: 'Conectando...', cor: 'var(--amber)' },
    qr: { texto: 'Aguardando QR', cor: 'var(--amber)' },
    connected: { texto: 'Online', cor: 'var(--green)' },
    disconnected: { texto: 'Desconectado', cor: 'var(--red)' },
};

function renderDisparoNumerosLista() {
    if (!disparoNumerosLista) return;
    if (disparoNumerosCache.length === 0) {
        disparoNumerosLista.innerHTML = '<p style="color:var(--text-3);font-size:.82rem;text-align:center;padding:1rem">Nenhum número de envio cadastrado ainda.</p>';
        return;
    }
    disparoNumerosLista.innerHTML = disparoNumerosCache.map(n => {
        // Número da WhatsApp Business API não tem sessão de navegador — nada
        // pra conectar/desconectar/parear/remover aqui, só reflete a config
        // já salva na aba Configurações.
        if (n.tipo === 'cloud_api') {
            const online = n.status === 'connected';
            return `
                <div class="dash-canal disparo-numero-row" data-id="${n.id}">
                    <div>
                        <div class="dash-canal-nome">☁️ ${n.nome}</div>
                        <div class="dash-canal-status" style="color:${online ? 'var(--green)' : 'var(--text-3)'}">● ${online ? 'Conectada' : 'Não configurada — veja em Configurações'}</div>
                    </div>
                    <label class="dash-canal-opcao" title="Com o número Principal fora do ar, o Bate Papo ao Vivo responde os contatos pela API Oficial">
                        <input type="checkbox" class="chk-disparo-numero-bate-papo" data-id="${n.id}" ${n.bate_papo_fallback ? 'checked' : ''} style="accent-color:var(--green)">
                        Bate Papo pela API
                    </label>
                </div>
            `;
        }
        const statusInfo = DISPARO_NUMERO_STATUS_LABEL[n.status] || DISPARO_NUMERO_STATUS_LABEL.dormant;
        const podeConectar = n.status === 'dormant' || n.status === 'disconnected';
        const mostrarQr = n.status === 'qr' && n.qrDataUrl;
        const podeDesconectar = n.status === 'connected';
        return `
            <div class="disparo-numero-row" data-id="${n.id}" style="display:flex;align-items:center;gap:.7rem;padding:.6rem;background:rgba(255,255,255,0.03);border-radius:8px;flex-wrap:wrap">
                <div style="flex:1;min-width:140px">
                    <div style="font-size:.88rem;color:var(--text-1);font-weight:500">${n.nome}</div>
                    <div style="font-size:.75rem;color:${statusInfo.cor}">● ${statusInfo.texto}${n.numeroConectado ? ` (${n.numeroConectado})` : ''}</div>
                </div>
                ${podeConectar ? `<button type="button" class="btn-secondary btn-disparo-numero-conectar" data-id="${n.id}" data-nome="${n.nome}" style="padding:.4rem .7rem;font-size:.75rem">📲 Conectar</button>` : ''}
                ${mostrarQr ? `<button type="button" class="btn-secondary btn-disparo-numero-pairing" data-id="${n.id}" data-nome="${n.nome}" style="padding:.4rem .7rem;font-size:.75rem">🔢 Usar código (sem QR)</button>` : ''}
                ${podeDesconectar ? `<button type="button" class="btn-secondary btn-disparo-numero-desconectar" data-id="${n.id}" style="padding:.4rem .7rem;font-size:.75rem">⏸️ Desconectar</button>` : ''}
                <button type="button" class="btn-danger btn-disparo-numero-remover" data-id="${n.id}" data-nome="${n.nome}" style="padding:.4rem .6rem;font-size:.75rem" title="Remover de vez">🗑️</button>
                ${mostrarQr ? `
                <div style="width:100%;display:flex;flex-direction:column;align-items:center;gap:.4rem;padding:.8rem;background:rgba(0,0,0,0.2);border-radius:8px">
                    <div style="font-size:.8rem;color:var(--text-2)">📲 Escaneie com o WhatsApp (Aparelhos conectados)</div>
                    <img src="${n.qrDataUrl}" alt="QR Code" style="max-width:220px;width:100%">
                </div>` : ''}
            </div>
        `;
    }).join('');
}

async function loadDisparoNumeros() {
    if (!disparoNumerosLista) return;
    try {
        const res = await fetch('/api/disparo-numeros');
        disparoNumerosCache = await res.json();
        renderDisparoNumerosLista();
        renderDisparoRoteamentoLista();
    } catch (e) {
        console.error('Erro ao carregar números de envio', e);
    }
}

async function loadDisparoRoteamento() {
    if (!disparoRoteamentoLista) return;
    try {
        // Roteamento agora é por Automação (id), não por categoria fixa —
        // busca a lista de Automações de verdade toda vez, pra refletir
        // automações novas sem precisar mexer em código (pedido do usuário).
        const [resRot, resAuto, resMsgs] = await Promise.all([
            fetch('/api/disparo-roteamento'),
            fetch('/api/automacoes'),
            fetch('/api/mensagens-personalizadas'),
        ]);
        disparoRoteamentoCache = await resRot.json();
        disparoRoteamentoAutomacoesCache = await resAuto.json();
        roteamentoMensagensCache = await resMsgs.json();
        renderDisparoRoteamentoLista();
        loadCustosEnvio();
        loadContadorEnvios();
    } catch (e) {
        console.error('Erro ao carregar roteamento de disparo', e);
    }
}

// Custo da linha no período escolhido (0 sem dado) e ordenação pedida pelo
// usuário: maior gasto em cima, empate (inclusive zero) em ordem alfabética.
function custoDaLinha(tipo, id) {
    const v = tipo === 'gympulse' ? custosEnvioDados?.gympulse : custosEnvioDados?.[tipo]?.[id];
    return Number(v?.custo) || 0;
}
function ordenarPorCustoENome(lista, custoDe, nomeDe) {
    return [...lista].sort((a, b) => (custoDe(b) - custoDe(a)) || String(nomeDe(a)).localeCompare(String(nomeDe(b)), 'pt-BR', { sensitivity: 'base' }));
}

// Sem número marcado a automação sai pelo Principal; com ele desligado
// (pareamento via QR desativado), nada é enviado — avisa na linha.
function chipSemRota(selecionados) {
    if (selecionados.length > 0 || currentBadgeState !== 'desativado') return '';
    return ' <span class="dash-chip-alerta" title="Nenhum número marcado: sairia pelo número Principal, que está desligado. Marque a API Oficial ou a Coexistência.">⚠️ sem rota</span>';
}

function renderDisparoRoteamentoLista() {
    renderRoteamentoMensagensLista();
    if (!disparoRoteamentoLista) return;
    if (disparoNumerosCache.length === 0) {
        disparoRoteamentoLista.innerHTML = '<p style="color:var(--text-3);font-size:.82rem;text-align:center;padding:1rem">Cadastre pelo menos um número de envio pra configurar o roteamento.</p>';
        return;
    }
    if (disparoRoteamentoAutomacoesCache.length === 0) {
        disparoRoteamentoLista.innerHTML = '<p style="color:var(--text-3);font-size:.82rem;text-align:center;padding:1rem">Nenhuma automação criada ainda — crie uma em "Automação" pra configurar o roteamento dela aqui.</p>';
        return;
    }
    // Gympulse entra na ordenação como mais uma automação.
    const itensAutomacao = [...disparoRoteamentoAutomacoesCache, { id: 'gympulse', nome: 'Gympulse' }];
    const ordenadas = ordenarPorCustoENome(itensAutomacao, a => custoDaLinha(a.id === 'gympulse' ? 'gympulse' : 'automacoes', a.id), a => a.nome);
    disparoRoteamentoLista.innerHTML = ordenadas.map(a => {
        if (a.id === 'gympulse') return linhaGympulseRoteamento();
        const chave = String(a.id);
        const selecionados = disparoRoteamentoCache[chave] || [];
        return `
            <div class="disparo-roteamento-row" data-campanha="${chave}" style="display:flex;align-items:center;gap:.8rem;flex-wrap:wrap;padding:.5rem 0;border-bottom:1px solid rgba(255,255,255,0.05)">
                <span style="min-width:220px;font-size:.85rem;color:var(--text-1)">
                    <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${a.etiqueta_cor || 'var(--text-3)'};margin-right:.4rem"></span>
                    ${a.nome}${!a.ativo ? ' <span style="color:var(--text-3);font-size:.72rem">(pausada)</span>' : ''}${chipSemRota(selecionados)}
                </span>
                <div style="display:flex;gap:.8rem;flex-wrap:wrap">
                    ${disparoNumerosCache.map(n => `
                        <label style="display:flex;align-items:center;gap:.3rem;cursor:pointer;font-size:.8rem;color:var(--text-2)">
                            <input type="checkbox" class="disparo-roteamento-check" data-campanha="${chave}" data-numero-id="${n.id}" ${selecionados.includes(n.id) ? 'checked' : ''} style="accent-color:var(--green)">
                            ${n.nome}
                        </label>
                    `).join('')}
                    <label title="Tenta primeiro o número do celular da recepção (Coexistência); se falhar ou o template ainda não estiver aprovado nele, manda sozinho pela API Oficial" style="display:flex;align-items:center;gap:.3rem;cursor:pointer;font-size:.8rem;color:var(--text-2)">
                        <input type="checkbox" class="disparo-roteamento-check" data-campanha="${chave}" data-numero-id="-1" ${selecionados.includes(-1) ? 'checked' : ''} style="accent-color:var(--green)">
                        WhatsApp Coexistência (celular)
                    </label>
                </div>
                ${htmlContadorEnvios(chave)}
                ${celulaCustoEnvio('automacoes', a.id)}
            </div>
        `;
    }).join('');
}

// Gympulse como mais uma "automação" da lista: API Oficial / Coexistência
// (chave 'gympulse' no roteamento), liga/desliga das mensagens e o custo.
function linhaGympulseRoteamento() {
    const selecionados = disparoRoteamentoCache.gympulse || [];
    const numerosApi = disparoNumerosCache.filter(n => n.tipo === 'cloud_api');
    return `
        <div class="disparo-roteamento-row" data-campanha="gympulse" style="display:flex;align-items:center;gap:.8rem;flex-wrap:wrap;padding:.5rem 0;border-bottom:1px solid rgba(255,255,255,0.05)">
            <span style="min-width:220px;font-size:.85rem;color:var(--text-1)" title="Resumo de treino (diário/semanal), ranking e mensagens de engajamento. Nenhum número marcado = manda direto pelo número principal.">
                <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--green);margin-right:.4rem"></span>
                🏋️ Gympulse
            </span>
            <div style="display:flex;gap:.8rem;flex-wrap:wrap">
                ${numerosApi.map(n => `
                    <label style="display:flex;align-items:center;gap:.3rem;cursor:pointer;font-size:.8rem;color:var(--text-2)">
                        <input type="checkbox" class="disparo-roteamento-check" data-campanha="gympulse" data-numero-id="${n.id}" ${selecionados.includes(n.id) ? 'checked' : ''} style="accent-color:var(--green)">
                        ${n.nome}
                    </label>
                `).join('')}
                <label title="Tenta primeiro o número do celular da recepção (Coexistência); se falhar, manda pela API Oficial" style="display:flex;align-items:center;gap:.3rem;cursor:pointer;font-size:.8rem;color:var(--text-2)">
                    <input type="checkbox" class="disparo-roteamento-check" data-campanha="gympulse" data-numero-id="-1" ${selecionados.includes(-1) ? 'checked' : ''} style="accent-color:var(--green)">
                    WhatsApp Coexistência (celular)
                </label>
            </div>
            <div style="display:flex;align-items:center;gap:.4rem">
                <span id="gympulse-ativa-rotulo" style="font-size:.75rem;font-weight:600;color:${gympulseAtiva ? 'var(--green)' : 'var(--text-3)'}">${gympulseAtiva ? 'Ativadas' : 'Desativadas'}</span>
                <button type="button" class="toggle-btn ${gympulseAtiva ? 'on' : 'off'}" id="btn-gympulse-ativa" title="Liga/desliga as mensagens do Gympulse pros alunos (desligado = recebe do Gympulse e não envia nada)" aria-label="Ligar ou desligar as mensagens do Gympulse"></button>
            </div>
            ${htmlContadorEnvios('gympulse')}
            ${celulaCustoEnvio('gympulse', null)}
        </div>
    `;
}

// Mensagens Personalizadas: só a API Oficial e a Coexistência (os números do
// pool de Disparo não entram — no Bate Papo eles nem respondem contato).
// Chave "msg:<id>" na mesma tabela de roteamento das automações.
function renderRoteamentoMensagensLista() {
    if (!roteamentoMensagensLista) return;
    const numerosApi = disparoNumerosCache.filter(n => n.tipo === 'cloud_api');
    if (roteamentoMensagensCache.length === 0) {
        roteamentoMensagensLista.innerHTML = '<p style="color:var(--text-3);font-size:.82rem;text-align:center;padding:1rem">Nenhuma Mensagem Personalizada criada ainda.</p>';
        return;
    }
    roteamentoMensagensLista.innerHTML = ordenarPorCustoENome(roteamentoMensagensCache, m => custoDaLinha('mensagens', m.id), m => m.nome).map(m => {
        const chave = `msg:${m.id}`;
        const selecionados = disparoRoteamentoCache[chave] || [];
        let temTemplate = false;
        try { temTemplate = !!JSON.parse(m.template_whatsapp || 'null')?.nome; } catch (_) { }
        return `
            <div class="disparo-roteamento-row" data-campanha="${chave}" style="display:flex;align-items:center;gap:.8rem;flex-wrap:wrap;padding:.5rem 0;border-bottom:1px solid rgba(255,255,255,0.05)">
                <span style="min-width:220px;font-size:.85rem;color:var(--text-1)">
                    ${String(m.nome || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}${!m.ativo ? ' <span style="color:var(--text-3);font-size:.72rem">(desativada)</span>' : ''}${temTemplate ? '' : ' <span style="color:var(--amber);font-size:.72rem" title="Sem modelo aprovado pela Meta: pela API só sai como texto livre, que não chega pra contato fora da janela de 24h">(sem modelo)</span>'}
                </span>
                <div style="display:flex;gap:.8rem;flex-wrap:wrap">
                    ${numerosApi.map(n => `
                        <label style="display:flex;align-items:center;gap:.3rem;cursor:pointer;font-size:.8rem;color:var(--text-2)">
                            <input type="checkbox" class="disparo-roteamento-check" data-campanha="${chave}" data-numero-id="${n.id}" ${selecionados.includes(n.id) ? 'checked' : ''} style="accent-color:var(--green)">
                            ${n.nome}
                        </label>
                    `).join('')}
                    <label title="Tenta primeiro o número do celular da recepção (Coexistência); se falhar ou o modelo ainda não estiver aprovado nele, manda sozinho pela API Oficial" style="display:flex;align-items:center;gap:.3rem;cursor:pointer;font-size:.8rem;color:var(--text-2)">
                        <input type="checkbox" class="disparo-roteamento-check" data-campanha="${chave}" data-numero-id="-1" ${selecionados.includes(-1) ? 'checked' : ''} style="accent-color:var(--green)">
                        WhatsApp Coexistência (celular)
                    </label>
                </div>
                ${htmlContadorEnvios(chave)}
                ${celulaCustoEnvio('mensagens', m.id)}
            </div>
        `;
    }).join('');
}

roteamentoMensagensLista?.addEventListener('change', async (e) => {
    const check = e.target.closest('.disparo-roteamento-check');
    if (!check) return;
    const campanha = check.dataset.campanha;
    const row = check.closest('.disparo-roteamento-row');
    const idsMarcados = [...row.querySelectorAll('.disparo-roteamento-check:checked')].map(c => Number(c.dataset.numeroId));
    disparoRoteamentoCache[campanha] = idsMarcados;
    try {
        const res = await fetch(`/api/disparo-roteamento/${encodeURIComponent(campanha)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ numeros_ids: idsMarcados }),
        });
        if (!res.ok) throw new Error('Falha ao salvar');
    } catch (err) {
        showToast('Erro', 'Não foi possível salvar o roteamento.', 'error');
    }
});

disparoRoteamentoLista?.addEventListener('change', async (e) => {
    const check = e.target.closest('.disparo-roteamento-check');
    if (!check) return;
    const campanha = check.dataset.campanha;
    const row = check.closest('.disparo-roteamento-row');
    const idsMarcados = [...row.querySelectorAll('.disparo-roteamento-check:checked')].map(c => Number(c.dataset.numeroId));
    disparoRoteamentoCache[campanha] = idsMarcados;
    try {
        await fetch(`/api/disparo-roteamento/${campanha}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ numeros_ids: idsMarcados }),
        });
    } catch (err) {
        showToast('Erro', 'Não foi possível salvar o roteamento.', 'error');
    }
});

// =====================================
// ALERTA DE GASTOS — limites diário/semanal/mensal e o menu piscando
// =====================================
const navPainelControle = document.querySelector('.nav-btn[data-target="dashboard-section"]');
const alertaGastosStatus = document.getElementById('alerta-gastos-status');
const btnAlertaGastosSalvar = document.getElementById('btn-alerta-gastos-salvar');
const ROTULO_PERIODO_ALERTA = { dia: 'Hoje', semana: 'Últimos 7 dias', mes: 'Últimos 30 dias' };

function formatarMoedaAlerta(valor, moeda) {
    try { return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: moeda || 'USD' }).format(valor || 0); }
    catch (_) { return `${moeda} ${(valor || 0).toFixed(2)}`; }
}

function aplicarAlertaGastos(status, preencherCampos = false) {
    navPainelControle?.classList.toggle('alerta-gasto', !!status?.estourado);
    if (navPainelControle) navPainelControle.title = status?.estourado ? 'Painel de Controle — LIMITE DE GASTO ATINGIDO' : 'Painel de Controle';
    document.querySelectorAll('.alerta-gastos-moeda').forEach(el => { el.textContent = status?.moeda || 'USD'; });
    if (!status?.periodos) return;
    if (preencherCampos) {
        for (const p of ['dia', 'semana', 'mes']) {
            const input = document.getElementById(`alerta-gasto-${p}`);
            if (input) input.value = status.periodos[p]?.limite ?? '';
        }
    }
    if (!alertaGastosStatus) return;
    // Horário da última resposta da Meta (o mais antigo dos períodos) — mostra que o card anda sozinho.
    const consultas = ['dia', 'semana', 'mes'].map(p => status.periodos[p]?.consultado_em).filter(Boolean);
    const rodapeConsulta = consultas.length
        ? `<div class="dash-mini" style="text-align:right" title="Atualiza sozinho, sem precisar recarregar a página">Meta consultada às ${new Date(Math.min(...consultas)).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</div>`
        : '';
    alertaGastosStatus.innerHTML = ['dia', 'semana', 'mes'].map(p => {
        const s = status.periodos[p] || {};
        const rotulo = ROTULO_PERIODO_ALERTA[p];
        if (!s.limite) return `<div class="dash-gasto"><div class="dash-gasto-topo"><span>${rotulo}</span><span class="dash-mini">sem limite</span></div></div>`;
        if (s.erro) return `<div class="dash-gasto"><div class="dash-gasto-topo"><span>${rotulo}</span><span style="color:var(--red)" title="${String(s.erro).replace(/"/g, '&quot;').replace(/</g, '&lt;')}">erro ao consultar</span></div></div>`;
        const pct = Math.round((s.gasto / s.limite) * 100);
        const cor = s.atingido ? '#ff2d55' : (pct >= 80 ? 'var(--amber)' : 'var(--green)');
        let aviso = s.atingido
            ? `<span style="color:${p === 'dia' ? '#ff2d55' : 'var(--amber)'};font-weight:700">${p === 'dia' ? '🚨 limite diário atingido' : 'limite atingido'} · ${pct}%</span>`
            : `${pct}% do limite`;
        if (s.fonte === 'modelos') aviso += ' · <span title="O total da conta não veio da Meta nessa consulta: o valor soma só os modelos ligados a mensagens do BotPro e pode estar abaixo do real.">parcial</span>';
        if (s.desatualizado && s.atualizado_em) aviso += ` · <span style="color:var(--amber)" title="A Meta não respondeu na última consulta">valor das ${new Date(s.atualizado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>`;
        return `
            <div class="dash-gasto">
                <div class="dash-gasto-topo">
                    <span>${rotulo}</span>
                    <span><strong style="color:${cor}">${formatarMoedaAlerta(s.gasto, status.moeda)}</strong> <span class="dash-mini">de ${formatarMoedaAlerta(s.limite, status.moeda)}</span></span>
                </div>
                <div class="progress-bar-track"><div class="progress-bar-fill" style="width:${Math.min(100, pct)}%;background:${cor}"></div></div>
                <div class="dash-mini">${aviso}</div>
            </div>
        `;
    }).join('') + rodapeConsulta;
}

let verificandoAlertaGastos = false;
async function verificarAlertaGastos(preencherCampos = false) {
    // Uma consulta por vez: se o servidor ainda estiver esperando a Meta, não empilha outra.
    if (verificandoAlertaGastos) return;
    verificandoAlertaGastos = true;
    try {
        const res = await fetch('/api/alerta-gastos');
        if (!res.ok) return;
        aplicarAlertaGastos(await res.json(), preencherCampos);
    } catch (_) { /* sem rede agora: tenta na próxima rodada */ }
    finally { verificandoAlertaGastos = false; }
}

btnAlertaGastosSalvar?.addEventListener('click', async () => {
    const corpo = {};
    for (const p of ['dia', 'semana', 'mes']) corpo[p] = document.getElementById(`alerta-gasto-${p}`)?.value || '';
    btnAlertaGastosSalvar.disabled = true;
    try {
        const res = await fetch('/api/alerta-gastos', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
        const status = await res.json();
        if (!res.ok) throw new Error(status.error || 'Falha ao salvar');
        aplicarAlertaGastos(status, true);
        showToast('Alerta de Gastos', status.estourado ? 'Limites salvos — o limite diário já foi atingido!' : 'Limites salvos.', status.estourado ? 'error' : 'success', 4000);
    } catch (e) {
        showToast('Erro', 'Não foi possível salvar os limites.', 'error');
    } finally {
        btnAlertaGastosSalvar.disabled = false;
    }
});

// Confere ao abrir o painel e a cada 1 min, em qualquer tela (o servidor responde do cache:
// 3 min pra "Hoje", 10 min pra semana/mês). Aba em segundo plano não consulta; ao voltar pra
// ela confere na hora, em vez de mostrar o valor de quando saiu.
verificarAlertaGastos(true);
setInterval(() => { if (!document.hidden) verificarAlertaGastos(false); }, 60 * 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) verificarAlertaGastos(false); });

// =====================================
// GYMPULSE — liga/desliga geral das mensagens (botão no fim do card de Roteamento)
// =====================================
let gympulseAtiva = true;

// O botão fica na linha "Gympulse" da lista de Roteamento (recriada a cada render).
function renderGympulseAtiva() {
    const btnGympulseAtiva = document.getElementById('btn-gympulse-ativa');
    const gympulseAtivaRotulo = document.getElementById('gympulse-ativa-rotulo');
    if (btnGympulseAtiva) btnGympulseAtiva.className = `toggle-btn ${gympulseAtiva ? 'on' : 'off'}`;
    if (gympulseAtivaRotulo) {
        gympulseAtivaRotulo.textContent = gympulseAtiva ? 'Ativadas' : 'Desativadas';
        gympulseAtivaRotulo.style.color = gympulseAtiva ? 'var(--green)' : 'var(--text-3)';
    }
}

async function loadGympulseAtiva() {
    try {
        const res = await fetch('/api/gympulse/ativa');
        gympulseAtiva = (await res.json()).ativa !== false;
        renderGympulseAtiva();
    } catch (e) {
        console.error('Erro ao carregar liga/desliga do Gympulse', e);
    }
}

disparoRoteamentoLista?.addEventListener('click', async (e) => {
    if (!e.target.closest('#btn-gympulse-ativa')) return;
    const ativar = !gympulseAtiva;
    if (!ativar && !confirm('Desativar as mensagens do Gympulse? Os alunos param de receber resumo de treino, ranking e mensagens de engajamento até ativar de novo.')) return;
    try {
        const res = await fetch('/api/gympulse/ativa', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ativa: ativar }),
        });
        if (!res.ok) throw new Error('Falha ao salvar');
        gympulseAtiva = !!(await res.json()).ativa;
        renderGympulseAtiva();
        showToast('Gympulse', gympulseAtiva ? 'Mensagens ativadas' : 'Mensagens desativadas', 'success', 2500);
    } catch (e) {
        showToast('Erro', 'Não foi possível salvar', 'error');
    }
});

// =====================================
// GYMPULSE — liga/desliga a tentativa pela WhatsApp Business API
// =====================================
const gympulseUsaWhatsappCloudCheckbox = document.getElementById('gympulse-usa-whatsapp-cloud');

async function loadGympulseUsaWhatsappCloud() {
    if (!gympulseUsaWhatsappCloudCheckbox) return;
    try {
        const res = await fetch('/api/configuracoes');
        const config = await res.json();
        // Ausente = liga por padrão (mesmo comportamento de sempre, sem regressão).
        gympulseUsaWhatsappCloudCheckbox.checked = config.gympulse_usa_whatsapp_cloud !== 'false';
    } catch (e) {
        console.error('Erro ao carregar preferência do Gympulse', e);
    }
}

gympulseUsaWhatsappCloudCheckbox?.addEventListener('change', async () => {
    try {
        await fetch('/api/configuracoes', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ gympulse_usa_whatsapp_cloud: gympulseUsaWhatsappCloudCheckbox.checked ? 'true' : 'false' }),
        });
        showToast(
            gympulseUsaWhatsappCloudCheckbox.checked ? 'Ligado' : 'Desligado',
            gympulseUsaWhatsappCloudCheckbox.checked
                ? 'Gympulse volta a tentar a WhatsApp Business API primeiro.'
                : 'Gympulse passa a mandar direto pelo número principal.',
            'success', 3500
        );
    } catch (err) {
        showToast('Erro', 'Não foi possível salvar essa preferência.', 'error');
    }
});

btnDisparoNumeroAdicionar?.addEventListener('click', async () => {
    const nome = (disparoNumeroNomeInput?.value || '').trim();
    if (!nome) { showToast('Erro', 'Digite um nome pro número.', 'error'); return; }
    try {
        const res = await fetch('/api/disparo-numeros', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nome }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao adicionar número');
        if (disparoNumeroNomeInput) disparoNumeroNomeInput.value = '';
        await loadDisparoNumeros();
        showToast('Número adicionado!', 'Clique em "Conectar" pra escanear o QR Code.', 'success');
    } catch (e) {
        showToast('Erro', e.message, 'error');
    }
});

function abrirModalDisparoNumeroQr(id, nome, qrDataUrlExistente = null) {
    if (disparoNumeroQrIdInput) disparoNumeroQrIdInput.value = id;
    if (disparoNumeroQrTitulo) disparoNumeroQrTitulo.textContent = `📲 Conectar — ${nome}`;
    if (disparoNumeroQrImagem) {
        disparoNumeroQrImagem.innerHTML = qrDataUrlExistente
            ? `<img src="${qrDataUrlExistente}" alt="QR Code" style="max-width:220px">`
            : '<span style="color:var(--text-3);font-size:.85rem">⏳ Gerando QR Code...</span>';
    }
    if (disparoNumeroPairingResultado) disparoNumeroPairingResultado.textContent = '';
    if (disparoNumeroPairingTelefone) disparoNumeroPairingTelefone.value = '';
    modalDisparoNumeroQr?.classList.add('open');
}

document.getElementById('modal-disparo-numero-qr-fechar')?.addEventListener('click', () => modalDisparoNumeroQr?.classList.remove('open'));
modalDisparoNumeroQr?.addEventListener('click', (e) => { if (e.target === modalDisparoNumeroQr) modalDisparoNumeroQr.classList.remove('open'); });

disparoNumerosLista?.addEventListener('click', async (e) => {
    const btnConectar = e.target.closest('.btn-disparo-numero-conectar');
    const btnPairing = e.target.closest('.btn-disparo-numero-pairing');
    const btnDesconectar = e.target.closest('.btn-disparo-numero-desconectar');
    const btnRemover = e.target.closest('.btn-disparo-numero-remover');

    if (btnConectar) {
        const id = btnConectar.dataset.id;
        abrirModalDisparoNumeroQr(id, btnConectar.dataset.nome);
        try { await fetch(`/api/disparo-numeros/${id}/conectar`, { method: 'POST' }); }
        catch (err) { showToast('Erro', 'Não foi possível iniciar a conexão.', 'error'); }
        return;
    }
    if (btnPairing) {
        // QR já aparece direto na linha — esse botão é só a alternativa de
        // código manual (sem precisar escanear), pra quem não consegue usar
        // a câmera nesse momento.
        const id = btnPairing.dataset.id;
        const entry = disparoNumerosCache.find(n => n.id == id);
        abrirModalDisparoNumeroQr(id, btnPairing.dataset.nome, entry?.qrDataUrl);
        return;
    }
    if (btnDesconectar) {
        const id = btnDesconectar.dataset.id;
        try {
            await fetch(`/api/disparo-numeros/${id}/desconectar`, { method: 'POST' });
            showToast('Número desconectado', '', 'info', 3000);
            await loadDisparoNumeros();
        } catch (err) {
            showToast('Erro', 'Não foi possível desconectar.', 'error');
        }
        return;
    }
    if (btnRemover) {
        const id = btnRemover.dataset.id;
        const nome = btnRemover.dataset.nome;
        if (!confirm(`Remover o número "${nome}" de vez? Vai precisar escanear o QR de novo se você quiser adicioná-lo outra vez.`)) return;
        try {
            await fetch(`/api/disparo-numeros/${id}`, { method: 'DELETE' });
            await loadDisparoNumeros();
            showToast('Número removido', '', 'info', 3000);
        } catch (err) {
            showToast('Erro', 'Não foi possível remover o número.', 'error');
        }
    }
});

disparoNumerosLista?.addEventListener('change', async (e) => {
    const chk = e.target.closest('.chk-disparo-numero-bate-papo');
    if (!chk) return;
    const id = chk.dataset.id;
    const habilitado = chk.checked;
    chk.disabled = true;
    try {
        const res = await fetch(`/api/disparo-numeros/${id}/bate-papo-fallback`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ habilitado }),
        });
        if (!res.ok) throw new Error();
        const item = disparoNumerosCache.find(n => n.id == id);
        if (item) item.bate_papo_fallback = habilitado;
        showToast(
            habilitado ? 'Ligado' : 'Desligado',
            habilitado
                ? 'Se o número Principal cair, o Bate Papo passa a usar a API Oficial.'
                : 'O Bate Papo volta a exigir o número Principal conectado.',
            'success', 3500
        );
    } catch (err) {
        chk.checked = !habilitado;
        showToast('Erro', 'Não foi possível salvar essa opção.', 'error');
    } finally {
        chk.disabled = false;
    }
});

btnDisparoNumeroPairing?.addEventListener('click', async () => {
    const id = disparoNumeroQrIdInput?.value;
    const telefone = (disparoNumeroPairingTelefone?.value || '').trim();
    if (!telefone) { showToast('Erro', 'Informe o número com DDD.', 'error'); return; }
    try {
        const res = await fetch(`/api/disparo-numeros/${id}/pairing-code`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ telefone }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao gerar código');
        if (disparoNumeroPairingResultado) disparoNumeroPairingResultado.textContent = data.code;
    } catch (e) {
        showToast('Erro', e.message, 'error');
    }
});

socket.on('pool_qr', ({ dbId, qrDataUrl }) => {
    const entry = disparoNumerosCache.find(n => n.id === dbId);
    if (entry) { entry.status = 'qr'; entry.qrDataUrl = qrDataUrl; renderDisparoNumerosLista(); }
    if (disparoNumeroQrIdInput?.value == dbId && disparoNumeroQrImagem) {
        disparoNumeroQrImagem.innerHTML = `<img src="${qrDataUrl}" alt="QR Code" style="max-width:220px">`;
    }
});

socket.on('pool_ready', ({ dbId, numero }) => {
    const entry = disparoNumerosCache.find(n => n.id === dbId);
    if (entry) { entry.status = 'connected'; entry.numeroConectado = numero; renderDisparoNumerosLista(); }
    if (disparoNumeroQrIdInput?.value == dbId) {
        modalDisparoNumeroQr?.classList.remove('open');
        showToast('Número conectado!', numero ? `WhatsApp ${numero} pronto pra disparar.` : '', 'success');
    }
});

socket.on('pool_disconnected', ({ dbId }) => {
    const entry = disparoNumerosCache.find(n => n.id === dbId);
    if (entry) { entry.status = 'disconnected'; renderDisparoNumerosLista(); }
});

socket.on('pool_list_updated', () => loadDisparoNumeros());

// Limpa só números/mensagem/mídia — usado tanto depois que um disparo
// termina quanto logo que um novo é enfileirado (ver btnDisparar), pra não
// deixar o campo com o texto de uma lista que já foi capturada.
function limparCamposFormularioDisparo() {
    const broadcastNumerosEl = document.getElementById('broadcast-numeros');
    if (broadcastNumerosEl) broadcastNumerosEl.value = '';
    if (broadcastMensagem) broadcastMensagem.value = '';
    if (broadcastMensagemSelect) broadcastMensagemSelect.value = '';
    if (broadcastMensagemAviso) broadcastMensagemAviso.style.display = 'none';
    if (broadcastFile) broadcastFile.value = '';
    if (broadcastFileName) broadcastFileName.textContent = '';
    broadcastUpload?.classList.remove('has-file');
}

// Limpa números/mensagem/mídia depois de um disparo concluir — sem isso, a
// lista e o texto do disparo anterior ficavam ali, e era fácil clicar
// "Iniciar Disparo" de novo sem querer reenviar pra mesma lista. Intervalo
// entre envios (velocidade) NÃO reseta — é preferência do usuário, não
// conteúdo do disparo em si.
function resetarFormularioDisparo() {
    limparCamposFormularioDisparo();
    // Limpa também a seleção da Lista de Contatos — sem isso, contatos
    // marcados pra um disparo continuavam "selecionados" por baixo dos panos
    // (mesmo já fora da busca atual) e entravam de novo, somados aos novos,
    // na próxima vez que "Usar selecionados no disparo" fosse clicado.
    contatosSelecionados.clear();
    renderContatos();
    filtroDisparoDetalheAtivo = null;
    progressStatClicaveis.forEach(el => el.classList.remove('active'));
    if (disparoDetalheLista) { disparoDetalheLista.classList.add('hidden'); disparoDetalheLista.innerHTML = ''; }
}

function updateProgressUI(p) {
    if (!progTotal) return;
    progTotal.textContent = p.total;
    progSent.textContent  = p.sent;
    progFailed.textContent = p.failed;
    if (progRemaining) progRemaining.textContent = Math.max(0, p.total - p.sent - p.failed);
    const pct = p.total > 0 ? Math.round(((p.sent + p.failed) / p.total) * 100) : 0;
    progPercent.textContent = `${pct}%`;
    progBar.style.width = `${pct}%`;
    if (progDescricao) {
        if (p.running && p.descricao) {
            progDescricao.textContent = `💬 ${p.descricao}`;
            progDescricao.classList.remove('hidden');
        } else {
            progDescricao.classList.add('hidden');
        }
    }
    if (p.running) {
        broadcastStatusMsg.textContent = p.paused
            ? `⏸ Pausado — ${p.sent + p.failed}/${p.total}`
            : `🚀 Disparando... ${p.sent + p.failed}/${p.total}`;
        broadcastStatusMsg.style.color = p.paused ? 'var(--amber)' : 'var(--green)';
        // "Iniciar Disparo" continua visível (e vira "Enfileirar") mesmo com
        // um disparo rodando — clicar nele agora entra na fila em vez de
        // travar/recusar, e começa sozinho quando este terminar.
        if (btnDisparar) btnDisparar.textContent = '➕ Enfileirar Novo Disparo';
        if (btnParar)    btnParar.style.display = 'inline-flex';
        disparoPausarWrap?.classList.remove('hidden');
        if (btnPausarDisparo) btnPausarDisparo.textContent = p.paused ? '▶️ Retomar' : '⏸ Pausar';
    } else {
        disparoPausarWrap?.classList.add('hidden');
    }
    // Se o painel de detalhe já está aberto, atualiza a lista junto — assim
    // dá pra acompanhar quem foi entrando em Enviados/Falhas em tempo real,
    // sem precisar clicar de novo a cada mensagem enviada.
    if (filtroDisparoDetalheAtivo) renderDisparoDetalhe(filtroDisparoDetalheAtivo);
}

// Sincroniza os botões/status ao (re)entrar na tela — sem isso, um reload
// no meio de um disparo mostrava "Iniciar Disparo" (estado padrão do HTML)
// mesmo com um disparo de verdade rodando no servidor, só se corrigindo
// sozinho no próximo evento de progresso (que pode demorar minutos com
// velocidade "Muito Longo").
async function sincronizarEstadoDisparo() {
    try {
        const res = await fetch('/api/broadcast/status');
        const p = await res.json();
        if (p.running) {
            updateProgressUI(p);
        } else if (btnDisparar) {
            btnDisparar.textContent = '🚀 Iniciar Disparo';
        }
        if (disparoFilaStatus) {
            if (p.filaTamanho > 0) {
                disparoFilaStatus.textContent = `📋 ${p.filaTamanho} disparo${p.filaTamanho !== 1 ? 's' : ''} na fila — começa${p.filaTamanho !== 1 ? 'm' : ''} automaticamente assim que o atual terminar.`;
                disparoFilaStatus.classList.remove('hidden');
            } else {
                disparoFilaStatus.classList.add('hidden');
            }
        }
    } catch (e) {
        console.error('Erro ao sincronizar estado do disparo', e);
    }
}

// Início de um disparo — o primeiro clicado na hora, ou o próximo da fila
// começando sozinho assim que o anterior termina (ver iniciarBroadcast no
// backend). Reseta o painel de detalhe pra refletir a lista NOVA que
// começou a rodar, não a anterior.
socket.on('broadcast_started', () => {
    filtroDisparoDetalheAtivo = null;
    progressStatClicaveis.forEach(el => el.classList.remove('active'));
    if (disparoDetalheLista) { disparoDetalheLista.classList.add('hidden'); disparoDetalheLista.innerHTML = ''; }
});

socket.on('broadcast_fila_atualizada', ({ tamanho }) => {
    if (!disparoFilaStatus) return;
    if (tamanho > 0) {
        disparoFilaStatus.textContent = `📋 ${tamanho} disparo${tamanho !== 1 ? 's' : ''} na fila — começa${tamanho !== 1 ? 'm' : ''} automaticamente assim que o atual terminar.`;
        disparoFilaStatus.classList.remove('hidden');
    } else {
        disparoFilaStatus.classList.add('hidden');
    }
});

socket.on('broadcast_progress', updateProgressUI);

socket.on('broadcast_done', (p) => {
    broadcastStatusMsg.textContent = `✅ Concluído! ${p.sent} enviados, ${p.failed} falhas.`;
    broadcastStatusMsg.style.color = 'var(--green)';
    if (btnDisparar) { btnDisparar.style.display = 'inline-flex'; btnDisparar.textContent = '🚀 Iniciar Disparo'; }
    if (btnParar)    btnParar.style.display = 'none';
    disparoPausarWrap?.classList.add('hidden');
    showToast('Disparo Finalizado!', `${p.sent} enviados com sucesso.`, 'success', 6000);
    addActivity('🚀', `Disparo concluído: ${p.sent} msgs`, new Date().toLocaleString('pt-BR'));
    if (filtroDisparoDetalheAtivo) renderDisparoDetalhe(filtroDisparoDetalheAtivo);
    resetarFormularioDisparo();
    carregarDisparoExecucoesHoje();
});

// ---- Relatório detalhado (nome + telefone) do disparo mais recente —
// clicando em Total/Enviados/Falhas na tela, filtra a lista de acordo. ----
let filtroDisparoDetalheAtivo = null;

async function renderDisparoDetalhe(filtro) {
    if (!disparoDetalheLista) return;
    disparoDetalheLista.classList.remove('hidden');
    disparoDetalheLista.innerHTML = '<p style="color:var(--text-3);font-size:.78rem;text-align:center;padding:.5rem 0">Carregando...</p>';
    try {
        const res = await fetch(`/api/broadcast/detalhe?filtro=${filtro}`);
        const linhas = await res.json();
        disparoDetalheLista.innerHTML = linhas.length
            ? linhas.map(l => `
                <div style="display:flex;justify-content:space-between;gap:.6rem;font-size:.78rem;padding:.3rem 0;border-bottom:1px solid rgba(255,255,255,0.05)">
                    <span style="color:var(--text-1);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${l.nome || l.telefone}${l.nome ? ` <span style="color:var(--text-3)">· ${l.telefone}</span>` : ''}${l.numeroEnvio ? ` <span style="color:var(--text-3)">· via ${l.numeroEnvio}</span>` : ''}</span>
                    <span style="color:${l.sucesso ? 'var(--green)' : 'var(--red)'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;flex-shrink:0;margin-left:.6rem">${l.sucesso ? '✅ Enviado' : `❌ ${l.erro || 'Falhou'}`}</span>
                </div>
            `).join('')
            : '<p style="color:var(--text-3);font-size:.78rem;text-align:center;padding:.5rem 0">Nada por aqui ainda.</p>';
    } catch (e) {
        disparoDetalheLista.innerHTML = '<p style="color:var(--text-3);font-size:.78rem;text-align:center;padding:.5rem 0">Erro ao carregar detalhes.</p>';
    }
}

progressStatClicaveis.forEach(el => {
    el.addEventListener('click', () => {
        const filtro = el.dataset.filtro;
        if (filtroDisparoDetalheAtivo === filtro) {
            filtroDisparoDetalheAtivo = null;
            progressStatClicaveis.forEach(e => e.classList.remove('active'));
            disparoDetalheLista?.classList.add('hidden');
            return;
        }
        filtroDisparoDetalheAtivo = filtro;
        progressStatClicaveis.forEach(e => e.classList.toggle('active', e === el));
        renderDisparoDetalhe(filtro);
    });
});

// ---- Histórico de Disparos por dia — diferente do bloco acima (que só
// mostra a campanha mais recente), aqui consulta /api/broadcast/historico
// pra qualquer data escolhida, inclusive dias anteriores. ----
const disparoHistoricoData    = document.getElementById('disparo-historico-data');
const disparoHistoricoLista   = document.getElementById('disparo-historico-lista');
const disparoHistoricoResumo  = document.getElementById('disparo-historico-resumo');
const disparoHistoricoTotal   = document.getElementById('disparo-historico-total');
const disparoHistoricoSucesso = document.getElementById('disparo-historico-sucesso');
const disparoHistoricoFalhas  = document.getElementById('disparo-historico-falhas');
const btnDisparoHistoricoBuscar = document.getElementById('btn-disparo-historico-buscar');
const btnDisparoHistoricoReenviarTodos = document.getElementById('btn-disparo-historico-reenviar-todos');
const broadcastNumerosTextarea = document.getElementById('broadcast-numeros');

if (disparoHistoricoData && !disparoHistoricoData.value) {
    const hoje = new Date();
    const yyyy = hoje.getFullYear();
    const mm = String(hoje.getMonth() + 1).padStart(2, '0');
    const dd = String(hoje.getDate()).padStart(2, '0');
    disparoHistoricoData.value = `${yyyy}-${mm}-${dd}`;
}

// Guarda a última lista carregada — "Reenviar Todos" e o scroll-to-top usam
// isso, sem precisar buscar de novo no servidor.
let ultimoHistoricoDisparoItens = [];
// Guarda os tipos (grupos) do dia carregado — abrir/fechar um grupo só
// reaproveita e re-renderiza isso, sem precisar buscar de novo no servidor.
let ultimoHistoricoDisparoTipos = [];

// "Reenviar" não manda de novo sozinho — a tabela disparo_envios_log não guarda
// o texto/mídia originalmente enviado (só telefone e sucesso/erro), então não
// tem como replicar a mensagem automaticamente. Em vez disso, joga o(s)
// número(s) escolhido(s) no campo de Disparo pra você revisar a mensagem e
// clicar "Iniciar Disparo" normalmente — reaproveita a fila/throttle que já existe.
function reenviarNumerosNoFormulario(telefones) {
    if (!broadcastNumerosTextarea || !telefones.length) return;
    const existentes = broadcastNumerosTextarea.value.split('\n').map(n => n.trim()).filter(Boolean);
    const novos = telefones.filter(t => !existentes.includes(t));
    broadcastNumerosTextarea.value = [...existentes, ...novos].join('\n');
    document.querySelector('.disparo-config-grid')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    broadcastNumerosTextarea.focus();
    showToast('Número(s) prontos pra reenviar', 'Revise a mensagem e clique em "Iniciar Disparo".', 'info', 4000);
}

// Tipos com o "▼"/"▲" aberto agora (chave = tipoChave, ex: "disparo::Mensagem
// faltosos 2" ou "automacao::8") — Set em vez de um único valor pra permitir
// mais de um aberto ao mesmo tempo, mesmo padrão de outras listas expansíveis
// do painel.
const tiposDisparoAbertos = new Set();

function renderItemDisparoHistorico(l) {
    return `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:.6rem;font-size:.78rem;padding:.3rem 0;border-bottom:1px solid rgba(255,255,255,0.05)">
            <span style="color:var(--text-3);white-space:nowrap;flex-shrink:0">${new Date(l.enviadoEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
            <span style="color:var(--text-1);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-left:.6rem">
                ${l.nome || l.telefone}${l.nome ? ` <span style="color:var(--text-3)">· ${l.telefone}</span>` : ''}${l.numeroEnvio ? ` <span style="color:var(--text-3)">· via ${l.numeroEnvio}</span>` : ''}${l.detalhe ? ` <span style="color:var(--text-3)">· ${l.detalhe}</span>` : ''}
            </span>
            <span style="color:${l.sucesso ? 'var(--green)' : 'var(--red)'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;flex-shrink:0;margin-left:.6rem">${l.sucesso ? '✅ Enviado' : `❌ ${l.erro || 'Falhou'}`}</span>
            <button type="button" class="btn-secondary btn-disparo-historico-reenviar" data-telefone="${l.telefone}" style="padding:.2rem .5rem;font-size:.7rem;flex-shrink:0" title="Colocar esse número no campo de Disparo">🔁</button>
        </div>
    `;
}

function renderDisparoHistoricoTipos(tipos, itens) {
    if (!tipos.length) {
        disparoHistoricoLista.innerHTML = '<p style="color:var(--text-3);font-size:.78rem;text-align:center;padding:.5rem 0">Nenhum disparo nesse dia.</p>';
        return;
    }
    disparoHistoricoLista.innerHTML = tipos.map(tipo => {
        const aberto = tiposDisparoAbertos.has(tipo.tipoChave);
        const itensDoTipo = itens.filter(i => i.tipoChave === tipo.tipoChave);
        const horario = tipo.primeiroEnvio === tipo.ultimoEnvio
            ? new Date(tipo.ultimoEnvio).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
            : `${new Date(tipo.primeiroEnvio).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}–${new Date(tipo.ultimoEnvio).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
        return `
            <div>
                <button type="button" class="btn-secondary btn-disparo-historico-tipo" data-tipo="${tipo.tipoChave}" style="width:100%;display:flex;justify-content:space-between;align-items:center;gap:.6rem;font-size:.8rem;padding:.55rem .7rem;text-align:left">
                    <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${tipo.origem === 'automacao' ? 'Automação' : 'Disparo em massa'}">
                        ${aberto ? '▲' : '▼'} ${tipo.origem === 'automacao' ? '🤖' : '📣'} ${tipo.tipo || '<span style="color:var(--text-3)">(sem descrição)</span>'}
                        <span style="color:var(--text-3)"> · ${horario}</span>
                    </span>
                    <span style="color:var(--text-2);white-space:nowrap;flex-shrink:0">Total: ${tipo.total}</span>
                    <span style="color:var(--green);white-space:nowrap;flex-shrink:0">✅ ${tipo.enviados}</span>
                    ${tipo.falhas > 0 ? `<span style="color:var(--red);white-space:nowrap;flex-shrink:0">❌ ${tipo.falhas}</span>` : ''}
                </button>
                ${aberto ? `<div style="padding:.2rem .7rem .4rem 1.2rem">${itensDoTipo.map(renderItemDisparoHistorico).join('')}</div>` : ''}
            </div>
        `;
    }).join('');
}

async function carregarDisparoHistorico() {
    if (!disparoHistoricoLista || !disparoHistoricoData?.value) return;
    disparoHistoricoLista.innerHTML = '<p style="color:var(--text-3);font-size:.78rem;text-align:center;padding:.5rem 0">Carregando...</p>';
    disparoHistoricoResumo?.classList.add('hidden');
    tiposDisparoAbertos.clear();
    try {
        const res = await fetch(`/api/broadcast/historico?data=${disparoHistoricoData.value}`);
        const dados = await res.json();
        if (!res.ok) throw new Error(dados.error || 'Erro ao buscar histórico.');

        ultimoHistoricoDisparoItens = dados.itens;
        ultimoHistoricoDisparoTipos = dados.tipos;

        if (disparoHistoricoResumo) {
            disparoHistoricoResumo.classList.remove('hidden');
            disparoHistoricoTotal.textContent = dados.total;
            disparoHistoricoSucesso.textContent = dados.sucesso;
            disparoHistoricoFalhas.textContent = dados.falhas;
        }

        renderDisparoHistoricoTipos(dados.tipos, dados.itens);
    } catch (e) {
        disparoHistoricoLista.innerHTML = '<p style="color:var(--text-3);font-size:.78rem;text-align:center;padding:.5rem 0">Erro ao carregar histórico.</p>';
    }
}

// ---- Disparos de hoje — resumo por LISTA (não por contato, ver Histórico
// acima), dentro do próprio card de Progresso em Tempo Real. Sempre "hoje"
// (fuso America/Sao_Paulo) — zera sozinho a cada dia porque o backend já
// filtra por hoje, sem precisar limpar nada aqui. ----
async function carregarDisparoExecucoesHoje() {
    if (!disparoExecucoesHojeLista) return;
    try {
        const res = await fetch('/api/broadcast/execucoes-hoje');
        const execucoes = await res.json();
        disparoExecucoesHojeLista.innerHTML = execucoes.length
            ? execucoes.map(ex => `
                <div style="display:flex;justify-content:space-between;align-items:center;gap:.6rem;font-size:.78rem;padding:.4rem .1rem;border-bottom:1px solid rgba(255,255,255,0.05)">
                    <span style="color:var(--text-1);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                        ${ex.descricao || '<span style="color:var(--text-3)">(sem descrição)</span>'}
                        <span style="color:var(--text-3)"> · ${new Date(ex.concluido_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
                    </span>
                    <span style="color:var(--green);white-space:nowrap;flex-shrink:0">✅ ${ex.enviados}</span>
                    ${ex.falhas > 0 ? `<span style="color:var(--red);white-space:nowrap;flex-shrink:0">❌ ${ex.falhas}</span>` : ''}
                </div>
            `).join('')
            : '<p style="color:var(--text-3);font-size:.78rem;text-align:center;padding:.4rem 0">Nenhum disparo concluído hoje ainda.</p>';
    } catch (e) {
        disparoExecucoesHojeLista.innerHTML = '<p style="color:var(--text-3);font-size:.78rem;text-align:center;padding:.4rem 0">Erro ao carregar.</p>';
    }
}

btnDisparoHistoricoBuscar?.addEventListener('click', carregarDisparoHistorico);

disparoHistoricoLista?.addEventListener('click', (e) => {
    const btnTipo = e.target.closest('.btn-disparo-historico-tipo');
    if (btnTipo) {
        const chave = btnTipo.dataset.tipo;
        if (tiposDisparoAbertos.has(chave)) tiposDisparoAbertos.delete(chave);
        else tiposDisparoAbertos.add(chave);
        renderDisparoHistoricoTipos(ultimoHistoricoDisparoTipos, ultimoHistoricoDisparoItens);
        return;
    }
    const btn = e.target.closest('.btn-disparo-historico-reenviar');
    if (!btn) return;
    reenviarNumerosNoFormulario([btn.dataset.telefone]);
});

btnDisparoHistoricoReenviarTodos?.addEventListener('click', () => {
    reenviarNumerosNoFormulario(ultimoHistoricoDisparoItens.map(l => l.telefone));
});

const broadcastDelayModo   = document.getElementById('broadcast-delay-modo');
const broadcastDelayFixoGroup = document.getElementById('broadcast-delay-fixo-group');
const broadcastDelayAleatorioGroup = document.getElementById('broadcast-delay-aleatorio-group');

broadcastDelayModo?.addEventListener('change', () => {
    const aleatorio = broadcastDelayModo.value === 'aleatorio';
    if (broadcastDelayFixoGroup) broadcastDelayFixoGroup.style.display = aleatorio ? 'none' : 'block';
    if (broadcastDelayAleatorioGroup) broadcastDelayAleatorioGroup.style.display = aleatorio ? 'block' : 'none';
});

// Monta o FormData a partir do formulário de Disparo atual — usado tanto
// pelo envio imediato quanto pelo agendamento (mesma configuração, só muda
// pra qual endpoint vai e se leva data/horario junto).
function montarFormDataDisparo() {
    const numeros  = document.getElementById('broadcast-numeros')?.value;
    const mensagem = document.getElementById('broadcast-mensagem')?.value;
    if (!numeros?.trim())  { alert('Cole os números!'); return null; }
    if (!mensagem?.trim()) { alert('Digite a mensagem!'); return null; }
    const formData = new FormData();
    formData.append('numeros', numeros);
    formData.append('mensagem', mensagem);
    // Categoria da Mensagem Personalizada selecionada (se houver) — decide o
    // roteamento por número de envio configurado em "Roteamento por Campanha".
    const mensagemSelecionadaId = Number(broadcastMensagemSelect?.value);
    const mensagemSelecionada = mensagemSelecionadaId ? mensagensPersonalizadasParaDisparo.find(m => m.id === mensagemSelecionadaId) : null;
    if (mensagemSelecionada?.categoria) formData.append('categoria', mensagemSelecionada.categoria);
    // Mensagem tem um Template aprovado vinculado (Configurações → WhatsApp
    // Business API) — manda o id pro backend poder usar o template direto
    // via API Oficial em vez de texto livre (ver iniciarBroadcast).
    if (mensagemSelecionadaId) formData.append('mensagemId', mensagemSelecionadaId);
    // Nome da Mensagem Personalizada usada (se veio de lá) — vira a "descrição"
    // no Histórico de Disparos, já que o texto/mídia enviado não fica salvo lá.
    if (mensagemSelecionada?.nome) formData.append('descricao', mensagemSelecionada.nome);
    if (broadcastDelayModo?.value === 'aleatorio') {
        formData.append('delay_modo', 'aleatorio');
        formData.append('delay_velocidade', document.getElementById('broadcast-delay-velocidade')?.value || 'medio');
    } else {
        const delay_ms = (parseInt(document.getElementById('broadcast-delay')?.value) || 6) * 1000;
        formData.append('delay_modo', 'fixo');
        formData.append('delay_ms', delay_ms);
    }
    if (broadcastFile?.files[0]) formData.append('media', broadcastFile.files[0]);
    return formData;
}

btnDisparar?.addEventListener('click', async () => {
    const formData = montarFormDataDisparo();
    if (!formData) return;
    const res = await fetch('/api/broadcast/start', { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) { alert(data.error || 'Erro ao iniciar disparo.'); return; }

    // Já tinha um disparo rodando — este entrou na fila em vez de começar na
    // hora. Só limpa os campos (a lista já foi capturada pro backend) sem
    // mexer no painel de progresso/detalhe, que ainda é do disparo atual.
    if (data.queued) {
        limparCamposFormularioDisparo();
        showToast('Disparo enfileirado!', `Vai começar automaticamente assim que o disparo atual terminar (posição ${data.posicaoNaFila} na fila).`, 'success', 6000);
        return;
    }

    broadcastStatusMsg.textContent = `🚀 Iniciando disparo para ${data.total} números...`;
    broadcastStatusMsg.style.color = 'var(--green)';
    showToast('Disparo Iniciado!', `${data.total} números na fila`, 'success');
    filtroDisparoDetalheAtivo = null;
    progressStatClicaveis.forEach(el => el.classList.remove('active'));
    if (disparoDetalheLista) { disparoDetalheLista.classList.add('hidden'); disparoDetalheLista.innerHTML = ''; }
});

btnParar?.addEventListener('click', async () => {
    await fetch('/api/broadcast/stop', { method: 'POST' });
    broadcastStatusMsg.textContent = '⏹ Disparo interrompido.';
    broadcastStatusMsg.style.color = 'var(--amber)';
    if (btnDisparar) btnDisparar.style.display = 'inline-flex';
    if (btnParar)    btnParar.style.display = 'none';
    disparoPausarWrap?.classList.add('hidden');
});

btnPausarDisparo?.addEventListener('click', async () => {
    const pausando = btnPausarDisparo.textContent.includes('Pausar');
    const res = await fetch(`/api/broadcast/${pausando ? 'pause' : 'resume'}`, { method: 'POST' });
    if (!res.ok) { const d = await res.json(); alert(d.error || 'Erro ao pausar/retomar disparo.'); }
});

// =====================================
// AGENDAR DISPARO
// =====================================
const btnAgendarDisparo        = document.getElementById('btn-agendar-disparo');
const modalAgendarDisparo      = document.getElementById('modal-agendar-disparo-overlay');
const modalAgendarDisparoFechar = document.getElementById('modal-agendar-disparo-fechar');
const btnAgendarDisparoConfirmar = document.getElementById('btn-agendar-disparo-confirmar');
const agendarDisparoData       = document.getElementById('agendar-disparo-data');
const agendarDisparoHorario    = document.getElementById('agendar-disparo-horario');
const disparosAgendadosWrap    = document.getElementById('disparos-agendados-wrap');
const disparosAgendadosLista   = document.getElementById('disparos-agendados-lista');

btnAgendarDisparo?.addEventListener('click', () => {
    const numeros  = document.getElementById('broadcast-numeros')?.value;
    const mensagem = document.getElementById('broadcast-mensagem')?.value;
    if (!numeros?.trim())  { alert('Cole os números!'); return; }
    if (!mensagem?.trim()) { alert('Digite a mensagem!'); return; }
    const hoje = new Date();
    if (agendarDisparoData) agendarDisparoData.value = hoje.toISOString().slice(0, 10);
    if (agendarDisparoHorario) agendarDisparoHorario.value = '';
    modalAgendarDisparo?.classList.add('open');
});
modalAgendarDisparoFechar?.addEventListener('click', () => modalAgendarDisparo?.classList.remove('open'));

btnAgendarDisparoConfirmar?.addEventListener('click', async () => {
    if (!agendarDisparoData?.value || !agendarDisparoHorario?.value) {
        alert('Escolha data e horário.');
        return;
    }
    const formData = montarFormDataDisparo();
    if (!formData) return;
    formData.append('data', agendarDisparoData.value);
    formData.append('horario', agendarDisparoHorario.value);
    const res = await fetch('/api/broadcast/agendar', { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) { alert(data.error || 'Erro ao agendar disparo.'); return; }
    modalAgendarDisparo?.classList.remove('open');
    limparCamposFormularioDisparo();
    showToast('Disparo agendado!', `Vai começar sozinho em ${agendarDisparoData.value.split('-').reverse().join('/')} às ${agendarDisparoHorario.value}.`, 'success', 6000);
    loadDisparosAgendados();
});

function renderDisparosAgendados(lista) {
    if (!disparosAgendadosWrap || !disparosAgendadosLista) return;
    disparosAgendadosWrap.style.display = lista.length ? 'block' : 'none';
    disparosAgendadosLista.innerHTML = lista.map(d => `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:.6rem;background:var(--input-bg);border-radius:var(--radius-sm);padding:.6rem .8rem">
            <div style="font-size:.82rem">
                <strong style="color:var(--text-1)">${d.descricao ? d.descricao.replace(/[<>&]/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;'}[c])) : 'Disparo sem nome'}</strong>
                <span style="color:var(--text-3)"> · ${d.total} número${d.total === 1 ? '' : 's'} · ${d.data.split('-').reverse().join('/')} às ${d.horario}</span>
            </div>
            <button type="button" class="btn-danger btn-cancelar-disparo-agendado" data-id="${d.id}" style="padding:.3rem .6rem;font-size:.75rem;white-space:nowrap">🗑️ Cancelar</button>
        </div>
    `).join('');
}

async function loadDisparosAgendados() {
    try {
        const res = await fetch('/api/broadcast/agendados');
        renderDisparosAgendados(await res.json());
    } catch (e) { console.error('Erro ao carregar disparos agendados:', e); }
}

disparosAgendadosLista?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.btn-cancelar-disparo-agendado');
    if (!btn) return;
    if (!confirm('Cancelar esse disparo agendado?')) return;
    await fetch(`/api/broadcast/agendados/${btn.dataset.id}`, { method: 'DELETE' });
    loadDisparosAgendados();
});

socket.on('disparos_agendados_atualizados', loadDisparosAgendados);

// =====================================
// CONVERSATION MANAGER
// =====================================
const CM = (() => {
    // ---- Estado interno ----
    let contacts    = new Map(); // telefone -> { nome, ultimo_texto, ultima_direcao, ultimo_ts, nao_lidas, status, etiquetas }
    let activePhone = null;
    let totalNaoLidas = 0;
    let searchQuery = '';
    let activeTab = 'aberta'; // 'aberta' | 'fechada'
    let notifMuted = localStorage.getItem('chatNotifMuted') === '1';

    // ---- Corrida entre loadHistory (busca no banco) e mensagem ao vivo ----
    // loadHistory busca o histórico no banco; se uma mensagem nova chegar via
    // socket ENQUANTO essa busca ainda está no ar, a busca não inclui ela
    // (rodou antes dela existir) — quando a resposta chega e substitui
    // chatMessages.innerHTML, a bolha que acabou de ser adicionada ao vivo
    // some da tela, mesmo a mensagem estando salva certinho no banco. Guarda
    // um token pra descartar respostas desatualizadas, e um buffer pra
    // reaplicar por cima qualquer mensagem ao vivo que chegou durante a busca.
    let cargaHistoricoToken = 0;
    let cargaHistoricoTelefone = null;
    let mensagensAoVivoDuranteCarga = [];

    // ---- Referências DOM ----
    const contactList    = document.getElementById('chat-contact-list');
    const chatEmpty      = document.getElementById('chat-list-empty');
    const chatPlaceholder = document.getElementById('chat-placeholder');
    const chatHeader     = document.getElementById('chat-header');
    const chatHeaderAvatar = document.getElementById('chat-header-avatar');
    const chatHeaderName = document.getElementById('chat-header-name');
    const chatHeaderStatus = document.getElementById('chat-header-status');
    const chatHeaderTags = document.getElementById('chat-header-tags');
    const chatHeaderAddTag = document.getElementById('chat-header-add-tag');
    const chatHeaderAlertaCrm = document.getElementById('chat-header-alerta-crm');
    const btnChatVoltarMobile = document.getElementById('btn-chat-voltar-mobile');
    const btnChatAssumir = document.getElementById('btn-chat-assumir');
    const btnChatRobo    = document.getElementById('btn-chat-robo');
    const btnChatResolver = document.getElementById('btn-chat-resolver');
    const btnChatExcluir = document.getElementById('btn-chat-excluir');
    const chatMessages   = document.getElementById('chat-messages');
    const chatInputBar   = document.getElementById('chat-input-bar');
    const chatTypingBar  = document.getElementById('chat-typing-bar');
    const chatInput      = document.getElementById('chat-input-text');
    const btnSend        = document.getElementById('btn-chat-send');
    const btnReload      = document.getElementById('btn-chat-reload');
    const searchInput    = document.getElementById('chat-search');
    const badgeNaoLidas  = document.getElementById('badge-nao-lidas');
    const tabAbertas     = document.getElementById('tab-chat-abertas');
    const tabFechadas    = document.getElementById('tab-chat-fechadas');
    const tabPendentes   = document.getElementById('tab-chat-pendentes'); // temporário: aba "Pendente"
    const btnChatPendente = document.getElementById('btn-chat-pendente');
    const btnVolume      = document.getElementById('btn-chat-volume');
    const btnNovaConversa = document.getElementById('btn-chat-nova-conversa');
    const btnEmoji        = document.getElementById('btn-chat-emoji');
    const emojiPicker     = document.getElementById('chat-emoji-picker');
    const chatSlashMenu   = document.getElementById('chat-slash-menu');
    const btnAnexo         = document.getElementById('btn-chat-anexo');
    const anexoInput       = document.getElementById('chat-anexo-input');
    const modalNovaConversa = document.getElementById('modal-nova-conversa-overlay');
    const novaConversaBusca = document.getElementById('nova-conversa-busca');
    const novaConversaLista = document.getElementById('nova-conversa-lista');

    // ---- Utilitários ----
    function avatarLetter(nome) {
        if (!nome) return '?';
        const parts = nome.trim().split(' ');
        return (parts[0][0] + (parts[1] ? parts[1][0] : '')).toUpperCase();
    }

    function formatHora(tsStr) {
        const d = new Date(tsStr);
        if (isNaN(d)) return '';
        const now = new Date();
        const diffMs = now - d;
        const diffMin = Math.round(diffMs / 60000);
        if (diffMin < 1)   return 'agora';
        if (diffMin < 60)  return `${diffMin}min`;
        const diffH = Math.floor(diffMin / 60);
        if (diffH < 24)    return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        if (diffH < 168)   return d.toLocaleDateString('pt-BR', { weekday: 'short' });
        return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
    }

    function formatHoraCompleta(tsStr) {
        const d = new Date(tsStr);
        if (isNaN(d)) return '';
        return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    }

    function formatDataSep(tsStr) {
        const d = new Date(tsStr);
        if (isNaN(d)) return '';
        const today = new Date();
        const yest  = new Date(today); yest.setDate(yest.getDate() - 1);
        if (d.toDateString() === today.toDateString()) return 'Hoje';
        if (d.toDateString() === yest.toDateString())  return 'Ontem';
        return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });
    }

    // ---- Som de notificação (sintetizado, sem depender de arquivo de áudio) ----
    function tocarNotificacao() {
        if (notifMuted) return;
        try {
            const ctx = new (window.AudioContext || window.webkitAudioContext)();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.type = 'sine';
            osc.frequency.value = 880;
            gain.gain.setValueAtTime(0.15, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
            osc.start();
            osc.stop(ctx.currentTime + 0.35);
        } catch (_) {}
    }

    function atualizarIconeVolume() {
        if (btnVolume) btnVolume.textContent = notifMuted ? '🔕' : '🔔';
    }

    function tipoIcon(tipo) {
        const icons = { image: '🖼️ Imagem', audio: '🎤 Áudio', video: '🎥 Vídeo', document: '📄 Documento', sticker: '🎭 Sticker', ptt: '🎤 Áudio', location: '📍 Localização', contact: '👤 Contato' };
        return icons[tipo] || null;
    }

    // ---- Atualiza badge global de não lidas ----
    function updateGlobalBadge() {
        totalNaoLidas = 0;
        // Só conta quem está na aba "Abertas" — o selo não pode indicar
        // mensagem que o atendente não enxerga na lista.
        contacts.forEach(c => { if (c.status !== 'fechada') totalNaoLidas += (c.nao_lidas || 0); });
        if (badgeNaoLidas) {
            if (totalNaoLidas > 0) {
                badgeNaoLidas.textContent = totalNaoLidas > 99 ? '99+' : totalNaoLidas;
                badgeNaoLidas.style.display = 'inline';
            } else {
                badgeNaoLidas.style.display = 'none';
            }
        }
    }

    // ---- Filtra e ordena os contatos de uma aba (Abertas/Fechadas) ----
    // Extraído de renderContactList pra dar pra descobrir "qual é a próxima
    // conversa da lista" antes de finalizar a atual (ver btnChatResolver).
    function getFilteredContacts(tab) {
        // Abertas/Fechadas são mutuamente exclusivas pelo status — assumida
        // por humano ou não, enquanto não estiver finalizada ela é "Abertas".
        return [...contacts.values()].filter(c => {
            const status = c.status || 'aberta';
            // Pendente é uma marca à parte (temporária): enquanto marcada, a conversa só aparece em Pendente, finalizada ou não.
            const aba = c.pendente ? 'pendente' : status === 'fechada' ? 'fechada' : 'aberta';
            if (aba !== tab) return false;
            if (!searchQuery) return true;
            const q = searchQuery.toLowerCase();
            const bateEtiqueta = (c.etiquetas || []).some(e => e.nome.toLowerCase().includes(q));
            return c.nome.toLowerCase().includes(q) || c.telefone.includes(q) || bateEtiqueta;
        }).sort((a, b) => new Date(b.ultimo_ts) - new Date(a.ultimo_ts));
    }

    // ---- Renderiza a lista de contatos ----
    function renderContactList() {
        // Luz amarela piscando na aba Pendente enquanto houver conversa marcada (independe da busca e da aba aberta); sem nenhuma, fica normal.
        tabPendentes?.classList.toggle('tab-pendente-alerta', [...contacts.values()].some(c => c.pendente));
        if (!contactList) return;
        // Remove todos os itens de contato (não o empty placeholder)
        const existing = contactList.querySelectorAll('.chat-contact-item');
        existing.forEach(el => el.remove());

        const filtered = getFilteredContacts(activeTab);

        if (filtered.length === 0) {
            if (chatEmpty) {
                chatEmpty.style.display = 'block';
                chatEmpty.textContent = activeTab === 'fechada'
                    ? 'Nenhuma conversa finalizada ainda.'
                    : activeTab === 'pendente' ? 'Nenhuma conversa pendente.' : 'Nenhuma conversa encontrada.';
            }
            return;
        }
        if (chatEmpty) chatEmpty.style.display = 'none';

        filtered.forEach(c => {
            const item = document.createElement('div');
            item.className = `chat-contact-item${activePhone === c.telefone ? ' active' : ''}`;
            item.dataset.phone = c.telefone;

            const icon = tipoIcon(c.ultimo_tipo);
            const temTextoRealPreview = c.ultimo_texto && !/^\[.*\]$/.test(c.ultimo_texto.trim());
            const previewText = (icon && !temTextoRealPreview)
                ? icon
                : (c.ultimo_texto ? (c.ultimo_texto.length > 42 ? c.ultimo_texto.slice(0, 42) + '…' : c.ultimo_texto) : (icon || ''));
            const previewClass = c.ultima_direcao === 'out' ? 'chat-contact-preview preview-out' : 'chat-contact-preview';
            const previewPrefix = c.ultima_direcao === 'out' ? '↪ ' : '';

            item.innerHTML = `
                <div class="chat-contact-avatar">${avatarLetter(c.nome)}</div>
                <div class="chat-contact-body">
                    <div class="chat-contact-name">${c.canal === 'instagram' ? '📷 ' : ''}${c.nome}${c.matricula ? ` <span class="chat-contact-matricula">#${c.matricula}</span>` : ''}${c.assumida_humano ? ' 🙋' : ''}${c.alerta_crm ? ' <span class="chat-contact-alerta-crm" title="Aluno pendente numa esteira do CRM">ALERTA CRM</span>' : ''}</div>
                    <div class="${previewClass}">${previewPrefix}${previewText}</div>
                </div>
                <div class="chat-contact-meta">
                    <span class="chat-contact-time">${formatHora(c.ultimo_ts)}</span>
                    ${c.nao_lidas > 0 ? `<span class="chat-unread-badge">${c.nao_lidas}</span>` : ''}
                </div>
            `;
            item.addEventListener('click', () => openChat(c.telefone));
            contactList.appendChild(item);
        });
    }

    // ---- Atualiza ou insere um contato no mapa ----
    function upsertContact(data) {
        const existing = contacts.get(data.telefone) || {};
        contacts.set(data.telefone, { ...existing, ...data });
    }

    // ---- Abre o chat de um contato ----
    async function openChat(telefone) {
        activePhone = telefone;
        const c = contacts.get(telefone);
        const nome = c ? c.nome : telefone;

        // Em tela de celular, a lista e a janela do chat ocupam a tela
        // inteira uma de cada vez — abrir um contato troca pra janela do chat.
        document.querySelector('.chat-layout')?.classList.add('mobile-chat-open');

        // Atualiza header
        if (chatHeader)         chatHeader.style.display = 'flex';
        if (chatPlaceholder)    chatPlaceholder.style.display = 'none';
        if (chatHeaderAvatar)   chatHeaderAvatar.textContent = avatarLetter(nome);
        if (chatHeaderName)     chatHeaderName.innerHTML = `${c?.canal === 'instagram' ? '📷 ' : ''}${escapeHtml(nome)}${c?.matricula ? ` <span class="chat-contact-matricula">#${escapeHtml(c.matricula)}</span>` : ''}`;
        if (chatHeaderStatus)   chatHeaderStatus.textContent = telefone;
        renderChatHeaderTags(telefone);
        renderChatAssumirButton();
        renderChatAlertaCrm(telefone);
        if (c?.alerta_crm) upsertContact({ ...c, alerta_crm: false }); // o aviso agora está no cabeçalho: tira o marcador da lista
        if (chatMessages)       { chatMessages.style.display = 'flex'; chatMessages.innerHTML = '<div style="text-align:center;color:var(--text-3);padding:2rem;font-size:.82rem">Carregando...</div>'; }
        if (chatInputBar)       chatInputBar.style.display = 'flex';
        if (chatTypingBar)      chatTypingBar.style.display = 'none';
        if (chatInput)          chatInput.value = '';
        fecharSlashMenu();

        // Atualiza item ativo na lista
        renderContactList();

        // Marca como lida
        if (c && c.nao_lidas > 0) {
            upsertContact({ ...c, nao_lidas: 0 });
            updateGlobalBadge();
            try { await fetch(`/api/conversas/${telefone}/lida`, { method: 'POST' }); } catch(_) {}
        }

        // Carrega histórico
        await loadHistory(telefone);
    }

    // ---- ALERTA CRM (amarelo neon no cabeçalho) ----
    // O aluno desta conversa está pendente em uma ou mais esteiras do CRM do GymFit (a equipe ainda não concluiu o atendimento).
    // "alertas" = [{ esteira, fase, fase_key, etapas_feitas, etapas_total }]. Sem alertas, o aviso some.
    function montarAlertaCrmHtml(alertas) {
        const meta = (a) => a.fase_key === 'fidelizacao' ? 'Meta de Fidelização' : `Meta ${a.fase}`;
        const prog = (a) => a.etapas_feitas > 0 && a.etapas_total > 0 ? ` <span class="alerta-crm-prog">(${a.etapas_feitas}/${a.etapas_total} ações feitas)</span>` : '';
        const linha = (a) => `Aluno está na esteira <b>${escapeHtml(a.esteira)}</b> da ${escapeHtml(meta(a))}${prog(a)}`;
        return `<div class="alerta-crm-titulo">⚠️ ALERTA CRM</div>` +
            alertas.map(a => `<div class="alerta-crm-linha">${linha(a)}</div>`).join('');
    }

    function mostrarAlertaCrmNoCabecalho(alertas) {
        if (!chatHeaderAlertaCrm) return;
        if (!alertas || alertas.length === 0) {
            chatHeaderAlertaCrm.style.display = 'none';
            chatHeaderAlertaCrm.innerHTML = '';
            return;
        }
        chatHeaderAlertaCrm.innerHTML = montarAlertaCrmHtml(alertas);
        chatHeaderAlertaCrm.style.display = 'block';
    }

    // Ao abrir a conversa: some o aviso da conversa anterior e consulta o do contato aberto (o servidor guarda 45 s em cache).
    async function renderChatAlertaCrm(telefone) {
        mostrarAlertaCrmNoCabecalho(null);
        if (!chatHeaderAlertaCrm) return;
        try {
            const r = await fetch(`/api/conversas/${encodeURIComponent(telefone)}/alerta-crm`);
            if (!r.ok) return;
            const { alertas } = await r.json();
            if (activePhone === telefone) mostrarAlertaCrmNoCabecalho(alertas); // o usuário pode ter trocado de conversa enquanto carregava
        } catch (_) { /* o aviso é um extra: sem resposta, o chat funciona normalmente */ }
    }

    // ---- Assumir/liberar a conversa ativa ----
    function renderChatAssumirButton() {
        if (!btnChatAssumir || !activePhone) return;
        const c = contacts.get(activePhone);
        const assumida = !!c?.assumida_humano;
        btnChatAssumir.textContent = assumida ? '🤖 Devolver ao Robô' : '🙋 Assumir Conversa';
        btnChatAssumir.className = assumida ? 'btn-danger' : 'btn-secondary';
        renderChatRoboButton();
        renderChatPendenteButton();
    }

    // ---- Temporário: "Marcar como Pendente" (aba Pendente). Só "Tirar de Pendente" tira: finalizar ou o cliente escrever não mexem na marca. ----
    function renderChatPendenteButton() {
        if (!btnChatPendente || !activePhone) return;
        const pendente = !!contacts.get(activePhone)?.pendente;
        btnChatPendente.textContent = pendente ? '↩️ Tirar de Pendente' : '⏳ Marcar como Pendente';
        btnChatPendente.title = pendente ? 'Voltar esta conversa para a aba Abertas' : 'Mover esta conversa para a aba Pendente';
    }

    btnChatPendente?.addEventListener('click', async () => {
        if (!activePhone) return;
        const telefone = activePhone;
        const pendente = !contacts.get(telefone)?.pendente;
        try {
            const r = await fetch(`/api/conversas/${encodeURIComponent(telefone)}/pendente`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ pendente })
            });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            upsertContact({ telefone, pendente: pendente ? 1 : 0 });
            renderChatPendenteButton();
            renderContactList();
            const status = contacts.get(telefone)?.status;
            showToast(pendente ? 'Conversa marcada como pendente' : `Conversa tirada de Pendente`,
                pendente ? 'Ela fica na aba Pendente até você clicar em "Tirar de Pendente", mesmo se for finalizada.' : `Voltou para a aba ${status === 'fechada' ? 'Fechadas' : 'Abertas'}.`, 'success', 3500);
        } catch (e) {
            showToast('Erro', 'Não foi possível mudar a conversa de aba', 'error');
        }
    });

    // ---- Robô só nesta conversa (o "Ativar Robô" do topo vale pra todas) ----
    function renderChatRoboButton() {
        if (!btnChatRobo || !activePhone) return;
        const ligado = !!contacts.get(activePhone)?.robo_ativo;
        btnChatRobo.textContent = ligado ? '🤖 Robô ligado' : '🤖 Robô';
        btnChatRobo.className = ligado ? 'btn-primary' : 'btn-secondary';
        btnChatRobo.title = ligado ? 'O robô está respondendo esta conversa — clique pra desligar' : 'Ligar o robô só nesta conversa';
    }

    btnChatRobo?.addEventListener('click', async () => {
        if (!activePhone) return;
        const telefone = activePhone;
        const ligar = !contacts.get(telefone)?.robo_ativo;
        try {
            const res = await fetch(`/api/conversas/${encodeURIComponent(telefone)}/robo`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ativo: ligar })
            });
            if (!res.ok) throw new Error('Falha ao atualizar');
            upsertContact({ telefone, robo_ativo: ligar ? 1 : 0, ...(ligar ? { assumida_humano: 0, status: 'aberta' } : {}) });
            renderChatAssumirButton();
            renderContactList();
            showToast(ligar ? 'Robô ligado nesta conversa' : 'Robô desligado nesta conversa', ligar ? 'Ele responde só este contato; as outras conversas seguem como estão.' : '', 'success', 3000);
        } catch (e) {
            showToast('Erro', 'Não foi possível atualizar o robô da conversa', 'error');
        }
    });

    btnChatVoltarMobile?.addEventListener('click', () => {
        document.querySelector('.chat-layout')?.classList.remove('mobile-chat-open');
    });

    btnChatAssumir?.addEventListener('click', async () => {
        if (!activePhone) return;
        const c = contacts.get(activePhone);
        const assumida = !!c?.assumida_humano;
        const acao = assumida ? 'liberar' : 'assumir';
        try {
            await fetch(`/api/conversas/${encodeURIComponent(activePhone)}/${acao}`, { method: 'POST' });
            upsertContact({ telefone: activePhone, assumida_humano: assumida ? 0 : 1 });
            renderChatAssumirButton();
            renderContactList();
            showToast(assumida ? 'Conversa devolvida ao robô' : 'Conversa assumida', assumida ? '' : 'O robô não vai responder esse contato até você devolver.', 'success', 3000);
        } catch (e) {
            showToast('Erro', 'Não foi possível atualizar a conversa', 'error');
        }
    });

    // ---- Resolver (fechar) a conversa ativa ----
    btnChatResolver?.addEventListener('click', async () => {
        if (!activePhone) return;
        const telefoneFinalizado = activePhone;
        // Descobre a próxima conversa da lista ANTES de finalizar (finalizar
        // tira a atual da aba corrente) — pedido do usuário pra não ficar
        // "grudado" na conversa que acabou de finalizar, igual Gmail arquivar
        // e já ir pra próxima.
        const listaAtual = getFilteredContacts(activeTab);
        const idx = listaAtual.findIndex(c => c.telefone === telefoneFinalizado);
        const proximo = idx >= 0 ? (listaAtual[idx + 1] || listaAtual[idx - 1]) : null;
        try {
            await fetch(`/api/conversas/${encodeURIComponent(telefoneFinalizado)}/status`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status: 'fechada' })
            });
            upsertContact({ telefone: telefoneFinalizado, status: 'fechada', nao_lidas: 0 });
            updateGlobalBadge();
            if (proximo) {
                await openChat(proximo.telefone);
            } else {
                activePhone = null;
                document.querySelector('.chat-layout')?.classList.remove('mobile-chat-open');
                if (chatHeader) chatHeader.style.display = 'none';
                if (chatMessages) chatMessages.style.display = 'none';
                if (chatInputBar) chatInputBar.style.display = 'none';
                if (chatPlaceholder) chatPlaceholder.style.display = 'flex';
                renderContactList();
            }
            showToast('Conversa finalizada', 'Ela volta pra aba Abertas automaticamente se o cliente escrever de novo.', 'success', 3000);
        } catch (e) {
            showToast('Erro', 'Não foi possível finalizar a conversa', 'error');
        }
    });

    // ---- Excluir a conversa ativa (irreversível) ----
    btnChatExcluir?.addEventListener('click', async () => {
        if (!activePhone) return;
        const nome = contacts.get(activePhone)?.nome || activePhone;
        if (!confirm(`Excluir todo o histórico da conversa com ${nome}?\n\nEssa ação é IRREVERSÍVEL.`)) return;
        try {
            const res = await fetch(`/api/conversas/${encodeURIComponent(activePhone)}`, { method: 'DELETE' });
            if (!res.ok) throw new Error('Falha ao excluir');
            contacts.delete(activePhone);
            activePhone = null;
            document.querySelector('.chat-layout')?.classList.remove('mobile-chat-open');
            if (chatHeader) chatHeader.style.display = 'none';
            if (chatMessages) chatMessages.style.display = 'none';
            if (chatInputBar) chatInputBar.style.display = 'none';
            if (chatPlaceholder) chatPlaceholder.style.display = 'flex';
            renderContactList();
            updateGlobalBadge();
            showToast('Conversa excluída', '', 'success', 3000);
        } catch (e) {
            showToast('Erro', 'Não foi possível excluir a conversa', 'error');
        }
    });

    // ---- Etiquetas do contato ativo ----
    async function renderChatHeaderTags(telefone) {
        if (!chatHeaderTags) return;
        chatHeaderTags.innerHTML = '';
        if (chatHeaderAddTag) chatHeaderAddTag.innerHTML = '<option value="">🏷️ Etiqueta...</option>';
        try {
            const [res] = await Promise.all([fetch(`/api/contatos/${encodeURIComponent(telefone)}/etiquetas`), loadEtiquetas()]);
            const aplicadas = await res.json();
            if (activePhone !== telefone) return; // usuário já trocou de contato

            chatHeaderTags.innerHTML = aplicadas.map(e => etiquetaChipHtml(e, true)).join('');
            const aplicadasIds = new Set(aplicadas.map(e => e.id));
            if (chatHeaderAddTag) {
                todasEtiquetas.filter(e => !aplicadasIds.has(e.id)).forEach(e => {
                    const opt = document.createElement('option');
                    opt.value = e.id;
                    opt.textContent = e.nome;
                    chatHeaderAddTag.appendChild(opt);
                });
                const optNova = document.createElement('option');
                optNova.value = '__nova__';
                optNova.textContent = '➕ Criar nova etiqueta...';
                chatHeaderAddTag.appendChild(optNova);
            }
        } catch (e) {
            console.error('Erro ao carregar etiquetas do contato', e);
        }
    }

    chatHeaderTags?.addEventListener('click', async (e) => {
        const btn = e.target.closest('.etiqueta-chip-remove');
        if (!btn || !activePhone) return;
        await removerEtiquetaContato(activePhone, btn.dataset.etiquetaId);
        renderChatHeaderTags(activePhone);
    });

    chatHeaderAddTag?.addEventListener('change', async () => {
        const val = chatHeaderAddTag.value;
        if (!val || !activePhone) return;
        const telefone = activePhone;
        if (val === '__nova__') {
            const nova = await criarEtiquetaRapida();
            if (nova) await aplicarEtiquetaContato(telefone, nova.id);
        } else {
            await aplicarEtiquetaContato(telefone, Number(val));
        }
        renderChatHeaderTags(telefone);
    });

    // ---- Carrega e exibe histórico de mensagens ----
    async function loadHistory(telefone) {
        if (!chatMessages) return;
        const meuToken = ++cargaHistoricoToken;
        cargaHistoricoTelefone = telefone;
        mensagensAoVivoDuranteCarga = [];
        try {
            const res  = await fetch(`/api/conversas/${encodeURIComponent(telefone)}?limit=150`);
            const msgs = await res.json();

            // Se o usuário já trocou de conversa (ou reabriu essa de novo)
            // enquanto esse fetch estava no ar, essa resposta é velha —
            // aplicar ela agora sobrescreveria a conversa certa com dado
            // desatualizado.
            if (meuToken !== cargaHistoricoToken || activePhone !== telefone) return;

            chatMessages.innerHTML = '';
            if (!msgs || msgs.length === 0) {
                chatMessages.innerHTML = '<div style="text-align:center;color:var(--text-3);padding:3rem;font-size:.82rem">Nenhuma mensagem ainda.</div>';
            } else {
                let lastDate = null;
                msgs.forEach(m => {
                    // Separador de data
                    const dateSep = formatDataSep(m.ts);
                    if (dateSep !== lastDate) {
                        const sep = document.createElement('div');
                        sep.className = 'chat-date-sep';
                        sep.textContent = dateSep;
                        chatMessages.appendChild(sep);
                        lastDate = dateSep;
                    }
                    appendBubble(m);
                });
            }

            // Qualquer mensagem que chegou AO VIVO (via socket) enquanto esse
            // fetch estava em andamento não está em "msgs" (a busca no banco
            // rodou antes dela existir) — reaplica por cima, na ordem que
            // chegaram, senão ela simplesmente some da tela (o dado tá salvo
            // certinho no banco, só não aparece nessa conversa aberta).
            mensagensAoVivoDuranteCarga.forEach(m => {
                const dateSep = formatDataSep(m.ts);
                const seps = chatMessages.querySelectorAll('.chat-date-sep');
                const lastSep = seps[seps.length - 1];
                if (!lastSep || lastSep.textContent !== dateSep) {
                    const sep = document.createElement('div');
                    sep.className = 'chat-date-sep';
                    sep.textContent = dateSep;
                    chatMessages.appendChild(sep);
                }
                appendBubble(m);
            });

            // Scrolla para o fundo
            chatMessages.scrollTop = chatMessages.scrollHeight;
        } catch(err) {
            if (meuToken !== cargaHistoricoToken || activePhone !== telefone) return;
            chatMessages.innerHTML = '<div style="text-align:center;color:var(--red);padding:2rem;font-size:.82rem">Erro ao carregar histórico.</div>';
        } finally {
            if (cargaHistoricoTelefone === telefone) cargaHistoricoTelefone = null;
        }
    }

    // ---- Cria e adiciona uma bolha de mensagem ----
    // ---- Monta o HTML do "corpo" da bolha (texto, mídia ou selo do tipo) ----
    // Extraído do appendBubble pra poder ser reaproveitado quando a mídia
    // termina de baixar DEPOIS da bolha já estar na tela (ver evento
    // 'midia_atualizada') — nesse caso só troca esse pedaço, sem recriar a bolha.
    function buildBubbleBodyHtml(m) {
        const icon = tipoIcon(m.tipo);
        // Áudio transcrito e outras mídias com legenda têm texto real além do
        // tipo — mostra o selo do tipo E o texto, não só o selo (senão a
        // transcrição do áudio nunca aparece na bolha).
        const temTextoReal = m.texto && !/^\[.*\]$/.test(m.texto.trim());
        const legendaHtml = temTextoReal ? `<div class="bubble-text">${escapeHtml(m.texto.replace(/^🎤\s*/, ''))}</div>` : '';

        if (m.media_path && m.tipo === 'image') {
            // Clica na miniatura e abre a imagem em tamanho real numa aba nova.
            return `<a href="${m.media_path}" target="_blank" rel="noopener" class="bubble-media-link" title="Abrir imagem"><img src="${m.media_path}" class="bubble-image" alt="Imagem" loading="lazy"></a>${legendaHtml}`;
        } else if (m.media_path && m.tipo === 'video') {
            return `<video src="${m.media_path}" class="bubble-video" controls preload="metadata"></video>${legendaHtml}`;
        } else if (m.media_path && m.tipo === 'audio') {
            return `<audio src="${m.media_path}" class="bubble-audio" controls preload="none"></audio>${legendaHtml}`;
        } else if (m.media_path) {
            // Documento, figurinha etc. — abre/baixa numa aba nova.
            const rotulo = m.tipo === 'document' ? 'Abrir documento' : 'Abrir anexo';
            const emojiLink = m.tipo === 'sticker' ? '🎭' : m.tipo === 'document' ? '📄' : '📎';
            return `<a href="${m.media_path}" target="_blank" rel="noopener" class="bubble-doc-link">${emojiLink} ${rotulo}</a>${legendaHtml}`;
        } else if (icon && temTextoReal) {
            return `<span class="bubble-type-badge">${icon}</span>${legendaHtml}`;
        } else if (icon) {
            return `<span class="bubble-type-badge">${icon}</span>`;
        }
        return `<div class="bubble-text">${escapeHtml(m.texto || '')}</div>`;
    }

    function appendBubble(m, scroll = false) {
        if (!chatMessages) return;
        const wrap = document.createElement('div');
        wrap.className = `chat-bubble-wrap ${m.direcao}`;
        if (m.id) wrap.dataset.msgId = m.id;

        const isManual = m.manual === true;
        const falhouEnvio = m.direcao === 'out' && m.ack !== null && m.ack !== undefined && Number(m.ack) < 0;
        const bubbleClass = `chat-bubble ${m.direcao}${isManual ? ' manual' : ''}${falhouEnvio ? ' falha-envio' : ''}`;

        let senderLabel = '';
        if (m.direcao === 'out') {
            senderLabel = isManual
                ? `<div class="bubble-sender manual">👤 Operador</div>`
                : `<div class="bubble-sender">🤖 Bot</div>`;
        }

        // Editar/excluir só faz sentido pra mensagem que a gente mandou —
        // editar só pra texto puro (mídia não dá pra editar a legenda depois
        // pelo WhatsApp), excluir vale pra qualquer tipo enviado.
        let acoesHtml = '';
        if (m.direcao === 'out' && m.id) {
            const btnEditar = m.tipo === 'text' ? `<button type="button" class="bubble-btn-editar" title="Editar mensagem">✏️</button>` : '';
            acoesHtml = `<div class="bubble-acoes">${btnEditar}<button type="button" class="bubble-btn-excluir" title="Excluir mensagem">🗑️</button></div>`;
        }

        wrap.innerHTML = `
            <div class="${bubbleClass}">
                ${senderLabel}
                ${buildBubbleBodyHtml(m)}
                ${falhouEnvio ? buildErroEnvioHtml(m.erro_envio) : ''}
                <div class="bubble-time" data-ts="${m.ts}">${formatHoraCompleta(m.ts)}${buildAckHtml(m)}</div>
                ${acoesHtml}
            </div>
        `;

        chatMessages.appendChild(wrap);
        if (scroll) chatMessages.scrollTop = chatMessages.scrollHeight;
    }

    // ✓/✓✓/✓✓azul igual ao próprio WhatsApp — só faz sentido pra quem a gente
    // mandou (m.direcao === 'out'). ack vem do evento message_ack (confirmação
    // REAL do WhatsApp, não só "sendMessage() não deu erro" — ver comentário
    // completo em client.on('message_ack') no chatbot.js). null = ainda sem
    // confirmação nenhuma (nem "saiu"); < 0 é o WhatsApp reportando falha de
    // entrega de verdade depois de ter saído.
    function buildAckHtml(m) {
        if (m.direcao !== 'out') return '';
        const ack = m.ack === undefined || m.ack === null ? null : Number(m.ack);
        if (ack === null) return ` <span class="bubble-ack" title="Sem confirmação de entrega ainda">🕓</span>`;
        if (ack < 0) return ` <span class="bubble-ack" style="color:var(--red)" title="${escapeHtml(m.erro_envio ? `Não entregue: ${m.erro_envio}` : 'Falha de entrega confirmada pelo WhatsApp')}">⚠️</span>`;
        if (ack === 0) return ` <span class="bubble-ack" title="Enviando...">🕓</span>`;
        if (ack === 1) return ` <span class="bubble-ack" title="Enviado">✓</span>`;
        if (ack === 2) return ` <span class="bubble-ack" title="Entregue no aparelho">✓✓</span>`;
        return ` <span class="bubble-ack" style="color:#53bdeb" title="Lida">✓✓</span>`; // 3 lida, 4 áudio ouvido
    }

    // Motivo da Meta numa linha embaixo da bolha que não foi entregue (o
    // servidor grava em conversas.erro_envio). Mensagem antiga, sem motivo
    // gravado, fica só com o ⚠️.
    function buildErroEnvioHtml(erro) {
        return erro ? `<div class="bubble-erro-envio">⚠️ ${escapeHtml(erro)}</div>` : '';
    }

    function escapeHtml(str) {
        return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
    }

    // ---- Envia mensagem manual ----
    async function sendManual() {
        if (!activePhone || !chatInput) return;
        const texto = chatInput.value.trim();
        if (!texto) return;
        // Mensagem do menu "/" enviada SEM edição: manda o id junto pro servidor
        // poder usar o modelo aprovado (contato fora da janela de 24h). Editou =
        // texto livre, como sempre.
        const mensagemId = (mensagemSlashEscolhida && texto === mensagemSlashEscolhida.texto) ? mensagemSlashEscolhida.id : null;
        mensagemSlashEscolhida = null;
        const soDigitos = t => String(t || '').replace(/\D/g, '');
        const novaConversa = !!novaConversaTelefone && soDigitos(novaConversaTelefone) === soDigitos(activePhone);
        const corpoEnvio = { texto, ...(mensagemId ? { mensagemId } : {}), ...(novaConversa ? { novaConversa: true } : {}) };

        chatInput.value = '';
        chatInput.style.height = 'auto';
        btnSend.disabled = true;

        try {
            const res = await fetch(`/api/conversas/${encodeURIComponent(activePhone)}/enviar`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(corpoEnvio)
            });
            let data = await res.json();
            if (res.status === 409 && data.codigo === 'fora_janela_24h') {
                if (!confirm(`${data.error}\n\nEnviar mesmo assim?`)) {
                    chatInput.value = texto; // devolve o texto pra caixa
                    return;
                }
                const res2 = await fetch(`/api/conversas/${encodeURIComponent(activePhone)}/enviar`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ ...corpoEnvio, forcar: true })
                });
                data = await res2.json();
                if (!res2.ok) throw new Error(data.error || 'Erro ao enviar');
            } else if (!res.ok) throw new Error(data.error || 'Erro ao enviar');
            // A bolha já vai aparecer via evento socket nova_mensagem
        } catch(err) {
            showToast('Erro ao enviar', err.message, 'error');
            chatInput.value = texto; // Restaura o texto
        } finally {
            btnSend.disabled = false;
            chatInput.focus();
        }
    }

    // ---- Menu "/" de mensagens pré-definidas ----
    let mensagensSlash = [];
    let mensagemSlashEscolhida = null; // { id, texto } da última escolhida no menu "/" (ver sendManual)
    let novaConversaTelefone = null; // telefone aberto pelo botão "+" (Nova conversa)
    let slashFiltradas = [];
    let slashIndex = -1;

    // Busca de novo a cada vez que o menu abre — pega mensagem nova e a ordem
    // definida na tela de Mensagens sem precisar recarregar a página. Se falhar,
    // fica com a última lista que deu certo.
    async function carregarMensagensSlash() {
        try {
            const res = await fetch('/api/mensagens-personalizadas');
            const todas = await res.json();
            mensagensSlash = todas.filter(m => !m.media_path);
        } catch (_) { }
    }

    function renderSlashMenuHtml() {
        if (!chatSlashMenu) return;
        if (slashFiltradas.length === 0) {
            chatSlashMenu.innerHTML = '<div class="chat-slash-menu-vazio">Nenhuma mensagem encontrada</div>';
            return;
        }
        chatSlashMenu.innerHTML = slashFiltradas.map((m, i) => {
            const info = m.categoria ? CAMPANHAS_INFO[m.categoria] : null;
            const preview = (m.texto || '').replace(/\s+/g, ' ').trim();
            return `
                <div class="chat-slash-item${i === slashIndex ? ' active' : ''}" data-index="${i}">
                    <div class="chat-slash-item-nome">${info ? info.icon : '📝'} ${escapeHtml(m.nome)}</div>
                    <div class="chat-slash-item-preview">${escapeHtml(preview)}</div>
                </div>
            `;
        }).join('');
    }

    function destacarItemSlash() {
        chatSlashMenu?.querySelectorAll('.chat-slash-item').forEach((el, i) => {
            el.classList.toggle('active', i === slashIndex);
            if (i === slashIndex) el.scrollIntoView({ block: 'nearest' });
        });
    }

    function abrirSlashMenu(filtro) {
        const termo = normalizarTexto(filtro);
        slashFiltradas = mensagensSlash.filter(m => normalizarTexto(m.nome).includes(termo));
        slashIndex = slashFiltradas.length ? 0 : -1;
        renderSlashMenuHtml();
        chatSlashMenu?.classList.add('open');
    }

    function fecharSlashMenu() {
        chatSlashMenu?.classList.remove('open');
        slashFiltradas = [];
        slashIndex = -1;
    }

    function aplicarMensagemSlash(msg) {
        if (!msg || !chatInput) return;
        chatInput.value = msg.texto || '';
        mensagemSlashEscolhida = { id: msg.id, texto: (msg.texto || '').trim() };
        fecharSlashMenu();
        chatInput.focus();
        chatInput.style.height = 'auto';
        chatInput.style.height = Math.min(chatInput.scrollHeight, 120) + 'px';
        chatInput.selectionStart = chatInput.selectionEnd = chatInput.value.length;
    }

    // ---- Emojis (grade fixa, sem depender de biblioteca externa) ----
    const EMOJI_LISTA =['😀','😁','😂','🤣','😊','😍','😘','😉','😎','🤔','😅','😢','😭','😡','👍','👎','🙏','👏','💪','🙌','❤️','💚','💙','💛','🔥','✅','❌','⚠️','🎉','🎁','📅','⏰','📎','📸','💬','👋','🙋','🤝','💰','🏋️'];

    function montarEmojiPicker() {
        if (!emojiPicker || emojiPicker.childElementCount > 0) return;
        EMOJI_LISTA.forEach(emoji => {
            const span = document.createElement('span');
            span.textContent = emoji;
            span.addEventListener('click', () => {
                if (!chatInput) return;
                const start = chatInput.selectionStart || chatInput.value.length;
                const end = chatInput.selectionEnd || chatInput.value.length;
                chatInput.value = chatInput.value.slice(0, start) + emoji + chatInput.value.slice(end);
                chatInput.focus();
                chatInput.selectionStart = chatInput.selectionEnd = start + emoji.length;
            });
            emojiPicker.appendChild(span);
        });
    }

    // ---- Anexa e envia um arquivo na conversa ativa ----
    async function enviarArquivo(file, forcar = false) {
        if (!activePhone || !file) return;
        const telefone = activePhone;
        try {
            const formData = new FormData();
            if (forcar) formData.append('forcar', '1');
            formData.append('arquivo', file);
            const res = await fetch(`/api/conversas/${encodeURIComponent(telefone)}/enviar-arquivo`, { method: 'POST', body: formData });
            const data = await res.json();
            // Contato fora da janela de 24h: mesmo aviso do texto (sendManual).
            if (res.status === 409 && data.codigo === 'fora_janela_24h' && !forcar) {
                if (confirm(`${data.error}\n\nEnviar mesmo assim?`) && activePhone === telefone) return enviarArquivo(file, true);
                return;
            }
            if (!res.ok) throw new Error(data.error || 'Erro ao enviar arquivo');
            // A bolha aparece via evento socket nova_mensagem
        } catch (err) {
            showToast('Erro ao enviar arquivo', err.message, 'error');
        }
    }

    // ---- Modal "Nova Conversa" ----
    async function renderNovaConversaLista() {
        if (!novaConversaLista) return;
        const termo = (novaConversaBusca?.value || '').trim().toLowerCase();
        let soDigitos = termo.replace(/\D/g, '');
        if (soDigitos.length === 10 || soDigitos.length === 11) soDigitos = '55' + soDigitos;
        novaConversaLista.innerHTML = '<p style="color:var(--text-3);text-align:center;padding:.8rem;font-size:.82rem">Carregando contatos...</p>';
        try {
            const res = await fetch('/api/contatos');
            const todos = await res.json();
            const filtrados = todos.filter(c => !termo || c.nome.toLowerCase().includes(termo) || c.telefone.includes(termo.replace(/\D/g, '') || termo) || (c.matricula || '').toLowerCase().includes(termo)).slice(0, 50);

            let html = filtrados.map(c => `
                <div class="chat-contact-item nova-conversa-item" data-telefone="${c.telefone}" style="border-radius:8px;cursor:pointer">
                    <div class="chat-contact-avatar">${avatarLetter(c.nome)}</div>
                    <div class="chat-contact-body">
                        <div class="chat-contact-name">${c.nome}</div>
                        <div class="chat-contact-preview">${c.telefone}${c.matricula ? ` · Matrícula ${c.matricula}` : ''}</div>
                    </div>
                </div>
            `).join('');

            if (soDigitos.length >= 12 && soDigitos.length <= 13 && !todos.some(c => c.telefone === soDigitos)) {
                html += `
                    <div class="chat-contact-item nova-conversa-item" data-telefone="${soDigitos}" style="border-radius:8px;cursor:pointer">
                        <div class="chat-contact-avatar">#</div>
                        <div class="chat-contact-body">
                            <div class="chat-contact-name">Usar número ${soDigitos}</div>
                            <div class="chat-contact-preview">Contato ainda não cadastrado</div>
                        </div>
                    </div>
                `;
            }

            novaConversaLista.innerHTML = html || '<p style="color:var(--text-3);text-align:center;padding:.8rem;font-size:.82rem">Nenhum contato encontrado. Digite um número completo com DDD.</p>';
        } catch (e) {
            novaConversaLista.innerHTML = '<p style="color:var(--text-3);text-align:center;padding:.8rem;font-size:.82rem">Erro ao carregar contatos.</p>';
        }
    }

    // ---- API pública ----
    function init() {
        // Busca de contato
        searchInput?.addEventListener('input', () => {
            searchQuery = searchInput.value.trim();
            renderContactList();
        });

        // Envio por botão
        btnSend?.addEventListener('click', sendManual);

        // Envio por Enter (Shift+Enter = nova linha) — quando o menu "/" está
        // aberto, as teclas de navegação são interceptadas antes de qualquer
        // outra coisa e o Enter escolhe o item em vez de enviar a mensagem.
        chatInput?.addEventListener('keydown', (e) => {
            if (chatSlashMenu?.classList.contains('open')) {
                if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    if (slashFiltradas.length) { slashIndex = (slashIndex + 1) % slashFiltradas.length; destacarItemSlash(); }
                    return;
                }
                if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    if (slashFiltradas.length) { slashIndex = (slashIndex - 1 + slashFiltradas.length) % slashFiltradas.length; destacarItemSlash(); }
                    return;
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                    e.preventDefault();
                    if (slashIndex >= 0) aplicarMensagemSlash(slashFiltradas[slashIndex]);
                    return;
                }
                if (e.key === 'Escape') {
                    e.preventDefault();
                    fecharSlashMenu();
                    return;
                }
            }
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendManual();
            }
        });

        // Auto-resize do textarea + menu "/" de mensagens pré-definidas:
        // digitar "/" como primeiro caractere abre a lista (igual Slack),
        // filtrando pelo nome da mensagem conforme o operador continua digitando.
        chatInput?.addEventListener('input', () => {
            chatInput.style.height = 'auto';
            chatInput.style.height = Math.min(chatInput.scrollHeight, 120) + 'px';

            const slashMatch = /^\/([^\n]*)$/.exec(chatInput.value);
            if (!slashMatch) { fecharSlashMenu(); return; }
            if (!chatSlashMenu?.classList.contains('open')) {
                carregarMensagensSlash().then(() => {
                    const aindaValido = /^\/([^\n]*)$/.exec(chatInput.value);
                    if (aindaValido) abrirSlashMenu(aindaValido[1]);
                });
            } else {
                abrirSlashMenu(slashMatch[1]);
            }
        });

        // Clique num item do menu "/" aplica a mensagem escolhida
        chatSlashMenu?.addEventListener('click', (e) => {
            const item = e.target.closest('.chat-slash-item');
            if (!item) return;
            aplicarMensagemSlash(slashFiltradas[Number(item.dataset.index)]);
        });

        // Recarregar histórico
        btnReload?.addEventListener('click', () => {
            if (activePhone) loadHistory(activePhone);
        });

        // Editar/excluir mensagem enviada — botões só aparecem nas bolhas
        // "out" (ver appendBubble), delegado num único listener no container.
        chatMessages?.addEventListener('click', async (e) => {
            const bolha = e.target.closest('.chat-bubble-wrap');
            if (!bolha || !activePhone) return;
            const msgId = bolha.dataset.msgId;
            if (!msgId) return;

            if (e.target.closest('.bubble-btn-excluir')) {
                if (!confirm('Excluir essa mensagem? Se ainda estiver dentro da janela que o WhatsApp permite, ela some pra todo mundo na conversa, não só daqui.')) return;
                try {
                    const res = await fetch(`/api/conversas/${encodeURIComponent(activePhone)}/mensagem/${msgId}`, { method: 'DELETE' });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'Erro ao excluir');
                    bolha.remove();
                    showToast(data.excluida_no_whatsapp ? 'Excluída!' : 'Removida daqui', data.excluida_no_whatsapp ? '' : 'Não deu pra excluir no WhatsApp (mensagem antiga), mas saiu do histórico.', 'success', 3000);
                } catch (err) {
                    showToast('Erro ao excluir', err.message, 'error');
                }
                return;
            }

            if (e.target.closest('.bubble-btn-editar')) {
                const corpo = bolha.querySelector('.bubble-text');
                const textoAtual = corpo ? corpo.textContent : '';
                const novoTexto = prompt('Editar mensagem:', textoAtual);
                if (novoTexto === null || !novoTexto.trim() || novoTexto.trim() === textoAtual.trim()) return;
                try {
                    const res = await fetch(`/api/conversas/${encodeURIComponent(activePhone)}/mensagem/${msgId}`, {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ texto: novoTexto.trim() })
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'Erro ao editar');
                    if (corpo) corpo.textContent = novoTexto.trim();
                    showToast('Mensagem editada!', '', 'success', 2500);
                } catch (err) {
                    showToast('Erro ao editar', err.message, 'error');
                }
            }
        });

        // Abas Abertas / Fechadas
        function selecionarAba(aba) {
            activeTab = aba;
            [tabAbertas, tabPendentes, tabFechadas].forEach(btn => btn?.classList.remove('active'));
            ({ aberta: tabAbertas, pendente: tabPendentes, fechada: tabFechadas }[aba])?.classList.add('active');
            renderContactList();
        }
        tabAbertas?.addEventListener('click', () => selecionarAba('aberta'));
        tabPendentes?.addEventListener('click', () => selecionarAba('pendente'));
        tabFechadas?.addEventListener('click', () => selecionarAba('fechada'));

        // Volume das notificações (liga/desliga)
        atualizarIconeVolume();
        btnVolume?.addEventListener('click', () => {
            notifMuted = !notifMuted;
            localStorage.setItem('chatNotifMuted', notifMuted ? '1' : '0');
            atualizarIconeVolume();
            if (!notifMuted) tocarNotificacao();
        });

        // Emoji picker
        montarEmojiPicker();
        btnEmoji?.addEventListener('click', (e) => {
            e.stopPropagation();
            emojiPicker?.classList.toggle('open');
        });
        document.addEventListener('click', (e) => {
            if (emojiPicker?.classList.contains('open') && !emojiPicker.contains(e.target) && e.target !== btnEmoji) {
                emojiPicker.classList.remove('open');
            }
            if (chatSlashMenu?.classList.contains('open') && !chatSlashMenu.contains(e.target) && e.target !== chatInput) {
                fecharSlashMenu();
            }
        });

        // Anexar arquivo
        btnAnexo?.addEventListener('click', () => anexoInput?.click());
        anexoInput?.addEventListener('change', () => {
            const file = anexoInput.files?.[0];
            if (file) enviarArquivo(file);
            anexoInput.value = '';
        });

        // Colar imagem/arquivo (Ctrl+V de um print, ou arquivo copiado no
        // Explorer) envia como anexo, igual o 📎 — antes o campo de texto
        // simplesmente ignorava. Vale com o cursor no campo OU na área da
        // conversa; em outro campo (busca, modal) fica a colagem normal dele.
        // Se a área de transferência tem texto, é colagem de texto: copiar
        // células do Excel, por exemplo, traz uma imagem junto e não pode
        // virar anexo. Pergunta antes — um Ctrl+V sem querer não pode
        // mandar um print pro aluno direto.
        document.addEventListener('paste', async (e) => {
            if (!activePhone || !chatInputBar || chatInputBar.offsetParent === null) return;
            const alvo = e.target;
            const outroCampo = alvo !== chatInput && (alvo.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(alvo.tagName));
            if (outroCampo) return;
            const dados = e.clipboardData;
            if (!dados || dados.getData('text/plain')) return;
            const arquivos = [...dados.files];
            if (!arquivos.length) return;
            e.preventDefault();
            const nome = contacts.get(activePhone)?.nome || activePhone;
            const descricao = arquivos.length > 1 ? `${arquivos.length} arquivos`
                : arquivos[0].type.startsWith('image/') ? 'a imagem colada'
                    : `o arquivo "${arquivos[0].name}"`;
            if (!confirm(`Enviar ${descricao} para ${nome}?`)) return;
            for (const arquivo of arquivos) await enviarArquivo(arquivo);
        });

        // Nova conversa
        btnNovaConversa?.addEventListener('click', () => {
            modalNovaConversa?.classList.add('open');
            if (novaConversaBusca) novaConversaBusca.value = '';
            renderNovaConversaLista();
        });
        document.getElementById('modal-nova-conversa-fechar')?.addEventListener('click', () => {
            modalNovaConversa?.classList.remove('open');
        });
        novaConversaBusca?.addEventListener('input', () => renderNovaConversaLista());
        novaConversaLista?.addEventListener('click', (e) => {
            const item = e.target.closest('.nova-conversa-item');
            if (!item) return;
            modalNovaConversa?.classList.remove('open');
            // Conversa aberta pelo "+": o envio sai pela Coexistência (ver /enviar).
            novaConversaTelefone = item.dataset.telefone;
            openChat(item.dataset.telefone);
        });

        // Eventos Socket.IO
        socket.on('all_conversas', (lista) => {
            contacts.clear();
            lista.forEach(c => contacts.set(c.telefone, c));
            updateGlobalBadge();
            renderContactList();
        });

        socket.on('conversa_status_atualizada', ({ telefone, status }) => {
            const c = contacts.get(telefone);
            if (c) upsertContact({ ...c, status });
            updateGlobalBadge();
            renderContactList();
            if (activePhone === telefone) renderChatPendenteButton();
        });

        socket.on('conversa_pendente', ({ telefone, pendente }) => {
            const c = contacts.get(telefone);
            if (c) upsertContact({ ...c, pendente: pendente ? 1 : 0 });
            renderContactList();
            if (activePhone === telefone) renderChatPendenteButton();
        });

        socket.on('conversa_excluida', ({ telefone }) => {
            contacts.delete(telefone);
            if (activePhone === telefone) {
                activePhone = null;
                document.querySelector('.chat-layout')?.classList.remove('mobile-chat-open');
                if (chatHeader) chatHeader.style.display = 'none';
                if (chatMessages) chatMessages.style.display = 'none';
                if (chatInputBar) chatInputBar.style.display = 'none';
                if (chatPlaceholder) chatPlaceholder.style.display = 'flex';
            }
            renderContactList();
            updateGlobalBadge();
        });

        // ALERTA CRM em tempo real: o aluno acabou de escrever e está pendente numa esteira do CRM do GymFit.
        socket.on('crm_alerta', ({ telefone, nome, alertas }) => {
            if (!alertas || alertas.length === 0) return;
            if (activePhone === telefone) {
                mostrarAlertaCrmNoCabecalho(alertas); // conversa aberta: o aviso aparece (ou se atualiza) no cabeçalho
                return;
            }
            // Outra conversa aberta: marca o contato na lista e avisa na tela
            const existing = contacts.get(telefone);
            if (existing) { upsertContact({ ...existing, alerta_crm: true }); renderContactList(); }
            const a = alertas[0];
            const resumo = alertas.length > 1 ? `${alertas.length} esteiras do CRM` : `esteira ${escapeHtml(a.esteira)}`;
            showToast('⚠️ ALERTA CRM', `${escapeHtml(nome || telefone)} acabou de escrever e está na ${resumo}`, 'info', 9000);
        });

        socket.on('nova_mensagem', (data) => {
            // Atualiza o mapa de contatos
            const existing = contacts.get(data.telefone) || {};
            const naoLidas = data.direcao === 'in' && activePhone !== data.telefone
                ? (existing.nao_lidas || 0) + 1
                : (data.direcao === 'in' && activePhone === data.telefone ? 0 : existing.nao_lidas || 0);

            upsertContact({
                telefone: data.telefone,
                nome: data.nome || existing.nome || data.telefone,
                ultimo_texto: data.texto,
                ultima_direcao: data.direcao,
                ultimo_tipo: data.tipo,
                ultimo_ts: data.ts,
                nao_lidas: naoLidas,
                // O servidor manda a matrícula junto do evento; sem isso, conversa nova (ou que ainda não tinha matrícula) ficava sem "#" até recarregar.
                ...(data.matricula ? { matricula: data.matricula } : {})
            });

            updateGlobalBadge();
            renderContactList();

            if (data.direcao === 'in' && activePhone !== data.telefone) tocarNotificacao();

            // Se um loadHistory pra esse mesmo contato ainda está no ar, essa
            // mensagem chegou depois da busca no banco ter rodado — quando a
            // resposta (desatualizada) chegar e limpar chatMessages, ela
            // precisa ser reaplicada por cima, senão some da tela (ver loadHistory).
            if (cargaHistoricoTelefone === data.telefone) mensagensAoVivoDuranteCarga.push(data);

            // Se é a conversa ativa, adiciona a bolha
            if (activePhone === data.telefone && chatMessages && chatMessages.style.display !== 'none') {
                // Adiciona separador de data se necessário
                const items = chatMessages.querySelectorAll('.chat-date-sep');
                const lastSep = items[items.length - 1];
                const dateSep = formatDataSep(data.ts);
                if (!lastSep || lastSep.textContent !== dateSep) {
                    const sep = document.createElement('div');
                    sep.className = 'chat-date-sep';
                    sep.textContent = dateSep;
                    chatMessages.appendChild(sep);
                }
                appendBubble(data, true);

                // Marca como lida automaticamente (chat aberto)
                if (data.direcao === 'in') {
                    const c = contacts.get(data.telefone);
                    if (c) { upsertContact({ ...c, nao_lidas: 0 }); updateGlobalBadge(); }
                    fetch(`/api/conversas/${data.telefone}/lida`, { method: 'POST' }).catch(() => {});
                }
            }
        });

        // Mídia (imagem/documento/vídeo) baixa em background depois da
        // mensagem já ter aparecido na tela — quando termina, troca só o
        // corpo da bolha já exibida pelo anexo de verdade (sem recarregar a
        // conversa inteira). Se a conversa não estiver aberta, não tem bolha
        // pra atualizar agora — na próxima vez que abrir, loadHistory já
        // busca o media_path certo do banco.
        socket.on('midia_atualizada', (data) => {
            if (activePhone !== data.telefone) return;
            const bolha = chatMessages?.querySelector(`.chat-bubble-wrap[data-msg-id="${data.id}"]`);
            const corpo = bolha?.querySelector('.chat-bubble');
            if (!corpo) return;
            const tempoHtml = corpo.querySelector('.bubble-time')?.outerHTML || '';
            const senderHtml = corpo.querySelector('.bubble-sender')?.outerHTML || '';
            const acoesHtml = corpo.querySelector('.bubble-acoes')?.outerHTML || '';
            const erroHtml = corpo.querySelector('.bubble-erro-envio')?.outerHTML || '';
            corpo.innerHTML = `${senderHtml}${buildBubbleBodyHtml(data)}${erroHtml}${tempoHtml}${acoesHtml}`;
        });

        // Confirmação real de entrega (✓/✓✓/✓✓azul) chegando ao vivo — troca só
        // o ícone, sem recarregar a bolha inteira.
        socket.on('mensagem_ack', ({ id, telefone, ack, erro }) => {
            if (activePhone !== telefone) return;
            const bolha = chatMessages?.querySelector(`.chat-bubble-wrap[data-msg-id="${id}"]`);
            const tempoEl = bolha?.querySelector('.bubble-time');
            if (tempoEl) tempoEl.innerHTML = `${formatHoraCompleta(tempoEl.dataset.ts || '')}${buildAckHtml({ direcao: 'out', ack, erro_envio: erro })}`;
            bolha?.querySelector('.chat-bubble')?.classList.toggle('falha-envio', Number(ack) < 0);
            bolha?.querySelector('.bubble-erro-envio')?.remove();
            if (Number(ack) < 0 && erro && tempoEl) tempoEl.insertAdjacentHTML('beforebegin', buildErroEnvioHtml(erro));
        });

        // Mensagem editada/excluída em OUTRA aba/sessão — reflete aqui também.
        socket.on('mensagem_editada', ({ id, telefone, texto }) => {
            if (activePhone !== telefone) return;
            const bolha = chatMessages?.querySelector(`.chat-bubble-wrap[data-msg-id="${id}"]`);
            const corpo = bolha?.querySelector('.bubble-text');
            if (corpo) corpo.textContent = texto;
        });

        socket.on('mensagem_excluida', ({ id, telefone }) => {
            if (activePhone !== telefone) return;
            chatMessages?.querySelector(`.chat-bubble-wrap[data-msg-id="${id}"]`)?.remove();
        });

        socket.on('bot_digitando', ({ telefone, ativo }) => {
            if (activePhone === telefone && chatTypingBar) {
                chatTypingBar.style.display = ativo ? 'block' : 'none';
            }
        });

        socket.on('etiqueta_atualizada', ({ telefone }) => {
            if (activePhone === telefone) renderChatHeaderTags(telefone);
        });

        socket.on('conversa_assumida', ({ telefone, assumida }) => {
            upsertContact({ telefone, assumida_humano: assumida ? 1 : 0 });
            renderContactList();
            if (activePhone === telefone) renderChatAssumirButton();
        });

        socket.on('conversa_robo', ({ telefone, ativo }) => {
            if (!contacts.has(telefone)) return;
            upsertContact({ telefone, robo_ativo: ativo ? 1 : 0 });
            renderContactList();
            if (activePhone === telefone) renderChatRoboButton();
        });

        // Matrícula gravada/alterada (sincronização do GymFit ou edição em Contatos): atualiza lista e cabeçalho na hora.
        socket.on('matricula_atualizada', ({ telefone, matricula }) => {
            const c = contacts.get(telefone);
            if (!c) return;
            upsertContact({ ...c, matricula: matricula || '' });
            renderContactList();
            if (activePhone === telefone && chatHeaderName) {
                chatHeaderName.innerHTML = `${c.canal === 'instagram' ? '📷 ' : ''}${escapeHtml(c.nome)}${matricula ? ` <span class="chat-contact-matricula">#${escapeHtml(matricula)}</span>` : ''}`;
            }
        });

        socket.on('conversa_lida', ({ telefone }) => {
            const c = contacts.get(telefone);
            if (c) { upsertContact({ ...c, nao_lidas: 0 }); updateGlobalBadge(); renderContactList(); }
        });
    }

    function onEnterSection() {
        // Recarrega a lista ao entrar na seção
        fetch('/api/conversas').then(r => r.json()).then(lista => {
            contacts.clear();
            lista.forEach(c => contacts.set(c.telefone, c));
            updateGlobalBadge();
            renderContactList();
        }).catch(() => {});
    }

    return { init, onEnterSection };
})();

// Inicializa o ConversationManager — sistema abre direto em "Bate Papo ao
// Vivo" (ver nav-btn "active" e page-section sem "hidden" em index.html),
// então já carrega a lista de conversas na hora, sem esperar um clique.
CM.init();
CM.onEnterSection();


// =====================================
// INTEGRAÇÃO — CRM PACTO (IMPORTAR CONTATOS EM MASSA)
// =====================================
const btnPactoImportar = document.getElementById('btn-pacto-importar');
const pactoImportarResultado = document.getElementById('pacto-importar-resultado');

function renderPactoImportProgress(p) {
    if (!pactoImportarResultado) return;
    const pct = p.total ? Math.round((p.verificadas / p.total) * 100) : 0;
    pactoImportarResultado.innerHTML = `
        <div style="margin-bottom:.5rem">⏳ Verificando matrículas... ${p.verificadas}/${p.total} (${pct}%)</div>
        <div style="background:rgba(255,255,255,0.08);border-radius:50px;height:8px;overflow:hidden;margin-bottom:.8rem">
            <div style="background:var(--green);height:100%;width:${pct}%;transition:width .3s"></div>
        </div>
        <div>✅ Importados: <strong style="color:var(--text-1)">${p.importados}</strong></div>
        <div>👥 Já existiam: <strong style="color:var(--text-1)">${p.ja_existiam}</strong></div>
        <div>📵 Sem telefone: <strong style="color:var(--text-1)">${p.sem_telefone}</strong></div>
    `;
}

btnPactoImportar?.addEventListener('click', async () => {
    btnPactoImportar.disabled = true;
    btnPactoImportar.textContent = '⏳ Importando...';
    try {
        const res = await fetch('/api/pacto/importar-contatos', { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao iniciar importação');
        renderPactoImportProgress({ total: data.total, verificadas: 0, importados: 0, ja_existiam: 0, sem_telefone: 0 });
    } catch (e) {
        showToast('Erro', e.message, 'error');
        btnPactoImportar.disabled = false;
        btnPactoImportar.textContent = '📥 Importar Contatos do Pacto';
    }
});

socket.on('pacto_import_progress', renderPactoImportProgress);

socket.on('pacto_import_done', (p) => {
    if (btnPactoImportar) {
        btnPactoImportar.disabled = false;
        btnPactoImportar.textContent = '📥 Importar Contatos do Pacto';
    }
    showToast('Importação concluída!', `${p.importados} novos contatos importados do Pacto.`, 'success', 6000);
    loadContatos();
});

// =====================================
// INTEGRAÇÃO — CRM PACTO (ATIVOS x EX-ALUNO)
// =====================================
const btnPactoAtivosImportar = document.getElementById('btn-pacto-ativos-importar');
const btnPactoAtivosAtualizar = document.getElementById('btn-pacto-ativos-atualizar');
const pactoAtivosResultado = document.getElementById('pacto-ativos-resultado');

function renderPactoAtivosProgress(p) {
    if (!pactoAtivosResultado) return;
    const pct = p.total ? Math.round((p.verificadas / p.total) * 100) : 0;
    pactoAtivosResultado.innerHTML = `
        <div style="margin-bottom:.5rem">⏳ Verificando matrículas... ${p.verificadas}/${p.total} (${pct}%)</div>
        <div style="background:rgba(255,255,255,0.08);border-radius:50px;height:8px;overflow:hidden;margin-bottom:.8rem">
            <div style="background:var(--green);height:100%;width:${pct}%;transition:width .3s"></div>
        </div>
        <div>🟢 Ativos encontrados: <strong style="color:var(--text-1)">${p.ativos}</strong></div>
        <div>📵 Sem telefone: <strong style="color:var(--text-1)">${p.sem_telefone}</strong></div>
    `;
}

btnPactoAtivosImportar?.addEventListener('click', async () => {
    btnPactoAtivosImportar.disabled = true;
    btnPactoAtivosImportar.textContent = '⏳ Importando...';
    try {
        const res = await fetch('/api/pacto/ativos/importar', { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao iniciar varredura');
        renderPactoAtivosProgress({ total: data.total, verificadas: 0, ativos: 0, sem_telefone: 0 });
    } catch (e) {
        showToast('Erro', e.message, 'error');
        btnPactoAtivosImportar.disabled = false;
        btnPactoAtivosImportar.textContent = '📥 Importar Ativos';
    }
});

socket.on('pacto_ativos_progress', renderPactoAtivosProgress);

socket.on('pacto_ativos_done', (p) => {
    if (btnPactoAtivosImportar) {
        btnPactoAtivosImportar.disabled = false;
        btnPactoAtivosImportar.textContent = '📥 Importar Ativos';
    }
    showToast('Varredura concluída!', `${p.ativos} alunos ativos encontrados. Clique em "Atualizar Contatos" pra aplicar as etiquetas.`, 'success', 7000);
});

btnPactoAtivosAtualizar?.addEventListener('click', async () => {
    btnPactoAtivosAtualizar.disabled = true;
    btnPactoAtivosAtualizar.textContent = '⏳ Atualizando...';
    try {
        const res = await fetch('/api/pacto/ativos/atualizar-contatos', { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao atualizar contatos');
        showToast('Contatos atualizados!', `${data.ativos} marcados como Ativo, ${data.exAlunos} como Ex-Aluno.`, 'success', 7000);
        loadContatos();
    } catch (e) {
        showToast('Erro', e.message, 'error');
    } finally {
        btnPactoAtivosAtualizar.disabled = false;
        btnPactoAtivosAtualizar.textContent = '🏷️ Atualizar Contatos';
    }
});

// =====================================
// INTEGRAÇÃO — CRM PACTO (ATIVOS COM PARCELAS ATRASADAS)
// =====================================
const btnPactoInadimplentes = document.getElementById('btn-pacto-inadimplentes');
const btnPactoInadimplentesToggle = document.getElementById('btn-pacto-inadimplentes-toggle');
const pactoInadimplentesDetalhe = document.getElementById('pacto-inadimplentes-detalhe');
const pactoInadimplentesResultado = document.getElementById('pacto-inadimplentes-resultado');
const pactoInadimplentesUltimaAtualizacaoEl = document.getElementById('pacto-inadimplentes-ultima-atualizacao');

// Relatório detalhado (as 3 tabelas) começa recolhido — só o resumo (contagens)
// fica visível de cara, pra não ocupar a tela toda sem precisar.
btnPactoInadimplentesToggle?.addEventListener('click', () => {
    const aberto = pactoInadimplentesDetalhe?.classList.toggle('hidden') === false;
    btnPactoInadimplentesToggle.textContent = aberto ? '▲ Esconder relatório detalhado' : '▼ Ver relatório detalhado';
});

function formatarUltimaAtualizacaoPacto(iso) {
    if (!pactoInadimplentesUltimaAtualizacaoEl) return;
    if (!iso) { pactoInadimplentesUltimaAtualizacaoEl.textContent = ''; return; }
    const d = new Date(iso);
    if (isNaN(d)) { pactoInadimplentesUltimaAtualizacaoEl.textContent = ''; return; }
    const data = d.toLocaleDateString('pt-BR');
    const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    pactoInadimplentesUltimaAtualizacaoEl.textContent = `Última atualização: ${data} às ${hora}`;
}
// Duas tabelas alimentadas pelo MESMO dado (pacto_inadimplentes já guarda
// dias_atraso_mais_antiga) — só separa na hora de exibir, sem precisar de
// duas varreduras nem duas listas de verdade no banco.
const pactoInadimplentesLongoBody = document.getElementById('pacto-inadimplentes-lista-longo');
const pactoInadimplentesRecenteBody = document.getElementById('pacto-inadimplentes-lista-recente');
const LIMITE_DIAS_ATRASO_LONGO = 30;

function renderPactoInadimplentesProgress(p) {
    if (!pactoInadimplentesResultado) return;
    const pct = p.total ? Math.round((p.verificados / p.total) * 100) : 0;
    pactoInadimplentesResultado.innerHTML = `
        <div style="margin-bottom:.5rem">⏳ Verificando contatos... ${p.verificados}/${p.total} (${pct}%)</div>
        <div style="background:rgba(255,255,255,0.08);border-radius:50px;height:8px;overflow:hidden;margin-bottom:.8rem">
            <div style="background:var(--red);height:100%;width:${pct}%;transition:width .3s"></div>
        </div>
        <div>🔴 Inadimplentes encontrados até agora: <strong style="color:var(--text-1)">${p.inadimplentes || 0}</strong></div>
        <div>🟡 Parcelas atrasadas encontradas até agora: <strong style="color:var(--text-1)">${p.parcelasAtrasadas || 0}</strong></div>
        <div>🔵 Vencendo hoje encontrados até agora: <strong style="color:var(--text-1)">${p.vencemHoje || 0}</strong></div>
    `;
}

function formatarMoeda(valor) {
    return (valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatarDataNascimento(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '-';
    return d.toLocaleDateString('pt-BR', { timeZone: 'UTC' });
}

function linhaPactoInadimplente(i) {
    return `
        <tr>
            <td>
                <div style="font-weight:500;color:var(--text-1)">${i.nome || '-'}</div>
                <div style="font-size:.75rem;color:var(--text-3)">${i.telefone}</div>
            </td>
            <td style="color:var(--text-2);font-size:.85rem">${i.matricula || '-'}</td>
            <td style="text-align:right;color:var(--text-2)">${i.qtd_parcelas_atrasadas}</td>
            <td style="text-align:right;color:var(--red);font-weight:600">${formatarMoeda(i.valor_total_atrasado)}</td>
            <td style="text-align:right;color:var(--text-2)">${i.dias_atraso_mais_antiga}d</td>
            <td style="text-align:right">
                <button type="button" class="btn-danger btn-excluir-inadimplente" data-telefone="${i.telefone}" data-nome="${i.nome || i.telefone}" style="padding:.35rem .6rem;font-size:.75rem" title="Excluir da lista e remover a etiqueta Inadimplente">🗑️</button>
            </td>
        </tr>
    `;
}

async function carregarUltimaAtualizacaoPacto() {
    try {
        const res = await fetch('/api/pacto/inadimplentes/status');
        const status = await res.json();
        if (!status.running) formatarUltimaAtualizacaoPacto(status.ultima_atualizacao);
    } catch (e) { /* silencioso — não é crítico, só o texto informativo */ }
}

async function loadPactoInadimplentes() {
    if (!pactoInadimplentesLongoBody || !pactoInadimplentesRecenteBody) return;
    carregarUltimaAtualizacaoPacto();
    try {
        const res = await fetch('/api/pacto/inadimplentes');
        const lista = await res.json();
        const longos = lista.filter(i => i.dias_atraso_mais_antiga > LIMITE_DIAS_ATRASO_LONGO);
        const recentes = lista.filter(i => i.dias_atraso_mais_antiga <= LIMITE_DIAS_ATRASO_LONGO);

        pactoInadimplentesLongoBody.innerHTML = longos.length
            ? longos.map(linhaPactoInadimplente).join('')
            : '<tr><td colspan="6" style="padding:1.5rem;text-align:center;color:var(--text-3)">Nenhum inadimplente com mais de 30 dias de atraso.</td></tr>';

        pactoInadimplentesRecenteBody.innerHTML = recentes.length
            ? recentes.map(linhaPactoInadimplente).join('')
            : '<tr><td colspan="6" style="padding:1.5rem;text-align:center;color:var(--text-3)">Nenhum inadimplente com até 30 dias de atraso.</td></tr>';
    } catch (e) {
        const erro = '<tr><td colspan="6" style="padding:1.5rem;text-align:center;color:var(--text-3)">Erro ao carregar.</td></tr>';
        pactoInadimplentesLongoBody.innerHTML = erro;
        pactoInadimplentesRecenteBody.innerHTML = erro;
    }
}

async function excluirPactoInadimplente(telefone, nome) {
    if (!confirm(`Excluir "${nome}" da lista de inadimplentes e remover a etiqueta "Inadimplente"?`)) return;
    try {
        const res = await fetch(`/api/pacto/inadimplentes/${encodeURIComponent(telefone)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Falha ao excluir');
        showToast('Removido', '', 'success', 2000);
        loadPactoInadimplentes();
    } catch (err) {
        showToast('Erro', 'Não foi possível remover', 'error');
    }
}

[pactoInadimplentesLongoBody, pactoInadimplentesRecenteBody].forEach(tbody => {
    tbody?.addEventListener('click', (e) => {
        const btn = e.target.closest('.btn-excluir-inadimplente');
        if (!btn) return;
        excluirPactoInadimplente(btn.dataset.telefone, btn.dataset.nome);
    });
});

btnPactoInadimplentes?.addEventListener('click', async () => {
    btnPactoInadimplentes.disabled = true;
    btnPactoInadimplentes.textContent = '⏳ Atualizando...';
    try {
        const res = await fetch('/api/pacto/inadimplentes/atualizar', { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao iniciar');
        renderPactoInadimplentesProgress({ total: 0, verificados: 0, inadimplentes: 0, parcelasAtrasadas: 0, vencemHoje: 0 });
    } catch (e) {
        showToast('Erro', e.message, 'error');
        btnPactoInadimplentes.disabled = false;
        btnPactoInadimplentes.textContent = '🔄 Atualizar Lista';
    }
});

socket.on('pacto_inadimplentes_progress', renderPactoInadimplentesProgress);

socket.on('pacto_inadimplentes_done', (p) => {
    if (btnPactoInadimplentes) {
        btnPactoInadimplentes.disabled = false;
        btnPactoInadimplentes.textContent = '🔄 Atualizar Lista';
    }
    showToast('Atualização concluída!', `${p.inadimplentes || 0} inadimplente(s), ${p.parcelasAtrasadas || 0} com parcela atrasada, ${p.vencemHoje || 0} vencendo hoje.`, 'success', 6000);
    formatarUltimaAtualizacaoPacto(p.ultima_atualizacao);
    loadPactoInadimplentes();
    loadPactoVencemHoje();
});

// =====================================
// INTEGRAÇÃO — CRM PACTO (PARCELA VENCE HOJE)
// Lista alimentada pela MESMA varredura acima (pacto_inadimplentes_done) —
// não tem botão nem progresso próprios.
// =====================================
const pactoVencemHojeBody = document.getElementById('pacto-vencem-hoje-lista');

async function loadPactoVencemHoje() {
    if (!pactoVencemHojeBody) return;
    try {
        const res = await fetch('/api/pacto/vencem-hoje');
        const lista = await res.json();
        pactoVencemHojeBody.innerHTML = lista.length
            ? lista.map(i => `
                <tr>
                    <td>
                        <div style="font-weight:500;color:var(--text-1)">${i.nome || '-'}</div>
                        <div style="font-size:.75rem;color:var(--text-3)">${i.telefone}</div>
                    </td>
                    <td style="color:var(--text-2);font-size:.85rem">${i.matricula || '-'}</td>
                    <td style="text-align:right;color:var(--text-2)">${i.qtd_parcelas}</td>
                    <td style="text-align:right;color:#3b82f6;font-weight:600">${formatarMoeda(i.valor_total)}</td>
                    <td style="text-align:right">
                        <button type="button" class="btn-danger btn-excluir-vence-hoje" data-telefone="${i.telefone}" data-nome="${i.nome || i.telefone}" style="padding:.35rem .6rem;font-size:.75rem" title="Excluir da lista e remover a etiqueta Vence Hoje">🗑️</button>
                    </td>
                </tr>
            `).join('')
            : '<tr><td colspan="5" style="padding:1.5rem;text-align:center;color:var(--text-3)">Ninguém com parcela vencendo hoje.</td></tr>';
    } catch (e) {
        pactoVencemHojeBody.innerHTML = '<tr><td colspan="5" style="padding:1.5rem;text-align:center;color:var(--text-3)">Erro ao carregar.</td></tr>';
    }
}

pactoVencemHojeBody?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.btn-excluir-vence-hoje');
    if (!btn) return;
    if (!confirm(`Excluir "${btn.dataset.nome}" da lista de "vence hoje" e remover a etiqueta?`)) return;
    try {
        const res = await fetch(`/api/pacto/vencem-hoje/${encodeURIComponent(btn.dataset.telefone)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Falha ao excluir');
        showToast('Removido', '', 'success', 2000);
        loadPactoVencemHoje();
    } catch (err) {
        showToast('Erro', 'Não foi possível remover', 'error');
    }
});

// =====================================
// INTEGRAÇÃO — CRM PACTO (CONTRATOS ANUAIS VENCENDO EM 30/20/10 DIAS)
// =====================================
const btnContratosAnuais = document.getElementById('btn-contratos-anuais');
const btnContratosAnuaisToggle = document.getElementById('btn-contratos-anuais-toggle');
const contratosAnuaisDetalhe = document.getElementById('contratos-anuais-detalhe');
const contratosAnuaisResultado = document.getElementById('contratos-anuais-resultado');
const contratosAnuaisUltimaAtualizacaoEl = document.getElementById('contratos-anuais-ultima-atualizacao');

btnContratosAnuaisToggle?.addEventListener('click', () => {
    const aberto = contratosAnuaisDetalhe?.classList.toggle('hidden') === false;
    btnContratosAnuaisToggle.textContent = aberto ? '▲ Esconder relatório detalhado' : '▼ Ver relatório detalhado';
});

function formatarUltimaAtualizacaoContratosAnuais(iso) {
    if (!contratosAnuaisUltimaAtualizacaoEl) return;
    if (!iso) { contratosAnuaisUltimaAtualizacaoEl.textContent = ''; return; }
    const d = new Date(iso);
    if (isNaN(d)) { contratosAnuaisUltimaAtualizacaoEl.textContent = ''; return; }
    const data = d.toLocaleDateString('pt-BR');
    const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    contratosAnuaisUltimaAtualizacaoEl.textContent = `Última atualização: ${data} às ${hora}`;
}

const contratosAnuaisBodyPorMarco = {
    30: document.getElementById('contratos-anuais-lista-30'),
    20: document.getElementById('contratos-anuais-lista-20'),
    10: document.getElementById('contratos-anuais-lista-10'),
};

function renderContratosAnuaisProgress(p) {
    if (!contratosAnuaisResultado) return;
    const pct = p.total ? Math.round((p.verificados / p.total) * 100) : 0;
    contratosAnuaisResultado.innerHTML = `
        <div style="margin-bottom:.5rem">⏳ Verificando contratos... ${p.verificados}/${p.total} (${pct}%) — pode levar mais de 1 hora</div>
        <div style="background:rgba(255,255,255,0.08);border-radius:50px;height:8px;overflow:hidden;margin-bottom:.8rem">
            <div style="background:#3b82f6;height:100%;width:${pct}%;transition:width .3s"></div>
        </div>
        <div>📆 Vencendo em 30/20/10 dias encontrados até agora: <strong style="color:var(--text-1)">${p.encontrados || 0}</strong></div>
    `;
}

function linhaContratoAnual(i) {
    const vence = i.vigencia_ate ? new Date(i.vigencia_ate).toLocaleDateString('pt-BR') : '-';
    return `
        <tr>
            <td>
                <div style="font-weight:500;color:var(--text-1)">${i.nome || '-'}</div>
                <div style="font-size:.75rem;color:var(--text-3)">${i.telefone}</div>
            </td>
            <td style="color:var(--text-2);font-size:.85rem">${i.matricula || '-'}</td>
            <td style="color:var(--text-2);font-size:.85rem">${i.descricao_plano || '-'}</td>
            <td style="text-align:right;color:var(--text-2)">${vence}</td>
            <td style="text-align:right">
                <button type="button" class="btn-danger btn-excluir-contrato-anual" data-telefone="${i.telefone}" data-nome="${i.nome || i.telefone}" style="padding:.35rem .6rem;font-size:.75rem" title="Excluir da lista e remover a etiqueta">🗑️</button>
            </td>
        </tr>
    `;
}

async function carregarUltimaAtualizacaoContratosAnuais() {
    try {
        const res = await fetch('/api/pacto/contratos-anuais/status');
        const status = await res.json();
        if (!status.running) formatarUltimaAtualizacaoContratosAnuais(status.ultima_atualizacao);
    } catch (e) { /* silencioso — não é crítico, só o texto informativo */ }
}

async function loadContratosAnuais() {
    if (!contratosAnuaisBodyPorMarco[30]) return;
    carregarUltimaAtualizacaoContratosAnuais();
    try {
        const res = await fetch('/api/pacto/contratos-anuais');
        const lista = await res.json();
        for (const marco of [30, 20, 10]) {
            const body = contratosAnuaisBodyPorMarco[marco];
            if (!body) continue;
            const doMarco = lista.filter(i => i.marco === marco);
            body.innerHTML = doMarco.length
                ? doMarco.map(linhaContratoAnual).join('')
                : `<tr><td colspan="5" style="padding:1.5rem;text-align:center;color:var(--text-3)">Ninguém vencendo em ${marco} dias.</td></tr>`;
        }
    } catch (e) {
        const erro = '<tr><td colspan="5" style="padding:1.5rem;text-align:center;color:var(--text-3)">Erro ao carregar.</td></tr>';
        for (const marco of [30, 20, 10]) if (contratosAnuaisBodyPorMarco[marco]) contratosAnuaisBodyPorMarco[marco].innerHTML = erro;
    }
}

async function excluirContratoAnual(telefone, nome) {
    if (!confirm(`Excluir "${nome}" da lista de contratos vencendo e remover a etiqueta?`)) return;
    try {
        const res = await fetch(`/api/pacto/contratos-anuais/${encodeURIComponent(telefone)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Falha ao excluir');
        showToast('Removido', '', 'success', 2000);
        loadContratosAnuais();
    } catch (err) {
        showToast('Erro', 'Não foi possível remover', 'error');
    }
}

Object.values(contratosAnuaisBodyPorMarco).forEach(tbody => {
    tbody?.addEventListener('click', (e) => {
        const btn = e.target.closest('.btn-excluir-contrato-anual');
        if (!btn) return;
        excluirContratoAnual(btn.dataset.telefone, btn.dataset.nome);
    });
});

btnContratosAnuais?.addEventListener('click', async () => {
    btnContratosAnuais.disabled = true;
    btnContratosAnuais.textContent = '⏳ Atualizando...';
    try {
        const res = await fetch('/api/pacto/contratos-anuais/atualizar', { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao iniciar');
        renderContratosAnuaisProgress({ total: 0, verificados: 0, encontrados: 0 });
    } catch (e) {
        showToast('Erro', e.message, 'error');
        btnContratosAnuais.disabled = false;
        btnContratosAnuais.textContent = '🔄 Atualizar Lista';
    }
});

socket.on('pacto_contratos_anuais_progress', renderContratosAnuaisProgress);

socket.on('pacto_contratos_anuais_done', (p) => {
    if (btnContratosAnuais) {
        btnContratosAnuais.disabled = false;
        btnContratosAnuais.textContent = '🔄 Atualizar Lista';
    }
    showToast('Atualização concluída!', `${p.encontrados || 0} contrato(s) anual(is) vencendo em 30/20/10 dias.`, 'success', 6000);
    formatarUltimaAtualizacaoContratosAnuais(p.ultima_atualizacao);
    loadContratosAnuais();
});

// =====================================
// INTEGRAÇÃO — AGENDA DE AVALIAÇÃO FÍSICA
// =====================================
const btnAgendaAvaliacao = document.getElementById('btn-agenda-avaliacao');
const btnAgendaAvaliacaoToggle = document.getElementById('btn-agenda-avaliacao-toggle');
const agendaAvaliacaoTabela = document.getElementById('agenda-avaliacao-tabela');
const agendaAvaliacaoResultado = document.getElementById('agenda-avaliacao-resultado');
const agendaAvaliacaoUltimaAtualizacaoEl = document.getElementById('agenda-avaliacao-ultima-atualizacao');
const agendaAvaliacaoBody = document.getElementById('agenda-avaliacao-lista');

// Lista de contatos começa recolhida — só o resumo (contagens) fica visível
// de cara, mesmo padrão do "Ver relatório detalhado" da Situação Financeira.
btnAgendaAvaliacaoToggle?.addEventListener('click', () => {
    const aberto = agendaAvaliacaoTabela?.classList.toggle('hidden') === false;
    btnAgendaAvaliacaoToggle.textContent = aberto ? '▲ Esconder contatos' : '▼ Ver contatos';
});
const modalEditarAgendaAvaliacaoOverlay = document.getElementById('modal-editar-agenda-avaliacao-overlay');
const editarAgendaAvaliacaoTelefone = document.getElementById('editar-agenda-avaliacao-telefone');
const editarAgendaAvaliacaoNome = document.getElementById('editar-agenda-avaliacao-nome');
const editarAgendaAvaliacaoMatricula = document.getElementById('editar-agenda-avaliacao-matricula');
const editarAgendaAvaliacaoHorario = document.getElementById('editar-agenda-avaliacao-horario');
const editarAgendaAvaliacaoProfessor = document.getElementById('editar-agenda-avaliacao-professor');
const btnEditarAgendaAvaliacaoSalvar = document.getElementById('btn-editar-agenda-avaliacao-salvar');
let agendaAvaliacaoEditandoId = null;

function fecharEditarAgendaAvaliacao() {
    agendaAvaliacaoEditandoId = null;
    modalEditarAgendaAvaliacaoOverlay?.classList.remove('open');
}
document.getElementById('modal-editar-agenda-avaliacao-fechar')?.addEventListener('click', fecharEditarAgendaAvaliacao);

btnEditarAgendaAvaliacaoSalvar?.addEventListener('click', async () => {
    if (!agendaAvaliacaoEditandoId) return;
    try {
        const res = await fetch(`/api/agenda-avaliacao/${encodeURIComponent(agendaAvaliacaoEditandoId)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                nome: editarAgendaAvaliacaoNome.value,
                matricula: editarAgendaAvaliacaoMatricula.value,
                horario: editarAgendaAvaliacaoHorario.value,
                professor: editarAgendaAvaliacaoProfessor.value,
                telefone: editarAgendaAvaliacaoTelefone.value,
            })
        });
        if (!res.ok) {
            const corpo = await res.json().catch(() => ({}));
            throw new Error(corpo.error || 'Falha ao salvar');
        }
        showToast('Salvo', '', 'success', 2000);
        fecharEditarAgendaAvaliacao();
        loadAgendaAvaliacao();
    } catch (err) {
        showToast('Erro', err.message || 'Não foi possível salvar', 'error');
    }
});

function formatarUltimaAtualizacaoAgenda(iso) {
    if (!agendaAvaliacaoUltimaAtualizacaoEl) return;
    if (!iso) { agendaAvaliacaoUltimaAtualizacaoEl.textContent = ''; return; }
    const d = new Date(iso);
    if (isNaN(d)) { agendaAvaliacaoUltimaAtualizacaoEl.textContent = ''; return; }
    const data = d.toLocaleDateString('pt-BR');
    const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    agendaAvaliacaoUltimaAtualizacaoEl.textContent = `Última atualização: ${data} às ${hora}`;
}

function renderAgendaAvaliacaoResultado(p) {
    if (!agendaAvaliacaoResultado) return;
    if (p.erro) {
        agendaAvaliacaoResultado.innerHTML = `<span style="color:var(--red)">❌ ${p.erro}</span>`;
        return;
    }
    agendaAvaliacaoResultado.innerHTML = `
        <div>📋 ${p.total} agendamento(s) hoje · 🏷️ ${p.encontrados} etiquetado(s)${p.sem_whatsapp ? ` · ⚠️ ${p.sem_whatsapp} sem contato correlacionado` : ''}</div>
    `;
}

async function carregarUltimaAtualizacaoAgenda() {
    try {
        const res = await fetch('/api/agenda-avaliacao/status');
        const status = await res.json();
        if (!status.running) {
            formatarUltimaAtualizacaoAgenda(status.ultima_atualizacao);
            if (status.total || status.erro) renderAgendaAvaliacaoResultado(status);
        }
    } catch (e) { /* silencioso — só o texto informativo */ }
}

// Coluna "Resposta do aluno": acompanha a confirmação desde a fila de envio
// até o que o aluno respondeu (ver tratarRespostaConfirmacaoAF no backend).
// Quem cancelou pra remarcar some da lista, igual a qualquer cancelado.
function respostaAlunoAgendaAvaliacao(i) {
    if (i.resposta_aluno === 'confirmado') {
        if (!i.resposta_erro) return '<span style="color:var(--green)">✅ Confirmou</span>';
        const erro = String(i.resposta_erro).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
        return `<span style="color:var(--green)">✅ Confirmou</span><div style="color:var(--red);font-size:.72rem;cursor:help" title="${erro}">⚠️ Não gravou na Agenda</div>`;
    }
    if (i.resposta_aluno === 'remarcar_pendente') {
        const erroCancelamento = i.resposta_erro
            ? `<div style="color:var(--red);font-size:.72rem;cursor:help" title="${String(i.resposta_erro).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}">⚠️ Não cancelou na Agenda</div>` : '';
        return `<span style="color:#f59e0b">📅 Quer remarcar</span>${erroCancelamento}`;
    }
    if (i.confirmacao_enviada_em) return '<span style="color:var(--text-3)">⏳ Aguardando resposta</span>';
    if (i.confirmacao_solicitada_em) return '<span style="color:var(--text-3)">🕒 Na fila de envio</span>';
    return '<span style="color:var(--text-3)">-</span>';
}

// Coluna "MQV": respondeu dentro dos 10 dias antes da avaliação, ou em que
// ponto está a cobrança (ver processarCobrancaMQV no backend).
function mqvAgendaAvaliacao(i) {
    if (!i.telefone) return '<span style="color:var(--text-3)">-</span>';
    if (i.mqv_valido) {
        const d = new Date(i.mqv_respondido_em);
        const quando = isNaN(d) ? '' : d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
        return `<span style="color:var(--green)">✅ Respondido${quando ? ` (${quando})` : ''}</span>`;
    }
    const enviados = i.mqv_enviados || 0;
    const proxima = i.mqv_proxima ? `<div style="color:var(--text-3);font-size:.72rem">próxima: ${i.mqv_proxima}</div>` : '';
    if (enviados > 0) return `<span style="color:#f59e0b">📨 Cobrado ${enviados}/${i.mqv_total || 6}</span>${proxima}`;
    if (i.mqv_proxima) return `<span style="color:var(--text-3)">🕒 1ª cobrança ${i.mqv_proxima}</span>`;
    return '<span style="color:var(--red)">⚠️ Não respondeu</span>';
}

const btnMqvCobrancaToggle = document.getElementById('btn-mqv-cobranca-toggle');
let mqvCobrancaAtiva = true;
function renderMqvCobrancaToggle() {
    if (btnMqvCobrancaToggle) btnMqvCobrancaToggle.textContent = `📝 Cobrança do MQV: ${mqvCobrancaAtiva ? 'Ligada' : 'Desligada'}`;
}
async function carregarMqvCobrancaConfig() {
    try {
        const res = await fetch('/api/agenda-avaliacao/mqv-config');
        mqvCobrancaAtiva = !!(await res.json()).ativa;
        renderMqvCobrancaToggle();
    } catch (e) { /* silencioso — só o rótulo do botão */ }
}
btnMqvCobrancaToggle?.addEventListener('click', async () => {
    const ativar = !mqvCobrancaAtiva;
    if (!ativar && !confirm('Desligar a cobrança automática do MQV? Ninguém mais recebe as cobranças até ligar de novo.')) return;
    try {
        const res = await fetch('/api/agenda-avaliacao/mqv-config', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ativa: ativar }),
        });
        if (!res.ok) throw new Error('Falha ao salvar');
        mqvCobrancaAtiva = !!(await res.json()).ativa;
        renderMqvCobrancaToggle();
        showToast('Cobrança do MQV', mqvCobrancaAtiva ? 'Ligada' : 'Desligada', 'success', 2500);
    } catch (e) {
        showToast('Erro', 'Não foi possível salvar', 'error');
    }
});

async function loadAgendaAvaliacao() {
    if (!agendaAvaliacaoBody) return;
    carregarMqvCobrancaConfig();
    carregarUltimaAtualizacaoAgenda();
    try {
        const res = await fetch('/api/agenda-avaliacao');
        const lista = await res.json();
        const hojeYMD = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }); // YYYY-MM-DD
        agendaAvaliacaoBody.innerHTML = lista.length
            ? lista.map(i => `
                <tr>
                    <td>
                        <div style="font-weight:500;color:var(--text-1)">${i.nome || '-'}</div>
                        <div style="font-size:.75rem;color:${i.telefone ? 'var(--text-3)' : 'var(--red)'}">${i.telefone || '⚠️ Matrícula não encontrada nos Contatos'}</div>
                    </td>
                    <td style="color:var(--text-2);font-size:.85rem">${i.matricula || '-'}</td>
                    <td style="color:var(--text-2);font-size:.85rem">${i.data ? (i.data === hojeYMD ? 'Hoje' : 'Amanhã') : '-'}</td>
                    <td style="color:var(--text-2);font-size:.85rem">${i.horario || '-'}</td>
                    <td style="color:var(--text-2);font-size:.85rem">${i.professor || '-'}</td>
                    <td style="font-size:.8rem;white-space:nowrap">${respostaAlunoAgendaAvaliacao(i)}</td>
                    <td style="font-size:.8rem;white-space:nowrap">${mqvAgendaAvaliacao(i)}</td>
                    <td style="text-align:right;white-space:nowrap">
                        <button type="button" class="btn-secondary btn-editar-agenda-avaliacao" data-appointment-id="${i.appointment_id}" data-telefone="${i.telefone || ''}" data-nome="${i.nome || ''}" data-matricula="${i.matricula || ''}" data-horario="${i.horario || ''}" data-professor="${i.professor || ''}" style="padding:.35rem .6rem;font-size:.75rem" title="Editar antes de disparar">✏️</button>
                        <button type="button" class="btn-danger btn-excluir-agenda-avaliacao" data-appointment-id="${i.appointment_id}" data-nome="${i.nome || i.telefone || 'esse agendamento'}" style="padding:.35rem .6rem;font-size:.75rem" title="Excluir da lista e remover a etiqueta Agendamento AF">🗑️</button>
                    </td>
                </tr>
            `).join('')
            : '<tr><td colspan="8" style="padding:1.5rem;text-align:center;color:var(--text-3)">Nenhuma avaliação agendada pras próximas 24 horas.</td></tr>';
    } catch (e) {
        agendaAvaliacaoBody.innerHTML = '<tr><td colspan="8" style="padding:1.5rem;text-align:center;color:var(--text-3)">Erro ao carregar.</td></tr>';
    }
}

agendaAvaliacaoBody?.addEventListener('click', async (e) => {
    const btnEditar = e.target.closest('.btn-editar-agenda-avaliacao');
    if (btnEditar) {
        agendaAvaliacaoEditandoId = btnEditar.dataset.appointmentId;
        if (editarAgendaAvaliacaoTelefone) editarAgendaAvaliacaoTelefone.value = btnEditar.dataset.telefone || '';
        if (editarAgendaAvaliacaoNome) editarAgendaAvaliacaoNome.value = btnEditar.dataset.nome || '';
        if (editarAgendaAvaliacaoMatricula) editarAgendaAvaliacaoMatricula.value = btnEditar.dataset.matricula || '';
        if (editarAgendaAvaliacaoHorario) editarAgendaAvaliacaoHorario.value = btnEditar.dataset.horario || '';
        if (editarAgendaAvaliacaoProfessor) editarAgendaAvaliacaoProfessor.value = btnEditar.dataset.professor || '';
        modalEditarAgendaAvaliacaoOverlay?.classList.add('open');
        return;
    }

    const btn = e.target.closest('.btn-excluir-agenda-avaliacao');
    if (!btn) return;
    if (!confirm(`Excluir "${btn.dataset.nome}" da lista e remover a etiqueta "Agendamento AF"?`)) return;
    try {
        const res = await fetch(`/api/agenda-avaliacao/${encodeURIComponent(btn.dataset.appointmentId)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Falha ao excluir');
        showToast('Removido', '', 'success', 2000);
        loadAgendaAvaliacao();
    } catch (err) {
        showToast('Erro', 'Não foi possível remover', 'error');
    }
});

btnAgendaAvaliacao?.addEventListener('click', async () => {
    btnAgendaAvaliacao.disabled = true;
    btnAgendaAvaliacao.textContent = '⏳ Atualizando...';
    try {
        const res = await fetch('/api/agenda-avaliacao/atualizar', { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao iniciar');
        if (agendaAvaliacaoResultado) agendaAvaliacaoResultado.innerHTML = '⏳ Buscando agenda do dia...';
    } catch (e) {
        showToast('Erro', e.message, 'error');
        btnAgendaAvaliacao.disabled = false;
        btnAgendaAvaliacao.textContent = '🔄 Atualizar Lista';
    }
});

socket.on('agenda_avaliacao_progress', (p) => {
    if (!p.running) return;
    if (agendaAvaliacaoResultado) agendaAvaliacaoResultado.innerHTML = '⏳ Buscando agenda do dia...';
});

socket.on('agenda_avaliacao_done', (p) => {
    if (btnAgendaAvaliacao) {
        btnAgendaAvaliacao.disabled = false;
        btnAgendaAvaliacao.textContent = '🔄 Atualizar Lista';
    }
    renderAgendaAvaliacaoResultado(p);
    formatarUltimaAtualizacaoAgenda(p.ultima_atualizacao);
    if (!p.erro) showToast('Agenda atualizada!', `${p.encontrados} aluno(s) etiquetado(s) com "Agendamento AF".`, 'success', 5000);
    loadAgendaAvaliacao();
});

socket.on('agenda_avaliacao_resposta', () => loadAgendaAvaliacao());

// =====================================
// SORTEIO RESGATE EX-ALUNOS
// =====================================
const btnResgateExAlunosSortear = document.getElementById('btn-resgate-exalunos-sortear');
const btnResgateExAlunosToggle = document.getElementById('btn-resgate-exalunos-toggle');
const resgateExAlunosListaWrap = document.getElementById('resgate-exalunos-lista-wrap');
const resgateExAlunosListaBody = document.getElementById('resgate-exalunos-lista');
const resgateExAlunosResultado = document.getElementById('resgate-exalunos-resultado');
const resgateExAlunosUltimaExecucaoEl = document.getElementById('resgate-exalunos-ultima-execucao');
const resgateExAlunosQuantidadeInput = document.getElementById('resgate-exalunos-quantidade');
const resgateExAlunosDiasSemRepetirInput = document.getElementById('resgate-exalunos-dias-sem-repetir');
const btnResgateExAlunosSalvarConfig = document.getElementById('btn-resgate-exalunos-salvar-config');

btnResgateExAlunosToggle?.addEventListener('click', () => {
    if (!resgateExAlunosListaWrap) return;
    const aberto = resgateExAlunosListaWrap.style.display !== 'none';
    resgateExAlunosListaWrap.style.display = aberto ? 'none' : 'block';
    btnResgateExAlunosToggle.textContent = aberto ? '▼ Ver sorteados de hoje' : '▲ Esconder sorteados de hoje';
});

async function loadResgateExAlunosConfig() {
    try {
        const res = await fetch('/api/resgate-exalunos/config');
        const config = await res.json();
        if (resgateExAlunosQuantidadeInput) resgateExAlunosQuantidadeInput.value = config.quantidade;
        if (resgateExAlunosDiasSemRepetirInput) resgateExAlunosDiasSemRepetirInput.value = config.diasSemRepetir;
    } catch (e) {
        console.error('Erro ao carregar config do sorteio de resgate ex-alunos', e);
    }
}

btnResgateExAlunosSalvarConfig?.addEventListener('click', async () => {
    const quantidade = Number(resgateExAlunosQuantidadeInput?.value);
    const diasSemRepetir = Number(resgateExAlunosDiasSemRepetirInput?.value);
    try {
        const res = await fetch('/api/resgate-exalunos/config', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ quantidade, diasSemRepetir }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao salvar configuração');
        showToast('Configuração salva', '', 'success', 3000);
    } catch (e) {
        showToast('Erro', e.message, 'error');
    }
});

function formatarUltimaExecucaoResgateExAlunos(iso) {
    if (!resgateExAlunosUltimaExecucaoEl) return;
    if (!iso) { resgateExAlunosUltimaExecucaoEl.textContent = ''; return; }
    const d = new Date(iso);
    if (isNaN(d)) { resgateExAlunosUltimaExecucaoEl.textContent = ''; return; }
    const data = d.toLocaleDateString('pt-BR');
    const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    resgateExAlunosUltimaExecucaoEl.textContent = `Último sorteio: ${data} às ${hora}`;
}

function renderResgateExAlunosResultado(p) {
    if (!resgateExAlunosResultado) return;
    if (p.erro) {
        resgateExAlunosResultado.innerHTML = `⚠️ Erro no último sorteio: ${p.erro}`;
        return;
    }
    resgateExAlunosResultado.innerHTML = `<div>🎯 ${p.sorteados} aluno(s) sorteado(s) e etiquetado(s) com "Resgate Ex-Aluno".</div>`;
}

async function carregarStatusResgateExAlunos() {
    try {
        const res = await fetch('/api/resgate-exalunos/status');
        const status = await res.json();
        if (!status.running) {
            formatarUltimaExecucaoResgateExAlunos(status.ultima_execucao);
            if (status.total || status.erro) renderResgateExAlunosResultado(status);
        }
    } catch (e) { /* silencioso — só o texto informativo */ }
}

async function loadResgateExAlunosSorteados() {
    if (!resgateExAlunosListaBody) return;
    try {
        const res = await fetch('/api/resgate-exalunos/sorteados-hoje');
        const lista = await res.json();
        resgateExAlunosListaBody.innerHTML = lista.length
            ? lista.map(i => `
                <tr>
                    <td style="color:var(--text-1)">${i.nome || i.telefone || '-'}</td>
                    <td style="color:var(--text-2);font-size:.85rem">${i.matricula || '-'}</td>
                    <td style="color:var(--text-2);font-size:.85rem">${new Date(i.sorteado_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</td>
                </tr>
            `).join('')
            : '<tr><td colspan="3" style="padding:1.5rem;text-align:center;color:var(--text-3)">Nenhum sorteio hoje ainda.</td></tr>';
    } catch (e) {
        resgateExAlunosListaBody.innerHTML = '<tr><td colspan="3" style="padding:1.5rem;text-align:center;color:var(--text-3)">Erro ao carregar.</td></tr>';
    }
}

function loadResgateExAlunos() {
    loadResgateExAlunosConfig();
    carregarStatusResgateExAlunos();
    loadResgateExAlunosSorteados();
}

btnResgateExAlunosSortear?.addEventListener('click', async () => {
    btnResgateExAlunosSortear.disabled = true;
    btnResgateExAlunosSortear.textContent = '⏳ Sorteando...';
    try {
        const res = await fetch('/api/resgate-exalunos/sortear', { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao iniciar sorteio');
        if (resgateExAlunosResultado) resgateExAlunosResultado.innerHTML = '⏳ Sorteando ex-alunos...';
    } catch (e) {
        showToast('Erro', e.message, 'error');
        btnResgateExAlunosSortear.disabled = false;
        btnResgateExAlunosSortear.textContent = '🎲 Sortear Agora';
    }
});

socket.on('resgate_exalunos_progress', (p) => {
    if (!p.running) return;
    if (resgateExAlunosResultado) resgateExAlunosResultado.innerHTML = '⏳ Sorteando ex-alunos...';
});

socket.on('resgate_exalunos_done', (p) => {
    if (btnResgateExAlunosSortear) {
        btnResgateExAlunosSortear.disabled = false;
        btnResgateExAlunosSortear.textContent = '🎲 Sortear Agora';
    }
    renderResgateExAlunosResultado(p);
    formatarUltimaExecucaoResgateExAlunos(p.ultima_execucao);
    if (!p.erro) showToast('Sorteio concluído!', `${p.sorteados} aluno(s) etiquetado(s) com "Resgate Ex-Aluno".`, 'success', 5000);
    loadResgateExAlunosSorteados();
});

loadResgateExAlunos();

// =====================================
// PROGRAMAÇÃO DAS INTEGRAÇÕES (Importar Contatos, Situação Financeira, Agenda de Avaliação)
// =====================================
const INTEGRACAO_PROGRAMACAO_LABELS = {
    pacto_importar: 'Importar Contatos do Pacto',
    situacao_financeira: 'Situação Financeira',
    agenda_avaliacao: 'Agenda de Avaliação',
    pacto_ativos: 'Alunos Ativos x Ex-Aluno',
    resgate_exalunos: 'Sorteio Resgate Ex-Alunos',
};
let integracaoProgramacoes = {}; // chave -> { dias, horario, ativo }

const modalIntegracaoProgramacao = document.getElementById('modal-integracao-programacao-overlay');
const integracaoProgramacaoTitulo = document.getElementById('modal-integracao-programacao-titulo');
const integracaoProgramacaoChaveInput = document.getElementById('integracao-programacao-chave');
const integracaoProgramacaoDiasDiv = document.getElementById('integracao-programacao-dias');
const integracaoProgramacaoHorarioInput = document.getElementById('integracao-programacao-horario');
const btnIntegracaoProgramacaoSalvar = document.getElementById('btn-integracao-programacao-salvar');
const btnIntegracaoProgramacaoRemover = document.getElementById('btn-integracao-programacao-remover');
const modalIntegracaoProgramacaoFechar = document.getElementById('modal-integracao-programacao-fechar');

let integracaoProgramacaoDiasSelecionados = [1, 2, 3, 4, 5];

function renderIntegracaoProgramacaoDias() {
    if (!integracaoProgramacaoDiasDiv) return;
    integracaoProgramacaoDiasDiv.innerHTML = DIAS_SEMANA.map((label, d) => `
        <label style="display:flex;align-items:center;gap:.3rem;cursor:pointer;font-size:.82rem">
            <input type="checkbox" class="integracao-programacao-dia" data-dia="${d}" ${integracaoProgramacaoDiasSelecionados.includes(d) ? 'checked' : ''} style="accent-color:var(--green)"> ${label}
        </label>
    `).join('');
}

integracaoProgramacaoDiasDiv?.addEventListener('change', (e) => {
    if (!e.target.classList.contains('integracao-programacao-dia')) return;
    const dia = Number(e.target.dataset.dia);
    if (e.target.checked) { if (!integracaoProgramacaoDiasSelecionados.includes(dia)) integracaoProgramacaoDiasSelecionados.push(dia); }
    else integracaoProgramacaoDiasSelecionados = integracaoProgramacaoDiasSelecionados.filter(d => d !== dia);
});

function renderIntegracaoProgramacaoStatus() {
    document.querySelectorAll('.integracao-programacao-status').forEach(span => {
        const prog = integracaoProgramacoes[span.dataset.chave];
        if (!prog) { span.textContent = ''; return; }
        const diasTxt = prog.dias.length === 7 ? 'todos os dias' : [...prog.dias].sort().map(d => DIAS_SEMANA[d]).join(', ');
        span.textContent = `🗓️ Programado: ${diasTxt} às ${prog.horario}`;
    });
}

async function loadIntegracaoProgramacoes() {
    try {
        const res = await fetch('/api/integracoes/programacoes');
        const linhas = await res.json();
        integracaoProgramacoes = {};
        linhas.forEach(l => { integracaoProgramacoes[l.chave] = l; });
        renderIntegracaoProgramacaoStatus();
    } catch (e) {
        console.error('Erro ao carregar programações de integração', e);
    }
}
loadIntegracaoProgramacoes();

document.querySelectorAll('.btn-integracao-programar').forEach(btn => {
    btn.addEventListener('click', () => {
        const chave = btn.dataset.chave;
        const prog = integracaoProgramacoes[chave];
        if (integracaoProgramacaoTitulo) integracaoProgramacaoTitulo.textContent = `🗓️ Programação — ${INTEGRACAO_PROGRAMACAO_LABELS[chave] || chave}`;
        if (integracaoProgramacaoChaveInput) integracaoProgramacaoChaveInput.value = chave;
        if (integracaoProgramacaoHorarioInput) integracaoProgramacaoHorarioInput.value = prog?.horario || '06:00';
        integracaoProgramacaoDiasSelecionados = prog ? [...prog.dias] : [1, 2, 3, 4, 5];
        renderIntegracaoProgramacaoDias();
        if (btnIntegracaoProgramacaoRemover) btnIntegracaoProgramacaoRemover.style.display = prog ? 'inline-flex' : 'none';
        modalIntegracaoProgramacao?.classList.add('open');
    });
});

modalIntegracaoProgramacaoFechar?.addEventListener('click', () => modalIntegracaoProgramacao?.classList.remove('open'));
modalIntegracaoProgramacao?.addEventListener('click', (e) => { if (e.target === modalIntegracaoProgramacao) modalIntegracaoProgramacao.classList.remove('open'); });

btnIntegracaoProgramacaoSalvar?.addEventListener('click', async () => {
    const chave = integracaoProgramacaoChaveInput?.value;
    const horario = integracaoProgramacaoHorarioInput?.value || '';
    if (!chave) return;
    if (integracaoProgramacaoDiasSelecionados.length === 0) { showToast('Erro', 'Escolha pelo menos um dia da semana.', 'error'); return; }
    if (!horario) { showToast('Erro', 'Escolha um horário.', 'error'); return; }
    try {
        const res = await fetch(`/api/integracoes/programacoes/${chave}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ dias: integracaoProgramacaoDiasSelecionados, horario }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao salvar programação');
        await loadIntegracaoProgramacoes();
        modalIntegracaoProgramacao?.classList.remove('open');
        showToast('Programação salva', `${INTEGRACAO_PROGRAMACAO_LABELS[chave] || chave} vai rodar sozinha nos dias/horário escolhidos.`, 'success', 4000);
    } catch (e) {
        showToast('Erro', e.message, 'error');
    }
});

btnIntegracaoProgramacaoRemover?.addEventListener('click', async () => {
    const chave = integracaoProgramacaoChaveInput?.value;
    if (!chave) return;
    if (!confirm('Remover a programação dessa integração? Ela só vai rodar quando você clicar manualmente.')) return;
    try {
        await fetch(`/api/integracoes/programacoes/${chave}`, { method: 'DELETE' });
        await loadIntegracaoProgramacoes();
        modalIntegracaoProgramacao?.classList.remove('open');
        showToast('Programação removida', '', 'info', 3000);
    } catch (e) {
        showToast('Erro', 'Não foi possível remover a programação', 'error');
    }
});

// =====================================
// AUTOMAÇÃO (sequência disparada por etiqueta)
// =====================================
const automacoesLista = document.getElementById('automacoes-lista');
const btnNovaAutomacao = document.getElementById('btn-nova-automacao');
const modalNovaAutomacao = document.getElementById('modal-nova-automacao-overlay');
const novaAutomacaoNome = document.getElementById('nova-automacao-nome');
const novaAutomacaoEtiqueta = document.getElementById('nova-automacao-etiqueta');
const novaAutomacaoHorarioInicio = document.getElementById('nova-automacao-horario-inicio');
const novaAutomacaoHorarioFim = document.getElementById('nova-automacao-horario-fim');
const modalEtapasAutomacao = document.getElementById('modal-etapas-automacao');
const modalEtapasTitulo = document.getElementById('modal-etapas-titulo');
const etapasHorarioInicio = document.getElementById('etapas-horario-inicio');
const etapasHorarioFim = document.getElementById('etapas-horario-fim');
const etapasAutomacaoLista = document.getElementById('etapas-automacao-lista');
const btnAddEtapa = document.getElementById('btn-add-etapa');
const btnSalvarEtapas = document.getElementById('btn-salvar-etapas');

let automacoesGlobais = [];
let automacaoEditandoId = null;
let etapasEditando = [];
let removerEtiquetaAoConcluir = true;

async function loadAutomacoes() {
    if (!automacoesLista) return;
    try {
        const res = await fetch('/api/automacoes');
        automacoesGlobais = await res.json();
        renderAutomacoesLista();
    } catch (e) {
        automacoesLista.innerHTML = '<div style="padding:2rem;text-align:center;color:var(--text-3)">Erro ao carregar automações.</div>';
    }
}

function renderAutomacoesLista() {
    if (!automacoesLista) return;
    if (automacoesGlobais.length === 0) {
        automacoesLista.innerHTML = '<div style="padding:2rem;text-align:center;color:var(--text-3)">Nenhuma automação criada ainda. Crie a primeira!</div>';
        return;
    }
    automacoesLista.innerHTML = automacoesGlobais.map(a => {
        const etiquetaChip = a.etiqueta_nome
            ? etiquetaChipHtml({ id: a.etiqueta_id, nome: a.etiqueta_nome, cor: a.etiqueta_cor || '#25D366' }, false)
            : '<span style="color:var(--text-3);font-size:.75rem">Etiqueta removida</span>';
        return `
            <div class="card glass" style="padding:1.1rem 1.3rem;display:flex;align-items:center;gap:1rem;flex-wrap:wrap" data-automacao-id="${a.id}">
                <div style="flex:1;min-width:200px">
                    <div style="font-weight:600;color:var(--text-1);font-size:.95rem;margin-bottom:.3rem">${a.nome}</div>
                    <div style="display:flex;align-items:center;gap:.5rem;flex-wrap:wrap">
                        ${etiquetaChip}
                        <span style="font-size:.75rem;color:var(--text-3)">${a.total_etapas} etapa${a.total_etapas !== 1 ? 's' : ''}</span>
                        <span style="font-size:.75rem;color:var(--text-3)">•</span>
                        <span style="font-size:.75rem;color:var(--text-3)">${a.total_ativos} contato${a.total_ativos !== 1 ? 's' : ''} em andamento</span>
                        ${a.horario_inicio && a.horario_fim ? `<span style="font-size:.75rem;color:var(--text-3)">• 🕐 ${a.horario_inicio}–${a.horario_fim}</span>` : ''}
                    </div>
                </div>
                <label style="display:flex;align-items:center;gap:.4rem;font-size:.78rem;color:var(--text-3);cursor:pointer">
                    <input type="checkbox" class="automacao-toggle-ativo" data-id="${a.id}" ${a.ativo ? 'checked' : ''} style="accent-color:var(--green);width:16px;height:16px">
                    Ativa
                </label>
                <button type="button" class="btn-secondary btn-editar-automacao" data-id="${a.id}" style="padding:.5rem .7rem;font-size:.82rem" title="Editar nome, etiqueta e horário">✏️ Editar</button>
                <button type="button" class="btn-secondary btn-config-etapas" data-id="${a.id}" data-nome="${a.nome}" style="padding:.5rem .8rem;font-size:.82rem">⚙️ Configurar Etapas</button>
                <button type="button" class="btn-secondary btn-ver-contatos-automacao" data-id="${a.id}" data-nome="${a.nome}" style="padding:.5rem .7rem;font-size:.82rem" title="Ver quem tem a etiqueta e o status de cada um (já importado ou aguardando)">👥 Ver Contatos</button>
                <button type="button" class="btn-secondary btn-importar-lista-automacao" data-id="${a.id}" data-nome="${a.nome}" style="padding:.5rem .7rem;font-size:.82rem" title="Sincroniza a fila com quem tem a etiqueta agora — quem perdeu a etiqueta sai, quem ganhou entra">📥 Importar Lista</button>
                <button type="button" class="btn-danger btn-excluir-automacao" data-id="${a.id}" style="padding:.5rem .7rem;font-size:.82rem">🗑️</button>
            </div>
        `;
    }).join('');
}

automacoesLista?.addEventListener('change', async (e) => {
    const toggle = e.target.closest('.automacao-toggle-ativo');
    if (!toggle) return;
    try {
        await fetch(`/api/automacoes/${toggle.dataset.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ativo: toggle.checked })
        });
        showToast(toggle.checked ? 'Automação ativada' : 'Automação pausada', '', 'success', 2000);
    } catch (e) {
        showToast('Erro', 'Não foi possível atualizar a automação', 'error');
    }
});

async function importarListaParaAutomacao(automacaoId) {
    const res = await fetch(`/api/automacoes/${automacaoId}/importar-contatos`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao importar');
    return data;
}

async function sincronizarListaAutomacao(btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Importando...';
    try {
        const data = await importarListaParaAutomacao(btn.dataset.id);
        const partes = [];
        if (data.importados > 0) partes.push(`${data.importados} novo(s)`);
        if (data.removidos > 0) partes.push(`${data.removidos} removido(s) (não tem mais a etiqueta)`);
        showToast('Lista sincronizada!', partes.length ? partes.join(' · ') : 'Nenhuma mudança — fila já batia com a etiqueta.', 'success', 4000);
    } catch (err) {
        showToast('Erro', err.message, 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = '📥 Importar Lista';
    }
}

automacoesLista?.addEventListener('click', async (e) => {
    const btnEditar = e.target.closest('.btn-editar-automacao');
    if (btnEditar) {
        const automacao = automacoesGlobais.find(a => String(a.id) === btnEditar.dataset.id);
        if (automacao) abrirEditarAutomacao(automacao);
        return;
    }

    const btnConfig = e.target.closest('.btn-config-etapas');
    if (btnConfig) { abrirConfigurarEtapas(btnConfig.dataset.id, btnConfig.dataset.nome); return; }

    const btnVerContatos = e.target.closest('.btn-ver-contatos-automacao');
    if (btnVerContatos) { abrirContatosComEtiqueta(btnVerContatos.dataset.id, btnVerContatos.dataset.nome); return; }

    const btnImportarLista = e.target.closest('.btn-importar-lista-automacao');
    if (btnImportarLista) { await sincronizarListaAutomacao(btnImportarLista); return; }

    const btnExcluir = e.target.closest('.btn-excluir-automacao');
    if (btnExcluir) {
        if (!confirm('Excluir esta automação? Contatos em andamento nela vão parar de receber as próximas etapas.')) return;
        try {
            await fetch(`/api/automacoes/${btnExcluir.dataset.id}`, { method: 'DELETE' });
            showToast('Automação excluída', '', 'success', 2000);
            loadAutomacoes();
        } catch (e) {
            showToast('Erro', 'Não foi possível excluir a automação', 'error');
        }
    }
});

// ---- Modal: Criar/Editar Automação ----
// Mesmo modal serve pros dois modos — automacaoModalEditandoId null = criando
// (POST), preenchido = editando (PUT). Nome e etiqueta que dispara só dava
// pra definir na criação antes; horário já era editável dentro de
// "Configurar Etapas" (etapasHorarioInicio/Fim), mas não tinha como corrigir
// nome/etiqueta depois sem excluir e recriar a automação inteira.
const modalNovaAutomacaoTitulo = document.getElementById('modal-nova-automacao-titulo');
const btnNovaAutomacaoCriar = document.getElementById('btn-nova-automacao-criar');
let automacaoModalEditandoId = null;

function abrirNovaAutomacao() {
    automacaoModalEditandoId = null;
    if (modalNovaAutomacaoTitulo) modalNovaAutomacaoTitulo.textContent = '➕ Criar Automação';
    if (btnNovaAutomacaoCriar) btnNovaAutomacaoCriar.textContent = 'Criar';
    if (novaAutomacaoNome) novaAutomacaoNome.value = '';
    if (novaAutomacaoHorarioInicio) novaAutomacaoHorarioInicio.value = '';
    if (novaAutomacaoHorarioFim) novaAutomacaoHorarioFim.value = '';
    if (novaAutomacaoEtiqueta) {
        novaAutomacaoEtiqueta.innerHTML = '<option value="">Selecione uma etiqueta...</option>' +
            todasEtiquetas.map(e => `<option value="${e.id}">${e.nome}</option>`).join('');
    }
    modalNovaAutomacao?.classList.add('open');
}
btnNovaAutomacao?.addEventListener('click', abrirNovaAutomacao);

function abrirEditarAutomacao(automacao) {
    automacaoModalEditandoId = automacao.id;
    if (modalNovaAutomacaoTitulo) modalNovaAutomacaoTitulo.textContent = `✏️ Editar — ${automacao.nome}`;
    if (btnNovaAutomacaoCriar) btnNovaAutomacaoCriar.textContent = 'Salvar';
    if (novaAutomacaoNome) novaAutomacaoNome.value = automacao.nome || '';
    if (novaAutomacaoHorarioInicio) novaAutomacaoHorarioInicio.value = automacao.horario_inicio || '';
    if (novaAutomacaoHorarioFim) novaAutomacaoHorarioFim.value = automacao.horario_fim || '';
    if (novaAutomacaoEtiqueta) {
        novaAutomacaoEtiqueta.innerHTML = '<option value="">Selecione uma etiqueta...</option>' +
            todasEtiquetas.map(e => `<option value="${e.id}" ${Number(e.id) === Number(automacao.etiqueta_id) ? 'selected' : ''}>${e.nome}</option>`).join('');
    }
    modalNovaAutomacao?.classList.add('open');
}

document.getElementById('modal-nova-automacao-fechar')?.addEventListener('click', () => modalNovaAutomacao?.classList.remove('open'));

btnNovaAutomacaoCriar?.addEventListener('click', async () => {
    const nome = (novaAutomacaoNome?.value || '').trim();
    const etiqueta_id = novaAutomacaoEtiqueta?.value;
    if (!nome) { showToast('Nome obrigatório', 'Dê um nome para a automação.', 'error'); return; }
    if (!etiqueta_id) { showToast('Etiqueta obrigatória', 'Selecione qual etiqueta dispara essa automação.', 'error'); return; }
    const payload = {
        nome, etiqueta_id: Number(etiqueta_id),
        horario_inicio: novaAutomacaoHorarioInicio?.value || null,
        horario_fim: novaAutomacaoHorarioFim?.value || null
    };
    try {
        if (automacaoModalEditandoId) {
            const res = await fetch(`/api/automacoes/${automacaoModalEditandoId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Erro ao salvar automação');
            modalNovaAutomacao?.classList.remove('open');
            showToast('Automação atualizada!', '', 'success', 3000);
            await loadAutomacoes();
        } else {
            const res = await fetch('/api/automacoes', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const nova = await res.json();
            if (!res.ok) throw new Error(nova.error || 'Erro ao criar automação');
            modalNovaAutomacao?.classList.remove('open');
            showToast('Automação criada!', 'Agora configure as etapas dela.', 'success', 3000);
            await loadAutomacoes();
            abrirConfigurarEtapas(nova.id, nova.nome);
        }
    } catch (e) {
        showToast(automacaoModalEditandoId ? 'Erro ao salvar' : 'Erro ao criar', e.message, 'error');
    }
});

// ---- Modal: Configurar Etapas ----
function etapaVazia() {
    return { texto: '', media_path: null, media_tipo: null, dias_proxima_etapa: 1, unidade_tempo: 'dias', grupo_etiquetas: [], mensagens: [], envio_aleatorio: false };
}

async function abrirConfigurarEtapas(automacaoId, nome) {
    automacaoEditandoId = automacaoId;
    if (modalEtapasTitulo) modalEtapasTitulo.textContent = `⚙️ Etapas — ${nome || ''}`;
    const automacao = automacoesGlobais.find(a => String(a.id) === String(automacaoId));
    if (etapasHorarioInicio) etapasHorarioInicio.value = automacao?.horario_inicio || '';
    if (etapasHorarioFim) etapasHorarioFim.value = automacao?.horario_fim || '';
    removerEtiquetaAoConcluir = automacao?.remove_etiqueta_ao_concluir === undefined || automacao?.remove_etiqueta_ao_concluir === null
        ? true
        : !!automacao.remove_etiqueta_ao_concluir;
    etapasAutomacaoLista.innerHTML = '<div style="padding:2rem;text-align:center;color:var(--text-3)">Carregando etapas...</div>';
    modalEtapasAutomacao?.classList.add('open');
    try {
        await Promise.all([loadEtiquetas(), loadMensagensPersonalizadas()]);
        const res = await fetch(`/api/automacoes/${automacaoId}/etapas`);
        const etapas = await res.json();
        etapasEditando = etapas.length > 0
            ? etapas.map(e => ({ ...e, grupo_etiquetas: e.grupo_etiquetas || [], mensagens: e.mensagens || [], envio_aleatorio: !!e.envio_aleatorio }))
            : [etapaVazia()];
        renderEtapasLista();
    } catch (e) {
        etapasAutomacaoLista.innerHTML = '<div style="padding:2rem;text-align:center;color:var(--red)">Erro ao carregar etapas.</div>';
    }
}

function fecharConfigurarEtapas() {
    automacaoEditandoId = null;
    etapasEditando = [];
    modalEtapasAutomacao?.classList.remove('open');
}
document.getElementById('modal-etapas-fechar')?.addEventListener('click', fecharConfigurarEtapas);
document.getElementById('modal-etapas-fechar-x')?.addEventListener('click', fecharConfigurarEtapas);

// ---- Modal: Contatos com a Etiqueta ----
const modalContatosEtiqueta = document.getElementById('modal-contatos-etiqueta');
const modalContatosEtiquetaTitulo = document.getElementById('modal-contatos-etiqueta-titulo');
const modalContatosEtiquetaLista = document.getElementById('modal-contatos-etiqueta-lista');
const btnAdicionarQuemFalta = document.getElementById('btn-adicionar-quem-falta');
let contatosEtiquetaAutomacaoId = null;

async function abrirContatosComEtiqueta(automacaoId, nomeAutomacao) {
    contatosEtiquetaAutomacaoId = automacaoId;
    if (modalContatosEtiquetaTitulo) modalContatosEtiquetaTitulo.textContent = `👥 Contatos com a Etiqueta — ${nomeAutomacao || ''}`;
    modalContatosEtiquetaLista.innerHTML = '<div style="padding:1.5rem;text-align:center;color:var(--text-3)">Carregando...</div>';
    modalContatosEtiqueta?.classList.add('open');
    await carregarContatosComEtiqueta();
}

async function carregarContatosComEtiqueta() {
    if (!contatosEtiquetaAutomacaoId) return;
    try {
        const res = await fetch(`/api/automacoes/${contatosEtiquetaAutomacaoId}/contatos-com-etiqueta`);
        const contatos = await res.json();
        if (!res.ok) throw new Error(contatos.error || 'Erro ao carregar');
        if (contatos.length === 0) {
            modalContatosEtiquetaLista.innerHTML = '<div style="padding:1.5rem;text-align:center;color:var(--text-3)">Ninguém com essa etiqueta ainda.</div>';
            return;
        }
        modalContatosEtiquetaLista.innerHTML = contatos.map(c => `
            <div class="card glass" style="padding:.7rem .9rem;display:flex;align-items:center;gap:.8rem;flex-wrap:wrap">
                <div style="flex:1;min-width:160px">
                    <div style="font-weight:500;color:var(--text-1);font-size:.88rem">${c.nome}</div>
                    <div style="font-size:.75rem;color:var(--text-3);margin-bottom:.3rem">${c.telefone}</div>
                    <div style="display:flex;gap:.3rem;flex-wrap:wrap">${c.etiquetas.map(e => etiquetaChipHtml(e, false)).join('')}</div>
                    ${c.mensagem_nome ? `<div style="font-size:.72rem;color:var(--text-3);margin-top:.3rem">💬 Mensagem sorteada: <strong style="color:var(--text-2)">${c.mensagem_nome}</strong></div>` : ''}
                </div>
                <span style="font-size:.75rem;font-weight:600;padding:.25rem .6rem;border-radius:50px;white-space:nowrap;${c.matriculado ? 'background:rgba(37,211,102,0.12);color:var(--green)' : 'background:rgba(245,158,11,0.12);color:var(--amber)'}">
                    ${c.matriculado ? '✅ Já importado' : '⏳ Aguardando importar'}
                </span>
            </div>
        `).join('');
    } catch (e) {
        modalContatosEtiquetaLista.innerHTML = '<div style="padding:1.5rem;text-align:center;color:var(--red)">Erro ao carregar contatos.</div>';
    }
}

function fecharContatosComEtiqueta() {
    contatosEtiquetaAutomacaoId = null;
    modalContatosEtiqueta?.classList.remove('open');
}
document.getElementById('modal-contatos-etiqueta-fechar')?.addEventListener('click', fecharContatosComEtiqueta);
document.getElementById('modal-contatos-etiqueta-fechar-x')?.addEventListener('click', fecharContatosComEtiqueta);

btnAdicionarQuemFalta?.addEventListener('click', async () => {
    if (!contatosEtiquetaAutomacaoId) return;
    btnAdicionarQuemFalta.disabled = true;
    btnAdicionarQuemFalta.textContent = '⏳ Importando...';
    try {
        const res = await fetch(`/api/automacoes/${contatosEtiquetaAutomacaoId}/importar-contatos`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao importar');
        showToast('Importado!', `${data.importados} contato(s) adicionado(s) à automação. Nenhuma mensagem foi enviada.`, 'success', 4000);
        await carregarContatosComEtiqueta();
        loadAutomacoes();
    } catch (e) {
        showToast('Erro', e.message, 'error');
    } finally {
        btnAdicionarQuemFalta.disabled = false;
        btnAdicionarQuemFalta.textContent = '📥 Importar Contatos';
    }
});

function renderEtapasLista() {
    if (!etapasAutomacaoLista) return;
    etapasAutomacaoLista.innerHTML = etapasEditando.map((etapa, i) => {
        const ehUltima = i === etapasEditando.length - 1;
        return `
            <div class="card glass" style="padding:1rem;border:1px solid rgba(255,255,255,0.06)" data-etapa-index="${i}">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.6rem">
                    <strong style="color:var(--green);font-size:.85rem">Etapa ${i + 1}${ehUltima ? ' (final)' : ''}</strong>
                    <button type="button" class="btn-danger btn-remover-etapa" data-index="${i}" style="padding:.3rem .6rem;font-size:.75rem">🗑️</button>
                </div>
                <div style="margin-bottom:.6rem;background:rgba(255,255,255,0.02);border-radius:var(--radius-sm);padding:.7rem .8rem">
                    <label style="display:block;font-size:.72rem;color:var(--text-3);margin-bottom:.4rem">🎯 Grupo de Alunos (opcional) — além da etiqueta da automação, só quem também tem uma dessas etiquetas recebe esta etapa</label>
                    <div style="display:flex;gap:.4rem;flex-wrap:wrap;align-items:center;margin-bottom:.4rem">
                        ${(etapa.grupo_etiquetas || []).map(etId => {
                            const et = todasEtiquetas.find(x => x.id === etId);
                            if (!et) return '';
                            return `<span class="etiqueta-chip" style="background:${et.cor}22;color:${et.cor};border:1px solid ${et.cor}55">${et.nome}<button type="button" class="etapa-remover-grupo" data-index="${i}" data-etiqueta-id="${et.id}">×</button></span>`;
                        }).join('')}
                    </div>
                    <select class="etapa-add-grupo" data-index="${i}" style="width:100%;background:var(--input-bg);border:1px solid rgba(255,255,255,0.1);border-radius:6px;padding:.4rem .6rem;color:var(--text-1);font-size:.78rem">
                        <option value="">+ Adicionar etiqueta ao grupo...</option>
                        ${todasEtiquetas.filter(e => !(etapa.grupo_etiquetas || []).includes(e.id)).map(e => `<option value="${e.id}">${e.nome}</option>`).join('')}
                    </select>
                </div>

                <div style="margin-bottom:.6rem;background:rgba(255,255,255,0.02);border-radius:var(--radius-sm);padding:.7rem .8rem">
                    <label style="display:block;font-size:.72rem;color:var(--text-3);margin-bottom:.4rem">💬 Adicionar Mensagem — puxa mensagens prontas de "Mensagens Personalizadas"; se escolher uma ou mais, elas substituem o texto/anexo digitado acima</label>
                    <div style="display:flex;gap:.4rem;flex-wrap:wrap;align-items:center;margin-bottom:.4rem">
                        ${(etapa.mensagens || []).map(mId => {
                            const msg = mensagensPersonalizadasGlobais.find(x => x.id === mId);
                            if (!msg) return '';
                            return `<span class="etiqueta-chip" style="background:rgba(37,211,102,0.12);color:var(--green);border:1px solid rgba(37,211,102,0.35)">${msg.nome}<button type="button" class="etapa-remover-mensagem" data-index="${i}" data-mensagem-id="${msg.id}">×</button></span>`;
                        }).join('')}
                    </div>
                    <select class="etapa-add-mensagem" data-index="${i}" style="width:100%;background:var(--input-bg);border:1px solid rgba(255,255,255,0.1);border-radius:6px;padding:.4rem .6rem;color:var(--text-1);font-size:.78rem;margin-bottom:.4rem">
                        <option value="">+ Adicionar mensagem...</option>
                        ${mensagensPersonalizadasGlobais.filter(m => !(etapa.mensagens || []).includes(m.id)).map(m => `<option value="${m.id}">${m.nome}</option>`).join('')}
                    </select>
                    ${(etapa.mensagens || []).length > 1 ? `
                        <label style="display:flex;align-items:center;gap:.4rem;font-size:.75rem;color:var(--text-3);cursor:pointer">
                            <input type="checkbox" class="etapa-envio-aleatorio" data-index="${i}" ${etapa.envio_aleatorio ? 'checked' : ''} style="accent-color:var(--green);width:15px;height:15px">
                            🎲 Enviar de forma aleatória — cada aluno recebe uma mensagem diferente do grupo, em vez da mesma pra todo mundo
                        </label>
                    ` : ''}
                </div>

                <div style="display:flex;align-items:center;gap:.8rem;flex-wrap:wrap">
                    ${!ehUltima ? `
                        <span style="margin-left:auto;display:flex;align-items:center;gap:.4rem;font-size:.78rem;color:var(--text-3)">
                            Aguardar
                            <input type="number" class="etapa-dias" data-index="${i}" min="0" value="${etapa.dias_proxima_etapa ?? 1}" style="width:56px;background:var(--input-bg);border:1px solid rgba(255,255,255,0.1);border-radius:6px;padding:.3rem .4rem;color:var(--text-1);text-align:center">
                            <select class="etapa-unidade" data-index="${i}" style="background:var(--input-bg);border:1px solid rgba(255,255,255,0.1);border-radius:6px;padding:.3rem .4rem;color:var(--text-1);font-family:'Inter',sans-serif;font-size:.78rem">
                                <option value="dias" ${(etapa.unidade_tempo || 'dias') === 'dias' ? 'selected' : ''}>dia(s)</option>
                                <option value="horas" ${etapa.unidade_tempo === 'horas' ? 'selected' : ''}>hora(s)</option>
                            </select>
                            e passar pra etapa ${i + 2}
                        </span>
                    ` : `<label style="margin-left:auto;display:flex;align-items:center;gap:.4rem;font-size:.78rem;color:var(--text-3);cursor:pointer">
                            <input type="checkbox" id="etapa-final-remover-etiqueta" ${removerEtiquetaAoConcluir ? 'checked' : ''} style="accent-color:var(--green);width:15px;height:15px">
                            Ao enviar, remove a etiqueta do contato
                        </label>`}
                </div>
            </div>
        `;
    }).join('');
}

etapasAutomacaoLista?.addEventListener('input', (e) => {
    const diasEl = e.target.closest('.etapa-dias');
    if (diasEl) { etapasEditando[Number(diasEl.dataset.index)].dias_proxima_etapa = parseInt(diasEl.value) || 0; }
});

etapasAutomacaoLista?.addEventListener('change', async (e) => {
    const checkboxRemover = e.target.closest('#etapa-final-remover-etiqueta');
    if (checkboxRemover) { removerEtiquetaAoConcluir = checkboxRemover.checked; return; }

    const unidadeEl = e.target.closest('.etapa-unidade');
    if (unidadeEl) { etapasEditando[Number(unidadeEl.dataset.index)].unidade_tempo = unidadeEl.value; return; }

    const addGrupoEl = e.target.closest('.etapa-add-grupo');
    if (addGrupoEl && addGrupoEl.value) {
        const index = Number(addGrupoEl.dataset.index);
        const etapa = etapasEditando[index];
        etapa.grupo_etiquetas = [...(etapa.grupo_etiquetas || []), Number(addGrupoEl.value)];
        renderEtapasLista();
        return;
    }

    const addMensagemEl = e.target.closest('.etapa-add-mensagem');
    if (addMensagemEl && addMensagemEl.value) {
        const index = Number(addMensagemEl.dataset.index);
        const etapa = etapasEditando[index];
        etapa.mensagens = [...(etapa.mensagens || []), Number(addMensagemEl.value)];
        renderEtapasLista();
        return;
    }

    const aleatorioEl = e.target.closest('.etapa-envio-aleatorio');
    if (aleatorioEl) { etapasEditando[Number(aleatorioEl.dataset.index)].envio_aleatorio = aleatorioEl.checked; return; }
});

etapasAutomacaoLista?.addEventListener('click', (e) => {
    const btnRemoverGrupo = e.target.closest('.etapa-remover-grupo');
    if (btnRemoverGrupo) {
        const index = Number(btnRemoverGrupo.dataset.index);
        const etiquetaId = Number(btnRemoverGrupo.dataset.etiquetaId);
        etapasEditando[index].grupo_etiquetas = (etapasEditando[index].grupo_etiquetas || []).filter(id => id !== etiquetaId);
        renderEtapasLista();
        return;
    }
    const btnRemoverMensagem = e.target.closest('.etapa-remover-mensagem');
    if (btnRemoverMensagem) {
        const index = Number(btnRemoverMensagem.dataset.index);
        const mensagemId = Number(btnRemoverMensagem.dataset.mensagemId);
        etapasEditando[index].mensagens = (etapasEditando[index].mensagens || []).filter(id => id !== mensagemId);
        renderEtapasLista();
        return;
    }
    const btnRemover = e.target.closest('.btn-remover-etapa');
    if (btnRemover) {
        if (etapasEditando.length <= 1) { showToast('A automação precisa de pelo menos uma etapa', '', 'error'); return; }
        etapasEditando.splice(Number(btnRemover.dataset.index), 1);
        renderEtapasLista();
        return;
    }
});

btnAddEtapa?.addEventListener('click', () => {
    etapasEditando.push(etapaVazia());
    renderEtapasLista();
});

btnSalvarEtapas?.addEventListener('click', async () => {
    if (!automacaoEditandoId) return;
    const semConteudo = etapasEditando.some(e => !e.mensagens || e.mensagens.length === 0);
    if (semConteudo) { showToast('Etapa vazia', 'Toda etapa precisa de pelo menos uma mensagem selecionada em "Adicionar Mensagem".', 'error'); return; }
    btnSalvarEtapas.disabled = true;
    try {
        const res = await fetch(`/api/automacoes/${automacaoEditandoId}/etapas`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ etapas: etapasEditando })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao salvar etapas');

        await fetch(`/api/automacoes/${automacaoEditandoId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                horario_inicio: etapasHorarioInicio?.value || '',
                horario_fim: etapasHorarioFim?.value || '',
                remove_etiqueta_ao_concluir: removerEtiquetaAoConcluir
            })
        });

        showToast('Etapas salvas!', '', 'success', 2500);
        fecharConfigurarEtapas();
        loadAutomacoes();
    } catch (e) {
        showToast('Erro ao salvar', e.message, 'error');
    } finally {
        btnSalvarEtapas.disabled = false;
    }
});

socket.on('automacoes_atualizadas', () => {
    if (document.getElementById('automacoes-section') && !document.getElementById('automacoes-section').classList.contains('hidden')) {
        loadAutomacoes();
    }
    if (document.getElementById('disparos-section') && !document.getElementById('disparos-section').classList.contains('hidden')) {
        loadAcompanhamentoAutomacoes();
    }
    if (contatosEtiquetaAutomacaoId && modalContatosEtiqueta?.classList.contains('open')) {
        carregarContatosComEtiqueta();
    }
});

socket.on('contratos_sem_assinar_atualizados', ({ consultora }) => {
    if (document.getElementById('relatorio-section') && !document.getElementById('relatorio-section').classList.contains('hidden')) {
        loadContratosSemAssinar(consultora);
    }
});

// =====================================
// MENSAGENS PERSONALIZADAS (aniversário automático)
// =====================================
const mensagensPersonalizadasLista = document.getElementById('mensagens-personalizadas-lista');
const btnNovaMensagemPersonalizada = document.getElementById('btn-nova-mensagem-personalizada');
const modalMensagemPersonalizada = document.getElementById('modal-mensagem-personalizada-overlay');
const modalMensagemPersonalizadaTitulo = document.getElementById('modal-mensagem-personalizada-titulo');
const mensagemPersonalizadaId = document.getElementById('mensagem-personalizada-id');
const mensagemPersonalizadaNome = document.getElementById('mensagem-personalizada-nome');
const mensagemPersonalizadaTexto = document.getElementById('mensagem-personalizada-texto');
const mensagemPersonalizadaMediaPath = document.getElementById('mensagem-personalizada-media-path');
const mensagemPersonalizadaMediaTipo = document.getElementById('mensagem-personalizada-media-tipo');
const mpUploadArea = document.getElementById('mp-upload-area');
const mpUploadAreaText = document.getElementById('mp-upload-area-text');
const mpModalFile = document.getElementById('mp-modal-file');
const mpUploadPreview = document.getElementById('mp-upload-preview');
const btnMensagemPersonalizadaSalvar = document.getElementById('btn-mensagem-personalizada-salvar');

modalMensagemPersonalizada?.addEventListener('click', (e) => {
    const btn = e.target.closest('.btn-inserir-placeholder-mp');
    if (!btn || !mensagemPersonalizadaTexto) return;
    const placeholder = btn.dataset.placeholder;
    const start = mensagemPersonalizadaTexto.selectionStart ?? mensagemPersonalizadaTexto.value.length;
    const end = mensagemPersonalizadaTexto.selectionEnd ?? mensagemPersonalizadaTexto.value.length;
    mensagemPersonalizadaTexto.value = mensagemPersonalizadaTexto.value.slice(0, start) + placeholder + mensagemPersonalizadaTexto.value.slice(end);
    mensagemPersonalizadaTexto.focus();
    mensagemPersonalizadaTexto.selectionStart = mensagemPersonalizadaTexto.selectionEnd = start + placeholder.length;
});

let mensagensPersonalizadasGlobais = [];
// Qual "Campanha Rápida" está filtrando a lista agora (null = mostra todas).
// Setado ao clicar num botão de campanha (ex: Aniversariantes) em qualquer tela.
let filtroCategoriaMensagens = null;

const CAMPANHAS_INFO = {
    'aniversariantes':          { label: 'Aniversariantes',           icon: '🎂' },
    'confirmacao-agendamento':  { label: 'Confirmação Agendamento',   icon: '📅' },
    'assinatura-contrato':      { label: 'Assinatura de Contrato',    icon: '✍️' },
    'cadastro-responsavel':     { label: 'Cadastro do Responsável',   icon: '👨‍👩‍👧' },
    'reativacao-ex-aluno':      { label: 'Reativação de Ex-aluno',    icon: '🔁' },
    'alunos-novos':             { label: 'Alunos Novos',              icon: '🆕' },
    'inadimplentes':            { label: 'Inadimplentes',             icon: '🔴' },
    'parcelas-atrasadas':       { label: 'Parcelas Atrasadas',        icon: '🟡' },
    'vence-hoje':               { label: 'Vence Hoje',                icon: '🔵' },
    'ex-alunos':                { label: 'Ex-Alunos',                 icon: '👋' },
    'pos-venda-1':              { label: 'Pós Venda 1',               icon: '🎯' },
    'pos-venda-2':              { label: 'Pós Venda 2',               icon: '🔁' },
    'resgate-ex-alunos':        { label: 'Resgate Ex-Aluno',          icon: '🎁' },
};

async function loadMensagensPersonalizadas() {
    if (!mensagensPersonalizadasLista) return;
    try {
        const url = filtroCategoriaMensagens
            ? `/api/mensagens-personalizadas?categoria=${encodeURIComponent(filtroCategoriaMensagens)}`
            : '/api/mensagens-personalizadas';
        const res = await fetch(url);
        mensagensPersonalizadasGlobais = await res.json();
        renderMensagensPersonalizadasLista();
    } catch (e) {
        mensagensPersonalizadasLista.innerHTML = '<div style="padding:2rem;text-align:center;color:var(--text-3)">Erro ao carregar mensagens.</div>';
    }
}

function renderMensagensPersonalizadasLista() {
    if (!mensagensPersonalizadasLista) return;

    const tituloEl = document.getElementById('mensagens-personalizadas-titulo');
    const filtroWrap = document.getElementById('mensagens-personalizadas-filtro-ativo');
    const filtroTexto = document.getElementById('mensagens-personalizadas-filtro-texto');
    const campanha = filtroCategoriaMensagens ? CAMPANHAS_INFO[filtroCategoriaMensagens] : null;
    if (tituloEl) tituloEl.textContent = campanha ? `${campanha.icon} Mensagens — ${campanha.label}` : '💬 Mensagens Personalizadas';
    if (filtroWrap) filtroWrap.style.display = campanha ? 'flex' : 'none';
    if (filtroTexto && campanha) filtroTexto.textContent = `Mostrando só mensagens da campanha "${campanha.label}"`;

    if (mensagensPersonalizadasGlobais.length === 0) {
        mensagensPersonalizadasLista.innerHTML = `<div style="padding:2rem;text-align:center;color:var(--text-3)">${campanha ? `Nenhuma mensagem em "${campanha.label}" ainda.` : 'Nenhuma mensagem criada ainda.'} Crie a primeira!</div>`;
        return;
    }
    const total = mensagensPersonalizadasGlobais.length;
    mensagensPersonalizadasLista.innerHTML = mensagensPersonalizadasGlobais.map((m, i) => {
        const info = m.categoria ? CAMPANHAS_INFO[m.categoria] : null;
        return `
        <div class="card glass" draggable="true" style="padding:1.1rem 1.3rem;display:flex;align-items:center;gap:1rem;flex-wrap:wrap" data-mensagem-id="${m.id}">
            <div class="mp-ordem" title="Arraste o card ou use as setas pra mudar a posição">
                <button type="button" class="btn-mover-mensagem" data-id="${m.id}" data-dir="-1" title="Subir" ${i === 0 ? 'disabled' : ''}>▲</button>
                <span class="mp-ordem-pos">${i + 1}º</span>
                <button type="button" class="btn-mover-mensagem" data-id="${m.id}" data-dir="1" title="Descer" ${i === total - 1 ? 'disabled' : ''}>▼</button>
            </div>
            <div style="flex:1;min-width:200px">
                <div style="font-weight:600;color:var(--text-1);font-size:.95rem;margin-bottom:.3rem">${info ? info.icon : '📝'} ${m.nome}</div>
                <div style="display:flex;gap:.5rem;align-items:center;flex-wrap:wrap">
                    ${info ? `<span style="font-size:.72rem;color:var(--green)">${info.label}</span>` : '<span style="font-size:.72rem;color:var(--text-3)">Sem campanha</span>'}
                    ${m.media_path ? '<span style="font-size:.75rem;color:var(--text-3)">📎 com mídia</span>' : ''}
                </div>
            </div>
            ${statusTemplateMetaHtml(m)}
            <button type="button" class="btn-secondary btn-editar-mensagem-personalizada" data-id="${m.id}" style="padding:.5rem .8rem;font-size:.82rem">✏️ Editar</button>
            <button type="button" class="btn-danger btn-excluir-mensagem-personalizada" data-id="${m.id}" style="padding:.5rem .7rem;font-size:.82rem">🗑️</button>
        </div>
    `;
    }).join('');
}

// Indicador visual (não é um checkbox de verdade, ninguém clica) do status do
// template dessa Mensagem na Meta — mensagensPersonalizadas.template_whatsapp
// só é preenchido quando sincronizarTemplatesAprovados confirma status
// "APPROVED" (chatbot.js); antes disso já foi submetido sozinho na criação
// (submeterMensagemParaAprovacaoMeta) e fica "aguardando" até a Meta aprovar,
// checado de hora em hora.
function statusTemplateMetaHtml(m) {
    if (m.template_whatsapp) {
        return `
            <span title="Template aprovado pela Meta — pode ser enviado via WhatsApp Business API" style="display:inline-flex;align-items:center;gap:.45rem;padding:.35rem .7rem;border-radius:8px;background:rgba(57,255,20,0.08);border:1px solid #39ff14;font-size:.74rem;font-weight:600;color:#39ff14;text-shadow:0 0 6px rgba(57,255,20,0.55)">
                <span style="display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border-radius:3px;background:#39ff14;color:#0a1a08;font-size:.65rem;line-height:1;box-shadow:0 0 6px #39ff14,0 0 12px rgba(57,255,20,0.6)">✓</span>
                Aprovado pela Meta
            </span>`;
    }
    const motivo = m.media_path
        ? 'Mensagens com mídia ainda não são submetidas automaticamente pra aprovação'
        : 'Enviada pra aprovação da Meta assim que criada — confere sozinho a cada hora até aprovar';
    return `
        <span title="${motivo}" style="display:inline-flex;align-items:center;gap:.45rem;padding:.35rem .7rem;border-radius:8px;background:rgba(255,7,58,0.08);border:1px solid #ff073a;font-size:.74rem;font-weight:600;color:#ff073a;text-shadow:0 0 6px rgba(255,7,58,0.55)">
            <span style="display:inline-block;width:15px;height:15px;border-radius:3px;border:1.5px solid #ff073a;box-shadow:0 0 6px rgba(255,7,58,0.55)"></span>
            Aguardando a aprovação da Meta
        </span>`;
}

document.getElementById('btn-limpar-filtro-mensagens')?.addEventListener('click', () => {
    filtroCategoriaMensagens = null;
    loadMensagensPersonalizadas();
});

// Ordem manual (▲▼ ou arrastar o card) — é a mesma ordem do menu "/" do Bate
// Papo e dos selects de Disparos/Automação. Com filtro de campanha ativo só
// mexe nas posições dessa campanha (ver PUT /api/mensagens-personalizadas/ordem).
async function salvarOrdemMensagens(ids) {
    const porId = new Map(mensagensPersonalizadasGlobais.map(m => [m.id, m]));
    mensagensPersonalizadasGlobais = ids.map(id => porId.get(id));
    renderMensagensPersonalizadasLista();
    try {
        const res = await fetch('/api/mensagens-personalizadas/ordem', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao salvar a ordem');
    } catch (e) {
        showToast('Erro ao salvar a ordem', e.message, 'error');
        loadMensagensPersonalizadas();
    }
}

mensagensPersonalizadasLista?.addEventListener('dragstart', (e) => {
    const card = e.target.closest('[data-mensagem-id]');
    if (!card) return;
    card.classList.add('mp-arrastando');
    e.dataTransfer.effectAllowed = 'move';
});

// Card arrastado já vai mudando de lugar enquanto passa por cima dos outros;
// a ordem só é salva no dragend.
mensagensPersonalizadasLista?.addEventListener('dragover', (e) => {
    const arrastando = mensagensPersonalizadasLista.querySelector('.mp-arrastando');
    if (!arrastando) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const alvo = e.target.closest('[data-mensagem-id]');
    if (!alvo || alvo === arrastando) return;
    const r = alvo.getBoundingClientRect();
    const depois = e.clientY > r.top + r.height / 2;
    mensagensPersonalizadasLista.insertBefore(arrastando, depois ? alvo.nextSibling : alvo);
});

mensagensPersonalizadasLista?.addEventListener('drop', (e) => e.preventDefault());

mensagensPersonalizadasLista?.addEventListener('dragend', (e) => {
    const card = e.target.closest('[data-mensagem-id]');
    if (!card) return;
    card.classList.remove('mp-arrastando');
    // Soltou fora da lista ou apertou Esc — volta tudo pro lugar
    if (e.dataTransfer.dropEffect === 'none') { renderMensagensPersonalizadasLista(); return; }
    const ids = [...mensagensPersonalizadasLista.querySelectorAll('[data-mensagem-id]')].map(el => Number(el.dataset.mensagemId));
    const mudou = ids.some((id, i) => id !== mensagensPersonalizadasGlobais[i]?.id);
    if (mudou) salvarOrdemMensagens(ids);
});

mensagensPersonalizadasLista?.addEventListener('click', async (e) => {
    const btnMover = e.target.closest('.btn-mover-mensagem');
    if (btnMover) {
        const ids = mensagensPersonalizadasGlobais.map(m => m.id);
        const i = ids.indexOf(Number(btnMover.dataset.id));
        const j = i + Number(btnMover.dataset.dir);
        if (i < 0 || j < 0 || j >= ids.length) return;
        [ids[i], ids[j]] = [ids[j], ids[i]];
        salvarOrdemMensagens(ids);
        return;
    }

    const btnEditar = e.target.closest('.btn-editar-mensagem-personalizada');
    if (btnEditar) { abrirModalMensagemPersonalizada(mensagensPersonalizadasGlobais.find(x => x.id == btnEditar.dataset.id)); return; }

    const btnExcluir = e.target.closest('.btn-excluir-mensagem-personalizada');
    if (btnExcluir) {
        if (!confirm('Excluir esta mensagem? Ela para de ser enviada automaticamente por qualquer automação que a use.')) return;
        try {
            await fetch(`/api/mensagens-personalizadas/${btnExcluir.dataset.id}`, { method: 'DELETE' });
            showToast('Mensagem excluída', '', 'success', 2000);
            loadMensagensPersonalizadas();
        } catch (e) {
            showToast('Erro', 'Não foi possível excluir a mensagem', 'error');
        }
    }
});

function abrirModalMensagemPersonalizada(m = null) {
    mensagemPersonalizadaId.value = m ? m.id : '';
    modalMensagemPersonalizadaTitulo.textContent = m ? '✏️ Editar Mensagem' : '➕ Nova Mensagem';
    mensagemPersonalizadaNome.value = m ? m.nome : '';
    mensagemPersonalizadaTexto.value = m ? m.texto : '';
    // Template já submetido mas ainda sem aprovação da Meta — nome fica
    // travado (ver PUT /api/mensagens-personalizadas/:id) pra não perder a
    // sincronização automática quando a Meta aprovar (mesmo motivo do badge
    // "Aguardando a aprovação da Meta" na lista).
    const nomeTravado = !!(m?.template_submetido_nome && !m?.template_whatsapp);
    const avisoNomeEl = document.getElementById('mensagem-personalizada-nome-aviso');
    mensagemPersonalizadaNome.disabled = nomeTravado;
    mensagemPersonalizadaNome.style.opacity = nomeTravado ? '.6' : '1';
    mensagemPersonalizadaNome.style.cursor = nomeTravado ? 'not-allowed' : '';
    if (avisoNomeEl) avisoNomeEl.textContent = nomeTravado ? '🔒 Nome travado até o template ser aprovado pela Meta (o texto pode ser editado normalmente).' : '';
    mensagemPersonalizadaMediaPath.value = m?.media_path || '';
    mensagemPersonalizadaMediaTipo.value = m?.media_tipo || '';
    // Editando: mantém a campanha que a mensagem já tinha. Criando: já vem
    // pré-selecionada com a campanha que está filtrando a lista agora (se veio
    // de um botão "Campanha Rápida"), senão fica "sem campanha".
    const categoriaSelect = document.getElementById('mensagem-personalizada-categoria');
    if (categoriaSelect) categoriaSelect.value = m ? (m.categoria || '') : (filtroCategoriaMensagens || '');
    mpUploadArea.classList.remove('has-file');
    mpUploadAreaText.textContent = m?.media_path ? '✅ Mídia já configurada' : '📎 Clique ou arraste um arquivo aqui';
    if (m?.media_path) mpUploadArea.classList.add('has-file');
    mpUploadPreview.style.display = 'none';
    mpUploadPreview.innerHTML = '';
    modalMensagemPersonalizada?.classList.add('open');
}
function fecharModalMensagemPersonalizada() {
    modalMensagemPersonalizada?.classList.remove('open');
}

btnNovaMensagemPersonalizada?.addEventListener('click', () => abrirModalMensagemPersonalizada());
document.getElementById('modal-mensagem-personalizada-fechar')?.addEventListener('click', fecharModalMensagemPersonalizada);

mpUploadArea?.addEventListener('click', () => mpModalFile?.click());
mpUploadArea?.addEventListener('dragover', (e) => { e.preventDefault(); mpUploadArea.style.borderColor = 'var(--green)'; });
mpUploadArea?.addEventListener('dragleave', () => { mpUploadArea.style.borderColor = ''; });
mpUploadArea?.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer.files[0]) handleFileUploadMensagemPersonalizada(e.dataTransfer.files[0]); });
mpModalFile?.addEventListener('change', () => { if (mpModalFile.files[0]) handleFileUploadMensagemPersonalizada(mpModalFile.files[0]); });

async function handleFileUploadMensagemPersonalizada(file) {
    mpUploadAreaText.textContent = `⏳ Enviando ${file.name}...`;
    mpUploadArea.classList.add('has-file');
    const formData = new FormData();
    formData.append('media', file);
    try {
        const res = await fetch('/api/upload', { method: 'POST', body: formData });
        const data = await res.json();
        mensagemPersonalizadaMediaPath.value = data.path;
        mensagemPersonalizadaMediaTipo.value = data.tipo;
        mpUploadAreaText.textContent = `✅ ${data.originalName}`;
        mpUploadPreview.style.display = 'block';
        mpUploadPreview.innerHTML = data.tipo === 'image'
            ? `<img src="${data.path}" class="upload-preview-img">`
            : `<span style="color:var(--text-2);font-size:.82rem">📄 ${data.originalName}</span>`;
        showToast('Upload concluído', data.originalName, 'success', 3000);
    } catch {
        mpUploadAreaText.textContent = '❌ Erro no upload. Tente novamente.';
        mpUploadArea.classList.remove('has-file');
    }
}

btnMensagemPersonalizadaSalvar?.addEventListener('click', async () => {
    const nome = mensagemPersonalizadaNome.value.trim();
    const texto = mensagemPersonalizadaTexto.value.trim();
    if (!nome) { showToast('Nome obrigatório', 'Digite um nome pra identificar a mensagem.', 'error'); return; }
    if (!texto) { showToast('Mensagem obrigatória', 'Digite o texto da mensagem.', 'error'); return; }

    const payload = {
        nome, texto,
        media_path: mensagemPersonalizadaMediaPath.value || null,
        media_tipo: mensagemPersonalizadaMediaTipo.value || null,
        categoria: document.getElementById('mensagem-personalizada-categoria')?.value || null
    };
    const id = mensagemPersonalizadaId.value;
    try {
        const res = await fetch(id ? `/api/mensagens-personalizadas/${id}` : '/api/mensagens-personalizadas', {
            method: id ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao salvar');
        showToast(id ? 'Mensagem atualizada!' : 'Mensagem criada!', '', 'success', 2500);
        fecharModalMensagemPersonalizada();
        loadMensagensPersonalizadas();
    } catch (e) {
        showToast('Erro ao salvar', e.message, 'error');
    }
});

// =====================================
// ACOMPANHAMENTO DE AUTOMAÇÕES (tela de Disparos)
// =====================================
const acompanhamentoAutomacoesLista = document.getElementById('acompanhamento-automacoes-lista');
const acompanhamentoOrdenarAz = document.getElementById('acompanhamento-ordenar-az');
const acompanhamentoFiltroAtivas = document.getElementById('acompanhamento-filtro-ativas');
let ultimasAutomacoesCarregadas = [];
const automacaoDelayModo = document.getElementById('automacao-delay-modo');
const automacaoDelaySegundos = document.getElementById('automacao-delay-segundos');
const automacaoDelayVelocidade = document.getElementById('automacao-delay-velocidade');
const automacaoDelayFixoGroup = document.getElementById('automacao-delay-fixo-group');
const automacaoDelayAleatorioGroup = document.getElementById('automacao-delay-aleatorio-group');
const progressoAbertoPorAutomacao = new Set();

function atualizarGruposDelayAutomacao() {
    const aleatorio = automacaoDelayModo?.value === 'aleatorio';
    if (automacaoDelayFixoGroup) automacaoDelayFixoGroup.style.display = aleatorio ? 'none' : 'flex';
    if (automacaoDelayAleatorioGroup) automacaoDelayAleatorioGroup.style.display = aleatorio ? 'flex' : 'none';
}

async function loadAutomacaoDelayConfig() {
    if (!automacaoDelayModo) return;
    try {
        const res = await fetch('/api/configuracoes');
        const config = await res.json();
        automacaoDelayModo.value = config.automacao_delay_modo || 'fixo';
        automacaoDelaySegundos.value = config.automacao_delay_segundos || 5;
        automacaoDelayVelocidade.value = config.automacao_delay_velocidade || 'medio';
        atualizarGruposDelayAutomacao();
    } catch (e) {}
}

async function salvarAutomacaoDelayConfig() {
    try {
        await fetch('/api/configuracoes', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                automacao_delay_modo: automacaoDelayModo.value,
                automacao_delay_segundos: Math.max(1, parseInt(automacaoDelaySegundos.value) || 5),
                automacao_delay_velocidade: automacaoDelayVelocidade.value
            })
        });
        showToast('Intervalo salvo', '', 'success', 2000);
    } catch (e) {
        showToast('Erro', 'Não foi possível salvar o intervalo', 'error');
    }
}

automacaoDelayModo?.addEventListener('change', () => { atualizarGruposDelayAutomacao(); salvarAutomacaoDelayConfig(); });
automacaoDelaySegundos?.addEventListener('change', () => {
    automacaoDelaySegundos.value = Math.max(1, parseInt(automacaoDelaySegundos.value) || 5);
    salvarAutomacaoDelayConfig();
});
automacaoDelayVelocidade?.addEventListener('change', salvarAutomacaoDelayConfig);

async function loadAcompanhamentoAutomacoes() {
    if (!acompanhamentoAutomacoesLista) return;
    try {
        const res = await fetch('/api/automacoes');
        const automacoes = await res.json();
        ultimasAutomacoesCarregadas = automacoes;
        renderAcompanhamentoAutomacoes(automacoes);
    } catch (e) {
        acompanhamentoAutomacoesLista.innerHTML = '<div style="padding:1.5rem;text-align:center;color:var(--text-3)">Erro ao carregar automações.</div>';
    }
}

acompanhamentoOrdenarAz?.addEventListener('change', () => renderAcompanhamentoAutomacoes(ultimasAutomacoesCarregadas));
acompanhamentoFiltroAtivas?.addEventListener('change', () => renderAcompanhamentoAutomacoes(ultimasAutomacoesCarregadas));

function renderAcompanhamentoAutomacoes(automacoesOriginal) {
    if (!acompanhamentoAutomacoesLista) return;
    let automacoes = automacoesOriginal;
    if (acompanhamentoFiltroAtivas?.checked) automacoes = automacoes.filter(a => a.disparo_ativo);
    if (acompanhamentoOrdenarAz?.checked) automacoes = [...automacoes].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    if (automacoes.length === 0) {
        acompanhamentoAutomacoesLista.innerHTML = `<div style="padding:1.5rem;text-align:center;color:var(--text-3)">${acompanhamentoFiltroAtivas?.checked ? 'Nenhuma automação disparando agora.' : 'Nenhuma automação criada ainda.'}</div>`;
        return;
    }
    acompanhamentoAutomacoesLista.innerHTML = automacoes.map(a => {
        const etiquetaChip = a.etiqueta_nome
            ? etiquetaChipHtml({ id: a.etiqueta_id, nome: a.etiqueta_nome, cor: a.etiqueta_cor || '#25D366' }, false)
            : '<span style="color:var(--text-3);font-size:.75rem">Etiqueta removida</span>';
        const aberto = progressoAbertoPorAutomacao.has(a.id);
        return `
            <div class="card glass" style="padding:1rem 1.2rem" data-acompanhar-id="${a.id}">
                <div style="display:flex;align-items:center;gap:1rem;flex-wrap:wrap">
                    <div style="flex:1;min-width:180px">
                        <div style="font-weight:600;color:var(--text-1);font-size:.9rem;margin-bottom:.25rem">${a.nome}${a.disparo_ativo ? ' <span style="color:var(--red);font-size:.72rem;font-weight:600">🔴 disparando agora</span>' : a.disparo_na_fila ? ' <span style="color:var(--amber);font-size:.72rem;font-weight:600">⏳ na fila — aguardando outro disparo terminar</span>' : ''}</div>
                        <div style="display:flex;align-items:center;gap:.5rem;flex-wrap:wrap">${etiquetaChip}</div>
                    </div>
                    <div style="text-align:center">
                        <div style="font-size:1.2rem;font-weight:700;color:var(--green)">${a.total_ativos}</div>
                        <div style="font-size:.7rem;color:var(--text-3)">em andamento</div>
                    </div>
                    <div style="text-align:center">
                        <div style="font-size:1.2rem;font-weight:700;color:var(--text-1)">${a.concluidos_hoje || 0}</div>
                        <div style="font-size:.7rem;color:var(--text-3)">concluídos hoje</div>
                    </div>
                    <label style="display:flex;align-items:center;gap:.4rem;font-size:.78rem;color:var(--text-3);cursor:pointer">
                        <input type="checkbox" class="acompanhamento-toggle-ativo" data-id="${a.id}" ${a.ativo ? 'checked' : ''} style="accent-color:var(--green);width:16px;height:16px">
                        Ativo
                    </label>
                    <button type="button" class="btn-secondary btn-toggle-progresso" data-id="${a.id}" style="padding:.4rem .8rem;font-size:.78rem">
                        ${aberto ? '▲ Esconder' : '▼ Ver contatos'}
                    </button>
                    <button type="button" class="btn-primary btn-disparar-automacao" data-id="${a.id}" data-nome="${a.nome}" style="padding:.4rem .8rem;font-size:.78rem" title="Manda a mensagem sorteada pra cada contato em andamento">🚀 Disparar Mensagens</button>
                    ${a.disparo_ativo ? `<button type="button" class="btn-danger btn-pausar-automacao" data-id="${a.id}" data-nome="${a.nome}" style="padding:.4rem .8rem;font-size:.78rem" title="Para antes do próximo contato — quem ainda não recebeu fica intacto na fila">⏸️ Pausar Disparo</button>` : ''}
                    <button type="button" class="btn-secondary btn-importar-lista-automacao" data-id="${a.id}" data-nome="${a.nome}" style="padding:.4rem .8rem;font-size:.78rem" title="Sincroniza a fila com quem tem a etiqueta agora — quem perdeu a etiqueta sai, quem ganhou entra">📥 Importar Lista</button>
                </div>
                <div class="acompanhamento-detalhe" data-id="${a.id}" style="margin-top:1rem;${aberto ? '' : 'display:none'}">
                    <div style="padding:1rem;text-align:center;color:var(--text-3);font-size:.82rem">Carregando...</div>
                </div>
            </div>
        `;
    }).join('');
    progressoAbertoPorAutomacao.forEach(id => carregarProgressoDetalhe(id));
}

function formatDataCurta(tsStr) {
    if (!tsStr) return '-';
    const d = new Date(tsStr);
    if (isNaN(d)) return '-';
    return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

async function carregarProgressoDetalhe(automacaoId) {
    const container = acompanhamentoAutomacoesLista?.querySelector(`.acompanhamento-detalhe[data-id="${automacaoId}"]`);
    if (!container) return;
    try {
        const res = await fetch(`/api/automacoes/${automacaoId}/progresso`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao carregar progresso');

        const filaHtml = data.contatos.length === 0
            ? '<div style="padding:1rem;text-align:center;color:var(--text-3);font-size:.82rem">Ninguém em andamento nessa automação agora.</div>'
            : `
            <table class="leads-table">
                <thead>
                    <tr>
                        <th>Contato</th>
                        <th>Etapa</th>
                        <th>Mensagem</th>
                        <th>Horário previsto</th>
                        <th>Erro no último envio</th>
                        <th></th>
                    </tr>
                </thead>
                <tbody>
                    ${data.contatos.map(c => `
                        <tr>
                            <td>
                                <div style="font-weight:500;color:var(--text-1);font-size:.85rem">${c.nome}</div>
                                <div style="font-size:.72rem;color:var(--text-3)">${c.telefone}</div>
                            </td>
                            <td style="color:var(--text-2);font-size:.85rem">${c.etapa_atual} de ${data.total_etapas}</td>
                            <td style="color:var(--text-2);font-size:.85rem">${c.mensagem_nome || '<span style="color:var(--text-3)">será sorteada no envio</span>'}</td>
                            <td style="color:var(--text-2);font-size:.85rem">${data.disparo_ativo ? formatDataCurta(c.horario_previsto) : '<span style="color:var(--text-3)">aguardando clicar em Disparar</span>'}</td>
                            <td style="font-size:.8rem">${c.ultimo_erro ? `<span style="color:var(--red)" title="${c.ultimo_erro}">⚠️ ${c.ultimo_erro}</span>` : '<span style="color:var(--text-3)">-</span>'}</td>
                            <td style="text-align:right">
                                <button type="button" class="btn-danger btn-excluir-contato-automacao" data-automacao-id="${automacaoId}" data-telefone="${c.telefone}" data-nome="${c.nome}" style="padding:.3rem .5rem;font-size:.72rem" title="Tira só esse contato da fila, sem mandar mensagem">🗑️</button>
                            </td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        `;

        const enviadasHtml = (data.enviadas || []).length === 0
            ? '<div style="padding:1rem;text-align:center;color:var(--text-3);font-size:.82rem">Ninguém recebeu mensagem ainda.</div>'
            : `
            <table class="leads-table">
                <thead>
                    <tr>
                        <th>Contato</th>
                        <th>Mensagem</th>
                        <th>Enviado em</th>
                    </tr>
                </thead>
                <tbody>
                    ${data.enviadas.map(e => `
                        <tr>
                            <td>
                                <div style="font-weight:500;color:var(--text-1);font-size:.85rem">${e.nome || e.telefone}</div>
                                <div style="font-size:.72rem;color:var(--text-3)">${e.telefone}</div>
                            </td>
                            <td style="color:var(--text-2);font-size:.85rem">${e.mensagem_nome || '-'}</td>
                            <td style="color:var(--text-2);font-size:.85rem">${formatDataCurta(e.enviado_em)}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        `;

        container.innerHTML = `
            <div style="font-weight:600;color:var(--text-1);font-size:.82rem;margin-bottom:.5rem">📋 Em andamento (${data.contatos.length})</div>
            ${filaHtml}
            <div style="font-weight:600;color:var(--text-1);font-size:.82rem;margin:1rem 0 .5rem">✅ Já enviadas (últimas ${(data.enviadas || []).length})</div>
            ${enviadasHtml}
        `;
    } catch (e) {
        container.innerHTML = `<div style="padding:1rem;text-align:center;color:var(--red);font-size:.82rem">Erro ao carregar detalhes.</div>`;
    }
}

acompanhamentoAutomacoesLista?.addEventListener('change', async (e) => {
    const toggle = e.target.closest('.acompanhamento-toggle-ativo');
    if (!toggle) return;
    try {
        await fetch(`/api/automacoes/${toggle.dataset.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ativo: toggle.checked })
        });
        showToast(toggle.checked ? 'Automação ativada' : 'Automação pausada', '', 'success', 2000);
    } catch (e) {
        showToast('Erro', 'Não foi possível atualizar a automação', 'error');
    }
});

acompanhamentoAutomacoesLista?.addEventListener('click', async (e) => {
    const btnImportarLista = e.target.closest('.btn-importar-lista-automacao');
    if (btnImportarLista) { await sincronizarListaAutomacao(btnImportarLista); return; }

    const btnDisparar = e.target.closest('.btn-disparar-automacao');
    if (btnDisparar) {
        if (!confirm(`Disparar as mensagens da automação "${btnDisparar.dataset.nome}"? Cada contato em andamento recebe a mensagem que foi sorteada pra ele. O envio é espaçado (30-120s por contato) pra não arriscar bloqueio no WhatsApp — pode levar minutos.`)) return;
        btnDisparar.disabled = true;
        btnDisparar.textContent = '⏳ Disparando...';
        try {
            const res = await fetch(`/api/automacoes/${btnDisparar.dataset.id}/disparar`, { method: 'POST' });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Erro ao iniciar disparo');
            if (data.queued) {
                showToast('Entrou na fila', 'Outra automação ainda está disparando — essa começa sozinha assim que a outra terminar, sem intercalar tipos de mensagem.', 'info', 6000);
            } else {
                showToast('Disparo iniciado!', 'Rodando em segundo plano — os números vão atualizando sozinhos conforme cada mensagem for enviada.', 'success', 6000);
            }
        } catch (err) {
            showToast('Erro', err.message, 'error');
        } finally {
            btnDisparar.disabled = false;
            btnDisparar.textContent = '🚀 Disparar Mensagens';
        }
        return;
    }

    const btnExcluirContato = e.target.closest('.btn-excluir-contato-automacao');
    if (btnExcluirContato) {
        if (!confirm(`Tirar "${btnExcluirContato.dataset.nome}" da fila dessa automação? Não manda mensagem nenhuma, só sai da lista.`)) return;
        try {
            const res = await fetch(`/api/automacoes/${btnExcluirContato.dataset.automacaoId}/contatos/${encodeURIComponent(btnExcluirContato.dataset.telefone)}`, { method: 'DELETE' });
            if (!res.ok) { const data = await res.json().catch(() => ({})); throw new Error(data.error || 'Erro ao excluir'); }
            showToast('Removido da fila', '', 'success', 2000);
        } catch (err) {
            showToast('Erro', err.message, 'error');
        }
        return;
    }

    const btnPausar = e.target.closest('.btn-pausar-automacao');
    if (btnPausar) {
        if (!confirm(`Pausar o disparo de "${btnPausar.dataset.nome}"? Para antes do próximo contato — quem ainda não recebeu fica intacto na fila pra retomar depois.`)) return;
        btnPausar.disabled = true;
        try {
            const res = await fetch(`/api/automacoes/${btnPausar.dataset.id}/pausar`, { method: 'POST' });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Erro ao pausar');
            showToast('Pausa solicitada', 'Para assim que o envio do contato atual terminar.', 'success', 4000);
        } catch (err) {
            showToast('Erro', err.message, 'error');
            btnPausar.disabled = false;
        }
        return;
    }

    const btn = e.target.closest('.btn-toggle-progresso');
    if (!btn) return;
    const id = Number(btn.dataset.id);
    const detalhe = acompanhamentoAutomacoesLista.querySelector(`.acompanhamento-detalhe[data-id="${id}"]`);
    if (!detalhe) return;
    if (progressoAbertoPorAutomacao.has(id)) {
        progressoAbertoPorAutomacao.delete(id);
        detalhe.style.display = 'none';
        btn.textContent = '▼ Ver contatos';
    } else {
        progressoAbertoPorAutomacao.add(id);
        detalhe.style.display = 'block';
        btn.textContent = '▲ Esconder';
        carregarProgressoDetalhe(id);
    }
});
