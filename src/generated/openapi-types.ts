// Generated from openapi.json by packages/cloud-pricing/scripts/generate-types.mjs.
// Do not edit by hand; run `npm --prefix packages/cloud-pricing run generate:types`.

export const VERSION = "0.3.0" as const;
export const API_ORIGIN = "https://cloud-pricing.undefined83.com" as const;
export const API_PAGE_SIZES = [10,20,50,100,200,500] as const;

export type PriceOption = {
  source_option_key: string;
  currency: string;
  kind: string;
  commitment_months: number | null;
  billing_period_months: number | null;
  intro_period_total: number | null;
  regular_period_total: number | null;
  intro_duration_months: number | null;
  discount_percent: number | null;
  recurring_hour: number | null;
  upfront_price: number | null;
  setup_fee: number | null;
  renewal_period_months: number | null;
  renewal_period_total: number | null;
  payment_option: string | null;
  price_basis: string | null;
  eligibility: string | null;
  source_url: string | null;
  captured_at: string | null;
};

export type OfferNetwork = {
  included_egress_bytes: number | null;
  traffic_period_months: number | null;
  port_mbps: number | null;
  port_baseline_mbps: number | null;
  traffic_mode: string | null;
  traffic_scope: string | null;
  traffic_notes: string | null;
  port_kind: string | null;
  network_notes: string | null;
  traffic_source_url: string | null;
  traffic_captured_at: string | null;
  network_source_url: string | null;
  network_captured_at: string | null;
};

export type Offer = {
  priceOptions: PriceOption[];
  network: OfferNetwork;
  id: number;
  provider: string;
  providerName: string;
  typeName: string;
  vcpu: number;
  memoryGib: number;
  diskGb: number | null;
  arch: "x86" | "arm";
  cpuKind: "shared" | "dedicated";
  gpu?: {
    count: number;
    model: string;
    memoryGib: number | null;
    family: string;
  };
  regionCode: string;
  locationId: string;
  city: string;
  country: string;
  currency: string;
  priceMonth: number;
  priceHour: number | null;
  priceMonthUsd: number | null;
  priceHourUsd: number | null;
  priceMonthEur: number;
  eurOfficial: boolean;
  priceHourEur: number | null;
  localMonth: number | null;
  localHour: number | null;
  diskMonthEur: number | null;
  diskMonthUsd: number | null;
  ipv4MonthEur: number | null;
  ipv4MonthUsd: number | null;
  ipv4Terms?: "included" | "charged" | "unavailable" | "unknown";
  disk?: {
    sizeGb: number;
    type: string;
    tier: string | null;
    minGb: number;
    rateEur: number | null;
    rateUsd: number | null;
  };
  promoMonth?: number;
  promoMonthEur?: number;
  promoTermMonths?: number;
  unavailableSince: string | null;
  orderable?: boolean;
  asOf: string | null;
  availability: "available" | "unavailable" | "unknown";
  shown?: {
    currency: string;
    month: number;
    hour: number | null;
    total: number;
  };
  benchmark?: {
    single: number;
    multi: number | null;
  };
};

export type ApiErrorBody = {
  error: string;
  code?: "too_many_offers";
};

export type HttpError = {
  message: string;
};

export type OffersResponse = {
  filters: {
    vcpu: [number, number | null];
    memory: [number, number | null];
    disk?: [number, number | null];
    price?: [number, number | null];
    priceHour?: [number, number | null];
    loc: string[];
    prov?: string[];
    cpu?: "shared" | "dedicated";
    gpu?: boolean;
    vram?: [number, number | null];
    gpus?: [number, number | null];
    model?: string[];
    onlyAvailable?: boolean;
    onlyConfirmed?: boolean;
    q?: string;
    page: number;
    size?: 10 | 20 | 50 | 100 | 200 | 500;
    sort?: 
      | "price"
      | "-price"
      | "instance"
      | "-instance"
      | "vcpu"
      | "-vcpu"
      | "memory"
      | "-memory"
      | "-change"
      | "change"
      | "-value"
      | "value"
      | "-tflops"
      | "tflops"
      | "-tfvalue"
      | "tfvalue";
  };
  total: number;
  page: number;
  pageSize: number;
  nextCursor?: string | null;
  offers: Offer[];
};

export type Availability = Offer['availability'];
