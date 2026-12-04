# ControlApp Frontend (Flutter)

## Configuración de API

El frontend usa una URL base configurable por `--dart-define`.

- Variable: `API_BASE_URL`
- Sin valor: en desarrollo usa el backend local (`http://localhost:4000`, o `http://10.0.2.2:4000` en el emulador Android); una compilación de producción sin `API_BASE_URL` no arranca.

### Producción
La API es `https://api.controlsas.com.co` (VPS, ver `docs/despliegue-vps.md`). La web y el APK se compilan con esa URL desde GitHub Actions → "App Android y web".

### Desarrollo local
Si quieres apuntar al backend local, ejecuta con:

```bash
flutter run --dart-define=API_BASE_URL=http://localhost:4000
```

> En emulador Android normalmente debes usar `http://10.0.2.2:4000`.

## Nota
Todas las APIs deben usar `AppConstants.baseUrl` para evitar tener URLs hardcodeadas a `localhost`.
