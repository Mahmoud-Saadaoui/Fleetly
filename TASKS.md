# Fleetly — Plan de mise en production

Analyse du 20/12/2026 sur `main` (`debac5c`). Sources : code complet backend/frontend, `README.md`, `backend/README.md`, `frontend/README.md`, `docs/ACCEPTANCE.md`, `docs/DEPLOYMENT.md`, `docs/FEEDBACK_AUDIT_AR.md` (audit du 16/12, entièrement re-vérifié dans le code : aucun point n'a été corrigé depuis), `.github/workflows/ci.yml`.

État de référence : backend 170 tests OK + 20 ignorés (intégration sans `MONGO_TEST_URI`), frontend 72 tests OK, lint et build OK. `npm audit` : backend 5 vulnérabilités (2 critiques, 1 haute), frontend 5 (2 hautes) → l'étape « Dependency audit » de la CI échoue.

Conventions de vérification :
- `cd backend && npm test` : tests unitaires.
- `cd backend && npm run test:integration` : tests d'intégration sur un replica set MongoDB (disponible après T6 ; avant, `MONGO_TEST_URI=mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true npm test`).
- `cd frontend && npm test && npm run lint && npm run build`.

Règle de périmètre : une tâche = un objectif. Tout problème découvert en cours de route devient une nouvelle tâche ajoutée à la fin de ce fichier.

---

## A. Fondations (logs, santé, dépendances, environnement)

### T1 : Réparer le logger winston qui n'écrit plus rien
- Catégorie : Qualité
- Priorité : P0
- Dépend de : aucune
- Description : `backend/utils/logger.js` — `redact()` reconstruit `info` via `Object.entries` et perd les symboles internes de winston (`Symbol(level)`, `Symbol(message)`) : aucun transport n'écrit (dernier log daté du 27/10). Modifier `redact` pour conserver les clés symboles (ou masquer en place) sans perdre le masquage des clés sensibles.
- Critères d'acceptation :
  - `logger.info('x')` écrit une ligne JSON dans le transport de test.
  - Une métadonnée `{ password: 'p', nested: { token: 't' } }` est journalisée `[REDACTED]`.
  - `logger.error` avec un `Error` conserve le message et la stack (hors production).
- Vérification : nouveau test `backend/test/logger.test.js` (transport Stream en mémoire) ; `cd backend && npm test`.

### T2 : Rendre la route `/ready` atteignable
- Catégorie : Production
- Priorité : P0
- Dépend de : aucune
- Description : `backend/app.js:57-58` monte `/ready` après `notFound`, `errorHandler` et `module.exports` → 404. Le déplacer avant `notFound`.
- Critères d'acceptation :
  - `GET /ready` renvoie 200 quand MongoDB est connecté, 503 sinon.
  - `GET /health/ready` inchangé.
- Vérification : test supertest dans `backend/test/health.test.js` (mock `mongoose.connection.readyState`) ; `npm test`.

### T3 : Corriger les dépendances vulnérables du backend
- Catégorie : Sécurité
- Priorité : P0
- Dépend de : aucune
- Description : `npm audit` backend : `mongodb` (critique), `follow-redirects` (haute), `qs`, `semver` (modérées). Mettre à jour via `npm audit fix` (ou montée de version de mongoose/axios), sans changement de version majeure non testé. Fichiers : `backend/package.json`, `backend/package-lock.json`.
- Critères d'acceptation :
  - `npm audit --audit-level=high` sort en code 0.
  - Tous les tests unitaires et d'intégration passent.
- Vérification : `cd backend && npm audit --audit-level=high && npm test` + tests d'intégration.

### T4 : Corriger les dépendances vulnérables du frontend
- Catégorie : Sécurité
- Priorité : P0
- Dépend de : aucune
- Description : `npm audit` frontend : `cross-spawn` (critique, outillage), `react-router` (haute), `follow-redirects` (haute), `i18next` (modérée, correctif = majeure 26). Appliquer `npm audit fix` ; évaluer la montée i18next 26 et la faire seulement si les tests passent, sinon la consigner comme nouvelle tâche.
- Critères d'acceptation :
  - `npm audit --audit-level=high` sort en code 0.
  - Tests, lint et build verts.
- Vérification : `cd frontend && npm audit --audit-level=high && npm test && npm run lint && npm run build`.

### T5 : Exiger un replica set MongoDB au démarrage et supprimer le code mort
- Catégorie : Production
- Priorité : P0
- Dépend de : aucune
- Description : les réservations utilisent `session.withTransaction` (`backend/services/bookingService.js`) : sur un MongoDB standalone, toute réservation renvoie 500. Le bloc « fallback » après le `try` (l. 177-192) n'est jamais exécuté. Ajouter dans `backend/config/connect.js` une vérification `hello` (présence de `setName`) qui fait échouer le démarrage avec un message explicite, et supprimer le fallback.
- Critères d'acceptation :
  - Démarrage sur standalone : le processus s'arrête avec « MongoDB replica set required (transactions) ».
  - Démarrage sur replica set : OK.
  - Plus aucun code après le bloc `try/finally` de `createBookingAtomic`.
- Vérification : test unitaire de la fonction de vérification (mock `db.admin().command`) ; tests d'intégration réservation verts.

### T6 : Lancer les tests d'intégration en local en une commande
- Catégorie : Qualité
- Priorité : P0
- Dépend de : aucune
- Description : les 20 tests d'intégration ne tournent qu'en CI. Ajouter `backend/scripts/test-mongo.sh` (démarre/initialise un conteneur `mongo:7 --replSet rs0`, comme `ci.yml`) et le script npm `test:integration` qui l'utilise puis exécute `node --test` avec `MONGO_TEST_URI`. Documenter dans `backend/README.md`.
- Critères d'acceptation :
  - `npm run test:integration` exécute les 190 tests avec 0 ignoré.
  - Le conteneur est réutilisé s'il existe déjà.
- Vérification : `cd backend && npm run test:integration` → « skipped 0 ».

### T7 : Durcir `validateEnv`
- Catégorie : Production
- Priorité : P1
- Dépend de : aucune
- Description : `backend/config/validateEnv.js` refuse `NODE_ENV=staging` (pourtant documenté), duplique les contrôles OAuth et `CLIENT_PRODUCTION_DOMAIN`, et n'exige pas `TRUST_PROXY_HOPS` en production (derrière un proxy, tous les clients partagent une IP). Accepter `staging` (mêmes exigences que production), exiger `TRUST_PROXY_HOPS` défini en production/staging, supprimer les doublons.
- Critères d'acceptation :
  - `NODE_ENV=staging` accepté avec les contrôles de production.
  - Production sans `TRUST_PROXY_HOPS` → erreur explicite.
  - Les tests existants de `validateEnv` passent.
- Vérification : tests dans `backend/test/validateEnv.test.js` ; `npm test`.

### T8 : Rendre le rate limiting utilisable en production
- Catégorie : Sécurité
- Priorité : P0
- Dépend de : T7
- Description : `backend/middlewares/rateLimiter.js` : 100 requêtes/15 min/IP sur tout `/api` (une session normale l'atteint) ; le limiteur d'authentification compte les connexions réussies (429 après 5 logins valides). Rendre les seuils configurables (`RATE_LIMIT_API_MAX`, `RATE_LIMIT_AUTH_MAX`, défauts 1000 et 10), activer `skipSuccessfulRequests` sur l'authentification, exclure `/health` et `/ready`.
- Critères d'acceptation :
  - 6 connexions réussies consécutives depuis la même IP → aucune 429.
  - 11 échecs consécutifs → 429 sur le 11e.
  - Les valeurs d'environnement sont prises en compte.
- Vérification : tests supertest dans `backend/test/rateLimiter.test.js` ; `npm test`.

### T9 : Sécuriser le script de seed
- Catégorie : Production
- Priorité : P0
- Dépend de : aucune
- Description : `backend/seed/demo.js` supprime tout utilisateur dont l'email contient « demo » ou « test » (ex. `contest@…`), échoue à la 2e exécution (`E11000 PAR01`) en laissant la base sans comptes, utilise un mot de passe non conforme (`demo1234`) et crée une réservation `active` dans le futur. Refuser l'exécution si `NODE_ENV=production`, rendre le script idempotent (upsert sur email/code/immatriculation), ne supprimer que les données qu'il a créées, mots de passe conformes lus depuis l'environnement (`SEED_PASSWORD`) et statuts cohérents avec les dates.
- Critères d'acceptation :
  - Deux exécutions successives réussissent et produisent le même nombre de documents.
  - Un utilisateur `contest@example.com` existant n'est pas supprimé.
  - `NODE_ENV=production node seed/demo.js` sort en erreur sans écrire.
- Vérification : étendre `backend/test/integration/seed.integration.test.js` ; `npm run test:integration`.

### T10 : Mettre en place un mécanisme de migrations de données
- Catégorie : Production
- Priorité : P1
- Dépend de : T6
- Description : les migrations sont des scripts ad hoc (`scripts/migrate-roles.js`) ou des commandes mongosh à la main (`docs/DEPLOYMENT.md`, index `customer_1_idempotencyKey_1`). Ajouter `backend/migrations/` + un runner (`npm run migrate`) qui exécute les fichiers dans l'ordre et enregistre ceux appliqués dans une collection `migrations`. Première migration : suppression de l'ancien index de réservation s'il existe ; seconde : reprise de `migrate-roles`.
- Critères d'acceptation :
  - `npm run migrate` applique les migrations en attente et est idempotent.
  - L'ancien index est supprimé s'il est présent, sans erreur s'il est absent.
- Vérification : test d'intégration `backend/test/integration/migrations.integration.test.js` ; `npm run test:integration`.

---

## B. Sécurité et autorisations

### T11 : Échapper la recherche par ville des agences (injection regex / ReDoS)
- Catégorie : Sécurité
- Priorité : P0
- Dépend de : aucune
- Description : `backend/controllers/branchController.js:49` passe `req.query.city` brut à `new RegExp` (`?city=(` → 500). Utiliser `escapeRegex` et limiter à 60 caractères.
- Critères d'acceptation :
  - `GET /api/branches?city=(` → 200 avec liste vide.
  - `GET /api/branches?city=par` trouve « Paris ».
- Vérification : test dans `backend/test/branch.test.js` ; `npm test`.

### T12 : Restreindre la création et la modification des agences
- Catégorie : Sécurité
- Priorité : P0
- Dépend de : aucune
- Description : un `agency_manager` peut créer des agences et modifier n'importe laquelle (`backend/routes/branchRoute.js`, `branchController.updateBranch`). Création : admin seulement. Modification : admin, ou manager uniquement sur ses `branchIds`.
- Critères d'acceptation :
  - `POST /api/branches` par un manager → 403.
  - `PATCH /api/branches/:idHorsPérimètre` par un manager → 403 ; sur sa propre agence → 200.
  - Admin : inchangé.
- Vérification : tests dans `backend/test/branchRoute.test.js` + cas dans `authorization.integration.test.js`.

### T13 : Authentification optionnelle sur les routes publiques des agences
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T12
- Description : `getBranches` lit `req.currentUser` sur une route publique : `includeInactive=true` n'a jamais d'effet et la console admin ne voit jamais les agences désactivées. Ajouter un middleware `auth.optional` (renseigne `req.currentUser` si un token valide est présent, ne bloque jamais) et l'utiliser sur `GET /api/branches`.
- Critères d'acceptation :
  - Anonyme + `includeInactive=true` → agences inactives exclues.
  - Admin + `includeInactive=true` → incluses ; manager → seulement ses agences inactives.
  - Token invalide → traité comme anonyme (pas de 401).
- Vérification : tests unitaires du middleware + `branchRoute.test.js`.

### T14 : Restreindre l'accès d'un `agency_manager` aux utilisateurs
- Catégorie : Sécurité
- Priorité : P0
- Dépend de : aucune
- Description : `GET /api/admin/users` et `GET /api/admin/users/:id` renvoient tous les comptes (admins compris) à un manager (`backend/controllers/userAdminController.js`). Limiter le manager aux clients (`role: user`) ayant une réservation sur ses agences, ou aux utilisateurs rattachés à ses agences ; 404 pour les autres identifiants.
- Critères d'acceptation :
  - Manager : la liste ne contient aucun admin ni manager d'une autre agence.
  - Manager : `GET /api/admin/users/:idAdmin` → 404.
  - Admin : inchangé.
- Vérification : tests dans `backend/test/userAdmin.test.js` + intégration.

### T15 : Empêcher l'auto-rétrogradation et la perte du dernier admin
- Catégorie : Sécurité
- Priorité : P0
- Dépend de : aucune
- Description : `updateUser`/`deleteUser` permettent à un admin de se retirer le rôle ou de se désactiver, et rien n'empêche de supprimer le dernier admin actif. Par ailleurs, rétrograder un compte au flag hérité `isAdmin: true` est sans effet (le rôle reste « admin »). Interdire la modification de son propre rôle/statut, refuser toute opération qui laisserait 0 admin actif, et remettre `isAdmin` à `false` lors d'un changement de rôle.
- Critères d'acceptation :
  - `PATCH /api/admin/users/:monId` avec `role` ou `isActive` → 403.
  - Désactiver/rétrograder le dernier admin actif → 409.
  - Rétrograder un compte `isAdmin: true` → rôle effectif = nouveau rôle.
- Vérification : tests dans `backend/test/userAdminRules.test.js` ; `npm test`.

### T16 : Corriger la détection « soi-même » dans la liste des utilisateurs
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T15
- Description : `frontend/src/pages/admin/UsersList.jsx:59,82` compare `user._id === currentUser._id` alors que `/api/users/me` renvoie `id` : la protection de l'interface ne fonctionne jamais. Comparer avec `currentUser.id` et masquer les actions sur son propre compte.
- Critères d'acceptation :
  - Sa propre ligne n'affiche ni changement de rôle ni désactivation.
- Vérification : nouveau test `UsersList.test.jsx` ; `cd frontend && npm test && npm run lint`.

### T17 : Ne plus exposer les données internes des véhicules aux clients
- Catégorie : Sécurité
- Priorité : P0
- Dépend de : aucune
- Description : `/api/bookings/mine`, `/mine/:id` et la réponse de création font `populate('vehicle')` complet : coûts internes, immatriculation, VIN, `createdBy` envoyés au client (`backend/controllers/bookingController.js`, `backend/services/bookingService.js`). Restreindre à une projection publique commune (`make model category images seats transmission fuelType branch`).
- Critères d'acceptation :
  - Les réponses client ne contiennent ni `ownershipCostCentsPerDay`, ni `maintenanceCostCents`, ni `registrationNumber`, ni `vin`, ni `createdBy`.
- Vérification : test unitaire + assertion dans `booking.integration.test.js`.

### T18 : Redirection OAuth vers le domaine de production uniquement
- Catégorie : Sécurité
- Priorité : P0
- Dépend de : aucune
- Description : `resolveClientUrl` (`backend/controllers/authSocialController.js:73`) préfère `CLIENT_DEVELOPMENT_DOMAIN` : en production avec le `.env.example`, les utilisateurs sont renvoyés vers `localhost`. En production/staging, utiliser exclusivement `CLIENT_PRODUCTION_DOMAIN`.
- Critères d'acceptation :
  - `NODE_ENV=production` avec les deux variables définies → redirection vers le domaine de production.
  - Développement : comportement actuel.
- Vérification : test dans `backend/test/socialCallback.test.js`.

### T19 : Ne plus altérer noms et emails à l'inscription
- Catégorie : Sécurité
- Priorité : P1
- Dépend de : T10
- Description : `backend/validators/authValidator.js` applique `.escape()` au nom (« O'Brien » stocké `O&#x27;Brien`) et à l'email, et `normalizeEmail()` retire les points Gmail (doublon de compte avec Google OAuth). Supprimer `escape()`, normaliser l'email en `trim().toLowerCase()` (idem `userAdminValidator`, `branchValidator`). Migration : décoder les entités HTML des noms existants.
- Critères d'acceptation :
  - Inscription « O'Brien » / `john.doe@gmail.com` → stockés tels quels (email en minuscules).
  - Connexion avec `John.Doe@gmail.com` fonctionne.
  - La migration corrige les noms encodés.
- Vérification : tests dans `backend/test/security.test.js` + intégration auth.

### T20 : Lier un compte social uniquement si l'email est vérifié
- Catégorie : Sécurité
- Priorité : P1
- Dépend de : aucune
- Description : `handleSocialCallback` lie automatiquement un compte existant au premier profil Google/Facebook de même email ; Facebook ne garantit pas la vérification (risque de prise de contrôle). N'autoriser la liaison automatique que si le fournisseur atteste l'email vérifié ; sinon rediriger avec une erreur explicite.
- Critères d'acceptation :
  - Profil non vérifié + compte existant → pas de liaison, redirection `error=email_not_verified`.
  - Profil vérifié → comportement actuel.
- Vérification : tests dans `backend/test/socialCallback.test.js`.

### T21 : Stocker l'état OAuth et les codes d'échange en base
- Catégorie : Sécurité
- Priorité : P1
- Dépend de : aucune
- Description : `oauthStates` et `exchangeCodes` sont des `Map` en mémoire (`authSocialController.js:9-12`) : échec aléatoire avec plusieurs instances ou après redémarrage. Créer un modèle `OAuthTicket` (type, hash, userId, `expiresAt` avec index TTL) à usage unique et atomique (`findOneAndDelete`).
- Critères d'acceptation :
  - Un code n'est utilisable qu'une fois, y compris sur deux requêtes concurrentes.
  - Un code expiré est refusé.
  - Les valeurs brutes ne sont jamais stockées (hash SHA-256).
- Vérification : tests unitaires + test d'intégration du flux d'échange.

### T22 : Valider le changement de statut d'une réservation et uniformiser les codes HTTP de périmètre
- Catégorie : Sécurité
- Priorité : P1
- Dépend de : aucune
- Description : `PATCH /api/bookings/:id/status` n'a pas de validateur (`backend/routes/bookingRoute.js`) ; les refus de périmètre renvoient 409 au lieu de 403/404 (`bookingController.updateBookingStatus`, `vehicleAdminController`). Ajouter `param('id').isMongoId()` + `body('status').isIn(...)` et renvoyer 404 pour une ressource hors périmètre (pas de fuite d'existence).
- Critères d'acceptation :
  - Id invalide → 400 ; statut inconnu → 400.
  - Manager sur réservation/véhicule hors périmètre → 404.
- Vérification : tests dans `bookingStateMachine.test.js`, `vehicleAdmin.test.js`.

### T23 : Éviter l'énumération de comptes par timing et hacher le mot de passe des comptes sociaux
- Catégorie : Sécurité
- Priorité : P2
- Dépend de : aucune
- Description : `loginUser` ne lance pas bcrypt si l'email est inconnu (temps de réponse différent) ; les comptes créés par OAuth stockent un mot de passe aléatoire non haché (`authSocialController.js`). Comparer contre un hash factice si l'utilisateur est absent ; hacher le mot de passe aléatoire.
- Critères d'acceptation :
  - `bcrypt.compare` est appelé une fois que l'email existe ou non.
  - Aucun champ `password` non bcrypt créé par le flux social.
- Vérification : tests unitaires (spy bcrypt) ; `npm test`.

### T24 : Révocation des JWT et durée de vie courte
- Catégorie : Sécurité
- Priorité : P1
- Dépend de : aucune
- Description : JWT de 30 jours sans révocation possible. Ajouter `tokenVersion` au modèle utilisateur, l'inclure dans le token et le vérifier dans `auth.check` ; l'incrémenter à la désactivation et au changement de rôle. Ramener `JWT_EXPIRES_IN` par défaut à 15 min dans `.env.example` (effectif seulement après T25/T26 ; d'ici là, documenter la valeur recommandée).
- Critères d'acceptation :
  - Après désactivation ou changement de rôle, un ancien token → 401.
  - Un token sans `tokenVersion` (ancien format) → 401.
- Vérification : tests dans `backend/test/security.test.js` + intégration auth.

### T25 : Refresh token en cookie HttpOnly (backend)
- Catégorie : Sécurité
- Priorité : P1
- Dépend de : T24
- Description : ajouter `POST /api/auth/refresh` et `POST /api/auth/logout`. Le refresh token (aléatoire, haché en base, rotation à chaque usage, détection de réutilisation) est posé en cookie `HttpOnly; Secure; SameSite=Strict; Path=/api/auth`. CORS `credentials: true` restreint aux origines autorisées ; protection CSRF via `SameSite` + vérification de l'en-tête `Origin`.
- Critères d'acceptation :
  - Login → access token dans le corps + cookie refresh.
  - `/refresh` avec cookie valide → nouveau couple ; réutilisation d'un ancien refresh → 401 et révocation de la famille.
  - `/logout` invalide le refresh.
  - Origine non autorisée → 403.
- Vérification : tests d'intégration `refresh.integration.test.js`.

### T26 : Frontend : session par refresh silencieux
- Catégorie : Sécurité
- Priorité : P1
- Dépend de : T25
- Description : `frontend/src/api/axios.js` et `context/AuthContext.jsx` stockent le JWT dans `localStorage`. Garder l'access token en mémoire, appeler `/auth/refresh` au démarrage et sur 401 (une seule requête de refresh concurrente), `withCredentials` sur les appels d'auth, logout via l'API.
- Critères d'acceptation :
  - Aucun token dans `localStorage`.
  - Recharger la page conserve la session.
  - Un 401 déclenche un refresh unique puis rejoue la requête ; échec → redirection `/login`.
- Vérification : tests `axios.test.js` et `AuthContext.test.jsx` ; `npm test && npm run lint && npm run build`.

### T27 : Encadrer les filtres publics du catalogue
- Catégorie : Sécurité
- Priorité : P2
- Dépend de : aucune
- Description : `GET /api/vehicles` accepte `status=retired` et des valeurs arbitraires pour `category`/`status` (`backend/controllers/vehicleController.js`). Ajouter des validateurs de query (listes blanches, pas de `retired` en public, `from`/`to` ISO8601).
- Critères d'acceptation :
  - `?status=retired` → 400 ; `?category=Inconnue` → 400.
  - Les filtres valides fonctionnent comme avant.
- Vérification : tests dans `backend/test/vehicleSearch.test.js`.

---

## C. Cœur métier : réservations et flotte

### T28 : Centraliser la logique de tarification et de conflit
- Catégorie : Qualité
- Priorité : P1
- Dépend de : aucune
- Description : `findConflict`, `buildPricing`, `statusText` et `TAX_RATE` sont dupliqués entre `controllers/bookingController.js` et `services/bookingService.js`. Les déplacer avec `parseDates` dans `services/bookingService.js` (ou `services/pricing.js`) et les importer partout. Aucun changement de comportement.
- Critères d'acceptation :
  - Une seule définition de chaque fonction.
  - Tous les tests existants passent sans modification de leurs assertions.
- Vérification : `npm test` + intégration ; `grep -rn "const findConflict" backend --include=*.js --exclude-dir=node_modules` → une occurrence.

### T29 : Les demandes expirées ne bloquent plus les dates
- Catégorie : Fonctionnel
- Priorité : P0
- Dépend de : T28
- Description : une demande `pending_payment` expirée (`expiresAt` < maintenant) ne peut plus être confirmée mais bloque toujours le véhicule (`findConflict`, `getVehicleAvailability`, calcul `available` de `getVehicles`). Ajouter un filtre partagé « réservation bloquante » excluant les demandes expirées et l'utiliser partout.
- Critères d'acceptation :
  - Demande expirée → `quote` et `create` sur les mêmes dates réussissent.
  - Les dates n'apparaissent plus dans `/vehicles/:id/availability`.
  - Une demande non expirée bloque toujours.
- Vérification : tests `bookingRules.test.js`, `vehicleAvailability.test.js` + cas d'intégration.

### T30 : Annulation automatique des demandes expirées
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T29
- Description : aucune tâche ne nettoie les demandes expirées. Ajouter `services/expireBookings.js` (passe en `cancelled`, `cancellationReason: 'expired'`) exécuté périodiquement par `server.js` (intervalle configurable, désactivable, sûr en multi-instances grâce à une mise à jour conditionnelle sur le statut).
- Critères d'acceptation :
  - Une demande expirée devient `cancelled` au passage suivant ; les autres statuts ne sont pas touchés.
  - Deux exécutions concurrentes ne produisent pas d'erreur.
- Vérification : test d'intégration `expireBookings.integration.test.js`.

### T31 : Stocker l'agence responsable sur la réservation
- Catégorie : Fonctionnel
- Priorité : P0
- Dépend de : T10, T28
- Description : la visibilité d'un manager dépend de `pickupBranch`/`returnBranch` (optionnels) alors que son droit d'agir dépend de `vehicle.branch` : des réservations sont invisibles mais modifiables. Ajouter `branch` (requis, indexé) dans `models/booking.js`, le renseigner à la création avec l'agence du véhicule, et une migration qui le renseigne pour l'existant.
- Critères d'acceptation :
  - Toute nouvelle réservation a `branch` = agence du véhicule.
  - Après migration, aucune réservation sans `branch` (sauf véhicule sans agence, signalé par la migration).
- Vérification : tests unitaires + `npm run test:integration`.

### T32 : Unifier le périmètre agence des réservations
- Catégorie : Sécurité
- Priorité : P0
- Dépend de : T31
- Description : utiliser `booking.branch` dans `bookingAgentController.getAgentBookings` (liste et filtre `branchId`) et dans `updateBookingStatus`. Ajouter l'index `{ branch: 1, status: 1, startAt: 1 }`.
- Critères d'acceptation :
  - Une réservation sans agence de retrait sur un véhicule de Paris est visible et modifiable par le manager de Paris, ni visible ni modifiable par celui de Lyon.
- Vérification : test d'intégration dans `authorization.integration.test.js`.

### T33 : Agence de retrait par défaut et cohérente (backend)
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T31
- Description : `pickupBranch`/`returnBranch` sont optionnels et non contrôlés par rapport au véhicule (`services/bookingService.js`). Par défaut = agence du véhicule ; refuser une agence de retrait différente (pas d'aller simple tant qu'il n'est pas défini comme service).
- Critères d'acceptation :
  - Création sans agence → `pickupBranch` et `returnBranch` = agence du véhicule.
  - Agence de retrait différente → 400 avec un code explicite.
- Vérification : tests `bookingRules.test.js` + intégration.

### T34 : Agence de retrait pré-sélectionnée (frontend)
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T33
- Description : `frontend/src/pages/public/VehicleDetailPage.jsx` laisse l'agence vide. Pré-sélectionner l'agence du véhicule et l'afficher en lecture seule.
- Critères d'acceptation :
  - La réservation envoie l'agence du véhicule sans action de l'utilisateur.
- Vérification : test dans `VehicleDetailPage.test.jsx` ; `npm test && npm run lint`.

### T35 : Supprimer les statuts manuels `reserved`/`rented` (backend)
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T10, T28
- Description : un véhicule `rented` est refusé à toutes les dates, même dans 6 mois, et ces statuts ne sont jamais synchronisés avec les réservations. Limiter `status` à `available | maintenance | retired` (modèle, validateurs, `updateVehicleStatus`, analytics), la disponibilité étant calculée par les réservations. Migration `reserved`/`rented` → `available`.
- Critères d'acceptation :
  - `PATCH /api/vehicles/:id/status` avec `rented` → 400.
  - Après migration, plus aucun véhicule `reserved`/`rented`.
  - Un véhicule loué aujourd'hui reste réservable sur des dates libres futures.
- Vérification : tests `vehicleRules.test.js`, `bookingRules.test.js` + intégration.

### T36 : Aligner les statuts de véhicule dans l'interface
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T35
- Description : retirer `reserved`/`rented` des listes et badges (`frontend/src/pages/admin/VehiclesForm.jsx`, `VehiclesList.jsx`, pages publiques, locales).
- Critères d'acceptation :
  - Aucune option `reserved`/`rented` dans l'interface ; clés i18n inutilisées supprimées des trois langues.
- Vérification : `npm test && npm run lint && npm run build` ; `grep -rn "rented" frontend/src` → aucun résultat fonctionnel.

### T37 : Arrêter de simuler le paiement (backend)
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : aucune
- Description : `updateBookingStatus` passe `paymentStatus` à `authorized`/`paid`/`refunded` sans paiement réel (`bookingController.js:148-158`), ce qui est trompeur pour le client. Ne plus modifier `paymentStatus` lors des transitions ; ajouter `POST /api/agent/bookings/:id/payment` (staff, dans le périmètre) pour enregistrer un paiement reçu en agence (montant, moyen, date, auteur).
- Critères d'acceptation :
  - Confirmer/activer/annuler ne change pas `paymentStatus`.
  - L'enregistrement d'un paiement met `paymentStatus: 'paid'` et trace l'auteur ; un montant différent du total → 400.
- Vérification : tests unitaires + intégration.

### T38 : Paiement en agence dans l'interface
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T37
- Description : afficher « Paiement à l'agence lors du retrait » côté client (fiche véhicule, détail réservation) et un bouton « Enregistrer le paiement » côté staff (`BookingsList.jsx`).
- Critères d'acceptation :
  - Le client ne voit jamais « payé »/« remboursé » sans paiement enregistré.
  - Le staff peut enregistrer un paiement ; le statut se met à jour.
- Vérification : tests composants ; `npm test && npm run lint && npm run build`.

### T39 : Fuseau horaire métier et règle de calcul des jours
- Catégorie : Fonctionnel
- Priorité : P2
- Dépend de : T28
- Description : « aujourd'hui » est calculé dans le fuseau du serveur (`parseDates`) et le calendrier dans celui du navigateur ; la règle `Math.ceil` (toute heure entamée = un jour) n'est pas affichée. Ajouter `BUSINESS_TIMEZONE` (validé par `validateEnv`), l'utiliser dans `parseDates`, et exposer la règle dans le devis.
- Critères d'acceptation :
  - Une réservation commençant aujourd'hui (fuseau métier) est acceptée quel que soit le fuseau du serveur.
  - La réponse du devis contient la règle de facturation.
- Vérification : tests `bookingQuote.test.js` avec `TZ` différent.

### T40 : Libérer l'immatriculation d'un véhicule supprimé
- Catégorie : Fonctionnel
- Priorité : P2
- Dépend de : T10
- Description : l'index unique global sur `registrationNumber`/`vin` empêche de recréer un véhicule supprimé (soft delete). Index uniques partiels `{ isDeleted: false }` + migration de remplacement d'index.
- Critères d'acceptation :
  - Créer un véhicule avec l'immatriculation d'un véhicule supprimé → 201.
  - Doublon avec un véhicule actif → 409.
- Vérification : test d'intégration.

---

## D. Console d'administration

### T41 : Endpoints de lecture admin des véhicules
- Catégorie : Fonctionnel
- Priorité : P0
- Dépend de : aucune
- Description : l'admin utilise l'API publique qui masque immatriculation/VIN et exclut les véhicules `retired` (impossible à éditer ou restaurer). Ajouter `GET /api/admin/vehicles` (pagination, filtres statut incluant `retired`, recherche, agence) et `GET /api/admin/vehicles/:id`, tous champs, limités au périmètre du manager (`routes/vehicleAdminRoute.js`, `controllers/vehicleAdminController.js`).
- Critères d'acceptation :
  - Admin : voit `registrationNumber`, `vin`, véhicules `retired`.
  - Manager : uniquement ses agences ; hors périmètre → 404.
  - Anonyme → 401 ; client → 403.
- Vérification : tests `vehicleAdmin.test.js` + intégration.

### T42 : Brancher la console véhicules sur les endpoints admin
- Catégorie : Fonctionnel
- Priorité : P0
- Dépend de : T41
- Description : `frontend/src/pages/admin/VehiclesList.jsx` et `VehiclesForm.jsx` utilisent `/vehicles` public : immatriculation vide, champ requis vide en édition, véhicules retirés invisibles. Utiliser les nouveaux endpoints, ajouter le filtre de statut (dont « retiré ») et la réactivation.
- Critères d'acceptation :
  - L'édition s'ouvre pré-remplie (immatriculation, VIN) et s'enregistre sans ressaisie.
  - Un véhicule retiré est visible via le filtre et peut être remis disponible.
- Vérification : nouveaux tests `VehiclesForm.test.jsx`, `VehiclesList.test.jsx` ; `npm test && npm run lint`.

### T43 : Saisir les tarifs en euros
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T42
- Description : `VehiclesForm.jsx` fait saisir `dailyRateCents` (150 = 1,50 €). Saisie en unités monétaires (décimales), conversion en centimes à l'envoi et à l'affichage ; idem coûts.
- Critères d'acceptation :
  - Saisir « 89,90 » envoie `8990`.
  - Un véhicule à `8990` s'affiche « 89,90 ».
- Vérification : tests `VehiclesForm.test.jsx` ; `npm test`.

### T44 : Réparer le calendrier admin (chargement infini)
- Catégorie : Fonctionnel
- Priorité : P0
- Dépend de : aucune
- Description : `frontend/src/pages/admin/CalendarPage.jsx:93` affiche un spinner tant que `loading` est vrai ; le chargement n'est déclenché que par `datesSet` de FullCalendar, jamais monté. Garder le calendrier toujours monté et afficher l'indicateur par-dessus.
- Critères d'acceptation :
  - La page affiche le calendrier et charge les réservations du mois.
  - La navigation entre les mois conserve le mois affiché.
- Vérification : nouveau test `CalendarPage.test.jsx` ; `npm test && npm run lint`.

### T45 : Endpoint calendrier borné et léger
- Catégorie : Performance
- Priorité : P2
- Dépend de : T32
- Description : le calendrier récupère toutes les pages de réservations. Ajouter `GET /api/agent/bookings/calendar?from&to` (période max 62 jours, champs minimaux, périmètre agence) et l'utiliser dans `CalendarPage.jsx`.
- Critères d'acceptation :
  - Une requête par changement de période.
  - Période > 62 jours → 400.
- Vérification : tests backend + `CalendarPage.test.jsx`.

### T46 : Pagination de la liste des réservations
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : aucune
- Description : `frontend/src/pages/admin/BookingsList.jsx` gère l'état de pagination sans contrôle visible : seules les 10 premières réservations sont accessibles. Ajouter un composant `Pagination` réutilisable.
- Critères d'acceptation :
  - Boutons précédent/suivant et indication « page x / y » ; changer de filtre revient à la page 1.
- Vérification : test `BookingsList.test.jsx` ; `npm test && npm run lint`.

### T47 : Ne proposer que les transitions de statut autorisées
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : aucune
- Description : `BookingsList.jsx:171` propose tous les statuts, sans confirmation, avec un `<select>` non contrôlé. Proposer seulement les transitions de la machine d'état (copie partagée ou exposée par l'API), confirmation pour annulation/no-show, mise à jour de la ligne après succès.
- Critères d'acceptation :
  - Une réservation `completed` n'offre aucune action ; `pending_payment` offre seulement confirmer/annuler.
  - L'annulation demande une confirmation.
- Vérification : test `BookingsList.test.jsx`.

### T48 : Détail d'une réservation et recherche pour le staff (backend)
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T32
- Description : aucun endpoint de détail staff (coordonnées client, notes, historique) ; la recherche ne porte que sur `notes`. Ajouter `GET /api/agent/bookings/:id` (périmètre agence) et étendre `search` au nom/email du client et à l'identifiant de réservation.
- Critères d'acceptation :
  - Détail hors périmètre → 404.
  - La recherche par email client et par fin d'identifiant renvoie la réservation.
- Vérification : tests `bookingAgent.test.js` + intégration.

### T49 : Page de détail de réservation pour le staff
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T48, T47
- Description : nouvelle page `frontend/src/pages/admin/BookingDetail.jsx` (route `/admin/bookings/:id`) : client, véhicule, dates, agences, montant, statut, actions autorisées ; lien depuis `BookingsList`.
- Critères d'acceptation :
  - La page affiche les informations et permet les transitions autorisées.
- Vérification : test composant ; `npm test && npm run lint && npm run build`.

### T50 : État des lieux de départ et de retour (backend)
- Catégorie : Fonctionnel
- Priorité : P2
- Dépend de : T48
- Description : les champs `checkIn`/`checkOut` du modèle de réservation n'ont ni API ni interface. Ajouter `POST /api/agent/bookings/:id/check-in` et `/check-out` (kilométrage, carburant, dommages), liés aux transitions `active`/`completed`, avec validation (kilométrage de retour ≥ départ).
- Critères d'acceptation :
  - Check-in sur réservation `confirmed` → statut `active` + données enregistrées.
  - Check-out → `completed`, kilométrage du véhicule mis à jour.
  - Kilométrage incohérent → 400.
- Vérification : tests unitaires + intégration.

### T51 : État des lieux dans la page de détail staff
- Catégorie : Fonctionnel
- Priorité : P2
- Dépend de : T50, T49
- Description : formulaires de check-in/check-out dans `BookingDetail.jsx`.
- Critères d'acceptation :
  - Le staff peut saisir les deux états des lieux ; erreurs de validation affichées.
- Vérification : tests composants ; `npm test && npm run lint`.

### T52 : Listes de filtres limitées au périmètre du manager
- Catégorie : Fonctionnel
- Priorité : P2
- Dépend de : T13
- Description : les listes d'agences/véhicules des filtres (`BookingsList.jsx`, `CalendarPage.jsx`, `VehiclesForm.jsx`) proposent tout le réseau ; un manager obtient « Branch outside your scope ». Filtrer par `user.branchIds`.
- Critères d'acceptation :
  - Un manager ne voit que ses agences dans les listes déroulantes.
- Vérification : tests composants ; `npm test`.

### T53 : Activer/désactiver une agence (backend)
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T12
- Description : `updateBranch` ignore `isActive` et la suppression est bloquée dès qu'une réservation historique existe : impossible de fermer une agence. Accepter `isActive` (admin uniquement), refuser les nouvelles réservations sur les véhicules d'une agence inactive.
- Critères d'acceptation :
  - `PATCH { isActive: false }` par un admin → agence inactive ; par un manager → 403.
  - Réservation d'un véhicule d'une agence inactive → 409.
- Vérification : tests `branchRules.test.js`, `bookingRules.test.js`.

### T54 : Gestion complète des agences dans la console
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T53, T13, T11
- Description : `BranchesList.jsx` envoie `search` (non supporté, l'API attend `city`), affiche la suppression aux managers (403) ; `BranchesForm.jsx` n'a ni email, ni pays, ni statut actif. Corriger.
- Critères d'acceptation :
  - La recherche par ville filtre la liste.
  - Email, pays et statut actif éditables (statut : admin seulement).
  - Bouton supprimer masqué pour un manager ; agences inactives visibles avec un badge.
- Vérification : tests `BranchesList.test.jsx`, `BranchesForm.test.jsx`.

### T55 : Affecter des agences à un manager et réactiver un compte
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T14, T15, T16
- Description : `UsersList.jsx` ne permet que de changer le rôle : un manager créé depuis l'interface n'a aucune agence ; « Supprimer » désactive sans possibilité de réactiver. Ajouter la sélection d'agences et un bouton Réactiver.
- Critères d'acceptation :
  - Passer un compte en `agency_manager` exige au moins une agence.
  - Un compte désactivé peut être réactivé.
- Vérification : tests `UsersList.test.jsx` ; `npm test && npm run lint`.

### T56 : Analytics justes et calculés en base
- Catégorie : Performance
- Priorité : P1
- Dépend de : aucune
- Description : `controllers/analyticsController.js` charge toutes les réservations en mémoire, compte en chiffre d'affaires des réservations confirmées non payées, compte le montant entier d'une réservation à cheval sur la période, trie la rentabilité page par page, et accepte des périodes arbitraires (`99999m`). Passer à des pipelines d'agrégation, CA = réservations `completed` (au prorata des jours dans la période), tri global, période max 365 jours.
- Critères d'acceptation :
  - Une réservation à moitié dans la période compte pour 50 % de son montant.
  - Les réservations `confirmed` ne comptent pas dans le CA.
  - Rentabilité triée globalement ; `range=999d` → 400.
- Vérification : tests `analytics.test.js` + test d'intégration avec jeu de données connu.

### T57 : Analytics accessibles au manager dans son périmètre
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T56, T32
- Description : `routes/analyticsRoute.js` réserve tout à l'admin : le tableau de bord du manager affiche « 0 € » silencieusement et des compteurs de flotte du réseau entier. Ouvrir aux managers en filtrant par leurs agences.
- Critères d'acceptation :
  - Manager → 200 avec chiffres limités à ses agences.
  - Client → 403.
- Vérification : tests `analytics.test.js` + intégration.

### T58 : Tableau de bord et page Analytics
- Catégorie : Fonctionnel
- Priorité : P2
- Dépend de : T57
- Description : `AnalyticsPage.jsx` a une période fixe de 90 jours, pas de rentabilité ; `DashboardHome.jsx` masque les 403. Ajouter un sélecteur de période, le tableau de rentabilité paginé, et un état d'erreur explicite.
- Critères d'acceptation :
  - Changer la période recharge les chiffres.
  - Le tableau de rentabilité s'affiche et se pagine.
- Vérification : tests composants ; `npm test && npm run build`.

### T59 : Tableaux admin compatibles RTL
- Catégorie : Qualité
- Priorité : P2
- Dépend de : aucune
- Description : `text-left`/`text-right` en dur dans `frontend/src/pages/admin/*` : tableaux mal alignés en arabe. Remplacer par `text-start`/`text-end` (et `ps/pe`, `ms/me`).
- Critères d'acceptation :
  - `grep -rn "text-left\|text-right" frontend/src/pages/admin` → aucun résultat.
- Vérification : grep + `npm run lint && npm run build`.

---

## E. Comptes et notifications

### T60 : Service d'envoi d'emails
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : aucune
- Description : aucun envoi d'email (l'invitation dépend d'un webhook optionnel). Créer `backend/services/mailer.js` (nodemailer SMTP configuré par `SMTP_*`, transport de développement qui journalise sans contenu sensible), gabarits FR/EN/AR, variables validées par `validateEnv` (obligatoires en production).
- Critères d'acceptation :
  - `sendMail` utilise SMTP si configuré, sinon le transport de développement (refusé en production).
  - Les tokens ne figurent jamais dans les logs.
- Vérification : tests unitaires avec transport `jsonTransport`.

### T61 : Invitations fiables
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T60
- Description : `inviteUser` crée l'utilisateur, puis renvoie 500 si le webhook échoue (l'utilisateur existe, nouvelle invitation impossible) ; sans webhook l'invité reste bloqué. Envoyer via `mailer`, lien `${CLIENT_PRODUCTION_DOMAIN}/accept-invitation?token=…`, ajouter `POST /api/admin/users/:id/resend-invitation`, ne plus créer de mot de passe temporaire inutile.
- Critères d'acceptation :
  - Échec d'envoi → l'invitation reste renvoyable (pas de 500 orphelin).
  - Renvoyer invalide l'ancien token.
- Vérification : tests `userAdmin.test.js` + intégration.

### T62 : Inviter un utilisateur depuis la console
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T61, T55
- Description : bouton « Inviter » et modale (nom, email, rôle, agences) dans `UsersList.jsx`, plus « Renvoyer l'invitation » pour les comptes en attente.
- Critères d'acceptation :
  - L'invitation crée un compte en attente visible dans la liste.
  - Un manager ne peut inviter que des clients sur ses agences.
- Vérification : tests `UsersList.test.jsx`.

### T63 : Page d'acceptation d'invitation
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T61
- Description : `POST /api/users/accept-invitation` existe mais aucune page. Créer `frontend/src/pages/AcceptInvitationPage.jsx` (route `/accept-invitation`), saisie du mot de passe avec règles affichées, connexion automatique.
- Critères d'acceptation :
  - Token valide → compte activé et connecté ; token invalide/expiré → message traduit.
- Vérification : test composant ; `npm test && npm run lint`.

### T64 : Mot de passe oublié (backend)
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T60, T24
- Description : aucun moyen de récupérer un compte. Ajouter `POST /api/users/forgot-password` (réponse identique que l'email existe ou non, rate-limitée) et `POST /api/users/reset-password` (token haché, usage unique, 1 h, incrémente `tokenVersion`).
- Critères d'acceptation :
  - Même réponse 200 pour un email connu ou inconnu.
  - Token réutilisé ou expiré → 400 ; après réinitialisation, les anciens JWT → 401.
- Vérification : tests d'intégration `passwordReset.integration.test.js`.

### T65 : Mot de passe oublié (frontend)
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T64
- Description : pages `/forgot-password` et `/reset-password`, lien depuis `LoginPage.jsx`, traductions FR/EN/AR.
- Critères d'acceptation :
  - Parcours complet utilisable ; messages traduits.
- Vérification : tests composants ; `npm test && npm run lint`.

### T66 : Gestion du compte (backend)
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T24
- Description : pas de modification de profil. Ajouter le champ `phone` au modèle, `PATCH /api/users/me` (nom, téléphone) et `POST /api/users/me/password` (ancien mot de passe requis, incrémente `tokenVersion`). Accepter `phone` à l'inscription.
- Critères d'acceptation :
  - Mise à jour du profil persistée ; champs non autorisés (rôle, email) ignorés.
  - Mauvais ancien mot de passe → 400 ; succès → anciens tokens révoqués.
- Vérification : tests d'intégration auth.

### T67 : Page « Mon compte » et téléphone à l'inscription
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T66
- Description : page `/account` (profil, mot de passe) ; `RegisterPage.jsx` demande le téléphone sans l'envoyer : l'envoyer.
- Critères d'acceptation :
  - Le téléphone saisi à l'inscription est enregistré.
  - Profil et mot de passe modifiables depuis `/account`.
- Vérification : tests composants ; `npm test && npm run lint && npm run build`.

### T68 : Notifications email des réservations
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T60, T32
- Description : le client n'est jamais informé de l'acceptation ou du refus de sa demande. Emails à la création, confirmation, annulation (client) et à la création (agence concernée). Envoi après commit, jamais bloquant pour la réponse HTTP, échec journalisé.
- Critères d'acceptation :
  - Chaque transition concernée déclenche un email (vérifié avec le transport de test).
  - Un échec SMTP ne fait pas échouer la requête.
- Vérification : tests unitaires + intégration.

### T69 : Vérification de l'email à l'inscription
- Catégorie : Sécurité
- Priorité : P2
- Dépend de : T60
- Description : les comptes ne sont jamais vérifiés. Ajouter `emailVerifiedAt`, envoi d'un lien à l'inscription, endpoint de vérification ; réservation interdite tant que l'email n'est pas vérifié (configurable).
- Critères d'acceptation :
  - Compte non vérifié → création de réservation 403 avec code dédié.
  - Le lien vérifie le compte une seule fois.
- Vérification : tests d'intégration.

### T70 : Désactivation d'un client et réservations futures
- Catégorie : Fonctionnel
- Priorité : P2
- Dépend de : T15
- Description : désactiver un compte laisse ses réservations futures actives. À la désactivation, annuler les demandes `pending_payment` futures et signaler les réservations `confirmed` au staff.
- Critères d'acceptation :
  - Les demandes en attente futures passent en `cancelled` (raison « account_disabled »).
- Vérification : tests `userAdmin.test.js`.

---

## F. Parcours client (frontend)

### T71 : Corriger les liens de retour vers la liste des réservations
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : aucune
- Description : `frontend/src/pages/user/BookingDetailPage.jsx:86,178` pointent vers `/bookings` (404). Utiliser `/my-bookings` ; supprimer la route doublon `/bookings/:id` dans `App.jsx` ou la rediriger.
- Critères d'acceptation :
  - Les liens de retour mènent à `/my-bookings`.
- Vérification : test dans `BookingDetailPage.test.jsx`.

### T72 : Recherche de l'accueil par agence
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : aucune
- Description : `frontend/src/pages/HomePage.jsx` envoie un texte libre comme `branch` ; l'API attend un ObjectId et l'ignore. Remplacer par une liste des agences actives chargée depuis l'API.
- Critères d'acceptation :
  - Choisir « Lyon » ouvre le catalogue filtré sur les véhicules de Lyon.
- Vérification : test `HomePage.test.jsx`.

### T73 : Dates dans le catalogue et transmission à la fiche véhicule
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : aucune
- Description : `VehiclesPage.jsx` n'a pas de champs de dates (uniquement l'URL) et ne transmet pas les dates à la fiche. Ajouter les champs (validation : pas de date passée, fin > début) et passer `from`/`to` au lien de chaque véhicule ; `VehicleDetailPage.jsx` les pré-remplit.
- Critères d'acceptation :
  - Modifier les dates recharge la disponibilité.
  - La fiche s'ouvre avec les dates choisies et le devis calculé.
- Vérification : tests `VehiclesPage.test.jsx`, `VehicleDetailPage.test.jsx`.

### T74 : Retirer l'immatriculation de la fiche publique
- Catégorie : Fonctionnel
- Priorité : P2
- Dépend de : aucune
- Description : `VehicleDetailPage.jsx:387` affiche une case « immatriculation » toujours vide (champ masqué par l'API).
- Critères d'acceptation :
  - La case n'est plus affichée.
- Vérification : test `VehicleDetailPage.test.jsx`.

### T75 : Accueil sans données factices
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : aucune
- Description : `HomePage.jsx` affiche une flotte codée en dur (« GT3 350€ »), des témoignages inventés, une newsletter sans action et des liens sociaux génériques. Charger les véhicules mis en avant depuis l'API, supprimer témoignages et newsletter, liens sociaux configurables (`VITE_SOCIAL_*`) masqués s'ils sont absents.
- Critères d'acceptation :
  - Aucun prix ni véhicule codé en dur dans `HomePage.jsx`.
  - État vide propre si aucun véhicule.
- Vérification : test `HomePage.test.jsx` ; `grep -n "350€" frontend/src -r` → aucun résultat.

### T76 : Pages légales distinctes et sans données fictives
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : aucune
- Description : `LegalPage.jsx` sert le même texte pour `/legal`, `/about`, `/contact`, `/faq` avec un SIRET factice. Créer des pages distinctes (mentions légales, confidentialité, CGV, contact, FAQ) dont les informations société proviennent de la configuration (`VITE_COMPANY_*`) ; afficher un avertissement de build si elles manquent. Le texte juridique définitif doit être fourni par le propriétaire du projet.
- Critères d'acceptation :
  - Chaque route a son contenu ; aucun identifiant fictif dans le code.
  - Build de production sans `VITE_COMPANY_*` → échec explicite.
- Vérification : tests composants ; `npm run build` avec et sans variables.

### T77 : Modale d'annulation de réservation
- Catégorie : Qualité
- Priorité : P2
- Dépend de : aucune
- Description : l'annulation utilise `window.prompt` (`BookingsPage.jsx:61`, `BookingDetailPage.jsx:57`). Créer un composant `ConfirmDialog` accessible (focus, Échap) avec motif optionnel.
- Critères d'acceptation :
  - Plus aucun `window.prompt` dans `frontend/src`.
- Vérification : tests composants ; grep.

### T78 : Codes d'erreur stables dans l'API
- Catégorie : Qualité
- Priorité : P1
- Dépend de : aucune
- Description : les erreurs sont des phrases anglaises affichées telles quelles aux utilisateurs FR/AR. Ajouter un champ `code` (ex. `VEHICLE_ALREADY_BOOKED`, `INVALID_CREDENTIALS`) à toutes les réponses d'erreur (`utils/apiResponse.js` + contrôleurs) et un catalogue `utils/errorCodes.js`.
- Critères d'acceptation :
  - Toute réponse 4xx contient un `code` présent dans le catalogue.
- Vérification : test qui parcourt les réponses d'erreur des tests existants + `npm test`.

### T79 : Messages d'erreur et toasts traduits
- Catégorie : Fonctionnel
- Priorité : P1
- Dépend de : T78
- Description : `utils/apiError.js` affiche le message brut ; `AuthContext.jsx` contient des toasts en français codés en dur. Traduire via `errors.<code>` dans les trois langues, repli générique.
- Critères d'acceptation :
  - En arabe, un conflit de dates affiche le message arabe.
  - Aucune chaîne utilisateur codée en dur dans `AuthContext.jsx`.
- Vérification : tests `apiError.test.js` ; script de vérification des clés i18n.

### T80 : Règles de mot de passe visibles à l'inscription
- Catégorie : Qualité
- Priorité : P2
- Dépend de : aucune
- Description : `RegisterPage.jsx` n'indique pas les exigences (majuscule, minuscule, chiffre, 6-50) avant l'envoi. Afficher les règles et valider côté client avec les mêmes contraintes.
- Critères d'acceptation :
  - Un mot de passe non conforme est signalé avant l'envoi.
- Vérification : test `RegisterPage.test.jsx`.

### T81 : Boutons de connexion sociale selon la configuration
- Catégorie : Fonctionnel
- Priorité : P2
- Dépend de : aucune
- Description : le bouton Google s'affiche même sans configuration OAuth ; Facebook est implémenté côté serveur sans bouton. Ajouter `GET /api/auth/providers` et n'afficher que les fournisseurs configurés.
- Critères d'acceptation :
  - Sans `GOOGLE_CLIENT_ID`, aucun bouton Google ; avec Facebook configuré, bouton Facebook présent.
- Vérification : tests backend + `LoginPage.test.jsx`.

### T82 : Expiration du devis gérée dans l'interface
- Catégorie : Qualité
- Priorité : P2
- Dépend de : aucune
- Description : `VehicleDetailPage.jsx:511` considère le devis expiré après 10 min sans le signaler. Recalculer automatiquement ou afficher un état « devis expiré, actualiser ».
- Critères d'acceptation :
  - Après 10 min (timer simulé), le devis est recalculé ou l'état expiré est affiché.
- Vérification : test avec faux timers.

### T83 : Métadonnées HTML et identité du paquet
- Catégorie : Qualité
- Priorité : P2
- Dépend de : aucune
- Description : `frontend/index.html` : `lang="en"`, favicon `and.png` déclaré en SVG, pas de description ni Open Graph ; `package.json` s'appelle `my-react-project-starter`. Corriger ; nettoyer `frontend/.env.example` (variables inutilisées).
- Critères d'acceptation :
  - Favicon au bon type, `meta description` et `og:*` présents ; nom du paquet `fleetly-web`.
- Vérification : `npm run build` ; inspection de `dist/index.html`.

### T84 : Nettoyage du code mort frontend
- Catégorie : Qualité
- Priorité : P2
- Dépend de : aucune
- Description : `@tanstack/react-query` est installé et initialisé dans `main.jsx` mais jamais utilisé ; motifs `t('key') || 'fallback'` inopérants dans plusieurs fichiers. Supprimer la dépendance (ou l'adopter dans une tâche dédiée) et les replis inutiles.
- Critères d'acceptation :
  - `grep -rn "|| \"" frontend/src | grep "t("` sans résultat ; `react-query` absent de `package.json` et de `main.jsx`.
- Vérification : `npm test && npm run lint && npm run build`.

---

## G. Performance

### T85 : Optimiser les images publiques
- Catégorie : Performance
- Priorité : P2
- Dépend de : aucune
- Description : `frontend/public/cars` (850 Ko de JPEG) sans format moderne ; seulement 2 images en `loading="lazy"`. Convertir en WebP/AVIF avec repli, ajouter `width`/`height`, `loading="lazy"` hors du premier écran, `fetchpriority="high"` sur l'image principale.
- Critères d'acceptation :
  - Poids total des images d'accueil divisé par au moins 2.
  - Pas de décalage de mise en page (dimensions explicites).
- Vérification : `du -sh frontend/public/cars` ; Lighthouse (`npx lighthouse` sur `npm run preview`) avant/après.

### T86 : Compression des réponses de l'API
- Catégorie : Performance
- Priorité : P2
- Dépend de : aucune
- Description : aucune compression HTTP. Ajouter le middleware `compression` (seuil 1 Ko) dans `backend/app.js`, désactivable si le proxy compresse déjà (`HTTP_COMPRESSION=false`).
- Critères d'acceptation :
  - `GET /api/vehicles` avec `Accept-Encoding: gzip` → `Content-Encoding: gzip`.
- Vérification : test supertest.

### T87 : Recherche véhicules indexée
- Catégorie : Performance
- Priorité : P2
- Dépend de : aucune
- Description : la recherche marque/modèle utilise une regex non ancrée (scan complet). Ajouter un index texte ou des champs normalisés indexés avec recherche par préfixe, et un index `{ isDeleted, status, branch, createdAt }` pour le catalogue.
- Critères d'acceptation :
  - `explain()` de la requête catalogue sans `COLLSCAN`.
- Vérification : test d'intégration vérifiant le plan d'exécution.

### T88 : Nettoyer la journalisation HTTP
- Catégorie : Qualité
- Priorité : P2
- Dépend de : T1
- Description : `middlewares/httpLogger.js` exporte un logger console de développement jamais utilisé (`app.js` importe `httpLogger`) ; en production, `utils/logger.js` écrit aussi dans `logs/` alors que la doc indique stdout seulement. Un seul logger HTTP, stdout en production, fichiers en développement.
- Critères d'acceptation :
  - En production, aucun fichier créé dans `backend/logs/`.
  - En développement, les requêtes apparaissent dans la console.
- Vérification : tests unitaires avec `NODE_ENV` simulé.

---

## H. Tests et qualité

### T89 : Lint du backend
- Catégorie : Qualité
- Priorité : P2
- Dépend de : aucune
- Description : `npm run check` ne fait que `node --check` sur deux fichiers. Ajouter ESLint (flat config, `eslint-plugin-n`, `plugin:security`), script `lint`, étape CI.
- Critères d'acceptation :
  - `npm run lint` passe sans erreur ; étape ajoutée dans `ci.yml`.
- Vérification : `cd backend && npm run lint`.

### T90 : Socle de tests end-to-end
- Catégorie : Qualité
- Priorité : P1
- Dépend de : T6
- Description : `docs/ACCEPTANCE.md` exige `npm run e2e` qui n'existe pas. Créer `package.json` racine + `e2e/` Playwright qui démarre MongoDB (replica set), l'API seedée et le frontend, avec un test de fumée (accueil + login).
- Critères d'acceptation :
  - `npm run e2e` depuis la racine lance tout et passe.
- Vérification : `npm run e2e`.

### T91 : E2E parcours client
- Catégorie : Qualité
- Priorité : P1
- Dépend de : T90, T29, T71
- Description : scénario : inscription, recherche, devis, demande de réservation, consultation, annulation.
- Critères d'acceptation :
  - Scénario vert de façon répétable (3 exécutions).
- Vérification : `npm run e2e -- --repeat-each=3 client`.

### T92 : E2E parcours manager
- Catégorie : Qualité
- Priorité : P1
- Dépend de : T90, T32, T47
- Description : scénario : le manager voit la réservation de son agence, la confirme, l'active, la termine ; un manager d'une autre agence ne la voit pas.
- Critères d'acceptation :
  - Scénario vert.
- Vérification : `npm run e2e -- manager`.

### T93 : E2E parcours admin
- Catégorie : Qualité
- Priorité : P1
- Dépend de : T90, T42, T44
- Description : scénario : modifier un véhicule sans ressaisir l'immatriculation, le retirer puis le restaurer, ouvrir le calendrier et naviguer entre deux mois.
- Critères d'acceptation :
  - Scénario vert.
- Vérification : `npm run e2e -- admin`.

---

## I. Production et déploiement

### T94 : Image Docker du backend
- Catégorie : Production
- Priorité : P1
- Dépend de : T2, T5
- Description : aucun Dockerfile. `backend/Dockerfile` multi-étapes (Node 24 alpine, `npm ci --omit=dev`, utilisateur non root, `HEALTHCHECK` sur `/health/live`) + `.dockerignore` (exclut `.env`, `logs`, `node_modules`, tests).
- Critères d'acceptation :
  - `docker build` réussit ; le conteneur tourne en non-root ; aucun `.env` dans l'image.
- Vérification : `docker build -t fleetly-api backend && docker run --rm fleetly-api id -u` ≠ 0 ; `docker run --rm fleetly-api ls -a` sans `.env`.

### T95 : Image Docker du frontend (nginx durci)
- Catégorie : Production
- Priorité : P1
- Dépend de : aucune
- Description : `frontend/Dockerfile` (build Vite puis nginx non root) et `nginx.conf` : repli SPA, gzip/brotli, cache long sur `/assets` et `no-cache` sur `index.html`, en-têtes de sécurité (CSP stricte autorisant l'URL de l'API, HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `frame-ancestors 'none'`).
- Critères d'acceptation :
  - `/admin/vehicles` en accès direct → `index.html`.
  - Les en-têtes de sécurité sont présents ; la console du navigateur ne signale aucune violation CSP sur les parcours principaux.
- Vérification : `docker build` + `curl -I` sur le conteneur.

### T96 : docker-compose de bout en bout
- Catégorie : Production
- Priorité : P1
- Dépend de : T94, T95
- Description : `docker-compose.yml` racine : MongoDB en replica set initialisé automatiquement, volume persistant, API (attend `/ready`), web ; `.env.example` racine.
- Critères d'acceptation :
  - `docker compose up -d` → application utilisable, `/ready` à 200, une réservation aboutit.
- Vérification : `docker compose up -d && curl -fsS localhost:5001/ready`.

### T97 : CI complète
- Catégorie : Production
- Priorité : P2
- Dépend de : T96, T90
- Description : `.github/workflows/ci.yml` : ajouter les e2e (via compose), la construction des images et l'analyse de dépendances, sans fuite de secrets.
- Critères d'acceptation :
  - La CI exécute unit, intégration, e2e, lint, build et audit ; un test e2e cassé fait échouer la CI.
- Vérification : exécution CI sur une branche de test.

### T98 : Suivi des erreurs (Sentry)
- Catégorie : Qualité
- Priorité : P2
- Dépend de : T1
- Description : aucune remontée d'erreurs. Intégrer Sentry côté API et web, activé uniquement si `SENTRY_DSN`/`VITE_SENTRY_DSN` est défini, avec suppression des données personnelles (en-têtes `Authorization`, corps de requête).
- Critères d'acceptation :
  - Sans DSN, aucun appel réseau ; avec DSN, une erreur 500 est remontée sans en-tête `Authorization`.
- Vérification : tests unitaires du filtre `beforeSend`.

### T99 : Sauvegardes et restauration
- Catégorie : Production
- Priorité : P2
- Dépend de : T96
- Description : la stratégie de sauvegarde n'est que théorique. Script `scripts/backup.sh` (`mongodump` compressé, rétention configurable) et `scripts/restore.sh`, procédure de restauration testée.
- Critères d'acceptation :
  - Une sauvegarde restaurée dans une base vide redonne le même nombre de documents par collection.
- Vérification : script de test sur l'environnement compose.

### T100 : Rate limiting partagé entre instances
- Catégorie : Sécurité
- Priorité : P2
- Dépend de : T8, T96
- Description : les compteurs sont en mémoire : inefficaces avec plusieurs instances. Utiliser un store partagé (Redis via `rate-limit-redis`, ou MongoDB) activé par `RATE_LIMIT_STORE_URL`.
- Critères d'acceptation :
  - Deux instances partagent le même compteur.
- Vérification : test d'intégration avec deux applications sur le même store.

### T101 : Documentation alignée avec le code
- Catégorie : Production
- Priorité : P1
- Dépend de : aucune
- Description : `README.md` cite `npm run dev` (inexistant), `_docs/CAR_RENTAL_MIGRATION_PLAN.md` et `landing/` (absents), et lie `ACCEPTANCE.md`/`DEPLOYMENT.md` à la racine alors qu'ils viennent d'être déplacés dans `docs/` (déplacement non commité). Corriger les liens et les commandes, documenter le replica set obligatoire.
- Critères d'acceptation :
  - Chaque lien relatif du README pointe vers un fichier existant ; chaque commande documentée existe dans un `package.json`.
- Vérification : script de vérification des liens (`grep -o '](.*\.md)'` + `test -f`) ; exécution des commandes listées.

### T102 : Procédures de déploiement et de recette finales
- Catégorie : Production
- Priorité : P2
- Dépend de : T96, T99
- Description : mettre à jour `docs/DEPLOYMENT.md` (compose, migrations, rollback testé, rotation des secrets) et `docs/ACCEPTANCE.md` (commandes réelles).
- Critères d'acceptation :
  - Un déploiement de staging suivi pas à pas réussit, retour arrière compris.
- Vérification : exécution de la procédure sur l'environnement compose.
