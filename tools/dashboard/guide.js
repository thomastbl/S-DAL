/* Le contenu du guide du tableau de bord. Que du texte : l'affichage est dans app.js (viewGuide). */
'use strict';

/**
 * @param {{ game: boolean, minScore: number, diffLines: number, stacks: string, next: string }} ctx
 * Les exemples suivent le type de projet ; les chiffres viennent de project.config.json.
 */
window.GUIDE = function guide(ctx) {
  const ex = ctx.game ? {
    who: 'le joueur',
    besoin: '/spec je veux que le joueur ait un inventaire de 20 cases : il ramasse un objet en marchant dessus, les objets identiques s\'empilent, la touche I ouvre et ferme l\'inventaire. Pas de sauvegarde pour l\'instant.',
    vision: '/vision un jeu d\'aventure en vue de dessus : on explore une île et on fabrique ses outils',
    adr: '/adr le jeu est en 2D, vue de dessus',
    premiere: 'un personnage se déplace dans une pièce vide avec les flèches',
    resume: 'ce que le joueur fait pendant trente secondes de jeu',
    choix: '2D ou 3D, solo ou multijoueur, format de sauvegarde',
    essai: 'Lance le jeu et essaie',
    manuel: 'l\'inventaire reste lisible avec 20 objets',
    vague: 'je veux un jeu d\'aventure',
    gros: 'je veux un inventaire, et aussi de l\'artisanat, et aussi un marchand',
    bon: 'le joueur ramasse un objet en marchant dessus ; l\'objet apparaît dans la première case libre de l\'inventaire',
    limite: 'le nombre de cases, la touche, la vitesse',
  } : {
    who: 'l\'utilisateur',
    besoin: '/spec je veux que l\'utilisateur puisse exporter sa liste de tâches en CSV : un bouton « Exporter », une ligne par tâche, les tâches archivées exclues. Pas d\'export PDF pour l\'instant.',
    vision: '/vision une application pour suivre les tâches d\'une petite équipe, simple à prendre en main',
    adr: '/adr les données sont stockées dans une base SQLite',
    premiere: 'une page affiche une liste de tâches écrite en dur',
    resume: 'ce que l\'utilisateur fait pendant sa première minute',
    choix: 'base de données, connexion des utilisateurs, hébergement',
    essai: 'Ouvre l\'application et essaie',
    manuel: 'la page reste lisible sur un téléphone',
    vague: 'je veux une application de gestion de tâches',
    gros: 'je veux des comptes, et aussi le partage, et aussi les notifications',
    bon: 'l\'utilisateur coche une tâche ; elle passe en bas de la liste et reste cochée après rechargement',
    limite: 'le nombre maximal, le format, le délai',
  };

  return [
    {
      id: 'idee',
      label: 'Partir d\'une idée',
      title: 'De l\'idée à la première fonctionnalité',
      intro: [
        'Tu sais ce que tu veux obtenir, mais pas encore par quoi commencer. Une demande comme « '
          + `${ex.vague} » est trop large pour que l'agent la réalise d'un coup : il lui faut des morceaux assez petits pour que tu puisses vérifier chacun.`,
        'La commande /vision fait ce travail avec toi, sans écrire une ligne de code. Tu n\'as pas à tout détailler d\'avance : seulement la fonctionnalité que tu demandes maintenant.',
      ],
      steps: [
        { title: 'Lancer /vision', where: 'Claude Code',
          you: 'Écris ton idée comme elle te vient, même vague. L\'agent te pose ensuite des questions une par une, avec des réponses possibles quand tu n\'as pas encore d\'avis. « Je ne sais pas » est une réponse acceptée.',
          command: ex.vision, copy: true, copyLabel: 'Copier l\'exemple',
          then: 'Il résume ce qu\'il a compris, puis écrit la vision du projet dans docs/domain/vision.md. Il la relit à chaque nouvelle spec : tu n\'auras pas à réexpliquer le projet.' },
        { title: 'Fixer les choix structurants', where: 'Claude Code',
          you: `À la fin, l'agent signale les décisions coûteuses à changer plus tard : ${ex.choix}. Fixe celles dont tu es sûr ; les autres peuvent attendre.`,
          command: ex.adr, copy: true, copyLabel: 'Copier l\'exemple',
          then: `La technologie ne se demande pas ici : elle a été fixée à la création du projet (${ctx.stacks || 'aucune pile configurée'}).` },
        { key: 'roadmap', title: 'Relire la feuille de route', where: 'Tableau de bord',
          you: 'L\'agent propose huit à douze fonctionnalités, de la plus petite chose qu\'on peut essayer à la suite. Tu la retrouves dans l\'onglet Specs. Pour retirer, déplacer ou découper une ligne, dis-le à l\'agent ou relance /vision.',
          then: 'C\'est une liste de travail : elle n\'engage rien. Seule une spec que tu approuves engage l\'agent.' },
        { title: 'Lancer la première', where: 'Claude Code',
          you: `La première ligne est la plus petite chose utilisable, par exemple « ${ex.premiere} ». La commande la transforme en spec ; la suite est décrite dans « Créer une fonctionnalité ».`,
          command: `/spec ${ctx.next}`, copy: true,
          next: 'fonction' },
      ],
    },
    {
      id: 'fonction',
      label: 'Créer une fonctionnalité',
      title: 'D\'une fonctionnalité au code livré',
      intro: [
        'Chaque fonctionnalité suit les six mêmes étapes. Tu n\'as pas à les retenir : l\'onglet Specs t\'indique laquelle t\'attend, dans « À toi de jouer » et dans « Tes étapes » de chaque spec.',
      ],
      steps: [
        { key: 'decrire', title: 'Décrire le besoin', where: 'Claude Code',
          you: `Écris ce que ${ex.who} pourra faire, pas comment le coder. Dis aussi ce que tu ne veux pas pour l'instant. Si la fonctionnalité vient de ta feuille de route, son numéro suffit : /spec ${ctx.next}.`,
          command: ex.besoin, copy: true, copyLabel: 'Copier l\'exemple',
          then: 'L\'agent te pose au plus trois questions, rédige une spec en brouillon et te la résume. Il n\'écrit aucun code à cette étape.' },
        { key: 'approuver', title: 'Relire et approuver', where: 'Tableau de bord',
          you: 'Lis la spec jusqu\'à la ligne pointillée : l\'objectif, ce qui est exclu, les critères d\'acceptation. Chaque critère doit être quelque chose que tu peux observer. Si un point ne convient pas, demande à l\'agent de corriger la spec, puis approuve.',
          then: 'Sans ton approbation, l\'agent ne peut pas commencer. Si le contrat change plus tard, il s\'arrête jusqu\'à ce que tu le réapprouves.' },
        { key: 'implementer', title: 'Lancer l\'implémentation', where: 'Claude Code',
          you: 'Envoie la commande affichée dans la spec. Pendant le travail, réponds aux demandes d\'autorisation de l\'agent.',
          command: '/implement SPEC-0001',
          then: 'L\'agent avance tâche par tâche : il écrit le test, puis le code, lance les contrôles et enregistre. S\'il découvre que la spec est fausse, il s\'arrête et te le dit.' },
        { key: 'revue', title: 'Lancer la revue', where: 'Claude Code',
          you: 'Quand toutes les tâches sont cochées, envoie la commande affichée dans la spec.',
          command: '/review SPEC-0001',
          then: `Un second modèle, qui n'a pas vu le travail se faire, note le résultat sur 100 et te le résume. En dessous de ${ctx.minScore}, demande à l'agent de corriger, puis relance.` },
        { key: 'manuel', title: 'Vérifier à la main', where: 'Ton projet, puis le tableau de bord',
          you: `${ex.essai} les critères marqués « manuel », par exemple « ${ex.manuel} ». Coche dans la spec ceux qui sont conformes.`,
          then: 'Cette étape n\'apparaît que si la spec contient des critères à vérifier à la main.' },
        { key: 'clore', title: 'Fusionner et clore', where: 'Claude Code, GitHub, tableau de bord',
          you: 'Dis à l\'agent de pousser et d\'ouvrir la PR. Fusionne-la sur GitHub quand les contrôles sont verts, puis clique sur « Marquer comme terminée ».',
          then: 'La spec close reste consultable ; les plus anciennes sont rangées dans les archives.' },
      ],
    },
    {
      id: 'formuler',
      label: 'Bien formuler',
      title: 'Bien formuler une demande',
      intro: [
        'Une demande est bien dosée quand tu peux dire comment tu vérifieras qu\'elle est faite, en une minute d\'essai.',
      ],
      examples: [
        { verdict: 'Trop vague', tone: 'bad', text: ex.vague, why: 'Rien à vérifier. Passe d\'abord par « Partir d\'une idée ».', next: 'idee' },
        { verdict: 'Trop gros', tone: 'warn', text: ex.gros, why: `Chaque « et aussi » annonce une spec de plus. Garde la première ; les autres suivront. Le template avertit au-delà de ${ctx.diffLines} lignes modifiées.` },
        { verdict: 'Bien dosé', tone: 'good', text: ex.bon, why: 'Un seul changement, que tu peux observer.' },
      ],
      split: {
        yours: { title: 'Ce que tu décris', items: [`Qui agit : ${ex.who}.`, 'Ce qu\'il peut faire, dans l\'ordre où il le fait.', `Les limites chiffrées : ${ex.limite}.`, 'Ce que tu ne veux pas pour l\'instant.'] },
        agent: { title: 'Ce que tu laisses à l\'agent', items: ['Les noms de fichiers et de fonctions.', 'La technique employée.', 'Le découpage en tâches.', 'Les tests.'] },
      },
      glossary: [
        ['Spec', 'Le contrat d\'une fonctionnalité : ce qu\'elle fait, ce qu\'elle exclut, comment on vérifie qu\'elle est faite.'],
        ['Contrat', 'Les sections 1 à 5 d\'une spec, jusqu\'à la ligne pointillée. Les modifier annule ton approbation.'],
        ['Critère d\'acceptation', 'Une affirmation vérifiable, numérotée CA-1, CA-2… Elle est « manuelle » quand elle ne se vérifie qu\'en essayant.'],
        ['Tâche', 'Une étape du plan de l\'agent, numérotée T1, T2… Chacune est enregistrée séparément.'],
        ['Revue', 'La notation du travail par un second modèle, qui repart de la spec et du résultat.'],
        ['PR', 'La demande d\'intégration sur GitHub. Les derniers contrôles y tournent avant la fusion.'],
        ['ADR', 'La note d\'un choix structurant et des options écartées.'],
      ],
    },
  ];
};
