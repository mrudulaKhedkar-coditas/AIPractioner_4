import { loadConfig } from "./config/index.js";
import { createApp } from "./app.js";

const config = loadConfig();
const { app } = createApp(config);
app.listen(config.PORT, () => console.log(`Incident platform listening on :${config.PORT}`));
