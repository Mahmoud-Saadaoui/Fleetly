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
