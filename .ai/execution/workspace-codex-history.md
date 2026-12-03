# Historial local de Codex en Workspace

- Descubrir las sesiones locales con Codex App Server por stdio. Alfred no solicita exportaciones, turnos, restauraciones ni acceso al historial de ChatGPT.
- Proteger las rutas con la sesión de Alfred, acceso por loopback y activación explícita en Ajustes → Integraciones de agentes. Persistir solo la activación; no incluir el historial en el estado público, búsquedas ni contexto de agentes.
- Mostrar una sección de Codex en la barra lateral, agrupada por el proyecto o worktree conocido más específico. Mostrar las sesiones sin coincidencia en un grupo aparte y paginar las sesiones activas y archivadas.
- Leer los mensajes a demanda, en texto plano y sin ejecutar acciones de la transcripción. Validar con un servidor stdio simulado y un flujo de navegador, sin consultar el historial personal.
