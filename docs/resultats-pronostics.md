# Résultats des pronostics

## Utilisation

1. Se connecter avec un compte administrateur et ouvrir `/admin`.
2. Choisir **Résultats des pronostics**.
3. Après la fin du match, vérifier le marché et la sélection du pronostic.
4. Cocher **Pronostic gagnant** : la validation est enregistrée directement.
5. Pour corriger une erreur, décocher la case : le pronostic repasse en attente.
   Aucune autre action de résultat n'est proposée dans ce panneau.
   Les anciens résultats perdants ou annulés sont conservés.

Le résultat est saisi manuellement : aucun fournisseur de scores n'est connecté.
La seule heure du coup d'envoi ne permet pas de déclarer un match terminé.

## Affichage et accès

- Gagnant : badge vert, bordure et fond vert clair, avec le message
  « bravo vous etes vainqueur » dans la rubrique Résultats.
- Perdant : badge rouge, bordure et fond rouge clair.
- En attente et annulé : présentation neutre.
- Les résultats gratuits sont publics. Les résultats VIP gardent la même
  protection que les pronostics VIP.
- Les gagnants sont affichés dans le tableau de bord membre et dans la
  rubrique Résultats de l'accueil, indépendamment du chargement du bilan global.
- Les résultats sont lus depuis la liste autorisée des pronostics gagnants,
  et non depuis le résumé public, qui ne contient que des pronostics gratuits.
- Les pages ouvertes récupèrent les gagnants toutes les 15 secondes lorsqu'elles
  sont visibles, ainsi qu'au retour sur la fenêtre. Un bouton permet aussi de
  les actualiser immédiatement. Les statistiques restent rafraîchies à 30 secondes.
- Après saisie dans l'administration, la liste et les statistiques sont
  actualisées immédiatement.

## Installation

Aucune nouvelle table ni migration SQL. Réutilisation du champ `status` de
`maestro_predictions` et de la route administrateur protégée existante
`PATCH /api/admin/predictions/:id`. Les changements persistent dans MariaDB.

Déploiement habituel : pousser sur `main`, attendre le workflow **Build Plesk**,
puis **Pull Now → Deploy Now → Restart App** dans Plesk. Aucun build dans Plesk.
