# Deployment

See [`infrastructure/sam/README.md`](../sam/README.md) for the serverless gate-flow deployment (template, deploy command, post-deploy steps). Nothing has been deployed.

Local builds (`npm run build`): `apps/api/dist/main.js` (Node server), `apps/api/dist-lambda/index.mjs` (Lambda bundle, `npm run build:lambda -w @cep/api`), `apps/web/dist/`, `apps/scanner/dist/` (static; host over HTTPS).
