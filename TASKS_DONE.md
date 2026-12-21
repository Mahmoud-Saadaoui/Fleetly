# Fleetly — Tâches terminées

Format d'entrée :

### T<numéro> : Titre
- Date : AAAA-MM-JJ
- Fichiers modifiés : liste des fichiers
- Résumé : ce qui a été fait
- Vérification : commande(s) exécutée(s) et résultat

---

### T1 : Réparer le logger winston qui n'écrit plus rien
- Date : 2026-12-20
- Fichiers modifiés : `backend/utils/logger.js`, `backend/test/logger.test.js` (nouveau)
- Résumé : `redactFormat` reconstruisait l'objet `info` et perdait les clés symboles de winston (`level`, `message`), donc aucun transport n'écrivait. Le masquage se fait désormais en place sur `info` ; les valeurs imbriquées sont copiées (les métadonnées de l'appelant ne sont pas modifiées). Autres corrections : la comparaison des clés sensibles est maintenant insensible à la casse (`accessToken`, `refreshToken` et `apiKey` n'étaient jamais masqués), les `Error` imbriquées conservent `message` et `stack`, et les références circulaires sont remplacées par `[Circular]` au lieu de faire planter le logger.
- Vérification :
  - `node --test test/logger.test.js` : 6/6 OK. Sur l'ancien `logger.js`, 5 de ces 6 tests échouent (bug reproduit).
  - `cd backend && npm test` : 196 tests, 176 OK, 0 échec, 20 ignorés (intégration).
  - `npm run check` : OK.
  - Intégration (replica set `mongo:7` temporaire, `MONGO_TEST_URI=… npm test`) : 196/196 OK, 0 ignoré.
  - Écriture réelle : `logger.info('T1 file check', { password: 'x' })` ajoute 1 ligne à `logs/combined.log` avec `"password":"[REDACTED]"`.

---

### T2 : Rendre la route `/ready` atteignable
- Date : 2026-12-20
- Fichiers modifiés : `backend/app.js`, `backend/test/health.test.js` (nouveau)
- Résumé : `/ready` était monté après `notFound`, `errorHandler` et `module.exports`, donc toutes les requêtes recevaient 404. La route est maintenant montée juste après `/health`, avant `notFound`. Les tests couvrent `/ready` (200 si MongoDB est connecté ; 503 s'il est déconnecté ou si le ping échoue), la non-régression de `/health/ready` et `/health/live`, et le 404 des routes inconnues.
- Vérification :
  - `node --test test/health.test.js` : 6/6 OK. Sur l'ancien `app.js`, les 3 tests `/ready` échouent.
  - `cd backend && npm test` : 202 tests, 182 OK, 0 échec, 20 ignorés ; `npm run check` OK.
  - Intégration (replica set `mongo:7` temporaire) : 202/202 OK, 0 ignoré.
  - Serveur réel : MongoDB disponible → `/ready` 200, `/health/ready` 200 ; MongoDB arrêté → `/ready` 503, `/health/live` 200.

---

### T3 : Corriger les dépendances vulnérables du backend
- Date : 2026-12-20
- Fichiers modifiés : `backend/package.json`, `backend/package-lock.json`, `backend/models/booking.js`, `backend/controllers/vehicleController.js`, `backend/README.md`, `backend/test/integration/persistence.integration.test.js` (nouveau)
- Résumé :
  - `npm audit fix` a corrigé `follow-redirects` (1.16.3), `qs` (6.16.3) et `semver` (7.8.6).
  - Pour `mongodb`, aucune version de Mongoose 8 n'embarque le pilote corrigé (≥ 7.9). Mongoose est donc passé de 8.24.4 à 9.13.6 (pilote 7.9.1), une montée majeure testée.
  - Adaptations imposées par le guide de migration officiel : le hook `pre('save')` des réservations n'utilise plus `next` (sinon `TypeError: next is not a function` sur tout changement de statut, invisible dans les tests unitaires mockés) ; `{ new: true }` est remplacé par `{ returnDocument: 'after' }` (option dépréciée).
  - Ajout de `engines.node >= 20.19.0` (exigence de Mongoose 9), répercuté dans le README.
  - Nouveaux tests d'intégration sur les chemins qui écrivent réellement en base : transitions de statut, rejet par le hook, annulation client, `findOneAndUpdate`.
  - Bug hors périmètre découvert et consigné comme T103.
- Vérification :
  - `npm audit --audit-level=high` : « found 0 vulnerabilities », code de sortie 0.
  - Nouveaux tests d'intégration sur Mongoose 9 avant l'adaptation du code : 3 échecs sur 4 (`next is not a function`) ; après : 4/4.
  - `npm test` : 206 tests, 182 OK, 0 échec, 24 ignorés (intégration) ; `npm run check` OK ; `npm ci --dry-run` OK.
  - Intégration (replica set `mongo:7` temporaire) : 206/206 OK, 0 ignoré, aucun avertissement de dépréciation.
  - Serveur réel : démarrage OK, `/ready` → `{"status":"ready"}`, `GET /api/vehicles` → 200, aucun avertissement ni erreur dans les logs.

---

### T4 : Corriger les dépendances vulnérables du frontend
- Date : 2026-12-20
- Fichiers modifiés : `frontend/package.json`, `frontend/package-lock.json`, `frontend/src/config/i18n.test.js` (nouveau)
- Résumé :
  - `npm audit fix`, dans les plages semver existantes, a mis à jour `vite` 7.3.8 (critique, apparu depuis l'analyse), `cross-spawn` 7.1.2 (critique), `react-router`/`react-router-dom` 7.18.8 (haute), `follow-redirects` 1.16.3 (haute) et `semver` (modérée).
  - `i18next` (modérée, correctif ≥ 26.3.4) : montée majeure 25.6 → 26.7.2 avec `react-i18next` 16.6.6, compatible (pair requis ≥ 25.10.9). La v27 a été écartée car elle impose `react-i18next` 18 et des changements de comportement inutiles ici.
  - Le changelog officiel de la 26.0.0 liste 5 suppressions (`initImmediate`, `interpolation.format`, `showSupportNotice`, `simplifyPluralSuffix`, polyfill de dev). Aucune n'est utilisée dans le code (vérifié par grep).
  - Ajout d'un test sur la configuration i18n réelle : résolution FR/EN/AR, interpolation sans échappement, `dir()` RTL pour l'arabe, repli vers le français, clé manquante.
- Vérification :
  - `npm audit --audit-level=high` : « found 0 vulnerabilities », code de sortie 0 (aucune vulnérabilité restante, tous niveaux).
  - `npm test` : 11 fichiers, 79/79 tests OK (72 existants + 7 nouveaux).
  - `npm run lint` : code de sortie 0 ; `npm run build` : OK ; `npm ci --dry-run` : lockfile cohérent.
  - Non fait : vérification visuelle dans un navigateur. Les tests rendent les vrais composants avec le routeur et l'i18n, mais ne remplacent pas un essai manuel.

---

### T5 : Exiger un replica set MongoDB au démarrage et supprimer le code mort
- Date : 2026-12-20
- Fichiers modifiés : `backend/config/connect.js`, `backend/services/bookingService.js`, `backend/.env.example`, `backend/test/connect.test.js` (nouveau)
- Résumé :
  - `dbConnect` exécute la commande `hello` après la connexion. Sans `setName` (replica set) ni `msg: 'isdbgrid'` (mongos), il ferme le pool de connexions et lève « MongoDB replica set required (transactions): … », avec la marche à suivre. Fermer le pool est indispensable : sinon `server.js` journalise l'erreur mais le processus ne s'arrête jamais.
  - `createBookingAtomic` : suppression du « fallback » sans transaction (jamais exécuté), de la condition `if (booking)` toujours vraie et d'une double relance d'erreur redondante. Plus rien après le bloc `try/catch/finally`.
  - `.env.example` : `MONGO_URI` d'exemple avec `?replicaSet=rs0`, plus un commentaire. L'ancien exemple pointait vers un standalone, désormais refusé.
  - La même vérification s'applique au script de seed, qui utilise `dbConnect`.
- Vérification :
  - `node --test test/connect.test.js` : 4/4 (standalone refusé, replica set accepté, mongos accepté, erreur de `hello` propagée).
  - Serveur réel sur `mongo:7` standalone : arrêt immédiat, code de sortie 1, message « MongoDB replica set required (transactions) ».
  - Serveur réel sur `mongo:7 --replSet rs0` : « Connected to MongoDB » puis « Server Is Running », toujours actif au bout de 20 s.
  - `npm test` : 210 tests, 186 OK, 0 échec, 24 ignorés ; `npm run check` OK.
  - Intégration (replica set) : 210/210 OK, dont la création, les conflits et la concurrence des réservations.

---

### T6 : Lancer les tests d'intégration en local en une commande
- Date : 2026-12-20
- Fichiers modifiés : `backend/scripts/test-mongo.sh` (nouveau), `backend/package.json`, `backend/README.md`
- Résumé :
  - `scripts/test-mongo.sh <commande>` crée au premier lancement le conteneur `fleetly-test-mongo` (`mongo:7`, replica set `rs0`, publié uniquement sur `127.0.0.1:27018`). Ensuite, il le réutilise s'il tourne et le redémarre s'il est arrêté.
  - Il initialise le replica set une seule fois, attend qu'un primaire soit élu, exporte `MONGO_TEST_URI`, puis exécute la commande (`exec`, donc le code de sortie est propagé).
  - Si `MONGO_TEST_URI` est déjà défini (cas de la CI), Docker n'est pas utilisé. Le port, le nom du conteneur et l'image sont configurables. Le port par défaut est 27018, pour ne pas entrer en conflit avec un `mongod` local.
  - Script npm `test:integration`, documenté dans le README du backend. La CI n'est pas modifiée (elle définit déjà `MONGO_TEST_URI`).
- Vérification :
  - `npm run test:integration` sans conteneur existant : 210 tests, 210 OK, **0 ignoré** (~28 s).
  - Deuxième lancement, conteneur en marche : « reusing running container », 210/210, 0 ignoré.
  - Troisième lancement, conteneur arrêté : « starting existing container », 210/210, 0 ignoré.
  - `MONGO_TEST_URI` prédéfini : la commande reçoit l'URI fournie, sans Docker. Une commande qui sort en 3 donne un code de sortie 3. Sans argument : message d'usage et code 1.
  - `npm test` : 186 OK, 0 échec, 24 ignorés (comportement inchangé) ; `npm run check` OK ; `bash -n` OK. `shellcheck` n'est pas installé, donc non exécuté.

---

### T7 : Durcir `validateEnv`
- Date : 2026-12-20
- Fichiers modifiés : `backend/config/validateEnv.js` (réécrit), `backend/config/environment.js` (nouveau), `backend/.env.example`, `backend/test/validateEnv.test.js` (nouveau)
- Résumé :
  - `NODE_ENV=staging` est accepté et soumis aux mêmes exigences que la production via `isProductionLike()` (nouveau `config/environment.js`).
  - En staging comme en production, `TRUST_PROXY_HOPS` doit être défini explicitement. `0` reste autorisé pour une API exposée sans proxy.
  - Doublons supprimés : `CLIENT_PRODUCTION_DOMAIN` était vérifié deux fois et les contrôles OAuth trois fois. Les fournisseurs OAuth passent désormais par une table unique, et les entiers (dont `BCRYPT_ROUNDS`) par une seule fonction.
  - `validateEnv(env = process.env)` accepte un objet d'environnement, ce qui permet des tests sans modifier `process.env`. Les règles existantes sont conservées (secret JWT ≥ 32 caractères, domaines et origines HTTPS, callbacks OAuth HTTPS en production, bornes des entiers).
  - `.env.example` documente les valeurs de `NODE_ENV` et l'obligation de `TRUST_PROXY_HOPS`.
  - Hors périmètre, consigné en T104 : le reste du code teste encore `NODE_ENV === 'production'` en dur.
- Vérification :
  - `node --test test/validateEnv.test.js` : 15/15, qui couvrent staging accepté, staging soumis aux règles de production, `TRUST_PROXY_HOPS` exigé (absent ou vide refusé, `0` accepté) et toutes les règles préexistantes.
  - `npm test` : 201 OK, 0 échec, 24 ignorés (dont l'ancien test `TRUST_PROXY_HOPS=-1` de `security.test.js`, inchangé et vert) ; `npm run check` OK.
  - `npm run test:integration` : 225/225 OK, 0 ignoré.
  - Serveur réel : staging sans `TRUST_PROXY_HOPS` → arrêt, code 1, « TRUST_PROXY_HOPS is required in production… » ; production sans `TRUST_PROXY_HOPS` → même refus ; staging complet → « Server Is Running in staging Mode », toujours actif au bout de 8 s.

---

### T8 : Rendre le rate limiting utilisable en production
- Date : 2026-12-20
- Fichiers modifiés : `backend/middlewares/rateLimiter.js`, `backend/config/validateEnv.js`, `backend/.env.example`, `docs/DEPLOYMENT.md`, `backend/test/rateLimiter.test.js` (nouveau), `backend/test/validateEnv.test.js`
- Résumé :
  - Les seuils sont configurables : `RATE_LIMIT_API_MAX` (défaut 1000) et `RATE_LIMIT_AUTH_MAX` (défaut 10), par IP et par fenêtre de 15 min. `validateEnv` les contrôle au démarrage (entiers, 1 à 1 000 000 pour l'API, 1 à 1 000 pour l'authentification).
  - Le limiteur d'authentification (login, register, accept-invitation) active `skipSuccessfulRequests` : seules les réponses en erreur (≥ 400) sont comptées.
  - Une fabrique `createRateLimiters(env)` construit les limiteurs. Les instances de l'application sont créées à partir de `process.env`, et les tests utilisent des compteurs neufs.
  - `/health` et `/ready` restent montés hors de `/api`, donc le limiteur ne les voit jamais. Un test le garantit.
- Vérification :
  - Bug reproduit sur l'ancien limiteur : 6 connexions réussies → `200 200 200 200 200 429`.
  - `node --test test/rateLimiter.test.js` : 6/6 OK, qui couvrent 6 connexions réussies sans 429, la 11e erreur consécutive en 429, les succès qui n'entament pas le quota d'échecs, les valeurs par défaut et les surcharges d'environnement (en-tête `RateLimit-Limit`), l'application réelle avec `RATE_LIMIT_API_MAX=3` (4e requête `/api` → 429, puis `/health`, `/health/live`, `/health/ready` et `/ready` toujours servis, sans en-tête de limite).
  - `node --test test/validateEnv.test.js` : 15/15 OK (bornes des nouvelles variables ajoutées).
  - `npm test` : 231 tests, 207 OK, 0 échec, 24 ignorés ; `npm run check` OK.
  - `npm run test:integration` : 231/231 OK, 0 ignoré.

---

### T9 : Sécuriser le script de seed
- Date : 2026-12-20
- Fichiers modifiés : `backend/seed/demo.js`, `backend/test/integration/seed.integration.test.js`, `backend/.env.example`, `backend/README.md`, `docs/DEPLOYMENT.md`
- Résumé :
  - Le script refuse de s'exécuter si `NODE_ENV=production`. Le contrôle a lieu avant la connexion, donc rien n'est écrit. Le mode staging reste autorisé, comme le prévoit `DEPLOYMENT.md`.
  - Le script est idempotent : agences, utilisateurs, véhicules et réservations sont upsertés sur leur clé naturelle (code, email, immatriculation, couple `customer` + `idempotencyKey` `seed-demo-*`). Le `deleteMany` sur `/demo/i` et `/test/i` est supprimé : le seed ne supprime plus rien.
  - Le mot de passe des comptes de démo est lu dans `SEED_PASSWORD`. Il est obligatoire et doit respecter la politique d'inscription (6 à 50 caractères, une majuscule, une minuscule et un chiffre). `demo1234` est donc refusé.
  - Statuts cohérents avec les dates : `confirmed` commence demain, `active` a commencé hier et comporte un check-in, `completed` est entièrement passée avec check-in et check-out. Le prix est calculé à partir du tarif du véhicule.
  - Les réservations sont validées comme documents complets avant l'upsert, car le validateur `endAt > startAt` ne fonctionne pas en mode update. Le script expose `seed()` et n'appelle plus `process.exit` : il déconnecte proprement.
- Vérification :
  - `node --test test/integration/seed.integration.test.js` (replica set) : 8/8 OK. Ils couvrent deux exécutions successives (mêmes comptes, mêmes `_id` de réservation), `contest@example.com` et `tester@demo-company.com` conservés, la production refusée sans écriture, un `SEED_PASSWORD` absent ou non conforme refusé sans écriture, les comptes hachés avec `SEED_PASSWORD`, et la cohérence statut/dates. Sur l'ancien `demo.js`, 7 de ces 8 tests échouent.
  - `npm test` : 237 tests, 207 OK, 0 échec, 30 ignorés ; `npm run check` OK.
  - `npm run test:integration` : 237/237 OK, 0 ignoré.
  - Exécution réelle : `NODE_ENV=production SEED_PASSWORD=DemoPassw0rd node seed/demo.js` → « Seed refused: … NODE_ENV is "production". », code de sortie 1.

---

### T10 : Mettre en place un mécanisme de migrations de données
- Date : 2026-12-20
- Fichiers modifiés : `backend/utils/migrations.js` (nouveau), `backend/migrations/001-drop-legacy-booking-idempotency-index.js` (nouveau), `backend/migrations/002-migrate-legacy-roles.js` (nouveau), `backend/scripts/migrate.js` (nouveau), `backend/package.json`, `backend/models/booking.js` (commentaire), `backend/README.md`, `docs/DEPLOYMENT.md`, `backend/test/migrations.test.js` (nouveau), `backend/test/integration/migrations.integration.test.js` (nouveau) ; supprimés : `backend/scripts/migrate-roles.js`, `backend/scripts/migrate-roles.README.md`
- Résumé :
  - `npm run migrate` se connecte à `MONGO_URI` (via `dbConnect`, replica set exigé), applique dans l'ordre des noms de fichier les migrations de `backend/migrations/` (`NNN-description.js`, export `{ description, up(db) }`) absentes de la collection `migrations`, et enregistre chacune (`_id` = nom du fichier, date, durée). Les migrations reçoivent le `Db` natif : elles ne dépendent pas des modèles Mongoose actuels.
  - Une migration en échec interrompt la série (code de sortie 1) et n'est pas enregistrée ; la suivante exécution reprend à cette migration.
  - Un verrou (`migrations_lock`) refuse deux exécutions simultanées (déploiement multi-instances). Il est libéré même en cas d'échec ; la commande pour retirer un verrou orphelin figure dans le message d'erreur et dans `DEPLOYMENT.md`.
  - 001 : suppression de l'index `customer_1_idempotencyKey_1`, sans erreur si l'index ou la collection est absent. 002 : reprise de `migrate-roles` (rôles historiques → `agency_manager` / `user`), via le driver natif. L'ancien script et son README sont supprimés.
  - `DEPLOYMENT.md` : la procédure mongosh manuelle est remplacée par une section « Data migrations » et une étape `npm run migrate` avant le démarrage du backend.
- Vérification :
  - `node --test test/migrations.test.js` : 4/4 (ordre, fichiers non `.js` ignorés, nom invalide et `up` manquant refusés, ordre des migrations du projet).
  - `test/integration/migrations.integration.test.js` (replica set) : 6/6. Ils couvrent deux `npm run migrate` successifs via le vrai script (le second : « No pending migration », rien d'appliqué, verrou libéré), l'ancien index supprimé et le nouveau conservé, index ou collection absents sans erreur, le mapping des 8 rôles, l'arrêt sur échec sans enregistrement puis la reprise, et le refus quand le verrou est pris.
  - `npm test` : 247 tests, 211 OK, 0 échec, 36 ignorés ; `npm run check` OK.
  - `npm run test:integration` : 247/247 OK, 0 ignoré.
  - Exécution réelle sans `MONGO_URI` : « Migration failed: MONGO_URI is not set », code de sortie 1.

---

### T11 : Échapper la recherche par ville des agences (injection regex / ReDoS)
- Date : 2026-12-21
- Fichiers modifiés : `backend/controllers/branchController.js`, `backend/test/branch.test.js`
- Résumé : `getBranches` passait `req.query.city` brut à `new RegExp` (`?city=(` → 500, `?city=.*` joker, motifs ReDoS possibles). Le terme est désormais pris seulement s'il s'agit d'une chaîne, nettoyé (`trim`), tronqué à 60 caractères et échappé avec `escapeRegex` (`utils/search.js`) avant de construire la regex insensible à la casse. Un tableau (`?city=a&city=b`), un objet ou une valeur vide n'appliquent aucun filtre de ville.
- Vérification :
  - `node --test test/branch.test.js` : 12/12 OK (5 nouveaux tests : `(` → 200 + liste vide, `par` trouve « Paris », `.*` ne matche rien, troncature à 60, valeurs non-chaîne ignorées). Sur l'ancien contrôleur, 4 des 5 nouveaux tests échouent.
  - `cd backend && npm test` : 252 tests, 216 OK, 0 échec, 36 ignorés (intégration) ; `npm run check` OK.
  - `npm run test:integration` : 252/252 OK, 0 ignoré.

---

### T12 : Restreindre la création et la modification des agences
- Date : 2026-12-21
- Fichiers modifiés : `backend/routes/branchRoute.js`, `backend/controllers/branchController.js`, `backend/test/branchRoute.test.js`, `backend/test/integration/authorization.integration.test.js`
- Résumé : `POST /api/branches` n'autorise plus que le rôle `admin` (y compris les comptes hérités `isAdmin: true`). `updateBranch` vérifie le périmètre avant toute lecture : un non-admin reçoit 403 si `:id` n'est pas dans ses `branchIds`, y compris pour un identifiant inexistant (pas de moyen de tester quelles agences existent). Admin : inchangé. Problème découvert : la console propose encore la création et l'édition de toutes les agences aux managers → T105.
- Vérification :
  - `node --test test/branchRoute.test.js` : 10/10 OK (7 nouveaux tests). Sur l'ancien code, 3 échouent (création par un manager, modification hors périmètre, identifiant inconnu).
  - `cd backend && npm test` : 264 tests, 223 OK, 0 échec, 41 ignorés (intégration) ; `npm run check` OK.
  - `npm run test:integration` : 264/264 OK, 0 ignoré (5 nouveaux cas dans `authorization.integration.test.js`).


---

### T13 : Authentification optionnelle sur les routes publiques des agences
- Date : 2026-12-21
- Fichiers modifiés : `backend/middlewares/auth.js`, `backend/middlewares/role.js`, `backend/routes/branchRoute.js`, `backend/controllers/branchController.js`, `backend/test/authOptional.test.js` (nouveau), `backend/test/branchRoute.test.js`, `backend/test/branchRules.test.js`, `backend/test/integration/authorization.integration.test.js`
- Résumé :
  - Nouveau middleware `auth.optional` : si un `Bearer` valide d'un compte actif est présent, renseigne `req.userId` et `req.currentUser` (même forme que `authorize`, rôle effectif compris) ; sinon (pas d'en-tête, schéma ou token invalide, token expiré, `sub` non ObjectId, compte désactivé ou supprimé, erreur base) la requête continue en anonyme. Il ne répond jamais 401.
  - Le calcul du rôle effectif (`isAdmin` hérité → `admin`) est extrait dans `effectiveRole` (`middlewares/role.js`) et partagé par `authorize` et `auth.optional`.
  - `GET /api/branches` utilise `auth.optional` (la route reste publique ; `GET /api/branches/:id` inchangé).
  - `getBranches` avec `includeInactive=true` : admin → toutes les agences ; manager → agences actives + ses agences inactives (`$or` sur `branchIds`) ; client ou anonyme → agences actives seulement.
- Vérification :
  - `node --test test/authOptional.test.js test/branchRoute.test.js test/branchRules.test.js` : 22/22 OK (6 tests du middleware, 3 nouveaux tests de filtre, test de route mis à jour). Sans `auth.optional` sur la route, le test de route échoue.
  - `cd backend && npm test` : 278 tests, 232 OK, 0 échec, 46 ignorés (intégration) ; `npm run check` OK.
  - `npm run test:integration` : 278/278 OK, 0 ignoré (5 nouveaux cas : anonyme, token invalide, admin, manager, admin désactivé).

---

### T14 : Restreindre l'accès d'un `agency_manager` aux utilisateurs
- Date : 2026-12-21
- Fichiers modifiés : `backend/controllers/userAdminController.js`, `backend/test/userAdmin.test.js`, `backend/test/integration/authorization.integration.test.js`
- Résumé : nouveau `userScopeFor(currentUser)` dans le contrôleur. Admin : aucune restriction (inchangé). Manager : ne voit que (a) les clients (`role: user`) ayant une réservation dont l'agence de départ ou de retour est l'une de ses agences (`Booking.distinct('customer', …)`), et (b) les comptes non admin rattachés à l'une de ses agences (lui-même et ses collègues) ; les comptes `isAdmin: true` hérités sont toujours exclus. Un manager sans agence ne voit personne. `listUsers` combine ce périmètre avec les filtres de la requête par `$and` (un filtre `role=admin` ne contourne rien) et le total paginé utilise la même requête. `getUserById` cherche par `_id` + périmètre : un compte hors périmètre répond 404, comme un identifiant inconnu.
- Vérification :
  - `node --test test/userAdmin.test.js` : 18/18 OK (6 nouveaux tests). Sur l'ancien contrôleur, 4 échouent.
  - `cd backend && npm test` : 289 tests, 238 OK, 0 échec, 51 ignorés (intégration) ; `npm run check` OK.
  - `npm run test:integration` : 289/289 OK, 0 ignoré (5 nouveaux cas : liste du manager = lui-même + collègue + son client ; `?role=admin` → liste vide ; 404 pour admin, admin hérité, manager d'une autre agence, client d'une autre agence, client sans réservation ; 200 pour son client et son collègue ; admin voit les 8 comptes). Sur l'ancien contrôleur, 3 de ces cas échouent.

---

### T15 : Empêcher l'auto-rétrogradation et la perte du dernier admin
- Date : 2026-12-21
- Fichiers modifiés : `backend/controllers/userAdminController.js`, `backend/test/userAdminRules.test.js`, `backend/test/integration/authorization.integration.test.js`, `backend/test/integration/support.js`
- Résumé :
  - `PATCH /api/admin/users/:id` sur son propre compte avec `role` ou `isActive` → 403 (les agences restent modifiables) ; `DELETE /api/admin/users/:id` sur son propre compte → 403.
  - Une opération qui retire un admin actif (rétrogradation, désactivation, suppression ; comptes `isAdmin: true` hérités compris) n'est faite que s'il reste un autre admin actif (`isActive` absent compté comme actif) ; sinon 409. Le nombre d'admins actifs est revérifié après l'écriture : si deux admins se rétrogradent simultanément et qu'il n'en reste aucun, la modification est annulée (`updateOne` avec l'état précédent) et la requête répond 409.
  - Tout changement de rôle remet `isAdmin` à `false` : le rôle effectif devient le nouveau rôle.
  - `api.delete` ajouté au support des tests d'intégration.
- Vérification :
  - `node --test test/userAdminRules.test.js` : 19/19 OK (13 nouveaux tests). Sur l'ancien contrôleur, 11 échouent.
  - `cd backend && npm test` : 306 tests, 251 OK, 0 échec, 55 ignorés (intégration) ; `npm run check` OK.
  - Intégration (`MONGO_TEST_URI` sur le replica set de test) : 306/306 OK, 0 ignoré (4 nouveaux cas : 403 sur soi-même, rétrogradation d'un autre admin, rétrogradation effective d'un compte `isAdmin` hérité, deux admins qui se rétrogradent simultanément → au moins un admin actif reste). Sans la revérification après écriture, ce dernier cas échoue dès le premier tour.
  - Note : le 409 n'est pas atteignable séquentiellement via l'API (l'acteur est un admin actif et ne peut pas se modifier) ; il est couvert en test unitaire et protège contre les accès concurrents.

---

### T16 : Corriger la détection « soi-même » dans la liste des utilisateurs
- Date : 2026-12-21
- Fichiers modifiés : `frontend/src/pages/admin/UsersList.jsx`, `frontend/src/pages/admin/UsersList.test.jsx` (nouveau), `frontend/src/locales/fr.json`, `frontend/src/locales/en.json`, `frontend/src/locales/ar.json`
- Résumé : nouveau `isSelf(user)` qui compare `user._id` à `currentUser.id` (forme renvoyée par `/api/users/me`, la connexion et l'inscription), au lieu de `currentUser._id` toujours indéfini. Sur sa propre ligne, les boutons « Modifier » (changement de rôle) et « Supprimer » (désactivation) ne sont plus affichés et sont remplacés par la mention « Votre compte » (clé `admin.users.ownAccount`, fr/en/ar). Les gardes de `openEdit` et `handleDelete` utilisent aussi `isSelf`.
- Vérification :
  - `npx vitest run src/pages/admin/UsersList.test.jsx` : 2/2 OK (propre ligne sans actions ; autres lignes avec actions). Sur l'ancien composant, le premier test échoue.
  - `cd frontend && npm test` : 81/81 OK ; `npm run lint` OK ; `npm run build` OK.

---

### T17 : Ne plus exposer les données internes des véhicules aux clients
- Date : 2026-12-21
- Fichiers modifiés : `backend/utils/vehicleProjection.js` (nouveau), `backend/controllers/bookingController.js`, `backend/services/bookingService.js`, `backend/test/bookingVehicleProjection.test.js` (nouveau), `backend/test/integration/booking.integration.test.js`, `frontend/src/pages/user/BookingsPage.jsx`, `frontend/src/pages/user/BookingDetailPage.jsx`, `frontend/src/pages/user/BookingDetailPage.test.jsx`
- Résumé :
  - Nouvelle projection publique commune `PUBLIC_VEHICLE_FIELDS` (`make model category images seats transmission fuelType branch`) et `publicVehiclePopulate()` (nouvel objet d'options à chaque requête) dans `utils/vehicleProjection.js`.
  - Elle remplace `populate('vehicle')` complet dans `GET /api/bookings/mine`, `GET /api/bookings/mine/:id` et les trois chemins de la création (`createBookingAtomic` : réservation créée, rejeu idempotent, rejeu après conflit de clé unique). Coûts internes, immatriculation, VIN, `createdBy`, kilométrage et statut ne sont plus envoyés au client.
  - Frontend : « Mes réservations » et le détail d'une réservation n'affichent plus l'immatriculation (ligne qui serait restée vide).
  - Problème découvert : les routes publiques `GET /api/vehicles` et `/:id` exposent encore les coûts et `createdBy` → T106.
- Vérification :
  - `node --test test/bookingVehicleProjection.test.js` : 8/8 OK. Sur l'ancien code, les 5 tests de comportement (liste, détail, création, rejeu idempotent, rejeu après conflit) échouent.
  - `cd backend && npm test` : 315 tests, 259 OK, 0 échec, 56 ignorés (intégration) ; `npm run check` OK.
  - `npm run test:integration` : 315/315 OK, 0 ignoré. Nouveau cas dans `booking.integration.test.js` : véhicule avec VIN, coûts et `createdBy` renseignés ; création, rejeu idempotent, liste et détail ne contiennent aucun des 5 champs interdits et contiennent bien les champs publics. Sur l'ancien code, ce cas échoue (« creation: ownershipCostCentsPerDay must not be exposed »).
  - `cd frontend && npm test` : 81/81 OK ; `npm run lint` OK ; `npm run build` OK.

---

### T18 : Redirection OAuth vers le domaine de production uniquement
- Date : 2026-12-21
- Fichiers modifiés : `backend/controllers/authSocialController.js`, `backend/test/socialCallback.test.js`
- Résumé : en production et en staging (`isProductionLike()`), `resolveClientUrl` utilise uniquement `CLIENT_PRODUCTION_DOMAIN` (barre finale retirée) ; `CLIENT_URL` et `CLIENT_DEVELOPMENT_DOMAIN` sont ignorés. Si la variable manque malgré `validateEnv`, la requête échoue (erreur transmise à `errorHandler`) au lieu de rediriger vers `localhost`. En développement et en test, l'ordre actuel est conservé (`CLIENT_URL`, domaine de développement, domaine de production, puis `http://localhost:5173`). Le cas staging restant (état OAuth et cookie `Secure` toujours liés à `NODE_ENV === 'production'`) est déjà couvert par T104.
- Vérification :
  - `node --test test/socialCallback.test.js` : 13/13 OK, dont 6 nouveaux tests de redirection (production avec les deux domaines, production avec `CLIENT_URL`, staging, production sans domaine de production, développement, développement sans configuration). Sur l'ancien contrôleur, les 4 tests production/staging échouent.
  - `cd backend && npm test` : 321 tests, 265 OK, 0 échec, 56 ignorés (intégration) ; `npm run check` OK.
  - `npm run test:integration` : 321/321 OK, 0 ignoré.
