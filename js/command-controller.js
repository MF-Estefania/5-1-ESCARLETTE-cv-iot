// Controlador puro de filtro temporal, máquina de estados y arbitraje seguro.
// Sin dependencias de DOM: reutilizable directamente junto al joystick de CONTROL.

import { GESTURE_BY_SYMBOL } from "./config.js";

export const CONTROL_STATES = Object.freeze({
  DISARMED: "DESARMADO",
  LOCAL: "LOCAL",
  ARMED: "ARMADO",
  SENDING: "ENVIANDO",
  ERROR: "ERROR"
});

export class CommandController {
  constructor({
    confirmMs = 250,
    lossStopMs = 200,
    localMode = true,
    adapter = null,
    onStateChange = () => {},
    onDispatchEvent = () => {},
    onLog = () => {}
  } = {}) {
    this.confirmMs = confirmMs;
    this.lossStopMs = lossStopMs;
    this.localMode = Boolean(localMode);
    this.adapter = adapter;
    this.onStateChange = onStateChange;
    this.onDispatchEvent = onDispatchEvent;
    this.onLog = onLog;

    this.state = CONTROL_STATES.DISARMED;
    this.running = false;
    this.armed = false;

    this.activeSymbol = null;
    this.activeCommand = null;
    this.candidateSymbol = null;
    this.candidateSinceMs = null;

    this.catalogByCode = new Map();
    this.requestEpoch = 0;
    this.inFlightCount = 0;
    this.lastError = null;
  }

  actualizarUmbrales({ confirmMs, lossStopMs } = {}) {
    if (Number.isFinite(confirmMs) && confirmMs >= 50) {
      this.confirmMs = confirmMs;
    }
    if (Number.isFinite(lossStopMs) && lossStopMs >= 50) {
      this.lossStopMs = lossStopMs;
    }
  }

  actualizarCatalogo(comandos) {
    this.catalogByCode.clear();
    if (!Array.isArray(comandos)) return;
    for (const cmd of comandos) {
      if (cmd && cmd.activo && cmd.codigo && Number.isInteger(Number(cmd.id_comando))) {
        this.catalogByCode.set(String(cmd.codigo).trim().toUpperCase(), {
          id_comando: Number(cmd.id_comando),
          nombre: String(cmd.nombre || ""),
          codigo: String(cmd.codigo).trim().toUpperCase()
        });
      }
    }
  }

  resolverComando(symbol) {
    const def = GESTURE_BY_SYMBOL[symbol];
    if (!def) return null;
    if (def.commandCode === "STOP") {
      return {
        symbol,
        id_comando: null,
        nombre: "DETENER",
        codigo: "STOP",
        availableInCatalog: true
      };
    }
    const real = this.catalogByCode.get(def.commandCode);
    if (real) {
      return {
        symbol,
        id_comando: real.id_comando,
        nombre: real.nombre,
        codigo: real.codigo,
        availableInCatalog: true
      };
    }
    return {
      symbol,
      id_comando: null,
      nombre: def.fallbackName,
      codigo: def.commandCode,
      availableInCatalog: false
    };
  }

  iniciar() {
    this.running = true;
    this.lastError = null;
    this.#resetCandidate();
    this.#setState(this.localMode ? CONTROL_STATES.LOCAL : CONTROL_STATES.DISARMED);
  }

  establecerModoLocal(enabled) {
    const nextLocal = Boolean(enabled);
    if (nextLocal === this.localMode) return;
    if (this.armed && nextLocal) {
      this.desarmar("Cambio a modo simulación local", { requestStop: true, canReachRest: true });
    }
    this.localMode = nextLocal;
    if (this.running) {
      this.#setState(this.localMode ? CONTROL_STATES.LOCAL : CONTROL_STATES.DISARMED);
    }
    this.onLog("info", this.localMode ? "Modo LOCAL activado (sin envío a AWS)." : "Modo REMOTO seleccionado (inicia DESARMADO).");
  }

  armar({ apiReady, wsReady, authenticated, catalogReady } = {}) {
    if (this.localMode) {
      throw new Error("Desactiva el Modo Local antes de habilitar el envío real a AWS.");
    }
    if (!authenticated) {
      throw new Error("Inicia sesión con tu cuenta antes de habilitar el envío real.");
    }
    if (!apiReady || !wsReady) {
      throw new Error("No se puede armar el control real: API AWS y WSS deben estar disponibles.");
    }
    if (!catalogReady || this.catalogByCode.size === 0) {
      throw new Error("El catálogo real de comandos del vehículo aún no está cargado.");
    }
    this.running = true;
    this.armed = true;
    this.lastError = null;
    this.activeSymbol = null;
    this.activeCommand = null;
    this.#resetCandidate();
    this.#setState(CONTROL_STATES.ARMED);
    this.onLog("ok", "Control real ARMADO. Envío por transición estable habilitado.");
  }

  desarmar(motivo = "Desarmado manual", { requestStop = false, canReachRest = false } = {}) {
    const wasArmed = this.armed;
    this.armed = false;
    this.requestEpoch += 1;
    this.inFlightCount = 0;
    this.#resetCandidate();
    this.activeSymbol = null;
    this.activeCommand = null;

    if (this.state !== CONTROL_STATES.ERROR) {
      this.#setState(this.localMode && this.running ? CONTROL_STATES.LOCAL : CONTROL_STATES.DISARMED);
    }

    this.onLog("warn", `Control desarmado: ${motivo}`);

    if (wasArmed && requestStop && canReachRest && this.adapter?.sendStop) {
      void this.#sendStopRemote(motivo, this.requestEpoch, { keepDisarmed: true });
    }
  }

  manejarFalloCanal(motivo, { canReachRest = false } = {}) {
    const wasArmed = this.armed;
    this.armed = false;
    this.requestEpoch += 1;
    this.inFlightCount = 0;
    this.lastError = motivo;
    this.#resetCandidate();
    this.activeSymbol = null;
    this.activeCommand = null;
    this.#setState(CONTROL_STATES.ERROR);
    this.onLog("error", `Fallo de canal: ${motivo}. Se requiere rearme manual.`);

    if (wasArmed && canReachRest && this.adapter?.sendStop) {
      void this.#sendStopRemote(`Failsafe: ${motivo}`, this.requestEpoch, { keepDisarmed: true });
    }
  }

  /**
   * Detención prioritaria inmediata (botón DETENER, teclado, ambos puños o conflicto).
   */
  detener(motivo = "DETENER manual", { canReachRest = true } = {}) {
    // Invalida cualquier solicitud de movimiento en vuelo para ignorar respuestas tardías
    this.requestEpoch += 1;
    this.inFlightCount = 0;
    this.#resetCandidate();

    const prevCommand = this.activeCommand;
    this.activeSymbol = "STOP";
    this.activeCommand = { symbol: "STOP", id_comando: null, nombre: "DETENER", codigo: "STOP" };

    if (this.localMode || !this.armed) {
      this.onDispatchEvent({
        kind: "local_stop",
        motivo,
        command: this.activeCommand,
        previous: prevCommand,
        timestamp: Date.now()
      });
      this.onLog("warn", `[LOCAL] DETENER prioritario (${motivo}).`);
      return;
    }

    if (!canReachRest) {
      this.onLog("error", `DETENER local ejecutado (${motivo}), pero sin red/REST disponible no se afirma STOP remoto.`);
      this.desarmar("Sin canal REST para confirmar STOP", { requestStop: false });
      return;
    }

    void this.#sendStopRemote(motivo, this.requestEpoch, { keepDisarmed: false });
  }

  /**
   * Procesa la evaluación de gestos de un fotograma en el instante nowMs (monotónico).
   */
  actualizar(evaluation, nowMs) {
    if (!this.running || !evaluation) {
      return { action: "IDLE", state: this.state, activeCommand: this.activeCommand };
    }

    // Si estamos en DESARMADO o ERROR en modo remoto, no emitir comandos
    if (!this.localMode && !this.armed) {
      return { action: "DISARMED", state: this.state, activeCommand: null };
    }

    const sym = evaluation.symbol;

    // 1. Prioridad inmediata: ambos puños cerrados o conflicto simultáneo
    if (evaluation.immediateStop || sym === "STOP_BOTH_FISTS" || sym === "CONFLICT") {
      if (this.activeSymbol !== "STOP") {
        this.detener(evaluation.reason || sym, { canReachRest: true });
        return { action: "IMMEDIATE_STOP", state: this.state, activeCommand: this.activeCommand };
      }
      this.#resetCandidate();
      return { action: "HOLD_STOP", state: this.state, activeCommand: this.activeCommand };
    }

    // 2. Pérdida de seguimiento, ambigüedad o reposo neutro -> STOP tras lossStopMs (200 ms)
    if (sym === "NO_HANDS" || sym === "AMBIGUOUS" || sym === "NEUTRAL") {
      if (this.candidateSymbol !== sym) {
        this.candidateSymbol = sym;
        this.candidateSinceMs = nowMs;
        return { action: "WAIT_STOP_CONFIRM", state: this.state, activeCommand: this.activeCommand };
      }

      const elapsed = nowMs - this.candidateSinceMs;
      if (elapsed >= this.lossStopMs && this.activeSymbol && this.activeSymbol !== "STOP") {
        const reason =
          sym === "NO_HANDS"
            ? `Pérdida de seguimiento (${this.lossStopMs} ms)`
            : sym === "AMBIGUOUS"
              ? `Gesto ambiguo (${this.lossStopMs} ms)`
              : "Retorno a posición neutra";
        this.detener(reason, { canReachRest: true });
        return { action: "LOSS_OR_NEUTRAL_STOP", state: this.state, activeCommand: this.activeCommand };
      }
      return { action: "IDLE", state: this.state, activeCommand: this.activeCommand };
    }

    // 3. Gesto de comando válido: requiere estabilidad durante confirmMs (250 ms)
    if (this.candidateSymbol !== sym) {
      this.candidateSymbol = sym;
      this.candidateSinceMs = nowMs;
      return { action: "CONFIRMING", state: this.state, activeCommand: this.activeCommand };
    }

    const stableForMs = nowMs - this.candidateSinceMs;
    if (stableForMs < this.confirmMs) {
      return {
        action: "CONFIRMING",
        progress: stableForMs / this.confirmMs,
        state: this.state,
        activeCommand: this.activeCommand
      };
    }

    // Evitar ráfagas: si ya es el comando activo actual, no reenviar por fotograma
    if (this.activeSymbol === sym) {
      return { action: "HOLD_ACTIVE", state: this.state, activeCommand: this.activeCommand };
    }

    const resolved = this.resolverComando(sym);
    if (!resolved) {
      return { action: "UNMAPPED", state: this.state, activeCommand: this.activeCommand };
    }

    // Emitir transición estable
    this.activeSymbol = sym;
    this.activeCommand = resolved;

    if (this.localMode) {
      this.onDispatchEvent({
        kind: "local_command",
        command: resolved,
        evaluation,
        timestamp: Date.now()
      });
      this.onLog("info", `[LOCAL] Gesto estable (${this.confirmMs} ms) → ${resolved.nombre} (${resolved.codigo}).`);
      return { action: "LOCAL_DISPATCH", state: this.state, activeCommand: resolved };
    }

    if (!resolved.availableInCatalog || !resolved.id_comando) {
      this.onLog("warn", `El código ${resolved.codigo} no está habilitado en el catálogo real de esta unidad.`);
      return { action: "CATALOG_MISSING", state: this.state, activeCommand: null };
    }

    const currentEpoch = this.requestEpoch;
    void this.#sendCommandRemote(resolved, currentEpoch);
    return { action: "REMOTE_DISPATCH", state: this.state, activeCommand: resolved };
  }

  obtenerEstado() {
    return {
      state: this.state,
      running: this.running,
      localMode: this.localMode,
      armed: this.armed,
      activeSymbol: this.activeSymbol,
      activeCommand: this.activeCommand,
      lastError: this.lastError,
      catalogSize: this.catalogByCode.size
    };
  }

  #resetCandidate() {
    this.candidateSymbol = null;
    this.candidateSinceMs = null;
  }

  #setState(next) {
    if (this.state === next) return;
    this.state = next;
    this.onStateChange(this.obtenerEstado());
  }

  async #sendCommandRemote(command, epoch) {
    if (!this.adapter?.sendCommand) return;
    this.inFlightCount += 1;
    this.#setState(CONTROL_STATES.SENDING);
    this.onDispatchEvent({
      kind: "http_request",
      command,
      timestamp: Date.now()
    });

    try {
      const response = await this.adapter.sendCommand(command);
      // Ignorar respuestas tardías si ocurrió STOP o desarme mientras estaba en vuelo
      if (epoch !== this.requestEpoch) {
        this.onLog("warn", `Respuesta tardía de ${command.codigo} ignorada tras STOP/desarme.`);
        return;
      }
      this.inFlightCount = Math.max(0, this.inFlightCount - 1);
      if (this.armed && this.inFlightCount === 0) {
        this.#setState(CONTROL_STATES.ARMED);
      }
      this.onDispatchEvent({
        kind: "http_accepted",
        command,
        response,
        timestamp: Date.now()
      });
    } catch (error) {
      if (epoch !== this.requestEpoch) return;
      this.inFlightCount = Math.max(0, this.inFlightCount - 1);
      this.onDispatchEvent({
        kind: "http_error",
        command,
        error: error.message || "Error HTTP",
        status: error.status || null,
        timestamp: Date.now()
      });
      // Ante fallo HTTP real, desarmar y exigir rearme manual
      this.manejarFalloCanal(`Error HTTP al enviar ${command.codigo}: ${error.message || "sin detalle"}`, {
        canReachRest: Boolean(error.status && error.status >= 400 && error.status < 500)
      });
    }
  }

  async #sendStopRemote(motivo, epoch, { keepDisarmed }) {
    if (!this.adapter?.sendStop) return;
    this.onDispatchEvent({
      kind: "http_stop_request",
      motivo,
      command: { nombre: "DETENER", codigo: "STOP", id_comando: null },
      timestamp: Date.now()
    });

    try {
      const response = await this.adapter.sendStop(motivo);
      if (epoch !== this.requestEpoch) return;
      if (!keepDisarmed && this.armed) {
        this.#setState(CONTROL_STATES.ARMED);
      }
      this.onDispatchEvent({
        kind: "http_stop_accepted",
        motivo,
        response,
        timestamp: Date.now()
      });
    } catch (error) {
      if (epoch !== this.requestEpoch) return;
      this.onDispatchEvent({
        kind: "http_error",
        command: { nombre: "DETENER", codigo: "STOP" },
        error: error.message || "No se pudo confirmar STOP remoto",
        status: error.status || null,
        timestamp: Date.now()
      });
      this.manejarFalloCanal(`No se pudo confirmar STOP remoto: ${error.message || "sin red"}`, {
        canReachRest: false
      });
    }
  }
}
