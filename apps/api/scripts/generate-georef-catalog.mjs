// Genera el catálogo Georef estático desde la instantánea oficial versionada.
// No consulta la API en tiempo de ejecución ni inventa IDs o zonas.
// Uso: node apps/api/scripts/generate-georef-catalog.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseCsv } from 'csv-parse/sync';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const sourcePath = path.join(root, 'docs/templates/B7_4_MAPEO_GEOGRAFICO.csv');
const targetPath = path.join(root, 'apps/api/src/modules/shipping/georef-data.ts');

const rows = parseCsv(fs.readFileSync(sourcePath, 'utf8'), {
  bom: true,
  columns: true,
  skip_empty_lines: true,
  trim: true,
});

const zones = new Set(['ZONA_1', 'ZONA_2', 'ZONA_3', 'ZONA_4']);
const provinces = new Map();
const meta = {
  source: rows[0]?.fuente ?? '',
  consultedAt: rows[0]?.fecha_consulta ?? '',
  version: `georef-${rows[0]?.fecha_consulta ?? 'sin-fecha'}`,
};

for (const row of rows) {
  if (!zones.has(row.zona_comercial)) {
    throw new Error(`Zona comercial inválida en fila ${row.localidad_id}: ${row.zona_comercial}`);
  }
  let province = provinces.get(row.provincia_id);
  if (!province) {
    province = {
      id: row.provincia_id,
      name: row.provincia_nombre,
      municipalities: new Map(),
      localities: [],
    };
    provinces.set(row.provincia_id, province);
  }
  const locality = {
    id: row.localidad_id,
    name: row.localidad_nombre,
    zone: row.zona_comercial,
  };
  if (row.municipio_id) {
    let municipality = province.municipalities.get(row.municipio_id);
    if (!municipality) {
      municipality = {
        id: row.municipio_id,
        name: row.municipio_nombre,
        localities: [],
      };
      province.municipalities.set(row.municipio_id, municipality);
    }
    municipality.localities.push(locality);
  } else {
    province.localities.push(locality);
  }
}

const data = [...provinces.values()].map((province) => ({
  id: province.id,
  name: province.name,
  municipalities: [...province.municipalities.values()],
  ...(province.localities.length > 0 ? { localities: province.localities } : {}),
}));

const banner = `// ARCHIVO GENERADO por apps/api/scripts/generate-georef-catalog.mjs\n// Fuente oficial: ${meta.source}; consulta: ${meta.consultedAt}.\n// No editar a mano: regenerar desde docs/templates/B7_4_MAPEO_GEOGRAFICO.csv.\n`;
const tsString = (value) => `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const content = `${banner}
export const GEOREF_CATALOG_META = {
  source: ${tsString(meta.source)},
  consultedAt: ${tsString(meta.consultedAt)},
  version: ${tsString(meta.version)},
} as const;

// prettier-ignore
export const GEOREF_PROVINCES_DATA = ${JSON.stringify(data)} as const;
`;

fs.writeFileSync(targetPath, content, 'utf8');
console.log(`Generado ${path.relative(root, targetPath)} con ${rows.length} localidades.`);
