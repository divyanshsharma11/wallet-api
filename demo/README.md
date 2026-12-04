# Optional hosted wallet demo

This public demo uses fictional balances and needs no sign-in. Each browser gets an isolated in-memory SQLite wallet. A session lasts up to 30 minutes and has a write limit. Deploys, restarts, or idle spin-down can reset the demo. The local assignment API still uses file-backed SQLite.

For local development, run `npm run demo` from the repository root and open `http://127.0.0.1:4173`. Use `npm.cmd run demo` if PowerShell blocks `npm.ps1`. The local demo generates its own temporary key, so these hosting variables are unnecessary.

## Deploy to Render and Vercel

| Host | Environment variable | Value |
| --- | --- | --- |
| Render | `NODE_VERSION` | `24.22.1` |
| Render | `WALLET_HOST` | `0.0.0.0` |
| Render and Vercel | `WALLET_DEMO_KEY` | The same private random key on both hosts. |
| Vercel | `WALLET_API_ORIGIN` | The Render HTTPS origin, such as `https://your-wallet.onrender.com`. |

1. Publish the assignment repository. On Render, create a **free Web Service** from it. Set the build command to `node --check server.js` and start command to `npm start`. Set `NODE_VERSION=24.22.1`, `WALLET_HOST=0.0.0.0`, and `WALLET_DEMO_KEY` to a fresh random key in the Render dashboard. To generate one locally, run `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. A Render Blueprint using the root `render.yaml` is an alternative to manual setup.
2. Update Render to the new commit before deploying the frontend. On Vercel, set the **Root Directory** to `demo`. Use the **Other** framework preset and leave the build command empty. Set `WALLET_API_ORIGIN` to the Render service's HTTPS origin, for example `https://your-wallet.onrender.com`. Set the Production variable `WALLET_DEMO_KEY` to the same value as on Render. Deploy.
3. Open the Vercel URL in a private window and create two accounts. Deposit into one, transfer to the other, and verify both balances. A separate browser session should start with no accounts.

Keep `WALLET_DEMO_KEY` in the two hosting dashboards. Vercel's server-side function uses it to authenticate to Render and sign a short-lived browser session cookie. Visitors never need the key.
