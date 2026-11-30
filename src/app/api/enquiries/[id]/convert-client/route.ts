import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/auth";
import { convertToClientSchema } from "@/lib/validators";
import { handleApiError } from "@/lib/api-helpers";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user, errorResponse } = await requireAuth("enquiries:convert_client");
  if (errorResponse) return errorResponse;

  try {
    const { id } = await context.params;
    const body = await request.json();
    const parsed = convertToClientSchema.parse(body);

    const enquiry = await prisma.enquiry.findUnique({
      where: { id },
      include: {
        company: {
          include: {
            client: true,
            contacts: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] },
          },
        },
        quotations: {
          orderBy: { createdAt: "desc" },
        },
        client: true,
      },
    });

    if (!enquiry) {
      return NextResponse.json({ error: "Enquiry not found." }, { status: 404 });
    }

    if (enquiry.stage !== "WON") {
      return NextResponse.json(
        { error: "Only enquiries in the WON stage can be converted to a client." },
        { status: 400 }
      );
    }

    if (enquiry.client) {
      return NextResponse.json(
        { error: "This enquiry has already been converted to a client." },
        { status: 409 }
      );
    }

    const acceptedQuote =
      enquiry.quotations.find((q) => q.status === "ACCEPTED") || enquiry.quotations[0];
    const resolvedQuoteRef = parsed.acceptedQuoteRef || acceptedQuote?.quoteRef || null;
    const resolvedScope = parsed.agreedScope || enquiry.requirement;
    const resolvedPrimaryContactId =
      parsed.primaryContactId ||
      enquiry.contactId ||
      enquiry.company.contacts[0]?.id ||
      null;

    const result = await prisma.$transaction(async (tx) => {
      let targetClient = null;

      if (parsed.mode === "EXISTING_CLIENT") {
        if (!parsed.existingClientId) {
          throw new Error("EXISTING_CLIENT_REQUIRED");
        }
        targetClient = await tx.client.findUnique({
          where: { id: parsed.existingClientId },
        });
        if (!targetClient) {
          throw new Error("EXISTING_CLIENT_NOT_FOUND");
        }

        const mergedNotes = [
          targetClient.preservedNotes,
          `--- Converted Enquiry: ${enquiry.title} (${enquiry.service}) ---`,
          enquiry.notes ? `Notes: ${enquiry.notes}` : null,
          parsed.additionalNotes ? `Conversion Notes: ${parsed.additionalNotes}` : null,
        ]
          .filter(Boolean)
          .join("\n\n");

        targetClient = await tx.client.update({
          where: { id: targetClient.id },
          data: {
            sourceEnquiryId: targetClient.sourceEnquiryId ?? enquiry.id,
            acceptedQuoteRef: targetClient.acceptedQuoteRef ?? resolvedQuoteRef,
            agreedScope: targetClient.agreedScope ?? resolvedScope,
            preservedNotes: mergedNotes || null,
          },
        });
      } else {
        if (enquiry.company.client) {
          const existingCompanyClient = enquiry.company.client;
          const mergedNotes = [
            existingCompanyClient.preservedNotes,
            `--- Converted Enquiry: ${enquiry.title} (${enquiry.service}) ---`,
            enquiry.notes ? `Notes: ${enquiry.notes}` : null,
            parsed.additionalNotes ? `Conversion Notes: ${parsed.additionalNotes}` : null,
          ]
            .filter(Boolean)
            .join("\n\n");

          targetClient = await tx.client.update({
            where: { id: existingCompanyClient.id },
            data: {
              acceptedQuoteRef: existingCompanyClient.acceptedQuoteRef ?? resolvedQuoteRef,
              agreedScope: existingCompanyClient.agreedScope ?? resolvedScope,
              preservedNotes: mergedNotes || null,
            },
          });
        } else {
          const clientCount = await tx.client.count();
          const clientCode = `OITS-${String(clientCount + 1001)}`;
          const preservedNotes = [
            enquiry.notes,
            parsed.additionalNotes ? `Conversion Notes: ${parsed.additionalNotes}` : null,
          ]
            .filter(Boolean)
            .join("\n\n");

          targetClient = await tx.client.create({
            data: {
              clientCode,
              companyId: enquiry.companyId,
              sourceEnquiryId: enquiry.id,
              service: enquiry.service,
              requirement: enquiry.requirement,
              quotedAmount: enquiry.quotedAmount,
              currency: enquiry.currency,
              acceptedQuoteRef: resolvedQuoteRef,
              agreedScope: resolvedScope,
              kickoffDate: parsed.kickoffDate ? new Date(parsed.kickoffDate) : null,
              targetDeliveryDate: parsed.targetDeliveryDate
                ? new Date(parsed.targetDeliveryDate)
                : null,
              primaryContactId: resolvedPrimaryContactId,
              preservedNotes: preservedNotes || null,
              convertedById: user.id,
            },
          });
        }
      }

      // Create Delivery Handoff linked to original company, enquiry, and client
      const handoff = await tx.deliveryHandoff.create({
        data: {
          clientId: targetClient.id,
          companyId: targetClient.companyId,
          enquiryId: enquiry.id,
          primaryContactId: resolvedPrimaryContactId,
          deliveryOwnerId: parsed.deliveryOwnerId || null,
          createdById: user.id,
          agreedScope: resolvedScope,
          acceptedQuoteRef: resolvedQuoteRef,
          kickoffDate: parsed.kickoffDate ? new Date(parsed.kickoffDate) : null,
          targetDeliveryDate: parsed.targetDeliveryDate
            ? new Date(parsed.targetDeliveryDate)
            : null,
          handoffNotes: parsed.handoffNotes || parsed.additionalNotes || null,
          status: parsed.deliveryOwnerId ? "IN_PROGRESS" : "PENDING_HANDOFF",
        },
      });

      await tx.handoffHistory.create({
        data: {
          handoffId: handoff.id,
          status: handoff.status,
          note: `Delivery handoff initiated from Won enquiry "${enquiry.title}".`,
          updatedById: user.id,
        },
      });

      await tx.activity.updateMany({
        where: { enquiryId: enquiry.id },
        data: { clientId: targetClient.id },
      });

      await tx.activity.create({
        data: {
          type: "STAGE_CHANGE",
          summary: `Won enquiry "${enquiry.title}" converted to Client (${targetClient.clientCode}) & Delivery Handoff created.`,
          outcome: `Quote Ref: ${resolvedQuoteRef || "N/A"}`,
          fromStage: "WON",
          toStage: "CLIENT",
          staffId: user.id,
          companyId: targetClient.companyId,
          contactId: resolvedPrimaryContactId,
          enquiryId: enquiry.id,
          clientId: targetClient.id,
        },
      });

      return { client: targetClient, handoff };
    });

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === "EXISTING_CLIENT_REQUIRED") {
        return NextResponse.json(
          { error: "Please select an existing client." },
          { status: 400 }
        );
      }
      if (error.message === "EXISTING_CLIENT_NOT_FOUND") {
        return NextResponse.json(
          { error: "Selected existing client was not found." },
          { status: 404 }
        );
      }
    }
    return handleApiError(error);
  }
}
