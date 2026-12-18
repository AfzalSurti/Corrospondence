// An error with an HTTP status code. Throw it anywhere in a route; the error
// handler in app.js turns it into a JSON answer.
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const notFound = (what = 'Not found') => new HttpError(404, what);
export const forbidden = (what = 'Not allowed') => new HttpError(403, what);
export const badRequest = (what) => new HttpError(400, what);
