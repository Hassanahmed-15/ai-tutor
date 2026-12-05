// Runs before the Aria page in every window.
const { contextBridge, ipcRenderer } = require("electron");

// Chrome's speech recognition talks to a Google service that only Chrome itself has keys for.
// Inside the app it exists but every attempt fails, so the page is told it is not there. Aria
// then does what it does in Firefox: Gemini hears the student directly.
contextBridge.executeInMainWorld({
  func: () => {
    for (const name of ["SpeechRecognition", "webkitSpeechRecognition"]) {
      try {
        Object.defineProperty(window, name, { value: undefined, configurable: true, writable: true });
      } catch {
        // Leave it as it is.
      }
    }
  },
});

// Open PDF (1.3.0): the reader page (/screen/read.html) takes a PDF the app opened (⌘O / Ctrl+O, or a
// PDF opened with Aria). main.js answers only Aria's own pages.
contextBridge.exposeInMainWorld("ariaDesktop", {
  takePdf: () => ipcRenderer.invoke("pdf:take"),
  // Returns nothing: the page must never get ipcRenderer itself.
  onPdf: (fn) => {
    ipcRenderer.on("pdf:open", (_event, file) => fn(file));
  },
  choosePdf: () => ipcRenderer.send("pdf:choose"),
});
