# Alfred Workspace · apps nativas (MVP)

Hay dos aplicaciones instalables. **Escritorio** conserva la interfaz de Workspace y arranca su servidor local con Node incluido. **Móvil** usa la misma interfaz de Workspace para pantallas pequeñas y abre sus propios proyectos y archivos: no se empareja ni necesita una computadora encendida. No hay sincronización entre ambas.

## Escritorio · macOS, Linux y Windows

- **macOS:** abre el `.dmg`, arrastra Alfred Workspace a Aplicaciones y abre la app. Para una prueba interna también puedes descomprimir el ZIP. La vista previa no está notarizada; no cambies la configuración global de Gatekeeper.
- **Linux:** instala el `.deb` o usa `chmod +x archivo.AppImage` y ejecútalo (el AppImage puede necesitar FUSE y, si el sistema no tiene `libz.so`, `zlib1g-dev` en Debian/Ubuntu).
- **Windows:** ejecuta el instalador `.exe` generado en Windows. La vista previa no incluye firma comercial.

No necesitas instalar Node. Necesitas Git en `PATH` para las operaciones de Git, y las CLIs o credenciales que ya exija tu proveedor de escritorio. Los proyectos y conversaciones se leen de `~/.alfred-workspace` (o `ALFRED_WORKSPACE_DATA_DIR` si está definido). Cierra la instancia de la CLI antes de abrir escritorio con esos mismos datos; las dos no editan el mismo estado a la vez.

**Prueba rápida:** abre la app desde su icono, agrega una carpeta Git con el selector, crea una conversación e inicia una terminal. Ejecuta `git status`, cierra Alfred y confirma al volver a abrir que el proyecto y la conversación siguen ahí.

## Móvil · Android e iOS

- **Android:** instala el APK de depuración de un build confiable en un emulador o dispositivo de prueba: `adb install -r app-debug.apk`.
- **Simulador de iOS:** descomprime el ZIP, arranca un simulador de iPhone en Xcode y ejecuta `xcrun simctl install booted App.app` y `xcrun simctl launch booted org.alfredlabs.workspace.mobile`. El binario del simulador no se instala en un iPhone.
- **iPhone:** con Xcode y el dispositivo conectado, sincroniza los recursos como se indica abajo. Abre `mobile/ios/App/App.xcodeproj`, selecciona tu equipo en **Signing & Capabilities** y ejecuta el esquema **App** en el teléfono. No se distribuye un IPA firmado en esta vista previa.

**Prueba con la computadora apagada:** crea un espacio y una conversación. Abre **⋯ → Archivos → Importar copia** y elige texto UTF-8 no sensible. Configura OpenAI desde **Espacios → Ajustes**. Para pedir un cambio, abre el archivo, pulsa **Adjuntar al chat** y envía el mensaje. Comprueba el diff en la tarjeta **Revisar cambios** y pulsa **Aprobar escritura**. El archivo no cambia antes de la aprobación. Cierra la app, activa modo avión y vuelve a abrirla: el historial y el archivo deben seguir disponibles, y puedes editar o exportar la copia.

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

Los tests automatizados usan un proveedor simulado; no requieren una clave ni realizan peticiones a OpenAI.
