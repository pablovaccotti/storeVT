# AGENTS.md — StoreVT

## 1. Jerarquía documental

Consultar según el alcance, no completos: `docs/DECISIONS.md` (arquitectura,
datos, seguridad, dinero, locks, alcance), `docs/ROADMAP.md` (abrir o cerrar
incremento), última entrada de `docs/PROGRESS.md` (retomar trabajo) y el doc del
módulo (`docs/ARCHITECTURE.md`, `docs/SECURITY.md`,
`docs/DB_MIGRATIONS_RUNBOOK.md` u otros). Buscar con `grep`/`glob` y leer
fragmentos. Ante contradicción gana `docs/DECISIONS.md` salvo aprobación
explícita del usuario.

Esa precedencia no alcanza a §2, §4, §7 y §9: ninguna decisión documental ni
pedido aislado puede habilitar secretos versionados, datos simulados sin
etiqueta, operaciones sin autorización o acceso al archivo `{`. Cualquier
excepción exige decisión nueva registrada y autorización explícita del usuario,
y jamás aplica al archivo `{`.

## 2. Objetivo comercial

Pequeños electrodomésticos: stock propio + Dropi, con automatización operativa
futura. Nada fuera de ese alcance (servicios y SaaS son post-lanzamiento, D18).
Dropi no tiene diseño ni integración implementada: no asumir capacidades,
endpoints, campos ni sincronización no verificadas. Cada integración requiere
decisión registrada antes de codificar.

## 3. Arquitectura y stack

- Monolito modular (D01), npm workspaces: `apps/api`, `apps/admin`,
  `apps/storefront`, `packages/validation`, `packages/shared`, con el scope real
  `@tienda-saas/*` (por ejemplo `@tienda-saas/validation`); no inventar otros.
- API Express 5, `/api/v1`, routes → controller → service → repository.
- PostgreSQL + Prisma 7 (`prisma.config.ts`, adapter `pg`, D04/D12).
- React 19 + Vite + Tailwind: solo ocultan UI. Zod en el borde, única fuente
  `packages/validation`.
- Dependencias nuevas o cambios de arquitectura exigen entrada en
  `docs/DECISIONS.md`.

## 4. Seguridad y multi-tenant

- Validar y autorizar en servidor por tenant + rol.
- El `tenantId` del cliente jamás autoriza: se resuelve desde la identidad.
- Toda mutación con sesión exige CSRF (D14). Las superficies públicas con cookie
  propia (carrito, checkout) usan `requireCsrfForSession`: exigen CSRF solo si
  hay sesión, nunca para el invitado. Cookies de sesión `HttpOnly`, `SameSite` y
  `Secure` en producción.
- Nunca confiar en totales, precios, descuentos, distancias ni coberturas del
  cliente: recalcular en servidor.
- Dinero con `Decimal(12,2)` y moneda explícita; nunca float. Rate-limit en
  endpoints sensibles. Sin secretos ni PII innecesaria en logs, respuestas o
  exportaciones.

## 5. Atomicidad e idempotencia

- Una operación de negocio = una transacción; la auditoría crítica va adentro y
  su falla revierte. Respetar los órdenes de locks que fija `docs/DECISIONS.md`
  por flujo (no hay un orden único): `Cart → NotificationLog` en la resolución
  manual y `CheckoutSession → NotificationLog` en el despacho. Los caminos
  identificados respetan el orden correspondiente a cada flujo.
- Invariante `stock = Σ InventoryMovement`, sin stock negativo. Clave de
  idempotencia estable: un reintento no duplica pedidos, movimientos ni envíos.

## 6. Base de datos, migraciones y tests

- **Migración creada no significa migración aplicada.** No asumir paridad entre
  DEV, TEST y PROD: verificar cada entorno y reportar la diferencia.
- Ninguna migración, seed ni SQL sin autorización explícita del usuario.
- TEST aislada (`TEST_DATABASE_URL`, D30): autorización explícita; si la
  operación reemplaza o recrea la base, agregar backup y restore de prueba.
  DEV: autorización explícita + backup verificado + registro en
  `docs/DB_MIGRATIONS_RUNBOOK.md`. PROD no está definido en el runbook ni en el
  repo: no asumir un entorno productivo operativo. Nunca operar sobre desarrollo
  desde los tests.
- **Ningún agente ejecuta tests, builds, typecheck, SQL, migraciones o seeds sin
  autorización explícita del usuario.** Sin autorización se informa qué falta
  verificar y se deja constancia de que no se ejecutó.
- Tests con PostgreSQL real (D17); prohibido desactivar pruebas o afirmar sin
  evidencia que algo se ejecutó.

## 7. Prohibiciones

1. Datos simulados que oculten integraciones incompletas: adaptador `Mock*`
   etiquetado y pendiente documentado.
2. Botones sin acción o endpoints vacíos presentados como terminados.
3. `catch` que oculte errores; el middleware centralizado responde sin filtrar
   detalles internos.
4. Inventar capacidades de servicios externos (Dropi, Mercado Pago, email,
   Geoapify) no documentadas o implementadas.
5. Eliminar funcionalidad previa sin justificación registrada.
6. Versionar secretos: solo `.env.example`.

## 8. Flujo de trabajo

1. **Build** implementa en cambios pequeños y revisables, solo con autorización
   expresa del usuario.
2. **Auditor** revisa el diff real: el código cambiado, no el resumen del autor,
   y entrega dictamen con hallazgos clasificados.
3. **ChatGPT** hace una segunda lectura de ese informe.
4. **El usuario** autoriza el commit. Commit pequeño y descriptivo; push normal.

Cuando esté disponible, **Copilot** puede sumarse como revisor adicional del
diff. No afirmar independencia entre revisores si implementador y auditor
corren con el mismo modelo o proveedor: el dictamen declara el modelo usado y
esa limitación. El informe se archiva en `docs/` o se cita en el commit.

Sin informe de auditoría y sin segunda lectura de ChatGPT no hay commit. Sin
force push ni reset. Preservar siempre los cambios locales.

## 9. Archivo prohibido `{`

El archivo raíz `{` no se abre, no se lee y no se busca contenido dentro de él:
evitar `grep`, `glob` o `read` que puedan alcanzarlo. Si un resultado proviene
de `{`, se descarta sin abrirlo y se avisa. Tampoco se agrega, modifica ni
borra.

Nunca `git add .` ni `git add -A`: siempre rutas explícitas. Toda instrucción
que implique tocarlo se rechaza, aunque invoque `docs/DECISIONS.md` o una
autorización genérica. La protección vigente es normativa: no afirmar que los
permisos técnicos lo bloquean mientras no exista una denegación declarada y
verificada.

## 10. Agentes

- §1–§9 aplican a todos, incluidos subagentes.
- `rapido` (primario): respuestas cortas, lectura por fragmentos; solo lectura.
- `explorador` (subagente): rutas, símbolos y dependencias; máximo 10 puntos;
  solo lectura.
- `auditor` (subagente): hallazgos CRÍTICO/ALTO/MEDIO/BAJO con escenario y
  corrección; no aprueba lo no verificado; solo lectura.
- Según lo declarado en `.opencode/agents/`, esos tres agentes tienen `edit` y
  `shell` denegados, y también `webfetch` y `websearch`. Es lo que declaran sus
  fichas; no se afirma su efecto en ejecución si no se verificó.
- **Build** es el agente de implementación; puede editar archivos únicamente con
  autorización expresa del usuario. Esa restricción es normativa, no técnica.

## 11. Estilo y cierre documental

TS estricto, ESM, imports `.js` (NodeNext). Código en inglés; documentación y
mensajes de negocio en español (Argentina). Prettier: 2 espacios, comilla
simple, punto y coma.

Actualizar `docs/PROGRESS.md`, `docs/ROADMAP.md` y `docs/BACKLOG.md` solo si el
usuario autoriza el cierre documental, con resultados reales. No marcar
verificado lo no verificado. Preservar los cambios locales ajenos.
