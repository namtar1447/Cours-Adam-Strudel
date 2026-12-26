// ============================================================
// seance.js — quiz, progression, boîtes, piano, tempo et plan
// ============================================================
(() => {
  'use strict';

  // ── Dessin des boîtes ───────────────────────────────────────
  // <div class="boites" data-pour="id-de-l-editeur"></div>
  // Comprend : mots, silences (- ou ~), [groupes] et *nombre.
  // Tout le reste (<>, virgules…) : on ne dessine pas la ligne.
  function lireMotif(texte) {
    const jetons = texte.match(/\[|\]|\*\d+|[a-z]+\d*(?::\d+)?|[-~]|\S/g) ?? [];
    let i = 0;
    function suite(dansGroupe) {
      const liste = [];
      while (i < jetons.length) {
        const j = jetons[i++];
        if (j === ']') { if (dansGroupe) return liste; throw new Error('] en trop'); }
        let element;
        if (j === '[') element = { groupe: suite(true) };
        else if (/^\*/.test(j)) {
          const n = Number(j.slice(1));
          if (!liste.length || n < 1 || n > 32) throw new Error('* mal placé');
          const dernier = liste.pop();
          element = { groupe: Array(n).fill(dernier) };
        }
        else if (/^[a-z]/.test(j)) element = { son: j };
        else if (/^[-~]$/.test(j)) element = { silence: true };
        else throw new Error('inconnu');
        liste.push(element);
      }
      if (dansGroupe) throw new Error('[ pas fermé');
      return liste;
    }
    return suite(false);
  }

  function dessiner(elements) {
    const rangee = document.createElement('div');
    rangee.className = 'rangee';
    for (const e of elements) {
      if (e.groupe) { rangee.append(dessiner(e.groupe)); continue; }
      const b = document.createElement('div');
      b.className = 'boite ' + (e.silence ? 'silence' : 'son-' + e.son.split(':')[0]);
      b.textContent = e.silence ? '' : e.son;
      rangee.append(b);
    }
    return rangee;
  }

  function dessinerCode(hote, code) {
    const lignes = code.split('\n').filter(l => !/^\s*(\/\/|_\$)/.test(l));
    // Une ligne avec note("…") montre ses notes, pas le nom de son synthé.
    const motifs = lignes
      .map(l => l.match(/\bnote\("([^"]*)"\)/) ?? l.match(/\b(?:sound|s)\("([^"]*)"\)/))
      .filter(Boolean).map(m => m[1]);
    const dessins = [];
    for (const m of motifs) {
      try {
        const d = dessiner(lireMotif(m));
        if (d.children.length) { d.classList.add('cycle'); dessins.push(d); }
      } catch { /* code pas encore fini : on attend */ }
    }
    if (dessins.length) hote.replaceChildren(...dessins);
  }

  function preparerBoites() {
    document.querySelectorAll('.boites[data-pour]').forEach(hote => {
      const bloc = document.querySelector(`.strudel[data-id="${hote.dataset.pour}"]`);
      dessinerCode(hote, bloc.querySelector('pre')?.textContent ?? '');
      bloc.addEventListener('code-change', e => dessinerCode(hote, e.detail));
    });
  }

  // ── Quiz : 3 essais, 2 indices ──────────────────────────────
  // <div class="quiz" data-bonne="1" data-indice1="…" data-indice2="…" data-pourquoi="…">
  function preparerQuiz() {
    document.querySelectorAll('.quiz').forEach(q => {
      const choix = [...q.querySelectorAll('.options button')];
      const retour = q.querySelector('.retour');
      const bonne = choix[Number(q.dataset.bonne)];
      let essais = 0;
      const finir = debut => {
        bonne.classList.add('correct');
        retour.textContent = `${debut} ${q.dataset.pourquoi}`;
        choix.forEach(c => { c.disabled = true; });
      };
      choix.forEach(c => c.addEventListener('click', () => {
        essais++;
        if (c === bonne) return finir('✅ Exact !');
        c.classList.add('wrong');
        c.disabled = true;
        if (essais >= 3) return finir('💡 La réponse est en vert.');
        retour.textContent = '❌ ' + (essais === 1 ? q.dataset.indice1 : q.dataset.indice2);
      }));
    });
  }

  // ── Progression, comme dans un niveau ───────────────────────
  function preparerProgression() {
    const barre = document.getElementById('progress-bar');
    const liens = [...document.querySelectorAll('.progress-item')];
    const sections = liens.map(l => document.querySelector(l.getAttribute('href')));
    const pourcent = document.createElement('span');
    pourcent.className = 'pourcent';
    const niveau = document.createElement('div');
    niveau.className = 'niveau';
    const jauge = niveau.appendChild(document.createElement('i'));
    barre.append(pourcent, niveau);
    const suivre = () => {
      let i = sections.findLastIndex(s => s.getBoundingClientRect().top < innerHeight * 0.4);
      const total = document.documentElement.scrollHeight - innerHeight;
      const p = total > 0 ? Math.min(100, Math.round(100 * scrollY / total)) : 100;
      if (p >= 100) i = sections.length - 1;
      jauge.style.width = p + '%';
      pourcent.textContent = p + ' %';
      liens.forEach((l, k) => l.classList.toggle('active', k === Math.max(i, 0)));
    };
    addEventListener('scroll', suivre, { passive: true });
    suivre();
  }

  // ── Piano ───────────────────────────────────────────────────
  // <div class="clavier" data-de="2" data-a="4"></div>  (octaves)
  const NOTES = ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'b'];
  let audio = null;
  function bip(midi) {
    audio ??= new AudioContext();
    audio.resume();
    const t = audio.currentTime;
    const osc = audio.createOscillator();
    const volume = audio.createGain();
    osc.type = 'triangle';
    osc.frequency.value = 440 * 2 ** ((midi - 69) / 12);
    volume.gain.setValueAtTime(0.35, t);
    volume.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
    osc.connect(volume).connect(audio.destination);
    osc.start(t);
    osc.stop(t + 0.7);
  }
  function preparerClaviers() {
    document.querySelectorAll('.clavier').forEach(hote => {
      const allumees = (hote.dataset.allume ?? '').split(' ');
      const touches = document.createElement('div');
      touches.className = 'touches';
      for (let o = Number(hote.dataset.de); o <= Number(hote.dataset.a); o++) {
        NOTES.forEach((nom, k) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.textContent = nom + o;
          if (nom.length === 2) b.classList.add('noire');
          if (allumees.includes(nom + o)) b.classList.add('allumee');
          b.addEventListener('click', () => bip(12 * (o + 1) + k));
          touches.append(b);
        });
      }
      hote.append(touches);
    });
  }

  // ── Trouver le tempo en tapant ──────────────────────────────
  function preparerTempo() {
    document.querySelectorAll('.tape').forEach(hote => {
      const sortie = hote.querySelector('output');
      let coups = [];
      hote.querySelector('button').addEventListener('click', e => {
        const t = e.timeStamp;
        if (coups.length && t - coups.at(-1) > 2500) coups = [];
        coups = [...coups, t].slice(-12);
        if (coups.length < 5) { sortie.textContent = `Continue… (${coups.length})`; return; }
        const ecart = (coups.at(-1) - coups[0]) / (coups.length - 1);
        sortie.textContent = `Environ ${Math.round(60000 / ecart)}`;
      });
    });
  }

  // ── Plan de la chanson, dessiné à partir de arrange(…) ──────
  // <div class="plan" data-pour="id"></div><p class="duree"></p>
  function dessinerPlan(hote, code) {
    const propre = code.replace(/\/\/.*$/gm, '');
    const debut = propre.indexOf('arrange(');
    if (debut < 0) return;
    const parties = [...propre.slice(debut).matchAll(/\[\s*(\d+)\s*,\s*([\p{L}\w]+)\s*\]/gu)];
    if (!parties.length) return;
    hote.replaceChildren(...parties.map(([, n, nom]) => {
      const d = document.createElement('div');
      d.className = 'p-' + nom.replace(/\d+$/, '');
      d.style.flex = `${n} 1 0`;
      d.textContent = nom;
      const petit = document.createElement('small');
      petit.textContent = n;
      d.append(petit);
      return d;
    }));
    const total = parties.reduce((s, p) => s + Number(p[1]), 0);
    const bpm = Number(propre.match(/setcpm\(\s*(\d+)\s*\/\s*4\s*\)/)?.[1] ?? 120);
    const duree = hote.nextElementSibling;
    if (duree?.classList.contains('duree'))
      duree.textContent = `${total} cycles = environ ${Math.round(total * 240 / bpm)} secondes`;
  }
  function preparerPlans() {
    document.querySelectorAll('.plan[data-pour]').forEach(hote => {
      const bloc = document.querySelector(`.strudel[data-id="${hote.dataset.pour}"]`);
      dessinerPlan(hote, bloc.querySelector('pre')?.textContent ?? '');
      bloc.addEventListener('code-change', e => dessinerPlan(hote, e.detail));
    });
  }

  // ── Champs gardés d'une séance à l'autre (chanson du détective) ──
  function preparerChamps() {
    document.querySelectorAll('input[data-garde]').forEach(c => {
      c.value = window.Kit.stock.lire(c.dataset.garde) ?? '';
      c.addEventListener('input', () => window.Kit.stock.ecrire(c.dataset.garde, c.value));
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    preparerBoites(); preparerQuiz(); preparerProgression();
    preparerClaviers(); preparerTempo(); preparerPlans(); preparerChamps();
  });
})();
