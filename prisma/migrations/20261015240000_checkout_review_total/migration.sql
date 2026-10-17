-- Total revisado en el paso REVIEW (B5.2a): baseline para bloquear la
-- creación del pedido si los precios cambian después de la revisión.
ALTER TABLE "checkout_sessions" ADD COLUMN "reviewSubtotal" DECIMAL(12,2);
