// o motor não instala @types/react-dom só por esta linha
declare module "react-dom/client" {
  export function createRoot(el: Element): { render(node: unknown): void };
}
