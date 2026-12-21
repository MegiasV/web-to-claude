# Diseño: Web → Claude, Gemini & Notion (`web-to-claude` v3.2)

## Objetivo
Unificar el estudio web con **Claude**, **Gemini** y **Notion** en una única extensión MV3 rápida, sin dependencias y con estética cuidada:
- **Claude (`claude.ai`) y Gemini (`gemini.google.com`)**: 100 % con suscripción web (cero APIs de IA), destino IA autodetectado por última pestaña enfocada + cambio en 1 clic (`▾` en la barra o selector `Claude | Gemini` en el popup), chips apilables `💬 … ✕` aislados por proveedor, envío directo atómico (`Ctrl+Intro`) y adjunto limpio `seleccion-web.txt` con fallback inline automático.
- **Tono visual diferenciado**: subrayado crema cálido (`#FEF0D0`) para citas de Claude y tono azulado suave (`rgba(66, 133, 244, 0.19)`) para citas de Gemini.
- **Notion (`api.notion.com`)**: integración opcional con token `ntn_…`, 4 colores rápidos, nota opcional, página destino buscable con breadcrumbs, fijadas y recientes, nota suelta arrastrable (`Alt+Shift+N`), menú contextual y atajo `Alt+Shift+H` (también operativo en `claude.ai` y `gemini.google.com`).
- **Motor sin `<mark>`**: todos los subrayados (citas de Claude/Gemini y subrayados persistentes de Notion por color) usan `CSS.highlights` + índice ligero por nodos de texto (`shared/text-anchor.js`), evitando mutaciones DOM y conflictos con React/Next.js.
- **Permisos mínimos**: `["storage", "activeTab", "contextMenus"]` y `host_permissions: ["https://api.notion.com/*"]`.
