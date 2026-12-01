# Guía de Integración Futura: Módulo CV → Aplicación CONTROL (SCARLETTE 4.1–4.3)

> **Alcance de la Práctica 5.1:** en esta etapa **no se modifica** la aplicación `SCARLETTE-42-PREVIEW` ni el backend ni se conecta el vehículo físico. Este documento detalla exactamente cómo trasladar los módulos desarrollados en `practica-5-1-cv-iot` a `CONTROL` en la siguiente práctica **sin duplicar lógica ni contratos**.

---

## 1. Módulos reutilizables tal cual (sin reescribir)

| Módulo de `practica-5-1-cv-iot` | Dependencias | Rol en `CONTROL` |
|---|---|---|
| `js/gesture-engine.js` | **Ninguna** (100 % puro) | Evalúa los 21 landmarks por mano y retorna un símbolo gestual + métricas geométricas (`evaluateHands`, `createNeutralCalibration`). |
| `js/command-controller.js` | Solo `js/config.js` (sin DOM ni red) | Filtro temporal (`250 ms` confirmación, `200 ms` pérdida), anti-ráfagas, prioridad `DETENER`, arbitraje de un solo movimiento activo y protección `epoch` contra respuestas tardías. |
| `js/camera.js` | `navigator.mediaDevices` | Captura local, ajuste de `Canvas` y liberación limpia de tracks al cambiar de pestaña. |
| `js/hand-tracker.js` | MediaPipe Tasks Vision `0.10.14` | Inferencia `detectForVideo`, espejo consistente sin invertir lateralidad y dibujo de 21 landmarks. |

---

## 2. Adaptador sin duplicar contratos REST/WSS

En `SCARLETTE-42-PREVIEW` ya existen `window.SCARLETTE_API` (con Bearer y timeout) y `window.SCARLETTE_WS` (con ticket temporal en `/auth/ws-ticket`). Al integrar, **no** se copian `api-client.js` ni `ws-client.js`; en su lugar se conecta un adaptador de 10 líneas hacia `SCARLETTE_API`:

```js
// Adaptador en la futura pestaña "VISIÓN / GESTOS" de panel.html
const controlAdapter = Object.freeze({
  sendCommand: async (command) => {
    const vehicleId = window.SCARLETTE_CONFIG.VEHICLE_ID;
    const data = await window.SCARLETTE_API.solicitar(`/vehiculos/${vehicleId}/movimientos`, {
      method: "POST",
      body: JSON.stringify({ id_comando: command.id_comando, origen: "scarlette_cv" })
    });
    return { status: 200, data };
  },
  sendStop: async () => {
    const vehicleId = window.SCARLETTE_CONFIG.VEHICLE_ID;
    const data = await window.SCARLETTE_API.solicitar(`/vehiculos/${vehicleId}/detener`, {
      method: "POST"
    });
    return { status: 200, data };
  }
});
```

---

## 3. Selección exclusiva de fuente de control (Joystick vs. Visión CV)

Para evitar que el joystick táctil/teclado y el motor de gestos envíen órdenes contradictorias al mismo vehículo físico, se aplicarán estas reglas obligatorias en `panel-navigation.js`:

1. **Fuente exclusiva activa:** solo puede estar activa una fuente a la vez: `FUENTE_JOYSTICK` o `FUENTE_CV` (como nueva pestaña `VISIÓN / GESTOS` para el rol `usuario` y para `administradora` en unidades no vendidas).
2. **STOP automático al cambiar de fuente o pestaña:**
   * Al salir de `CONTROL` → `VISIÓN / GESTOS`: ejecutar `SCARLETTE_CONTROLS.prepararOcultacion()` (envía `POST /detener` y libera joystick).
   * Al salir de `VISIÓN / GESTOS` → `CONTROL` / `MONITOREO` / `ADMINISTRACIÓN`: desarmar `CommandController`, enviar `POST /detener` si estaba armado y llamar `camera.stop()` + `tracker.stopLoop()` para liberar la cámara.
3. **Respetar permisos de la Práctica 4.3:**
   * Si la cuenta es `administradora` y la unidad seleccionada tiene `estado_comercial === "vendido"`, el modo CV heredará el bloqueo (`ADMIN_CONTROL_BLOQUEADO = true`) y solo permitirá simulación `LOCAL`.
4. **Watchdog físico (integración futura con ESP8266):**
   * Al conectar posteriormente el vehículo real, se añadirá un *watchdog* de seguridad en el firmware del `ESP8266` (detención automática si deja de recibir *heartbeat* o pierde WSS), sin confiar jamás en el cierre de pestaña del navegador para detener motores.
