# Auditoría del proyecto existente (Fase 0)

Fecha: 2026-10-14
Directorio auditado: `C:\Users\pablovt\Desktop\proyectos\tienda_shopify`

## 1. Resultado principal

**El directorio está vacío.** No existe ningún proyecto previo de petshop ni de ecommerce,
ni archivos (incluyendo ocultos) dentro de `tienda_shopify`.

Verificación ejecutada:

- `Get-ChildItem -Force` sobre el directorio: 0 entradas.
- No hay `package.json`, `README`, `.env`, migraciones ni código fuente.
- No hay repositorio Git (`git` 2.47.0 disponible, pero sin inicializar aquí).

El directorio padre (`proyectos/`) contiene otras carpetas ajenas al alcance
(`backend`, `stella-backend`, `stella-studio-web`, etc.). No se inspeccionaron
por estar fuera del alcance; no se reutiliza código de ellas.

## 2. Entorno local disponible

| Herramienta      | Versión detectada | Observación                              |
| ---------------- | ----------------- | ---------------------------------------- |
| Node.js          | v20.20.0          | LTS, apto para el backend                |
| npm              | 10.8.2            | Workspaces soportados                    |
| Git              | 2.47.0            | Sin inicializar en este directorio       |
| Docker           | 29.8.2            | Disponible, con Compose v5.5.1           |
| PostgreSQL local | no instalado      | Se provee vía Docker Compose (imagen 16) |

Últimas versiones estables en npm al momento de auditar (referencia para pines):

| Paquete         | Último en npm                    | Decisión Fase 1 (ver `docs/DECISIONS.md`) |
| --------------- | -------------------------------- | ----------------------------------------- |
| express         | 5.3.0                            | `^5` (major estable desde 2024)           |
| prisma / client | 7.10.0 / 7.10.0 (8.0.0-rc en RC) | `^7` estable, formato `prisma.config.ts`  |
| zod             | 4.6.7                            | `^4`                                      |
| typescript      | 7.0.2                            | `~5.9` (ecosistema más amplio y probado)  |
| vitest          | 5.0.4                            | `^3.2` (estable y documentado)            |
| react           | 19.3.1                           | `^19` (fase de frontends, no Fase 1)      |
| vite            | 8.3.4                            | `^7` (fase de frontends, no Fase 1)       |

## 3. Código reutilizable

Ninguno. No hay código previo en el directorio.

## 4. Funcionalidades terminadas / incompletas / rotas

No aplica (directorio vacío). El riesgo opuesto existe: partir de cero obliga a
disciplina de fases para no declarar "terminado" lo que sea solo andamiaje.

## 5. Riesgos y problemas detectados

1. **Sin historial Git**: inicializar repositorio desde el inicio (Fase 1).
2. **Sin PostgreSQL nativo**: dependencia de Docker para la base de datos.
   Mitigación: `docker-compose.yml` con Postgres 16 + healthcheck; el endpoint
   de salud reporta `db: down` sin caerse si la base no está disponible.
3. **Prisma 7 cambia el formato de configuración** (`prisma.config.ts` en lugar
   de `datasource url` en el schema). Hacerlo mal rompe `migrate`/`generate`.
   Mitigación: seguir la documentación oficial v7 verificada en esta auditoría.
4. **Matriz de versiones frontend (React 19 / Vite 8 / Vitest 5 muy nuevos)**:
   riesgo de incompatibilidades si se andamian los 3 frontends ya.
   Mitigación: Fase 1 cubre backend + infra + paquetes compartidos; los
   frontends se andamian en sus fases (4 y 8) con placeholders documentados.
5. **Secretos**: aún no existen; establecer desde Fase 1 la regla de nunca
   versionar `.env` (solo `.env.example`).
6. **Sin CI**: agregarlo en Fase 1 (workflow mínimo: install, generate,
   typecheck, tests).

## 6. Conclusión

Directorio vacío documentado. Nada que preservar, migrar ni justificar su
eliminación. Se aprueba iniciar el proyecto desde cero según la arquitectura
propuesta en `docs/ARCHITECTURE.md`, comenzando por la Fase 1.
