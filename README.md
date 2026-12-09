# Calendario Belluzzi da Vinci

Web app calendario (viste mese/settimana/giorno) con eventi manuali, circolari Argo (inserimento manuale o file .txt/.pdf) ed e-mail Gmail. Installabile come PWA.

La stessa pagina funziona in **due modalità**, scelta automaticamente all'apertura:

- **Modalità server (Node)** — se il backend risponde, l'app usa le API REST `/api/eventi` e la sincronizzazione Gmail. I dati stanno in `data.json` sul server.
- **Modalità statica (GitHub Pages / apertura diretta)** — se il backend non c'è, l'app salva gli eventi nel browser (`localStorage`). Tutto funziona tranne la sincronizzazione Gmail (che richiede il server con il secret OAuth).

Il rilevamento è automatico: al primo caricamento la pagina prova a chiamare `api/eventi`; se ottiene risposta usa il server, altrimenti passa ai dati locali. Non devi configurare nulla.

---

## 1. Uso senza Node (GitHub Pages o apertura diretta)

Non ti serve Node.js. Puoi:

**A) Aprire subito il file:** doppio clic su `public/index.html`. I dati restano nel browser.
   Nota: aprendo con `file://` il service worker non si registra (limito del browser), quindi l'installazione come app e la cache offline non sono disponibili; i dati e le funzioni base sì.

**B) Pubblicare su GitHub Pages** (consigliato, dà HTTPS, service worker e installazione come app):
   1. Crea un repository su GitHub e carica tutto il contenuto della cartella `CalendarioEsercizio/` (mantieni la struttura, inclusa la sottocartella `public/`).
   2. Su GitHub: **Settings → Pages → Build and deployment → Source: Deploy from a branch**.
   3. Scegli il branch `main` e, come cartella, `/public` (così Pages serve direttamente la cartella con `index.html`).
   4. Salva. Dopo qualche minuto il sito è raggiungibile all'indirizzo `https://<tuo-utente>.github.io/<repo>/`.
   5. Suggerimento: aggiungi un file `.nojekyll` (vuoto) nella cartella `public/` prima di pubblicare, così GitHub Pages non filtra i file che iniziano con `_` o hanno percorsi strani.

In modalità statica i dati sono salvati **solo nel browser** con cui apri la pagina. Per spostarli su un altro dispositivo o condividerli:
- **Esporta backup (JSON)** — scarica un file `backup_calendario.json` con tutti gli eventi.
- **Importa backup (JSON)** — carica un backup salvato in precedenza (sostituisce gli eventi attuali). Visibile solo in modalità statica.

I percorsi dentro `index.html`, `sw.js` e `manifest.json` sono **relativi** (`./manifest.json`, `icons/...`), quindi la pagina funziona sia alla radice del dominio sia in una sottocartella (come `/<repo>/` su GitHub Pages).

---

## 2. Uso con Node (modalità server, con Gmail)

Se vuoi la sincronizzazione Gmail o un archivio condiviso `data.json`:

1. Installa Node.js (versione LTS) da https://nodejs.org
2. Doppio clic su `avvia.bat` (Windows), oppure da terminale nella cartella del progetto:
   `npm install` e poi `npm start`
3. Apri http://localhost:3000

### Gmail (opzionale)
1. In Google Cloud Console abilita la Gmail API e crea un client OAuth "Applicazione web" con reindirizzamento `http://localhost:3000/oauth2callback`.
2. Inserisci `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` nel file `.env` (non pubblicarlo: e' escluso da `.gitignore`).
3. Aggiungi il tuo indirizzo tra gli "Utenti di prova" della schermata di consenso e premi "Sincronizza da Gmail".

Come funziona la sincronizzazione (permesso di sola lettura):
- legge fino a 250 e-mail dell'inbox degli ultimi 365 giorni (escluse promozioni, social e forum) e ne legge il testo completo. Entrambi i limiti sono configurabili (vedi sotto);
- crea un evento solo se nel testo trova una data: formati riconosciuti `aaaa-mm-gg`, `gg/mm/aaaa` (anche con anno a due cifre), "14 novembre" / "14 nov", "entro il 14/11", "12/11" senza anno, "venerdì" / "lunedì prossimo"; sceglie le date vicine a parole come verifica, riunione, entro, scadenza (fino a 3 eventi per e-mail) e cerca l'orario ("alle 15.30");
- scarta e-mail promozionali (offerte, newsletter, conferme d'ordine, spedizioni) e quelle senza date; le e-mail gia' valutate non vengono rilette a ogni ciclo automatico per non duplicare, MA "Sincronizza da Gmail" le rilegge tutte;
- la descrizione contiene mittente, data di ricezione, l'inizio del messaggio e la frase con la data; dal dettaglio si apre l'e-mail in Gmail;
- dopo il primo accesso il server ricontrolla la posta ogni 10 minuti (solo le e-mail nuove). **"Sincronizza da Gmail"** azzera la cache delle e-mail scartate e rilegge tutto l'inbox a ogni pressione (anche quelle scartate in precedenza, per esempio perche' la data non era stata riconosciuta; utile se allarghi la finestra con `GMAIL_GIORNI`), mantenendo gli eventi gia' importati. La prima volta (login OAuth) legge comunque tutto. "Cambia account Gmail" scollega l'account e toglie gli eventi importati.

Opzioni nel file `.env` (facoltative):
- `GMAIL_GIORNI` finestra temporale in giorni (predefinito 365; `0` = tutte le e-mail, senza limite di tempo);
- `GMAIL_MAX` numero massimo di e-mail da controllare a ogni sincronizzazione (predefinito 250, massimo 1000);
- `GMAIL_QUERY` ricerca di Gmail personalizzata (sostituisce quella predefinita, ignorando `GMAIL_GIORNI`);
- `GMAIL_SOLO_SCUOLA=1` importa solo e-mail con parole scolastiche (circolare, verifica, docenti...);
- `GMAIL_MITTENTI=segreteria@scuola.it,argo` mittenti fidati, mai scartati come promozioni.

Per leggere tutta la posta (anche molto vecchia): imposta nel `.env` `GMAIL_GIORNI=0` e `GMAIL_MAX=1000`, riavvia il server, poi premi **"Sincronizza da Gmail"**. Con migliaia di mail la sincronizzazione può impiegare alcuni minuti.

### Spostare i dati tra le due modalità
Per trasferire gli eventi dal server Node alla versione statica (o viceversa): nella modalità di partenza premi **Esporta backup (JSON)**, poi apri l'altra modalità e premi **Importa backup (JSON)**.

## File
- `server.js` API REST `/api/eventi` e collegamento Gmail (serve solo in modalità Node)
- `public/index.html` interfaccia (rileva da sola se il server c'è); `public/sw.js` e `public/manifest.json` per la PWA
- `data.json` archivio eventi lato server (modalità Node); in modalità statica si usa il `localStorage` del browser
