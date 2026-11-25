# Panel de administración (`@tienda-saas/admin`)

Interfaz web del negocio para operar catálogo, inventario y envíos. Consume la
API real (`apps/api`); no tiene lógica de negocio propia.

## Desarrollo local

```powershell
# Terminal 1: API + base
docker compose up -d db
npm run dev -w apps/api

# Terminal 2: panel en http://localhost:5174
npm run dev:admin
```

Vite proxea `/api` → `http://localhost:3001`, por lo que las cookies de
sesión funcionan en mismo origen sin cambios de CORS. Ingresar con el usuario
del seed (`SEED_OWNER_EMAIL`).

## Variables

`VITE_API_URL` (opcional): base de la API. Vacía = mismo origen (proxy dev).

## Scripts

`dev` · `build` (typecheck + Vite) · `preview` · `typecheck` · `test`
(Vitest + Testing Library, cliente API mockeado por módulo).

## Pantallas

Resumen, Productos (lista + crear/editar), Categorías, Inventario
(movimientos, alertas, ajustes), Importación CSV (preview, errores, confirm) y
Envíos (retiro, zonas y tarifas; envío gratis deshabilitado por política).
Acciones de gestión ocultas para STAFF (el backend autoriza igual).

## Alcance actual y pendientes

El panel cubre catálogo, inventario, importación y envíos. **No** gestiona
pedidos, clientes, pagos ni carritos abandonados. La migración de zonas y las
tarifas comerciales reales siguen pendientes; el envío gratis no se configura
(D39). `/envios` no inventa valores y no debe usarse contra DEV/TEST antes de
aplicar la migración.

Última ejecución registrada de tests: 24/24 (2026-10-21).
