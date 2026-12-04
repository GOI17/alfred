# Trabajo delegado

Abre **Trabajo delegado** en la barra de herramientas de la conversación. **Bandeja** reúne decisiones pendientes, actividad del agente y entregas explícitas. Una respuesta terminada no crea por sí sola una entrega.

- **Revisar:** consulta el encargo, el resumen de la entrega, qué verificó el agente y qué dejó pendiente. Marcar como revisada guarda la decisión en Alfred; no aprueba escrituras ni hace commit, push o merge.
- **Pedir ajustes:** envía un mensaje vinculado a la entrega usando la cola de la conversación y los permisos de siempre.
- **Detalles Git:** para conversaciones de un repositorio, muestra primero cambios locales, luego el último commit y los datos del repositorio. Los diffs muestran el estado actual del worktree, no una copia histórica ni prueba de autoría. **Abrir herramientas Git** lleva al panel completo.

El adaptador integrado registra entregas mediante `report_delivery` al concluir un turno correctamente. Los runtimes externos deben publicar sus propias entregas explícitas y pueden implementar `requestDeliveryChanges`.
