// Travail de semestre — {{name}}
#let accent = rgb("#7a1f2b")

#set document(title: "{{name}}")
#set text(font: "Libertinus Serif", size: 11pt, lang: "fr")
#set par(justify: true, leading: 0.7em, first-line-indent: 0pt)
#set heading(numbering: "1.1")
#set math.equation(numbering: "(1)")
#show heading.where(level: 1): it => {
  pagebreak(weak: true)
  v(1.5cm)
  block[
    #text(size: 11pt, fill: luma(110))[#if it.numbering != none [#if it.numbering == "A.1" [Annexe] else [Chapitre] #counter(heading).display()]]\
    #v(0.2em)
    #text(size: 22pt, weight: "bold", fill: accent, it.body)
  ]
  v(0.8cm)
}
#show heading.where(level: 2): set text(size: 14pt)
#show heading.where(level: 3): set text(size: 12pt, style: "italic")
#show figure.caption: set text(size: 9.5pt)
#show link: set text(fill: accent)

// ── Page de couverture ─────────────────────────────────────
#page(paper: "a4", margin: 3cm, numbering: none, header: none)[
  #align(center)[
    #text(size: 12pt, tracking: 0.12em, fill: luma(90))[NOM DE L'ÉCOLE · FILIÈRE]
    #v(1fr)
    #text(size: 11pt, tracking: 0.1em)[TRAVAIL DE SEMESTRE]
    #v(0.8em)
    #text(size: 28pt, weight: "bold", fill: accent)[{{name}}]
    #v(0.6em)
    #text(size: 14pt, fill: luma(80))[Sous-titre ou question de recherche]
    #v(2fr)
    #grid(
      columns: (auto, auto),
      column-gutter: 1.2em,
      row-gutter: 0.7em,
      align: (right, left),
      [*Auteur·e*], [Prénom Nom],
      [*Encadrant·e*], [Prénom Nom],
      [*Semestre*], [Automne 2026],
      [*Date*], [#datetime.today().display("[day]/[month]/[year]")],
    )
  ]
]

// ── Pages liminaires (numérotées en chiffres romains) ──────
#set page(paper: "a4", margin: (x: 2.6cm, y: 2.8cm), numbering: "i", number-align: center)
#counter(page).update(1)

#heading(numbering: none, outlined: false)[Résumé]
Résumez en une dizaine de lignes la question traitée, la méthode suivie, les principaux résultats et la conclusion. Ce texte doit se comprendre sans lire le reste du travail.

#v(1em)
*Mots-clés :* mot un, mot deux, mot trois

#pagebreak()
#outline(title: [Table des matières], depth: 3, indent: auto)

// ── Corps du travail (numérotation arabe, en-tête courant) ─
#set page(
  numbering: "1",
  // En-tête courant : titre du chapitre en cours, sauf sur la page où un chapitre commence.
  header: context {
    let chapitres = query(selector(heading.where(level: 1, outlined: true)))
    let ici = here().page()
    let avant = chapitres.filter(h => h.location().page() < ici)
    if avant.len() > 0 and not chapitres.any(h => h.location().page() == ici) {
      set text(size: 9pt, fill: luma(100))
      [#avant.last().body #h(1fr) {{name}}]
      v(-0.6em)
      line(length: 100%, stroke: 0.4pt + luma(190))
    }
  },
)
#counter(page).update(1)

= Introduction

Présentez le contexte, la problématique et l'objectif du travail, puis annoncez le plan.

= État de l'art

== Premier thème

Résumez ce qui existe déjà, en citant vos sources @exemple.

== Second thème

Une équation numérotée : @energie.

$ E = m c^2 $ <energie>

= Méthode

Décrivez ce que vous avez fait, assez précisément pour qu'une autre personne puisse recommencer.

#figure(
  kind: image,
  supplement: [Figure],
  rect(width: 75%, height: 4.5cm, stroke: 0.5pt + luma(150), fill: luma(248))[
    #align(center + horizon)[Schéma de la méthode : `#image("schema.png")`]
  ],
  caption: [Vue d'ensemble de la méthode.],
) <fig-methode>

La @fig-methode résume les étapes suivies.

= Résultats et discussion

#figure(
  table(
    columns: (1fr, 1fr, 1fr),
    align: center,
    stroke: 0.5pt + luma(150),
    fill: (_, y) => if y == 0 { luma(235) },
    table.header[*Cas*][*Valeur*][*Écart*],
    [A], [12,4], [+0,3],
    [B], [11,9], [−0,2],
  ),
  caption: [Résultats principaux.],
) <tab-resultats>

Interprétez le @tab-resultats : que montrent ces chiffres, et quelles sont les limites de votre approche ?

= Conclusion

Rappelez la réponse apportée à la question de départ, puis proposez des pistes pour aller plus loin.

#bibliography("references.bib", title: "Bibliographie")

// ── Annexes ────────────────────────────────────────────────
#set heading(numbering: "A.1")
#counter(heading).update(0)

= Annexe : données complémentaires

Ajoutez ici les tableaux détaillés, le code ou les questionnaires.
