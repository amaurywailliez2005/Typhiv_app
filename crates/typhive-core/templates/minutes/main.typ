// Compte rendu de réunion — {{name}}
#let accent = rgb("#2b6a4f")

#set document(title: "{{name}}")
#set page(paper: "a4", margin: (x: 2.2cm, y: 2.2cm), numbering: "1 / 1", number-align: right)
#set text(font: "Libertinus Serif", size: 11pt, lang: "fr")
#set par(justify: true)
#set heading(numbering: none)
#show heading.where(level: 1): it => block(above: 1.6em, below: 0.7em)[
  #text(fill: accent, size: 13pt, it.body)
  #v(-0.5em)
  #line(length: 100%, stroke: 0.6pt + accent)
]

#text(size: 22pt, weight: "bold")[Compte rendu de réunion]\
#text(size: 13pt, fill: luma(90))[{{name}}]

#v(0.8em)
#grid(
  columns: (3.2cm, 1fr),
  row-gutter: 0.6em,
  [*Date*], [01/01/2026, 14 h – 15 h 30],
  [*Lieu*], [Salle ou lien de visioconférence],
  [*Rédaction*], [Prénom Nom],
  [*Présents*], [Prénom Nom, Prénom Nom, Prénom Nom],
  [*Excusés*], [Prénom Nom],
)

= Ordre du jour

+ Point sur l'avancement
+ Sujet à décider
+ Questions diverses

= Points abordés

== Point sur l'avancement
Résumé de la discussion en quelques phrases : ce qui a été dit, par qui, et ce qu'il faut retenir.

== Sujet à décider
Les options envisagées et les arguments échangés.

= Décisions

- *Décision 1.* Ce qui a été décidé, en une phrase.
- *Décision 2.* Une autre décision prise pendant la réunion.

= Actions à mener

#table(
  columns: (2.2fr, 1.1fr, 1fr),
  stroke: 0.5pt + luma(170),
  inset: 7pt,
  fill: (_, y) => if y == 0 { accent.lighten(80%) },
  table.header[*Action*][*Responsable*][*Pour le*],
  [Rédiger la première version du document], [Prénom], [15/01/2026],
  [Envoyer l'invitation à l'équipe], [Prénom], [08/01/2026],
  [Valider le budget], [Prénom], [22/01/2026],
)

= Prochaine réunion

01/02/2026, 14 h, même lieu. Sujets prévus : revue des actions, point sur le calendrier.
