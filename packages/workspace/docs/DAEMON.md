# Workspace en segundo plano

```sh
alfred workspace
alfred workspace token copy
alfred workspace stop
alfred workspace restart
```

Sin subcomando, Alfred inicia el daemon si hace falta, copia un código nuevo y abre la interfaz. `start` espera a que el servidor esté escuchando, sin copiar ni abrir una ventana. Cerrar la terminal no detiene el daemon. No se instala un servicio de inicio automático al reiniciar el equipo.

`serve` conserva el funcionamiento en primer plano para desarrollo y supervisores externos. También permite copiar códigos desde otra terminal con el mismo directorio de datos; detenlo con `Ctrl+C` o `alfred workspace stop`.

Cada directorio de datos identifica un daemon. Usa el mismo `--data-dir` al iniciar, detener o reiniciar una instancia personalizada:

```sh
alfred workspace --data-dir "$HOME/mi-workspace" --port 4320
alfred workspace restart --data-dir "$HOME/mi-workspace" --port 4320
alfred workspace stop --data-dir "$HOME/mi-workspace"
```

**Restart utiliza los argumentos y el entorno actuales**, no guarda las variables de entorno de la ejecución anterior. Vuelve a especificar puerto, interfaz, TLS y demás configuración personalizada. Detener o reiniciar cierra los paneles de terminal y del navegador remoto, pero conserva los datos y las sesiones de inicio de sesión vigentes (30 días).

La salida del servidor se guarda en `workspace.log` dentro del directorio de datos. Los códigos de vinculación no se registran. Al actualizar, reinicia el daemon anterior; los códigos permanentes que haya impreso dejan de ser válidos en el nuevo daemon. El archivo se crea con permisos privados en sistemas POSIX. Protege el directorio con los permisos de tu cuenta, especialmente en Windows. El log se añade entre arranques; no hay rotación automática.

El control usa un socket local (named pipe en Windows), no un PID guardado que pudiera pertenecer a otro proceso. Un segundo inicio no duplica un daemon activo. Si un cierre abrupto dejó un `daemon.sock` obsoleto, el daemon verifica que no esté en uso y lo recupera al iniciar sin eliminar los datos del workspace.

## Abrir la webapp instalada

Alfred no detecta instalaciones entre navegadores o perfiles. Sin una preferencia usa el manejador predeterminado del sistema. Para elegir la webapp instalada, indica su ruta absoluta con `ALFRED_WORKSPACE_WEBAPP` (la aplicación `.app` en macOS o un ejecutable que la lance en Linux/Windows) y especifica su origen exacto con `ALFRED_WORKSPACE_WEBAPP_ORIGIN`.

```sh
ALFRED_WORKSPACE_WEBAPP="$HOME/Applications/Chrome Apps.localized/Alfred Workspace.app" \
  ALFRED_WORKSPACE_WEBAPP_ORIGIN=http://localhost:4310 alfred workspace
```

En macOS usa el acceso que Chrome creó para Alfred, no `Google Chrome.app`. Si instalaste la webapp desde `http://127.0.0.1:4310`, usa ese origen en la preferencia y agrega `--origin http://127.0.0.1:4310` al comando. Si el origen no coincide o no se puede lanzar el acceso, Alfred abre el navegador. Para la dirección HTTPS configurada de Cloudflare, usa `alfred workspace --public` o `alfred workspace token copy --public` para copiar sin abrir una ventana. No se comparte el portapapeles entre equipos.

En Linux la copia requiere `wl-copy` (Wayland) o `xclip`/`xsel` (X11). En Windows protege el directorio de datos con los permisos de tu cuenta; aloja el archivo de control del daemon.

Pruebas del CLI y del ciclo de vida, sin dependencias externas:

```sh
node --test packages/workspace/tests/cli.test.mjs packages/workspace/tests/daemon.test.mjs
```
