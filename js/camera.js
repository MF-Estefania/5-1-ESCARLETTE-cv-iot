// Módulo de cámara local (getUserMedia).
// No graba, no almacena ni transmite video ni imágenes a ningún servidor.

export class CameraManager {
  constructor(videoElement, canvasElement, { onUnexpectedStop } = {}) {
    this.video = videoElement;
    this.canvas = canvasElement;
    this.onUnexpectedStop = typeof onUnexpectedStop === "function" ? onUnexpectedStop : () => {};
    this.stream = null;
    this.active = false;
  }

  static isSupported() {
    return Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === "function");
  }

  async start() {
    if (this.active && this.stream) {
      return {
        width: this.video.videoWidth,
        height: this.video.videoHeight
      };
    }

    if (!window.isSecureContext && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
      throw new Error("La cámara requiere un contexto seguro (HTTPS o localhost).");
    }

    if (!CameraManager.isSupported()) {
      throw new Error("Este navegador no soporta navigator.mediaDevices.getUserMedia.");
    }

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      });
    } catch (error) {
      if (error.name === "NotAllowedError" || error.name === "PermissionDeniedError") {
        throw new Error("Permiso de cámara denegado. Autoriza la cámara en el navegador e intenta de nuevo.");
      }
      if (error.name === "NotFoundError" || error.name === "DevicesNotFoundError") {
        throw new Error("No se encontró ninguna cámara disponible en este dispositivo.");
      }
      if (error.name === "NotReadableError") {
        throw new Error("La cámara está ocupada por otra aplicación.");
      }
      throw new Error(`No se pudo iniciar la cámara: ${error.message || error.name}`);
    }

    this.stream = stream;
    this.video.srcObject = stream;
    this.video.muted = true;
    this.video.playsInline = true;

    const [videoTrack] = stream.getVideoTracks();
    if (videoTrack) {
      videoTrack.addEventListener("ended", () => {
        if (this.active) {
          this.stop();
          this.onUnexpectedStop("El flujo de cámara finalizó inesperadamente.");
        }
      });
    }

    await new Promise((resolve, reject) => {
      if (this.video.readyState >= 1 && this.video.videoWidth > 0) {
        resolve();
        return;
      }
      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error("No se pudieron leer los metadatos del video."));
      };
      const cleanup = () => {
        this.video.removeEventListener("loadedmetadata", onLoaded);
        this.video.removeEventListener("error", onError);
      };
      this.video.addEventListener("loadedmetadata", onLoaded, { once: true });
      this.video.addEventListener("error", onError, { once: true });
    });

    await this.video.play();
    this.syncCanvasSize();
    this.active = true;

    return {
      width: this.video.videoWidth,
      height: this.video.videoHeight
    };
  }

  syncCanvasSize() {
    if (!this.video || !this.canvas) return;
    const width = this.video.videoWidth || 640;
    const height = this.video.videoHeight || 480;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const wrapper = this.video.parentElement;
    if (wrapper && width > 0 && height > 0) {
      wrapper.style.aspectRatio = `${width} / ${height}`;
    }
  }

  stop() {
    this.active = false;
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignorar errores al liberar tracks ya cerrados.
        }
      }
      this.stream = null;
    }
    if (this.video) {
      try {
        this.video.pause();
      } catch {
        // Ignorar
      }
      this.video.srcObject = null;
    }
    if (this.canvas) {
      const ctx = this.canvas.getContext("2d");
      if (ctx) {
        ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      }
    }
  }
}
