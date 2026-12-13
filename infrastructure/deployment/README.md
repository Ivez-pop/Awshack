# Deployment

See [`infrastructure/sam/README.md`](../sam/README.md) for the serverless gate-flow deployment (template, deploy command, post-deploy steps). Nothing has been deployed.

Local builds (`npm run build`): `backend/dist/server.js` (Node server), `backend/dist-lambda/index.mjs` (Lambda bundle, `npm run build:lambda`).
