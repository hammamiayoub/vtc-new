/**
 * Logique pure de l'écran d'administration de la grille tarifaire :
 * conversion formulaire <-> configuration JSON (format de pricing_config), validation et aperçu des prix.
 * La base revalide tout (pricing_validate_config) : cette validation sert à guider la saisie.
 */

import {
  DEFAULT_LONG_RANGE,
  DEFAULT_MIN_NON_TAXI_ONE_WAY_KM,
  DEFAULT_VEHICLE_MULTIPLIERS,
} from './ridePricing';

export interface PricingConfigJson {
  default_pickup_fare_tnd: number;
  pickup_tiers: Array<{ up_to_km: number | null; fare_tnd: number }>;
  km_tiers: Array<{ up_to_km: number | null; rate_per_km: number }>;
  minimum_price_tnd: number;
  night_supplement_percent: number;
  weekend_supplement_percent: number;
  max_supplement_percent: number;
  /** Optionnels : absents des versions antérieures (valeurs embarquées alors). */
  vehicle_multipliers?: Record<string, number>;
  long_range?: {
    vehicle_types: string[];
    search_radius_km: number;
    approach_tranche_km: number;
    approach_tranche_tnd: number;
  };
  min_non_taxi_one_way_km?: number;
}

export interface PricingRow {
  version: number;
  is_active: boolean;
  config: PricingConfigJson;
  note: string | null;
  created_at: string;
}

export interface DraftTier {
  /** Borne haute en km ; chaîne vide pour le dernier palier (sans limite). */
  upTo: string;
  value: string;
}

export interface PricingDraft {
  defaultPickup: string;
  minPrice: string;
  night: string;
  weekend: string;
  max: string;
  pickupTiers: DraftTier[];
  kmTiers: DraftTier[];
  /** Coefficient par type de véhicule. */
  vehicleMultipliers: Array<{ type: string; value: string }>;
  /** Types de véhicule concernés par la longue distance, séparés par des virgules. */
  longRangeTypes: string;
  longRangeRadiusKm: string;
  approachTrancheKm: string;
  approachTrancheTnd: string;
  minNonTaxiKm: string;
  note: string;
}

const str = (n: number | null | undefined): string => (n === null || n === undefined ? '' : String(n));

const VEHICLE_TYPE_PATTERN = /^[a-z][a-z_]{1,29}$/;

export const VEHICLE_TYPE_LABELS: Record<string, string> = {
  sedan: 'Berline',
  taxi: 'Taxi',
  suv: 'SUV',
  pickup: 'Pickup',
  van: 'Van',
  minibus: 'Minibus',
  bus: 'Bus',
  truck: 'Camion',
  utility: 'Utilitaire',
  limousine: 'Limousine',
};

export function configToDraft(config: PricingConfigJson, note = ''): PricingDraft {
  // Valeurs embarquées pour toute clé absente (versions antérieures), puis valeurs de la version.
  const multipliers = { ...DEFAULT_VEHICLE_MULTIPLIERS, ...(config.vehicle_multipliers ?? {}) };
  const longRange = config.long_range ?? {
    vehicle_types: DEFAULT_LONG_RANGE.vehicleTypes,
    search_radius_km: DEFAULT_LONG_RANGE.searchRadiusKm,
    approach_tranche_km: DEFAULT_LONG_RANGE.approachTrancheKm,
    approach_tranche_tnd: DEFAULT_LONG_RANGE.approachTrancheTnd,
  };
  return {
    vehicleMultipliers: Object.entries(multipliers).map(([type, value]) => ({ type, value: str(value) })),
    longRangeTypes: longRange.vehicle_types.join(', '),
    longRangeRadiusKm: str(longRange.search_radius_km),
    approachTrancheKm: str(longRange.approach_tranche_km),
    approachTrancheTnd: str(longRange.approach_tranche_tnd),
    minNonTaxiKm: str(config.min_non_taxi_one_way_km ?? DEFAULT_MIN_NON_TAXI_ONE_WAY_KM),
    defaultPickup: str(config.default_pickup_fare_tnd),
    minPrice: str(config.minimum_price_tnd),
    night: str(config.night_supplement_percent),
    weekend: str(config.weekend_supplement_percent),
    max: str(config.max_supplement_percent),
    pickupTiers: config.pickup_tiers.map((t) => ({ upTo: str(t.up_to_km), value: str(t.fare_tnd) })),
    kmTiers: config.km_tiers.map((t) => ({ upTo: str(t.up_to_km), value: str(t.rate_per_km) })),
    note,
  };
}

/** Accepte « 1,5 » comme « 1.5 ». Retourne NaN si vide ou invalide. */
export function parseNumber(value: string): number {
  const trimmed = value.trim().replace(',', '.');
  if (trimmed === '') return NaN;
  return Number(trimmed);
}

function tiersFromDraft<T>(
  label: string,
  tiers: DraftTier[],
  valueLabel: string,
  maxValue: number,
  build: (upTo: number | null, value: number) => T,
  errors: string[],
): T[] {
  const out: T[] = [];
  let prev = 0;
  tiers.forEach((tier, i) => {
    const n = i + 1;
    const value = parseNumber(tier.value);
    if (!Number.isFinite(value) || value < 0 || value > maxValue) {
      errors.push(`${label}, palier ${n} : ${valueLabel} doit être un nombre entre 0 et ${maxValue}.`);
    }
    const isLast = i === tiers.length - 1;
    if (isLast) {
      out.push(build(null, value));
      return;
    }
    const upTo = parseNumber(tier.upTo);
    if (!Number.isFinite(upTo) || upTo <= prev) {
      errors.push(`${label}, palier ${n} : la borne en km doit être supérieure à la précédente (${prev}).`);
    } else {
      prev = upTo;
    }
    out.push(build(upTo, value));
  });
  return out;
}

export function draftToConfig(draft: PricingDraft): { config: PricingConfigJson | null; errors: string[] } {
  const errors: string[] = [];
  const num = (value: string, label: string, max: number): number => {
    const n = parseNumber(value);
    if (!Number.isFinite(n) || n < 0 || n > max) errors.push(`${label} doit être un nombre entre 0 et ${max}.`);
    return n;
  };

  const defaultPickup = num(draft.defaultPickup, 'La prise en charge par défaut', 200);
  const minPrice = num(draft.minPrice, 'Le prix minimum', 500);
  const night = num(draft.night, 'Le supplément de nuit', 100);
  const weekend = num(draft.weekend, 'Le supplément week-end', 100);
  const max = num(draft.max, 'Le plafond des suppléments', 200);

  const pickupTiers = tiersFromDraft(
    'Prise en charge',
    draft.pickupTiers,
    'le tarif',
    500,
    (up_to_km, fare_tnd) => ({ up_to_km, fare_tnd }),
    errors,
  );
  const kmTiers = tiersFromDraft(
    'Tarif au km',
    draft.kmTiers,
    'le tarif au km',
    50,
    (up_to_km, rate_per_km) => ({ up_to_km, rate_per_km }),
    errors,
  );

  const vehicleMultipliers: Record<string, number> = {};
  for (const row of draft.vehicleMultipliers) {
    const value = parseNumber(row.value);
    if (!Number.isFinite(value) || value < 0.5 || value > 20) {
      errors.push(`Coefficient ${VEHICLE_TYPE_LABELS[row.type] ?? row.type} : doit être un nombre entre 0,5 et 20.`);
    }
    vehicleMultipliers[row.type] = value;
  }

  const longRangeTypes = draft.longRangeTypes
    .split(/[,\s;]+/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  const badType = longRangeTypes.find((t) => !VEHICLE_TYPE_PATTERN.test(t));
  if (badType) errors.push(`Longue distance : type de véhicule « ${badType} » incorrect (lettres minuscules et _ uniquement).`);
  const radius = parseNumber(draft.longRangeRadiusKm);
  if (!Number.isFinite(radius) || radius < 1 || radius > 500) errors.push('Longue distance : le rayon de recherche doit être entre 1 et 500 km.');
  const trancheKm = parseNumber(draft.approachTrancheKm);
  if (!Number.isFinite(trancheKm) || trancheKm < 1 || trancheKm > 500) errors.push('Longue distance : la tranche d’approche doit être entre 1 et 500 km.');
  const trancheTnd = parseNumber(draft.approachTrancheTnd);
  if (!Number.isFinite(trancheTnd) || trancheTnd < 0 || trancheTnd > 500) errors.push('Longue distance : le supplément par tranche doit être entre 0 et 500 TND.');
  const minNonTaxi = parseNumber(draft.minNonTaxiKm);
  if (!Number.isFinite(minNonTaxi) || minNonTaxi < 0 || minNonTaxi > 200) errors.push('La distance aller minimale (hors taxi) doit être entre 0 et 200 km.');

  if (errors.length > 0) return { config: null, errors };
  return {
    config: {
      vehicle_multipliers: vehicleMultipliers,
      long_range: {
        vehicle_types: longRangeTypes,
        search_radius_km: radius,
        approach_tranche_km: trancheKm,
        approach_tranche_tnd: trancheTnd,
      },
      min_non_taxi_one_way_km: minNonTaxi,
      default_pickup_fare_tnd: defaultPickup,
      pickup_tiers: pickupTiers,
      km_tiers: kmTiers,
      minimum_price_tnd: minPrice,
      night_supplement_percent: night,
      weekend_supplement_percent: weekend,
      max_supplement_percent: max,
    },
    errors,
  };
}

/** Prix de base d'un trajet (berline, chauffeur proche, sans supplément ni arrondi) avec cette grille. */
export function previewBasePrice(config: PricingConfigJson, distanceKm: number): number {
  let prev = 0;
  let total = 0;
  for (const tier of config.km_tiers) {
    const cap = tier.up_to_km ?? Infinity;
    const segment = Math.min(distanceKm, cap) - prev;
    if (segment > 0) total += segment * tier.rate_per_km;
    prev = cap;
    if (distanceKm <= cap) break;
  }
  return Math.max(config.minimum_price_tnd, config.default_pickup_fare_tnd + total);
}

/**
 * Prix client indicatif d'un trajet pour un type de véhicule avec cette grille : chauffeur proche, aller simple,
 * hors suppléments horaires. Applique la distance minimale facturée (hors taxi) et le coefficient véhicule,
 * puis l'arrondi au dinar supérieur du site.
 */
export function previewVehiclePrice(config: PricingConfigJson, vehicleType: string, distanceKm: number): number {
  const minKm = config.min_non_taxi_one_way_km ?? DEFAULT_MIN_NON_TAXI_ONE_WAY_KM;
  const billableKm = vehicleType === 'taxi' ? distanceKm : Math.max(distanceKm, minKm);
  const multiplier = { ...DEFAULT_VEHICLE_MULTIPLIERS, ...(config.vehicle_multipliers ?? {}) }[vehicleType] ?? 1;
  return Math.ceil(Math.round(previewBasePrice(config, billableKm) * multiplier * 100) / 100);
}

/** Types de véhicule d'une configuration (valeurs embarquées + clés de la grille), dans l'ordre d'affichage. */
export function previewVehicleTypes(config: PricingConfigJson): string[] {
  return Object.keys({ ...DEFAULT_VEHICLE_MULTIPLIERS, ...(config.vehicle_multipliers ?? {}) });
}

export const PREVIEW_TRIPS: Array<{ label: string; km: number }> = [
  { label: 'Course courte', km: 5 },
  { label: 'Trajet urbain', km: 10 },
  { label: 'Aéroport Tunis-Carthage → Gammarth', km: 17 },
  { label: 'Aéroport Tunis-Carthage → Borj Cédria', km: 32 },
  { label: 'Tunis → Hammamet', km: 65 },
  { label: 'Tunis → Sousse', km: 140 },
];
