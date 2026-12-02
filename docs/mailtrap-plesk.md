# teamprono — activation Mailtrap sur Plesk

## Périmètre

Mailtrap Email Sending est utilisé par l’API transactionnelle HTTPS, sans SMTP ni SDK supplémentaire.
Expéditeur : **teamprono <info@teamprono.com>**. Le domaine et ses DNS ont déjà été configurés par le propriétaire ; aucune modification DNS n’est nécessaire dans le code.

Deux e-mails seulement :
- confirmation d’adresse après inscription ;
- récupération du mot de passe par code OTP.

Les e-mails sont en français, au format texte et HTML. Aucun code, mot de passe ou jeton API n’est écrit dans les journaux, l’URL ou les réponses publiques.

## 1. Variables Node.js sur Plesk

Les secrets Replit ne sont pas copiés sur Plesk par GitHub.
Ajouter dans **Node.js → Environment**, côté serveur uniquement :

| Variable | Valeur |
| --- | --- |
| `MAILTRAP_API_TOKEN` | Le jeton Mailtrap Email Sending saisi dans le panneau sécurisé, autorisé sur le domaine |
| `MAILTRAP_FROM_EMAIL` | `info@teamprono.com` |
| `MAILTRAP_FROM_NAME` | `teamprono` |
| `SESSION_SECRET` | Secret aléatoire d’au moins 32 caractères ; conserver celui existant s’il satisfait ce minimum |
| `AUTH_PUBLIC_ORIGIN` | `https://teamprono.com` |

Conserver les variables MariaDB/Cybrancee existantes. Ne placer aucune de ces valeurs sensibles dans `VITE_*`, un fichier public, Git ou le chat.
`SMTP_*` et `AUTH_OTP_SECRET` sont des paramètres historiques : ils ne sont pas utilisés par l’envoi actuel.
Une rotation de `SESSION_SECRET` invalide les codes en attente ; les membres peuvent en redemander un.

## 2. SQL non destructif

Dans phpMyAdmin, sélectionner la base réelle du site, puis exécuter intégralement :

[`scripts/sql/003-email-otp.sql`](../scripts/sql/003-email-otp.sql)

Ce script nécessite les tables de comptes du script `001` et ajoute seulement `maestro_email_codes`.
Il ne marque pas les anciennes adresses comme vérifiées, ne supprime aucun compte et ne touche pas aux abonnements.
Pas de migration automatique au démarrage.

**Conséquence pour les comptes existants, y compris administrateurs :** une adresse non vérifiée doit être confirmée avant la prochaine connexion. Les anciennes sessions de ces comptes ne donnent plus accès aux routes protégées. Le compte, le rôle et l’abonnement sont conservés.

## 3. Livraison

Pousser sur `main`, attendre **Build Plesk** vert, puis :
**Pull Now → Deploy Now → Restart App**. Pas de build/install dans Plesk ; conserver les actions Git supplémentaires vides.
Configurer les variables et exécuter le SQL avant d’activer le nouveau code.

## 4. Parcours et sécurité

- Inscription → `/verify-email` → code valide → `/sign-in` → tableau de bord.
- Un membre ancien non vérifié est dirigé vers `/verify-email` après saisie correcte de son mot de passe. Il peut demander son code depuis cette page.
- Le lien « Confirmer mon adresse e-mail » permet de reprendre après un rechargement ou un problème d’envoi.
- Mot de passe oublié → `/forgot-password` → demander un code → code et nouveau mot de passe confirmé → connexion.
- Le code ne crée pas une session à lui seul. Un mot de passe reste nécessaire après confirmation.
- Un changement de mot de passe révoque toutes les sessions, sans changer le rôle ou l’abonnement. Si l’adresse était non vérifiée, sa confirmation reste requise.
- Codes aléatoires cryptographiques à 6 chiffres, expiration 10 minutes, maximum 5 essais ; empreintes HMAC avec nonce aléatoire.
- Renvoi au plus une fois par minute ; limitation horaire par adresse/usage et par IP. Le nouveau code remplace l’ancien.
- Vérification et réinitialisation sont séparées. Consommation sous verrou transactionnel pour interdire les doubles utilisations concurrentes.
- En cas de refus Mailtrap, le code est invalidé et une erreur explicite apparaît. Un compte déjà créé reste en attente : utiliser le renvoi, pas une seconde inscription.
- Les demandes de codes donnent une réponse générique pour ne pas révéler l’existence d’un compte.
- Administration → Membres : statut d’adresse et renvoi limité ; aucune validation manuelle à la place du membre et aucun OTP affiché.

## 5. Vérifications

```bash
pnpm --filter @workspace/api-server run test:accounts
pnpm --filter @workspace/api-server run test:business
pnpm run build:plesk
pnpm run test:plesk
```

Le test SQL réel est conditionnel et s’exécute en CI sur une MariaDB isolée.
Localement, avec les exécutables MariaDB installés, `bash scripts/test-email-sql.sh` crée une base de test temporaire sur la boucle locale, exécute les cas SQL/concurrence, puis l’arrête et la supprime. Il ne contacte jamais Cybrancee.

Essai unique d’envoi (envoie réellement un message, jamais exécuté au démarrage) :

```bash
pnpm --filter @workspace/api-server run check:mailtrap info@teamprono.com
```

Ce message d’essai reprend le modèle de vérification mais son code n’est lié à aucun compte.

Un résultat de test applicatif, un envoi accepté par Mailtrap ou une page publique ne prouve pas à lui seul la livraison dans une boîte réelle depuis Plesk. Après activation, vérifier l’inscription et la récupération avec une boîte accessible.
