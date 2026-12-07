/** Grille tarifaire VTC TuniDrive (alignée sur l'application mobile). */

/** Prise en charge selon la distance à vide chauffeur → point de départ (grille v2 ; remplacée par la grille active de la base). */
export const DRIVER_PICKUP_FARE_TIERS: Array<{ upToKm: number; fareTnd: number; label: string }> = [
  { upToKm: 10, fareTnd: 3, label: '< 10 km' },
  { upToKm: 30, fareTnd: 6, label: '10–30 km' },
  { upToKm: 50, fareTnd: 10, label: '30–50 km' },
  { upToKm: Infinity, fareTnd: 15, label: '50 km+' },
];

/** Coefficients véhicule embarqués (repli) ; surchargés clé par clé par la grille de la base (vehicle_multipliers). */
export const DEFAULT_VEHICLE_MULTIPLIERS: Readonly<Record<string, number>> = {
  sedan: 1.0,
  taxi: 1.0,
  suv: 1.0,
  pickup: 1.25,
  van: 1.875, // +25 % vs base 1,5
  minibus: 3.125, // +25 % vs base 2,5
  bus: 4.375, // +25 % vs base 3,5
  truck: 1.5,
  utility: 1.25,
  limousine: 2.5,
};

export interface LongRangeConfig {
  vehicleTypes: string[];
  searchRadiusKm: number;
  approachTrancheKm: number;
  approachTrancheTnd: number;
}

/** Van, minibus et bus : visibles jusqu'à 150 km, avec un supplément fixe par tranche de 50 km atteinte (repli). */
export const DEFAULT_LONG_RANGE: Readonly<LongRangeConfig> = {
  vehicleTypes: ['van', 'minibus', 'bus'],
  searchRadiusKm: 150,
  approachTrancheKm: 50,
  approachTrancheTnd: 30,
};

/** Distance aller minimale facturée pour les véhicules autres que taxi (repli). */
export const DEFAULT_MIN_NON_TAXI_ONE_WAY_KM = 20;

let vehicleMultipliers: Record<string, number> = { ...DEFAULT_VEHICLE_MULTIPLIERS };
let longRange: LongRangeConfig = { ...DEFAULT_LONG_RANGE, vehicleTypes: [...DEFAULT_LONG_RANGE.vehicleTypes] };
let minNonTaxiOneWayKm = DEFAULT_MIN_NON_TAXI_ONE_WAY_KM;

export function getVehicleMultipliers(): Readonly<Record<string, number>> {
  return vehicleMultipliers;
}

export function getVehicleMultiplier(vehicleType?: string | null): number {
  if (!vehicleType) return 1.0;
  return vehicleMultipliers[vehicleType] ?? 1.0;
}

export function getLongRangeConfig(): Readonly<LongRangeConfig> {
  return longRange;
}

export function getMinNonTaxiOneWayKm(): number {
  return minNonTaxiOneWayKm;
}

export function isLongRangeVehicleType(vehicleType?: string | null): boolean {
  return vehicleType != null && longRange.vehicleTypes.includes(vehicleType);
}

/**
 * Supplément ajouté au prix total, sans coefficient véhicule : une tranche (30 TND par défaut) par tranche
 * de 50 km atteinte entre le chauffeur et le départ (0 sous 50 km, 30 dès 50 km, 60 dès 100 km…).
 */
export function computeLongRangeApproachSurchargeTnd(
  driverToPickupKm: number | undefined,
  vehicleType?: string | null,
): number {
  if (!isLongRangeVehicleType(vehicleType)) return 0;
  const { approachTrancheKm, approachTrancheTnd } = longRange;
  if (
    driverToPickupKm == null
    || !Number.isFinite(driverToPickupKm)
    || driverToPickupKm < approachTrancheKm
  ) {
    return 0;
  }
  const tranches = Math.floor(driverToPickupKm / approachTrancheKm);
  return tranches * approachTrancheTnd;
}

/**
 * Valeurs courantes de la grille. Ce sont des « live bindings » : applyRidePricingGrid() les remplace
 * quand la grille de la base est chargée (voir pricingConfig.ts). Sans réseau : grille v2 embarquée
 * (le site ne passe pas par le dispatch serveur : aucune dépendance à la version de grille).
 */

/** Prise en charge par défaut (estimation avant sélection du chauffeur). */
export let RIDE_DEFAULT_PICKUP_FARE_TND = 3;

/** @deprecated Utiliser RIDE_DEFAULT_PICKUP_FARE_TND ou computeDriverPickupFareTnd. */
export let RIDE_BASE_FARE_TND = RIDE_DEFAULT_PICKUP_FARE_TND;

export let RIDE_MIN_PRICE_TND = 8;

export interface RideDistanceTier {
  maxKm: number;
  rate: number;
  label: string;
}

/** Tranches progressives (km facturés dans chaque palier) — maxKm = largeur de la tranche. */
export const RIDE_DISTANCE_TIERS: RideDistanceTier[] = [
  { maxKm: 15, rate: 1.0, label: '0–15 km' },
  { maxKm: 35, rate: 0.9, label: '15–50 km' },
  { maxKm: 50, rate: 0.85, label: '50–100 km' },
  { maxKm: 150, rate: 0.8, label: '100–250 km' },
  { maxKm: Infinity, rate: 0.75, label: '250+ km' },
];

/** Bornes hautes cumulées (km) de chaque tranche, pour le tarif indicatif au km. */
let rideTierUpperBounds: number[] = [15, 50, 100, 250, Infinity];

export interface RidePricingGrid {
  version: number;
  defaultPickupFareTnd: number;
  pickupTiers: Array<{ upToKm: number; fareTnd: number }>;
  kmTiers: Array<{ upToKm: number; ratePerKm: number }>;
  minimumPriceTnd: number;
  /** Suppléments horaires (absents d'anciennes réponses : les valeurs courantes sont alors conservées). */
  nightSupplementPercent?: number;
  weekendSupplementPercent?: number;
  maxSupplementPercent?: number;
  /** Absents des versions antérieures : on garde alors les valeurs embarquées pour chaque clé manquante. */
  vehicleMultipliers?: Record<string, number>;
  longRange?: LongRangeConfig;
  minNonTaxiOneWayKm?: number;
}

let rideNightSupplementPercent = 15;
let rideWeekendSupplementPercent = 10;
let rideMaxSupplementPercent = 25;

/** Suppléments nuit / week-end de la grille courante. */
export function getRideSupplementPercents(): { night: number; weekend: number; max: number } {
  return { night: rideNightSupplementPercent, weekend: rideWeekendSupplementPercent, max: rideMaxSupplementPercent };
}

let ridePricingVersion = 2;
let ridePricingFromDatabase = false;
const gridListeners = new Set<() => void>();

export function getRidePricingVersion(): number {
  return ridePricingVersion;
}

/** Version de grille issue de la base, ou null si la grille historique embarquée est utilisée. */
export function getRidePricingVersionFromDatabase(): number | null {
  return ridePricingFromDatabase ? ridePricingVersion : null;
}

export function subscribeRidePricing(listener: () => void): () => void {
  gridListeners.add(listener);
  return () => gridListeners.delete(listener);
}

/** Remplace la grille courante (en place, pour que les imports existants voient les nouvelles valeurs). */
export function applyRidePricingGrid(grid: RidePricingGrid): void {
  RIDE_DEFAULT_PICKUP_FARE_TND = grid.defaultPickupFareTnd;
  RIDE_BASE_FARE_TND = grid.defaultPickupFareTnd;
  RIDE_MIN_PRICE_TND = grid.minimumPriceTnd;
  if (grid.nightSupplementPercent !== undefined) rideNightSupplementPercent = grid.nightSupplementPercent;
  if (grid.weekendSupplementPercent !== undefined) rideWeekendSupplementPercent = grid.weekendSupplementPercent;
  if (grid.maxSupplementPercent !== undefined) rideMaxSupplementPercent = grid.maxSupplementPercent;

  // Toujours repartir des valeurs embarquées : une grille sans ces clés ne doit pas hériter de la précédente.
  vehicleMultipliers = { ...DEFAULT_VEHICLE_MULTIPLIERS, ...(grid.vehicleMultipliers ?? {}) };
  longRange = grid.longRange
    ? { ...grid.longRange, vehicleTypes: [...grid.longRange.vehicleTypes] }
    : { ...DEFAULT_LONG_RANGE, vehicleTypes: [...DEFAULT_LONG_RANGE.vehicleTypes] };
  minNonTaxiOneWayKm = grid.minNonTaxiOneWayKm ?? DEFAULT_MIN_NON_TAXI_ONE_WAY_KM;

  DRIVER_PICKUP_FARE_TIERS.length = 0;
  grid.pickupTiers.forEach((t, i) => {
    const prev = i === 0 ? 0 : grid.pickupTiers[i - 1].upToKm;
    const label = !Number.isFinite(t.upToKm)
      ? `${prev} km+`
      : i === 0
        ? `< ${t.upToKm} km`
        : `${prev}–${t.upToKm} km`;
    DRIVER_PICKUP_FARE_TIERS.push({ upToKm: t.upToKm, fareTnd: t.fareTnd, label });
  });

  RIDE_DISTANCE_TIERS.length = 0;
  rideTierUpperBounds = grid.kmTiers.map((t) => t.upToKm);
  grid.kmTiers.forEach((t, i) => {
    const prev = i === 0 ? 0 : grid.kmTiers[i - 1].upToKm;
    RIDE_DISTANCE_TIERS.push({
      maxKm: Number.isFinite(t.upToKm) ? t.upToKm - prev : Infinity,
      rate: t.ratePerKm,
      label: Number.isFinite(t.upToKm) ? `${prev}–${t.upToKm} km` : `${prev}+ km`,
    });
  });

  ridePricingVersion = grid.version;
  ridePricingFromDatabase = true;
  gridListeners.forEach((l) => l());
}

export interface ProgressivePriceBreakdownRow {
  label: string;
  km: number;
  rate: number;
  subtotal: number;
}

export interface ProgressivePriceBreakdown {
  rows: ProgressivePriceBreakdownRow[];
  baseFare: number;
  distanceSubtotal: number;
  subtotalBeforeMin: number;
  appliedMinimum: boolean;
  subtotal: number;
  driverToPickupKm?: number;
}

/** Prise en charge TND selon la distance chauffeur → point de départ. */
export function computeDriverPickupFareTnd(driverToPickupKm: number): number {
  if (driverToPickupKm < 0 || !Number.isFinite(driverToPickupKm)) {
    return RIDE_DEFAULT_PICKUP_FARE_TND;
  }

  for (const tier of DRIVER_PICKUP_FARE_TIERS) {
    if (driverToPickupKm < tier.upToKm) {
      return tier.fareTnd;
    }
  }

  return DRIVER_PICKUP_FARE_TIERS[DRIVER_PICKUP_FARE_TIERS.length - 1].fareTnd;
}

function resolvePickupFareTnd(driverToPickupKm?: number): number {
  if (driverToPickupKm != null && Number.isFinite(driverToPickupKm)) {
    return computeDriverPickupFareTnd(driverToPickupKm);
  }
  return RIDE_DEFAULT_PICKUP_FARE_TND;
}

export function getDriverPickupFareSummaryText(): string {
  return DRIVER_PICKUP_FARE_TIERS.map(
    (tier) => `${tier.fareTnd} TND (${tier.label})`,
  ).join(' • ');
}

export function getProgressivePriceBreakdown(
  distanceKm: number,
  driverToPickupKm?: number,
): ProgressivePriceBreakdown {
  let remaining = Math.max(0, distanceKm);
  const rows: ProgressivePriceBreakdownRow[] = [];

  for (const tier of RIDE_DISTANCE_TIERS) {
    if (remaining <= 0) break;
    const km = tier.maxKm === Infinity ? remaining : Math.min(remaining, tier.maxKm);
    remaining -= km;
    if (km > 0) {
      rows.push({
        label: tier.label,
        km,
        rate: tier.rate,
        subtotal: Math.round(km * tier.rate * 100) / 100,
      });
    }
  }

  const pickupFare = resolvePickupFareTnd(driverToPickupKm);
  const distanceSubtotal = Math.round(rows.reduce((sum, row) => sum + row.subtotal, 0) * 100) / 100;
  const subtotalBeforeMin = Math.round((pickupFare + distanceSubtotal) * 100) / 100;
  const appliedMinimum = subtotalBeforeMin < RIDE_MIN_PRICE_TND;
  const subtotal = appliedMinimum ? RIDE_MIN_PRICE_TND : subtotalBeforeMin;

  return {
    rows,
    baseFare: pickupFare,
    distanceSubtotal,
    subtotalBeforeMin,
    appliedMinimum,
    subtotal,
    driverToPickupKm,
  };
}

/** Prix distance + prise en charge, avec plancher minimum (hors multiplicateur véhicule). */
export function calculateProgressiveDistancePrice(
  distanceKm: number,
  driverToPickupKm?: number,
): number {
  return getProgressivePriceBreakdown(distanceKm, driverToPickupKm).subtotal;
}

/** Tarif indicatif au km selon la distance totale (affichage récapitulatif). */
export function getIndicativePricePerKm(distanceKm: number): { price: number; discount: string } {
  const index = rideTierUpperBounds.findIndex((upTo) => distanceKm < upTo);
  const tier = RIDE_DISTANCE_TIERS[index === -1 ? RIDE_DISTANCE_TIERS.length - 1 : index];
  return { price: tier.rate, discount: '' };
}
