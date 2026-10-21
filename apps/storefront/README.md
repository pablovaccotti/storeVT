# Tienda pública (`@tienda-saas/storefront`)

Web pública de la marca: inicio, catálogo, ficha de producto, carrito
persistido, checkout de cinco pasos y consulta del pedido. Consume los
endpoints públicos `/api/v1/public/...`.

**No procesa pagos.** La selección de pago no cobra; el pedido queda `PENDING`.
La confirmación con envío real depende de `store_shipping_configs` y de las
migraciones pendientes.

## Rutas

| Ruta                     | Pantalla                                                 |
| ------------------------ | -------------------------------------------------------- |
| `/`                      | Inicio con categorías y novedades                        |
| `/catalogo`              | Catálogo con búsqueda, filtros, orden y paginación       |
| `/producto/:productSlug` | Ficha con variantes                                      |
| `/carrito`               | Carrito del servidor                                     |
| `/checkout`              | Checkout CONTACT → ADDRESS → SHIPPING → PAYMENT → REVIEW |
| `/pedido/:number`        | Pedido PENDING, con cancelación del dueño                |

## Desarrollo local

```powershell
# Terminal 1: base y API (la tienda del seed usa el slug `tienda`)
docker compose up -d db
npm run dev

# Terminal 2: tienda en http://localhost:5173
npm run dev:store
```

En una base nueva y autorizada las migraciones se aplican con
`npx prisma migrate deploy`; **no** usar `migrate dev` sobre la base actual:
tiene 8 migraciones aplicadas y 7 pendientes. Vite proxea `/api` y `/uploads`
hacia `http://localhost:3001`.

## Variables

- `VITE_STORE_SLUG` (defecto `tienda`): tienda a mostrar.
- `VITE_API_URL` (opcional): base de la API; vacía = mismo origen.

## Carrito, checkout y pedido

- El carrito se persiste en el servidor (D31): invitado por cookie `HttpOnly`
  con token hasheado o usuario por sesión. `localStorage` solo acelera la UI;
  precios, stock y totales siempre se revalidan contra la API.
- El checkout usa `CheckoutSession` con token propio y pasos sin saltos; el
  resumen final muestra subtotal, envío y total calculados en el servidor.
- Si el envío cambió o no está configurado, la API responde
  `SHIPPING_CHANGED`/`SHIPPING_UNAVAILABLE` y la UI obliga a volver a REVIEW.
- La confirmación crea el pedido PENDING y reserva stock; todavía no hay cobro,
  preparación, envío ni entrega.

## Scripts

`dev` · `build` (typecheck + Vite) · `preview` · `typecheck` · `test`
(Vitest + Testing Library; la API se mockea por módulo, sin base de datos).

Última ejecución registrada: 9 archivos, 58/58 en verde (2026-10-21).
