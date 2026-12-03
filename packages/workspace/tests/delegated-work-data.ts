import type { AgentState, GitHistory, PublicState, Worktree } from '../src/shared/contracts'

export const conversationId = 'ae000000-0000-4000-8000-000000000001'
export const projectId = 'ae000000-0000-4000-8000-000000000002'
const date = '2026-06-04T17:00:00.000Z'
export const worktree: Worktree = { path: '/worktrees/mejoras-de-entrega', branch: 'mejoras-de-entrega', main: false, locked: false }
export const workspacePath = '/demo/producto-web'
export const approval: NonNullable<AgentState['approval']> = {
  id: 'ae000000-0000-4000-8000-000000000009',
  path: 'src/auth/sign-out.ts',
  content: "export async function signOut() {\n  await session.clear();\n  router.replace('/login');\n}\n",
}
export const patches = new Map([
  ['src/navigation/mobile-menu.tsx', `diff --git a/src/navigation/mobile-menu.tsx b/src/navigation/mobile-menu.tsx
--- a/src/navigation/mobile-menu.tsx
+++ b/src/navigation/mobile-menu.tsx
@@ -1,3 +1,5 @@
 export function MobileMenu({ open, onClose }) {
-  return <Menu visible={open} />
+  return <Menu visible={open}
+    onEscape={onClose}
+    restoreFocus />
 }
`],
  ['src/navigation/mobile-menu.test.tsx', `diff --git a/src/navigation/mobile-menu.test.tsx b/src/navigation/mobile-menu.test.tsx
--- a/src/navigation/mobile-menu.test.tsx
+++ b/src/navigation/mobile-menu.test.tsx
@@ -1,2 +1,5 @@
 test('closes the menu on Escape', async () => {
+  await openMobileMenu()
+  await user.keyboard('{Escape}')
+  expect(menuTrigger()).toHaveFocus()
 })
`],
])
export const workspacePatches = new Map([...patches, ['docs/notas-locales.md', `diff --git a/docs/notas-locales.md b/docs/notas-locales.md
--- a/docs/notas-locales.md
+++ b/docs/notas-locales.md
@@ -1 +1,2 @@
 # Notas locales
+Pendiente: revisar dependencias de desarrollo.
`]])
export const installationPatch = `diff --git a/docs/instalacion.md b/docs/instalacion.md
--- a/docs/instalacion.md
+++ b/docs/instalacion.md
@@ -1 +1,4 @@
 # Instalación
+
+1. Instala las dependencias con pnpm.
+2. Arranca el entorno con pnpm dev.
`
export const head = 'e7a2410700000000000000000000000000000000'
export const history: GitHistory = {
  branch: worktree.branch, hasMore: false,
  commits: [{ hash: head, shortHash: head.slice(0, 7), author: 'Equipo web', date, subject: 'Documentar la instalación', refs: `HEAD -> ${worktree.branch}` }],
  changes: Array.from(workspacePatches.keys(), path => ({ path, status: ' M' })),
}
export const details = {
  head, remoteBranches: ['refs/remotes/origin/main'], stashes: [], reflog: [],
  branches: [worktree.branch, 'main'], localBranches: [worktree.branch, 'main'], conflicts: [], remotes: ['origin'],
  upstream: null, ahead: null, behind: null, operation: null,
}
export const state: PublicState = {
  worktreeVersion: 0,
  projects: [{ id: projectId, name: 'Producto web', path: workspacePath, kind: 'git', createdAt: date }],
  conversations: [{
    id: conversationId, projectId, workspacePath: worktree.path, title: 'Preparar la siguiente entrega', createdAt: date,
    layout: { type: 'split', direction: 'row', ratio: 0.5, id: 'split', children: [{ type: 'pane', kind: 'chat', id: 'chat' }, { type: 'pane', kind: 'git', id: 'git' }] },
    messages: [
      { id: 'encargo', role: 'user', text: 'Antes de la entrega, ajusta la navegación móvil, revisa el cierre de sesión y averigua por qué tarda en cargar el historial. Pídeme permiso antes de tocar autenticación.', notes: [], createdAt: date },
      { id: 'entrega', role: 'assistant', text: 'El menú móvil ya se cierra con Escape y devuelve el foco al botón. Las pruebas del menú pasaron; me falta comprobarlo en Safari móvil.\n\nPara el cierre de sesión te propuse un cambio en `src/auth/sign-out.ts`. Todavía no lo he aplicado. Estoy midiendo la primera carga del historial.', notes: [], createdAt: date },
    ],
  }],
  agents: {}, providers: [], chatgpt: { accounts: [] },
}
