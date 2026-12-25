// Monta o whisper.cpp e baixa o modelo de fala de uma vez, na instalação: na hora da legenda, o prazo é curto.
import { executar, prepararWhisper } from "./whisper.mjs";

await executar(prepararWhisper);
