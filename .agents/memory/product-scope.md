---
name: Périmètre Maestro Tips VIP
description: Contraintes du propriétaire concernant la restauration, Cybrancee et la mise en service.
---

L'objectif annoncé par le propriétaire est une véritable application « Maestro
Tips VIP » fonctionnelle, évolutive et sécurisée, adaptée aux ordinateurs,
Android, iPhone et tablettes.

**Why:** objectif explicite du propriétaire.

**How to apply:** conserver les composants et maquettes utiles ; privilégier une
application web responsive sans inventer une exigence d'application native.

Le nom public de la plateforme est désormais « teamprono », en remplacement
de « Maestro Tips VIP ». Le slogan « Le football, sans détour » doit être retiré
partout sur le site.

**Why:** changement de nom explicitement demandé par le propriétaire.

**How to apply:** utiliser teamprono dans les contenus visibles et les titres
des pages ; ne pas renommer les identifiants techniques ni les données existantes.

La barre de navigation publique ne doit plus apparaître quand l'utilisateur
est connecté. Le bandeau « Site en préparation » doit être supprimé partout.

**Why:** demande explicite du propriétaire à partir de la capture de la barre
comprenant Pronostics, Résultats, Espace VIP, Mon tableau de bord, Administration
et Sortir.

**How to apply:** conserver la navigation publique pour les visiteurs ;
ne pas réintroduire le bandeau sur les formulaires ou les pages membres.

La mise en ligne cible Plesk et la base réelle reste Cybrancee. Le propriétaire
demande maintenant de raccorder Mailtrap pour les OTP de vérification e-mail et
de récupération de mot de passe. Si une étape nécessite des informations
ou une intervention du propriétaire, s'arrêter à cette étape et expliquer
précisément ce qui manque.

**Why:** le propriétaire exige un travail progressif et refuse les fausses
configurations ou l'utilisation d'un autre service par défaut.

**How to apply:** ne pas simuler un envoi d’e-mail ni modifier les DNS déjà
configurés par le propriétaire. Ne pas remplacer Cybrancee par
une base Replit simplement parce qu'une variable de connexion est disponible ;
confirmer le moteur réel et les conditions de connexion depuis Plesk.

Ne supprimer aucun élément utile, ne connecter aucun service payant
supplémentaire et ne publier le site sans l'accord du propriétaire.

**Why:** limites explicites du propriétaire.

**How to apply:** préserver le code original et le travail local ; demander
l'autorisation avant toute dépense ou publication.

Le propriétaire souhaite désormais héberger le projet sur Plesk, et non sur
Replit Core. Il demande un projet déjà compilé : push vers GitHub, récupération
dans Plesk, puis « Deploy Now » et « Restart », sans nouveau build dans Plesk.

**Why:** nouvelle cible d'hébergement et procédure de livraison explicitement
demandées par le propriétaire.

**How to apply:** préparer une livraison précompilée compatible avec le runtime
réel de Plesk ; confirmer la disponibilité et la version de Node.js avant de
choisir le point de démarrage. Ne pas confondre ce conditionnement avec la
finalisation de l'authentification, de la base de données ou de la messagerie.

Le propriétaire exige que le code soit poussé sur la branche `main` et refuse
une deuxième branche de déploiement.

**Why:** correction explicite du propriétaire après la proposition d'une branche
distincte pour contourner les historiques Git indépendants.

**How to apply:** utiliser `main` dans les commandes, le workflow et Plesk ;
résoudre les divergences d'historique sans push forcé ni création d'une branche
de déploiement supplémentaire. Ne pas supprimer une branche distante sans accord.

Le propriétaire refuse la configuration de déploiement
`node scripts/plesk/install.cjs`.

**Why:** refus explicite du propriétaire.

**How to apply:** ne plus demander d'activer cette commande dans Plesk ;
respecter le parcours réitéré « push sur GitHub, pull dans Plesk, Deploy Now,
Restart », sans build sur Plesk.

La landing page doit suivre la typographie du site vision-score.fr, avec une
palette propre à Maestro Tips VIP : bleu, vert et blanc.

**Why:** demande explicite du propriétaire pour la refonte de l'accueil.

**How to apply:** conserver l'identité Maestro Tips VIP et les parcours membres ;
ne pas reprendre les chiffres, promesses ou contenus commerciaux du site de référence.

Les couleurs de la landing page doivent être celles du dashboard et de toutes
les autres pages du site.

**Why:** demande explicite du propriétaire d'unifier les couleurs partout.

**How to apply:** garder la palette de l'accueil comme référence commune pour
les pages membres, VIP, administration et authentification, y compris les
nouvelles fonctionnalités.

Le propriétaire veut supprimer les « effets IA » sur toute la plateforme,
ce qu'il a précisé comme « Animations et effets visuels ».

**Why:** clarification explicite du propriétaire, sans demande de suppression
de fonctionnalités d'intelligence artificielle.

**How to apply:** garder une présentation statique sans animations décoratives,
dégradés ou effets de survol animés ; conserver les retours fonctionnels et
les indicateurs de chargement.

Le propriétaire veut un panneau administrateur (`/admin`) qui gère toutes les
fonctionnalités du site. Toute nouvelle fonctionnalité ajoutée au site doit
aussi être gérable depuis ce panneau.

**Why:** demande explicite du propriétaire (décembre 2026).

**How to apply:** pour chaque nouvelle fonctionnalité, prévoir dans la même
livraison les routes `/api/admin/...` protégées par le rôle `admin` et l'écran
ou l'onglet correspondant dans l'administration.

Le propriétaire demande de valider les pronostics gagnants par une simple case à cocher dans l'administration, puis de les afficher en vert dans les résultats avec « bravo vous etes vainqueur », selon les accès Gratuit/VIP.

**Why:** il a demandé de simplifier le panneau de résultats proposé, plutôt que de conserver plusieurs actions de statut.

**How to apply:** garder une seule case de validation gagnante, sans réintroduire les boutons Perdant/Annulé dans ce panneau ; préserver les résultats et les protections VIP existants.
