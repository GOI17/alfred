# Historial local de Codex en Workspace

- Descubrir las sesiones locales con Codex App Server por stdio. Alfred no solicita exportaciones, turnos, restauraciones ni acceso al historial de ChatGPT.
- Proteger las rutas con la sesión de Alfred, acceso por loopback y activación explícita en Ajustes → Integraciones de agentes. Persistir solo la activación; no incluir el historial en el estado público, búsquedas ni contexto de agentes.
- Mostrar una sección separada de Codex en la lista de conversaciones del proyecto y worktree activos. Asociar cada sesión con la raíz registrada más específica, sin mezclar proyectos, worktrees, grupos ni sesiones sin coincidencia. Aplicar el mismo ámbito en el servidor al listar y leer.
- Abrir sesiones en el panel principal con el visor de mensajes de Alfred: Markdown seguro, navegación de mensajes y paginación. Mantener solo lectura, sin compositor, ejecución, copia persistente ni acceso a archivos desde la transcripción. Validar con un servidor stdio simulado y flujos de escritorio y móvil, sin consultar el historial personal.
