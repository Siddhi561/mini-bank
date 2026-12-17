import { randomUUID } from "node:crypto";
import type { Db } from "./db.js";
import { Errors } from "./errors.js";
import { formatCents } from "./money.js";

interface AccountRow {
  id: string;
  owner_name: string;
  balance_cents: number;
  created_at: string;
}

interface TxRow {
  id: string;
  type: "DEPOSIT" | "TRANSFER";
  from_account_id: string | null;
  to_account_id: string;
  amount_cents: number;
  idempotency_key: string | null;
  created_at: string;
}

const toAccountDto = (r: AccountRow) => ({
  id: r.id,
  ownerName: r.owner_name,
  balance: formatCents(r.balance_cents),
  balanceCents: r.balance_cents,
  createdAt: r.created_at,
});

const toTxDto = (r: TxRow) => ({
  id: r.id,
  type: r.type,
  fromAccountId: r.from_account_id,
  toAccountId: r.to_account_id,
  amount: formatCents(r.amount_cents),
  amountCents: r.amount_cents,
  createdAt: r.created_at,
});

export function createBankService(db: Db) {
  const getRow = (id: string): AccountRow => {
    const row = db.prepare("SELECT * FROM accounts WHERE id = ?").get(id) as
      | AccountRow
      | undefined;
    if (!row) throw Errors.accountNotFound(id);
    return row;
  };

  const insertTx = (tx: Omit<TxRow, "created_at">): TxRow => {
    const row: TxRow = { ...tx, created_at: new Date().toISOString() };
    db.prepare(
      `INSERT INTO transactions
         (id, type, from_account_id, to_account_id, amount_cents, idempotency_key, created_at)
       VALUES (@id, @type, @from_account_id, @to_account_id, @amount_cents, @idempotency_key, @created_at)`,
    ).run(row);
    return row;
  };

  const credit = (id: string, cents: number) => {
    const res = db
      .prepare("UPDATE accounts SET balance_cents = balance_cents + ? WHERE id = ?")
      .run(cents, id);
    if (res.changes !== 1) throw Errors.accountNotFound(id);
  };

  const createAccount = db.transaction((ownerName: string, initialCents: number) => {
    const id = randomUUID();
    db.prepare(
      "INSERT INTO accounts (id, owner_name, balance_cents, created_at) VALUES (?, ?, 0, ?)",
    ).run(id, ownerName, new Date().toISOString());

    if (initialCents > 0) {
      credit(id, initialCents);
      insertTx({
        id: randomUUID(),
        type: "DEPOSIT",
        from_account_id: null,
        to_account_id: id,
        amount_cents: initialCents,
        idempotency_key: null,
      });
    }
    return toAccountDto(getRow(id));
  });

  const getAccount = (id: string) => toAccountDto(getRow(id));

  const deposit = db.transaction((accountId: string, cents: number) => {
    getRow(accountId);
    credit(accountId, cents);
    const tx = insertTx({
      id: randomUUID(),
      type: "DEPOSIT",
      from_account_id: null,
      to_account_id: accountId,
      amount_cents: cents,
      idempotency_key: null,
    });
    return { transaction: toTxDto(tx), account: toAccountDto(getRow(accountId)) };
  });

  interface TransferInput {
    fromAccountId: string;
    toAccountId: string;
    cents: number;
    idempotencyKey?: string;
  }

  const transferTx = db.transaction((input: TransferInput) => {
    const { fromAccountId, toAccountId, cents, idempotencyKey } = input;

    if (idempotencyKey) {
      const prev = db
        .prepare("SELECT * FROM transactions WHERE idempotency_key = ?")
        .get(idempotencyKey) as TxRow | undefined;
      if (prev) {
        const same =
          prev.from_account_id === fromAccountId &&
          prev.to_account_id === toAccountId &&
          prev.amount_cents === cents;
        if (!same) throw Errors.idempotencyConflict();
        return { replayed: true, tx: prev };
      }
    }

    if (fromAccountId === toAccountId) throw Errors.sameAccount();

    const sender = getRow(fromAccountId);
    getRow(toAccountId);

    const debit = db
      .prepare(
        `UPDATE accounts SET balance_cents = balance_cents - ?
         WHERE id = ? AND balance_cents >= ?`,
      )
      .run(cents, fromAccountId, cents);
    if (debit.changes !== 1) throw Errors.insufficientFunds(sender.balance_cents, cents);

    credit(toAccountId, cents);

    const tx = insertTx({
      id: randomUUID(),
      type: "TRANSFER",
      from_account_id: fromAccountId,
      to_account_id: toAccountId,
      amount_cents: cents,
      idempotency_key: idempotencyKey ?? null,
    });
    return { replayed: false, tx };
  });

  const transfer = (input: TransferInput) => {
    const { replayed, tx } = transferTx.immediate(input);
    return {
      replayed,
      transaction: toTxDto(tx),
      from: toAccountDto(getRow(input.fromAccountId)),
      to: toAccountDto(getRow(input.toAccountId)),
    };
  };

  const listTransactions = (accountId: string) => {
    getRow(accountId);
    const rows = db
      .prepare(
        `SELECT * FROM transactions
         WHERE from_account_id = ? OR to_account_id = ?
         ORDER BY created_at DESC, rowid DESC`,
      )
      .all(accountId, accountId) as TxRow[];
    return rows.map(toTxDto);
  };

  return { createAccount, getAccount, deposit, transfer, listTransactions };
}

export type BankService = ReturnType<typeof createBankService>;
