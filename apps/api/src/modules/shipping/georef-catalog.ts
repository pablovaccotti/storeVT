import { GEOREF_CATALOG_META, GEOREF_PROVINCES_DATA } from './georef-data.js';

// Catálogo oficial Georef congelado al corte indicado en la instantánea. La
// zona comercial se determina exclusivamente por IDs (provincia + municipio +
// localidad), nunca por nombres normalizados ni prefijos postales. Actualizar
// el catálogo requiere regenerar `georef-data.ts`, revisar el diff y mantener
// los IDs históricos ya persistidos en pedidos y snapshots.
export type CommercialZone = 'ZONA_1' | 'ZONA_2' | 'ZONA_3' | 'ZONA_4';

export interface GeorefLocality {
  id: string;
  name: string;
  zone: CommercialZone;
}

export interface GeorefMunicipality {
  id: string;
  name: string;
  localities: readonly GeorefLocality[];
}

export interface GeorefProvince {
  id: string;
  name: string;
  municipalities: readonly GeorefMunicipality[];
  localities?: readonly GeorefLocality[];
}

export interface GeorefCatalog {
  version: string;
  source: string;
  consultedAt: string;
  provinces: readonly GeorefProvince[];
}

export interface GeorefSelection {
  provinceId?: string | null;
  municipalityId?: string | null;
  localityId?: string | null;
}

export interface ResolvedGeorefSelection {
  provinceId: string;
  provinceName: string;
  municipalityId: string | null;
  municipalityName: string | null;
  localityId: string;
  localityName: string;
  zone: CommercialZone;
}

const PROVINCES = GEOREF_PROVINCES_DATA as unknown as readonly GeorefProvince[];

export const GEOREF_COMMERCIAL_RATES: Readonly<Partial<Record<CommercialZone, string>>> = {
  ZONA_1: '10000.00',
  ZONA_2: '15000.00',
  ZONA_3: '10000.00',
};

export function georefCatalog(): GeorefCatalog {
  return {
    version: GEOREF_CATALOG_META.version,
    source: GEOREF_CATALOG_META.source,
    consultedAt: GEOREF_CATALOG_META.consultedAt,
    provinces: PROVINCES,
  };
}

export function hasGeorefSelection(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return ['provinceId', 'municipalityId', 'localityId'].some((key) => {
    const field = candidate[key];
    return typeof field === 'string' && field.trim() !== '';
  });
}

function normalizedId(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function resolveGeorefSelection(input: GeorefSelection): ResolvedGeorefSelection | null {
  const provinceId = normalizedId(input.provinceId);
  const municipalityId = normalizedId(input.municipalityId);
  const localityId = normalizedId(input.localityId);
  if (!provinceId || !localityId) {
    return null;
  }
  const province = PROVINCES.find((candidate) => candidate.id === provinceId);
  if (!province) {
    return null;
  }
  if (province.municipalities.length === 0) {
    // CABA no tiene municipios en Georef: no se acepta un municipio inventado
    // y la localidad se valida contra la lista provincial.
    if (municipalityId) {
      return null;
    }
    const locality = province.localities?.find((candidate) => candidate.id === localityId);
    if (!locality) {
      return null;
    }
    return {
      provinceId: province.id,
      provinceName: province.name,
      municipalityId: null,
      municipalityName: null,
      localityId: locality.id,
      localityName: locality.name,
      zone: locality.zone,
    };
  }
  if (!municipalityId) {
    return null;
  }
  const municipality = province.municipalities.find((candidate) => candidate.id === municipalityId);
  const locality = municipality?.localities.find((candidate) => candidate.id === localityId);
  if (!municipality || !locality) {
    return null;
  }
  return {
    provinceId: province.id,
    provinceName: province.name,
    municipalityId: municipality.id,
    municipalityName: municipality.name,
    localityId: locality.id,
    localityName: locality.name,
    zone: locality.zone,
  };
}

export function georefAddressPatch(selection: ResolvedGeorefSelection): {
  city: string;
  province: string;
  provinceId: string;
  municipalityId: string | null;
  localityId: string;
} {
  return {
    city: selection.localityName,
    province: selection.provinceName,
    provinceId: selection.provinceId,
    municipalityId: selection.municipalityId,
    localityId: selection.localityId,
  };
}

export function georefSnapshotOf(selection: ResolvedGeorefSelection): ResolvedGeorefSelection {
  return { ...selection };
}
