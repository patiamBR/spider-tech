const express = require('express');
const cors = require('cors');
const qrcode = require('qrcode');
const pino = require('pino');
const path = require('path');
const fs = require('fs');
const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    downloadMediaMessage,
    BufferJSON,
    ALL_WA_PATCH_NAMES
} = require('@whiskeysockets/baileys');

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

const PORT = 5001;
const AUTH_DIR = path.join(__dirname, 'session_auth');
const CACHE_FILE = path.join(__dirname, 'chats_cache.json');
const MEDIA_DIR = path.join(__dirname, 'media_cache');
const AVATAR_DIR = path.join(__dirname, 'avatar_cache');
fs.mkdirSync(MEDIA_DIR, { recursive: true });
fs.mkdirSync(AVATAR_DIR, { recursive: true });

let sock = null;
let authStateRef = null;
let currentQr = null;
let currentQrDataUrl = null;
let isConnected = false;
let connectedUser = null;
let contactsMap = new Map();
let contactsByBrKey = new Map();
let chatsMap = new Map();
let messagesMap = new Map();
let rawMessagesMap = new Map();
let lidToPhoneMap = new Map();
let avatarMiss = new Set();

function resolvePhoneFromJid(jid) {
    if (!jid) return '';
    const raw = String(jid).split('@')[0].split(':')[0];
    if (String(jid).includes('@lid')) {
        if (lidToPhoneMap.has(raw)) return lidToPhoneMap.get(raw);
        const revFile = path.join(AUTH_DIR, `lid-mapping-${raw}_reverse.json`);
        if (fs.existsSync(revFile)) {
            try {
                const mapped = JSON.parse(fs.readFileSync(revFile, 'utf8'));
                if (mapped && typeof mapped === 'string') {
                    lidToPhoneMap.set(raw, mapped);
                    return mapped;
                }
            } catch (e) {}
        }
    }
    return raw;
}

function formatPhoneDisplay(digits) {
    const d = String(digits || '').replace(/\D/g, '');
    if (!d) return '';
    if (d.startsWith('55') && d.length === 13) {
        return `+55 (${d.slice(2, 4)}) ${d.slice(4, 9)}-${d.slice(9)}`;
    }
    if (d.startsWith('55') && d.length === 12) {
        return `+55 (${d.slice(2, 4)}) ${d.slice(4, 8)}-${d.slice(8)}`;
    }
    if (d.length >= 10 && d.length <= 13) {
        return `+${d}`;
    }
    return d;
}

function isJustDigits(str) {
    return /^\+?\d[\d\s()-]*$/.test(String(str || '').trim());
}

function resolveContactName(jid, fallbackName) {
    const realPhone = resolvePhoneFromJid(jid);
    const phoneJid = realPhone ? `${realPhone}@s.whatsapp.net` : '';
    const bk = brCompareKey(realPhone);
    const c1 = contactsMap.get(jid);
    const c2 = phoneJid ? contactsMap.get(phoneJid) : null;
    const c3 = bk ? contactsByBrKey.get(bk) : null;

    // 1. Nome exato salvo na agenda do celular pareado (phonebookName)
    const agenda = c1?.phonebookName || c2?.phonebookName || c3?.phonebookName || '';
    if (agenda) return agenda;

    // 2. Se NÃO está salvo na agenda do celular: igual ao WhatsApp do celular,
    // exibe o nome verificado apenas para contas comerciais oficiais, ou o número formatado
    const verified = c1?.verifiedName || c2?.verifiedName || c3?.verifiedName || '';
    if (verified && !isJustDigits(verified)) return verified;

    // Se for um @lid ainda sem número mapeado, usa pushName para não exibir ID interno
    if (String(jid).includes('@lid') && realPhone.length > 13 && !realPhone.startsWith('55')) {
        const push = c1?.notify || fallbackName || '';
        if (push && !isJustDigits(push)) return `~${push}`;
    }

    return formatPhoneDisplay(realPhone) || realPhone;
}

function registerLidPnPair(lidVal, pnVal) {
    if (!lidVal || !pnVal) return;
    const lidRaw = String(lidVal).split('@')[0].split(':')[0];
    const pnRaw = String(pnVal).split('@')[0].split(':')[0];
    if (!lidRaw || !pnRaw) return;
    lidToPhoneMap.set(lidRaw, pnRaw);

    // Cruza eventual contato já salvo pelo número com o @lid
    const pnContact = contactsMap.get(`${pnRaw}@s.whatsapp.net`) || contactsByBrKey.get(brCompareKey(pnRaw));
    if (pnContact && pnContact.phonebookName) {
        const lidJid = `${lidRaw}@lid`;
        const prevLid = contactsMap.get(lidJid) || {};
        contactsMap.set(lidJid, {
            ...prevLid,
            id: lidJid,
            name: pnContact.phonebookName,
            phonebookName: pnContact.phonebookName,
            phone: formatPhoneDisplay(pnRaw) || pnRaw,
            rawPhone: pnRaw
        });
    }
}

function upsertContactRecord(c, isPhonebookSource = true) {
    if (!c || !isIndividualJid(c.id)) return;
    const rawId = c.id.split('@')[0].split(':')[0];
    const lidRaw = c.lid ? String(c.lid).split('@')[0].split(':')[0] : (c.id.includes('@lid') ? rawId : '');
    const pnRaw = c.phoneNumber ? String(c.phoneNumber).split('@')[0].split(':')[0] : (!c.id.includes('@lid') ? rawId : '');
    if (lidRaw && pnRaw) {
        registerLidPnPair(lidRaw, pnRaw);
    }

    const existing = contactsMap.get(c.id) || {};
    const incomingAgendaName = (isPhonebookSource && c.name && !isJustDigits(c.name)) ? c.name.trim() : '';
    const phonebookName = incomingAgendaName || existing.phonebookName || '';
    const verifiedName = c.verifiedName || existing.verifiedName || '';
    const notify = c.notify || (!isPhonebookSource && c.name ? c.name : '') || existing.notify || '';
    const name = phonebookName || verifiedName || notify || existing.name || '';
    const phone = pnRaw || resolvePhoneFromJid(c.id);
    const rec = {
        id: c.id,
        name,
        phonebookName,
        notify,
        verifiedName,
        phone: formatPhoneDisplay(phone) || phone,
        rawPhone: phone
    };
    contactsMap.set(c.id, rec);
    if (c.lid && isIndividualJid(c.lid)) {
        const prevLid = contactsMap.get(c.lid) || {};
        contactsMap.set(c.lid, {
            ...prevLid,
            ...rec,
            id: c.lid,
            phonebookName: phonebookName || prevLid.phonebookName || ''
        });
    }
    const bk = brCompareKey(phone);
    if (bk) {
        const prev = contactsByBrKey.get(bk);
        if (!prev || phonebookName || !prev.phonebookName) {
            contactsByBrKey.set(bk, {
                ...(prev || {}),
                ...rec,
                phonebookName: phonebookName || prev?.phonebookName || ''
            });
        }
    }
}
let isConnecting = false;
let reconnectTimer = null;
let saveCacheTimer = null;

function loadCache() {
    try {
        if (!fs.existsSync(CACHE_FILE)) return;
        const raw = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'), BufferJSON.reviver);
        if (raw.lidMap && typeof raw.lidMap === 'object') {
            for (const [l, p] of Object.entries(raw.lidMap)) {
                if (l && p) lidToPhoneMap.set(l, p);
            }
        }
        if (Array.isArray(raw.contacts)) {
            for (const c of raw.contacts) {
                contactsMap.set(c.id, c);
                const p = c.rawPhone || resolvePhoneFromJid(c.id);
                const bk = brCompareKey(p);
                if (bk) {
                    const prev = contactsByBrKey.get(bk);
                    if (!prev || (!prev.phonebookName && c.phonebookName)) {
                        contactsByBrKey.set(bk, c);
                    }
                }
            }
        }
        if (Array.isArray(raw.chats)) {
            for (const ch of raw.chats) chatsMap.set(ch.id, ch);
        }
        if (raw.messages && typeof raw.messages === 'object') {
            for (const [jid, list] of Object.entries(raw.messages)) {
                if (Array.isArray(list)) messagesMap.set(jid, list);
            }
        }
        if (raw.rawMessages && typeof raw.rawMessages === 'object') {
            for (const [mid, m] of Object.entries(raw.rawMessages)) {
                rawMessagesMap.set(mid, m);
            }
        }
    } catch (e) {
        console.error('Erro ao carregar cache de conversas:', e.message);
    }
}

function saveCacheNow() {
    try {
        const rawEntries = Array.from(rawMessagesMap.entries()).slice(-500);
        const payload = {
            lidMap: Object.fromEntries(lidToPhoneMap.entries()),
            contacts: Array.from(contactsMap.values()),
            chats: Array.from(chatsMap.values()),
            messages: Object.fromEntries(messagesMap.entries()),
            rawMessages: Object.fromEntries(rawEntries)
        };
        fs.writeFileSync(CACHE_FILE, JSON.stringify(payload, BufferJSON.replacer), 'utf8');
    } catch (e) {
        console.error('Erro ao salvar cache de conversas:', e.message);
    }
}

function scheduleSaveCache() {
    if (saveCacheTimer) clearTimeout(saveCacheTimer);
    saveCacheTimer = setTimeout(saveCacheNow, 800);
}

async function forceFullPhonebookSync() {
    if (!sock || !isConnected || !authStateRef) return 0;
    // Zera versão local de critical_unblock_low para baixar snapshot completo da agenda do celular
    await authStateRef.keys.set({
        'app-state-sync-version': { critical_unblock_low: null }
    });
    await sock.resyncAppState(['critical_unblock_low'], true);
    if (sock.ev && typeof sock.ev.flush === 'function') {
        sock.ev.flush();
    }
    try {
        await sock.resyncAppState(['regular_high', 'regular_low', 'regular'], false);
        if (sock.ev && typeof sock.ev.flush === 'function') {
            sock.ev.flush();
        }
    } catch (e) {}
    saveCacheNow();
    return Array.from(contactsMap.values()).filter(c => !!c.phonebookName).length;
}

loadCache();

function isIndividualJid(jid) {
    return typeof jid === 'string' && jid.includes('@') && !jid.includes('@g.us') && !jid.includes('status@broadcast') && !jid.includes('@newsletter');
}

function toTimestampSec(ts) {
    if (!ts) return Math.floor(Date.now() / 1000);
    if (typeof ts === 'number') return ts > 1e12 ? Math.floor(ts / 1000) : ts;
    if (typeof ts === 'object' && typeof ts.toNumber === 'function') return ts.toNumber();
    const n = Number(ts);
    return Number.isFinite(n) ? (n > 1e12 ? Math.floor(n / 1000) : n) : Math.floor(Date.now() / 1000);
}

function unwrapMessage(msg) {
    if (!msg) return null;
    if (msg.ephemeralMessage?.message) return unwrapMessage(msg.ephemeralMessage.message);
    if (msg.viewOnceMessage?.message) return unwrapMessage(msg.viewOnceMessage.message);
    if (msg.viewOnceMessageV2?.message) return unwrapMessage(msg.viewOnceMessageV2.message);
    return msg;
}

function extractMessageInfo(m) {
    const msg = unwrapMessage(m?.message);
    if (!msg) return { text: '', mediaType: null, mimetype: null, fileName: null };
    if (msg.conversation) return { text: msg.conversation, mediaType: null, mimetype: null, fileName: null };
    if (msg.extendedTextMessage?.text) return { text: msg.extendedTextMessage.text, mediaType: null, mimetype: null, fileName: null };
    if (msg.imageMessage) return { text: msg.imageMessage.caption || '', mediaType: 'image', mimetype: msg.imageMessage.mimetype || 'image/jpeg', fileName: 'imagem.jpg' };
    if (msg.videoMessage) return { text: msg.videoMessage.caption || '', mediaType: 'video', mimetype: msg.videoMessage.mimetype || 'video/mp4', fileName: 'video.mp4' };
    if (msg.audioMessage) return { text: '', mediaType: 'audio', mimetype: msg.audioMessage.mimetype || 'audio/ogg; codecs=opus', fileName: 'audio.ogg' };
    if (msg.stickerMessage) return { text: '', mediaType: 'sticker', mimetype: msg.stickerMessage.mimetype || 'image/webp', fileName: 'figurinha.webp' };
    if (msg.documentMessage) return { text: msg.documentMessage.caption || '', mediaType: 'document', mimetype: msg.documentMessage.mimetype || 'application/octet-stream', fileName: msg.documentMessage.fileName || 'documento' };
    if (msg.contactMessage) return { text: `👤 Contato: ${msg.contactMessage.displayName || ''}`, mediaType: null, mimetype: null, fileName: null };
    if (msg.locationMessage) return { text: '📍 Localização', mediaType: null, mimetype: null, fileName: null };
    if (msg.buttonsResponseMessage?.selectedDisplayText) return { text: msg.buttonsResponseMessage.selectedDisplayText, mediaType: null, mimetype: null, fileName: null };
    if (msg.listResponseMessage?.title) return { text: msg.listResponseMessage.title, mediaType: null, mimetype: null, fileName: null };
    return { text: '', mediaType: null, mimetype: null, fileName: null };
}

function extractMessageText(m) {
    const info = extractMessageInfo(m);
    if (info.text) return info.text;
    if (info.mediaType === 'image') return '📷 Imagem';
    if (info.mediaType === 'video') return '🎥 Vídeo';
    if (info.mediaType === 'audio') return '🎵 Áudio';
    if (info.mediaType === 'sticker') return '🏷️ Figurinha';
    if (info.mediaType === 'document') return `📄 ${info.fileName || 'Documento'}`;
    return '';
}

function safeMediaKey(msgId) {
    return String(msgId || '').replace(/[^a-zA-Z0-9_-]/g, '_');
}

function recordMessage(jid, item) {
    if (!isIndividualJid(jid)) return;
    const list = messagesMap.get(jid) || [];
    const existingIdx = item.id ? list.findIndex(x => x.id === item.id) : -1;
    if (existingIdx !== -1) {
        if (!list[existingIdx].mediaType && item.mediaType) {
            list[existingIdx] = { ...list[existingIdx], ...item };
            messagesMap.set(jid, list);
            scheduleSaveCache();
        }
        return;
    }
    list.push(item);
    list.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    if (list.length > 200) list.splice(0, list.length - 200);
    messagesMap.set(jid, list);

    const existing = chatsMap.get(jid) || {};
    const realPhone = resolvePhoneFromJid(jid);
    const phone = formatPhoneDisplay(realPhone) || realPhone;
    const candidateName = (!item.fromMe && item.pushName ? item.pushName : '') || existing.name || '';
    const name = resolveContactName(jid, candidateName);
    const previewLabel = item.text || (item.mediaType === 'image' ? '📷 Imagem' : item.mediaType === 'audio' ? '🎵 Áudio' : item.mediaType === 'video' ? '🎥 Vídeo' : item.mediaType === 'sticker' ? '🏷️ Figurinha' : item.mediaType === 'document' ? `📄 ${item.fileName || 'Documento'}` : '');

    if (!existing.lastTimestamp || (item.timestamp || 0) >= existing.lastTimestamp) {
        chatsMap.set(jid, {
            id: jid,
            phone,
            name,
            lastMessage: previewLabel || existing.lastMessage || '',
            lastTimestamp: item.timestamp || existing.lastTimestamp || 0,
            unreadCount: existing.unreadCount || 0
        });
    } else if (!existing.name && name) {
        chatsMap.set(jid, { ...existing, name });
    }
    scheduleSaveCache();
}

function scheduleReconnect(delayMs = 2000) {
    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
    }
    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connectToWhatsApp();
    }, delayMs);
}

async function connectToWhatsApp() {
    if (isConnecting) return;
    isConnecting = true;

    try {
        if (sock) {
            try { sock.ev.removeAllListeners(); sock.end(); } catch (e) {}
            sock = null;
        }
        fs.mkdirSync(AUTH_DIR, { recursive: true });
        const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
        authStateRef = state;
        const { version } = await fetchLatestBaileysVersion();

        sock = makeWASocket({
            version,
            logger: pino({ level: 'silent' }),
            printQRInTerminal: false,
            auth: state,
            syncFullHistory: true,
            markOnlineOnConnect: false,
            keepAliveIntervalMs: 25000,
            connectTimeoutMs: 60000,
            browser: ['Spider Tech Comercial', 'Chrome', '1.0.0']
        });

        sock.ev.on('creds.update', saveCreds);

        sock.ev.on('connection.update', async (update) => {
            const { connection, lastDisconnect, qr } = update;

            if (qr) {
                currentQr = qr;
                try {
                    currentQrDataUrl = await qrcode.toDataURL(qr, {
                        width: 280,
                        margin: 2,
                        color: { dark: '#0f172a', light: '#ffffff' }
                    });
                    console.log('QR Code gerado e pronto para leitura.');
                } catch (err) {
                    console.error('Erro ao converter QR Code:', err);
                }
            }

            if (connection === 'close') {
                const statusCode = (lastDisconnect?.error)?.output?.statusCode;
                const isLoggedOut = statusCode === DisconnectReason.loggedOut;
                isConnected = false;
                connectedUser = null;
                currentQr = null;
                currentQrDataUrl = null;
                isConnecting = false;

                console.log('Conexão WhatsApp encerrada. Motivo:', statusCode, 'LoggedOut?', isLoggedOut);

                if (isLoggedOut) {
                    // Sessão expirada ou desconectada no celular: limpa credenciais e gera novo QR Code
                    try {
                        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
                        console.log('Sessão antiga removida. Gerando novo QR Code...');
                    } catch (e) {
                        console.error('Erro ao limpar sessão antiga:', e);
                    }
                    scheduleReconnect(1500);
                } else if (statusCode === DisconnectReason.connectionReplaced) {
                    console.log('Conexão substituída por outra sessão; aguardando 10s para reconectar...');
                    scheduleReconnect(10000);
                } else {
                    scheduleReconnect(3000);
                }
            } else if (connection === 'open') {
                isConnected = true;
                isConnecting = false;
                currentQr = null;
                currentQrDataUrl = null;
                connectedUser = sock.user?.id ? sock.user.id.split(':')[0] : 'Conectado';
                console.log('✅ WhatsApp Conectado com sucesso! Número:', connectedUser);
                // Sincroniza contatos da agenda do celular pareado
                setTimeout(async () => {
                    try {
                        const pbCount = Array.from(contactsMap.values()).filter(c => !!c.phonebookName).length;
                        if (pbCount < 5) {
                            const synced = await forceFullPhonebookSync();
                            console.log('📒 Snapshot completo da agenda sincronizado! Contatos da agenda:', synced);
                        } else if (sock && isConnected && typeof sock.resyncAppState === 'function') {
                            await sock.resyncAppState(ALL_WA_PATCH_NAMES, false);
                            if (sock.ev && typeof sock.ev.flush === 'function') sock.ev.flush();
                            saveCacheNow();
                        }
                    } catch (e) {
                        console.error('Erro ao sincronizar agenda:', e.message);
                    }
                }, 1500);
            }
        });
    } catch (err) {
        isConnecting = false;
        console.error('Erro ao conectar no WhatsApp:', err);
        scheduleReconnect(4000);
        return;
    }

    // Sincronização de contatos e histórico de conversas
    sock.ev.on('lid-mapping.update', (data) => {
        const items = Array.isArray(data) ? data : (data ? [data] : []);
        for (const item of items) {
            if (item && item.lid && item.pn) {
                registerLidPnPair(item.lid, item.pn);
            }
        }
        scheduleSaveCache();
    });

    sock.ev.on('contacts.upsert', (newContacts) => {
        for (const c of newContacts) {
            // contacts.upsert com c.name vem do AppState critical_unblock_low (agenda real do celular)
            upsertContactRecord(c, !!c.name);
        }
        scheduleSaveCache();
    });

    sock.ev.on('contacts.update', (updates) => {
        for (const c of updates) {
            upsertContactRecord(c, !!c.name);
        }
        scheduleSaveCache();
    });

    sock.ev.on('messaging-history.set', ({ chats, contacts, messages, lidPnMappings }) => {
        if (Array.isArray(lidPnMappings)) {
            for (const m of lidPnMappings) {
                if (m && m.lid && m.pn) registerLidPnPair(m.lid, m.pn);
            }
        }
        if (Array.isArray(contacts)) {
            for (const c of contacts) {
                // Em messaging-history.set, chat.displayName pode ser pushName, não sobrescreve agenda
                upsertContactRecord(c, false);
            }
        }
        if (Array.isArray(chats)) {
            for (const ch of chats) {
                if (isIndividualJid(ch.id)) {
                    const existing = chatsMap.get(ch.id) || {};
                    const realPhone = resolvePhoneFromJid(ch.id);
                    const phone = formatPhoneDisplay(realPhone) || realPhone;
                    const name = resolveContactName(ch.id, ch.name || existing.name || '');
                    chatsMap.set(ch.id, {
                        id: ch.id,
                        phone,
                        name,
                        lastMessage: existing.lastMessage || '',
                        lastTimestamp: toTimestampSec(ch.conversationTimestamp) || existing.lastTimestamp || 0,
                        unreadCount: ch.unreadCount ?? existing.unreadCount ?? 0
                    });
                }
            }
        }
        if (Array.isArray(messages)) {
            for (const m of messages) {
                const jid = m.key?.remoteJid;
                const info = extractMessageInfo(m);
                const preview = extractMessageText(m);
                if (isIndividualJid(jid) && (preview || info.mediaType)) {
                    const msgId = m.key?.id || `${Date.now()}_${Math.random()}`;
                    if (info.mediaType) rawMessagesMap.set(msgId, m);
                    recordMessage(jid, {
                        id: msgId,
                        fromMe: !!m.key?.fromMe,
                        text: info.text || (!info.mediaType ? preview : ''),
                        mediaType: info.mediaType,
                        mimetype: info.mimetype,
                        fileName: info.fileName,
                        timestamp: toTimestampSec(m.messageTimestamp),
                        pushName: m.pushName || ''
                    });
                }
            }
        }
        scheduleSaveCache();
    });

    sock.ev.on('chats.upsert', (chats) => {
        for (const ch of chats) {
            if (isIndividualJid(ch.id)) {
                const existing = chatsMap.get(ch.id) || {};
                const realPhone = resolvePhoneFromJid(ch.id);
                const phone = formatPhoneDisplay(realPhone) || realPhone;
                const name = resolveContactName(ch.id, ch.name || existing.name || '');
                chatsMap.set(ch.id, {
                    id: ch.id,
                    phone,
                    name,
                    lastMessage: existing.lastMessage || '',
                    lastTimestamp: toTimestampSec(ch.conversationTimestamp) || existing.lastTimestamp || 0,
                    unreadCount: ch.unreadCount ?? existing.unreadCount ?? 0
                });
            }
        }
        scheduleSaveCache();
    });

    sock.ev.on('chats.update', (updates) => {
        for (const ch of updates) {
            if (isIndividualJid(ch.id) && chatsMap.has(ch.id)) {
                const existing = chatsMap.get(ch.id);
                chatsMap.set(ch.id, {
                    ...existing,
                    name: ch.name || existing.name,
                    lastTimestamp: ch.conversationTimestamp ? toTimestampSec(ch.conversationTimestamp) : existing.lastTimestamp,
                    unreadCount: ch.unreadCount !== undefined ? ch.unreadCount : existing.unreadCount
                });
            }
        }
        scheduleSaveCache();
    });

    sock.ev.on('messages.upsert', ({ messages }) => {
        if (!Array.isArray(messages)) return;
        for (const m of messages) {
            const jid = m.key?.remoteJid;
            const info = extractMessageInfo(m);
            const preview = extractMessageText(m);
            if (isIndividualJid(jid) && (preview || info.mediaType)) {
                const msgId = m.key?.id || `${Date.now()}_${Math.random()}`;
                if (info.mediaType) rawMessagesMap.set(msgId, m);
                recordMessage(jid, {
                    id: msgId,
                    fromMe: !!m.key?.fromMe,
                    text: info.text || (!info.mediaType ? preview : ''),
                    mediaType: info.mediaType,
                    mimetype: info.mimetype,
                    fileName: info.fileName,
                    timestamp: toTimestampSec(m.messageTimestamp),
                    pushName: m.pushName || ''
                });
            }
        }
    });
}

// ==========================================
// ENDPOINTS HTTP
// ==========================================

// Status da conexão
app.get('/status', (req, res) => {
    res.json({
        connected: isConnected,
        user: connectedUser,
        hasQr: !!currentQrDataUrl,
        qr: currentQrDataUrl
    });
});

function brCompareKey(digits) {
    const d = String(digits || '').replace(/\D/g, '');
    if (d.startsWith('55') && d.length === 13 && d[4] === '9') {
        return d.slice(0, 4) + d.slice(5);
    }
    return d;
}

async function resolveTargetJid(to) {
    const raw = String(to || '').trim();
    if (raw.includes('@')) return raw;

    let cleanPhone = raw.replace(/\D/g, '');
    if ((cleanPhone.length === 10 || cleanPhone.length === 11) && !cleanPhone.startsWith('55')) {
        cleanPhone = '55' + cleanPhone;
    }
    const targetKey = brCompareKey(cleanPhone);

    // 1. Verifica se já existe conversa sincronizada com esse número (com ou sem 9º dígito)
    for (const ch of chatsMap.values()) {
        const chPhone = resolvePhoneFromJid(ch.id);
        if (brCompareKey(chPhone) === targetKey) {
            return ch.id;
        }
    }

    // 2. Verifica nos contatos sincronizados
    for (const c of contactsMap.values()) {
        const cPhone = resolvePhoneFromJid(c.id);
        if (brCompareKey(cPhone) === targetKey) {
            return c.id;
        }
    }

    // 3. Consulta diretamente no WhatsApp (testa com e sem 9º dígito para números BR)
    if (sock && isConnected && typeof sock.onWhatsApp === 'function') {
        const candidates = [cleanPhone];
        if (cleanPhone.startsWith('55') && cleanPhone.length === 13 && cleanPhone[4] === '9') {
            candidates.push(cleanPhone.slice(0, 4) + cleanPhone.slice(5));
        } else if (cleanPhone.startsWith('55') && cleanPhone.length === 12) {
            candidates.push(cleanPhone.slice(0, 4) + '9' + cleanPhone.slice(4));
        }
        try {
            const results = await sock.onWhatsApp(...candidates);
            const match = Array.isArray(results) ? results.find(r => r && r.exists) : null;
            if (match) {
                if (match.lid && chatsMap.has(match.lid)) return match.lid;
                if (match.jid && chatsMap.has(match.jid)) return match.jid;
                return match.jid || `${cleanPhone}@s.whatsapp.net`;
            }
        } catch (e) {}
    }

    return `${cleanPhone}@s.whatsapp.net`;
}

async function waitForConnection(maxWaitMs = 5000) {
    if (isConnected && sock) return true;
    const start = Date.now();
    while (Date.now() - start < maxWaitMs) {
        await new Promise(r => setTimeout(r, 250));
        if (isConnected && sock) return true;
    }
    return false;
}

// Envio de mensagem
app.post('/send', async (req, res) => {
    if (!(await waitForConnection(5000))) {
        return res.status(400).json({ ok: false, error: 'WhatsApp não está conectado no momento.' });
    }

    let { to, message } = req.body;
    if (!to || !message) {
        return res.status(400).json({ ok: false, error: 'Parâmetros "to" e "message" são obrigatórios.' });
    }

    const jid = await resolveTargetJid(to);

    try {
        const result = await sock.sendMessage(jid, { text: message });
        recordMessage(jid, {
            id: result?.key?.id || `local_${Date.now()}`,
            fromMe: true,
            text: message,
            timestamp: Math.floor(Date.now() / 1000),
            pushName: ''
        });
        res.json({ ok: true, result });
    } catch (err) {
        console.error('Erro ao enviar mensagem WhatsApp:', err);
        res.status(500).json({ ok: false, error: err.message });
    }
});

// Contatos sincronizados (apenas agenda real do celular, deduplicados)
app.get('/contacts', (req, res) => {
    const byKey = new Map();
    for (const c of contactsMap.values()) {
        if (!c.phonebookName) continue;
        const realPhone = resolvePhoneFromJid(c.id);
        const key = brCompareKey(realPhone) || c.id;
        if (!byKey.has(key)) {
            byKey.set(key, {
                id: c.id,
                name: c.phonebookName,
                phonebookName: c.phonebookName,
                phone: formatPhoneDisplay(realPhone) || c.phone || realPhone
            });
        }
    }
    const list = Array.from(byKey.values()).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'pt-BR'));
    res.json(list);
});

// Iniciar ou abrir conversa com contato (carrega histórico se já existir)
app.post('/start-chat', async (req, res) => {
    const { to, name } = req.body || {};
    if (!to) {
        return res.status(400).json({ ok: false, error: 'Informe o contato ou telefone.' });
    }
    try {
        const jid = await resolveTargetJid(to);
        const realPhone = resolvePhoneFromJid(jid);
        const targetBk = brCompareKey(realPhone);

        // Verifica se já existe conversa com esse JID ou mesmo telefone normalizado
        let existingJid = chatsMap.has(jid) ? jid : null;
        if (!existingJid && targetBk) {
            for (const ch of chatsMap.values()) {
                if (brCompareKey(resolvePhoneFromJid(ch.id)) === targetBk) {
                    existingJid = ch.id;
                    break;
                }
            }
        }

        if (existingJid) {
            const ch = chatsMap.get(existingJid);
            const rp = resolvePhoneFromJid(existingJid);
            return res.json({
                ok: true,
                existing: true,
                chat: {
                    ...ch,
                    phone: formatPhoneDisplay(rp) || ch.phone || rp,
                    name: resolveContactName(existingJid, name || ch.name)
                }
            });
        }

        const displayPhone = formatPhoneDisplay(realPhone) || realPhone;
        const displayName = resolveContactName(jid, name || '') || displayPhone;
        const newChat = {
            id: jid,
            phone: displayPhone,
            name: displayName,
            lastMessage: '',
            lastTimestamp: Math.floor(Date.now() / 1000),
            unreadCount: 0
        };
        chatsMap.set(jid, newChat);
        saveCacheNow();
        return res.json({ ok: true, existing: false, chat: newChat });
    } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
    }
});

// Criar/atualizar contato(s) localmente e via AppState do WhatsApp
app.post('/upsert-contact', async (req, res) => {
    const { name, phone, contacts } = req.body || {};

    // Modo lote (importação Google Contacts)
    if (Array.isArray(contacts)) {
        let imported = 0;
        for (const item of contacts) {
            const cName = String(item?.name || '').trim();
            let clean = String(item?.phone || '').replace(/\D/g, '');
            if (!cName || clean.length < 8) continue;
            if ((clean.length === 10 || clean.length === 11) && !clean.startsWith('55')) {
                clean = '55' + clean;
            }
            const jid = `${clean}@s.whatsapp.net`;
            upsertContactRecord({ id: jid, name: cName, phoneNumber: clean }, true);
            imported++;
        }
        saveCacheNow();
        return res.json({ ok: true, imported });
    }

    const cleanName = String(name || '').trim();
    const rawPhone = String(phone || '').trim();
    if (!cleanName || !rawPhone) {
        return res.status(400).json({ ok: false, error: 'Nome e telefone são obrigatórios.' });
    }

    try {
        const targetJid = await resolveTargetJid(rawPhone);
        let cleanDigits = resolvePhoneFromJid(targetJid).replace(/\D/g, '');
        if ((cleanDigits.length === 10 || cleanDigits.length === 11) && !cleanDigits.startsWith('55')) {
            cleanDigits = '55' + cleanDigits;
        }
        const pnJid = `${cleanDigits}@s.whatsapp.net`;

        upsertContactRecord({ id: pnJid, name: cleanName, phoneNumber: cleanDigits, lid: targetJid.includes('@lid') ? targetJid : undefined }, true);
        if (targetJid !== pnJid) {
            upsertContactRecord({ id: targetJid, name: cleanName, phoneNumber: cleanDigits }, true);
        }

        // Atualiza nome nas conversas existentes desse número
        const targetBk = brCompareKey(cleanDigits);
        for (const [cid, ch] of chatsMap.entries()) {
            if (cid === targetJid || cid === pnJid || (targetBk && brCompareKey(resolvePhoneFromJid(cid)) === targetBk)) {
                chatsMap.set(cid, { ...ch, name: cleanName });
            }
        }

        // Sincroniza também no AppState do WhatsApp se conectado
        if (sock && isConnected && typeof sock.addOrEditContact === 'function') {
            const firstName = cleanName.split(/\s+/)[0] || cleanName;
            sock.addOrEditContact(pnJid, { fullName: cleanName, firstName }).catch(() => {});
        }

        saveCacheNow();
        return res.json({
            ok: true,
            jid: targetJid,
            contact: {
                id: targetJid,
                name: cleanName,
                phone: formatPhoneDisplay(cleanDigits) || cleanDigits
            }
        });
    } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
    }
});

// Força re-sincronização completa do snapshot da agenda do celular
app.post('/resync-contacts', async (req, res) => {
    if (!isConnected || !sock) {
        return res.status(400).json({ ok: false, error: 'WhatsApp não está conectado.' });
    }
    try {
        const pbCount = await forceFullPhonebookSync();
        return res.json({ ok: true, contactsCount: pbCount });
    } catch (err) {
        return res.status(500).json({ ok: false, error: err.message });
    }
});

// Conversas sincronizadas (deduplicadas por telefone real e com nome da agenda)
app.get('/chats', (req, res) => {
    const byKey = new Map();
    for (const ch of chatsMap.values()) {
        const realPhone = resolvePhoneFromJid(ch.id);
        const key = brCompareKey(realPhone) || ch.id;
        const normalized = {
            ...ch,
            phone: formatPhoneDisplay(realPhone) || ch.phone || realPhone,
            name: resolveContactName(ch.id, ch.name)
        };
        const prev = byKey.get(key);
        if (!prev) {
            byKey.set(key, normalized);
        } else {
            const prevCount = (messagesMap.get(prev.id) || []).length;
            const curCount = (messagesMap.get(normalized.id) || []).length;
            const keepCur = (normalized.lastTimestamp || 0) > (prev.lastTimestamp || 0) || curCount > prevCount;
            const winner = keepCur ? normalized : prev;
            const loser = keepCur ? prev : normalized;
            byKey.set(key, {
                ...winner,
                name: !isJustDigits(winner.name) ? winner.name : loser.name,
                lastMessage: winner.lastMessage || loser.lastMessage,
                unreadCount: (winner.unreadCount || 0) + (loser.unreadCount || 0)
            });
        }
    }
    const list = Array.from(byKey.values())
        .sort((a, b) => (b.lastTimestamp || 0) - (a.lastTimestamp || 0));
    res.json(list);
});

// Mensagens de uma conversa específica
app.get('/messages/:jid', (req, res) => {
    const jid = decodeURIComponent(req.params.jid);
    const chat = chatsMap.get(jid) || null;
    if (chat && chat.unreadCount) {
        chatsMap.set(jid, { ...chat, unreadCount: 0 });
        scheduleSaveCache();
    }
    const messages = messagesMap.get(jid) || [];
    res.json({ ok: true, jid, chat, messages });
});

// Foto de perfil / avatar do contato
app.get('/avatar/:jid', async (req, res) => {
    const jid = decodeURIComponent(req.params.jid);
    const safeId = safeMediaKey(jid);
    const imgPath = path.join(AVATAR_DIR, `${safeId}.jpg`);

    if (fs.existsSync(imgPath)) {
        const ageMs = Date.now() - fs.statSync(imgPath).mtimeMs;
        if (ageMs < 24 * 60 * 60 * 1000) {
            res.setHeader('Content-Type', 'image/jpeg');
            res.setHeader('Cache-Control', 'public, max-age=3600');
            return res.sendFile(imgPath);
        }
    }

    if (avatarMiss.has(jid) || !sock || !isConnected) {
        return res.status(404).end();
    }

    try {
        let url = null;
        try {
            url = await sock.profilePictureUrl(jid, 'image');
        } catch (e) {
            try {
                url = await sock.profilePictureUrl(jid, 'preview');
            } catch (e2) {}
        }

        if (!url) {
            avatarMiss.add(jid);
            return res.status(404).end();
        }

        const resp = await fetch(url);
        if (!resp.ok) {
            avatarMiss.add(jid);
            return res.status(404).end();
        }
        const buf = Buffer.from(await resp.arrayBuffer());
        fs.mkdirSync(AVATAR_DIR, { recursive: true });
        fs.writeFileSync(imgPath, buf);
        res.setHeader('Content-Type', resp.headers.get('content-type') || 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        return res.send(buf);
    } catch (err) {
        avatarMiss.add(jid);
        return res.status(404).end();
    }
});

// Download / stream de mídia (imagem, áudio, vídeo, figurinha, documento)
app.get('/media/:msgId', async (req, res) => {
    const msgId = decodeURIComponent(req.params.msgId);
    const safeId = safeMediaKey(msgId);
    const binPath = path.join(MEDIA_DIR, `${safeId}.bin`);
    const metaPath = path.join(MEDIA_DIR, `${safeId}.meta.json`);
    const dispType = req.query.download === '1' ? 'attachment' : 'inline';

    const serveCached = () => {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        res.setHeader('Content-Type', meta.mimetype || 'application/octet-stream');
        res.setHeader('Accept-Ranges', 'bytes');
        if (meta.fileName) {
            res.setHeader('Content-Disposition', `${dispType}; filename="${meta.fileName.replace(/"/g, '')}"`);
        }
        return res.sendFile(binPath);
    };

    if (fs.existsSync(binPath) && fs.existsSync(metaPath)) {
        try {
            return serveCached();
        } catch (e) {}
    }

    const rawMsg = rawMessagesMap.get(msgId);
    if (!rawMsg) {
        return res.status(404).json({ ok: false, error: 'Mídia não disponível em memória (reconecte ou aguarde nova mensagem).' });
    }

    try {
        const info = extractMessageInfo(rawMsg);
        const buffer = await downloadMediaMessage(
            rawMsg,
            'buffer',
            {},
            {
                logger: pino({ level: 'silent' }),
                reuploadRequest: sock ? sock.updateMediaMessage : undefined
            }
        );
        fs.mkdirSync(MEDIA_DIR, { recursive: true });
        fs.writeFileSync(binPath, buffer);
        fs.writeFileSync(metaPath, JSON.stringify({ mimetype: info.mimetype, fileName: info.fileName }), 'utf8');
        return serveCached();
    } catch (err) {
        console.error('Erro ao baixar mídia:', err);
        return res.status(500).json({ ok: false, error: err.message });
    }
});

// Envio de mídia (imagem, áudio, documento)
app.post('/send-media', async (req, res) => {
    if (!(await waitForConnection(5000))) {
        return res.status(400).json({ ok: false, error: 'WhatsApp não está conectado no momento.' });
    }
    const { to, mimetype, fileName, dataBase64, caption, isVoiceNote } = req.body || {};
    if (!to || !dataBase64) {
        return res.status(400).json({ ok: false, error: 'Parâmetros "to" e "dataBase64" são obrigatórios.' });
    }

    const jid = await resolveTargetJid(to);

    try {
        const cleanB64 = String(dataBase64).replace(/^data:[^;]+;base64,/, '');
        const buffer = Buffer.from(cleanB64, 'base64');
        const mime = mimetype || 'application/octet-stream';

        let payload;
        let mediaType = 'document';
        if (mime.startsWith('image/')) {
            mediaType = 'image';
            payload = { image: buffer, mimetype: mime, caption: caption || '' };
        } else if (mime.startsWith('video/')) {
            mediaType = 'video';
            payload = { video: buffer, mimetype: mime, caption: caption || '' };
        } else if (mime.startsWith('audio/')) {
            mediaType = 'audio';
            payload = { audio: buffer, mimetype: mime, ptt: !!isVoiceNote };
        } else {
            payload = { document: buffer, mimetype: mime, fileName: fileName || 'arquivo', caption: caption || '' };
        }

        const result = await sock.sendMessage(jid, payload);
        const msgId = result?.key?.id || `local_${Date.now()}`;
        const safeId = safeMediaKey(msgId);
        fs.mkdirSync(MEDIA_DIR, { recursive: true });
        fs.writeFileSync(path.join(MEDIA_DIR, `${safeId}.bin`), buffer);
        fs.writeFileSync(path.join(MEDIA_DIR, `${safeId}.meta.json`), JSON.stringify({ mimetype: mime, fileName: fileName || 'arquivo' }), 'utf8');

        recordMessage(jid, {
            id: msgId,
            fromMe: true,
            text: caption || '',
            mediaType,
            mimetype: mime,
            fileName: fileName || 'arquivo',
            timestamp: Math.floor(Date.now() / 1000),
            pushName: ''
        });
        res.json({ ok: true, result });
    } catch (err) {
        console.error('Erro ao enviar mídia WhatsApp:', err);
        res.status(500).json({ ok: false, error: err.message });
    }
});

// Desconectar / Desparear
app.post('/disconnect', async (req, res) => {
    try {
        if (sock) {
            await sock.logout();
        }
    } catch (e) {}

    isConnected = false;
    connectedUser = null;
    currentQr = null;
    currentQrDataUrl = null;
    contactsMap.clear();
    contactsByBrKey.clear();
    chatsMap.clear();
    messagesMap.clear();
    rawMessagesMap.clear();
    avatarMiss.clear();

    try {
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
        fs.rmSync(MEDIA_DIR, { recursive: true, force: true });
        fs.rmSync(AVATAR_DIR, { recursive: true, force: true });
        if (fs.existsSync(CACHE_FILE)) fs.unlinkSync(CACHE_FILE);
    } catch (e) {}

    setTimeout(connectToWhatsApp, 1500);
    res.json({ ok: true, message: 'Desconectado com sucesso. Novo QR Code será gerado.' });
});

const server = app.listen(PORT, '127.0.0.1', () => {
    console.log(`Spider Tech WhatsApp Service rodando em http://127.0.0.1:${PORT}`);
    connectToWhatsApp();
});

server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
        console.log(`Porta ${PORT} já está em uso. Encerrando instância duplicada.`);
        process.exit(0);
    }
    console.error('Erro no servidor HTTP WhatsApp:', err);
});
