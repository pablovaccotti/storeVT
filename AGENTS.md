# AGENTS.md — Reglas de trabajo para sesiones de OpenCode

## 1. Lectura previa obligatoria

Antes de cada fase o incremento, leer `docs/ROADMAP.md`, `docs/DECISIONS.md`
y `docs/PROGRESS.md` (última entrada). Si existe contradicción, vale lo
registrado en `DECISIONS.md` salvo aprobación explícita del usuario.

## 2. Incrementos pequeños y verificados

- Cambios coherentes y revisables; nunca un archivo gigante con toda la lógica.
- Separar `routes → controller → service → repository`, validación Zod en el
  borde (única fuente: `packages/validation`) y acceso a datos con alcance de
  tenant obligatorio.
- Tras cada incremento relevante: `npm run typecheck`, tests afectados y
  `npx prettier --check` sobre lo modificado. Corregir antes de continuar.

## 3. Prohibiciones

1. Datos simulados que oculten integraciones incompletas (usar adaptador
   `Mock*` etiquetado + documentar pendiente).
2. Botones sin acción y endpoints vacíos presentados como terminados.
3. `catch` que oculte errores; el middleware centralizado registra y responde
   sin exponer detalles internos.
4. Desactivar o saltar pruebas para que la suite pase.
5. Cambios de dependencias/arquitectura sin entrada en `docs/DECISIONS.md`.
6. Eliminar funcionalidad previa sin justificación registrada.
7. Afirmar que una prueba se ejecutó sin haberla ejecutado.
8. Versionar secretos (`.env`, claves, credenciales). Solo `.env.example`.

## 4. Seguridad (resumen; detalle en `docs/SECURITY.md` desde Fase 2)

- Validar todo en servidor; autorizar por tenant + rol en backend (el
  frontend solo oculta UI, nunca autoriza).
- Nunca confiar en `tenantId`, totales, precios o descuentos enviados por
  el cliente: recalcular en servidor.
- Dinero con `Decimal`, moneda explícita; paginación con límites; rate-limit
  en endpoints sensibles; logs sin secretos ni PII innecesaria.

## 5. Estilo

- TypeScript estricto, ESM (`"type": "module"`), importes con extensión `.js`
  en código compilado con `tsc` (NodeNext).
- Nombres en inglés para código; documentación y mensajes de negocio en
  español (Argentina). Formato con Prettier (2 espacios, comillas simples,
  punto y coma).
- Commits pequeños y descriptivos (cuando el entorno lo permita).

## 6. Fases y criterios de salida

Los define `docs/ROADMAP.md`. Una fase solo pasa a `verificada` con su
criterio de salida cumplido y pruebas ejecutadas de verdad.

## 7. Cierre de sesión

Actualizar `docs/PROGRESS.md` (fecha, fase, archivos, funcionalidades,
comandos + resultados reales, pendientes, próxima tarea) y el estado de fases
en `docs/ROADMAP.md` y `docs/BACKLOG.md`. No marcar completo lo no verificado.
