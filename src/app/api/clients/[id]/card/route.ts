import { NextRequest, NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { CARD_CODE_COUNT } from "@/lib/cardCodes";
import { currentConfig } from "@/lib/cardExtractionRuntime";
import { assertCanReadCard, saveCardAs } from "@/lib/clientService";
import { handleError, readJsonLimited } from "@/lib/http";

interface Ctx {
  params: Promise<{ id: string }>;
}

const MAX_CARD_BODY_BYTES = 4096;

export async function GET(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    const { id } = await params;
    assertCanReadCard(user, id);
    return NextResponse.json({ extractionAvailable: currentConfig().enabled }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return handleError(error, "card availability");
  }
}

export async function PUT(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  try {
    const user = requireUser(request);
    const { id } = await params;
    const body = await readJsonLimited<unknown>(request, MAX_CARD_BODY_BYTES);
    const card = saveCardAs(user, id, body);
    recordAudit(user, "card.update", "client", id, `${CARD_CODE_COUNT} codigos`);
    return NextResponse.json(card);
  } catch (error) {
    return handleError(error, "save card");
  }
}
