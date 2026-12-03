# Trabajo delegado · vista previa

El prototipo reutiliza la interfaz de Alfred Workspace: proyectos, conversaciones, chat, panel lateral, revisión de diffs y aprobación de escritura. En la conversación de ejemplo, **Trabajo delegado** ocupa el lugar de Git en el panel lateral. **Detalles Git** es una vista compacta de solo lectura, no una segunda barra de herramientas. El panel Git del producto no cambia.

Desde la raíz del repositorio, con las dependencias instaladas:

```sh
pnpm --dir packages/workspace exec vite --config tests/delegated-work.vite.ts --configLoader runner
```

En el panel **Navegador** de Alfred Workspace, abre <http://127.0.0.1:4328/tests/delegated-work.html>. Para empezar directamente en **Detalles Git**, abre <http://127.0.0.1:4328/tests/delegated-work.html?vista=git>. El servidor escucha solo en loopback y debe seguir ejecutándose. Para abrir la vista previa desde un Alfred remoto, el servidor de vista previa debe correr en el mismo host que su navegador integrado.

- **Navegación móvil:** abre la entrega, consulta qué se verificó y revisa los diffs; luego marca la entrega como revisada o pide ajustes.
- **Cierre de sesión:** revisa el contenido propuesto y prueba aprobar o rechazar la escritura. Aprobar no confirma que se haya escrito el archivo.
- **Detalles Git:** consulta primero los archivos con cambios locales, con el número de líneas añadidas y eliminadas, y después el último commit. Cada archivo abre su diff en el mismo panel y al regresar devuelve el foco a la fila. La nota local aparece bajo **Origen sin confirmar**, separada de los archivos de la entrega. **Datos del repositorio** muestra la rama actual y despliega el worktree y la información del remoto cuando hacen falta.

Todos los datos y acciones se simulan. No se conecta ningún agente, no se escriben archivos del proyecto y no se ejecuta Git. Recargar restablece la demostración.
