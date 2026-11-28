import { Suspense } from "react";
import { CheckoutView } from "@/components/payment/CheckoutView";
import { Card } from "@/components/ui/Card";

export default function PaymentPage() {
  return (
    <Suspense
      fallback={
        <Card>
          <p className="text-sm text-[#4A5960]">Loading checkout details...</p>
        </Card>
      }
    >
      <CheckoutView />
    </Suspense>
  );
}
