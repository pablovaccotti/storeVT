# Tienda pública (`@tienda-saas/storefront`)

Web pública de la marca: catálogo, ficha de producto y carrito. Consume los
endpoints públicos (`/api/v1/public/...`); sin cuentas ni checkout todavía.

## Desarrollo local

```powershell
# Terminal 1: API + base (con tienda del seed: slug `tienda`)
docker compose up -d db
npx prisma migrate dev
npx prisma db seed
npm run dev -w apps/api

# Terminal 2: tienda en http://localhost:5173
npm run dev:store
```

Vite proxea `/api` y `/uploads` → `http://localhost:3001`.

## Variables

`VITE_STORE_SLUG` (defecto `tienda`): tienda a mostrar. `VITE_API_URL`
(opcional): base de la API; vacía = mismo origen.

## Carrito (D29)

`localStorage` por tienda (`storefront:cart:<slug>`) con solo
`{variantId, quantity}`. Precios, stock y subtotal siempre del servidor
(`cart/validate`); inválidos marcados con motivo y botón de limpieza.

## Scripts

`dev` · `build` (typecheck + Vite) · `preview` · `typecheck` · `test`
(Vitest + Testing Library, API mockeada por módulo).
