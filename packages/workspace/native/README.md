# Alfred Workspace · apps nativas (MVP)

Hay dos aplicaciones instalables. **Escritorio** conserva la interfaz de Workspace y arranca su servidor local con Node incluido. **Móvil conectado** carga la misma interfaz responsive directamente desde el servidor de escritorio: ambos muestran los mismos proyectos y chats. El Mac debe estar encendido, con Alfred y el túnel activos. La variante local del prototipo se puede compilar por separado y no comparte ni mezcla datos con este modo.

## Escritorio · macOS, Linux y Windows

- **macOS:** abre el `.dmg`, arrastra Alfred Workspace a Aplicaciones y abre la app. Para una prueba interna también puedes descomprimir el ZIP. La vista previa no está notarizada; no cambies la configuración global de Gatekeeper.
- **Linux:** instala el `.deb` o usa `chmod +x archivo.AppImage` y ejecútalo (el AppImage puede necesitar FUSE y, si el sistema no tiene `libz.so`, `zlib1g-dev` en Debian/Ubuntu).
- **Windows:** ejecuta el instalador `.exe` generado en Windows. La vista previa no incluye firma comercial.

No necesitas instalar Node. Necesitas Git en `PATH` para las operaciones de Git, y las CLIs o credenciales que ya exija tu proveedor de escritorio. Los proyectos y conversaciones se leen de `~/.alfred-workspace` (o `ALFRED_WORKSPACE_DATA_DIR` si está definido). Cierra la instancia de la CLI antes de abrir escritorio con esos mismos datos; las dos no editan el mismo estado a la vez.

El indicador **Finalizados** de escritorio recuerda qué respuestas ya viste en el perfil de datos de Workspace, aunque el servidor vuelva a arrancar con otro puerto. Una nueva respuesta en esa conversación vuelve a aparecer en el indicador. Las marcas de visto siguen siendo propias de cada cliente; los chats del modo conectado son compartidos.

**Prueba rápida:** abre la app desde su icono, agrega una carpeta Git con el selector, crea una conversación e inicia una terminal. Ejecuta `git status`, cierra Alfred y confirma al volver a abrir que el proyecto y la conversación siguen ahí.

## Desarrollo sin DMG

Desde la raíz del repositorio, con las dependencias de Workspace instaladas (`pnpm install`) y Node 22.12 o superior:

```sh
pnpm --filter @alfred-labs/workspace dev:web   # Servidor web en http://localhost:4310 por defecto
pnpm --filter @alfred-labs/workspace dev:macos # Ventana de Electron (solo macOS)
```

`dev` sigue siendo un alias de `dev:web`. Para `dev:macos`, instala Electron una sola vez: `npm --prefix packages/workspace/native/desktop ci`. No hace falta preparar un runtime ni generar un DMG. En modo local no necesitas `build`: recarga la ventana con `⌘R` para ver cambios de React y CSS. Si hay un túnel guardado y quieres seguir usando Vite sin publicar nada, ejecuta `ALFRED_WORKSPACE_LOCAL_ONLY=1 pnpm --filter @alfred-labs/workspace dev:macos`. Para cambios del servidor o de Electron, cierra y vuelve a ejecutar el comando.

`dev:macos` usa `~/.alfred-workspace-dev-macos` por defecto, distinto del directorio de la app instalada. Para probar otro perfil, indica `ALFRED_WORKSPACE_DATA_DIR` antes del comando y elige una carpeta exclusiva de esa instancia.

## Móvil conectado · mismos chats que macOS

Si el Mac ya tiene un túnel para Alfred en `~/.cloudflared/alfred-workspace.yml`, **no lo vuelvas a crear**. Alfred reutiliza el hostname, el nombre/UUID y el puerto del YAML sin que exportes variables. El archivo debe pertenecer a tu usuario, no ser escribible por terceros y tener un solo hostname público que apunte por HTTP a `127.0.0.1` (o `localhost`) con puerto explícito y una última regla `http_status:404`. No se busca en la configuración general de Cloudflare ni se leen las credenciales del túnel. El servidor sigue escuchando solo en `127.0.0.1`.

1. Arranca Alfred desde **Aplicaciones** (con una app compilada después de este cambio) o con `pnpm --filter @alfred-labs/workspace dev:macos`. En modo conectado, `dev:macos` sirve el build estático en lugar de Vite: ejecuta `pnpm --filter @alfred-labs/workspace build` si falta el build o cambiaste React/CSS. Cierra primero cualquier otra instancia que use el puerto del túnel o el mismo directorio de datos. En desarrollo verás los chats del perfil de `dev:macos`; para usar el historial de la app instalada, deja esa app cerrada y arranca `dev:macos` con `ALFRED_WORKSPACE_DATA_DIR="$HOME/.alfred-workspace"`.
2. En el Mac, pulsa **Conectar móvil**, confirma que quieres publicar el sitio y espera **Disponible**. El túnel no se abre automáticamente. Escanea el QR desde el teléfono para usar Alfred en el navegador, sin reinstalar nada. Se conservan Cloudflare Access y el emparejamiento de Alfred.

3. Solo si necesitas instalar la **app nativa conectada**, compílala una vez con el mismo origen HTTPS y con el dominio exacto de tu equipo de Access. Desde `packages/workspace/native/mobile`:

   ```sh
   export ALFRED_MOBILE_WORKSPACE_ORIGIN=https://workspace.example.com
   export ALFRED_MOBILE_ACCESS_ORIGIN=https://mi-equipo.cloudflareaccess.com
   npm run sync -- ios      # o: npm run sync -- android
   ```

   Después compila e instala según la plataforma (abajo). En el workflow **Workspace app previews** también se pueden indicar los orígenes con `workspace_origin` y `access_origin` al ejecutarlo manualmente. Los orígenes son configuración pública del binario, no pases claves ni tokens.
4. Abre la **app conectada** en el teléfono y completa Access con el PIN. En la bienvenida de Alfred, pulsa **Escanear QR**, autoriza la cámara, apunta al QR del Mac y pulsa **Entrar a mi workspace**. La cámara solo se habilita para el origen HTTPS de Workspace, no para la página de Access. Si no puedes usarla, pega el enlace o código del servidor. Puedes copiar el código con `alfred workspace token copy --public` (añade `--data-dir` si Electron usa un perfil distinto del predeterminado). Transfiérelo por un medio privado. Si ves los proyectos locales en lugar de la bienvenida, tienes instalada la variante autónoma; instala la variante conectada del paso anterior. Si ya ves tus chats del Mac, la app ya está vinculada y no necesita el QR.
5. Abre en el teléfono un chat que ya ves en el Mac y comprueba que los cambios que haces en el chat se reflejan en ambos. Si se cierra Alfred o el Mac entra en reposo, el móvil pierde el acceso. Vuelve a habilitar el túnel tras reiniciar Alfred; la sesión de Alfred dura hasta 30 días con el mismo origen. La sesión de Access es independiente.

Si aparece **Configurar conexión móvil**, revisa la [configuración inicial](../docs/CLOUDFLARE.md#configuración-inicial). Para un YAML en otra ruta o con múltiples servicios, puedes seguir usando `ALFRED_PUBLIC_ORIGIN`, `ALFRED_CLOUDFLARE_TUNNEL`, `ALFRED_CLOUDFLARE_CONFIG` y, si hace falta, `ALFRED_WORKSPACE_PORT`. Las variables explícitas prevalecen sobre la detección. Para la app nativa conectada, usa PIN por correo en Access: otros proveedores pueden redirigir a dominios no habilitados por el cliente.

Los archivos, Git, terminal y modelos se ejecutan en el Mac con sus permisos y configuración; el selector nativo de carpetas se abre solo en el Mac. No hay una segunda base de chats ni cambios sin conexión en esta variante. Los cambios de la interfaz servida llegan al recargar o reabrir la app móvil sin reinstalarla; un cambio del lanzador nativo o del origen HTTPS sí requiere un build nuevo.

## Instalación móvil · Android e iOS

- **Android:** instala el APK de depuración de un build confiable en un emulador o dispositivo de prueba: `adb install -r app-debug.apk`.
- **Simulador de iOS:** descomprime el ZIP, arranca un simulador de iPhone en Xcode y ejecuta `xcrun simctl install booted App.app` y `xcrun simctl launch booted org.alfredlabs.workspace.mobile`. El binario del simulador no se instala en un iPhone.
- **iPhone desde GitHub Actions:** los cambios relevantes en `workspace-native-mvp` ejecutan el trabajo de iOS de **Workspace app previews**. Abre **Actions → Workspace app previews → Artifacts**, descarga `workspace-ios-device-unsigned` con tu sesión de GitHub iniciada y extrae `Alfred-Workspace-iPhone-unsigned.ipa`. En un iPhone con [SideStore configurado](https://docs.sidestore.io/docs/installation/install), importa ese archivo desde **My Apps → +** para firmar e instalar con una cuenta gratuita de Apple. La firma de desarrollo caduca a los 7 días y SideStore puede renovarla.
- **Modo conectado en el IPA:** para los builds de la rama, define `ALFRED_MOBILE_WORKSPACE_ORIGIN` y `ALFRED_MOBILE_ACCESS_ORIGIN` como variables de GitHub Actions del repositorio. Usa los orígenes HTTPS del paso de conexión móvil, que quedan incluidos en el binario. Sin esas variables, se compila el prototipo local. Las ejecuciones manuales siguen usando los inputs `workspace_origin` y `access_origin`.
- **iPhone desde Xcode:** sincroniza los recursos y abre `mobile/ios/App/App.xcodeproj` con el dispositivo conectado. Selecciona tu equipo en **Signing & Capabilities** y ejecuta el esquema **App** en el teléfono.

### Prueba en vivo en iPhone

Instala una vez el IPA del artefacto `workspace-ios-live-preview` de la rama `issue-265-ios-live-preview`. En el iPhone aparece como **Alfred Live Preview**. Abre la app y espera a que aparezca **Prueba en vivo · versión 1**. Con la app abierta, cambia solo el campo `label` de [la prueba pública](../../../docs/workspace-mobile-live-preview.json) en esa rama. El texto se consulta cada 2,5 segundos mientras la app está visible. Un cambio en ese archivo no ejecuta el workflow y no requiere instalar otro IPA.

## Variante móvil local del prototipo

Si sincronizas Capacitor sin las variables `ALFRED_MOBILE_*`, el build sigue arrancando la variante local y no modifica sus datos guardados. **Prueba con la computadora apagada:** crea un espacio y una conversación. Abre **⋯ → Archivos → Importar copia** y elige texto UTF-8 no sensible. Configura OpenAI desde **Espacios → Ajustes**. Para pedir un cambio, abre el archivo, pulsa **Adjuntar al chat** y envía el mensaje. Comprueba el diff en la tarjeta **Revisar cambios** y pulsa **Aprobar escritura**. El archivo no cambia antes de la aprobación. Cierra la app, activa modo avión y vuelve a abrirla: el historial y el archivo deben seguir disponibles, y puedes editar o exportar la copia.

La app móvil conserva las copias importadas, los proyectos y el historial en el almacenamiento privado del dispositivo. El chat requiere internet y cuota de OpenAI. La clave permanece en Keychain o en el almacén seguro de Android; al enviar, OpenAI recibe el mensaje, hasta ocho mensajes anteriores y el archivo activo si decides adjuntarlo. Las copias no sustituyen los originales: exporta antes de desinstalar la app. MVP sin terminal, Git, modelos locales ni sincronización en móvil.

## Compilar y comprobar

El workflow **Workspace app previews** genera los instaladores en runners nativos, con cada artefacto separado. No publica versiones en tiendas ni usa credenciales de firma. Para reproducir la preparación y el empaquetado de escritorio, sigue el job `desktop` de [workspace-apps.yml](../../../.github/workflows/workspace-apps.yml). Para móvil, con Node 24 y desde `packages/workspace/native/mobile`:

```sh
deps=$(mktemp -d)
cp ../../../../packaging/runtime/package{,-lock}.json "$deps/"
npm ci --prefix "$deps" --include=dev --ignore-scripts
# Si Workspace ya tiene sus dependencias instaladas, no reemplaces su node_modules.
test -e ../../node_modules || ln -s "$deps/node_modules" ../../node_modules
npm ci --ignore-scripts
npm test
npm exec -- playwright install chromium webkit
npm run test:e2e
npm run sync -- ios      # macOS con Xcode
sdkmanager 'platforms;android-36' 'build-tools;35.0.0' 'build-tools;36.0.0' # JDK 21
npm run sync -- android
(cd android && ./gradlew :app:assembleDebug)
```

Los tests automatizados usan datos sintéticos; no requieren una clave ni realizan peticiones a OpenAI. Para comprobar que escritorio y un segundo cliente autenticado leen y editan el mismo chat, ejecuta tras compilar Workspace:

```sh
cd packages/workspace
node --import tsx --test native/desktop/tests/shared-server.test.mjs
```

La prueba usa loopback y no arranca Cloudflare. La configuración real de Access y la instalación en un dispositivo deben comprobarse por separado.
