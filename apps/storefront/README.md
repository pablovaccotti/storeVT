# Tienda pública (`@tienda-saas/storefront`)

Web pública de la marca: inicio, catálogo, ficha de producto, carrito
persistido, checkout de cinco pasos y consulta del pedido. Consume los
endpoints públicos `/api/v1/public/...`.

**No procesa pagos.** La selección de pago no cobra; el pedido queda `PENDING`.
El retiro está disponible sin dirección. La entrega por zonas requiere aplicar
`20261021130000_shipping_zones` en DEV/TEST y cargar tarifas reales; el código
actual no debe ejecutarse contra esas bases antes de migrar y no inventa costos
de entrega.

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
`npx prisma migrate deploy`; **no** usar `migrate dev` ni `db push` sobre
DEV/TEST, que siguen en 15/15. La migración `20261021130000_shipping_zones`
está pendiente de autorización para esas bases. Vite proxea `/api` y `/uploads`
hacia `http://localhost:3001`.

## Variables

- `VITE_STORE_SLUG` (defecto `tienda`): tienda a mostrar.
- `VITE_API_URL` (opcional): base de la API; vacía = mismo origen.

## Carrito, checkout y pedido

- El carrito se persiste en el servidor (D31): invitado por cookie `HttpOnly`
  con token hasheado o usuario por sesión. `localStorage` solo acelera la UI;
  precios, stock y totales siempre se revalidan contra la API.
- El checkout usa `CheckoutSession` con token propio y pasos sin saltos; retiro
  no pide dirección y entrega la valida contra las zonas activas. El resumen
  final muestra subtotal, envío y total calculados en el servidor.
- Si el envío cambió o no tiene tarifa, la API responde
  `SHIPPING_CHANGED`/`SHIPPING_UNAVAILABLE` y la UI obliga a volver a REVIEW.
  Sin zonas activas no se ofrece entrega; retiro sigue disponible.
- La confirmación crea el pedido PENDING y reserva stock; todavía no hay cobro,
  preparación, despacho ni seguimiento.

## Scripts

`dev` · `build` (typecheck + Vite) · `preview` · `typecheck` · `test`
(Vitest + Testing Library; la API se mockea por módulo, sin base de datos).

Última ejecución registrada: 9 archivos, 58/58 en verde (2026-10-21).
