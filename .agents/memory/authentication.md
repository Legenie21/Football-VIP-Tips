---
name: Authentification du site existant
description: Fournisseur réellement utilisé et modes de connexion demandés.
---

Le site existant utilisait Clerk configuré automatiquement par Replit, même si le dépôt contient aussi du code Auth0. Le propriétaire a explicitement autorisé son remplacement par des comptes gérés directement par le site.

**Why:** le propriétaire a confirmé « Oui, gérer les comptes directement » après explication du remplacement de Clerk.

**How to apply:** mettre en place la gestion directe des comptes pour satisfaire les exigences ci-dessous ; ne pas activer Auth0 à la place.

Le parcours demandé maintenant est une inscription avec e-mail, nom d’utilisateur et mot de passe, suivie d’une confirmation obligatoire de l’adresse e-mail par code OTP avant l’accès au compte. La récupération du mot de passe doit également utiliser un code OTP par e-mail. Aucun OTP n’est demandé à la connexion habituelle.

**Why:** le propriétaire a demandé de raccorder Mailtrap et de rétablir la vérification de l’adresse e-mail après inscription.

**How to apply:** vérifier l’adresse avant d’activer l’accès membre ; ne pas considérer une adresse non vérifiée comme une preuve de propriété. Préserver les comptes et les données existants.

Le propriétaire demande un minimum de 6 caractères pour le mot de passe à
l'inscription, et des pages Connexion et Inscription séparées sans onglets
côte à côte. L'utilisateur doit confirmer son mot de passe à l'inscription.

**Why:** demande explicite du propriétaire.

**How to apply:** appliquer le même minimum au formulaire et au serveur ;
conserver des liens simples entre les deux pages plutôt qu'un sélecteur d'onglets.
Exiger deux saisies identiques avant d'envoyer la demande d'inscription.

Mailtrap doit maintenant être raccordé pour la vérification de l’adresse e-mail et la récupération du mot de passe par OTP uniquement.

**Why:** le propriétaire précise que les autres e-mails seront définis plus tard.

**How to apply:** ne pas ajouter d’autres notifications ; ne pas simuler un envoi opérationnel sans transport d’e-mails.

Le propriétaire avait indiqué qu’il n’y avait aucun compte existant lors de la préparation de l’authentification.

**Why:** information donnée par le propriétaire, qui peut avoir changé depuis.

**How to apply:** vérifier à nouveau l’absence de comptes avant toute opération destructive ; ne pas déduire que la base reste vide.

Le propriétaire utilise une base Cybrancee pour le site hébergé sur Plesk.

**Why:** choix d’hébergement confirmé par le propriétaire.

**How to apply:** utiliser les paramètres réels de cette base et ne pas substituer une base Replit ; ne pas confondre les secrets Replit avec les variables Node.js du serveur Plesk.

Le propriétaire a confirmé MariaDB 11.4.14 par une capture phpMyAdmin le 23 novembre 2026. Sa base était sans tables lors de cette vérification. Son offre n’inclut pas de SMTP.

**Why:** résultats de `SELECT VERSION()` et `SHOW TABLES` fournis par le propriétaire, après l’indication initiale « MySQL ou MariaDB ».

**How to apply:** cibler MariaDB, sans supposer que la base reste vide ; préserver les données et fournir le SQL à exécuter dans phpMyAdmin.

Le propriétaire dispose de Mailtrap et indique avoir terminé la configuration du domaine et des DNS.

**Why:** le propriétaire demande maintenant de terminer le raccordement dans le code.

**How to apply:** réutiliser Mailtrap sans modifier les DNS ; utiliser l’envoi réel et non le bac à sable, avec les identifiants transmis exclusivement par le gestionnaire de secrets.

Une réponse d’envoi Mailtrap réussie ne prouve pas la livraison : un message accepté peut rester en attente avec un événement de suspension pour DNS non vérifiés.

**Why:** le diagnostic des OTP a révélé des messages acceptés mais suspendus, puis une livraison réussie lorsque le domaine était validé.

**How to apply:** distinguer l’erreur de stockage dans l’aperçu du fonctionnement Plesk ; vérifier les événements de livraison Mailtrap et le statut actuel du domaine avant de modifier le code ou les DNS.
