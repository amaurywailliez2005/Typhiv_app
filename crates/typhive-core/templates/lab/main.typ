// Rapport de laboratoire — {{name}}
#set document(title: "{{name}}")
#set page(paper: "a4", margin: 2.5cm, numbering: "1", number-align: center)
#set text(font: "Libertinus Serif", size: 11pt, lang: "fr")
#set par(justify: true)
#set heading(numbering: "1.1")
#set math.equation(numbering: "(1)")
#show heading.where(level: 1): set text(size: 15pt)
#show heading: set block(above: 1.4em, below: 0.8em)
#show figure.caption: set text(size: 9.5pt)
#show figure: set block(above: 1.4em, below: 1.4em)

// ── Page de titre ──────────────────────────────────────────
#align(center)[
  #v(1fr)
  #text(size: 12pt, tracking: 0.1em)[RAPPORT DE LABORATOIRE]
  #v(0.8em)
  #text(size: 24pt, weight: "bold")[{{name}}]
  #v(1.5em)
  #grid(
    columns: (auto, auto),
    column-gutter: 1.2em,
    row-gutter: 0.7em,
    align: (right, left),
    [*Cours*], [Nom du cours],
    [*Auteurs*], [Prénom Nom, Prénom Nom],
    [*Groupe*], [Groupe 1],
    [*Encadrant*], [Prénom Nom],
    [*Date de la séance*], [01/01/2026],
    [*Date de remise*], [#datetime.today().display("[day]/[month]/[year]")],
  )
  #v(2fr)
]
#pagebreak()

= Objectif

Décrivez en deux ou trois phrases ce que l'expérience cherche à mesurer ou à vérifier.

= Principe théorique

Rappelez les lois utilisées. Les équations sont numérotées et peuvent être citées : la loi @loi-vitesse relie la vitesse $v$ à la distance $d$ et à la durée $t$.

$ v = d / t $ <loi-vitesse>

= Matériel et méthode

== Matériel

- Appareil de mesure (référence, précision)
- Échantillon ou montage
- Chronomètre, règle, balance…

== Protocole

+ Préparer le montage et vérifier le zéro des appareils.
+ Effectuer chaque mesure au moins trois fois.
+ Noter les valeurs et leur incertitude dans le tableau.

= Résultats

Les mesures figurent dans le @tab-mesures ; l'évolution est représentée sur la @fig-courbe.

#figure(
  table(
    columns: (1fr, 1fr, 1fr),
    align: center,
    stroke: 0.5pt + luma(150),
    fill: (_, y) => if y == 0 { luma(235) },
    table.header[*Essai*][*Distance $d$ (m)*][*Durée $t$ (s)*],
    [1], [1,00], [0,52],
    [2], [1,00], [0,49],
    [3], [1,00], [0,51],
  ),
  caption: [Mesures relevées pendant la séance.],
) <tab-mesures>

#figure(
  kind: image,
  supplement: [Figure],
  rect(width: 70%, height: 5cm, stroke: 0.5pt + luma(150), fill: luma(248))[
    #align(center + horizon)[Insérez ici votre graphique : `#image("figure.png")`]
  ],
  caption: [Évolution de la grandeur mesurée.],
) <fig-courbe>

= Discussion

Comparez vos résultats à la théorie. Indiquez les sources d'erreur (précision des appareils, conditions de mesure) et estimez l'incertitude finale. Une source peut être citée : @exemple.

= Conclusion

Répondez à l'objectif : la mesure confirme-t-elle la théorie ? Avec quelle précision ?

#bibliography("references.bib", title: "Références")
