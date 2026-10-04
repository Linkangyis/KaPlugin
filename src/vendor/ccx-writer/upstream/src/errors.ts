/** Error categories retained from the Python command line interface. */
export class ValueError extends Error {
  constructor(message: string) { super(message); this.name = 'ValueError'; }
}

export class NotImplementedError extends Error {
  constructor(message: string) { super(message); this.name = 'NotImplementedError'; }
}

export class ConversionError extends Error {
  constructor(message: string) { super(message); this.name = 'ConversionError'; }
}
