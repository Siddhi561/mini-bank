import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createDb } from "../src/db.js";

let app: ReturnType<typeof createApp>;

beforeEach(() => {
  app = createApp(createDb(":memory:"));
});

async function newAccount(ownerName: string, initialBalance?: number) {
  const res = await request(app).post("/accounts").send({ ownerName, initialBalance });
  expect(res.status).toBe(201);
  return res.body as { id: string; balanceCents: number };
}

const balanceOf = async (id: string) =>
  (await request(app).get(`/accounts/${id}/balance`)).body.balanceCents as number;

describe("REQUIRED TESTS", () => {
  it("transfers money successfully", async () => {
    const alice = await newAccount("Alice", 100);
    const bob = await newAccount("Bob", 20);

    const res = await request(app)
      .post("/transfers")
      .send({ fromAccountId: alice.id, toAccountId: bob.id, amount: 30.5 });

    expect(res.status).toBe(201);
    expect(res.body.transaction.amountCents).toBe(3050);
    expect(await balanceOf(alice.id)).toBe(6950);
    expect(await balanceOf(bob.id)).toBe(5050);
  });

  it("rejects a transfer when the sender has insufficient balance", async () => {
    const alice = await newAccount("Alice", 10);
    const bob = await newAccount("Bob", 0);

    const res = await request(app)
      .post("/transfers")
      .send({ fromAccountId: alice.id, toAccountId: bob.id, amount: 10.01 });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("INSUFFICIENT_FUNDS");
    expect(await balanceOf(alice.id)).toBe(1000);
    expect(await balanceOf(bob.id)).toBe(0);
  });
});

describe("accounts and deposits", () => {
  it("creates an account with zero balance by default", async () => {
    const a = await newAccount("Siddhi");
    expect(a.balanceCents).toBe(0);
  });

  it("deposits money and returns the new balance", async () => {
    const a = await newAccount("Siddhi");
    const res = await request(app).post(`/accounts/${a.id}/deposits`).send({ amount: 25.75 });
    expect(res.status).toBe(201);
    expect(res.body.account.balance).toBe("25.75");
  });

  it("returns 404 for an unknown account", async () => {
    const res = await request(app).get("/accounts/does-not-exist/balance");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("ACCOUNT_NOT_FOUND");
  });
});

describe("validation", () => {
  it.each([
    ["zero", 0],
    ["negative", -5],
    ["too many decimals", 1.234],
    ["a string", "10"],
  ])("rejects a deposit amount that is %s", async (_name, amount) => {
    const a = await newAccount("A");
    const res = await request(app).post(`/accounts/${a.id}/deposits`).send({ amount });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects a negative opening balance", async () => {
    const res = await request(app).post("/accounts").send({ ownerName: "A", initialBalance: -1 });
    expect(res.status).toBe(400);
  });

  it("rejects an empty owner name", async () => {
    const res = await request(app).post("/accounts").send({ ownerName: "  " });
    expect(res.status).toBe(400);
  });

  it("rejects malformed JSON", async () => {
    const res = await request(app)
      .post("/accounts")
      .set("Content-Type", "application/json")
      .send("{ not json");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_JSON");
  });
});

describe("transfer edge cases", () => {
  it("allows transferring the exact full balance (boundary)", async () => {
    const a = await newAccount("A", 50);
    const b = await newAccount("B");
    const res = await request(app)
      .post("/transfers")
      .send({ fromAccountId: a.id, toAccountId: b.id, amount: 50 });
    expect(res.status).toBe(201);
    expect(await balanceOf(a.id)).toBe(0);
  });

  it("rejects transfer to the same account", async () => {
    const a = await newAccount("A", 50);
    const res = await request(app)
      .post("/transfers")
      .send({ fromAccountId: a.id, toAccountId: a.id, amount: 5 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("SAME_ACCOUNT");
  });

  it("returns 404 and moves nothing if the receiver does not exist", async () => {
    const a = await newAccount("A", 50);
    const res = await request(app)
      .post("/transfers")
      .send({ fromAccountId: a.id, toAccountId: "ghost", amount: 5 });
    expect(res.status).toBe(404);
    expect(await balanceOf(a.id)).toBe(5000);
  });

  it("never lets balance go negative, and total money is conserved", async () => {
    const a = await newAccount("A", 100);
    const b = await newAccount("B", 100);
    const results = await Promise.all(
      Array.from({ length: 30 }, () =>
        request(app).post("/transfers").send({ fromAccountId: a.id, toAccountId: b.id, amount: 10 }),
      ),
    );
    const ok = results.filter((r) => r.status === 201).length;
    const rejected = results.filter((r) => r.status === 422).length;
    expect(ok).toBe(10);
    expect(rejected).toBe(20);
    expect(await balanceOf(a.id)).toBe(0);
    expect(await balanceOf(a.id)).toBeGreaterThanOrEqual(0);
    expect((await balanceOf(a.id)) + (await balanceOf(b.id))).toBe(20000);
  });
});

describe("idempotency", () => {
  it("a retried transfer with the same key moves money only once", async () => {
    const a = await newAccount("A", 100);
    const b = await newAccount("B");
    const body = { fromAccountId: a.id, toAccountId: b.id, amount: 40 };

    const first = await request(app).post("/transfers").set("Idempotency-Key", "k1").send(body);
    const retry = await request(app).post("/transfers").set("Idempotency-Key", "k1").send(body);

    expect(first.status).toBe(201);
    expect(retry.status).toBe(200);
    expect(retry.body.transaction.id).toBe(first.body.transaction.id);
    expect(await balanceOf(a.id)).toBe(6000);
  });

  it("rejects the same key reused with different data", async () => {
    const a = await newAccount("A", 100);
    const b = await newAccount("B");
    await request(app)
      .post("/transfers").set("Idempotency-Key", "k2")
      .send({ fromAccountId: a.id, toAccountId: b.id, amount: 10 });
    const res = await request(app)
      .post("/transfers").set("Idempotency-Key", "k2")
      .send({ fromAccountId: a.id, toAccountId: b.id, amount: 99 });
    expect(res.status).toBe(409);
  });
});

describe("transaction history", () => {
  it("records deposits and transfers for both accounts", async () => {
    const a = await newAccount("A", 100);
    const b = await newAccount("B");
    await request(app).post("/transfers").send({ fromAccountId: a.id, toAccountId: b.id, amount: 25 });

    const histA = await request(app).get(`/accounts/${a.id}/transactions`);
    const histB = await request(app).get(`/accounts/${b.id}/transactions`);
    expect(histA.body.map((t: any) => t.type).sort()).toEqual(["DEPOSIT", "TRANSFER"]);
    expect(histB.body).toHaveLength(1);
  });
});
