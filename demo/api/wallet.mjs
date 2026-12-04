import { forwardWalletRequest } from '../lib/wallet-proxy.mjs';

export default {
  fetch(request) {
    const renderOrigin = process.env.WALLET_API_ORIGIN;
    const origin = /^https:\/\/[a-z0-9-]+\.onrender\.com\/?$/i.test(renderOrigin ?? '')
      ? renderOrigin
      : undefined;
    return forwardWalletRequest(request, { origin, secret: process.env.WALLET_DEMO_KEY });
  },
};
