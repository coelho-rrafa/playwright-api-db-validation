import type { OrderItemRecord, OrderStatus } from "../db/index.js";
import type { DiscountMetadata } from "../resolver/index.js";

export interface CreateOrderItemRequest {
  productId: string;
  quantity: number;
  unitPriceCents?: number;
}

export interface CreateOrderRequest {
  customerId: string;
  items: CreateOrderItemRequest[];
  couponCode?: string | null;
  paymentMethod?: string;
  referenceDate?: string;
}

export interface OrderResponse {
  id: string;
  status: OrderStatus;
  customerId: string;
  paymentMethod: string;
  couponCode: string | null;
  referenceDate: string;
  roundingPolicy: {
    formula: "Math.round";
    status: "placeholder";
  };
  items: OrderItemRecord[];
  subtotalCents: number;
  discountCents: number;
  discountMeta: DiscountMetadata | null;
  totalCents: number;
  createdAt: string;
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
  };
}
