// Placeholder for screens that arrive in a later phase.
export function Soon({ title, phase, children }: { title: string; phase: string; children: React.ReactNode }) {
  return (
    <div className="card" style={{ maxWidth: 640 }}>
      <h1>{title}</h1>
      <p className="muted small" style={{ marginTop: 4 }}>Coming in {phase}</p>
      <div style={{ marginTop: 12 }}>{children}</div>
    </div>
  );
}
