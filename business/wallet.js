export class WalletError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function requireAmount(amountPaise) {
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw new WalletError('INVALID_INPUT', 'amountPaise must be a positive safe integer.');
  }
}

function creditedBalance(account, amountPaise) {
  if (amountPaise > Number.MAX_SAFE_INTEGER - account.balancePaise) {
    throw new WalletError('BALANCE_LIMIT_EXCEEDED', 'The resulting balance exceeds the limit.');
  }
  return account.balancePaise + amountPaise;
}

export function createWallet(repository) {
  function writeOnce({ key, successStatus }, request, operation) {
    const fingerprint = key === undefined ? undefined : JSON.stringify(request);
    return repository.write(() => {
      if (key !== undefined) {
        const previous = repository.findRetry(key);
        if (previous) {
          if (previous.fingerprint !== fingerprint) {
            throw new WalletError('REPEAT_KEY_CLASH', 'This key was used for a different request.');
          }
          return {
            status: previous.status,
            body: previous.body === null ? undefined : JSON.parse(previous.body),
          };
        }
      }

      const body = operation();
      if (key !== undefined) {
        repository.saveRetry(key, fingerprint, successStatus, body === undefined ? null : JSON.stringify(body));
      }
      return { status: successStatus, body };
    });
  }

  function getAccount(id) {
    const account = repository.findAccount(id);
    if (!account) {
      throw new WalletError('ACCOUNT_NOT_FOUND', 'Account does not exist.');
    }
    return account;
  }

  return {
    createAccount() {
      return repository.write(() => {
        const id = repository.insertAccount();
        if (!Number.isSafeInteger(id) || id <= 0) {
          throw new Error('Account ID is out of range.');
        }
        return { id, balancePaise: 0 };
      });
    },
    getAccount,
    deposit(id, amountPaise, response) {
      requireAmount(amountPaise);
      return writeOnce(response, ['deposit', id, amountPaise], () => {
        const balancePaise = creditedBalance(getAccount(id), amountPaise);
        repository.setBalance(id, balancePaise);
        return { id, balancePaise };
      });
    },
    transfer(fromAccountId, toAccountId, amountPaise, response) {
      requireAmount(amountPaise);
      if (fromAccountId === toAccountId) {
        throw new WalletError('INVALID_INPUT', 'Source and destination accounts must be different.');
      }

      return writeOnce(response, ['transfer', fromAccountId, toAccountId, amountPaise], () => {
        const from = getAccount(fromAccountId);
        const to = getAccount(toAccountId);
        if (from.balancePaise < amountPaise) {
          throw new WalletError('INSUFFICIENT_FUNDS', 'The source account has insufficient funds.');
        }
        const destinationBalance = creditedBalance(to, amountPaise);
        repository.setBalance(fromAccountId, from.balancePaise - amountPaise);
        repository.setBalance(toAccountId, destinationBalance);
      });
    },
  };
}
