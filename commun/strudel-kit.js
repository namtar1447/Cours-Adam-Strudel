// ============================================================
// strudel-kit.js — l'éditeur Strudel commun au studio et aux séances
//
// Ajoute autour de l'éditeur officiel : boutons jouer / arrêter,
// annuler / refaire, dernière version qui jouait, sauvegarde,
// touches spéciales et messages d'erreur en français.
//
// Testé avec @strudel/repl 1.3.0 (version fixée dans les pages HTML).
// Avant de changer de version : retester annuler / refaire et
// l'ouverture d'une chanson (voir `charger`, qui utilise config.base).
// ============================================================
(() => {
  'use strict';

  const PREFIXE = 'strudel-adam:';
  const CPS_DEPART = 0.5; // tempo de Strudel quand le code n'a pas de setcpm

  // ── Listes de sons : un seul téléchargement par page ────────
  // Chaque éditeur Strudel redemande les mêmes listes. Avec 11 éditeurs
  // dans une séance, on garde la première réponse et on la partage.
  const listes = new Map();
  const fetchOriginal = window.fetch.bind(window);
  window.fetch = (adresse, options) => {
    const url = String(adresse?.url ?? adresse);
    if (options || !/^https:\/\/raw\.githubusercontent\.com\/.+\.json$/.test(url))
      return fetchOriginal(adresse, options);
    if (!listes.has(url)) {
      const reponse = fetchOriginal(url);
      listes.set(url, reponse);
      reponse.then(r => { if (!r.ok) listes.delete(url); }, () => listes.delete(url));
    }
    return listes.get(url).then(r => r.clone());
  };

  // ── Stockage dans le navigateur ─────────────────────────────
  const stock = {
    lire(cle) {
      try { return JSON.parse(localStorage.getItem(PREFIXE + cle)); }
      catch { return null; }
    },
    ecrire(cle, valeur) {
      try { localStorage.setItem(PREFIXE + cle, JSON.stringify(valeur)); return true; }
      catch { return false; }
    },
    effacer(cle) {
      try { localStorage.removeItem(PREFIXE + cle); } catch { /* rien à effacer */ }
    },
    cles(debut) {
      try {
        return Object.keys(localStorage)
          .filter(c => c.startsWith(PREFIXE + debut))
          .map(c => c.slice(PREFIXE.length));
      } catch { return []; }
    },
  };

  // Une clé par chanson : deux onglets ouverts ne s'écrasent pas.
  const chansons = {
    PREFIXE: PREFIXE + 'chanson:',
    liste() {
      return stock.cles('chanson:')
        .map(c => stock.lire(c))
        .filter(Boolean)
        .sort((a, b) => b.modif - a.modif);
    },
    lire(id) { return stock.lire('chanson:' + id); },
    ecrire(chanson) {
      return stock.ecrire('chanson:' + chanson.id, { ...chanson, modif: Date.now() });
    },
    nomLibre(nom) {
      const pris = new Set(this.liste().map(c => c.nom));
      if (!pris.has(nom)) return nom;
      let n = 2;
      while (pris.has(`${nom} (${n})`)) n++;
      return `${nom} (${n})`;
    },
    creer(nom, code) {
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      const chanson = { id, nom: this.nomLibre(nom), code, bonne: null, modif: Date.now() };
      return this.ecrire(chanson) ? chanson : null;
    },
    supprimer(id) { stock.effacer('chanson:' + id); },
  };

  // ── Messages d'erreur en français ───────────────────────────
  function traduire(brut) {
    const ligne = brut.match(/\((\d+):\d+\)/);
    const ou = ligne ? ` Regarde la ligne ${ligne[1]}, ou celle juste avant.` : '';
    let m;
    if ((m = brut.match(/sound (\S+) not found/i)))
      return `Je ne connais pas le son « ${m[1]} ». Vérifie comment il s'écrit.`;
    if (/fetch|network|load/i.test(brut))
      return 'Les sons ne se chargent pas. Vérifie Internet, puis recharge la page. Ton code est gardé.';
    if (/unterminated string/i.test(brut))
      return `Il manque un guillemet " pour fermer.${ou}`;
    if (/\[mini\]|parse error/i.test(brut))
      return 'Il y a une erreur entre les guillemets. Est-ce que chaque [ a son ] ?';
    if (/unexpected token|unexpected character|syntaxerror/i.test(brut))
      return `Il manque peut-être une parenthèse ou un guillemet.${ou}`;
    if ((m = brut.match(/(\S+) is not defined/)))
      return `Je ne connais pas le mot « ${m[1]} ». Vérifie comment il s'écrit.`;
    if ((m = brut.match(/(\S+) is not a function/)))
      return `Je ne connais pas « ${m[1].split('.').pop()} ». Vérifie comment il s'écrit.`;
    return "Quelque chose ne marche pas dans le code.";
  }

  // ── Petits outils ───────────────────────────────────────────
  function creer(balise, classe, texte) {
    const el = document.createElement(balise);
    if (classe) el.className = classe;
    if (texte !== undefined) el.textContent = texte;
    return el;
  }

  function bouton(texte, titre, action, classe = '') {
    const b = creer('button', 'btn ' + classe, texte);
    b.type = 'button';
    b.title = titre;
    b.addEventListener('click', action);
    return b;
  }

  const SYMBOLES = [
    ['" "', '"', '"'], ['[ ]', '[', ']'], ['( )', '(', ')'], ['< >', '<', '>'],
    ['*', '*', ''], ['-', '-', ''], ['$:', '$: ', ''],
  ];

  // Certains synthés (supersaw…) ont besoin d'un module audio qui se charge
  // au premier clic. On l'attend, sinon les premières notes manquent.
  let audioPret = null;
  function preparerAudio() {
    audioPret ??= Promise.race([
      Promise.resolve(globalThis.initAudio?.()).catch(() => { audioPret = null; }),
      new Promise(fini => setTimeout(fini, 4000)),
    ]);
    return audioPret;
  }

  // ── L'éditeur ───────────────────────────────────────────────
  // options : code, bonne (dernière version qui jouait),
  //           surChangement(code), surBonne(code), boutons [éléments en plus]
  function creerEditeur(hote, options = {}) {
    hote.textContent = '';
    hote.classList.add('editeur');

    if (!customElements.get('strudel-editor')) {
      hote.append(creer('div', 'message erreur',
        "L'éditeur ne s'est pas chargé. Vérifie la connexion Internet, puis recharge la page."));
      return null;
    }

    const barre = creer('div', 'barre');
    const zone = creer('div', 'zone-code');
    const symboles = creer('div', 'symboles');
    const message = creer('div', 'message');
    message.setAttribute('role', 'status');
    hote.append(barre, message, zone, symboles);

    const balise = document.createElement('strudel-editor');
    zone.append(balise);
    const miroir = balise.editor;
    const vue = () => miroir.editor;

    let etat = {};
    let sonInconnu = null;
    let evalue = '';     // le code que Strudel joue vraiment
    let bonne = options.bonne ?? null;
    let minuterie = null;
    let dernierCode = null;
    let silencieux = false; // vrai pendant `charger` : ce n'est pas Adam qui écrit

    function dire(texte, genre = '', detail = '') {
      message.className = 'message ' + genre;
      message.textContent = texte;
      if (detail) {
        const d = creer('details');
        d.append(creer('summary', '', 'message original'), creer('code', '', detail));
        message.append(d);
      }
    }

    function afficherEtat() {
      const joue = !!etat.started;
      hote.classList.toggle('joue', joue);
      bJouer.textContent = joue ? '🔁 Mettre à jour' : '▶ Jouer';
      bStop.disabled = !joue;
      bBonne.disabled = !bonne || bonne === miroir.code;
    }

    // Remplace tout le code et repart avec un historique vide. Sans ça,
    // « annuler » ramènerait le code de la chanson précédente.
    function charger(code, bonneVersion = null) {
      silencieux = true;
      clearTimeout(minuterie);
      miroir.stop();
      const v = vue();
      v.setState(v.state.constructor.create({ doc: code, extensions: v.state.config.base }));
      miroir.updateSettings({ ...balise.settings, isLineWrappingEnabled: true });
      miroir.code = code;
      miroir.repl.setCode?.(code);
      miroir.repl.setCps?.(CPS_DEPART);
      dernierCode = code;
      bonne = bonneVersion;
      dire('');
      silencieux = false;
      afficherEtat();
    }

    // Remplace le code, mais « annuler » peut revenir en arrière.
    function remplacer(code) {
      const v = vue();
      if (code !== miroir.code) {
        v.dispatch({
          changes: { from: 0, to: v.state.doc.length, insert: code },
          // curseur à la fin, sinon tout reste sélectionné et une touche efface tout
          selection: { anchor: code.length },
          userEvent: 'input.replace',
        });
      }
      v.focus();
    }

    function raccourci(lettre) {
      const v = vue();
      v.focus();
      v.contentDOM.dispatchEvent(new KeyboardEvent('keydown', {
        key: lettre, code: 'Key' + lettre.toUpperCase(),
        keyCode: lettre.toUpperCase().charCodeAt(0),
        ctrlKey: true, bubbles: true, cancelable: true,
      }));
    }

    function inserer(avant, apres) {
      const v = vue();
      const { from, to } = v.state.selection.main;
      const choisi = v.state.sliceDoc(from, to);
      v.dispatch({
        changes: { from, to, insert: avant + choisi + apres },
        selection: { anchor: from + avant.length + choisi.length },
        userEvent: 'input.type',
      });
      v.focus();
    }

    // On passe par ici aussi avec Ctrl+Entrée.
    const evaluer = miroir.evaluate.bind(miroir);
    miroir.evaluate = async () => {
      clearTimeout(minuterie);
      const code = miroir.code;
      evalue = ''; // l'ancien code joue encore : on ignore ses sons inconnus
      // Arrêter les autres éditeurs tout de suite. Strudel le fait seulement si
      // le code marche : un beat brisé laisserait jouer celui d'avant.
      document.dispatchEvent(new CustomEvent('start-repl', { detail: miroir.id }));
      dire('Chargement des sons…');
      const lent = setTimeout(() => dire('Internet est lent, les sons arrivent…'), 6000);
      let erreur;
      try {
        await miroir.prebaked;
        await preparerAudio();
        await evaluer();
        erreur = etat.evalError;
      }
      catch (e) { erreur = e; }
      clearTimeout(lent);
      if (erreur) {
        const brut = String(erreur.message ?? erreur);
        dire('❌ ' + traduire(brut), 'erreur', brut);
        return;
      }
      sonInconnu = null;
      evalue = code;
      dire('');
      // Un son inconnu se découvre seulement en jouant : on attend un peu
      // avant de dire que cette version est bonne.
      minuterie = setTimeout(() => {
        if (sonInconnu || !etat.started) return;
        bonne = code;
        options.surBonne?.(code);
        afficherEtat();
      }, 2500);
    };

    const bJouer = bouton('▶ Jouer', 'Jouer (Ctrl + Entrée)', () => miroir.evaluate(), 'jouer');
    const bStop = bouton('■ Stop', 'Arrêter (Ctrl + point)', () => miroir.stop(), 'stop');
    const bAnnuler = bouton('↶ Annuler', 'Annuler (Ctrl + Z)', () => raccourci('z'));
    const bRefaire = bouton('↷ Refaire', 'Refaire (Ctrl + Y)', () => raccourci('y'));
    const bBonne = bouton('⏪ Version qui jouait', 'Revenir au dernier code qui marchait',
      () => { if (bonne) remplacer(bonne); });
    barre.append(bJouer, bStop, bAnnuler, bRefaire, bBonne, ...(options.boutons ?? []));

    symboles.append(creer('span', 'muet', 'Touches :'));
    for (const [texte, avant, apres] of SYMBOLES)
      symboles.append(bouton(texte, `Écrire ${texte}`, () => inserer(avant, apres), 'symbole'));

    balise.addEventListener('update', e => {
      etat = e.detail;
      if (!silencieux && miroir.code !== dernierCode) {
        dernierCode = miroir.code;
        options.surChangement?.(miroir.code);
      }
      afficherEtat();
    });

    document.addEventListener('strudel.log', e => {
      const brut = String(e.detail?.message ?? '');
      const son = brut.match(/sound (\S+) not found/i)?.[1];
      if (!son || sonInconnu || !etat.started || !evalue.includes(son)) return;
      sonInconnu = brut;
      dire('❌ ' + traduire(brut), 'erreur', brut);
    });

    charger(options.code ?? '', bonne);

    return {
      charger, remplacer, dire,
      jouer: () => miroir.evaluate(),
      arreter: () => miroir.stop(),
      get code() { return miroir.code; },
      get bonne() { return bonne; },
      get etat() { return etat; },
      miroir,
    };
  }

  // Menu pour reprendre une chanson du studio dans un exercice.
  function menuChansons(choisir) {
    const menu = creer('select', 'btn');
    menu.setAttribute('aria-label', 'Prendre une chanson du studio');
    const remplir = () => {
      const liste = chansons.liste();
      menu.replaceChildren(
        new Option(liste.length ? '📂 Prendre ma chanson…' : '📂 Aucune chanson', ''),
        ...liste.map(c => new Option(c.nom, c.id)));
    };
    remplir();
    menu.addEventListener('pointerdown', remplir);
    menu.addEventListener('focus', remplir);
    menu.addEventListener('change', () => {
      const c = chansons.lire(menu.value);
      menu.value = '';
      if (c) choisir(c);
    });
    return menu;
  }

  // ── Éditeurs des séances ────────────────────────────────────
  // <div class="strudel" data-id="s1-kick"><pre>code de départ</pre></div>
  // <button class="puce" data-cible="s1-kick">code à essayer</button>
  const editeurs = {};

  function preparerSeance() {
    const blocs = [...document.querySelectorAll('.strudel[data-id]')];

    const activer = bloc => {
      const id = bloc.dataset.id;
      if (id in editeurs) return editeurs[id];
      const depart = bloc.querySelector('pre').textContent.trim();
      const cle = 'exercice:' + id;
      const garde = stock.lire(cle) ?? {};
      const sauver = plus => {
        const ok = stock.ecrire(cle, { ...(stock.lire(cle) ?? {}), ...plus });
        if (!ok) ed.dire('⚠ La sauvegarde ne marche pas dans ce navigateur.', 'erreur');
      };
      const ed = creerEditeur(bloc, {
        code: garde.code ?? depart,
        bonne: garde.bonne ?? null,
        surChangement: code => {
          sauver({ code });
          bloc.dispatchEvent(new CustomEvent('code-change', { detail: code }));
        },
        surBonne: bonne => sauver({ bonne }),
        boutons: [
          ...('reprendre' in bloc.dataset ? [menuChansons(c => ed.remplacer(c.code))] : []),
          bouton('🔄 Code de départ', "Remettre le code de l'exercice", () => ed.remplacer(depart)),
          bouton('🎹 Garder dans le studio', 'Copier dans Mes chansons', () => {
            const c = chansons.creer(bloc.dataset.nom ?? 'Mon beat', ed.code);
            ed.dire(c ? `✅ Copié dans le studio : « ${c.nom} »` : '⚠ La copie n’a pas marché.',
              c ? 'ok' : 'erreur');
          }),
        ],
      });
      if (ed) bloc.dispatchEvent(new CustomEvent('code-change', { detail: ed.code }));
      return (editeurs[id] = ed);
    };

    // Chaque éditeur prend un moment à se préparer : on attend qu'il approche de l'écran.
    const oeil = new IntersectionObserver(entrees => {
      for (const e of entrees) if (e.isIntersecting) { oeil.unobserve(e.target); activer(e.target); }
    }, { rootMargin: '500px' });
    blocs.forEach(b => oeil.observe(b));

    document.querySelectorAll('.puce[data-cible]').forEach(p => {
      p.addEventListener('click', () => {
        const ed = activer(document.querySelector(`.strudel[data-id="${p.dataset.cible}"]`));
        if (!ed) return;
        ed.remplacer(p.dataset.code ?? p.textContent.trim());
        ed.jouer();
      });
    });
  }

  document.addEventListener('DOMContentLoaded', preparerSeance);

  window.Kit = { stock, chansons, creerEditeur, bouton, creer, editeurs };
})();
