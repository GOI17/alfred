if (import.meta.env.DEV) {
  try {
    // Install React Grab's instrumentation before React DOM loads.
    const { init } = await import('react-grab/core')
    init({ telemetry: false, allowActivationInsideInput: false })
  } catch (error) {
    console.warn('React Grab could not start.', error)
  }
}

void import('./main')
