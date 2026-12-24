// Motor tarifario extensible B7. Funciones puras: reciben datos ya cargados y
// trabajan en centavos enteros para evitar errores de coma flotante.

export interface LogisticsLine {
  quantity: number;
  weightGrams: number | null;
  heightMm: number | null;
  widthMm: number | null;
  depthMm: number | null;
  specialHandling: string | null;
}

export interface LogisticsSummary {
  totalUnits: number;
  totalWeightGrams: number | null;
  volumetricWeightGrams: number | null;
  billableWeightGrams: number | null;
  missingWeight: boolean;
  missingDimensions: boolean;
  hasSpecialHandling: boolean;
  dimensions: {
    heightMm: number | null;
    widthMm: number | null;
    depthMm: number | null;
  } | null;
}

export function summarizeLogistics(
  lines: LogisticsLine[],
  volumetricDivisor: number,
): LogisticsSummary {
  const divisor =
    Number.isFinite(volumetricDivisor) && volumetricDivisor > 0 ? volumetricDivisor : 5000;
  let totalUnits = 0;
  let weightSum = 0;
  let volumetricMm3 = 0;
  let missingWeight = false;
  let missingDimensions = false;
  let hasSpecialHandling = false;
  let maxH = 0;
  let maxW = 0;
  let maxD = 0;
  let anyDimension = false;

  for (const line of lines) {
    totalUnits += line.quantity;
    if (line.weightGrams === null || line.weightGrams <= 0) {
      missingWeight = true;
    } else {
      weightSum += line.weightGrams * line.quantity;
    }
    if (
      line.heightMm === null ||
      line.widthMm === null ||
      line.depthMm === null ||
      line.heightMm <= 0 ||
      line.widthMm <= 0 ||
      line.depthMm <= 0
    ) {
      missingDimensions = true;
    } else {
      anyDimension = true;
      volumetricMm3 += line.heightMm * line.widthMm * line.depthMm * line.quantity;
      maxH = Math.max(maxH, line.heightMm);
      maxW = Math.max(maxW, line.widthMm);
      maxD = Math.max(maxD, line.depthMm);
    }
    if (line.specialHandling && line.specialHandling !== 'NONE') {
      hasSpecialHandling = true;
    }
  }

  const totalWeightGrams =
    lines.length > 0 && !missingWeight ? weightSum : lines.length === 0 ? null : null;
  const volumetricWeightGrams =
    lines.length > 0 && !missingDimensions ? Math.ceil(volumetricMm3 / divisor) : null;
  const billableWeightGrams =
    totalWeightGrams !== null
      ? volumetricWeightGrams !== null
        ? Math.max(totalWeightGrams, volumetricWeightGrams)
        : totalWeightGrams
      : volumetricWeightGrams;

  return {
    totalUnits,
    totalWeightGrams,
    volumetricWeightGrams,
    billableWeightGrams,
    missingWeight: lines.length === 0 || missingWeight,
    missingDimensions: lines.length === 0 || missingDimensions,
    hasSpecialHandling,
    dimensions:
      anyDimension && !missingDimensions ? { heightMm: maxH, widthMm: maxW, depthMm: maxD } : null,
  };
}

export function centsOfText(
  value: { toString(): string } | string | number | null | undefined,
): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  const num = Number(value.toString());
  if (!Number.isFinite(num) || num < 0) {
    return null;
  }
  return Math.round(num * 100);
}

export function moneyOfCents(cents: number): string {
  return (cents / 100).toFixed(2);
}

export interface RateRuleShape {
  id: string;
  name: string;
  method: string;
  strategy: string;
  carrierCode: string | null;
  basePrice: { toString(): string } | null;
  pricePerKg: { toString(): string } | null;
  minPrice: { toString(): string } | null;
  minWeightGrams: number | null;
  maxWeightGrams: number | null;
  surcharge: { toString(): string } | null;
  estimatedDaysMin: number | null;
  estimatedDaysMax: number | null;
  priority: number;
  isActive: boolean;
  createdAt: Date | string;
}

export type RateEvaluation =
  | { kind: 'not_applicable'; reason: string }
  | { kind: 'carrier_pending'; carrierCode: string }
  | {
      kind: 'ok';
      ruleId: string;
      ruleName: string;
      totalCents: number;
      baseTotalCents: number;
      surchargeCents: number;
      strategy: string;
      carrierCode: string | null;
      estimatedDaysMin: number | null;
      estimatedDaysMax: number | null;
    };

export interface RateContext {
  logistics: LogisticsSummary;
  specialHandlingSurchargeCents: number;
}

// Estrategia por estrategia: cada una devuelve el importe o el motivo por el
// que no aplica. Nunca inventa un importe si falta el dato y nunca lleva el
// total a cero (D39: envío gratis deshabilitado por política comercial).
export function evaluateRateRule(rule: RateRuleShape, ctx: RateContext): RateEvaluation {
  if (!rule.isActive) {
    return { kind: 'not_applicable', reason: 'RULE_INACTIVE' };
  }
  if (rule.carrierCode) {
    return { kind: 'carrier_pending', carrierCode: rule.carrierCode };
  }
  const baseCents = centsOfText(rule.basePrice);
  const perKgCents = centsOfText(rule.pricePerKg);
  const minCents = centsOfText(rule.minPrice);
  const surchargeCents = centsOfText(rule.surcharge) ?? 0;
  let computed: number;

  switch (rule.strategy) {
    case 'FLAT': {
      if (baseCents === null || baseCents <= 0) {
        return { kind: 'not_applicable', reason: 'RATE_CONFIG_INCOMPLETE' };
      }
      computed = baseCents;
      break;
    }
    case 'PER_WEIGHT': {
      if (perKgCents === null || perKgCents <= 0) {
        return { kind: 'not_applicable', reason: 'RATE_CONFIG_INCOMPLETE' };
      }
      if (baseCents !== null && baseCents <= 0) {
        return { kind: 'not_applicable', reason: 'RATE_CONFIG_INCOMPLETE' };
      }
      if (ctx.logistics.totalWeightGrams === null) {
        return { kind: 'not_applicable', reason: 'MISSING_WEIGHT' };
      }
      computed =
        (baseCents ?? 0) + Math.round((ctx.logistics.totalWeightGrams * perKgCents) / 1000);
      break;
    }
    case 'WEIGHT_RANGE': {
      if (baseCents === null || baseCents <= 0) {
        return { kind: 'not_applicable', reason: 'RATE_CONFIG_INCOMPLETE' };
      }
      if (ctx.logistics.totalWeightGrams === null) {
        return { kind: 'not_applicable', reason: 'MISSING_WEIGHT' };
      }
      const min = rule.minWeightGrams ?? 0;
      const max = rule.maxWeightGrams;
      if (
        ctx.logistics.totalWeightGrams < min ||
        (max !== null && ctx.logistics.totalWeightGrams > max)
      ) {
        return { kind: 'not_applicable', reason: 'WEIGHT_OUT_OF_RANGE' };
      }
      computed = baseCents;
      break;
    }
    case 'VOLUMETRIC': {
      if (baseCents === null || baseCents <= 0 || perKgCents === null || perKgCents <= 0) {
        return { kind: 'not_applicable', reason: 'RATE_CONFIG_INCOMPLETE' };
      }
      if (ctx.logistics.totalWeightGrams === null) {
        return { kind: 'not_applicable', reason: 'MISSING_WEIGHT' };
      }
      if (ctx.logistics.volumetricWeightGrams === null) {
        return { kind: 'not_applicable', reason: 'MISSING_DIMENSIONS' };
      }
      const billable = Math.max(
        ctx.logistics.totalWeightGrams,
        ctx.logistics.volumetricWeightGrams,
      );
      computed = baseCents + Math.round((billable * perKgCents) / 1000);
      break;
    }
    default:
      return { kind: 'not_applicable', reason: 'RATE_CONFIG_INCOMPLETE' };
  }

  if (computed <= 0) {
    return { kind: 'not_applicable', reason: 'RATE_CONFIG_INCOMPLETE' };
  }
  let baseTotal = computed;
  if (minCents !== null && baseTotal < minCents) {
    baseTotal = minCents;
  }
  const specialHandlingCents =
    ctx.logistics.hasSpecialHandling && ctx.specialHandlingSurchargeCents > 0
      ? ctx.specialHandlingSurchargeCents
      : 0;
  const total = baseTotal + surchargeCents + specialHandlingCents;
  if (total <= 0) {
    return { kind: 'not_applicable', reason: 'RATE_CONFIG_INCOMPLETE' };
  }
  return {
    kind: 'ok',
    ruleId: rule.id,
    ruleName: rule.name,
    totalCents: total,
    baseTotalCents: baseTotal,
    surchargeCents: surchargeCents + specialHandlingCents,
    strategy: rule.strategy,
    carrierCode: null,
    estimatedDaysMin: rule.estimatedDaysMin,
    estimatedDaysMax: rule.estimatedDaysMax,
  };
}

export interface RuleSelectionResult {
  evaluation: Extract<RateEvaluation, { kind: 'ok' }> | null;
  reason: string | null;
}

export function selectRateRule(rules: RateRuleShape[], ctx: RateContext): RuleSelectionResult {
  const ordered = [...rules].sort((a, b) => {
    if (b.priority !== a.priority) {
      return b.priority - a.priority;
    }
    // Desempate documentado (D66/SHIPPING.md): primero la más antigua;
    // el id solo garantiza un orden estable si createdAt coincide.
    const ageA = new Date(a.createdAt).getTime();
    const ageB = new Date(b.createdAt).getTime();
    if (Number.isFinite(ageA) && Number.isFinite(ageB) && ageA !== ageB) {
      return ageA - ageB;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  let reason: string | null = null;
  for (const rule of ordered) {
    const result = evaluateRateRule(rule, ctx);
    if (result.kind === 'ok') {
      return { evaluation: result, reason: null };
    }
    if (result.kind === 'carrier_pending') {
      reason = reason ?? 'CARRIER_NOT_CONFIGURED';
      continue;
    }
    if (result.reason === 'MISSING_WEIGHT' || result.reason === 'MISSING_DIMENSIONS') {
      reason = reason ?? 'MISSING_LOGISTICS_DATA';
    } else if (result.reason === 'RATE_CONFIG_INCOMPLETE') {
      reason = reason ?? 'RATE_CONFIG_INCOMPLETE';
    } else if (reason === null) {
      reason = result.reason;
    }
  }
  return { evaluation: null, reason: reason ?? 'RATES_UNAVAILABLE' };
}
