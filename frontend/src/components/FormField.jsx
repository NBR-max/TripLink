export default function FormField({ label, children }) {
  return (
    <label>
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}
