import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { AppErrorBoundary } from '@renderer/AppErrorBoundary.tsx'
import { mountFigmiiApi } from '@features/agent-api/index.ts'
import { migrateFigmeToFigmii } from '@features/file-io/legacyMigration.ts'
import './styles/global.css'

const MIGRATION_TIMEOUT_MS = 2000

async function runMigrationWithTimeout(): Promise<void> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      migrateFigmeToFigmii(),
      new Promise<void>((resolve) => {
        timeoutId = setTimeout(() => {
          console.warn('[FIGMII] Legacy storage migration timed out; continuing startup.')
          resolve()
        }, MIGRATION_TIMEOUT_MS)
      }),
    ])
  } catch (err) {
    console.warn('[FIGMII] Legacy storage migration failed; continuing startup:', err)
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId)
  }
}

await runMigrationWithTimeout()
mountFigmiiApi()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
)
