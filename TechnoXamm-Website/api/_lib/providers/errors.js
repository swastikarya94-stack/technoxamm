// The error every provider adapter throws when the provider refuses or cannot finish a request.
export class ProviderError extends Error {
  constructor(status, detail) {
    super(`provider returned ${status}`);
    this.status = status;
    this.detail = detail;
  }
}

// What a presentation tool call returns to the model: the card or chips are on screen.
export const TOOL_RESULT = 'Shown to the visitor.';
