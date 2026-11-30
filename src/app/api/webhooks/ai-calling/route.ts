import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { findMatchingContactAndCompany, verifyHmacSha256 } from "@/lib/integrations";

export async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get("x-webhook-signature");
  const secret = process.env.AI_CALLING_WEBHOOK_SECRET;

  if (secret && request.headers.get("x-webhook-secret") !== secret) {
    if (!verifyHmacSha256(rawBody, signature, secret)) {
      return NextResponse.json({ error: "Unauthorized webhook." }, { status: 401 });
    }
  }

  try {
    const payload = JSON.parse(rawBody);
    const externalCallId = String(payload.callId || payload.id || "");
    if (!externalCallId) {
      return NextResponse.json({ error: "callId is required." }, { status: 400 });
    }

    // Duplicate webhook prevention
    const existing = await prisma.aiCallRecord.findUnique({
      where: { externalCallId },
    });
    if (existing) {
      await prisma.integrationLog.create({
        data: {
          provider: "AI_CALLING",
          eventType: "CALL_WEBHOOK_DUPLICATE",
          externalId: externalCallId,
          status: "DUPLICATE_IGNORED",
          message: `Ignored duplicate AI call webhook ${externalCallId}`,
        },
      });
      return NextResponse.json({ received: true, duplicate: true });
    }

    const phone = String(payload.phone || payload.from || "");
    const summary = String(payload.summary || "AI call completed.");
    const outcome = payload.outcome ? String(payload.outcome) : null;
    const { contact, company } = await findMatchingContactAndCompany(phone);

    // Find a fallback staff user if needed for Activity logging
    const fallbackAdmin = await prisma.user.findFirst({
      where: { role: "FOUNDER_ADMIN", isActive: true },
      select: { id: true },
    });

    await prisma.$transaction(async (tx) => {
      await tx.aiCallRecord.create({
        data: {
          externalCallId,
          provider: String(payload.provider || "AI_CALLING_PROVIDER"),
          phone,
          direction: String(payload.direction || "INBOUND").toUpperCase(),
          status: String(payload.status || "COMPLETED").toUpperCase(),
          durationSeconds:
            typeof payload.durationSeconds === "number" ? payload.durationSeconds : null,
          summary,
          outcome,
          recordingUrl: payload.recordingUrl ? String(payload.recordingUrl) : null,
          rawPayload: payload,
          companyId: company?.id || null,
          contactId: contact?.id || null,
        },
      });

      if (company && fallbackAdmin) {
        await tx.activity.create({
          data: {
            type: "CALL",
            summary: `[AI Call] ${summary}`,
            outcome: outcome || undefined,
            staffId: fallbackAdmin.id,
            companyId: company.id,
            contactId: contact?.id || null,
          },
        });
      }

      // Also queue in Oculix Pending AI Records if not already present
      const existingPending = await prisma.pendingAiRecord.findUnique({
        where: { externalEventId: `call_${externalCallId}` },
      });
      if (!existingPending) {
        await tx.pendingAiRecord.create({
          data: {
            externalEventId: `call_${externalCallId}`,
            channel: "PHONE",
            senderName: contact?.name || payload.callerName || null,
            phone,
            companyName: company?.name || payload.companyName || null,
            summary,
            transcript: payload.transcript ? String(payload.transcript) : null,
            outcome,
            matchedCompanyId: company?.id || null,
            matchedContactId: contact?.id || null,
          },
        });
      }

      await tx.integrationLog.create({
        data: {
          provider: "AI_CALLING",
          eventType: "CALL_SUMMARY_RECEIVED",
          externalId: externalCallId,
          status: "SUCCESS",
          message: `Processed AI call ${externalCallId} for ${phone}`,
        },
      });
    });

    return NextResponse.json({ received: true }, { status: 201 });
  } catch (error) {
    console.error("[AI Calling Webhook Error]:", error);
    return NextResponse.json({ error: "Invalid webhook payload." }, { status: 400 });
  }
}
