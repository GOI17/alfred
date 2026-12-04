# Piloto administrado de acceso remoto

Dos instalaciones por invitación. El Worker no procesa tráfico del Workspace y
no necesita credenciales administrativas de Cloudflare. La instalación guarda
su clave Ed25519 y el token de su propio túnel en el directorio de datos local.
El acceso se habilita explícitamente; no hay llamadas al Worker al arrancar.
El piloto soporta macOS y Linux (x64/ARM64), HTTP local en `127.0.0.1:4310`, sin
`--share` y sin configuración manual de túnel. Windows queda fuera del piloto.

## Preparación del operador (solo planes gratuitos)

1. En la cuenta que administra `alfredlabs.org`, confirma que se pueden usar
   Workers, D1 y Cloudflare Tunnel sin contratar un plan ni activar complementos
   de pago. Verifica que los tres subdominios del piloto estén libres. No
   reemplaces DNS, reglas o recursos existentes. Si se requiere pagar, detén el
   despliegue.
2. En Zero Trust, crea **dos túneles administrados remotamente**, no Quick
   Tunnels. En cada uno agrega una ruta de aplicación publicada con su hostname,
   `workspace-pilot-1.alfredlabs.org` o `workspace-pilot-2.alfredlabs.org`, y
   destino `http://127.0.0.1:4310`. No establezcas un HTTP Host Header alternativo:
   Workspace valida el hostname original. No instales los conectores en el
   equipo del operador. Si existen reglas de caché amplias en la zona, asegúrate
   de que nunca cacheen `/api/*` en estos dos hosts.
3. Crea una base D1 `alfred-remote-pilot` en Free. Desde el panel D1, ejecuta
   `schema.sql` una vez. Genera **dos valores independientes de 32 bytes
   aleatorios** y codifícalos en base64url sin padding (43 caracteres). Conserva
   cada invitación en un gestor de secretos. Inserta únicamente sus hashes
   SHA-256 (64 dígitos hexadecimales calculados sobre el texto de la invitación):

   ```sql
   INSERT INTO pilot_slots (id, invite_hash) VALUES
     (1, '<hash de la primera invitación>'),
     (2, '<hash de la segunda invitación>');
   ```

4. Configura el Worker con `wrangler.example.jsonc` (copia local a
   `wrangler.jsonc` con el ID real de D1) y `worker.mjs`. Usa Wrangler desde un
   entorno autorizado o configura los mismos valores en el panel. La base debe
   estar enlazada como `PILOT`. En **Secrets** del Worker, el operador introduce
   `TUNNEL_TOKEN_1` y `TUNNEL_TOKEN_2`, cada uno para su túnel. No copies tokens
   en el código, argumentos de comandos, archivos versionados, chats ni logs.
   Despliega con `connect.alfredlabs.org` como dominio personalizado y deja
   deshabilitados `workers.dev`, URL de preview y logs de ejecución. No actives
   un plan de pago si se agota una cuota.
5. Distribuye la build del Workspace y entrega cada invitación por un canal
   privado a su participante. El primer Workspace que canjee la invitación se
   queda con ese cupo. No hay registro abierto ni recuperación de cuenta. Si un
   canje se interrumpe antes de guardar la asignación, se puede reintentar desde
   la misma instalación con la misma invitación.

## Aceptación antes de ampliar el piloto

- Dos instalaciones limpias, en equipos distintos, activan con sus respectivas
  invitaciones sin `cloudflared` en el PATH. Reciben URLs HTTPS diferentes.
- Desde un teléfono en datos móviles, abrir la URL sin sesión pide autenticación.
  Emparejar por QR, intentar reutilizarlo desde otro navegador y comprobar el
  rechazo. Verificar que una actualización en el equipo llega por SSE al móvil
  sin recargar la página.
- Desconectar y reiniciar normalmente Workspace: el uso local no se interrumpe.
  Reactivar sin invitación y comprobar que el enlace y la sesión móvil se conservan.
- Un tercer Workspace no puede reutilizar ninguna de las dos invitaciones.
  Simular un fallo de aprovisionamiento y comprobar que el acceso local sigue
  disponible. Validar que el modo manual no cambia.

## Revocación

Marca el cupo como revocado en D1 para impedir nuevas entregas de credenciales.
**Eso no invalida las credenciales ya entregadas**. Para revocar por completo,
retira la ruta pública, desconecta los conectores en Cloudflare y elimina el
túnel según corresponda. No reasignes el mismo hostname a un usuario diferente
sin una estrategia explícita de aislamiento del estado del navegador. La pérdida
de la identidad o del directorio de datos requiere intervención del operador.

Prueba local del protocolo y del límite SQL: `node --test infra/remote-pilot/worker.test.mjs`.
