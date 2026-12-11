import { useEffect, useRef, useState } from "react";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, hoverTooltip, drawSelection, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, indentOnInput } from "@codemirror/language";
import { acceptCompletion, closeBrackets, closeBracketsKeymap, autocompletion, completionKeymap, completionStatus, snippet } from "@codemirror/autocomplete";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { lintGutter, lintKeymap, setDiagnostics, type Diagnostic } from "@codemirror/lint";
import { typstHighlight, typstLanguage } from "../lib/typst-lang";
import { highlightExtension, setHighlight, type Highlight } from "../lib/editor-ext";
import { aiReviewExtension, proposalsOf, resolveProposal, setProposals } from "../lib/cm-ai-review";
import { decide, onReviews, planProposals, reviewsFor } from "../lib/ai-review";
import { hasFields, toCmTemplate } from "../lib/snippet-syntax";
import { setFaults, spellExtension } from "../lib/spell-ext";
import { checkGrammar, checkSpelling, spellAutocorrect } from "../spell-actions";
import { currentLang, t, type UiLang } from "../i18n";
import { translateDiag, translateHint } from "../lib/typst-errors";
import { insideMath } from "../lib/symbols";
import { peopleCompletions, refCompletions, typstCompletions } from "../lib/completions";
import { editors, refsCache } from "../lib/bridge";
import { findByPrefix, followCursor, followJump, directoryOf, pasteImageFromClipboard, refuseIfReadOnly, setBuffer, setPref } from "../actions";
import { CODE_SIZE, codeSizeOf, scaleCodeSize, zoomKey } from "../lib/zoom";
import { attachPinch } from "../lib/pinch";
import { isReadOnly } from "../lib/readonly";
import { fnTip, projectFns, wordAt } from "../lib/fn-hover";
import { api } from "../api";
import { useStore } from "../store";
import type { Diag } from "../api";

function toDiagnostics(state: EditorState, list: Diag[], lang: UiLang): Diagnostic[] {
  const doc = state.doc;
  return list.map((d) => {
    const l1 = doc.line(Math.min(Math.max(d.line, 1), doc.lines));
    const from = Math.min(l1.from + d.column - 1, l1.to);
    const l2 = doc.line(Math.min(Math.max(d.end_line, 1), doc.lines));
    let to = Math.min(l2.from + d.end_column - 1, l2.to);
    if (to <= from) to = Math.min(from + 1, doc.length);
    const m = translateDiag(d.message, lang);
    const hint = d.hints.length ? "\n" + d.hints.map((h) => "→ " + translateHint(h, lang).text).join("\n") : "";
    return { from, to: Math.max(to, from), severity: d.severity, message: m.text + hint + (m.original ? `\n(${m.original})` : ""), source: "typst" };
  });
}

export function Editor({ root, path }: { root: string; path: string }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const states = useRef(new Map<string, EditorState>());
  const current = useRef(path);
  const silent = useRef(false);
  const hl = useRef<Highlight | null>(null);

  const text = useStore((s) => s.projects[root]?.buffers[path]);
  const rev = useStore((s) => s.projects[root]?.rev[path] ?? 0);
  const diagnostics = useStore((s) => s.projects[root]?.compile.diagnostics);
  const uiPref = useStore((s) => s.settings.prefs["uiLang"]);
  const uiLang = (uiPref === "en" || uiPref === "de" || uiPref === "fr" ? uiPref : currentLang()) as UiLang;

  // Taille du code : deux doigts sur le pavé tactile ou Ctrl + molette ; Ctrl+0 remet la taille normale.
  const sizePref = useStore((s) => s.settings.prefs["codeSize"]);
  const [size, setSize] = useState(() => codeSizeOf(sizePref));
  useEffect(() => setSize(codeSizeOf(sizePref)), [sizePref]);
  useEffect(() => { view.current?.requestMeasure(); }, [size]);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const detach = attachPinch(el, (f) => resize((s) => scaleCodeSize(s, f)), (m) => void api.logEvent("INFO", `code — ${m}`));
    return () => { clearTimeout(saveTimer.current); detach(); };
  }, []);
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** Change la taille tout de suite et l'enregistre 0,6 s après le dernier changement. */
  function resize(fn: (s: number) => number) {
    const n = fn(sizeRef.current);
    if (n === sizeRef.current) return;
    sizeRef.current = n;
    setSize(n);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void setPref("codeSize", Math.round(n * 10) / 10), 600);
  }

  const merged = () => {
    const k = root + "\0" + current.current, st = useStore.getState();
    return [...(st.faults[k] ?? []), ...(st.grammarFaults[k] ?? [])];
  };

  /** Affiche dans le fichier ouvert les modifications de l'IA en attente (et signale celles qui ne s'y trouvent pas). */
  const syncAi = () => {
    const v = view.current;
    if (!v) return;
    const file = current.current;
    const shown = proposalsOf(v.state);
    const plan = planProposals(v.state.doc.toString(), reviewsFor(root, file), shown);
    const same = plan.proposals.length === shown.length && plan.proposals.every((p, i) => p === shown[i]);
    if (!same) v.dispatch({ effects: setProposals.of(plan.proposals) });
    for (const f of plan.failed) decide(root, f.key, f.state);
  };

  const extensions = (): Extension[] => [
    // Lecture seule : le curseur, la sélection et la recherche marchent, mais aucun changement n'entre dans le texte,
    // quel que soit le chemin (clavier, collage, insertion par un bouton). Le texte relu sur le disque, lui, passe (silent).
    ...(isReadOnly(root) ? [
      EditorState.readOnly.of(true),
      EditorState.changeFilter.of(() => silent.current),
      EditorView.domEventHandlers({ beforeinput: () => { refuseIfReadOnly(root); return false; } }),
    ] : []),
    lineNumbers(), highlightActiveLineGutter(), highlightActiveLine(), history(), drawSelection(), indentOnInput(),
    bracketMatching(), closeBrackets(), highlightSelectionMatches(), highlightExtension,
    aiReviewExtension((key, accepted) => {
      const v = view.current;
      if (v && resolveProposal(v, key, accepted)) decide(root, key, accepted ? "ok" : "no");
    }),
    spellExtension({
      onFault: (view, from, to, x, y) => {
        const word = view.state.doc.sliceString(from, to);
        const all = merged();
        const f = all.find((q) => q.from === from && q.to === to) ?? all.find((q) => q.word === word);
        if (f) useStore.setState({ spellMenu: { root, path: current.current, from, to, word, lang: f.lang, x, y, grammar: f.grammar } });
      },
    }),
    // Ctrl + « + » / « - » agrandit / réduit le code, Ctrl + 0 remet la taille normale (claviers AZERTY compris).
    EditorView.domEventHandlers({
      keydown: (e) => {
        const k = zoomKey(e);
        if (!k) return false;
        e.preventDefault();
        resize((s) => (k === "reset" ? CODE_SIZE : scaleCodeSize(s, k === "in" ? 1.1 : 1 / 1.1)));
        return true;
      },
    }),
    lintGutter(), search({ top: true }),
    EditorView.lineWrapping, EditorState.tabSize.of(2), typstLanguage, typstHighlight,
    autocompletion({
      maxRenderedOptions: 40, tooltipClass: () => "typhive-ac",
      override: [typstCompletions(() => (useStore.getState().projects[root]?.tree ?? []).filter((e) => !e.is_dir).map((e) => e.path), () => projectFns(root, () => unsavedOf(root))), refCompletions(() => refsCache[root]), peopleCompletions(() => directoryOf(root).people)],
    }),
    keymap.of([
      {
        // « tbl » puis Tab : insère le snippet dont c'est le préfixe
        key: "Tab",
        run: (v) => {
          if (completionStatus(v.state) === "active") return acceptCompletion(v);
          const h = editors[root];
          return h ? h.expandPrefix((w) => findByPrefix(root, w)?.body ?? null) : false;
        },
      },
      ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...completionKeymap, ...lintKeymap, indentWithTab,
    ]),
    hoverTooltip(async (view, pos) => {
      if (!/\.typ$/i.test(current.current) || useStore.getState().settings.prefs["hoverHelp"] === false) return null;
      const l = view.state.doc.lineAt(pos);
      const word = wordAt(l.text, pos - l.from);
      const [info, fns] = await Promise.all([
        api.hoverInfo(root, current.current, l.number, pos - l.from + 1).catch(() => null),
        word ? projectFns(root, () => unsavedOf(root)) : Promise.resolve([]),
      ]);
      // Fonction écrite dans le projet (#let) : on montre seulement notre bulle, claire (l'aide de Typst répète le commentaire).
      const mine = word ? fns.find((f) => f.name === word) : undefined;
      if (!info && !mine) return null;
      return {
        pos,
        above: true,
        create() {
          const dom = document.createElement("div");
          dom.className = "cm-typst-tip";
          dom.setAttribute("data-no-i18n", "");
          if (mine) {
            const tip = fnTip(mine);
            const head = document.createElement("div");
            head.className = "cm-fn-kind";
            head.textContent = t("Fonction de votre projet");
            const usage = document.createElement("pre");
            usage.className = "cm-fn-usage";
            usage.textContent = tip.usage;
            dom.append(head, usage);
            if (tip.doc) {
              const doc = document.createElement("div");
              doc.className = "cm-fn-doc";
              doc.textContent = tip.doc;
              dom.appendChild(doc);
            }
            const where = document.createElement("div");
            where.className = "cm-fn-where";
            where.textContent = t("Définie dans {file}, ligne {line} (Ctrl+clic pour y aller)", { file: tip.file, line: tip.line });
            dom.appendChild(where);
          } else if (info) {
            const body = document.createElement(info[0] === "code" ? "pre" : "div");
            body.textContent = info[1].length > 900 ? info[1].slice(0, 900) + " …" : info[1];
            dom.appendChild(body);
          }
          return { dom };
        },
      };
    }, { hoverTime: 450 }),
    EditorView.domEventHandlers({
      mousedown(e, view) {
        if (!(e.ctrlKey || e.metaKey) || e.button !== 0) return false;
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        if (pos === null) return false;
        const l = view.state.doc.lineAt(pos);
        e.preventDefault();
        // Définition trouvée par Typst ; sinon, fonction du projet de ce nom (#let) : on ouvre l'endroit où elle est écrite.
        const word = wordAt(l.text, pos - l.from);
        void api.definitionAt(root, current.current, l.number, pos - l.from + 1).then(async (t) => {
          if (t) return void followJump(root, t);
          const f = word ? (await projectFns(root, () => unsavedOf(root))).find((x) => x.name === word) : undefined;
          if (f) void followJump(root, { kind: "file", file: f.file, line: f.line, column: 1, url: null, page: 0, x: 0, y: 0 });
        });
        return true;
      },
      paste(e) {
        const cd = e.clipboardData;
        const img = Array.from(cd?.files ?? []).find((f) => f.type.startsWith("image/"))
          ?? Array.from(cd?.items ?? []).filter((i) => i.kind === "file" && i.type.startsWith("image/")).map((i) => i.getAsFile()).find((f): f is File => !!f);
        if (!img) return false; // texte normal : on laisse faire
        e.preventDefault();
        void pasteImageFromClipboard(root, img); // refusé (avec un message) en lecture seule
        return true;
      },
    }),
    EditorView.updateListener.of((u) => {
      if (u.docChanged && !silent.current) setBuffer(root, current.current, u.state.doc.toString());
      // L'aperçu suit le curseur (après la compilation si le texte vient de changer).
      if ((u.selectionSet || u.docChanged) && !silent.current && u.view.hasFocus) followCursor(root, current.current, u.docChanged);
    }),
  ];

  // Création de l'éditeur et du pont utilisé par les snippets, plan, recherche…
  useEffect(() => {
    const v = new EditorView({ parent: host.current!, state: EditorState.create({ doc: text ?? "", extensions: extensions() }) });
    view.current = v;
    // Filet de sécurité : si les styles de base de CodeMirror ne sont pas appliqués (affichage décalé), on le consigne et on rétablit la mise en page.
    requestAnimationFrame(() => {
      try {
        const cs = getComputedStyle(v.scrollDOM);
        const off = v.contentDOM.getBoundingClientRect().top - v.scrollDOM.getBoundingClientRect().top;
        if (cs.display !== "flex" || off > 200) {
          void api.logEvent("ERREUR-EDITEUR", `mise en page inattendue : display=${cs.display} décalage=${Math.round(off)}px`);
          v.scrollDOM.style.setProperty("display", "flex", "important");
          v.scrollDOM.style.setProperty("align-items", "flex-start", "important");
          v.requestMeasure();
        }
      } catch { /* ignoré */ }
    });
    /** Action qui change le texte : refusée, avec un message, dans un projet en lecture seule. */
    const edit = <A extends unknown[]>(f: (...a: A) => void) => (...a: A) => { if (!refuseIfReadOnly(root)) f(...a); };
    editors[root] = {
      insert: edit((t: string) => {
        v.dispatch(v.state.replaceSelection(t));
        v.focus();
      }),
      insertSnippet: edit((body: string) => {
        const { from, to } = v.state.selection.main;
        if (hasFields(body)) {
          snippet(toCmTemplate(body))(v, null, from, to);
        } else {
          v.dispatch(v.state.replaceSelection(body));
        }
        v.focus();
      }),
      goTo(line, column) {
        const l = v.state.doc.line(Math.min(Math.max(line, 1), v.state.doc.lines));
        const pos = Math.min(l.from + Math.max(column - 1, 0), l.to);
        v.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
        v.focus();
      },
      goToOffset(pos) {
        const p = Math.min(Math.max(pos, 0), v.state.doc.length);
        v.dispatch({ selection: { anchor: p }, effects: EditorView.scrollIntoView(p, { y: "center" }) });
        v.focus();
      },
      focus: () => v.focus(),
      inMath: () => insideMath(v.state.doc.sliceString(0, v.state.selection.main.head)),
      highlight(query, caseSensitive = false) {
        hl.current = query ? { query, caseSensitive } : null;
        v.dispatch({ effects: setHighlight.of(hl.current) });
      },
      setFaults(faults) {
        v.dispatch({ effects: setFaults.of(faults) });
      },
      replaceRange: edit((from: number, to: number, text: string) => {
        v.dispatch({ changes: { from, to, insert: text } });
      }),
      cursor() {
        const pos = v.state.selection.main.from; // sélection : son début ; sinon le curseur

        const l = v.state.doc.lineAt(pos);
        return { line: l.number, column: pos - l.from + 1 };
      },
      wrap: edit((before: string, after: string, placeholder: string) => {
        const { from, to } = v.state.selection.main;
        const sel = v.state.sliceDoc(from, to);
        const inner = sel || placeholder;
        v.dispatch({ changes: { from, to, insert: before + inner + after }, selection: { anchor: from + before.length, head: from + before.length + inner.length } });
        v.focus();
      }),
      linePrefix: edit((prefix: string) => {
        const { from, to } = v.state.selection.main;
        const first = v.state.doc.lineAt(from).number;
        const last = v.state.doc.lineAt(to).number;
        const strip = /^(=+ |[-+] )/;
        const changes: { from: number; to: number; insert: string }[] = [];
        for (let n = first; n <= last; n++) {
          const l = v.state.doc.line(n);
          const m = strip.exec(l.text)?.[0] ?? "";
          changes.push({ from: l.from, to: l.from + m.length, insert: m === prefix ? "" : prefix });
        }
        v.dispatch({ changes });
        v.focus();
      }),
      getText: () => v.state.doc.toString(),
      replaceAll: edit((t: string) => {
        const head = Math.min(v.state.selection.main.head, t.length);
        v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: t }, selection: { anchor: head }, scrollIntoView: true });
      }),
      aiDecide(key, accepted) {
        if (accepted && refuseIfReadOnly(root)) return false;
        if (!resolveProposal(v, key, accepted)) return false;
        decide(root, key, accepted ? "ok" : "no");
        return true;
      },
      aiReveal(key) {
        const p = proposalsOf(v.state).find((x) => x.key === key);
        if (!p) return false;
        v.dispatch({ selection: { anchor: p.from }, effects: EditorView.scrollIntoView(p.from, { y: "center" }) });
        return true;
      },
      expandPrefix(lookup) {
        if (isReadOnly(root)) return false;
        const sel = v.state.selection.main;
        if (!sel.empty) return false;
        const l = v.state.doc.lineAt(sel.head);
        const word = /[\w-]+$/.exec(l.text.slice(0, sel.head - l.from))?.[0];
        const body = word ? lookup(word) : null;
        if (!word || body === null) return false;
        const start = sel.head - word.length;
        if (hasFields(body)) {
          snippet(toCmTemplate(body))(v, null, start, sel.head);
        } else {
          v.dispatch({ changes: { from: start, to: sel.head, insert: body }, selection: { anchor: start + body.length } });
        }
        return true;
      },
    };
    const offAi = onReviews((r) => { if (r === root) syncAi(); });
    syncAi();
    return () => {
      offAi();
      if (editors[root]) delete editors[root];
      v.destroy();
      view.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root]);

  // Changement d'onglet : on garde l'historique (annuler/rétablir) de chaque fichier
  useEffect(() => {
    const v = view.current;
    if (!v || current.current === path) return;
    states.current.set(current.current, v.state);
    current.current = path;
    const cached = states.current.get(path);
    const wanted = useStore.getState().projects[root]?.buffers[path] ?? "";
    silent.current = true;
    v.setState(cached && cached.doc.toString() === wanted ? cached : EditorState.create({ doc: wanted, extensions: extensions() }));
    silent.current = false;
    if (hl.current) v.dispatch({ effects: setHighlight.of(hl.current) });
    syncAi();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  // Texte modifié hors de l'éditeur (pull, restauration, remplacement…)
  useEffect(() => {
    const v = view.current;
    if (!v || text === undefined || v.state.doc.toString() === text) return;
    silent.current = true;
    // Texte remplacé en entier : les modifications de l'IA affichées sont replacées d'après le nouveau texte.
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text }, effects: setProposals.of([]) });
    silent.current = false;
    syncAi();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev, text]);

  // Orthographe : vérification 0,7 s après la dernière frappe, et à chaque changement de dictionnaire ou de réglage
  const spellRev = useStore((s) => s.spellRev);
  const grammarOn = useStore((s) => s.settings.prefs["grammarOn"] === true);
  useEffect(() => {
    if (text === undefined) return;
    const t = setTimeout(() => {
      const mine = path;
      void checkSpelling(root, mine, text).then((faults) => {
        const v = view.current;
        if (!v || current.current !== mine || v.state.doc.toString() !== text) return;
        v.dispatch({ effects: setFaults.of(merged()) });
        if (spellAutocorrect()) void autocorrect(v, faults);
      });
    }, 700);
    return () => clearTimeout(t);
  }, [text, path, root, spellRev]);

  // Grammaire (en ligne, si activée) : 2,5 s après la dernière frappe
  useEffect(() => {
    if (text === undefined) return;
    const t = setTimeout(() => {
      const mine = path;
      void checkGrammar(root, mine, text).then(() => {
        const v = view.current;
        if (!v || current.current !== mine || v.state.doc.toString() !== text) return;
        v.dispatch({ effects: setFaults.of(merged()) });
      });
    }, 2500);
    return () => clearTimeout(t);
  }, [text, path, root, spellRev, grammarOn]);

  // Erreurs et avertissements Typst soulignés dans le code
  useEffect(() => {
    const v = view.current;
    if (!v || !diagnostics) return;
    const mine = diagnostics.filter((d) => d.file === path);
    v.dispatch(setDiagnostics(v.state, toDiagnostics(v.state, mine, uiLang)));
  }, [diagnostics, path, text, uiLang]);

  return <div ref={host} className="absolute inset-0" style={{ "--code-size": `${size}px`, touchAction: "pan-x pan-y" } as React.CSSProperties} />;
}

import { suggest } from "../lib/spell";
import type { Fault } from "../lib/spell";

/** Correction automatique (désactivée par défaut) : remplace un mot terminé par une espace seulement quand la correction est évidente. */
async function autocorrect(v: EditorView, faults: Fault[]) {
  const head = v.state.selection.main.head;
  const f = faults.find((q) => q.to + 1 === head && v.state.doc.sliceString(q.to, head) === " ");
  if (!f) return;
  const [best] = await suggest(f.lang, f.word);
  if (!best || best[0]!.toLowerCase() !== f.word[0]!.toLowerCase() || Math.abs(best.length - f.word.length) > 1) return;
  if (v.state.doc.sliceString(f.from, f.to) !== f.word) return;
  const fixed = f.word[0] === f.word[0]!.toUpperCase() && best[0] !== best[0]!.toUpperCase() ? best[0]!.toUpperCase() + best.slice(1) : best;
  v.dispatch({ changes: { from: f.from, to: f.to, insert: fixed } });
}

/** Textes modifiés mais pas encore enregistrés (pour lire les fonctions du projet à jour). */
function unsavedOf(root: string): Record<string, string> {
  const p = useStore.getState().projects[root];
  return p ? Object.fromEntries(Object.entries(p.buffers).filter(([k, v]) => p.saved[k] !== v)) : {};
}
