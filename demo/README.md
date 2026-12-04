# Optional hosted wallet demo

This demo uses fictional balances. Keep the access key private and share it separately with reviewers. All people with the key share the demo database. Render Free can reset that database on restart, redeploy, or idle spin-down.

1. Publish the assignment repository. On Render, create a **free Web Service** from it. Set the build command to `node --check server.js` and start command to `npm start`. Set `NODE_VERSION=24.22.1`, `WALLET_HOST=0.0.0.0`, and `WALLET_DEMO_KEY` to a fresh random key in the Render dashboard. To generate one locally, run `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. A Render Blueprint using the root `render.yaml` is an alternative to manual setup.
2. On Vercel, import the same repository and set the **Root Directory** to `demo`. Use the **Other** framework preset and leave the build command empty. Set `WALLET_API_ORIGIN` to the Render service's HTTPS origin, for example `https://your-wallet.onrender.com`. Deploy.
3. Open the Vercel URL, enter the Render demo key, and create two accounts. Deposit into one, transfer to the other, and verify both balances.

The browser sends the access key in an authorization header and keeps it in the page only. Vercel forwards allowed wallet operations to the configured Render host. The default local API continues to run on loopback without a demo key.
