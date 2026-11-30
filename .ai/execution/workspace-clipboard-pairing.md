# Workspace: vinculación desde la CLI y webapp

- La CLI emite un código de un solo uso y dos minutos por el canal de control local. Una emisión reemplaza la anterior sin revocar sesiones ni afectar los QR existentes.
- La CLI copia primero y después abre la URL (o un lanzador de webapp configurado); `token copy` no abre ventanas. No se imprimen credenciales. El texto de portapapeles identifica su origen para no enviar contenido de otros sitios ni pegar otros secretos automáticamente.
- Las sesiones de la instancia se guardan como hashes y vencimientos, con escritura atómica; expiran a los 30 días y cerrar sesión sigue revocándolas. El navegador solo reutiliza su cookie para el mismo host.
- La pantalla de entrada intenta la lectura automática únicamente con permiso concedido; quedan un botón de pegado y la entrada manual. El banner de instalación aparece tras autenticarse si hay una opción de instalación y no se ha cerrado en los últimos 30 días.
- Verificar CLI, caducidad, rotación, uso único, persistencia y revocación; cubrir permisos de portapapeles e instalación mediante pruebas de navegador.
