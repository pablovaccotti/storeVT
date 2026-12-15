# Proveedores de email transaccional (B5.4b-R2 / B5.4c)

> Evaluación técnica, **sin contratación ni cuentas creadas**. Los valores se
> verificaron el 2026-12-04 en las páginas públicas indicadas. Los precios y
> límites pueden cambiar: confirmarlos antes de contratar. SendGrid no expone su
> tabla en texto estático; sus valores se marcan como no verificados.

## Comparación breve

| Criterio                | Resend                                                                        | Brevo                                                                                                                 | SendGrid                                                                |
| ----------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| API                     | REST + SMTP + SDKs oficiales; batch; cabecera de idempotencia                 | REST + SMTP + SDKs (PHP, Node, Python, Ruby, Go, Java, C#); batch de hasta 1.000; idempotencia UUID con TTL de 30 min | REST + SMTP + SDKs; batch; API madura                                   |
| Plan gratuito           | 3.000 emails/mes, límite de 100/día; 3 dominios; 1 webhook; retención 30 días | 300 emails/día (9.000/mes); API y SMTP completos; webhooks; sin tarjeta                                               | 100 emails/día (referencia histórica; **verificar**)                    |
| Primer plan pago        | Pro USD 20/mes por 50.000; excedente USD 0,90/1.000                           | Starter USD 9/mes por 5.000; Standard USD 18/mes; Professional USD 499/mes por 150.000; también PAYG                  | Essentials desde ~USD 19,95/mes por 50.000 (**no verificado**)          |
| Dominio y autenticación | DKIM, SPF y DMARC; dominio propio; IP dedicada como add-on                    | SPF, DKIM y DMARC; dominio propio; IP dedicada opcional                                                               | SPF, DKIM y DMARC; dominio propio; IP dedicada según plan               |
| Webhooks y eventos      | Todos los eventos; endpoints firmados; 1 en Free, 5 en Pro                    | Aperturas, clics, rebotes y entregas; webhooks salientes                                                              | Eventos de entrega, rebotes, aperturas y clics; webhooks                |
| Costos posteriores      | Excedente por 1.000; add-ons de dominios/IP/SSO                               | Escalones por volumen; créditos PAYG sin vencimiento                                                                  | Escalones por volumen; estructura Twilio                                |
| Adecuación a ecommerce  | Muy buena para email transaccional y equipos chicos; DX simple                | Muy buena si se busca todo-en-uno (email, SMS, WhatsApp, CRM), hosting UE y GDPR                                      | Buena para empresas con relación Twilio o volúmenes altos; más compleja |

### Resend

- **Fortalezas**: API pequeña y clara, buen rendimiento para emails
  transaccionales, plantillas React Email, webhooks firmados y dominio con
  DKIM/SPF/DMARC. El plan gratuito alcanza para una tienda con pocos recuperos
  diarios.
- **Límites**: 100 emails/día en Free; sin suite de marketing/CRM; el envío
  masivo y la analítica avanzada pertenecen a otros planes.
- **Encaje**: si el objetivo es solo recordatorios de carrito, confirmaciones y
  recuperación, es la opción más simple de integrar.

### Brevo

- **Fortalezas**: plan gratuito de 300/día, API y SMTP completos, idempotencia
  explícita, webhooks, hosting en la UE, cumplimiento GDPR/ISO 27001 y canales
  adicionales (SMS/WhatsApp). Útil si la tienda quiere centralizar comunicación.
- **Límites**: la plataforma es más amplia que un simple email transaccional; la
  configuración y la terminología de marketing/CRM agregan superficie. Los
  precios de los planes pagos combinan volumen de email y funciones de
  marketing.
- **Encaje**: buena alternativa si importa la residencia de datos en la UE o se
  prevé sumar SMS/WhatsApp; el plan gratuito permite validar el flujo sin costo.

### SendGrid

- **Fortalezas**: plataforma madura, gran ecosistema, API/SMTP, webhooks y
  controles de deliverability; integración natural si ya se usa Twilio.
- **Límites**: la página oficial de precios se renderiza dinámicamente y no se
  pudo verificar la tabla vigente en esta sesión. La estructura de planes y
  add-ons es más compleja que Resend/Brevo. Los valores de referencia deben
  confirmarse antes de contratar.
- **Encaje**: razonable para volúmenes altos o una organización que ya opera con
  Twilio; no es la opción más simple para una tienda pequeña.

## Recomendación técnica

1. **Primera opción: Resend**, por la simplicidad del adaptador, el plan
   gratuito suficiente para recuperos de una tienda chica y la separación clara
   entre email transaccional y marketing.
2. **Alternativa: Brevo**, si se prioriza hosting UE/GDPR, un plan gratuito más
   generoso en cantidad diaria o la posibilidad de sumar SMS/WhatsApp.
3. **SendGrid** queda para una decisión posterior si aparece una relación con
   Twilio o un volumen que justifique su estructura.

No se contrata ni se elige definitivamente en R2. La decisión requiere aprobación
del negocio, dominio verificado y credenciales fuera del repositorio.

## Garantías: propias del sistema vs. dependientes del proveedor

La preparación B5.4c-R0 separa lo que el sistema puede garantizar por sí mismo
de lo que solo puede prometer el proveedor elegido. Ninguna garantía local se
apoya en una capacidad supuesta.

| Garantía                                              | Origen                      | Estado                                                               |
| ----------------------------------------------------- | --------------------------- | -------------------------------------------------------------------- |
| Un solo despacho por notificación                     | Claim atómico PostgreSQL    | Garantizado por B5.4b; no depende del proveedor                      |
| Una notificación por intento y tipo                   | Unicidad en base            | Garantizado por B5.4b                                                |
| Identidad estable entre reintentos/reconciliación     | App (`recovery-email:<id>`) | Garantizado; el proveedor debe reutilizarla                          |
| Deduplicación de reintentos en el proveedor           | Proveedor                   | Solo si declara `capabilities.idempotency`; ventana a verificar      |
| Aceptación del mensaje                                | API del proveedor           | `SENT_CONFIRMED`; no implica entrega                                 |
| Entrega, rebote, queja y diferido                     | Webhooks del proveedor      | Contrato tipado preparado; sin endpoint ni verificación concreta aún |
| Reconciliación de un resultado ambiguo                | Proveedor                   | Solo con `capabilities.reconciliation` + `reconcile` implementado    |
| Resultado nunca inventado ante timeout/error genérico | App                         | Garantizado: se clasifica `OUTCOME_UNKNOWN` → `AMBIGUOUS`            |

Notas por proveedor (a confirmar al contratar; no se verificaron cuentas):

- **Resend** documenta una cabecera de idempotencia; confirmar su ventana y si
  permite consultar el estado por esa clave. Sus webhooks son firmados.
- **Brevo** documenta idempotencia UUID con TTL de 30 minutos según la tabla
  comparativa; confirmar la ventana vigente y la consulta de estado.
- **SendGrid** tiene webhooks y eventos de entrega; la consulta de estado y la
  ventana de idempotencia deben verificarse en su documentación vigente.

Aunque el proveedor no ofrezca deduplicación ni reconciliación, el sistema no
duplica envíos localmente: un `AMBIGUOUS` permanece sin reenvío automático hasta
una resolución válida.

## Integración prevista

- El dominio ya cuenta con el puerto `EmailProvider`
  (`apps/api/src/modules/notifications/email-port.ts`). Un adaptador real debe
  traducir la respuesta del proveedor a `SENT_CONFIRMED`, `REJECTED_CONFIRMED`,
  `OUTCOME_UNKNOWN` o `NOT_CONFIGURED`, sin cambiar el dominio de recuperación.
  Solo debe lanzar `EmailProviderRejection` cuando pueda garantizar que el
  mensaje no fue aceptado; cualquier otro fallo es `OUTCOME_UNKNOWN`.
- El adaptador real debe declarar `capabilities` (`idempotency`,
  `reconciliation`, `webhooks`) y no puede asumir que el sistema las infiere.
  `EMAIL_FROM` y `EMAIL_REPLY_TO` se validan al arranque; un proveedor distinto
  de `none` exige `EMAIL_FROM`.
- Webhooks: `EmailWebhookPort`
  (`apps/api/src/modules/notifications/webhook-port.ts`) define la verificación
  de firma sobre el cuerpo crudo y eventos normalizados de entrega, diferido,
  rebote y queja, sin dirección completa. Falta el endpoint, la firma concreta y
  la persistencia/reconciliación de esos eventos.
- Variables previstas: `EMAIL_PROVIDER`, `EMAIL_FROM` y `EMAIL_REPLY_TO`. La
  clave de API se guardará como secreto local/gestor de secretos, nunca en
  `.env.example` ni en el repositorio.
- El mensaje incluye una clave de idempotencia estable derivada del id de
  `NotificationLog`; el token de recuperación viaja solo en el enlace del
  fragmento y no se registra en logs. Un reintento o una reconciliación deben
  reutilizar esa misma clave y no asumir que el proveedor la soporta.
- Antes de producción: verificar SPF, DKIM y DMARC; definir subdominio de envío;
  configurar webhooks con firma; definir política de rebotes, quejas y
  supresión; acordar retención/DPA; y probar el flujo con una cuenta de staging.
  Mientras no exista consulta de estado, un resultado `AMBIGUOUS` no se reenvía.
- **Requisito de habilitación**: un proveedor real no puede habilitar el
  despacho automático si no ofrece reconciliación compatible
  (`capabilities.reconciliation` **y** `reconcile`). Debe poder responder, para
  la misma clave de idempotencia, si el mensaje fue aceptado, rechazado o sigue
  desconocido. El dominio nunca deduce un envío por ausencia de respuesta.
- **Resolución manual**: OWNER/ADMIN puede cerrar un `AMBIGUOUS` únicamente como
  `FAILED` cuando tenga evidencia de que el proveedor no aceptó el mensaje;
  queda actor, motivo y fecha. Un operador no puede declarar `SENT`: ese estado
  exige confirmación del proveedor por reconciliación. La operación es
  transaccional e idempotente y una segunda resolución devuelve conflicto sin
  sobrescribir el resultado.

## Semántica visible: aceptación, entrega y rechazo (B5.4c-R1)

El estado persistido `SENT` significa **aceptado por el proveedor**, no
entregado. La UI de administración muestra “Aceptada por el proveedor; entrega
sin confirmar” y una nota que aclara que la entrega, los rebotes y las quejas
requieren webhooks todavía no implementados. `FAILED` se muestra como
“Rechazada o fallida” y `AMBIGUOUS` como “Ambigua: puede estar aceptada”.

No se agregó un estado `DELIVERED` ni una columna `deliveryStatus`: el contrato
persistido actual no puede representarlo sin migración/schema y esta etapa no
los modifica. Ese estado queda pendiente para la integración de webhooks.

## Webhooks: bytes, tiempo y replay (B5.4c-R1)

`EmailWebhookRequest.rawBody` es `Uint8Array` (compatible con `Buffer`) para que
la firma se verifique sobre los bytes originales, antes de parsear o
re-serializar el JSON. El contrato exige además:

- validar timestamp dentro de una ventana de tolerancia
  (`EMAIL_WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS`, 300 s por defecto);
- deduplicar por `eventId` antes de aplicar un evento;
- responder `INVALID_SIGNATURE` sin filtrar payload ni datos del emisor;
- no aceptar eventos sin firma válida ni simular eventos con `UNSUPPORTED`.

Siguen pendientes el endpoint, la firma concreta de cada proveedor y la
persistencia/reconciliación de eventos.

## Configuración de `mock` y compatibilidad (B5.4c-R1)

`EMAIL_PROVIDER=mock` exige `EMAIL_FROM` desde B5.4c-R0. Un entorno de
development/test que usaba `mock` sin remitente debe completarlo antes de
arrancar; es un cambio de compatibilidad intencional para no ocultar una
configuración incompleta.

En producción, `mock` con `EMAIL_FROM` válido se degrada a `none`; `mock` sin
`EMAIL_FROM` detiene el arranque en `readEmailConfig`. No se envía ni se simula
un email en ninguno de los dos casos.

## Fuentes verificadas

- Resend, precios: <https://resend.com/pricing> (consultado 2026-12-04).
- Brevo, precios y email transaccional: <https://www.brevo.com/pricing/> y
  <https://www.brevo.com/products/transactional-email/> (consultado 2026-12-04).
- SendGrid/Twilio, precios: <https://sendgrid.com/en-us/pricing> (página
  dinámica; tabla no verificable en esta sesión).

## Pendientes

- Elegir proveedor y aprobar costo.
- Configurar dominio, SPF/DKIM/DMARC y remitente verificado.
- Implementar el adaptador HTTP real y el manejo de webhooks.
- Definir reintentos/backoff, supresión y alertas operativas.
- Aplicar la migración de recuperación y verificar concurrencia/rollback en
  PostgreSQL.
