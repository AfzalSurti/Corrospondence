// Shows an error from the API, including which form fields are wrong.
export function ErrorMessage({ error }) {
  if (!error) return null;
  return (
    <div className="error" role="alert">
      {error.message}
      {error.fields?.length > 0 && (
        <ul>
          {error.fields.map((f) => (
            <li key={f.field}>{f.field.replaceAll('_', ' ')}: {f.message}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
