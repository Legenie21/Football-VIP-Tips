---
name: Exécution des tests MariaDB isolés
description: Limite du superviseur Shell synchrone pour les sous-processus MariaDB dans cet environnement.
---

Dans cet environnement, un lancement Shell synchrone des tests avec MariaDB
peut échouer dans le superviseur de processus, avant les assertions applicatives.
Le même lancement fonctionne comme tâche Shell en arrière-plan.

**Why:** les lancements synchrones ont échoué sur la résolution des descripteurs
dans `/proc`, alors que les exécutions en arrière-plan ont terminé les tests SQL.
Ce résultat ne signale pas une erreur MariaDB ni une connexion à Cybrancee.

**How to apply:** distinguer une erreur du superviseur d’un échec de test ;
utiliser une tâche Shell en arrière-plan pour ce cas et attendre son résultat
final. Ne pas modifier le code métier ou la base réelle pour contourner cette
limite d’exécution des tests isolés.
