export type Variant =
  | "sem_cupom"
  | "cupom_valido"
  | "cupom_com_teto"
  | "abaixo_do_minimo"
  | "cupom_invalido";

export const KNOWN_VARIANTS: readonly Variant[] = [
  "sem_cupom",
  "cupom_valido",
  "cupom_com_teto",
  "abaixo_do_minimo",
  "cupom_invalido",
] as const;

export type ResolverErrorCode =
  | "INVALID_SCENARIO"
  | "INVALID_ITEMS"
  | "CUSTOMER_NOT_FOUND"
  | "PRODUCT_NOT_FOUND"
  | "PAYMENT_METHOD_NOT_FOUND"
  | "OVERRIDE_NOT_ALLOWED"
  | "OVERRIDE_OUT_OF_RANGE"
  | "OVERRIDE_INVALID_VALUE"
  | "UNKNOWN_VARIANT"
  | "VARIANT_CONDITION_NOT_MET"
  | "COUPON_REQUIRED"
  | "COUPON_NOT_ALLOWED_FOR_VARIANT"
  | "COUPON_NOT_FOUND"
  | "COUPON_EXPIRED"
  | "COUPON_MIN_SUBTOTAL_NOT_MET"
  | "INVALID_REFERENCE_DATE"
  | "UNKNOWN_FIELD";

export class ResolverError extends Error {
  readonly code: ResolverErrorCode;

  constructor(code: ResolverErrorCode, message: string) {
    super(message);
    this.name = "ResolverError";
    this.code = code;
  }
}

export interface RangeConfig {
  min: number;
  max: number;
  status: string;
}

export interface CustomerConfig {
  id: string;
  name: string;
  tier: string;
}

export interface ProductConfig {
  id: string;
  name: string;
  basePriceCents: number;
}

export interface PaymentMethodConfig {
  id: string;
  label: string;
}

export interface CouponConfig {
  code: string;
  percent: number;
  capCents: number;
  minSubtotalCents: number;
  expiresAt: string;
}

export interface Catalog {
  _meta: {
    domain: string;
    currency: string;
    monetaryUnit: "cents";
    roundingPolicy: "Math.round";
    roundingPolicyStatus: "placeholder";
    note: string;
  };
  defaults: {
    paymentMethod: string;
    referenceDate: string;
    referenceDateStatus: string;
  };
  allowedOverrides: string[];
  allowedOverridesStatus: string;
  ranges: {
    quantity: RangeConfig;
    unitPriceCents: RangeConfig;
  };
  customers: CustomerConfig[];
  products: ProductConfig[];
  paymentMethods: PaymentMethodConfig[];
  coupons: CouponConfig[];
  placeholders: string[];
}

export interface ItemRandomizeOptions {
  quantity?: boolean;
  unitPriceCents?: boolean;
}

export interface ScenarioItemDeclaration {
  productId: string;
  quantity?: number;
  unitPriceCents?: number;
  randomize?: ItemRandomizeOptions;
  overrides?: Record<string, unknown>;
}

export interface ScenarioDeclaration {
  name: string;
  variant: Variant | (string & {});
  customerId: string;
  items: ScenarioItemDeclaration[];
  couponCode?: string;
  paymentMethod?: string;
  seed: number | string;
  referenceDate?: string;
  placeholders?: Record<string, string>;
}

export interface ResolvedItem {
  productId: string;
  productName: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
  randomizedFields: Array<"quantity" | "unitPriceCents">;
  appliedOverrides: Array<"quantity" | "unitPriceCents">;
}

export interface DiscountMetadata {
  couponCode: string;
  percent: number;
  capCents: number;
  minSubtotalCents: number;
  rawDiscountCents: number;
  capApplied: boolean;
}

export interface PlaceholderEntry {
  name: string;
  value: string;
  status: "placeholder";
  effect: "none";
}

export interface ResolvedManifest {
  scenarioName: string;
  variant: Variant;
  seed: number | string;
  referenceDate: string;
  roundingPolicy: {
    formula: "Math.round";
    status: "placeholder";
  };
  choices: {
    customerId: string;
    customerName: string;
    paymentMethod: string;
    paymentMethodSource: "declared" | "default";
    couponCode: string | null;
    items: Array<{
      productId: string;
      requestedQuantity: number | null;
      requestedUnitPriceCents: number | null;
    }>;
  };
  resolvedItems: ResolvedItem[];
  subtotalCents: number;
  discountCents: number;
  discountMeta: DiscountMetadata | null;
  totalCents: number;
  placeholders: PlaceholderEntry[];
}
