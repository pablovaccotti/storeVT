# Operación y runbook — StoreVT

Estado al 2026-12-20: guía operativa mínima para el MVP local/aislado. No hay
infraestructura productiva ni monitoreo externo configurados todavía.

## 1. Señales del servicio

- Liveness: `GET /api/v1/health` responde `200` si el proceso está vivo, sin
  esperar a PostgreSQL; `db` refleja el último estado conocido (`down` al
  arrancar hasta la primera consulta de readiness).
- Readiness: `GET /api/v1/ready` sondea la base con timeout acotado (2 s por
  defecto) y responde `200` con `db: "up"` o `503` con `db: "down"`. Usar solo
  `/ready` para decidir si la instancia recibe tráfico.
- Logs de la API con `pino` según `LOG_LEVEL`; el middleware centralizado
  registra errores 5xx y responde sin filtrar detalles internos. No incluir
  secretos, tokens ni datos personales innecesarios en logs o reportes.
- Límite global actual: rate limit en `/api/` (en memoria, por instancia);
  revisar antes de escalar horizontalmente.

## 2. Diagnóstico rápido

1. **`/ready` devuelve 503**: revisar disponibilidad de PostgreSQL, credenciales
   y pool de conexiones. `/health` seguirá en 200 con el último estado conocido;
   no confundir liveness con readiness.
2. **API no arranca en producción**: leer el error de `assertProductionConfigReady`
   (enumera variables inválidas sin mostrar valores). Revisar `DATABASE_URL`,
   `CORS_ORIGIN`, `STOREFRONT_PUBLIC_URL` y `EMAIL_PROVIDER`; no pegar secretos
   en tickets o chats.
3. **Error 5xx en checkout/pedidos**: buscar el evento por request en logs de
   API; verificar migraciones aplicadas en el entorno correspondiente y volver a
   reproducir en TEST aislado. No ejecutar SQL directo sin autorización.
4. **Notificaciones sin enviar**: con `EMAIL_PROVIDER=none` no hay proveedor
   real. La notificación de recuperación se crea `PENDING` con
   `provider='none'` y `errorCode='NO_PROVIDER'`; el scheduler omite la vuelta
   completa sin leer ni escribir mientras el proveedor sea `none` y la deja
   `PENDING`. Si el despacho se invoca y el proveedor devuelve
   `NOT_CONFIGURED`, la cierra como `BLOCKED/NO_PROVIDER` con intento
   `FAILED/FAILED`, sin reintentos indefinidos. No interpretar `PENDING` como
   envío en curso ni `BLOCKED` como fallo transitorio.

## 3. Base de datos y migraciones

- El único entorno usado para pruebas de esta sesión es TEST aislado
  (`127.0.0.1:5433`, base `ecommerce_saas_test`, volumen y credenciales
  dedicados, D30). Nunca reutilizar ni operar shared TEST, DEV o PROD sin
  autorización explícita del usuario y backup verificado.
- Antes de migrar: leer `docs/DB_MIGRATIONS_RUNBOOK.md`, confirmar entorno,
  verificar backup/restauración de prueba cuando corresponda y registrar la
  ejecución. `prisma migrate deploy` no se ejecuta desde CI ni automáticamente.
- Estado verificado al 2026-12-20: TEST aislado con **23/23 migraciones y 28
  tablas públicas** (incluye la migración 23 de D55). Shared TEST/DEV/PROD no
  fueron operados en esta sesión; su paridad debe verificarse antes de producción.

## 4. Backups y recuperación

- El repo no define backups productivos, PITR, retención ni copias externas.
  `docker-compose.yml` usa un volumen local de desarrollo y los scripts de
  `scripts/` (`test-db-backup-verify.ps1`, `test-shared-*`, etc.) corresponden a
  validaciones históricas de TEST, no a un plan de recuperación productivo.
- Antes de producción se requiere backup gestionado/externo cifrado, política
  de retención, copia fuera del host y simulacros de restauración autorizados.
- No ejecutar restauraciones, borrados, `prisma migrate reset` ni seeds
  destructivos sin autorización expresa.

## 5. Respuesta a incidentes

- Ante fallo de base: retirar la instancia de tráfico (`/ready` en 503), revisar
  disponibilidad/credenciales, no exponer `DATABASE_URL` y no improvisar
  restauraciones sobre datos compartidos.
- Ante error de configuración: corregir variables en el gestor de secretos y
  reiniciar; la API no debe arrancar con `EMAIL_PROVIDER=mock` ni URLs locales
  en producción.
- Ante comportamiento anómalo de pedidos/stock: preservar logs y evidencia,
  evitar cambios manuales de stock; el invariante es
  `stock = Σ InventoryMovement` con auditoría transaccional (D01–D55).
- Registrar incidente, impacto y acciones; no afirmar causas no verificadas.

## 6. Mantenimiento y controles

- Antes de cambios: `prettier --check`, `npm run typecheck`, tests focalizados y
  suite API contra TEST aislado con PostgreSQL real; los tests no se desactivan
  para ocultar fallos.
- La suite de API modifica solo fixtures propios registrados por el harness; no
  tocar datos base ni entornos compartidos.
- Scheduler de recuperación apagado por defecto
  (`ABANDONED_SCHEDULER_ENABLED=false`); si se habilita, definir una única
  instancia/coordinación operativa y verificar su comportamiento.
- Auditoría y logs: revisar `docs/SECURITY.md` y D55; retención y RLS siguen
  pendientes de definición.

## 7. Pendientes operativos

- Monitoreo/alertas de `/ready`, latencia y errores 5xx; logs centralizados.
- Backups automáticos externos y simulacro de restauración productivo.
- Rotación de secretos, plan de capacidad y revisión de dependencias:
  `npm audit --omit=dev` mantiene **3 high / 0 critical**
  (`prisma`/`@prisma/config`/`effect`; el fix automático propone
  `prisma@6.12.0`, incompatible y no aplicado) y `npm audit` completo queda en
  **6 avisos (2 critical dev `vitest`/`tinypool`, 3 high, 1 moderate)**; el fix
  automático propone `vitest@4.1.12`, salto mayor no aplicado (D57). Antes de
  un release hay que alinear `prisma` CLI/generado con `@prisma/client` y
  `@prisma/adapter-pg` (hoy 7.10.1 frente a 7.10.0; D58), con autorización y
  `prisma generate`, y verificar el build de producción.
- E2E de navegador en staging y checklist de lanzamiento completo
  (`docs/LAUNCH_CHECKLIST.md`).
