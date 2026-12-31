// Shows an error from the API, including which form fields are wrong.
import { Icon } from './ui.jsx';

export function ErrorMessage({ error }) {
  if (!error) return null;
  return (
    <div className="note bad" role="alert">
      <Icon name="alert" />
      <div>
        {error.message}
        {error.fields?.length > 0 && (
          <ul>
            {error.fields.map((f) => (
              <li key={f.field}>{f.field.replaceAll('_', ' ')}: {f.message}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
