# B7.4 — Zonas, tarifas comerciales y cotización manual Zona 4

> Estado: **IMPLEMENTADO LOCALMENTE / ABIERTO — MIGRACIÓN AUTORADA NO
> EJECUTADA Y SIN CARGA COMERCIAL**. Fecha: 2026-12-28.
> La remediación A1 + B7.4 incorporó al código la selección Georef por IDs
> oficiales, las tarifas fijas Zona 1–Zona 3 y el flujo de cotización manual
> Zona 4 con token de un solo uso. El esquema Prisma y la migración
> `20261227120000_manual_shipping_quotes` están autorados, pero **no fueron
> aplicados** a DEV, TEST compartida ni PROD y no se cargaron zonas ni tarifas
> en bases reales. Los tests puros se ejecutaron localmente; los tests con
> PostgreSQL quedaron autorados sin ejecutar. B7.4 no se considera cerrado
> hasta aplicar la migración en un entorno autorizado, ejecutar las pruebas DB
> y E2E, y verificar la carga y cobertura reales.

## 1. Estado revisado y alcance

Implementación local de B7.4 sobre el B7 (D66, D39) y la remediación A1 de
coherencia pedido–envío. Se modificaron código de API, validación, admin,
storefront, tests, `prisma/schema.prisma` y la migración autorada; no se
ejecutaron migraciones, seeds ni SQL, no se accedió a bases compartidas y no se
tocó `.env` ni el archivo raíz `{`.

La B7 sigue siendo local: la migración B7 (24) está aplicada solo en el TEST
aislado 5433 y la migración de pertenencia (25) fue validada únicamente en un
PostgreSQL aislado descartable, sin aplicarse a DEV, TEST compartida, PROD ni 5433. La migración nueva de cotizaciones manuales (26) está autorada en el
repositorio y pendiente de aplicar. Cualquier carga comercial real requiere
primero autorización, migración y verificación en el entorno destino.

## 2. Decisiones comerciales confirmadas

| Tema                              | Decisión confirmada                                                                                                                                                   |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Origen logístico                  | Ubicación actual del comercio. Si cambia, el usuario actualiza manualmente el dato en la base de datos. No se implementa geolocalización ni actualización automática. |
| Cobertura inicial                 | Toda la provincia de Buenos Aires. CABA es una zona comercial diferenciada. Otras provincias quedan fuera de esta etapa.                                              |
| Métodos                           | Envío a domicilio y retiro en el local de Lanús, gratuito.                                                                                                            |
| Envío gratis promocional          | Deshabilitado por D39.                                                                                                                                                |
| Retiro en Lanús                   | **GRATIS** (`0.00`); no es una zona ni una regla de delivery.                                                                                                         |
| Zona 1 — ARS 10.000               | Partido completo de **Lanús**, partido completo de **Avellaneda**, partido completo de **Lomas de Zamora** y partido completo de **Quilmes**.                         |
| Zona 2 — ARS 15.000               | **Resto del Gran Buenos Aires**, excluyendo los partidos de Zona 1.                                                                                                   |
| Zona 3 — CABA                     | **Ciudad Autónoma de Buenos Aires**, ARS 10.000, jurisdicción `C` separada de la provincia de Buenos Aires (`B`).                                                     |
| Zona 4 — Interior de Buenos Aires | **A cotizar**. No crear tarifa fija, gratuita ni cotización automática; no cargar una regla `FLAT`.                                                                   |

No se inventan tarifas adicionales ni localidades, códigos postales o prefijos.
Las decisiones anteriores no implican que las zonas o tarifas ya estén
configuradas en `/envios`.

## 3. Distinción de estados

- **Decisión confirmada:** definición comercial del punto 2, incluidas las
  tarifas y los cuatro partidos completos de Zona 1, Zona 2, CABA e interior.
- **Mapeo geográfico oficial:** `docs/templates/B7_4_MAPEO_GEOGRAFICO.csv`
  clasifica las 938 localidades/entidades devueltas por Georef (889 de Buenos
  Aires y 49 de CABA) con fuente, URL y fecha de consulta. Es una clasificación
  geográfica de referencia; no es un importador ni una zona cargada.
- **Representación operativa pendiente:** traducir el mapeo oficial a los campos
  que acepta el modelo (`ciudad` y/o `prefijo_postal`). El checkout actual no
  ofrece un selector controlado de partido/localidad y el modelo no tiene campo
  `partido` ni exclusiones. El mapeo todavía no garantiza cobertura total ni
  resuelve las colisiones de nombre entre zonas.
- **Carga pendiente en el panel:** ninguna zona o regla fue creada en `/envios`
  ni persistida en la base de datos.
- **Verificación operativa pendiente:** falta probar en el entorno autorizado
  cobertura, importes, retiro y pedido de prueba; también confirmar dirección
  exacta de retiro/origen y parámetros operativos.

## 4. Fuente oficial, criterio y resultado del mapeo

### 4.1 Fuentes y método de clasificación

Datos consultados el **2026-12-25** (archivos completos descargados desde los
endpoints oficiales; no se usaron datos inventados ni equivalencias manuales):

- **Georef API v2.0 — localidades de Buenos Aires:**
  `https://apis.datos.gob.ar/georef/api/v2.0/localidades?provincia=06&max=1000`
  (889 registros).
- **Georef API v2.0 — localidades de CABA:**
  `https://apis.datos.gob.ar/georef/api/v2.0/localidades?provincia=02&max=1000`
  (49 registros).
- **Georef API v2.0 — municipios de Buenos Aires:**
  `https://apis.datos.gob.ar/georef/api/v2.0/municipios?provincia=06&max=200`
  (135 registros).
- **Georef API v2.0 — gobiernos locales de Buenos Aires:**
  `https://apis.datos.gob.ar/georef/api/v2.0/gobiernos-locales?provincia=06&max=200`
  (135 registros; sus IDs y nombres coinciden con los 135 municipios para
  Buenos Aires).
- **Delimitación del Gran Buenos Aires — INDEC, EPH:**
  `https://www.indec.gob.ar/ftp/cuadros/geoestadistica/aglomerados_eph_json.zip`
  → `aglomerados_eph/aglomerados_eph.json`. Se usó la feature
  `properties.id = 66` (`eph_codagl = "33"`, `codaglo = "0001"`,
  `aglomerado = "Gran Buenos Aires"`, `codprov = "06"`), cuyo campo `coddepto`
  contiene 31 códigos de departamento:
  `028,035,091,134,252,260,270,274,364,371,408,410,412,427,434,490,515,525,539,560,568,638,648,658,749,756,760,778,805,840,861`.
  CABA es la feature separada `id = 63` (`codprov = "02"`) y no se cuenta como
  partido bonaerense.

Georef no aporta por sí solo una clasificación de aglomerado GBA; por eso la
delimitación de “Gran Buenos Aires” se toma de la fuente oficial INDEC EPH. El
mapeo se construyó así:

1. Para cada localidad de Buenos Aires, se tomó el código de su
   `departamento.id` (5 dígitos) y se comparó con los 31 códigos `coddepto` de
   INDEC EPH. Los cuatro partidos de Zona 1 se identifican por sus códigos de
   departamento (`035` Avellaneda, `434` Lanús, `490` Lomas de Zamora y `658`
   Quilmes); los otros 27 códigos GBA son Zona 2; los 104 departamentos
   restantes de Buenos Aires son Zona 4.
2. El municipio de cada localidad bonaerense se tomó de `gobierno_local.id`
   (6 dígitos) contrastado contra el endpoint de municipios. No debe compararse
   directamente `departamento.id` (5 dígitos) con `municipio_id` (6): por
   ejemplo, Lanús es municipio `060434` y departamento `06434`. Cada uno de los
   135 departamentos bonaerenses se corresponde con un único gobierno local y
   los 135 municipios están cubiertos.
3. Las 49 localidades/entidades de CABA se clasificaron como Zona 3 por
   `provincia.id = 02` (provincia `C`). CABA no tiene municipios; sus
   `gobierno_local` son las 15 comunas y no se usan para asignar la zona.
4. No se usaron códigos postales, prefijos postales, CPA, alias de nombres ni
   límites geográficos inferidos. La única zonificación es la resultante de los
   partidos/departamentos oficiales y de la jurisdicción CABA.

Resultado de cobertura del mapeo: **938 de 938 registros clasificados** (889 de
Buenos Aires y 49 de CABA), sin filas sin zona ni sin IDs oficiales de
provincia/localidad. En Buenos Aires no faltan municipios: 4 + 27 + 104 = 135.

### 4.2 Conteos por zona

| Zona      | Ámbito                                                            |      Partidos / municipios |         Localidades Georef |      `city_key` únicos | `city_key` con colisión entre zonas de Buenos Aires                                       | Estado operativo                                                  |
| --------- | ----------------------------------------------------------------- | -------------------------: | -------------------------: | ---------------------: | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Zona 1    | Lanús, Avellaneda, Lomas de Zamora y Quilmes (partidos completos) |                          4 |                         35 |                     31 | 1 (`SAN FRANCISCO SOLANO`, compartida con Zona 2) → 30 claves sin colisión                | Mapeo oficial; representación operativa pendiente                 |
| Zona 2    | Resto del GBA: 27 partidos INDEC EPH distintos de Zona 1          |                         27 |                        234 |                    211 | 2 (`SAN FRANCISCO SOLANO` con Zona 1 y `LOMA VERDE` con Zona 4) → 209 claves sin colisión | Mapeo oficial; bloqueada por desambiguación y cobertura total     |
| Zona 3    | CABA (provincia `C`)                                              |  0 municipios (15 comunas) |                         49 |                     49 | 0 dentro de CABA; `SAAVEDRA` comparte nombre con Zona 4 pero de otra provincia            | Zona sólo-provincia `C` directamente representable; no cargada    |
| Zona 4    | Interior de Buenos Aires: 104 partidos fuera del GBA              |                        104 |                        620 |                    596 | 1 (`LOMA VERDE`, compartida con Zona 2) → 595 claves sin colisión                         | Sólo clasificación de referencia; a cotizar sin tarifa automática |
| **Total** | Buenos Aires + CABA                                               | 135 municipios bonaerenses | **938** (889 BA + 49 CABA) | 836 en BA + 49 en CABA | 2 claves / 4 filas ambiguas dentro de Buenos Aires                                        | **Ninguna zona cargada ni lista para producción**                 |

**Zona 1 — detalle por partido:**

| Partido         | `municipio_id` | Localidades Georef | `city_key` únicos | Hallazgos                                                                                                                       |
| --------------- | -------------- | -----------------: | ----------------: | ------------------------------------------------------------------------------------------------------------------------------- |
| Lanús           | `060434`       |                  7 |                 7 | Sin duplicados de nombre normalizado.                                                                                           |
| Avellaneda      | `060035`       |                 10 |                 9 | `Avellaneda` aparece dos veces (Componente de localidad compuesta y Entidad); `Gerli` también existe en Lanús, ambas en Zona 1. |
| Lomas de Zamora | `060490`       |                  8 |                 7 | `Lomas de Zamora` aparece dos veces (Componente y Entidad).                                                                     |
| Quilmes         | `060658`       |                 10 |                 9 | `Quilmes` aparece dos veces; `San Francisco Solano` comparte clave normalizada con Almirante Brown (Zona 2).                    |

**Zona 2 — 27 partidos INDEC EPH (localidades Georef / `city_key` únicos):**
Almirante Brown (13/13), Berazategui (11/10), Cañuelas (8/7), Escobar (8/8),
Esteban Echeverría (6/6), Ezeiza (7/7), Florencio Varela (12/12), General
Rodríguez (5/4), General San Martín (28/28), Hurlingham (4/3), Ituzaingó (4/4),
José C. Paz (4/3), La Matanza (16/16), Malvinas Argentinas (9/8), Marcos Paz
(4/3), Merlo (6/5), Moreno (7/6), Morón (6/5), Pilar (16/15), Presidente Perón
(3/3), San Fernando (4/3), San Isidro (7/6), San Miguel (5/4), San Vicente
(4/3), Tigre (11/10), Tres de Febrero (16/16) y Vicente López (10/9).

**Zona 4:** 104 partidos y 620 registros Georef (596 claves normalizadas). El
detalle por partido y localidad está en el CSV; no se listan aquí los 104
partidos para no duplicar la fuente.

**CABA:** 49 registros Georef con 49 claves normalizadas; 48 categoría
`Entidad` y 1 `Componente de localidad compuesta`. La API devuelve para el
registro `02014010` (`Ciudad de Buenos Aires`) `gobierno_local` Comuna 1 y
`departamento` Comuna 2; el CSV conserva los campos tal como los devuelve la
fuente y **la zona no depende de esos campos** porque Zona 3 es toda la
provincia `C`.

### 4.3 Ambigüedades y duplicados de nombres

La clave normalizada se calcula con la misma convención del modelo:
mayúsculas, sin tildes, caracteres no alfanuméricos convertidos en espacios y
espacios colapsados (`normalizeCityKey`). El CSV marca en `observaciones` cada
duplicado o ambigüedad.

**Colisiones entre zonas dentro de Buenos Aires (impiden asignar sólo por
ciudad):**

- `SAN FRANCISCO SOLANO`: `0602801011` en Almirante Brown (Zona 2) y
  `0665801008` en Quilmes (Zona 1), ambos categoría `Entidad`.
- `LOMA VERDE`: `0625201005` en Escobar (Zona 2) y `06343020` en General Paz
  (Zona 4, `Localidad simple`). Si se cargara una zona técnica por ciudad sólo
  para Escobar, un cliente de General Paz con ciudad “Loma Verde” podría recibir
  la tarifa de Zona 2 en lugar de quedar para cotización manual.

**Colisión de nombre entre provincias (no ambigua si se informa bien la
provincia):** `SAAVEDRA` existe en CABA (`0208401002`, Comuna 12, Zona 3) y en
el partido de Saavedra, Buenos Aires (`06700070`, Zona 4). `matchZone` exige
coincidencia de `provinceCode`, por lo que `C` y `B` se separan; el CSV no las
trata como colisión de zona.

**Duplicados dentro de una misma zona (no cambian la zona comercial, pero
afectan la precisión de la dirección y la cantidad de zonas técnicas):**

- Zona 1: 35 filas / 31 claves. `GERLI` está en Avellaneda y Lanús; además
  `AVELLANEDA`, `QUILMES` y `LOMAS DE ZAMORA` tienen dos registros cada una
  (mismo municipio).
- Zona 2: 234 filas / 211 claves; 21 claves duplicadas (16 en un mismo
  municipio y 5 entre municipios): `MALVINAS ARGENTINAS` (Malvinas Argentinas y
  Almirante Brown), `CANNING` (Esteban Echeverría y Ezeiza), `DEL VISO` (José
  C. Paz y Pilar), `TORTUGUITAS` (José C. Paz, Malvinas Argentinas y Pilar) y
  `VILLA ADELINA` (San Isidro y Vicente López).
- Zona 4: 620 filas / 596 claves; 24 claves duplicadas (19 en un mismo
  municipio y 5 entre municipios): `ESPARTILLAR` (Adolfo Alsina y Saavedra),
  `MECHITA` (Alberti y Bragado), `VILLA MANUEL POMAR` (Colón y Rojas), `PAVON`
  (General Lavalle y Exaltación de la Cruz) y `MANUEL B GONNET` (9 de Julio y La
  Plata).
- CABA: 49 filas / 49 claves, sin duplicados internos.

**Cobertura de nombres:** los 31 nombres de partidos del GBA también existen
como nombre de localidad dentro de su propio partido en Georef (verificado para
los 31). Eso no garantiza cobertura completa: el checkout acepta texto libre y
la coincidencia es por igualdad exacta de la clave normalizada; variantes no
oficiales, nombres abreviados, barrios que no figuren como localidad/entidad o
errores de tipeo no coinciden. No se agregaron alias ni equivalencias.

### 4.4 Modelo geográfico existente y compatibilidad con el checkout actual

- `ShippingZone` guarda `provinceCode` obligatorio, `city` opcional (y su
  `cityKey` normalizado), `postalCodePrefix` opcional (sólo dígitos, máximo 4)
  y estado activo. No tiene campo `partido`, listas de localidades, IDs Georef
  ni listas de códigos postales.
- En el checkout (`apps/storefront/src/pages/CheckoutPage.tsx`) la dirección de
  envío se pide con campos de texto libre **“Ciudad”**, **“Provincia”** y
  **“Código postal”**. No hay selector de provincia, partido ni localidad, ni se
  envía un ID oficial. La cotización exige provincia normalizable, ciudad no
  vacía y un código postal con 3 a 8 dígitos; si falta alguno, no cotiza.
- `normalizeProvinceCode` acepta el código de una letra o el nombre de la
  provincia; además admite `CABA`, `CAPITAL FEDERAL` y `CIUDAD DE BUENOS AIRES`
  para `C`. `normalizeCityKey` normaliza tildes/mayúsculas/puntuación pero
  compara **igualdad exacta**; no hace búsqueda difusa ni sinónimos.
- `matchZone` elige **una sola zona** por puntaje:
  - sólo provincia: `0`;
  - sólo ciudad: `4`;
  - sólo prefijo: `4 + longitud del prefijo`;
  - ciudad + prefijo: `10 + longitud del prefijo`.
    El prefijo se compara con `startsWith`. Desempata el prefijo más largo y luego
    la zona más antigua. No existe prioridad comercial por zona ni exclusión
    negativa. La unicidad `(storeId, provinceCode, cityKey, postalCodePrefix)`
    impide crear dos zonas sólo-ciudad idénticas en la misma provincia.
- **CABA (Zona 3):** es compatible directamente con una zona sólo-provincia
  `C`, sin ciudad ni prefijo. Los 49 registros Georef son sólo referencia; no
  hace falta cargarlos como ciudades. La zona todavía no está cargada ni
  verificada.
- **Zona 1 y Zona 2:** no pueden usar una zona sólo-provincia `B` (cubriría
  también el interior). Requieren zonas técnicas disjuntas con `ciudad` y/o
  `prefijo_postal`. Con el mapeo actual no alcanza para cargarlas:
  - cargar una zona por cada `city_key` sólo cubriría los nombres exactos de
    Georef, no todo partido ni variantes de escritura;
  - `SAN FRANCISCO SOLANO` y `LOMA VERDE` no pueden representarse como dos
    zonas sólo-ciudad: la unicidad del modelo lo impide y el desempate por
    antigüedad asignaría una sola zona a ambos destinos;
  - no se relevaron códigos postales ni prefijos en esta tarea (Georef no los
    trae) y no se agregaron CPA ni prefijos inventados; además un prefijo de 4
    dígitos no puede usarse como única fuente de cobertura;
  - por lo tanto el mapeo oficial está disponible como insumo, pero la
    representación operativa de Zona 1/Zona 2 sigue bloqueada y ninguna de las
    dos es apta para producción.
- **Zona 4:** clasificada como referencia (104 partidos / 620 registros), pero
  está a cotizar. No se crea una regla `FLAT` ni una zona con importe y la
  cotización Georef Zona 4 nunca consulta Geoapify, zonas ni reglas. El flujo
  implementado es manual: solicitud desde el checkout, cotización acordada en
  admin, enlace con token de un solo uso, aceptación explícita y consumo
  atómico al crear el pedido. El modelo `ManualShippingQuote` y su migración
  están autorados pero no aplicados; ver §4.5 y §10.

### 4.5 Interior de Buenos Aires

- Integra la cobertura comercial provincial, pero está **a cotizar**: no tiene
  tarifa fija, gratuita ni automática, y no se crea una regla `FLAT` ni una
  zona con importe simulado.
- El mapeo Georef identifica 104 partidos fuera del GBA (620 localidades) para
  referencia y clasificación. El servidor clasifica la selección de IDs
  oficiales como `ZONA_4`; el checkout muestra el contacto por WhatsApp o
  email configurado por la tienda y no permite continuar con una tarifa.
- El flujo manual implementado (`ManualShippingQuote`) registra solicitud,
  cotización en admin (importe ARS positivo y vencimiento), enlace con token
  de un solo uso, aceptación explícita del comprador y consumo atómico junto
  con la creación del pedido. Antes de la compra no se crea pedido, reserva ni
  movimiento de stock. El token se guarda solo como hash SHA-256 y el enlace
  usa el fragmento `#quote=`; el detalle y las limitaciones están en §10.
- No se usa una regla de transportista pendiente como sustituto ni se
  inventan tarifas para Zona 4.

## 5. Estructura de zonas y métodos para carga futura

Para las tarifas de envío a domicilio se utiliza el método existente
`standard_shipping` (etiqueta del panel “Envío estándar”). No se usa
`local_delivery` en esta etapa, porque el acuerdo define un único método
comercial de envío a domicilio y usarlo generaría una segunda cotización para el
mismo destino. El retiro es global y no usa zona.

| Grupo comercial                   | Provincia | Delimitación                                                                                               | Método                | Tarifa      | Estado                                                                                                   |
| --------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------- | --------------------- | ----------- | -------------------------------------------------------------------------------------------------------- |
| Zona 1 — Lanús                    | `B`       | Partido completo; mapeo Georef con 7 localidades / 7 claves                                                | `standard_shipping`   | ARS 10.000  | Implementado localmente por IDs Georef; falta aplicar migración/cargar y verificar en entorno autorizado |
| Zona 1 — Avellaneda               | `B`       | Partido completo; mapeo Georef con 10 localidades / 9 claves                                               | `standard_shipping`   | ARS 10.000  | Implementado localmente por IDs Georef; falta aplicar migración/cargar y verificar en entorno autorizado |
| Zona 1 — Lomas de Zamora          | `B`       | Partido completo; mapeo Georef con 8 localidades / 7 claves                                                | `standard_shipping`   | ARS 10.000  | Implementado localmente por IDs Georef; falta aplicar migración/cargar y verificar en entorno autorizado |
| Zona 1 — Quilmes                  | `B`       | Partido completo; mapeo Georef con 10 localidades / 9 claves; `SAN FRANCISCO SOLANO` compartida con Zona 2 | `standard_shipping`   | ARS 10.000  | Implementado localmente por IDs Georef; falta aplicar migración/cargar y verificar en entorno autorizado |
| Zona 2 — Resto del GBA            | `B`       | 27 partidos INDEC EPH (234 localidades / 211 claves); excluye partidos de Zona 1                           | `standard_shipping`   | ARS 15.000  | Implementado localmente por IDs Georef; falta aplicar migración/cargar y verificar en entorno autorizado |
| Zona 3 — CABA                     | `C`       | Toda CABA (sin ciudad ni prefijo; 49 localidades Georef de referencia)                                     | `standard_shipping`   | ARS 10.000  | Implementado localmente por IDs Georef; falta aplicar migración/cargar y verificar en entorno autorizado |
| Zona 4 — Interior de Buenos Aires | `B`       | 104 partidos / 620 localidades Georef de referencia; a cotizar sin zona/regla automática                   | Sin tarifa automática | Sin importe | Flujo manual implementado localmente; migración autorada no aplicada; pendiente verificación en entorno  |

- El retiro gratuito de Lanús se configura globalmente (`pickupEnabled`,
  dirección, horario e instrucciones); no se carga como zona ni regla.
- La dirección exacta de retiro y origen no se inventa: el usuario la mantiene
  en la base de datos y debe verificarse antes de habilitar la operación.

## 6. Reglas tarifarias

- Las tarifas confirmadas se cargarán como reglas `FLAT` en ARS con dos
  decimales, en `standard_shipping`, para cada zona técnica que resulte de la
  representación operativa: ARS 10.000 para Zona 1 y CABA; ARS 15.000 para
  Zona 2. El retiro es gratuito fuera de las reglas de delivery.
- No se agregan plazos de entrega, recargos, prioridades especiales, pisos ni
  tarifas por peso: no fueron acordados. Los campos no definidos quedan vacíos
  en la plantilla o con los valores por defecto del esquema, que no constituyen
  una decisión comercial nueva.
- `freeShippingEnabled` permanece en `false` sin umbral (D39). Ninguna regla de
  delivery puede resultar `0.00`; sólo el retiro es gratuito.
- Para Zona 4 no se carga ninguna regla `FLAT`, ni `0`, ni tarifa de
  transportista pendiente.
- `WEIGHT_RANGE`, `PER_WEIGHT` y `VOLUMETRIC` no se usan para estas tarifas
  fijas.

## 7. Configuración global y parámetros

| Parámetro                                                                        | Estado                                                                                                                                                      |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shippingEnabled`                                                                | Decisión confirmada: ofrecer envío a domicilio; carga en panel pendiente.                                                                                   |
| `pickupEnabled`                                                                  | Decisión confirmada: retiro gratuito en local de Lanús; carga en panel pendiente.                                                                           |
| `pickupAddress`                                                                  | Pendiente de verificar con la base de datos/el usuario. El valor provisional de `defaults.ts` no está confirmado.                                           |
| `pickupHours`, `pickupInstructions`                                              | Pendientes de definición operativa y carga.                                                                                                                 |
| Origen (`originAddress`, `originCity`, `originProvinceCode`, `originPostalCode`) | Dato mantenido manualmente en base de datos por el usuario; verificar y actualizar en panel si corresponde. Sin geolocalización automática.                 |
| `freeShippingEnabled`, `freeShippingThreshold`                                   | Confirmado deshabilitado por D39; sin umbral.                                                                                                               |
| `volumetricDivisor`                                                              | Pendiente de verificación operativa; sin uso en tarifas FLAT actuales.                                                                                      |
| `quoteTtlMinutes`                                                                | Pendiente de verificación operativa (valor de código por defecto 15, rango 1..240).                                                                         |
| `specialHandlingSurcharge`                                                       | Pendiente de definición; no inventar recargo.                                                                                                               |
| Fallback legado por distancia                                                    | Pendiente de verificar en entorno; no se leyó `.env`. Revisar que no amplíe cobertura fuera de CABA/Zona 1/Zona 2 ni ofrezca tarifa automática al interior. |

## 8. Plantillas y mapeo CSV actualizados

Ubicación `docs/templates/`:

- `B7_4_MAPEO_GEOGRAFICO.csv`: **mapeo oficial de referencia**, 939 líneas
  (encabezado + 938 registros), 18 columnas, UTF-8:
  `fuente`, `fecha_consulta`, `url_fuente`, `provincia_id`,
  `provincia_nombre`, `municipio_id`, `municipio_nombre`, `gobierno_local_id`,
  `gobierno_local_nombre`, `departamento_id`, `departamento_nombre`,
  `localidad_id`, `localidad_nombre`, `city_key_normalizado`,
  `localidad_categoria`, `zona_comercial`, `estado_mapeo`, `observaciones`.
  Incluye los 889 registros de Buenos Aires y los 49 de CABA. `estado_mapeo`
  vale `CLASIFICADA_POR_MUNICIPIO` en Buenos Aires y
  `CLASIFICADA_POR_PROVINCIA` en CABA; no significa zona cargada. Las
  observaciones marcan ambigüedades, duplicados, la nota de cotización manual
  de Zona 4 y que CABA no tiene municipio.
- `B7_4_CONFIGURACION.csv`: parámetros globales con decisión confirmada,
  carga y verificación; cobertura comercial confirmada y referencia al mapeo
  oficial.
- `B7_4_ZONAS.csv`: filas de control para cada partido de Zona 1, Zona 2,
  CABA y Zona 4, con `grupo_comercial` y `partido_objetivo`; los campos de
  delimitación operativa (`ciudad`, `prefijo_postal`) siguen vacíos porque
  todavía no hay una representación verificada que cubra cada partido completo.
  Los estados de delimitación/carga diferencian el mapeo oficial de la carga
  operativa pendiente.
- `B7_4_TARIFAS.csv`: filas de control para las reglas `FLAT` confirmadas
  (Zona 1 por partido, Zona 2, CABA) y una fila de Zona 4 marcada `NO_CARGAR`
  sin importe; los estados de delimitación/carga remiten al mapeo oficial y
  siguen bloqueados para Zona 1/Zona 2.

Son planillas de captura/control manual y documentación, **no un importador CSV
y la aplicación no las consume**. Los estados separan decisión, mapeo oficial,
representación operativa, carga y verificación. No pasar a `CARGADO_EN_PANEL` sin
realizar la carga real en un entorno autorizado.

## 9. Cómo cargar en `/envios` cuando se resuelva la representación operativa

1. **Precondición de entorno:** migraciones B7 y de pertenencia aplicadas y
   verificadas en el destino según runbook, con backup, ventana y autorización.
   No hacerlo en DEV/TEST compartida/PROD sin autorización.
2. **Configuración global:** OWNER/ADMIN en `/envios` verifica/actualiza retiro,
   origen, TTL, divisor y recargo; mantiene envío gratis deshabilitado (D39) y
   guarda.
3. **Retiro Lanús:** confirmar `pickupEnabled`, dirección exacta de Lanús,
   horarios e instrucciones antes de habilitar la operación.
4. **Zona 3 — CABA:** única zona con delimitación directa ya confirmada. Cuando
   exista autorización y entorno verificado, crear zona provincia `C`, sin
   ciudad ni prefijo, con `standard_shipping` activo y regla `FLAT` ARS 10.000.
   No asumir que los 49 nombres Georef de CABA deban cargarse como ciudades.
5. **Zona 1:** no cargar todavía zonas sólo-ciudad a partir del mapeo. Antes hay
   que resolver la cobertura total del partido (no sólo nombres exactos de
   Georef) y la ambigüedad `SAN FRANCISCO SOLANO` (Quilmes/Almirante Brown).
   Si se habilita una fuente de prefijos verificada o un selector controlado de
   localidad/ID oficial, crear las zonas técnicas que correspondan, cada una con
   regla `FLAT` ARS 10.000 en `standard_shipping`, sin solaparse con Zona 2 ni
   Zona 4.
6. **Zona 2:** no cargar todavía zonas sólo-ciudad a partir del mapeo. Antes hay
   que resolver la cobertura total de los 27 partidos y las colisiones
   `SAN FRANCISCO SOLANO` (con Zona 1) y `LOMA VERDE` (con Zona 4). No crear una
   zona sólo-provincia `B`; no usar un prefijo de 4 dígitos como única cobertura.
   Cuando esté resuelto, crear zonas técnicas disjuntas con regla `FLAT` ARS
   15.000 en `standard_shipping`.
7. **Zona 4 — Interior:** no crear zona ni regla automática. Definir antes el
   flujo de cotización manual; no cargar importe ni `0.00`.
8. **Cobertura y pedido de prueba:** cuando las zonas estén cargadas en un
   entorno autorizado, probar CABA, los cuatro partidos de Zona 1, ejemplos de
   Zona 2 y un destino del interior. Verificar que Zona 1 cobra ARS 10.000,
   Zona 2 ARS 15.000, CABA ARS 10.000, interior no recibe tarifa automática y
   retiro en Lanús es gratuito.
9. **Auditoría:** verificar los registros de auditoría de configuración, zonas
   y reglas; nunca incluir credenciales en logs.

## 10. Limitaciones técnicas y decisiones pendientes

- **Migración no aplicada y pruebas DB pendientes:** `ManualShippingQuote` y la
  migración `20261227120000_manual_shipping_quotes` están autorados en el repo,
  pero no ejecutados; los tests de integración/concurrencia con PostgreSQL
  quedaron autorados sin correr. No se cargaron zonas, reglas ni tarifas en
  bases reales.
- **Georef en código:** el catálogo estático `georef-2026-12-25` y el resolvedor
  oficial por IDs se usaron en API, validación, checkout y admin. La selección
  por IDs evita ambigüedad de nombres y conserva compatibilidad con el flujo
  legado sin IDs; el camino legacy no admite solicitud Z4 por IDs si faltan
  IDs oficiales.
- **Colisiones de ciudad entre zonas:** `SAN FRANCISCO SOLANO` (Zona 1/Zona 2) y
  `LOMA VERDE` (Zona 2/Zona 4) se resuelven por IDs Georef completos
  (provincia/municipio/localidad), no por texto de ciudad.
- **Sin fuente postal en el mapeo:** Georef no aporta CPA ni prefijos postales;
  no se relevaron ni inventaron. El código no usa el prefijo de 4 dígitos como
  única fuente de cobertura.
- **Flujo de cotización manual Zona 4:** implementado con modelo, endpoints
  públicos/admin, panel admin, token de 256 bits guardado como hash SHA-256,
  vínculo a tienda/checkout/sesión/destino, vencimiento, aceptación explícita y
  consumo atómico al crear el pedido. El enlace usa `${STOREFRONT_PUBLIC_URL}/checkout#quote=<token>`;
  el token no se guarda en claro ni se expone en listados/detalle. La respuesta
  pública no incluye calle/número/notas ni `tokenHash`. La cotización Z4
  aceptada fija el único método `standard_shipping` por el importe acordado.
- **Dirección de retiro y origen:** mantenidas por el usuario en base de datos;
  verificar y no actualizar automáticamente.
- **Fallback por distancia:** el camino legacy se mantiene para compatibilidad
  sin IDs; revisar variables de entorno para que no amplíe cobertura comercial
  fuera de lo acordado ni asigne tarifa automática al interior.
- **Transportistas reales** Andreani/Correo Argentino: adaptadores pendientes,
  sin red, cotización, etiquetas, webhooks ni seguimiento automático.
- **Parámetros operativos** (horarios, instrucciones, TTL, divisor, recargo)
  pendientes cuando apliquen.

## 11. Criterio de cierre y próximo paso

B7.4 permanece **abierto**. El código local ya implementa selección Georef por
IDs, tarifas fijas Z1–Z3, flujo manual Z4 y panel admin; sin embargo, para
cerrarlo se requiere: aplicar la migración `20261227120000_manual_shipping_quotes`
en un entorno autorizado; ejecutar los tests con PostgreSQL y concurrencia
(actualmente autorados sin ejecutar); verificar dirección de retiro/origen;
cargar configuración real si corresponde; validar cobertura y pedido de prueba
en DEV/TEST autorizados; y completar E2E de navegador. La integración real de
transportistas y etiquetas/webhooks sigue siendo posterior.

**Próximo paso concreto para `/envios`:** no considerar cargadas las tarifas ni
aplicada la migración hasta contar con autorización y backup/verificación del
entorno destino. El panel ya expone el selector progresivo Georef y la sección
de cotizaciones manuales, pero las pruebas DB/E2E y la carga real siguen
pendientes. No inventar tarifas para Zona 4 ni usar una regla `FLAT` para el
interior.
