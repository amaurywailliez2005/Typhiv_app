// CV — {{name}}
// Remplacez les textes d'exemple. Chaque « #poste(…) » est une ligne du CV : copiez-la pour en ajouter.
#let accent = rgb("#1f5f8b")
#let gris = luma(90)

#set document(title: "{{name}}")
#set page(paper: "a4", margin: (x: 1.9cm, y: 1.6cm))
#set text(font: "Libertinus Serif", size: 10.5pt, lang: "fr")
#set par(justify: false, leading: 0.62em)
#set list(indent: 0.4em, body-indent: 0.5em, spacing: 0.5em)

#let rubrique(titre) = {
  v(0.9em)
  text(size: 11.5pt, weight: "bold", fill: accent, tracking: 0.04em, upper(titre))
  v(-0.55em)
  line(length: 100%, stroke: 0.7pt + accent)
  v(0.2em)
}

#let poste(quand, titre, lieu: none, corps) = grid(
  columns: (3.3cm, 1fr),
  gutter: 0.9em,
  text(fill: gris)[#quand],
  [*#titre*#if lieu != none [ — #lieu]\ #corps],
)
#v(0.15em)

// ── En-tête ────────────────────────────────────────────────
#align(center)[
  #text(size: 26pt, weight: "bold", fill: accent)[Prénom Nom]\
  #v(0.2em)
  #text(size: 12pt, fill: gris)[Intitulé du poste recherché]\
  #v(0.35em)
  adresse\@exemple.fr #h(0.8em) · #h(0.8em) +33 6 00 00 00 00 #h(0.8em) · #h(0.8em) Ville, Pays
]

#rubrique[Profil]
Deux ou trois phrases qui présentent votre parcours, vos points forts et ce que vous cherchez.

#rubrique[Expérience professionnelle]
#poste("2023 – aujourd'hui", "Poste occupé", lieu: "Entreprise, Ville")[
  - Mission ou réalisation principale, avec un résultat chiffré si possible.
  - Autre responsabilité importante.
]
#v(0.5em)
#poste("2021 – 2023", "Poste précédent", lieu: "Autre entreprise, Ville")[
  - Ce que vous avez accompli.
  - Les outils ou méthodes utilisés.
]

#rubrique[Formation]
#poste("2018 – 2021", "Diplôme obtenu", lieu: "École ou université")[Mention, spécialité, projet marquant.]
#v(0.5em)
#poste("2018", "Baccalauréat", lieu: "Lycée")[Série, mention.]

#rubrique[Compétences]
#grid(
  columns: (3.3cm, 1fr),
  gutter: 0.9em,
  row-gutter: 0.6em,
  text(fill: gris)[Techniques], [Typst, Python, tableur, gestion de projet],
  text(fill: gris)[Outils], [Git, suite bureautique, outils de présentation],
  text(fill: gris)[Qualités], [Rigueur, autonomie, travail en équipe],
)

#rubrique[Langues]
#grid(
  columns: (3.3cm, 1fr),
  gutter: 0.9em,
  row-gutter: 0.6em,
  text(fill: gris)[Français], [Langue maternelle],
  text(fill: gris)[Anglais], [Courant (niveau C1)],
  text(fill: gris)[Allemand], [Notions (niveau A2)],
)

#rubrique[Centres d'intérêt]
Sport, lecture, bénévolat : une ligne suffit.
