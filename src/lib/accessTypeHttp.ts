import { NextResponse } from "next/server";
import { ConfirmationError } from "./accessTypeService";
import { handleError } from "./http";

export function handleAccessTypeError(error: unknown, context: string): NextResponse {
  if (error instanceof ConfirmationError) {
    console.error(context, error.code);
    return NextResponse.json(
      { error: error.message, code: error.code, changes: error.changes, confirmToken: error.confirmToken, expiresAt: error.expiresAt },
      { status: error.status },
    );
  }
  return handleError(error, context);
}
