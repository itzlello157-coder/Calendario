const express = require('express');
const fs = require('fs');
const path = require('path');
const cors = require('cors');
const bodyParser = require('body-parser');
const { google } = require('googleapis');

// Caricamento minimale del file .env (nessuna dipendenza extra)
try {
    fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/).forEach(r => {
        const m = r.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
        if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    });
} catch (e) { /* .env assente: si usano le variabili d'ambiente */ }

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'data.json');
const TOKEN_FILE = path.join(__dirname, 'tokens.json');
const STATE_FILE = path.join(__dirname, 'gmail_state.json');

const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI || `http://localhost:${PORT}/oauth2callback`
);
const SCOPES = ['https://www.googleapis.com/auth/gmail.readonly'];

// Il token viene salvato: dopo il primo login non serve più rifarlo
try { oauth2Client.setCredentials(JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'))); } catch (e) {}
oauth2Client.on('tokens', t => {
    const merged = { ...oauth2Client.credentials, ...t };
    try { fs.writeFileSync(TOKEN_FILE, JSON.stringify(merged, null, 2)); } catch (e) {}
});

app.use(cors({ origin: [`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`] }));
app.use(bodyParser.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---- Utilità ----
const pad = n => String(n).padStart(2, '0');
const dataLocale = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function leggiDb() {
    try {
        const db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
        if (!Array.isArray(db.eventi)) db.eventi = [];
        return db;
    } catch (e) {
        return { eventi: [] };
    }
}
function scriviDb(db) {
    // Scrittura in un file temporaneo e poi rinomina: data.json non resta mai a metà
    const tmp = DATA_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DATA_FILE);
}
if (!fs.existsSync(DATA_FILE)) scriviDb({ eventi: [] });

// ---- Lettura delle date nei testi ----
const MESI = ['gennaio','febbraio','marzo','aprile','maggio','giugno','luglio','agosto','settembre','ottobre','novembre','dicembre'];
const MESI_ABBR = ['gen','feb','mar','apr','mag','giu','lug','ago','set','ott','nov','dic'];
const meseDaNome = n => { const x = String(n).toLowerCase(); let i = MESI.indexOf(x); if (i >= 0) return i + 1; i = MESI_ABBR.indexOf(x); return i >= 0 ? i + 1 : -1; };
const GIORNI_SETTIMANA = { domenica:0, 'lunedì':1, 'martedì':2, 'mercoledì':3, 'giovedì':4, 'venerdì':5, sabato:6, lunedi:1, martedi:2, mercoledi:3, giovedi:4, venerdi:5 }; // valore = getDay() (0=dom); anche senza accento
const SETTIMANA_KEYS = Object.keys(GIORNI_SETTIMANA);
const dataValida = (y, m, d) => { const t = new Date(y, m - 1, d); return t.getFullYear() === +y && t.getMonth() === m - 1 && t.getDate() === +d; };
const GIORNI = 86400000;
// Parole che, vicino a una data, indicano un impegno (peso maggiore) o una scadenza
const CONTESTO_EVENTO = /(uscit\w*|gita|riunion\w*|collegio|convocat\w*|scrutini|assemblea|colloqui\w*|verific\w*|interrogazion\w*|esam\w*|prova|lezion\w*|incontro|appuntament\w*|open day|festa|spettacolo|concerto|viaggio|cerimonia|sciopero|chiusur\w*|si terr\w*)/i;
const CONTESTO_SCADENZA = /(entro|scadenz\w*|consegn\w*|termine|iscrizion\w*|presentare|inviare|caricare)/i;

// Restituisce tutte le date presenti nel testo, con la posizione in cui compaiono.
// Se l'anno manca si usa quello della data di riferimento (o il successivo, se la data è già passata da un mese).
function trovaDate(testo, riferimento) {
    const rif = new Date(riferimento + 'T12:00:00');
    const trovate = [];
    const aggiungi = (y, mo, d, pos, len) => {
        if (!dataValida(+y, +mo, +d)) return;
        const dt = new Date(+y, +mo - 1, +d, 12);
        if (dt < rif - 60 * GIORNI || dt > +rif + 400 * GIORNI) return;
        trovate.push({ data: `${y}-${pad(mo)}-${pad(d)}`, dt, pos, len });
    };
    const senzaAnno = (mo, d) => {
        let y = rif.getFullYear();
        if (new Date(y, +mo - 1, +d, 12) < rif - 30 * GIORNI) y++;
        return y;
    };
    let m;
    const reA = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
    while ((m = reA.exec(testo))) aggiungi(m[1], m[2], m[3], m.index, m[0].length);
    const reB = /\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})\b/g;
    while ((m = reB.exec(testo))) aggiungi(m[3].length === 2 ? '20' + m[3] : m[3], m[2], m[1], m.index, m[0].length);
    // "14 novembre", "14 nov [2026]" (anche abbreviato)
    const reC = new RegExp(`\\b(\\d{1,2})(?:º|°)?\\s+(${[...MESI, ...MESI_ABBR].join('|')})(?:\\s+(\\d{4}))?\\b`, 'gi');
    while ((m = reC.exec(testo))) {
        const mese = meseDaNome(m[2]);
        if (mese > 0) aggiungi(m[3] || senzaAnno(mese, m[1]), mese, m[1], m.index, m[0].length);
    }
    // "il/entro/per/verifica/riunione/consegna... 12/11" (senza anno)
    const reD = /\b(?:il|entro|del|per|giorno|dal|al|data|scadenza|verifica|riunione|collegio|convocazione|consegna|termine|iscrizione|presentare|inviare|caricare|uscita|gita|appuntamento|incontro|esame|prova|scrutini|assemblea|colloqui)\s+(\d{1,2})[\/.](\d{1,2})\b(?![\/.]\d)/gi;
    while ((m = reD.exec(testo))) aggiungi(senzaAnno(m[2], m[1]), m[2], m[1], m.index, m[0].length);
    // "12/11" senza anno e senza parola di contesto (viene tenuto solo se scelto da scegliScadenze)
    const reE = /\b(\d{1,2})\/(\d{1,2})\b(?![\/.\d])/g;
    while ((m = reE.exec(testo))) aggiungi(senzaAnno(m[2], m[1]), m[2], m[1], m.index, m[0].length);
    // Giorni della settimana: "venerdì" (anche "venerdi"), "lunedì prossimo"
    const reF = new RegExp('(?<![a-zà-ÿ])(' + SETTIMANA_KEYS.join('|') + ')(?:\\s+(prossimo|prossima))?(?![a-zà-ÿ])', 'gi');
    while ((m = reF.exec(testo))) {
        const target = GIORNI_SETTIMANA[m[1].toLowerCase()];
        if (target === undefined) continue;
        const dt = new Date(rif);
        let diff = (target - dt.getDay() + 7) % 7;
        if (/prossim/i.test(m[2] || '')) diff += 7;
        dt.setDate(dt.getDate() + diff);
        aggiungi(dt.getFullYear(), dt.getMonth() + 1, dt.getDate(), m.index, m[0].length);
    }
    return trovate;
}

// Sceglie le date più probabili (al massimo 3): quelle vicine a parole come "verifica", "riunione", "entro",
// poi le più vicine nel futuro. La prima è sempre presente; le altre solo se hanno una parola di contesto.
function scegliScadenze(testo, riferimento, massimo = 3) {
    const rif = new Date(riferimento + 'T12:00:00');
    const cand = trovaDate(testo, riferimento).map(c => {
        const prima = testo.slice(Math.max(0, c.pos - 70), c.pos);
        const ctx = (CONTESTO_EVENTO.test(prima) ? 3 : 0) + (CONTESTO_SCADENZA.test(prima.slice(-45)) ? 2 : 0);
        return { ...c, ctx, punti: ctx + (c.dt >= rif - GIORNI ? 1 : 0) };
    });
    cand.sort((a, b) => b.punti - a.punti || a.dt - b.dt);
    const scelte = [];
    for (const c of cand) {
        if (scelte.some(x => x.data === c.data)) continue;
        if (scelte.length && c.ctx === 0) continue;
        scelte.push(c);
        if (scelte.length >= massimo) break;
    }
    return scelte.map(c => {
        // orario cercato vicino alla data ("15:30", "alle 15.30", "ore 15.30")
        const vicino = testo.slice(Math.max(0, c.pos - 60), c.pos + c.len + 80);
        const t = vicino.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/) || vicino.match(/\b(?:ore|alle|h)\s*([01]?\d|2[0-3])[.:]([0-5]\d)\b/i);
        // frase che contiene la data
        const inizio = Math.max(testo.lastIndexOf('\n', c.pos), testo.lastIndexOf('. ', c.pos), testo.lastIndexOf('! ', c.pos), testo.lastIndexOf('? ', c.pos));
        let fine = [testo.indexOf('\n', c.pos), testo.indexOf('. ', c.pos), testo.indexOf('! ', c.pos), testo.indexOf('? ', c.pos)].filter(k => k >= 0);
        fine = fine.length ? Math.min(...fine) + 1 : testo.length;
        let frase = testo.slice(inizio + 1, fine).trim();
        if (frase.length > 220) frase = frase.slice(Math.max(0, c.pos - inizio - 100), c.pos - inizio + 100).trim() + '…';
        return { data: c.data, ora: t ? `${pad(t[1])}:${t[2]}` : 'Tutto il giorno', frase };
    });
}

// ---- Pulizia del testo delle e-mail ----
const decodificaEntita = t => t
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&egrave;/g, 'è').replace(/&agrave;/g, 'à').replace(/&ograve;/g, 'ò').replace(/&ugrave;/g, 'ù').replace(/&igrave;/g, 'ì').replace(/&eacute;/g, 'é');
const htmlInTesto = h => decodificaEntita(String(h)
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6]|table)>/gi, '\n')
    .replace(/<[^>]+>/g, ' '));
const pulisciCorpo = t => {
    let s = String(t || '').replace(/\r/g, '').replace(/[\u00ad\u034f\u200b-\u200f\u2060\ufeff]/g, '');
    // si toglie la parte citata (risposte e inoltri) e le firme
    s = s.split(/\n\s*(?:Il giorno .{0,120}ha scritto:|Il .{0,80}ha scritto:|On .{0,120}wrote:|-{2,}\s*(?:Original Message|Messaggio originale)|Da:\s.{0,80}\n\s*Inviato:|From:\s.{0,80}\n\s*Sent:|--\s*\n)/i)[0];
    s = s.split('\n').filter(r => !/^\s*>/.test(r)).join('\n');
    s = s.replace(/https?:\/\/\S+/g, '').replace(/[ \t\f\v]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n');
    return s.trim();
};
const decodificaBase64 = d => Buffer.from(d, 'base64url').toString('utf8');
function estraiCorpo(payload) {
    const plain = [], html = [];
    (function visita(p) {
        if (!p) return;
        if (p.body && p.body.data) {
            if (p.mimeType === 'text/plain') plain.push(decodificaBase64(p.body.data));
            else if (p.mimeType === 'text/html') html.push(decodificaBase64(p.body.data));
        }
        (p.parts || []).forEach(visita);
    })(payload);
    return plain.length ? plain.join('\n') : html.map(htmlInTesto).join('\n');
}
const pulisciOggetto = o => String(o || '').replace(/[\u00ad\u034f\u200b-\u200f\u2060\ufeff]/g, '').replace(/^\s*((re|r|fwd?|i|inoltro|rif)\s*:\s*)+/i, '').replace(/\s+/g, ' ').trim() || 'Email senza oggetto';

// ---- Filtri: quali e-mail diventano eventi ----
const SCUOLA = /\b(circolar\w*|verific\w*|compit\w*|docent\w*|scuol\w*|scrutini|collegio|interrogazion\w*|lezion\w*|class[ei]|student\w*|alunn\w*|riunion\w*|esam\w*|vot[oi]|argo|istitut\w*|prof|professor\w*|progett\w*|assemble\w*|uscita|gita|colloqui\w*|pagella|consegna (?:del |dell'|della |di )?(?:progetto|elaborato|compit\w*|documentazione|relazione|tesina))\b/i;
const SPAM = /\b(ordine d'?acquisto|conferma ordine|order confirmation|spedizion\w*|spedito|pacco|tracking|offert\w*|sconto|sconti|saldi|promo\w*|coupon|fattura|fatture|pagament\w*|abbonamento|newsletter|rimborso|gratuit\w*|carrello|black friday)\b/i;
const DISISCRIZIONE = /(annulla l'iscrizione|disiscri\w*|unsubscribe|non desideri più ricevere)/i;

const gmailMax = () => Math.max(10, Math.min(1000, parseInt(process.env.GMAIL_MAX, 10) || 250));
// Finestra temporale: default 365 giorni; GMAIL_GIORNI=0 = nessun limite (tutte le e-mail)
const finestraGiorni = () => { const g = parseInt(process.env.GMAIL_GIORNI, 10); return (!isNaN(g) && g >= 0) ? g : 365; };
const buildQuery = () => {
    if (process.env.GMAIL_QUERY) return process.env.GMAIL_QUERY;
    const g = finestraGiorni();
    return ['in:inbox', '-category:promotions', '-category:social', '-category:forums', g > 0 ? `newer_than:${g}d` : ''].filter(Boolean).join(' ');
};
const MITTENTI_FIDATI = () => (process.env.GMAIL_MITTENTI || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);

function leggiStato() { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (e) { return { scartate: [] }; } }
function scriviStato(st) { try { fs.writeFileSync(STATE_FILE, JSON.stringify({ scartate: st.scartate.slice(-3000) })); } catch (e) {} }

// Esegue una funzione asincrona su tante voci, poche alla volta
async function inGruppi(voci, quanti, fn) {
    for (let i = 0; i < voci.length; i += quanti) await Promise.all(voci.slice(i, i + quanti).map(fn));
}

async function eseguiSincronizzazione() {
    const gmail = google.gmail({ version: 'v1', auth: oauth2Client });
    const q = buildQuery();
    const massimo = gmailMax();
    const ids = [];
    let pageToken;
    do {
        const r = await gmail.users.messages.list({ userId: 'me', q, maxResults: Math.min(100, massimo - ids.length), pageToken });
        ids.push(...(r.data.messages || []));
        pageToken = r.data.nextPageToken;
    } while (pageToken && ids.length < massimo);

    const db = leggiDb();
    const stato = leggiStato();
    const giaViste = new Set(stato.scartate);
    const nuoveIds = ids.filter(m => !giaViste.has(m.id) && !db.eventi.some(ev => ev.id === `gmail_${m.id}`));
    let nuovi = 0;

    await inGruppi(nuoveIds, 8, async msg => {
        try {
            const det = await gmail.users.messages.get({ userId: 'me', id: msg.id, format: 'full' });
            const h = n => ((det.data.payload.headers || []).find(x => x.name.toLowerCase() === n.toLowerCase()) || {}).value;
            const oggetto = pulisciOggetto(h('Subject'));
            const da = String(h('From') || '').replace(/\s+/g, ' ').trim();
            const corpo = pulisciCorpo(estraiCorpo(det.data.payload)) || pulisciCorpo(htmlInTesto(det.data.snippet || ''));
            const dRic = h('Date') ? new Date(h('Date')) : new Date(Number(det.data.internalDate) || Date.now());
            const ricevuta = dataLocale(isNaN(dRic) ? new Date() : dRic);
            const testo = `${oggetto}. ${corpo}`.slice(0, 6000);

            const fidato = MITTENTI_FIDATI().some(x => da.toLowerCase().includes(x));
            const scuola = SCUOLA.test(testo);
            let scarta = false;
            if (!fidato) {
                if (SPAM.test(oggetto) && !SCUOLA.test(oggetto)) scarta = true;
                if (DISISCRIZIONE.test(corpo) && !scuola) scarta = true;
                if (process.env.GMAIL_SOLO_SCUOLA === '1' && !scuola) scarta = true;
            }
            const scadenze = scarta ? [] : scegliScadenze(testo, ricevuta);
            if (!scadenze.length) { stato.scartate.push(msg.id); return; }

            const intro = corpo.slice(0, 420).trim();
            scadenze.forEach((scad, k) => {
                let descrizione = `Da: ${da || 'mittente sconosciuto'}\nRicevuta il ${ricevuta.split('-').reverse().join('/')}\n\n${intro}${corpo.length > 420 ? '…' : ''}`;
                if (scad.frase && (k > 0 || !intro.includes(scad.frase.replace(/…$/, '')))) descrizione += `\n\nData citata: ${scad.frase}`;
                db.eventi.push({
                    id: k === 0 ? `gmail_${msg.id}` : `gmail_${msg.id}_${k + 1}`, titolo: ((k > 0 && CONTESTO_SCADENZA.test(scad.frase)) ? 'Scadenza: ' : '') + oggetto.slice(0, 110), data: scad.data, ora: scad.ora, fonte: 'Gmail',
                    descrizione: descrizione.slice(0, 1800), link: `https://mail.google.com/mail/u/0/#all/${msg.id}`
                });
                nuovi++;
            });
        } catch (e) {
            console.error(`[GMAIL] Messaggio ${msg.id} non letto:`, e.message);
        }
    });
    scriviDb(db);
    scriviStato(stato);
    console.log(`[GMAIL] Controllate ${nuoveIds.length} e-mail nuove (su ${ids.length}): ${nuovi} eventi aggiunti.`);
    return { letti: nuoveIds.length, totali: ids.length, nuovi };
}

// Una sola sincronizzazione alla volta; lo stato si può leggere da /api/gmail/stato
let inCorso = null;
let statoSync = { inCorso: false, nuovi: 0, letti: 0, totali: 0, errore: null };
function avviaSincronizzazione() {
    if (!inCorso) {
        statoSync = { inCorso: true, nuovi: 0, letti: 0, totali: 0, errore: null };
        inCorso = eseguiSincronizzazione()
            .then(r => { statoSync = { inCorso: false, errore: null, ...r }; })
            .catch(e => { console.error('[GMAIL] Errore:', e.message); statoSync = { inCorso: false, nuovi: 0, letti: 0, totali: 0, errore: e.message }; })
            .finally(() => { inCorso = null; });
    }
    return inCorso;
}
function haToken() { const c = oauth2Client.credentials; return !!(c && (c.refresh_token || c.access_token)); }
function gmailConfigurato() {
    return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && !/INCOLLA/i.test(process.env.GOOGLE_CLIENT_SECRET));
}
const escHtml = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const paginaErrore = (titolo, dettaglio) => `<!DOCTYPE html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escHtml(titolo)}</title><body style="font-family:system-ui,sans-serif;max-width:560px;margin:48px auto;padding:0 16px"><h1>${escHtml(titolo)}</h1><p>${escHtml(dettaglio)}</p><p><a href="/">Torna al calendario</a></p></body></html>`;

// ---- Gmail / OAuth ----
app.get('/api/gmail/stato', (req, res) => res.json({ ...statoSync, collegato: haToken() }));

// Rilegge TUTTE le e-mail dell'inbox (anche quelle scartate in precedenza, ad esempio
// perché la data non era stata riconosciuta) mantenendo gli eventi gia' importati.
// Con ?pulisci=1 cancella anche gli eventi Gmail esistenti e li ricostruisce da zero.
app.post('/api/gmail/risincronizza', (req, res) => {
    if (!haToken()) return res.status(400).json({ error: 'Nessun account Gmail collegato. Premi prima "Sincronizza da Gmail".' });
    if (inCorso) return res.status(409).json({ error: 'Sincronizzazione gia in corso. Attendi che finisca e riprova.' });
    try { fs.unlinkSync(STATE_FILE); } catch (e) {} // azzera la cache delle e-mail scartate
    if (req.query.pulisci === '1') {
        const db = leggiDb();
        db.eventi = db.eventi.filter(ev => !/^gmail_[0-9a-f]{10,}(_\d)?$/.test(String(ev.id)));
        scriviDb(db);
    }
    avviaSincronizzazione();
    res.json({ ok: true, messaggio: 'Rilettura di tutte le e-mail avviata.' });
});

app.get('/api/auth/google', async (req, res) => {
    if (!gmailConfigurato()) {
        return res.status(500).send(paginaErrore('Credenziali Google mancanti', 'Apri il file .env, inserisci GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET (il secret non deve essere il segnaposto), poi riavvia il server.'));
    }
    if (haToken()) {
        try {
            await oauth2Client.getAccessToken(); // controlla che il token sia ancora valido
            avviaSincronizzazione();
            return res.redirect('/?gmail_sync=started');
        } catch (e) {
            console.error('Token non valido, nuovo login:', e.message);
            oauth2Client.setCredentials({});
            try { fs.unlinkSync(TOKEN_FILE); } catch (e2) {}
        }
    }
    res.redirect(oauth2Client.generateAuthUrl({ access_type: 'offline', prompt: 'select_account consent', scope: SCOPES }));
});

// Scollega l'account Gmail e toglie gli eventi importati da quell'account
app.post('/api/gmail/disconnect', async (req, res) => {
    try { await oauth2Client.revokeCredentials(); } catch (e) { /* token già non valido */ }
    oauth2Client.setCredentials({});
    try { fs.unlinkSync(TOKEN_FILE); } catch (e) {}
    try { fs.unlinkSync(STATE_FILE); } catch (e) {}
    const db = leggiDb();
    const prima = db.eventi.length;
    db.eventi = db.eventi.filter(ev => !/^gmail_[0-9a-f]{10,}(_\d)?$/.test(String(ev.id)));
    scriviDb(db);
    res.json({ rimossi: prima - db.eventi.length });
});

app.get('/oauth2callback', async (req, res) => {
    if (!req.query.code) return res.status(400).send(paginaErrore('Autenticazione con Google non riuscita', req.query.error ? `Google ha risposto: ${req.query.error}` : 'Codice di autorizzazione mancante.'));
    try {
        const { tokens } = await oauth2Client.getToken(req.query.code);
        oauth2Client.setCredentials(tokens);
        fs.writeFileSync(TOKEN_FILE, JSON.stringify(tokens, null, 2));
        avviaSincronizzazione();
        res.redirect('/?gmail_sync=started');
    } catch (error) {
        console.error('Errore Gmail:', error);
        res.status(500).send(paginaErrore('Errore durante la sincronizzazione con Gmail', (error && error.message) || String(error)));
    }
});

// ---- API eventi ----
const valido = ev => ev && typeof ev.titolo === 'string' && ev.titolo.trim() && /^\d{4}-\d{2}-\d{2}$/.test(ev.data || '');
const pulisci = ev => {
    const out = {
        id: String(ev.id || Date.now() + Math.random().toString(36).slice(2, 6)),
        titolo: String(ev.titolo).trim().slice(0, 200),
        data: ev.data,
        ora: String(ev.ora || 'Tutto il giorno').slice(0, 20),
        fonte: ['Manuale', 'Argo', 'Gmail'].includes(ev.fonte) ? ev.fonte : 'Manuale',
        descrizione: String(ev.descrizione || '').slice(0, 2000)
    };
    if (typeof ev.link === 'string' && ev.link.startsWith('https://mail.google.com/')) out.link = ev.link.slice(0, 300);
    return out;
};

app.get('/api/eventi', (req, res) => res.json(leggiDb()));

app.post('/api/eventi', (req, res) => {
    if (!valido(req.body)) return res.status(400).json({ error: 'Titolo e data (AAAA-MM-GG) obbligatori' });
    const db = leggiDb();
    const ev = pulisci(req.body);
    if (db.eventi.some(e => String(e.id) === ev.id)) return res.status(409).json({ error: 'Duplicato' });
    db.eventi.push(ev);
    scriviDb(db);
    res.json({ message: 'Salvato!', evento: ev });
});

app.put('/api/eventi/:id', (req, res) => {
    const db = leggiDb();
    const i = db.eventi.findIndex(e => String(e.id) === req.params.id);
    if (i < 0) return res.status(404).json({ error: 'Evento non trovato' });
    const nuovo = { ...db.eventi[i], ...req.body, id: db.eventi[i].id };
    if (!valido(nuovo)) return res.status(400).json({ error: 'Titolo e data (AAAA-MM-GG) obbligatori' });
    db.eventi[i] = pulisci(nuovo);
    scriviDb(db);
    res.json({ message: 'Modificato' });
});

app.delete('/api/eventi/:id', (req, res) => {
    const db = leggiDb();
    const prima = db.eventi.length;
    db.eventi = db.eventi.filter(e => String(e.id) !== req.params.id);
    if (db.eventi.length === prima) return res.status(404).json({ error: 'Evento non trovato' });
    scriviDb(db);
    res.json({ message: 'Eliminato' });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Percorso non trovato' }));
app.use((err, req, res, next) => {
    console.error(err.message);
    res.status(err.status || 500).json({ error: err.status === 400 ? 'Dati non validi' : 'Errore del server' });
});

// Sincronizzazione automatica ogni 10 minuti, se l'account Gmail è già collegato
function sincronizzaInBackground() {
    if (gmailConfigurato() && haToken()) avviaSincronizzazione();
}
setInterval(sincronizzaInBackground, 10 * 60 * 1000);
setTimeout(sincronizzaInBackground, 3000);

app.listen(PORT, () => {
    console.log(`Server avviato su http://localhost:${PORT}`);
    if (!gmailConfigurato()) console.log('Gmail non configurato: inserisci il secret nel file .env per usare la sincronizzazione.');
});
