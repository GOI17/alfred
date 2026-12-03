# Navegador integrado de Workspace

- Reemplazar el panel antiguo por un navegador con pestañas, barra de dirección y navegación en el dock de la conversación. Permitir abrirlo, ocultarlo y ampliarlo en escritorio, y acceder desde el menú de acciones en móvil.
- Conservar Chromium separado de Alfred: la web/PWA no reutiliza la vista nativa de Codex ni inserta páginas sin aislamiento. Las pestañas son de la sesión del servidor, no se guardan en el historial de conversaciones. Se liberan al cerrar la pestaña o eliminar/cambiar la raíz de la conversación.
- Menú contextual accesible en enlaces HTTP(S) de conversaciones de Alfred: apertura externa mediante el cliente y apertura en una pestaña de Alfred. No cambiar clic normal, enlaces a archivos ni citas. Un cliente web normal no puede forzar que una pestaña externa cambie de aplicación.
- Exponer `open_workspace_browser` al agente incorporado: sin acceso de solo lectura, con confirmación de la URL exacta incluso en acceso completo. La herramienta crea una pestaña, que carga al mostrarse; no expone contenido de páginas ni automatiza acciones. Los runtimes inyectados siguen siendo responsables de sus propias herramientas.
- Validar ambos destinos, teclado, aislamiento por conversación, aprobación, rechazo y navegación con páginas locales de prueba sin contactar a un proveedor.
