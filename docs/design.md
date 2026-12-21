# Diseño: Web → Claude & Notion (`notion-claude-context` v3.0)

## Objetivo
Unificar `Web → Claude Context` y `Subrayar a Notion` en una única extensión MV3 rápida, sin dependencias y con la estética suave de Claude:
- **Claude (`claude.ai`)**: 100 % con suscripción web (cero APIs), chips apilables `💬 … ✕`, envío directo atómico (`Ctrl+Intro`) y adjunto limpio `seleccion-web.txt`.
- **Notion (`api.notion.com`)**: integración opcional con token `ntn_…`, 4 colores rápidos, nota opcional, página destino buscable, nota suelta arrastrable (`Alt+Shift+N`), menú contextual y atajo `Alt+Shift+H`.
- **Motor sin `<mark>`**: todos los subrayados (citas de Claude y subrayados persistentes de Notion por color) usan `CSS.highlights` + índice ligero por nodos de texto (`shared/text-anchor.js`), evitando mutaciones DOM y conflictos con React/Next.js.
- **Permisos mínimos**: `["storage", "activeTab", "contextMenus"]` y `host_permissions: ["https://api.notion.com/*"]`.
