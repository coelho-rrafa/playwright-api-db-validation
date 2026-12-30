import {
  KNOWN_VARIANTS,
  ResolverError,
  type Catalog,
  type CouponConfig,
  type DiscountMetadata,
  type Variant,
} from "./types.js";

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export interface DiscountInput {
  variant: string;
  couponCode: string | undefined;
  subtotalCents: number;
  referenceDate: string;
  catalog: Catalog;
}

export interface DiscountResult {
  variant: Variant;
  discountCents: number;
  discountMeta: DiscountMetadata | null;
}

export function validateReferenceDate(referenceDate: string): void {
  if (!ISO_DATE_PATTERN.test(referenceDate)) {
    throw new ResolverError(
      "INVALID_REFERENCE_DATE",
      `Data de referência inválida: "${referenceDate}". Use o formato YYYY-MM-DD.`,
    );
  }
  const [yearStr, monthStr, dayStr] = referenceDate.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1970) {
    throw new ResolverError(
      "INVALID_REFERENCE_DATE",
      `Data de referência fora de intervalo válido: "${referenceDate}".`,
    );
  }
}

export function assertKnownVariant(variant: string): Variant {
  if (!(KNOWN_VARIANTS as readonly string[]).includes(variant)) {
    throw new ResolverError(
      "UNKNOWN_VARIANT",
      `Variante desconhecida: "${variant}". Variantes válidas: ${KNOWN_VARIANTS.join(", ")}.`,
    );
  }
  return variant as Variant;
}

function findCoupon(catalog: Catalog, couponCode: string): CouponConfig | undefined {
  return catalog.coupons.find((coupon) => coupon.code === couponCode);
}

export function calculateDiscount(input: DiscountInput): DiscountResult {
  const variant = assertKnownVariant(input.variant);
  validateReferenceDate(input.referenceDate);

  if (variant === "sem_cupom") {
    if (input.couponCode !== undefined) {
      throw new ResolverError(
        "COUPON_NOT_ALLOWED_FOR_VARIANT",
        `Variante "sem_cupom" não aceita cupom (recebido: "${input.couponCode}").`,
      );
    }
    return {
      variant,
      discountCents: 0,
      discountMeta: null,
    };
  }

  if (input.couponCode === undefined || input.couponCode.trim().length === 0) {
    throw new ResolverError(
      "COUPON_REQUIRED",
      `Variante "${variant}" exige um couponCode declarado.`,
    );
  }

  const coupon = findCoupon(input.catalog, input.couponCode);
  if (!coupon) {
    throw new ResolverError(
      "COUPON_NOT_FOUND",
      `Cupom inexistente no catálogo: "${input.couponCode}".`,
    );
  }

  if (coupon.expiresAt < input.referenceDate) {
    throw new ResolverError(
      "COUPON_EXPIRED",
      `Cupom expirado: "${coupon.code}" venceu em ${coupon.expiresAt} (data de referência: ${input.referenceDate}).`,
    );
  }

  if (variant === "cupom_invalido") {
    throw new ResolverError(
      "VARIANT_CONDITION_NOT_MET",
      `Variante "cupom_invalido" esperava cupom inexistente ou expirado, mas "${coupon.code}" está válido em ${input.referenceDate}.`,
    );
  }

  if (input.subtotalCents < coupon.minSubtotalCents) {
    throw new ResolverError(
      "COUPON_MIN_SUBTOTAL_NOT_MET",
      `Cupom "${coupon.code}" exige subtotal mínimo de ${coupon.minSubtotalCents} centavos (subtotal atual: ${input.subtotalCents}).`,
    );
  }

  if (variant === "abaixo_do_minimo") {
    throw new ResolverError(
      "VARIANT_CONDITION_NOT_MET",
      `Variante "abaixo_do_minimo" esperava subtotal menor que ${coupon.minSubtotalCents} centavos, mas o subtotal atual é ${input.subtotalCents}.`,
    );
  }

  // Arredondamento com Math.round documentado como placeholder no catálogo e no manifesto
  const rawDiscountCents = Math.round((input.subtotalCents * coupon.percent) / 100);
  const capApplied = rawDiscountCents > coupon.capCents;
  const discountCents = capApplied ? coupon.capCents : rawDiscountCents;

  if (variant === "cupom_com_teto" && !capApplied) {
    throw new ResolverError(
      "VARIANT_CONDITION_NOT_MET",
      `Variante "cupom_com_teto" esperava desconto bruto (${rawDiscountCents}) maior que o teto (${coupon.capCents}).`,
    );
  }

  return {
    variant,
    discountCents,
    discountMeta: {
      couponCode: coupon.code,
      percent: coupon.percent,
      capCents: coupon.capCents,
      minSubtotalCents: coupon.minSubtotalCents,
      rawDiscountCents,
      capApplied,
    },
  };
}
