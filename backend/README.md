# Fleetly API

API REST Express/Mongoose de la plateforme de location automobile Fleetly.

## Démarrer

Prérequis : Node.js 20.19+ (requis par Mongoose 9), npm et MongoDB.

```bash
npm install
cp .env.example .env
npm run dev
```

Le serveur écoute par défaut sur le port `5001`.

## Routes principales

| Méthode | Route | Accès |
|---|---|---|
| POST | `/api/users/register` | Public |
| POST | `/api/users/login` | Public |
| GET | `/api/users/me` | Authentifié |
| GET | `/api/vehicles` | Public |
| POST | `/api/vehicles` | `admin` / `agency_manager` |
| PATCH | `/api/vehicles/:id/status` | `admin` / `agency_manager` |
| POST | `/api/bookings/quote` | Public |
| POST | `/api/bookings` | Client authentifié (`user`) |
| GET | `/api/bookings/mine` | Client authentifié (`user`) |
| PATCH | `/api/bookings/:id/status` | `admin` / `agency_manager` |
| GET | `/api/analytics/overview` | `admin` |
| GET | `/api/analytics/profitability` | `admin` |
| GET | `/health` | Public |

Toutes les routes protégées utilisent `Authorization: Bearer <JWT>`.

## Rôles

Rôles canoniques : `user`, `agency_manager`, `admin`.

Les rôles sont vérifiés côté serveur. Les `agency_manager` sont limités aux agences présentes dans `branchIds`.

## Variables d’environnement

Voir `.env.example`. Les montants métier sont stockés en centimes et les réservations utilisent une clé d’idempotence pour éviter les doublons.

## Scripts

```bash
npm run dev      # Démarrage en développement
npm run migrate  # Applique les migrations de données en attente (MONGO_URI)
npm run seed     # Données de démo (SEED_PASSWORD requis, refusé si NODE_ENV=production)
npm test         # Tests unitaires (les tests d'intégration sont ignorés)
npm run test:integration  # Tous les tests, intégration comprise (Docker requis)
npm run check    # Vérification syntaxe/lint
```

## Vérifier le projet

```bash
npm run check
npm test
npm run test:integration
```

### Tests d'intégration

Les réservations utilisent des transactions : les tests d'intégration ont besoin d'un MongoDB en replica set. `npm run test:integration` s'en occupe via `scripts/test-mongo.sh` :

- crée au premier lancement un conteneur Docker `fleetly-test-mongo` (`mongo:7`, replica set `rs0`, port `127.0.0.1:27018`), puis le réutilise (ou le redémarre s'il est arrêté) ;
- exporte `MONGO_TEST_URI` et lance `node --test` ; chaque test crée puis supprime sa propre base ;
- si `MONGO_TEST_URI` est déjà défini (CI, replica set existant), Docker n'est pas utilisé.

Variables facultatives : `FLEETLY_TEST_MONGO_PORT`, `FLEETLY_TEST_MONGO_CONTAINER`, `FLEETLY_TEST_MONGO_IMAGE`. Pour supprimer le conteneur : `docker rm -f fleetly-test-mongo`.
