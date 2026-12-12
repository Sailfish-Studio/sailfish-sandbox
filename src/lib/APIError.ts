/** An error that can be turned into an HTTP response with a status code and a user-facing message. */
class APIError extends Error {
  readonly status: number;

  /**
   * @param status HTTP status code for the error.
   * @param message The error message, which may be shown to users.
   */
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'APIError';
  }

  /** An error that indicates something went wrong internally */
  static InternalError = class extends APIError {
    constructor(message: string) {
      super(500, message);
    }
  };

  /** An error that indicates too many requests are being made in total or by an individual user */
  static TooManyRequests = class extends APIError {
    constructor(message: string) {
      super(429, message);
    }
  };

  /** An error that indicates there is something wrong with the request */
  static BadRequest = class extends APIError {
    constructor(message: string) {
      super(400, message);
    }
  };

  /** An error that indicates that the item asked for does not exist */
  static NotFound = class extends APIError {
    constructor(message: string) {
      super(404, message);
    }
  };

  /** An error that indicates that an upstream API returned a strange response */
  static UpstreamError = class extends APIError {
    constructor(message: string) {
      super(500, message);
    }
  };

  /** Get the proper HTTP status code to use for an error. */
  static getStatus(error: unknown): number {
    if (typeof error === 'object' && error !== null && 'status' in error) {
      const status = (error as {status: unknown}).status;
      if (typeof status === 'number') return status;
    }
    return 500;
  }

  /** Get the user-facing message for an error. */
  static getMessage(error: unknown): string {
    if (typeof error === 'object' && error !== null && 'message' in error) {
      const message = (error as {message: unknown}).message;
      if (message) return String(message);
    }
    return String(error);
  }
}

export {APIError};
export default APIError;
