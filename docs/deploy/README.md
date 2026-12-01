# Deploy

Worker `morphing-menace`, só Static Assets, em `https://morphing-menace.beduinigor.workers.dev`.

```bash
npm run bake && npm run build && npm run check && npm run e2e
NODE_OPTIONS=--dns-result-order=ipv4first node_modules/.bin/wrangler deploy
node test/e2e.mjs https://morphing-menace.beduinigor.workers.dev
```

Só com OK explícito do dono no chat. Arquivos em `/s/` têm hash no nome e cache de um ano; o HTML sempre revalida.
Voltar atrás: `node_modules/.bin/wrangler rollback`.
