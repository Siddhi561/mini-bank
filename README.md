# Mini Bank API

A small backend: create accounts, deposit, transfer, check balance, and block transfers when the sender has too little money.

**Stack:** Node.js, TypeScript, Express 5, SQLite (better-sqlite3), Zod, Vitest + Supertest.

## Run it

```bash
npm install
npm test          # runs all tests
npm start         # http://localhost:3000  (PORT and DB_FILE env vars optional)
```

## API

| Method | Path | What it does |
|---|---|---|
| POST | `/accounts` | Create account. Body: `{ "ownerName": "Alice", "initialBalance": 100 }` (balance optional) |
| GET | `/accounts/:id` | Account details + balance |
| GET | `/accounts/:id/balance` | Only the balance |
| POST | `/accounts/:id/deposits` | Deposit. Body: `{ "amount": 25.5 }` |
| POST | `/transfers` | Body: `{ "fromAccountId", "toAccountId", "amount" }`. Optional header `Idempotency-Key` |
| GET | `/accounts/:id/transactions` | History (deposits and transfers) |
| GET | `/health` | Health check |

### Errors (always the same shape)

```json
{ "error": { "code": "INSUFFICIENT_FUNDS", "message": "...", "details": {} } }
```

| Status | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Bad amount (0, negative, text, more than 2 decimals) or missing fields |
| 400 | `SAME_ACCOUNT` | Sender and receiver are the same |
| 400 | `INVALID_JSON` | Broken JSON body |
| 404 | `ACCOUNT_NOT_FOUND` | Account id does not exist |
| 409 | `IDEMPOTENCY_KEY_REUSED` | Same key used with different data |
| 422 | `INSUFFICIENT_FUNDS` | Sender balance is lower than the amount |

### Example

```bash
curl -X POST localhost:3000/accounts -H 'content-type: application/json' \
  -d '{"ownerName":"Alice","initialBalance":100}'
curl -X POST localhost:3000/transfers -H 'content-type: application/json' \
  -d '{"fromAccountId":"<A>","toAccountId":"<B>","amount":30}'
```

## Design decisions (and why)

1. **Money is stored as integer cents.** Floats give wrong results (`0.1 + 0.2 = 0.30000000000000004`).
2. **A transfer is one database transaction.** Subtract, add, and write the ledger row all succeed together or none do.
3. **The balance check is inside the SQL update:** `UPDATE ... WHERE balance_cents >= amount`. No "read then write" gap, so two transfers at the same time cannot overdraw an account.
4. **Database `CHECK (balance_cents >= 0)`** is a second safety net below the code.
5. **Ledger table.** Every deposit and transfer is recorded and never edited.
6. **Idempotency-Key.** If a client retries a transfer (network timeout), money moves only once.
7. **Layers:** `app.ts` (HTTP + validation) -> `service.ts` (business rules) -> `db.ts` (storage). Business logic has no Express code in it.
8. **Central error handler.** Expected errors become clean JSON; unknown bugs return a generic 500 and never leak internals.

## Tests

19 tests in `tests/bank.test.ts`. Includes the two required ones (successful transfer, insufficient balance) plus validation, boundary (transfer exact full balance), same-account, missing receiver, 30 simultaneous transfers, idempotency, and history.

## Known limits (honest list)

- No authentication. Anyone can move money from any account. A real system needs JWT/OAuth and ownership checks.
- Single currency, no pagination on history, no rate limiting.
- SQLite is one-file and fits this task. For production I would use PostgreSQL with the same SQL pattern (`UPDATE ... WHERE balance >= x`), or `SELECT ... FOR UPDATE` with locks ordered by account id to avoid deadlocks.
