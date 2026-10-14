# Decisiones de arquitectura (ADRs resumidos)

## D01 — Monolito modular, no microservicios

- Fecha: 2026-10-14. Estado: aceptada.
- Contexto: equipo pequeño, dominio con transacciones fuertes (pedidos/stock).
- Decisión: Express modular con API REST `/api/v1`.
- Alternativas: microservicios (rechazado: costo operativo sin necesidad),
  tRPC/GraphQL (rechazado: REST + OpenAPI maximiza compatibilidad).
- Consecuencia: extracción futura posible por módulos bien delimitados.

## D02 — Monorepo npm workspaces

- Fecha: 2026-10-14. Estado: aceptada.
- Alternativas: Turborepo/Nx (rechazados en Fase 1: complejidad sin
  beneficio con 1 app real; reevaluar al andamiar frontends).
- Consecuencia: scripts raíz delegan a workspaces; `packages/*` sin lógica
  de negocio, solo contratos.

## D03 — Express 5 (major actual estable)

- Fecha: 2026-10-14. Estado: aceptada.
- Contexto: npm muestra 5.3.0 como latest; la rama 5 es estable desde 2024.
- Consecuencia: evitar patrones v4 eliminados (ej. `app.use('*')`);
  middlewares verificados compatibles: helmet, cors, morgan,
  express-rate-limit v8.

## D04 — Prisma 7 con `prisma.config.ts`

- Fecha: 2026-10-14. Estado: aceptada.
- Contexto: Prisma 7 mueve la conexión y rutas a `prisma.config.ts`;
  el schema conserva solo `datasource db { provider }`.
- Fuente: documentación oficial v7 consultada en auditoría.
- Consecuencia: `datasource.url = process.env.DATABASE_URL` directo
  (sin `env()` helper) para no romper `prisma generate` sin DB.

## D05 — TypeScript ~5.9 en Fase 1 (no TS 7)

- Fecha: 2026-10-14. Estado: aceptada, reversible.
- Contexto: TS 7.0.2 es el latest pero cambia el toolchain; el ecosistema
  (vitest, tsx) está probado sobre TS 5.
- Consecuencia: reevaluar migración cuando el tooling la soporte sin fricción.

## D06 — Frontends diferidos a sus fases

- Fecha: 2026-10-14. Estado: aceptada.
- Contexto: matriz React 19 / Vite 8 / Vitest 5 muy nueva + criterio de salida
  de Fase 1 (instalación y migraciones sin errores).
- Decisión: Fase 1 = API + infra + paquetes; `apps/storefront|admin|
platform-admin` como placeholders documentados, fuera de workspaces hasta
  sus fases (4 y 8). Estructura objetivo intacta.
- Consecuencia: desviación temporal explícita, registrada aquí y en BACKLOG.

## D07 — Dinero con Decimal + moneda explícita

- Fecha: 2026-10-14. Estado: aceptada.
- Prisma `Decimal(12,2)`, moneda `ARS` por defecto; históricos inmutables en
  `OrderItem`. Nunca float binario para importes críticos.

## D08 — Tenant resuelto desde identidad validada

- Fecha: 2026-10-14. Estado: aceptada (implementación Fase 2).
- El `tenantId` enviado por el cliente jamás autoriza; middleware
  `requireTenant` + repositorios con alcance obligatorio + tests de
  aislamiento. RLS evaluado solo como defensa en profundidad (Fase 9).

## D09 — Health check que no falla sin DB

- Fecha: 2026-10-14. Estado: aceptada.
- `GET /api/v1/health` responde 200 con `db: "up" | "down"`; la API arranca
  sin base para desarrollo/diagnóstico. Los endpoints de negocio exigirán DB.

## D10 — Prettier + typecheck en Fase 1; ESLint en Fase 2

- Fecha: 2026-10-14. Estado: aceptada, reversible.
- Contexto: priorizar una Fase 1 verde y reproducible; el lint semántico se
  incorpora con el primer módulo de negocio para que tenga reglas útiles
  (no-excuses en catch, no-tenant-sin-alcance, etc.).

## D11 — Generador `prisma-client-js` en Prisma 7

- Fecha: 2026-10-14. Estado: aceptada, reversible.
- Contexto: Prisma 7 trae como default el generador nuevo `prisma-client`
  (código TS generado en un directorio propio, otro import), mientras que
  `prisma-client-js` sigue soportado (import clásico `@prisma/client`).
- Decisión: usar `prisma-client-js` (sin `output` explícito) para mantener el
  cableado estándar con tsx/vitest/ESM en Fase 1.
- Consecuencia: reevaluar la migración al generador nuevo cuando madure su
  integración con el toolchain (Fase 9 como temprano).

## D12 — Driver adapter obligatorio (`@prisma/adapter-pg` + `pg`)

- Fecha: 2026-10-14. Estado: aceptada.
- Contexto: en Prisma 7, `new PrismaClient()` sin adapter lanza
  `PrismaClientInitializationError` (verificado en ejecución). La conexión
  directa clásica ya no existe.
- Decisión: `Pool` de `pg` + `PrismaPg` en `apps/api/src/lib/prisma.ts`;
  sin `DATABASE_URL` el cliente no se crea y el health informa `db: "down"`.
- Consecuencia: dependencia real `pg` + `@prisma/adapter-pg` en la API.
