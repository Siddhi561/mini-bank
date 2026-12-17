export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const Errors = {
  validation: (details: unknown) =>
    new AppError(400, "VALIDATION_ERROR", "Request data is invalid", details),
  accountNotFound: (id: string) =>
    new AppError(404, "ACCOUNT_NOT_FOUND", `Account ${id} does not exist`),
  insufficientFunds: (available: number, requested: number) =>
    new AppError(422, "INSUFFICIENT_FUNDS", "Sender does not have enough balance", {
      availableCents: available,
      requestedCents: requested,
    }),
  sameAccount: () =>
    new AppError(400, "SAME_ACCOUNT", "Cannot transfer to the same account"),
  idempotencyConflict: () =>
    new AppError(
      409,
      "IDEMPOTENCY_KEY_REUSED",
      "This Idempotency-Key was already used with different data",
    ),
};
