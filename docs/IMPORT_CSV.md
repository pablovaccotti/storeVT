# Importación CSV de productos (Fase 3d)

Recorrido: `POST .../imports/preview` (multipart `file`) → revisión →
`POST .../imports/:id/confirm`. La vista previa **no crea** productos ni
movimientos; la confirmación aplica todo en **una transacción**.

## Formato admitido

- Archivo `.csv` en UTF-8, una fila = una variante. Filas con igual
  `product_slug` forman un producto (los datos del producto deben coincidir).
- Cabecera exacta (13 columnas, orden libre, sin duplicadas ni extra):

| Columna               | Requerida | Reglas                                              |
| --------------------- | --------- | --------------------------------------------------- |
| `product_name`        | sí        | 1–120 caracteres, sin fórmulas ni saltos de línea   |
| `product_slug`        | sí        | minúsculas, números y guiones                       |
| `description`         | no        | hasta 5000 caracteres, sin fórmulas                 |
| `brand`               | no        | hasta 120 caracteres                                |
| `status`              | no        | `DRAFT`/`PUBLISHED`/`ARCHIVED` (defecto `DRAFT`)    |
| `categories`          | no        | slugs separados por `;`, deben existir en el tenant |
| `variant_name`        | sí        | 1–120 caracteres                                    |
| `variant_sku`         | sí        | 1–64 caracteres, único en el comercio               |
| `price`               | sí        | decimal `ARS` con punto y hasta 2 decimales         |
| `compare_at_price`    | no        | mayor al precio                                     |
| `stock`               | no        | entero ≥ 0 (defecto 0)                              |
| `low_stock_threshold` | no        | entero ≥ 0                                          |
| `variant_attributes`  | no        | `clave=valor;...` (clave `[a-z0-9_]`, valor ≤120)   |

- Se rechazan celdas que empiecen con `= + - @`, tabulaciones o saltos de
  línea (riesgo de fórmulas al re-exportar).
- Precios con coma decimal (`1.500,00`) **no** se aceptan.

### Ejemplo

```csv
product_name,product_slug,description,brand,status,categories,variant_name,variant_sku,price,compare_at_price,stock,low_stock_threshold,variant_attributes
Ventilador Turbo,ventilador-turbo,Ventilador de pie 3 velocidades,Nacional,DRAFT,clima;ofertas,Blanco 110V,VT-B-001,1500.00,1800.00,10,2,voltaje=110;color=blanco
Ventilador Turbo,ventilador-turbo,Ventilador de pie 3 velocidades,Nacional,DRAFT,clima;ofertas,Negro 220V,VT-N-001,1600.00,,5,,voltaje=220;color=negro
Pava Eléctrica,pava-electrica,Pava 1.7 L con corte automático,Andina,PUBLISHED,cocina,Única,PV-001,900.00,,,,
```

## Duplicados y existentes (sin sobrescritura silenciosa, D27)

- `product_slug` ya existente en el comercio → fila marcada
  `skipped_existing`, no se toca el producto.
- `variant_sku` existente (archivo o base) → error de fila, bloquea confirmar.
- Datos de producto inconsistentes entre filas del mismo slug → error.
- Si entre preview y confirm aparece un conflicto (alta manual), la
  confirmación hace rollback total (409 `IMPORT_CONFLICT`, job `FAILED`).

## Límites (`.env`, `IMPORT_*`)

| Variable            | Defecto | Qué limita                          |
| ------------------- | ------- | ----------------------------------- |
| `IMPORT_MAX_MB`     | 2       | tamaño del archivo                  |
| `IMPORT_MAX_ROWS`   | 500     | filas de datos                      |
| `IMPORT_MAX_ERRORS` | 100     | errores guardados (resto: truncado) |
| `IMPORT_TTL_HOURS`  | 24      | vigencia de la vista previa         |

## Estados del job (`ProductImport`)

`PENDING → CONFIRMED` (reclamo optimista: una sola confirmación gana;
repetidas → 409) · `PENDING → EXPIRED` (vence `expiresAt`, confirmar → 410) ·
fallo de aplicación → `FAILED`. Confirmar exige `invalidCount = 0` y
`validCount > 0` (si no: 422).

## Stock

El `stock` importado se registra como movimientos `INBOUND`
("Stock inicial (importación)"), nunca directo (D26). Invariante
`stock = Σ quantity` verificado en tests.
