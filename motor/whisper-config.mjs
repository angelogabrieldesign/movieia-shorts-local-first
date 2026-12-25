import path from "node:path";
import { fileURLToPath } from "node:url";

export const WHISPER_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "whisper.cpp");
export const WHISPER_VERSION = "1.6.0";

// Quanto maior o modelo, menos ele erra e mais demora. O que cada um baixa:
// base 142 MB · small 466 MB · medium 1,5 GB · large-v3 2,9 GB.
// Os que terminam em ".en" só entendem inglês: não servem para vídeo em português.
export const WHISPER_MODEL = "medium";
export const WHISPER_LANG = "pt";
