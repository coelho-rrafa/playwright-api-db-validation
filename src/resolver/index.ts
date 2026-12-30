export { resolveScenario } from "./resolve-scenario.js";
export {
  applyCouponDiscount,
  calculateDiscount,
  assertKnownVariant,
  validateReferenceDate,
  type AppliedDiscount,
  type ApplyCouponInput,
} from "./discount.js";
export { createSeededRandom } from "./seeded-random.js";
export {
  KNOWN_VARIANTS,
  ResolverError,
  type Catalog,
  type CouponConfig,
  type CustomerConfig,
  type DiscountMetadata,
  type ItemRandomizeOptions,
  type PaymentMethodConfig,
  type PlaceholderEntry,
  type ProductConfig,
  type RangeConfig,
  type ResolvedItem,
  type ResolvedManifest,
  type ResolverErrorCode,
  type ScenarioDeclaration,
  type ScenarioItemDeclaration,
  type Variant,
} from "./types.js";
