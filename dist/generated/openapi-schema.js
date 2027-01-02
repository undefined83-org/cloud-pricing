// Generated from openapi.json by packages/cloud-pricing/scripts/generate-types.mjs.
// Do not edit by hand; run `npm --prefix packages/cloud-pricing run generate:types`.
export const SCHEMA_DEFS = {
    "PriceOption": {
        "type": "object",
        "properties": {
            "source_option_key": { "type": "string" },
            "currency": { "type": "string" },
            "kind": { "type": "string" },
            "commitment_months": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "billing_period_months": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "intro_period_total": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "regular_period_total": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "intro_duration_months": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "discount_percent": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "recurring_hour": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "upfront_price": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "setup_fee": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "renewal_period_months": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "renewal_period_total": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "payment_option": { "anyOf": [{ "type": "string" }, { "type": "null" }] },
            "price_basis": { "anyOf": [{ "type": "string" }, { "type": "null" }] },
            "eligibility": { "anyOf": [{ "type": "string" }, { "type": "null" }] },
            "source_url": { "anyOf": [{ "type": "string" }, { "type": "null" }] },
            "captured_at": { "anyOf": [{ "type": "string", "format": "date-time" }, { "type": "null" }] }
        },
        "required": [
            "source_option_key",
            "currency",
            "kind",
            "commitment_months",
            "billing_period_months",
            "intro_period_total",
            "regular_period_total",
            "intro_duration_months",
            "discount_percent",
            "recurring_hour",
            "upfront_price",
            "setup_fee",
            "renewal_period_months",
            "renewal_period_total",
            "payment_option",
            "price_basis",
            "eligibility",
            "source_url",
            "captured_at"
        ]
    },
    "OfferNetwork": {
        "type": "object",
        "properties": {
            "included_egress_bytes": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "traffic_period_months": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "port_mbps": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "port_baseline_mbps": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "traffic_mode": { "anyOf": [{ "type": "string" }, { "type": "null" }] },
            "traffic_scope": { "anyOf": [{ "type": "string" }, { "type": "null" }] },
            "traffic_notes": { "anyOf": [{ "type": "string" }, { "type": "null" }] },
            "port_kind": { "anyOf": [{ "type": "string" }, { "type": "null" }] },
            "network_notes": { "anyOf": [{ "type": "string" }, { "type": "null" }] },
            "traffic_source_url": { "anyOf": [{ "type": "string" }, { "type": "null" }] },
            "traffic_captured_at": { "anyOf": [{ "type": "string", "format": "date-time" }, { "type": "null" }] },
            "network_source_url": { "anyOf": [{ "type": "string" }, { "type": "null" }] },
            "network_captured_at": { "anyOf": [{ "type": "string", "format": "date-time" }, { "type": "null" }] }
        },
        "required": [
            "included_egress_bytes",
            "traffic_period_months",
            "port_mbps",
            "port_baseline_mbps",
            "traffic_mode",
            "traffic_scope",
            "traffic_notes",
            "port_kind",
            "network_notes",
            "traffic_source_url",
            "traffic_captured_at",
            "network_source_url",
            "network_captured_at"
        ]
    },
    "Offer": {
        "type": "object",
        "properties": {
            "priceOptions": { "type": "array", "items": { "$ref": "#/components/schemas/PriceOption" } },
            "network": { "$ref": "#/components/schemas/OfferNetwork" },
            "id": { "type": "integer" },
            "provider": { "type": "string" },
            "providerName": { "type": "string" },
            "typeName": { "type": "string" },
            "vcpu": { "type": "number" },
            "memoryGib": { "type": "number" },
            "diskGb": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "arch": { "enum": ["x86", "arm"] },
            "cpuKind": { "enum": ["shared", "dedicated"] },
            "gpu": {
                "type": "object",
                "properties": {
                    "count": { "type": "number" },
                    "model": { "type": "string" },
                    "memoryGib": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
                    "family": { "type": "string" }
                },
                "required": ["count", "model", "memoryGib", "family"]
            },
            "regionCode": { "type": "string" },
            "locationId": { "type": "string" },
            "city": { "type": "string" },
            "country": { "type": "string" },
            "currency": { "type": "string" },
            "priceMonth": { "type": "number" },
            "priceHour": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "priceMonthUsd": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "priceHourUsd": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "priceMonthEur": { "type": "number" },
            "eurOfficial": { "type": "boolean" },
            "priceHourEur": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "localMonth": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "localHour": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "diskMonthEur": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "diskMonthUsd": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "ipv4MonthEur": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "ipv4MonthUsd": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
            "ipv4Terms": { "type": "string", "enum": ["included", "charged", "unavailable", "unknown"] },
            "disk": {
                "type": "object",
                "properties": {
                    "sizeGb": { "type": "number" },
                    "type": { "type": "string" },
                    "tier": { "anyOf": [{ "type": "string" }, { "type": "null" }] },
                    "minGb": { "type": "number" },
                    "rateEur": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
                    "rateUsd": { "anyOf": [{ "type": "number" }, { "type": "null" }] }
                },
                "required": ["sizeGb", "type", "tier", "minGb", "rateEur", "rateUsd"]
            },
            "promoMonth": { "type": "number" },
            "promoMonthEur": { "type": "number" },
            "promoTermMonths": { "type": "number" },
            "unavailableSince": { "anyOf": [{ "type": "string", "format": "date" }, { "type": "null" }] },
            "orderable": { "type": "boolean" },
            "asOf": { "anyOf": [{ "type": "string", "format": "date" }, { "type": "null" }] },
            "availability": { "type": "string", "enum": ["available", "unavailable", "unknown"] },
            "shown": {
                "type": "object",
                "properties": {
                    "currency": { "type": "string" },
                    "month": { "type": "number" },
                    "hour": { "anyOf": [{ "type": "number" }, { "type": "null" }] },
                    "total": { "type": "number" }
                },
                "required": ["currency", "month", "hour", "total"]
            },
            "benchmark": {
                "type": "object",
                "properties": { "single": { "type": "integer" }, "multi": { "anyOf": [{ "type": "integer" }, { "type": "null" }] } },
                "required": ["single", "multi"]
            }
        },
        "required": [
            "priceOptions",
            "network",
            "id",
            "provider",
            "providerName",
            "typeName",
            "vcpu",
            "memoryGib",
            "diskGb",
            "arch",
            "cpuKind",
            "regionCode",
            "locationId",
            "city",
            "country",
            "currency",
            "priceMonth",
            "priceHour",
            "priceMonthUsd",
            "priceHourUsd",
            "priceMonthEur",
            "eurOfficial",
            "priceHourEur",
            "localMonth",
            "localHour",
            "diskMonthEur",
            "diskMonthUsd",
            "ipv4MonthEur",
            "ipv4MonthUsd",
            "unavailableSince",
            "asOf",
            "availability"
        ]
    },
    "Error": {
        "type": "object",
        "properties": { "error": { "type": "string" }, "code": { "type": "string", "enum": ["too_many_offers"] } },
        "required": ["error"]
    },
    "HttpError": { "type": "object", "properties": { "message": { "type": "string" } }, "required": ["message"] }
};
export const OFFERS_RESPONSE_SCHEMA = {
    "type": "object",
    "properties": {
        "filters": {
            "type": "object",
            "properties": {
                "vcpu": {
                    "type": "array",
                    "prefixItems": [{ "type": "number" }, { "anyOf": [{ "type": "number" }, { "type": "null" }] }],
                    "items": false,
                    "minItems": 2,
                    "maxItems": 2
                },
                "memory": {
                    "type": "array",
                    "prefixItems": [{ "type": "number" }, { "anyOf": [{ "type": "number" }, { "type": "null" }] }],
                    "items": false,
                    "minItems": 2,
                    "maxItems": 2
                },
                "disk": {
                    "type": "array",
                    "prefixItems": [{ "type": "number" }, { "anyOf": [{ "type": "number" }, { "type": "null" }] }],
                    "items": false,
                    "minItems": 2,
                    "maxItems": 2
                },
                "price": {
                    "type": "array",
                    "prefixItems": [{ "type": "number" }, { "anyOf": [{ "type": "number" }, { "type": "null" }] }],
                    "items": false,
                    "minItems": 2,
                    "maxItems": 2
                },
                "priceHour": {
                    "type": "array",
                    "prefixItems": [{ "type": "number" }, { "anyOf": [{ "type": "number" }, { "type": "null" }] }],
                    "items": false,
                    "minItems": 2,
                    "maxItems": 2
                },
                "loc": { "type": "array", "items": { "type": "string" } },
                "prov": { "type": "array", "items": { "type": "string" } },
                "cpu": { "enum": ["shared", "dedicated"] },
                "gpu": { "type": "boolean" },
                "vram": {
                    "type": "array",
                    "prefixItems": [{ "type": "number" }, { "anyOf": [{ "type": "number" }, { "type": "null" }] }],
                    "items": false,
                    "minItems": 2,
                    "maxItems": 2
                },
                "gpus": {
                    "type": "array",
                    "prefixItems": [{ "type": "number" }, { "anyOf": [{ "type": "number" }, { "type": "null" }] }],
                    "items": false,
                    "minItems": 2,
                    "maxItems": 2
                },
                "model": { "type": "array", "items": { "type": "string" } },
                "onlyAvailable": { "type": "boolean" },
                "onlyConfirmed": { "type": "boolean" },
                "q": { "type": "string" },
                "page": { "type": "integer" },
                "size": { "enum": [10, 20, 50, 100, 200, 500] },
                "sort": {
                    "enum": [
                        "price",
                        "-price",
                        "instance",
                        "-instance",
                        "vcpu",
                        "-vcpu",
                        "memory",
                        "-memory",
                        "-change",
                        "change",
                        "-value",
                        "value",
                        "-tflops",
                        "tflops",
                        "-tfvalue",
                        "tfvalue"
                    ]
                }
            },
            "required": ["vcpu", "memory", "loc", "page"]
        },
        "total": { "type": "integer" },
        "page": { "type": "integer" },
        "pageSize": { "type": "integer" },
        "nextCursor": { "anyOf": [{ "type": "string" }, { "type": "null" }] },
        "offers": { "type": "array", "items": { "$ref": "#/components/schemas/Offer" } }
    },
    "required": ["filters", "total", "page", "pageSize", "offers"]
};
