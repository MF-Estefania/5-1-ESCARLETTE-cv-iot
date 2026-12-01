// Cliente REST modular para las 21+ APIs FastAPI existentes en AWS EC2.
// Centraliza Fetch con async/await, timeout, validación de respuestas y adaptador reutilizable.
// No almacena contraseñas ni API Keys; solo conserva el Bearer de sesión en sessionStorage.

import { APP_CONFIG } from "./config.js";

const STORAGE_KEY_TOKEN = "scarlette_cv_access_token";

export class ApiClient {
  constructor(baseUrl = APP_CONFIG.API_BASE_URL, timeoutMs = APP_CONFIG.REQUEST_TIMEOUT_MS) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.timeoutMs = timeoutMs;
    this.token = typeof sessionStorage !== "undefined" ? sessionStorage.getItem(STORAGE_KEY_TOKEN) : null;
  }

  getToken() {
    return this.token;
  }

  setToken(token) {
    this.token = token || null;
    if (typeof sessionStorage === "undefined") return;
    if (this.token) {
      sessionStorage.setItem(STORAGE_KEY_TOKEN, this.token);
    } else {
      sessionStorage.removeItem(STORAGE_KEY_TOKEN);
    }
  }

  clearToken() {
    this.setToken(null);
  }

  isAuthenticated() {
    return Boolean(this.token);
  }

  async request(path, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    const headers = new Headers(options.headers || {});
    if (this.token) {
      headers.set("Authorization", `Bearer ${this.token}`);
    }
    if (options.body !== undefined && !(options.body instanceof FormData)) {
      headers.set("Content-Type", "application/json");
    }

    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        ...options,
        headers,
        signal: controller.signal,
        cache: "no-store"
      });

      const rawText = await response.text();
      let data = null;
      if (rawText) {
        try {
          data = JSON.parse(rawText);
        } catch {
          const parseErr = new Error(`JSON inválido recibido desde API (HTTP ${response.status}).`);
          parseErr.status = response.status;
          throw parseErr;
        }
      }

      if (!response.ok) {
        const detail =
          (data && (data.detail || data.mensaje || data.message)) ||
          `Error HTTP ${response.status}`;
        const err = new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
        err.status = response.status;
        err.data = data;
        throw err;
      }

      return { status: response.status, data };
    } catch (error) {
      if (error.name === "AbortError") {
        const timeoutErr = new Error(`Tiempo de espera agotado (${this.timeoutMs} ms) al contactar la API AWS.`);
        timeoutErr.isTimeout = true;
        throw timeoutErr;
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  // Diagnóstico independiente API AWS + RDS MySQL (GET /sistema/salud)
  async checkHealth() {
    try {
      const { status, data } = await this.request("/sistema/salud", { method: "GET" });
      const apiOk = data?.api_status === "disponible";
      const hasRdsField = data && Object.prototype.hasOwnProperty.call(data, "rds_status");
      const rdsState = !hasRdsField
        ? "unverified"
        : data.rds_status === "disponible"
          ? "ok"
          : "down";

      return {
        httpStatus: status,
        apiAvailable: apiOk,
        apiLabel: apiOk ? "Disponible" : "Responde con error",
        rdsState,
        rdsLabel:
          rdsState === "ok"
            ? "Disponible"
            : rdsState === "down"
              ? "No disponible"
              : "Sin verificar",
        raw: data
      };
    } catch (error) {
      if (error.status === 503) {
        return {
          httpStatus: 503,
          apiAvailable: true,
          apiLabel: "Disponible",
          rdsState: "down",
          rdsLabel: "No disponible",
          error: error.message
        };
      }
      return {
        httpStatus: error.status || null,
        apiAvailable: false,
        apiLabel: error.status ? `Error HTTP ${error.status}` : "Sin conexión",
        rdsState: "unverified",
        rdsLabel: "Sin verificar",
        error: error.message
      };
    }
  }

  async login(nombreUsuario, password) {
    const user = String(nombreUsuario || "").trim();
    if (!user || !password) {
      throw new Error("Ingresa usuario y contraseña.");
    }
    const { data } = await this.request("/auth/login", {
      method: "POST",
      body: JSON.stringify({ nombre_usuario: user, password })
    });
    if (!data?.access_token || !data?.usuario?.rol) {
      throw new Error("La respuesta de autenticación no contiene un token válido.");
    }
    this.setToken(data.access_token);
    return data.usuario;
  }

  async getMe() {
    const { data } = await this.request("/auth/me", { method: "GET" });
    return data;
  }

  async logout() {
    try {
      if (this.token) {
        await this.request("/auth/logout", { method: "POST" });
      }
    } finally {
      this.clearToken();
    }
  }

  async getAuthorizedVehicles(rol) {
    const endpoint = rol === "administradora" || rol === "administrador" ? "/admin/unidades" : "/mis-vehiculos";
    const { data } = await this.request(endpoint, { method: "GET" });
    if (!Array.isArray(data)) {
      throw new Error("Formato inválido en lista de vehículos autorizados.");
    }
    return data;
  }

  async getCatalog(idVehiculo) {
    const id = Number(idVehiculo);
    if (!Number.isInteger(id) || id <= 0) {
      throw new Error("Identificador de vehículo inválido.");
    }
    const { data } = await this.request(`/vehiculos/${id}/comandos`, { method: "GET" });
    if (!Array.isArray(data)) {
      throw new Error("El catálogo de comandos no devolvió un arreglo válido.");
    }
    return data;
  }

  async getVehicleState(idVehiculo) {
    const id = Number(idVehiculo);
    if (!Number.isInteger(id) || id <= 0) {
      throw new Error("Identificador de vehículo inválido.");
    }
    const { data } = await this.request(`/vehiculos/${id}/estado`, { method: "GET" });
    return data;
  }

  async requestWsTicket(idVehiculo) {
    const id = Number(idVehiculo);
    if (!Number.isInteger(id) || id <= 0) {
      throw new Error("Identificador de vehículo inválido para ticket WSS.");
    }
    const { data } = await this.request(`/auth/ws-ticket?id_vehiculo=${encodeURIComponent(id)}`, {
      method: "POST"
    });
    if (!data?.ticket || typeof data.ticket !== "string") {
      throw new Error("El servidor no devolvió un ticket WebSocket válido.");
    }
    return data.ticket;
  }

  async sendMovement(idVehiculo, idComando, origen = APP_CONFIG.COMMAND_ORIGIN) {
    const vId = Number(idVehiculo);
    const cId = Number(idComando);
    if (!Number.isInteger(vId) || vId <= 0 || !Number.isInteger(cId) || cId <= 0) {
      throw new Error("Parámetros inválidos para envío de movimiento.");
    }
    return this.request(`/vehiculos/${vId}/movimientos`, {
      method: "POST",
      body: JSON.stringify({ id_comando: cId, origen })
    });
  }

  async sendStop(idVehiculo) {
    const vId = Number(idVehiculo);
    if (!Number.isInteger(vId) || vId <= 0) {
      throw new Error("Identificador de vehículo inválido para DETENER.");
    }
    return this.request(`/vehiculos/${vId}/detener`, {
      method: "POST"
    });
  }

  /**
   * Adaptador desacoplado de comandos reutilizable por CommandController y posteriormente por CONTROL.
   */
  createCommandAdapter(getVehicleId) {
    return Object.freeze({
      sendCommand: async command => {
        const vId = getVehicleId();
        return this.sendMovement(vId, command.id_comando, APP_CONFIG.COMMAND_ORIGIN);
      },
      sendStop: async () => {
        const vId = getVehicleId();
        return this.sendStop(vId);
      }
    });
  }
}
