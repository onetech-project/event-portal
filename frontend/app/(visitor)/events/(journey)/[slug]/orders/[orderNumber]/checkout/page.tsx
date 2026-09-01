import { CheckoutView } from "@/components/visitor/payment/checkout-view";

/**
 * The QRIS payment screen's route.
 *
 * A server component that awaits its route params and hands them to the view
 * (frontend-architecture-refactor FR-026). It carries no `"use client"` — the screen below it does,
 * and a route file that only unwraps params has no browser requirement of its
 * own. Keeping the directive here would have pushed the boundary one level
 * higher than it needs to be.
 */
export default async function CheckoutPage({
  params,
}: Readonly<{ params: Promise<{ slug: string; orderNumber: string }> }>) {
  const { slug, orderNumber } = await params;
  return <CheckoutView eventSlug={slug} orderNumber={orderNumber} />;
}
