import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { createDb, type Db } from "./db.js";
import { AppError, Errors } from "./errors.js";
import { hasMaxTwoDecimals, toCents } from "./money.js";
import { createBankService } from "./service.js";

const money = z
  .number({ error: "amount must be a number" })
  .positive("amount must be greater than 0")
  .max(1_000_000_000, "amount is too large")
  .refine(hasMaxTwoDecimals, "amount can have at most 2 decimal places");

const openingBalance = z
  .number({ error: "initialBalance must be a number" })
  .min(0, "initialBalance cannot be negative")
  .max(1_000_000_000, "initialBalance is too large")
  .refine(hasMaxTwoDecimals, "initialBalance can have at most 2 decimal places");

const createAccountBody = z.object({
  ownerName: z.string().trim().min(1, "ownerName is required").max(100),
  initialBalance: openingBalance.optional(),
});
const depositBody = z.object({ amount: money });
const transferBody = z.object({
  fromAccountId: z.string().min(1),
  toAccountId: z.string().min(1),
  amount: money,
});

function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw Errors.validation(
      result.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
    );
  }
  return result.data;
}

export function createApp(db: Db = createDb()) {
  const bank = createBankService(db);
  const app = express();
  app.use(express.json());

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.post("/accounts", (req, res) => {
    const body = parse(createAccountBody, req.body);
    const account = bank.createAccount(
      body.ownerName,
      body.initialBalance ? toCents(body.initialBalance) : 0,
    );
    res.status(201).json(account);
  });

  app.get("/accounts/:id", (req, res) => {
    res.json(bank.getAccount(req.params.id));
  });

  app.get("/accounts/:id/balance", (req, res) => {
    const a = bank.getAccount(req.params.id);
    res.json({ accountId: a.id, balance: a.balance, balanceCents: a.balanceCents });
  });

  app.post("/accounts/:id/deposits", (req, res) => {
    const { amount } = parse(depositBody, req.body);
    res.status(201).json(bank.deposit(req.params.id, toCents(amount)));
  });

  app.post("/transfers", (req, res) => {
    const body = parse(transferBody, req.body);
    const key = req.header("Idempotency-Key") || undefined;
    const result = bank.transfer({
      fromAccountId: body.fromAccountId,
      toAccountId: body.toAccountId,
      cents: toCents(body.amount),
      idempotencyKey: key,
    });
    res.status(result.replayed ? 200 : 201).json(result);
  });

  app.get("/accounts/:id/transactions", (req, res) => {
    res.json(bank.listTransactions(req.params.id));
  });

  app.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res
        .status(err.status)
        .json({ error: { code: err.code, message: err.message, details: err.details } });
      return;
    }
    if ((err as { type?: string })?.type === "entity.parse.failed") {
      res
        .status(400)
        .json({ error: { code: "INVALID_JSON", message: "Request body is not valid JSON" } });
      return;
    }
    console.error(err);
    res
      .status(500)
      .json({ error: { code: "INTERNAL_ERROR", message: "Something went wrong" } });
  });

  return app;
}
