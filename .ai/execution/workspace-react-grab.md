# Workspace: React Grab en desarrollo

- Instalar React Grab como dependencia de desarrollo y cargarlo desde Vite, sin scripts de un CDN ni telemetría de versión.
- Inicializarlo antes de React DOM para que la selección incluya el contexto de los componentes. El arranque de Workspace no depende del éxito de la inicialización de React Grab.
- Mantener el atajo normal de copia en los campos de edición. Verificar la selección y el contexto copiado en el chat lab, y comprobar que la compilación de producción no incluya la herramienta.
- El fixture aislado de desarrollo enlaza React Grab y verifica que Vite sirva `bootstrap.ts` como JavaScript. El fixture de producción no enlaza React Grab.
