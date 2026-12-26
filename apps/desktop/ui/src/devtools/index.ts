import { createApp } from "vue";
import DeveloperIpcConsole from "./DeveloperIpcConsole.vue";

export function mountDeveloperTools() {
  const host = document.createElement("div");
  document.body.append(host);
  const app = createApp(DeveloperIpcConsole);
  app.mount(host);
  import.meta.hot?.dispose(() => {
    app.unmount();
    host.remove();
  });
}
