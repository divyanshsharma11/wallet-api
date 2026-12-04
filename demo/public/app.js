const retryByForm = new WeakMap();
const paise = new Intl.NumberFormat('en-IN');

for (const amount of document.querySelectorAll('input[name="amountPaise"]')) {
  function validateAmount() {
    let message = '';
    if (!/^[1-9][0-9]*$/.test(amount.value)) {
      message = 'Enter a whole number of paise greater than 0.';
    } else if (!Number.isSafeInteger(Number(amount.value))) {
      message = 'Enter an amount of 9,007,199,254,740,991 paise or less.';
    }
    amount.setCustomValidity(message);
  }
  amount.addEventListener('input', validateAmount);
  amount.addEventListener('invalid', validateAmount);
}

function integer(fields, name) {
  const raw = fields.get(name);
  const value = Number(raw);
  if (!/^[1-9][0-9]*$/.test(raw) || !Number.isSafeInteger(value)) {
    throw new Error('Account IDs and amounts must be positive whole numbers within the safe integer range.');
  }
  return value;
}

function operation(form) {
  const fields = new FormData(form);
  switch (form.dataset.action) {
    case 'create':
      return { method: 'POST', path: '/accounts' };
    case 'balance':
      return { method: 'GET', path: `/accounts/${integer(fields, 'id')}` };
    case 'deposit':
      return {
        method: 'POST',
        path: `/accounts/${integer(fields, 'id')}/deposits`,
        body: { amountPaise: integer(fields, 'amountPaise') },
      };
    case 'transfer':
      return {
        method: 'POST',
        path: '/transfers',
        body: {
          fromAccountId: integer(fields, 'fromAccountId'),
          toAccountId: integer(fields, 'toAccountId'),
          amountPaise: integer(fields, 'amountPaise'),
        },
      };
    default:
      throw new Error('Unknown operation.');
  }
}

for (const form of document.querySelectorAll('form[data-action]')) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button');
    const result = form.querySelector('.result');
    delete result.dataset.error;
    result.textContent = 'Working…';
    button.disabled = true;

    try {
      const { method, path, body } = operation(form);
      const headers = {};
      const encoded = JSON.stringify(body);
      if (encoded) {
        headers['Content-Type'] = 'application/json';
        const signature = `${path}:${encoded}`;
        if (retryByForm.get(form)?.signature !== signature) {
          retryByForm.set(form, { signature, key: crypto.randomUUID() });
        }
        headers['Idempotency-Key'] = retryByForm.get(form).key;
      }

      const response = await fetch(`/api/wallet?path=${encodeURIComponent(path)}`, {
        method,
        headers,
        body: encoded,
        cache: 'no-store',
        signal: AbortSignal.timeout(60000),
      });
      const payload = response.status === 204 ? null : await response.json().catch(() => null);
      if (!response.ok) {
        if (response.status < 500) retryByForm.delete(form);
        throw new Error(payload?.error?.message ?? 'The demo is unavailable. Try again shortly.');
      }
      retryByForm.delete(form);
      result.textContent = payload
        ? `Account ${payload.id} has ${paise.format(payload.balancePaise)} paise.`
        : 'Transfer completed.';
    } catch (error) {
      result.dataset.error = '';
      result.textContent = error.name === 'TimeoutError'
        ? 'The request timed out. Check the balance or resubmit the same deposit or transfer.'
        : error.message;
    } finally {
      button.disabled = false;
    }
  });
}
