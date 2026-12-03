// Présentation — {{name}}
// Chaque titre de niveau 1 (= …) ouvre une nouvelle diapositive. Les titres « == » sont des sous-titres.
#let accent = rgb("#1f5f8b")
#let fond = rgb("#f4f7fa")

#set document(title: "{{name}}")
#set page(
  paper: "presentation-16-9",
  margin: (x: 2.2cm, top: 1.8cm, bottom: 1.9cm),
  fill: fond,
  footer: context {
    set text(size: 11pt, fill: luma(110))
    [{{name}} #h(1fr) #counter(page).display("1 / 1", both: true)]
  },
)
#set text(font: "Libertinus Serif", size: 22pt, lang: "fr")
#set par(leading: 0.7em)
#set list(spacing: 0.7em)
#show heading.where(level: 1): it => {
  pagebreak(weak: true)
  block(below: 0.6em, text(size: 36pt, weight: "bold", fill: accent, it.body))
}
#show heading.where(level: 2): it => block(above: 0.4em, below: 0.5em, text(size: 24pt, weight: "bold", fill: luma(60), it.body))

// ── Diapositive de titre ───────────────────────────────────
#page(margin: 2.5cm, fill: accent, footer: none)[
  #set text(fill: white)
  #align(left + horizon)[
    #text(size: 44pt, weight: "bold")[{{name}}]
    #v(0.5em)
    #text(size: 22pt)[Sous-titre de la présentation]
    #v(2em)
    #text(size: 16pt)[Prénom Nom · #datetime.today().display("[day]/[month]/[year]")]
  ]
]

= Plan

+ Contexte
+ Méthode
+ Résultats
+ Conclusion

= Contexte

- Une idée par ligne, pas de longues phrases
- Trois ou quatre points au maximum
- Illustrez plutôt que d'écrire

= Méthode

#grid(
  columns: (1fr, 1fr),
  gutter: 1.5cm,
  [
    == Étape 1
    Décrivez brièvement la première étape.
  ],
  [
    == Étape 2
    Puis la seconde, à côté.
  ],
)

= Résultats

#align(center)[
  #rect(width: 80%, height: 6.5cm, stroke: 1pt + luma(170), fill: white)[
    #align(center + horizon)[
      #text(size: 16pt, fill: luma(110))[Insérez une image : `#image("image.png", height: 6cm)`]
    ]
  ]
]

= Conclusion

- Ce qu'il faut retenir
- La suite du travail
- Merci de votre attention : questions ?
