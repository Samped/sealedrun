import { prisma } from "./db.js";
import { AGENT_TEMPLATES } from "./templates.js";

/** Ensure platform catalog agents exist (owned by a system user). */
export async function seedPlatformCatalog() {
  const email = "platform@sealedrun.local";
  const user = await prisma.user.upsert({
    where: { email },
    create: { email },
    update: {},
  });

  for (const t of Object.values(AGENT_TEMPLATES)) {
    const existing = await prisma.agentProfile.findFirst({
      where: { userId: user.id, template: t.id, visibility: "catalog" },
    });
    if (existing) {
      // Keep catalog rows in sync with the pinned template (name + compose hash + on-chain id + price).
      if (
        existing.name !== t.name ||
        existing.priceUsdc !== t.defaultPriceUsdc ||
        existing.composeHash !== t.composeHash ||
        existing.onChainAgentId !== t.defaultOnChainAgentId
      ) {
        await prisma.agentProfile.update({
          where: { id: existing.id },
          data: {
            name: t.name,
            priceUsdc: t.defaultPriceUsdc,
            composeHash: t.composeHash,
            onChainAgentId: t.defaultOnChainAgentId,
          },
        });
      }
      continue;
    }
    await prisma.agentProfile.create({
      data: {
        userId: user.id,
        template: t.id,
        composeHash: t.composeHash,
        name: t.name,
        visibility: "catalog",
        publisherAddress: null,
        priceUsdc: t.defaultPriceUsdc,
        onChainAgentId: t.defaultOnChainAgentId,
      },
    });
  }
}
